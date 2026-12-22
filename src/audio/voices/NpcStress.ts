import type { NpcSpeechLanguage, NpcVoiceStyle } from '../../config/userSettings';
import NPC_PHRASES from './phrases.json';
import { getNpcDelivery, UK_CHIPMUNK_PROSODY, type NpcDelivery } from './NpcDelivery';
import { STRESS_MARK, stripStress, ukrainianLines } from './npc-stress.mjs';
import type { RenderedStudioVoice } from './physical/renderStudioVoice';
import type { CharacterVoice } from './CharacterVoice';
import { airwayRevision } from './AirwayTuning';

export type NpcPhrase = keyof typeof NPC_PHRASES;
const STORAGE_KEY = 'farm-npc-stress';
const phrases = Object.keys(NPC_PHRASES) as NpcPhrase[];

export function defaultStressText(phrase: NpcPhrase, language: NpcSpeechLanguage): string {
  return language === 'uk' ? ukrainianLines[phrase] : NPC_PHRASES[phrase][language];
}

const customStress = new Map<string, string>();
try {
  const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
  for (const lang of ['en', 'uk', 'ru'] as const) {
    for (const phrase of phrases) {
      const key = `${lang}:${phrase}`;
      const text = saved?.[key];
      if (typeof text === 'string' && text.length <= NPC_PHRASES[phrase][lang].length * 2 &&
        stripStress(text) === NPC_PHRASES[phrase][lang] && !text.includes(STRESS_MARK + STRESS_MARK)) {
        customStress.set(key, text);
      }
    }
  }
} catch { /* Storage may be unavailable. */ }

export function getStressOverride(phrase: NpcPhrase, language: NpcSpeechLanguage): string | undefined {
  return customStress.get(`${language}:${phrase}`);
}

export function setStressText(phrase: NpcPhrase, language: NpcSpeechLanguage, text: string): void {
  const key = `${language}:${phrase}`;
  if (text === defaultStressText(phrase, language)) customStress.delete(key);
  else customStress.set(key, text);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(customStress)));
  } catch { /* Keep edits available for this session. */ }
}

const cache = new Map<string, NpcDelivery & { text: string; audio: Promise<RenderedStudioVoice | null> }>();

export function loadSynthesizedVoice(
  phrase: NpcPhrase, language: NpcSpeechLanguage, style: NpcVoiceStyle, text: string,
  character?: CharacterVoice,
): Promise<RenderedStudioVoice | null> {
  const key = `${style}:${language}:${phrase}:${airwayRevision()}` + (character ? JSON.stringify(character) : '');
  const delivery = getNpcDelivery(phrase, language);
  const cached = cache.get(key);
  if (cached?.text === text && cached.intent === delivery.intent && cached.intonation === delivery.intonation) return cached.audio;
  const chipmunk = style === 'chipmunk';
  const prosody = chipmunk && language === 'uk' ? UK_CHIPMUNK_PROSODY[phrase] : undefined;
  const audio = import('./physical/renderStudioVoice')
    .then(({ renderStudioVoice }) => renderStudioVoice(text, language, chipmunk, { ...delivery, prosody, character, stream: true }))
    .catch(() => null)
    .then((buffer) => {
      void buffer?.stream?.complete.then(whole => { if (!whole && cache.get(key)?.audio === audio) cache.delete(key); });
      if (!buffer && cache.get(key)?.audio === audio) cache.delete(key);
      return buffer;
    });
  cache.set(key, { text, ...delivery, audio });
  if (cache.size > 96) cache.delete(cache.keys().next().value!);
  return audio;
}
