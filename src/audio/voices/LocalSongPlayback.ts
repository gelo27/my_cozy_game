import type { NpcSpeechLanguage } from '../../config/userSettings';
import { queueAudioPrep } from '../AudioPrepQueue';
import type { NpcSongId } from './npcSongs';
import type { RenderedStudioVoice } from './physical/renderStudioVoice';

const cache = new Map<string, { result: RenderedStudioVoice; bytes: number }>();
const maxBytes = 6 * 1024 * 1024;
let cachedBytes = 0;

function read(key: string): RenderedStudioVoice | undefined {
  const entry = cache.get(key);
  if (entry) {
    cache.delete(key);
    cache.set(key, entry);
  }
  return entry?.result;
}

export async function prepareLocalSong(id: NpcSongId, language: NpcSpeechLanguage,
  signal: AbortSignal): Promise<RenderedStudioVoice | null> {
  if (signal.aborted) return null;
  const key = id + ':' + language;
  const cached = read(key);
  if (cached) return cached;
  return queueAudioPrep('song', async () => {
    if (signal.aborted) return null;
    const existing = read(key);
    if (existing) return existing;
    const { renderStudioSong } = await import('./physical/renderStudioVoice');
    const result = await renderStudioSong(id, language, signal);
    if (!result || signal.aborted) return null;
    const bytes = result.buffer.length * result.buffer.numberOfChannels * Float32Array.BYTES_PER_ELEMENT;
    if (bytes <= maxBytes) {
      while (cache.size >= 2 || cachedBytes + bytes > maxBytes) {
        const oldest = cache.keys().next().value;
        if (oldest === undefined) break;
        cachedBytes -= cache.get(oldest)!.bytes;
        cache.delete(oldest);
      }
      cache.set(key, { result, bytes });
      cachedBytes += bytes;
    }
    return result;
  }, signal);
}
