import { useEffect, useRef, useState } from 'react';
import { Copy, Repeat, RotateCcw, Square } from 'lucide-react';
import { getNpcSpeechLanguage, type NpcVoice } from '../../audio/NpcVoice';
import { airwayTuning, npcVoiceEngine, setAirwayTuning, setNpcVoiceEngine,
  type AirwayTuning, type NpcVoiceEngine } from '../../audio/voices/AirwayTuning';
import { voiceDefault } from '../../audio/voices/AirwayVoices';
import { characterVoice } from '../../audio/voices/CharacterVoice';
import { airwayGroups, soundDefaults, soundRows, tunedSounds, type AirwayControl, type SoundTable } from '../../audio/voices/airwayControls';
import { DialogueProsody } from '../../audio/voices/DialogueProsody';
import { NPC_INTENT_LABELS } from '../../audio/voices/NpcDelivery';
import type { IntentKey } from '../../audio/voices/physical/phonetics/ukrainian';
import { VoiceLoop, type LoopState } from '../../audio/voices/VoiceLoop';
import { CognitiveCore } from '../../npc/cognition/CognitiveCore';
import { talkStyle } from '../../npc/dialogue/DialogueEngine';
import { Intent, type DialogueAct } from '../../npc/dialogue/DialogueProtocol';
import { ukSpeechText } from '../../npc/dialogue/UkrainianMorphology';
import { t } from '../../i18n/i18n';
import type { TKey } from '../../i18n/en';
import type { NpcSpeechLanguage } from '../../config/userSettings';
import { chip, Section, Slider } from './EditorWidgets';

const engines: { id: NpcVoiceEngine; label: string }[] = [
  { id: 'airway', label: 'Новий · мовний тракт' },
  { id: 'classic', label: 'Попередній' },
];
const languages: { id: NpcSpeechLanguage; label: string }[] = [{ id: 'uk', label: 'Українська' }, { id: 'en', label: 'English' }, { id: 'ru', label: 'Русский' }];
const samples: Record<NpcSpeechLanguage, string[]> = { uk: [
  'Я поливав грядки біля хати.',
  'У мене є яблуко. Перекусиш?',
  'Завтра посаджу помідори, огірки та соняшники.',
  'Корова дала молоко, а качки плавають у ставку.',
  'Набери води, бо в мене брудні руки.',
  'Вона бачила, як він ходить до річки.',
], en: [
  'I was watering the beds earlier.',
  'I have an apple. How about a snack?',
  'What job should I prioritize?',
  'Shall we take a quick break?',
  'Remember, we agreed to meet at 10:30.',
  'Thanks for the apple! I feel better already.',
], ru: [
  'Я недавно поливал грядки.',
  'У меня есть яблоко. Перекусишь?',
  'Какую работу мне поставить на первое место?',
  'Отдохнём немного вместе?',
  'Завтра посажу помидоры, огурцы и подсолнухи.',
  'Спасибо за яблоко! Теперь у меня больше сил.',
] };
const roster = Array.from({ length: 30 }, (_, slot) => slot + 1);
const field = 'w-full min-w-0 rounded border border-white/10 bg-zinc-900 p-2 text-zinc-100';

async function renderLine(text: string, speaker: number, lang: NpcSpeechLanguage, mood: IntentKey) {
  const npc = new CognitiveCore(speaker - 1);
  const act = { version: 1, id: 1, conversation: 1, replyTo: 0, speaker, listener: speaker % 30 + 1,
    intent: text.trim().endsWith('?') ? Intent.AskTopic : Intent.Answer,
    style: talkStyle(npc.dialogueProfile), voice: npc.speechProfile } as DialogueAct;
  const { renderStudioVoice } = await import('../../audio/voices/physical/renderStudioVoice');
  const dialogue = new DialogueProsody().prepare(act, text);
  // «Авто» keeps the mood the dialogue itself would pick. Any other choice overrides it, to hear one emotion on any text.
  return renderStudioVoice(lang === 'uk' ? ukSpeechText(text) : text, lang, true, { dialogue: mood === 'auto' ? dialogue : { ...dialogue, intent: mood } });
}

const decimals = (step: number) => String(step).split('.')[1]?.length ?? 0;

function TuningSlider({ label, value, initial, min, max, step, onChange }: {
  label: string; value: number; initial: number; min: number; max: number; step: number; onChange(value: number | undefined): void;
}) {
  const changed = value !== initial;
  return <div className="flex items-end gap-1">
    <div className={`min-w-0 flex-1 rounded px-1 ${changed ? 'bg-sky-500/10' : ''}`}>
      <Slider label={label} value={value} min={min} max={max} step={step} onChange={onChange}
        fmt={v => v.toFixed(decimals(step)).replace('.', ',')} />
    </div>
    <button type="button" aria-label={`Скинути: ${label}`} title="Скинути" disabled={!changed}
      className={`rounded p-1 hover:bg-white/10 ${changed ? 'text-sky-300' : 'invisible'}`} onClick={() => onChange(undefined)}>
      <RotateCcw size={12} />
    </button>
  </div>;
}

export function AirwayVoicePanel({ voice }: { voice: NpcVoice }) {
  const [engine, setEngine] = useState(npcVoiceEngine);
  const [tuning, setTuning] = useState(airwayTuning);
  const [lang, setLang] = useState(getNpcSpeechLanguage);
  const lines = samples[lang];
  const [text, setText] = useState(lines[0]);
  const [speaker, setSpeaker] = useState(1);
  const [mood, setMood] = useState<IntentKey>('auto');
  const [sound, setSound] = useState(tunedSounds[0]);
  const [search, setSearch] = useState('');
  const [saved, setSaved] = useState(true);
  const [notice, setNotice] = useState('');
  const [state, setState] = useState<LoopState>({ playing: false, rendering: false, failed: false });
  const loop = useRef<VoiceLoop>(undefined);
  loop.current ??= new VoiceLoop(setState);
  const active = state.playing || state.rendering;
  const changes = Object.entries(tuning).reduce((sum, [stage, values]) =>
    sum + (stage in soundRows ? Object.values(values).reduce((n, row) => n + Object.keys(row).length, 0) : Object.keys(values).length), 0);

  useEffect(() => () => loop.current?.stop(), []);

  function apply(next: AirwayTuning) {
    setSaved(setAirwayTuning(next));
    setTuning(airwayTuning());
    setNotice('');
    loop.current!.update();
  }
  function change({ stage, key }: AirwayControl, value: number | undefined) {
    apply({ ...tuning, [stage]: { ...tuning[stage], [key]: value } });
  }
  function changeSound(table: SoundTable, key: string, value: number | undefined) {
    apply({ ...tuning, [table]: { ...tuning[table], [sound]: { ...tuning[table]?.[sound], [key]: value } } });
  }
  function choose(next: NpcVoiceEngine) {
    setSaved(setNpcVoiceEngine(next));
    setEngine(next);
    loop.current!.update();
  }
  function line(nextText: string, nextSpeaker: number, nextLang = lang, nextMood = mood) {
    setText(nextText);
    setLang(nextLang);
    setSpeaker(nextSpeaker);
    setMood(nextMood);
    if (nextText.trim()) loop.current!.update(() => renderLine(nextText, nextSpeaker, nextLang, nextMood));
  }
  function toggle() {
    if (active) { loop.current!.stop(); return; }
    voice.clear();
    loop.current!.start(() => renderLine(text, speaker, lang, mood));
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(JSON.stringify(tuning, null, 2));
      setNotice('Змінені значення скопійовано.');
    } catch { setNotice('Браузер не дав доступу до буфера обміну.'); }
  }

  const gender = characterVoice(speaker).gender;
  const query = search.trim().toLocaleLowerCase('uk');
  const groups = airwayGroups.map(g => ({ ...g, controls: g.controls.filter(c => !query || `${g.title} ${c.label}`.toLocaleLowerCase('uk').includes(query)) }))
    .filter(g => g.controls.length);

  return <Section title="Синтез голосу NPC">
    <div className="space-y-2 rounded-lg bg-black/20 p-2.5 text-xs text-zinc-200">
      <div className="flex flex-wrap gap-1" role="group" aria-label="Голос у грі">
        {engines.map(({ id, label }) => <button key={id} className={chip(engine === id)} aria-pressed={engine === id}
          onClick={() => choose(id)}>{label}</button>)}
      </div>
      <p className="text-zinc-400">Вибір діє на розмови й короткі репліки всіма мовами та на пісні.</p>
      <div className="sticky -top-3 z-10 space-y-1.5 rounded-lg border border-white/10 bg-zinc-900 p-2">
        <textarea aria-label="Тестова фраза" className={`${field} resize-y`} rows={2} maxLength={160} value={text}
          onChange={e => line(e.target.value, speaker)} />
        <div className="grid grid-cols-2 gap-1.5">
          <select aria-label="Мова фрази" className={`${field} col-span-2`} value={lang}
            onChange={e => { const next = e.target.value as NpcSpeechLanguage; line(samples[next][Math.max(0, lines.indexOf(text))], speaker, next); }}>
            {languages.map(l => <option key={l.id} value={l.id}>{l.label}</option>)}
          </select>
          <select aria-label="Готова фраза" className={field} value={lines.includes(text) ? text : ''} onChange={e => line(e.target.value, speaker)}>
            <option value="" disabled>Своя фраза</option>
            {lines.map(l => <option key={l} value={l}>{l}</option>)}
          </select>
          <select aria-label="Персонаж" className={field} value={speaker} onChange={e => line(text, Number(e.target.value))}>
            {roster.map(n => <option key={n} value={n}>{n}. {t(`worker.name${n - 1}` as TKey)}</option>)}
          </select>
          <select aria-label="Емоція" className={`${field} col-span-2`} value={mood} onChange={e => line(text, speaker, lang, e.target.value as IntentKey)}>
            {Object.entries(NPC_INTENT_LABELS).map(([value, label]) => <option key={value} value={value}>Емоція: {label}</option>)}
          </select>
        </div>
        <div className="flex items-center gap-2">
          <button className={chip(active)} aria-pressed={active} disabled={!active && !text.trim()} onClick={toggle}>
            {active ? <Square size={13} /> : <Repeat size={13} />}{active ? 'Зупинити' : 'Повторювати'}
          </button>
          <span role="status" className={state.failed ? 'text-amber-300' : 'text-zinc-400'}>
            {state.failed ? 'Немає звуку. Перевір гучність голосів NPC у меню паузи.'
              : state.rendering ? 'Синтезую…' : state.playing && state.took ? `Готово за ${Math.round(state.took)} мс` : ''}
          </span>
        </div>
      </div>
      {engine === 'classic' && <p className="text-zinc-400">Повзунки належать новому голосу.</p>}
      {/* Hidden, not removed: open groups stay open while the two voices are compared. */}
      <div className={engine === 'airway' ? 'space-y-2' : 'hidden'}>
        <input type="search" aria-label="Пошук повзунка" placeholder="Пошук повзунка" className={field} value={search} onChange={e => setSearch(e.target.value)} />
        {groups.map(({ title, controls }) => <details key={title} open={query ? true : undefined} className="rounded bg-black/20 p-2">
          <summary className="cursor-pointer font-semibold text-zinc-200">{title}</summary>
          <div className="mt-2 space-y-2">
            {controls.map(c => <TuningSlider key={c.key} label={c.label} min={c.min} max={c.max} step={c.step} initial={voiceDefault(c, gender)}
              value={tuning[c.stage]?.[c.key] ?? voiceDefault(c, gender)} onChange={v => change(c, v)} />)}
          </div>
        </details>)}
        {!query && <details className="rounded bg-black/20 p-2">
          <summary className="cursor-pointer font-semibold text-zinc-200">Окремий звук</summary>
          <div className="mt-2 space-y-2">
            <div className="flex flex-wrap gap-1" role="group" aria-label="Звук">
              {tunedSounds.map(s => <button key={s} className={chip(sound === s)} aria-pressed={sound === s} onClick={() => setSound(s)}>{s}</button>)}
            </div>
            {(Object.keys(soundRows) as SoundTable[]).map(table => soundDefaults(table, sound) &&
              soundRows[table].map(([key, label, min, max, step]) => <TuningSlider key={table + key} {...{ label, min, max, step }}
                initial={soundDefaults(table, sound)![Number(key)]} value={tuning[table]?.[sound]?.[key] ?? soundDefaults(table, sound)![Number(key)]}
                onChange={v => changeSound(table, key, v)} />))}
          </div>
        </details>}
        {!groups.length && <p className="text-zinc-400">Такого повзунка немає.</p>}
        <div className="flex flex-wrap gap-1.5">
          <button className={chip(false)} disabled={!changes} onClick={() => apply({})}><RotateCcw size={12} />Скинути всі ({changes})</button>
          <button className={chip(false)} disabled={!changes} onClick={() => void copy()}><Copy size={12} />Скопіювати зміни</button>
        </div>
        {notice && <p role="status" className="text-zinc-300">{notice}</p>}
      </div>
      <p className={saved ? 'text-zinc-400' : 'text-amber-300'}>{saved
        ? 'Зміни одразу діють у грі та зберігаються в цьому браузері.'
        : 'Сховище недоступне. Зміни діють до перезавантаження.'}</p>
    </div>
  </Section>;
}
