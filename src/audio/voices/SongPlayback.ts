import type { NpcSpeechLanguage } from '../../config/userSettings';
import type { NpcSongId } from './npcSongs';
import type { RenderedStudioVoice } from './physical/renderStudioVoice';

// Only URLs are bundled. Vite hashes each recording independently.
const files = import.meta.glob<string>('./songs/*.bin', { eager: true, query: '?url', import: 'default' });
type Score = Omit<RenderedStudioVoice, 'buffer' | 'lyrics'> & {
  captions: Partial<Record<NpcSpeechLanguage, string[]>>;
  times: { start: number; end: number }[];
};

async function decode(url: string, lang: NpcSpeechLanguage): Promise<RenderedStudioVoice> {
  const response = await fetch(url);
  if (!response.ok) throw Error('Song unavailable');
  const bytes = new Uint8Array(await response.arrayBuffer());
  const split = bytes.indexOf(10);
  if (split < 0) throw Error('Missing song metadata');
  const { captions, times, ...track }: Score = JSON.parse(new TextDecoder().decode(bytes.subarray(0, split)));
  const lines = captions[lang];
  if (!lines || !track.visemes) throw Error('Incomplete song metadata');
  // Decode at the original rate to avoid resampling and storing 48 kHz copies.
  const buffer = await new OfflineAudioContext(1, 1, 24000).decodeAudioData(bytes.slice(split + 1).buffer);
  return { ...track, buffer, lyrics: times.map((cue, i) => ({ ...cue, text: lines[i] })) };
}

// Share in-flight requests between hover and click. Keep only two decoded recordings.
const cache = new Map<string, Promise<RenderedStudioVoice | null>>();
export function prepareSong(id: NpcSongId, lang: NpcSpeechLanguage) {
  const key = id + '-' + lang;
  const url = files['./songs/' + key + '.bin'] ?? files['./songs/' + id + '.bin'];
  if (!url) return Promise.resolve(null);
  const request = cache.get(key) ?? decode(url, lang).catch(() => {
    if (cache.get(key) === request) cache.delete(key);
    return null;
  });
  cache.delete(key);
  cache.set(key, request);
  if (cache.size > 2) cache.delete(cache.keys().next().value!);
  return request;
}
