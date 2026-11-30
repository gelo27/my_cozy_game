import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Pencil, Play, Square } from 'lucide-react';
import { NPC_PHRASES, type NpcPhrase, type NpcVoice } from '../../audio/NpcVoice';
import { defaultStressText, getStressOverride, setStressText } from '../../audio/voices/NpcStress';
import { STRESS_MARK, stripStress, stressVowels } from '../../audio/voices/npc-stress.mjs';
import { onUserSettingsChange, updateUserSettings, userSettings, type NpcVoiceStyle } from '../../config/userSettings';
import { getLang, LANGS, type Lang } from '../../i18n/i18n';
import { chip, Section } from './EditorWidgets';

const phrases = Object.keys(NPC_PHRASES) as NpcPhrase[];
const styles: { id: NpcVoiceStyle; label: string }[] = [
  { id: 'modern', label: 'Формантний v4' },
  { id: 'classic', label: 'Попередній' },
  { id: 'chipmunk', label: 'Бурундук' },
];

function StressEditor({ phrase, language, onChange }: { phrase: NpcPhrase; language: Lang; onChange(): void }) {
  const original = defaultStressText(phrase, language);
  const [text, setText] = useState(() => getStressOverride(phrase, language) ?? original);
  const parts = [...text.matchAll(/[\p{L}\u0301'’]+|[^\p{L}\u0301'’]+/gu)];

  function apply(next: string) {
    onChange();
    setStressText(phrase, language, next);
    setText(next);
  }

  return (
    <div className="mb-1 rounded-lg bg-black/20 p-2 text-xs">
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
  const [language, setLanguage] = useState<Lang>(getLang);
  const activeStyle = useSyncExternalStore(onUserSettingsChange, () => userSettings.npcVoiceStyle);
  const [style, setStyle] = useState(activeStyle);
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
        {LANGS.map(({ id, label }) => (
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
      {activeStyle === style ? (
        <p className="px-2 text-xs text-zinc-400">Цей голос використовується в грі.</p>
      ) : (
        <button className={`${chip(false)} self-start`} onClick={() => {
          updateUserSettings({ npcVoiceStyle: style });
        }}>Застосувати голос у грі</button>
      )}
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
                  aria-label={`Змінити наголос у фразі «${NPC_PHRASES[phrase][language]}»`}
                  aria-expanded={editing === phrase}
                  onClick={() => setEditing(editing === phrase ? null : phrase)}
                ><Pencil className="h-3.5 w-3.5" /></button>
              )}
            </div>
            {style !== 'classic' && editing === phrase && (
              <StressEditor key={language} phrase={phrase} language={language} onChange={() => {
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
