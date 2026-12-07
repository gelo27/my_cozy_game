import { audioEngine, type SoundPos } from './AudioEngine';
import { userSettings, type NpcVoiceStyle } from '../config/userSettings';
import { getLang, type Lang } from '../i18n/i18n';
import { isMobileDevice } from '../world/WorldSettings';
import timings from './voices/timings.json';
import classicTimings from './voices/classic-timings.json';
import chipmunkTimings from './voices/chipmunk-timings.json';
import NPC_PHRASES from './voices/phrases.json';
import { getStressOverride, loadCustomStress, type NpcPhrase } from './voices/NpcStress';
import type { FaceAnimation, SpeakingMood } from '../character/FaceAnimation';

export { NPC_PHRASES };
export type { NpcPhrase };

interface Subtitle {
  name: string;
  text: string;
}

interface Speaker {
  name: string;
  slot?: number;
  model?: { faceAnimation: FaceAnimation };
}

interface Voice {
  speaker: Speaker | null;
  priority: boolean;
  source?: AudioBufferSourceNode;
  panner?: PannerNode;
  stopMouth?: () => void;
}

const speechMoods: Partial<Record<NpcPhrase, SpeakingMood>> = {
  morning: 'happy', hello: 'happy', hi: 'happy', evening: 'happy', thanks: 'happy',
  done: 'proud', ready: 'proud', finished: 'proud',
};

function speechMouth(ctx: AudioContext, buffer: AudioBuffer, start: number, offset: number, duration: number, rate: number): () => number {
  const audio = buffer.getChannelData(0);
  const step = Math.max(1, Math.floor(buffer.sampleRate / 600));
  const end = Math.min(audio.length, Math.ceil((offset + duration) * buffer.sampleRate));
  return () => {
    const index = Math.floor((offset + (ctx.currentTime - start) * rate) * buffer.sampleRate);
    let energy = 0;
    for (let i = index; i < Math.min(end, index + step * 12); i += step) energy += audio[i] ** 2;
    return energy > 0.075 ? 2 : energy > 0.004 ? 1 : 0;
  };
}

const voiceUrls: Record<NpcVoiceStyle, Record<Lang, string>> = {
  modern: {
    en: new URL('./voices/en.mp3', import.meta.url).href,
    uk: new URL('./voices/uk.mp3', import.meta.url).href,
  },
  classic: {
    en: new URL('./voices/classic-en.mp3', import.meta.url).href,
    uk: new URL('./voices/classic-uk.mp3', import.meta.url).href,
  },
  chipmunk: {
    en: new URL('./voices/chipmunk-en.mp3', import.meta.url).href,
    uk: new URL('./voices/chipmunk-uk.mp3', import.meta.url).href,
  },
};
const voiceTimings = { modern: timings, classic: classicTimings, chipmunk: chipmunkTimings };
const decoded = new Map<string, Promise<AudioBuffer | null>>();
const loadVoice = (url: string, ctx: AudioContext): Promise<AudioBuffer | null> => {
  const cached = decoded.get(url);
  if (cached) return cached;
  const loading = fetch(url)
    .then((response) => {
      if (!response.ok) throw new Error('NPC voice download failed');
      return response.arrayBuffer();
    })
    .then((data) => ctx.decodeAudioData(data))
    .catch(() => {
      decoded.delete(url);
      return null;
    });
  decoded.set(url, loading);
  return loading;
};

export class NpcVoice {
  private readonly mobile = isMobileDevice();
  private readonly playing = new Set<Voice>();
  private readonly lastAmbient = new WeakMap<Speaker, number>();
  private readonly greetedDay = new WeakMap<Speaker, number>();
  private nextAmbient = 0;
  private line: Subtitle | null = null;
  private subtitleTimer?: number;
  private readonly listeners = new Set<() => void>();

  public readonly getSubtitle = (): Subtitle | null => this.line;
  public readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  public get ambientReady(): boolean {
    return performance.now() >= this.nextAmbient && this.line === null;
  }

  public canGreet(speaker: Speaker, day: number): boolean {
    return this.greetedDay.get(speaker) !== day;
  }

  public greet(speaker: Speaker, pos: SoundPos, listener: SoundPos, day: number, hour: number, direct = false): boolean {
    if (!this.canGreet(speaker, day)) return false;
    const phrase = hour < 11 ? 'morning' : hour >= 18 ? 'evening' : Math.random() < 0.5 ? 'hello' : 'hi';
    if (!this.say(speaker, phrase, pos, listener, direct)) return false;
    this.greetedDay.set(speaker, day);
    return true;
  }

  public say(speaker: Speaker, phrase: NpcPhrase, pos: SoundPos, listener: SoundPos, priority = false): boolean {
    const cheap = this.mobile || userSettings.graphicsQuality === 'performance';
    const radius = priority ? 18 : cheap ? 10 : 14;
    const distanceSq = (pos.x - listener.x) ** 2 + (pos.y - listener.y) ** 2 + (pos.z - listener.z) ** 2;
    if (distanceSq >= radius ** 2 || document.hidden) return false;
    const now = performance.now();
    if (!priority && (!this.ambientReady || now - (this.lastAmbient.get(speaker) ?? -Infinity) < 32_000)) return false;
    if (!priority) {
      this.nextAmbient = now + 14_000;
      this.lastAmbient.set(speaker, now);
    } else {
      this.nextAmbient = Math.max(this.nextAmbient, now + 4_000);
    }
    const lang = getLang();
    const style = userSettings.npcVoiceStyle;
    const rate = speaker.slot === undefined ? 1.02 : [0.98, 1, 1.015, 0.99][speaker.slot % 4];
    this.showSubtitle(speaker.name, phrase, lang, voiceTimings[style][lang][phrase][1] / rate);
    void this.play(phrase, lang, style, speaker, priority, rate, { x: pos.x, y: pos.y + 0.45, z: pos.z }, radius, cheap);
    return true;
  }

  public async preview(phrase: NpcPhrase, lang: Lang, style: NpcVoiceStyle = 'modern'): Promise<boolean> {
    this.clear();
    return this.play(phrase, lang, style, null, true, 1);
  }

  private async play(
    phrase: NpcPhrase, lang: Lang, style: NpcVoiceStyle, speaker: Speaker | null, priority: boolean, rate: number,
    position?: SoundPos, radius = 0, cheap = false,
  ): Promise<boolean> {
    const ctx = audioEngine.context;
    if (!ctx || !audioEngine.canPlayVoice) return false;
    for (const voice of this.playing) {
      if (voice.speaker !== speaker) continue;
      if (!priority) return false;
      this.stop(voice);
    }
    const cap = cheap ? 1 : 2;
    if (this.playing.size >= cap) {
      if (!priority) return false;
      const ordered = [...this.playing].sort((a, b) => Number(a.priority) - Number(b.priority));
      for (const voice of ordered.slice(0, this.playing.size - cap + 1)) this.stop(voice);
    }

    const voice: Voice = { speaker, priority };
    this.playing.add(voice);
    const requestedAt = performance.now();
    let [offset, duration] = voiceTimings[style][lang][phrase];
    let buffer: AudioBuffer | null = null;
    if (style !== 'classic') {
      const text = getStressOverride(phrase, lang);
      if (text !== undefined) {
        buffer = await loadCustomStress(ctx, phrase, lang, style, text);
        if (buffer) {
          offset = 0;
          duration = buffer.duration;
        } else if (!speaker) {
          this.stop(voice);
          return false;
        }
      }
    }
    if (!this.playing.has(voice)) return false;
    buffer ??= await loadVoice(voiceUrls[style][lang], ctx);
    if (!this.playing.has(voice)) return false;
    const stale = speaker && (lang !== getLang() || performance.now() - requestedAt > 1800);
    if (!buffer || stale || !audioEngine.canPlayVoice) {
      this.playing.delete(voice);
      return false;
    }

    if (position) voice.panner = audioEngine.createPanner(position, priority ? 5 : 3, radius, 'voice', cheap) ?? undefined;
    const output = voice.panner ?? audioEngine.channel('voice');
    if (!output) {
      this.stop(voice);
      return false;
    }
    const source = ctx.createBufferSource();
    voice.source = source;
    source.buffer = buffer;
    source.playbackRate.value = rate;
    source.connect(output);
    source.onended = () => this.stop(voice, true);
    const start = ctx.currentTime;
    source.start(start, offset, duration);
    if (speaker?.model) {
      voice.stopMouth = speaker.model.faceAnimation.speak(speechMoods[phrase] ?? 'calm',
        speechMouth(ctx, buffer, start, offset, duration, rate));
    }
    return true;
  }

  private stop(voice: Voice, ended = false): void {
    this.playing.delete(voice);
    voice.stopMouth?.();
    if (voice.source) {
      voice.source.onended = null;
      if (!ended) voice.source.stop();
      voice.source.disconnect();
    }
    voice.panner?.disconnect();
  }

  private showSubtitle(name: string, phrase: NpcPhrase, lang: Lang, duration: number): void {
    this.line = { name, text: NPC_PHRASES[phrase][lang] };
    this.publish();
    window.clearTimeout(this.subtitleTimer);
    this.subtitleTimer = window.setTimeout(() => this.clearSubtitle(), Math.max(1900, duration * 1000 + 500));
  }

  private publish(): void {
    for (const listener of this.listeners) listener();
  }

  private clearSubtitle(): void {
    window.clearTimeout(this.subtitleTimer);
    if (!this.line) return;
    this.line = null;
    this.publish();
  }

  public clear(): void {
    for (const voice of this.playing) this.stop(voice);
    this.clearSubtitle();
  }
}
