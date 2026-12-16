import { useEffect, useRef, useState } from 'react';
import { Play, RotateCcw, Square } from 'lucide-react';
import { getNpcSpeechLanguage, NPC_PHRASES, type NpcPhrase } from '../../audio/NpcVoice';
import { characterVoice, rosterGender, setVoiceSettings, voiceDefaults, voiceLimits, voiceSettings,
  type VoiceSettings } from '../../audio/voices/CharacterVoice';
import type { GameplayManager } from '../../gameplay/GameplayManager';
import { CognitiveCore } from '../../npc/cognition/CognitiveCore';
import { t } from '../../i18n/i18n';
import type { TKey } from '../../i18n/en';
import { Section, Slider, chip } from './EditorWidgets';

const labels = {
  pitch: 'Висота', resonance: 'Резонанс', pace: 'Темп', softness: 'М’якість', expression: 'Виразність',
};
const profiles = { masculine: 'Чоловічий', feminine: 'Жіночий' };
const roster = Array.from({ length: 30 }, (_, slot) => slot + 1);
const select = 'w-full min-w-0 rounded border border-white/10 bg-zinc-900 p-2 text-zinc-100';

export function CharacterVoicePanel({ gameplay }: { gameplay: GameplayManager }) {
  const [id, setId] = useState(1);
  const [phrase, setPhrase] = useState<NpcPhrase>('wait');
  const [saved, setSaved] = useState(true);
  const [failed, setFailed] = useState(false);
  const [, refresh] = useState(0);
  const request = useRef(0);
  const voice = gameplay.npcVoice;
  const lang = getNpcSpeechLanguage();
  const tuning = voiceSettings(id);
  const automatic = rosterGender(id);
  const name = (n: number) => t(`worker.name${n - 1}` as TKey);

  useEffect(() => () => { request.current++; voice.stopPreview(); }, [voice]);
  function stop() {
    request.current++;
    voice.stopPreview();
    setFailed(false);
  }
  function apply(next: VoiceSettings) {
    stop();
    setSaved(setVoiceSettings(id, next));
    refresh(n => n + 1);
  }
  async function listen() {
    const token = ++request.current;
    setFailed(false);
    const worker = gameplay.workers?.workers.find(w => w.slot === id - 1);
    const traits = (worker?.cognition ?? new CognitiveCore(id - 1)).speechProfile;
    const played = await voice.preview(phrase, lang, 'chipmunk', characterVoice(id, traits));
    if (token === request.current) setFailed(!played);
  }
  return <Section title="Голоси NPC">
    <div className="space-y-3 rounded-lg bg-black/20 p-2.5 text-xs text-zinc-200">
      <div className="grid grid-cols-2 gap-2">
        <label>Персонаж
          <select className={select} value={id} onChange={e => { stop(); setId(Number(e.target.value)); }}>
            {roster.map(n => <option key={n} value={n}>{n}. {name(n)}</option>)}
          </select>
        </label>
        <label>Голос
          <select className={select} value={tuning.profile}
            onChange={e => apply({ ...tuning, profile: e.target.value as VoiceSettings['profile'] })}>
            <option value="auto">Авто{automatic ? ' · ' + profiles[automatic] : ''}</option>
            <option value="masculine">Чоловічий</option>
            <option value="feminine">Жіночий</option>
          </select>
        </label>
      </div>
      {(Object.keys(labels) as (keyof typeof labels)[]).map(key =>
        <Slider key={key} label={labels[key]} value={tuning[key]} min={-voiceLimits[key]} max={voiceLimits[key]}
          step={key === 'pitch' ? 0.25 : 1} onChange={value => apply({ ...tuning, [key]: value })}
          fmt={v => (v > 0 ? '+' : '') + v + (key === 'pitch' ? ' пт' : '%')} />)}
      <div className="flex gap-1.5">
        <select aria-label="Тестова репліка" className={select} value={phrase}
          onChange={e => { stop(); setPhrase(e.target.value as NpcPhrase); }}>
          {(Object.keys(NPC_PHRASES) as NpcPhrase[]).map(p => <option key={p} value={p}>{NPC_PHRASES[p][lang]}</option>)}
        </select>
        <button className={chip(true)} onClick={listen}><Play size={13}/>Слухати</button>
        <button aria-label="Зупинити" className={chip(false)} onClick={stop}><Square size={13}/></button>
      </div>
      {failed && <p role="status" className="text-amber-300">Перевір гучність голосів NPC у меню паузи.</p>}
      <button className={chip(false)} onClick={() => apply(voiceDefaults)}><RotateCcw size={12}/>Скинути голос · {name(id)}</button>
      <p className={saved ? 'text-zinc-400' : 'text-amber-300'}>{saved
        ? 'Зміни зберігаються в цьому браузері для всіх світів.'
        : 'Сховище недоступне. Зміни діють до перезавантаження.'}</p>
    </div>
  </Section>;
}
