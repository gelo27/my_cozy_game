import type { NpcSpeechLanguage } from '../../config/userSettings';
import type { NpcPhrase } from './NpcStress';
import type { SpeechProsody } from './physical/articulatory/SpeechProsody';
import type { IntentKey } from './physical/phonetics/ukrainian';

export const NPC_INTENT_LABELS: Record<IntentKey, string> = {
  auto: 'Авто (за пунктуацією)',
  joyful: 'Радість',
  excited: 'Захват',
  surprised: 'Здивування',
  angry: 'Злість',
  scared: 'Страх',
  laughing: 'Крізь сміх',
  crying: 'Крізь сльози',
  sad: 'Сум',
  tender: 'Ніжність',
  confused: 'Розгубленість',
  sarcastic: 'Сарказм',
  quiet: 'Тихо',
  whisper: 'Шепіт',
};

const DEFAULT_INTENTS: Record<NpcPhrase, IntentKey> = {
  morning: 'joyful',
  hello: 'joyful',
  hi: 'excited',
  evening: 'tender',
  done: 'joyful',
  ready: 'excited',
  finished: 'joyful',
  accept: 'joyful',
  okay: 'auto',
  follow: 'joyful',
  wait: 'tender',
  thanks: 'tender',
};

export const UK_CHIPMUNK_PROSODY: Readonly<Partial<Record<NpcPhrase, SpeechProsody>>> = {
  wait: [ // Я тут зачека́ю.
    { vowels: { scale: 0.73 } },
    { focus: true, vowels: { scale: 0.87 }, gapAfter: 0.54 },
    { vowels: { unstressed: 0.72, stressed: 0.86, phraseFinal: 0.71 } },
  ],
  follow: [ // Я за тобо́ю!
    { vowels: { scale: 0.71 } },
    { vowels: { scale: 0.71 } },
    { focus: true, vowels: { unstressed: 0.77, stressed: 0.93, phraseFinal: 0.76 } },
  ],
};

export interface NpcDelivery {
  intent: IntentKey;
  intonation: number;
}

const STORAGE_KEY = 'farm-npc-delivery';
const overrides = new Map<string, NpcDelivery>();
try {
  const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
  for (const language of ['en', 'uk', 'ru']) {
    for (const phrase of Object.keys(DEFAULT_INTENTS)) {
      const key = `${language}:${phrase}`;
      const value = saved?.[key];
      if (typeof value?.intent === 'string' && Object.hasOwn(NPC_INTENT_LABELS, value.intent) &&
        Number.isFinite(value.intonation) && value.intonation >= 0 && value.intonation <= 2) {
        overrides.set(key, { intent: value.intent, intonation: value.intonation });
      }
    }
  }
} catch { /* Storage may be unavailable. */ }

export function defaultNpcDelivery(phrase: NpcPhrase): NpcDelivery {
  return { intent: DEFAULT_INTENTS[phrase], intonation: 1 };
}

export function getNpcDelivery(phrase: NpcPhrase, language: NpcSpeechLanguage): NpcDelivery {
  return overrides.get(`${language}:${phrase}`) ?? defaultNpcDelivery(phrase);
}

export function setNpcDelivery(phrase: NpcPhrase, language: NpcSpeechLanguage, delivery: NpcDelivery): void {
  const key = `${language}:${phrase}`;
  if (delivery.intent === DEFAULT_INTENTS[phrase] && delivery.intonation === 1) overrides.delete(key);
  else overrides.set(key, delivery);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(overrides)));
  } catch { /* Keep edits available for this session. */ }
}
