import { useEffect, useRef, useState } from 'react';
import { Pencil, Play, Square } from 'lucide-react';
import { getNpcSpeechLanguage, NPC_GAME_VOICE_STYLE, NPC_PHRASES, type NpcPhrase, type NpcVoice } from '../../audio/NpcVoice';
import { defaultNpcDelivery, getNpcDelivery, NPC_INTENT_LABELS, setNpcDelivery, type NpcDelivery } from '../../audio/voices/NpcDelivery';
import { defaultStressText, getStressOverride, setStressText } from '../../audio/voices/NpcStress';
import { STRESS_MARK, stripStress, stressVowels } from '../../audio/voices/npc-stress.mjs';
import type { NpcSpeechLanguage, NpcVoiceStyle } from '../../config/userSettings';
import { LANGS } from '../../i18n/i18n';
import { chip, Section, Slider } from './EditorWidgets';

const phrases = Object.keys(NPC_PHRASES) as NpcPhrase[];
const languages = [...LANGS, { id: 'ru', label: 'RU' }] as const;
const styles: { id: NpcVoiceStyle; label: string }[] = [
  { id: 'modern', label: 'Студія мовлення' },
  { id: 'classic', label: 'Попередній' },
  { id: 'chipmunk', label: 'Бурундук · Voice Studio' },
];

function PhraseEditor({ phrase, language, onChange }: { phrase: NpcPhrase; language: NpcSpeechLanguage; onChange(): void }) {
  const original = defaultStressText(phrase, language);
  const defaultDelivery = defaultNpcDelivery(phrase);
  const [text, setText] = useState(() => getStressOverride(phrase, language) ?? original);
  const [delivery, setDelivery] = useState(() => getNpcDelivery(phrase, language));
  const parts = [...text.matchAll(/[\p{L}\u0301'’]+|[^\p{L}\u0301'’]+/gu)];

  function apply(next: string) {
    onChange();
    setStressText(phrase, language, next);
    setText(next);
  }

  function applyDelivery(next: NpcDelivery) {
    onChange();
    setNpcDelivery(phrase, language, next);
    setDelivery(next);
  }

  return (
    <div className="mb-1 rounded-lg bg-black/20 p-2 text-xs">
      <fieldset className="mb-2 space-y-2 border-b border-white/10 pb-2">
        <legend className="mb-1 font-semibold text-zinc-200">Намір та інтонація</legend>
        <label className="flex items-center justify-between gap-2 text-zinc-400">
          <span>Намір репліки</span>
          <select
            value={delivery.intent}
            onChange={(e) => applyDelivery({ ...delivery, intent: e.currentTarget.value as NpcDelivery['intent'] })}
            className="min-h-8 min-w-0 rounded border border-white/10 bg-zinc-900 px-1.5 text-zinc-100"
          >
            {Object.entries(NPC_INTENT_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <Slider
          label="Виразність інтонації"
          value={delivery.intonation}
          min={0}
          max={2}
          step={0.05}
          fmt={(value) => `${Math.round(value * 100)}%`}
          onChange={(intonation) => applyDelivery({ ...delivery, intonation })}
        />
        {(delivery.intent !== defaultDelivery.intent || delivery.intonation !== defaultDelivery.intonation) && (
          <button type="button" className={chip(false)} onClick={() => applyDelivery(defaultDelivery)}>Скинути намір та інтонацію</button>
        )}
      </fieldset>
      <p className="mb-1 text-zinc-400">Натисни на голосну, щоб поставити або зняти наголос.</p>
      <div className="flex flex-wrap items-center whitespace-pre-wrap">
        {parts.map(({ 0: part, index }) => {
          const word = stripStress(part);
          const vowels = stressVowels(word, language);
          if (!vowels.length) return <span key={index}>{part}</span>;
          const mark = part.indexOf(STRESS_MARK) - 1;
          return (
            <span key={index} className="inline-flex items-center">
              {[...word].map((letter, i) => vowels.includes(i) ? (
                <button
                  key={i}
                  type="button"
                  aria-label={`Наголос на ${letter} у слові ${word}`}
                  aria-pressed={mark === i}
                  className={`min-h-7 rounded px-1 ${mark === i ? 'bg-sky-500 text-white' : 'text-sky-300 hover:bg-white/10'}`}
                  onClick={() => {
                    const next = mark === i ? word : word.slice(0, i + 1) + STRESS_MARK + word.slice(i + 1);
                    apply(text.slice(0, index) + next + text.slice(index + part.length));
                  }}
                >{letter}{mark === i && STRESS_MARK}</button>
              ) : <span key={i}>{letter}</span>)}
            </span>
          );
        })}
      </div>
      {text !== original && (
        <button type="button" className={`${chip(false)} mt-1`} onClick={() => apply(original)}>Скинути наголоси</button>
      )}
    </div>
  );
}

export function NpcVoicePanel({ voice }: { voice: NpcVoice }) {
  const [language, setLanguage] = useState(getNpcSpeechLanguage);
  const [style, setStyle] = useState<NpcVoiceStyle>(NPC_GAME_VOICE_STYLE);
  const [editing, setEditing] = useState<NpcPhrase | null>(null);
  const [failed, setFailed] = useState(false);
  const request = useRef(0);

  function stop() {
    request.current++;
    voice.clear();
  }

  useEffect(() => () => {
    request.current++;
    voice.clear();
  }, [voice]);

  async function preview(phrase: NpcPhrase) {
    const id = ++request.current;
    setFailed(false);
    const played = await voice.preview(phrase, language, style);
    if (id === request.current) setFailed(!played);
  }

  return (
    <Section title="Репліки NPC">
      <div className="mb-2 flex items-center gap-1" aria-label="Мова озвучки">
        {languages.map(({ id, label }) => (
          <button key={id} className={chip(language === id)} aria-pressed={language === id} onClick={() => {
            stop();
            setFailed(false);
            setLanguage(id);
          }}>{label}</button>
        ))}
        <button className={`${chip(false)} ml-auto inline-flex items-center gap-1`} onClick={stop}>
          <Square className="h-3 w-3" /> Зупинити
        </button>
      </div>
      {failed && <p role="status" className="text-xs text-amber-300">Репліка недоступна. Перевір гучність гри й голосів NPC у меню паузи.</p>}
      <div className="mb-2 flex flex-wrap gap-1" role="group" aria-label="Версія голосу">
        {styles.map(({ id, label }) => (
          <button key={id} className={chip(style === id)} aria-pressed={style === id} onClick={() => {
            stop();
            setFailed(false);
            setStyle(id);
          }}>{label}</button>
        ))}
      </div>
      <ul className="space-y-1">
        {phrases.map((phrase) => (
          <li key={phrase}>
            <div className="flex items-center">
              <button className="flex min-h-8 min-w-0 flex-1 items-center gap-2 rounded-lg px-2 text-left text-xs hover:bg-white/10" onClick={() => void preview(phrase)}>
                <Play className="h-3.5 w-3.5 shrink-0 text-sky-300" />
                {NPC_PHRASES[phrase][language]}
              </button>
              {style !== 'classic' && (
                <button
                  className={chip(editing === phrase)}
                  aria-label={`Налаштувати репліку «${NPC_PHRASES[phrase][language]}»`}
                  aria-expanded={editing === phrase}
                  onClick={() => setEditing(editing === phrase ? null : phrase)}
                ><Pencil className="h-3.5 w-3.5" /></button>
              )}
            </div>
            {style !== 'classic' && editing === phrase && (
              <PhraseEditor key={language} phrase={phrase} language={language} onChange={() => {
                stop();
                setFailed(false);
              }} />
            )}
          </li>
        ))}
      </ul>
    </Section>
  );
}
