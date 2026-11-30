import type { Lang } from '../../i18n/i18n';
import type { NpcVoiceStyle } from '../../config/userSettings';
import NPC_PHRASES from './phrases.json';
import { STRESS_MARK, stripStress, ukrainianLines } from './npc-stress.mjs';

export type NpcPhrase = keyof typeof NPC_PHRASES;
const STORAGE_KEY = 'farm-npc-stress';
const phrases = Object.keys(NPC_PHRASES) as NpcPhrase[];

export function defaultStressText(phrase: NpcPhrase, language: Lang): string {
  return language === 'uk' ? ukrainianLines[phrase] : NPC_PHRASES[phrase].en;
}

const customStress = new Map<string, string>();
try {
  const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
  for (const lang of ['en', 'uk'] as const) {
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

export function getStressOverride(phrase: NpcPhrase, language: Lang): string | undefined {
  return customStress.get(`${language}:${phrase}`);
}

export function setStressText(phrase: NpcPhrase, language: Lang, text: string): void {
  const key = `${language}:${phrase}`;
  if (text === defaultStressText(phrase, language)) customStress.delete(key);
  else customStress.set(key, text);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(customStress)));
  } catch { /* Keep edits available for this session. */ }
}

interface RenderRequest {
  id: number;
  text: string;
  language: Lang;
  style: Exclude<NpcVoiceStyle, 'classic'>;
  phraseIndex: number;
}

interface RenderResult {
  id: number;
  pcm?: ArrayBuffer;
  sampleRate?: number;
}

let worker: Worker | undefined;
let nextId = 0;
const pending = new Map<number, (result?: RenderResult) => void>();
const cache = new Map<string, { text: string; audio: Promise<AudioBuffer | null> }>();

function renderInWorker(request: RenderRequest): Promise<RenderResult | undefined> {
  return new Promise((resolve) => {
    try {
      if (!worker) {
        worker = new Worker(new URL('./npc-stress.worker.ts', import.meta.url), { type: 'module' });
        worker.onmessage = ({ data }: MessageEvent<RenderResult>) => {
          pending.get(data.id)?.(data);
          pending.delete(data.id);
        };
        worker.onerror = () => {
          worker?.terminate();
          worker = undefined;
          for (const finish of pending.values()) finish();
          pending.clear();
        };
      }
      pending.set(request.id, resolve);
      worker.postMessage(request);
    } catch {
      pending.delete(request.id);
      resolve(undefined);
    }
  });
}

export function loadCustomStress(
  ctx: AudioContext, phrase: NpcPhrase, language: Lang, style: Exclude<NpcVoiceStyle, 'classic'>, text: string,
): Promise<AudioBuffer | null> {
  const key = `${style}:${language}:${phrase}`;
  const cached = cache.get(key);
  if (cached?.text === text) return cached.audio;
  const audio = renderInWorker({ id: ++nextId, text, language, style, phraseIndex: phrases.indexOf(phrase) })
    .then((result) => {
      if (!result?.pcm || !result.sampleRate) return null;
      const pcm = new Float32Array(result.pcm);
      const buffer = ctx.createBuffer(1, pcm.length, result.sampleRate);
      buffer.copyToChannel(pcm, 0);
      return buffer;
    })
    .catch(() => null)
    .then((buffer) => {
      if (!buffer && cache.get(key)?.audio === audio) cache.delete(key);
      return buffer;
    });
  cache.set(key, { text, audio });
  return audio;
}
