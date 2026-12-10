import type { NpcSpeechLanguage } from '../../config/userSettings';
import type { NpcPhrase } from './NpcStress';
import type { IntentKey } from './physical/phonetics/ukrainian';

export const NPC_INTENT_LABELS: Record<IntentKey, string> = {
  auto: 'Авто (за пунктуацією)',
  joyful: 'Радість',
  excited: 'Захват',
  surprised: 'Здивування',
  angry: 'Злість',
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
