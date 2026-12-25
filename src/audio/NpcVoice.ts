import { prepareLocalSong } from './voices/LocalSongPlayback';
import type { DialogueDelivery } from './voices/DialogueProsody';
import { characterVoice, type CharacterVoice } from './voices/CharacterVoice';
import type { DialogueAct } from '../npc/dialogue/DialogueProtocol';
import { audioEngine, type SoundPos } from './AudioEngine';
import { userSettings, type NpcSpeechLanguage, type NpcVoiceStyle } from '../config/userSettings';
import { getLang, type Lang } from '../i18n/i18n';
import { isMobileDevice } from '../world/WorldSettings';
import timings from './voices/timings.json';
import classicTimings from './voices/classic-timings.json';
import chipmunkTimings from './voices/chipmunk-timings.json';
import NPC_PHRASES from './voices/phrases.json';
import { defaultStressText, getStressOverride, loadSynthesizedVoice, type NpcPhrase } from './voices/NpcStress';
import { npcVoiceEngine } from './voices/AirwayTuning';
import type { NpcSongId } from './voices/npcSongs';
import type { SpeechViseme, VisemeCue } from './voices/SpeechViseme';
import { singingPoseAt, type SingingTrack } from './voices/SingingExpression';
import type { LyricCue } from './voices/physical/renderStudioVoice';
import { RELEASE, playBuffer, playStream, type VoiceStream } from './voices/VoiceStream';
import type { FaceAnimation, SpeakingMood } from '../character/FaceAnimation';

export { NPC_PHRASES };
export type { NpcPhrase };
export const NPC_GAME_VOICE_STYLE = 'chipmunk';

export function getNpcSpeechLanguage(): NpcSpeechLanguage {
  return userSettings.npcVoiceLanguage === 'auto' ? getLang() : userSettings.npcVoiceLanguage;
}

interface Subtitle {
  name: string;
  text: string;
}

interface Speaker {
  cognition?: { readonly speechProfile: DialogueAct['voice'] };
  name: string;
  slot?: number;
  singing?: NpcSongId | null;
  model?: { faceAnimation: FaceAnimation };
}

interface Voice {
  speaker: Speaker | null;
  priority: boolean;
  source?: Pick<AudioBufferSourceNode, 'onended' | 'stop' | 'disconnect' | 'context'>;
  panner?: PannerNode;
  stopMouth?: () => void;
}

interface SingingVoice extends Voice {
  preparation: AbortController;
  position: SoundPos;
  onStop: () => void;
  lyrics?: readonly LyricCue[];
  backing?: readonly (Speaker | null)[];
  startedAt?: number;
  subtitle?: Subtitle;
}

const SONG_RADIUS = 18;
const QUICK_REPLY = 0.1;

const speechMoods: Partial<Record<NpcPhrase, SpeakingMood>> = {
  morning: 'happy', hello: 'happy', hi: 'happy', evening: 'happy', thanks: 'happy',
  done: 'proud', ready: 'proud', finished: 'proud',
};

function speechMouth(ctx: AudioContext, buffer: AudioBuffer, start: number, offset: number, duration: number,
  rate: number, visemes?: readonly VisemeCue[]): () => SpeechViseme {
  if (visemes?.length) {
    let cursor = 0;
    return () => {
      const time = offset + (ctx.currentTime - start) * rate;
      if (time < offset) return 'rest';
      while (cursor < visemes.length && visemes[cursor].end <= time) cursor++;
      return visemes[cursor]?.shape ?? 'rest';
    };
  }
  const audio = buffer.getChannelData(0);
  const step = Math.max(1, Math.floor(buffer.sampleRate / 600));
  const end = Math.min(audio.length, Math.ceil((offset + duration) * buffer.sampleRate));
  return () => {
    const index = Math.floor((offset + (ctx.currentTime - start) * rate) * buffer.sampleRate);
    if (index < 0) return 'rest';
    let energy = 0;
    for (let i = index; i < Math.min(end, index + step * 12); i += step) energy += audio[i] ** 2;
    return energy > 0.075 ? 'open' : energy > 0.004 ? 'narrow' : 'rest';
  };
}

const voiceUrls: Record<Exclude<NpcVoiceStyle, 'chipmunk'>, Record<Lang, string>> = {
  modern: {
    en: new URL('./voices/en.mp3', import.meta.url).href,
    uk: new URL('./voices/uk.mp3', import.meta.url).href,
  },
  classic: {
    en: new URL('./voices/classic-en.mp3', import.meta.url).href,
    uk: new URL('./voices/classic-uk.mp3', import.meta.url).href,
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
  private song: SingingVoice | null = null;
  private readonly listenerEyes = { x: 0, y: 0, z: 0 };
  private nextAmbient = 0;
  private line: Subtitle | null = null;
  private subtitleTimer?: number;
  private dialogueVoice: Voice | null = null;
  private lastDialogueEnd = -Infinity;
  private renderingDialogue = false;
  private pendingDialogue: (() => void) | null = null;
  private dialogueSubtitle: Subtitle | null = null;
  private readonly listeners = new Set<() => void>();

  /** The first lines of the simulated voice take several times longer than the next ones, so a few are spoken silently. */
  public async warmUp(): Promise<void> {
    if (npcVoiceEngine() !== 'airway') return;
    const lang = getNpcSpeechLanguage();
    for (const phrase of ['wait', 'morning', 'follow'] as const) {
      const voice = await loadSynthesizedVoice(phrase, lang, NPC_GAME_VOICE_STYLE, defaultStressText(phrase, lang));
      await voice?.stream?.complete;
    }
  }

  public readonly getSubtitle = (): Subtitle | null => this.line ?? this.song?.subtitle ?? null;
  public readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  public get ambientReady(): boolean {
    return performance.now() >= this.nextAmbient && this.readyForCrewLine;
  }

  public get readyForCrewLine(): boolean {
    return !this.song && !this.dialogueVoice && !this.renderingDialogue && this.line === null;
  }

  public canGreet(speaker: Speaker, day: number): boolean {
    return this.greetedDay.get(speaker) !== day;
  }

  public stopDialogue(): void {
    this.pendingDialogue = null;
    if (this.dialogueVoice) this.stop(this.dialogueVoice);
    this.dialogueVoice = null;
    if (this.dialogueSubtitle && this.line === this.dialogueSubtitle) this.clearSubtitle();
    this.dialogueSubtitle = null;
  }

  /** Local dynamic speech shares the same positional mixer and voice cap as fixed barks. */
  public async speakDialogue(speaker: Speaker, text: string, lang: Lang, pos: SoundPos, listener: SoundPos,
    mood: SpeakingMood, delivery: DialogueDelivery, direct: boolean, subtitleText = text, continuation = false): Promise<void> {
    const radius = direct ? 12 : 8;
    if (!text || document.hidden || this.song || (!direct && !(continuation ? this.readyForCrewLine : this.ambientReady)) ||
        (pos.x - listener.x) ** 2 + (pos.y - listener.y) ** 2 + (pos.z - listener.z) ** 2 >= radius ** 2) return;
    if (direct) this.stopDialogue();
    this.setListenerEyes(listener);
    this.nextAmbient = Math.max(this.nextAmbient, performance.now() + 4500);
    if (!direct) {
      this.dialogueSubtitle = this.line = { name: speaker.name, text: subtitleText };
      this.publish();
      this.scheduleSubtitleClear(Math.max(2, subtitleText.length / 18));
    }
    const ctx = audioEngine.context;
    if (!ctx || !audioEngine.canPlayVoice) return;
    if (this.renderingDialogue) {
      if (direct) this.pendingDialogue = () => {
        void this.speakDialogue(speaker, text, lang, pos, listener, mood, delivery, direct, subtitleText, continuation);
      };
      return;
    }
    const cheap = this.mobile || userSettings.graphicsQuality === 'performance';
    if (direct) for (const voice of this.playing) this.stop(voice);
    if (this.playing.size >= (cheap ? 1 : 2)) return;
    const voice: Voice = { speaker, priority: direct };
    const replyFrom = direct ? ctx.currentTime : this.lastDialogueEnd;
    this.dialogueVoice = voice;
    this.playing.add(voice);
    this.renderingDialogue = true;
    try {
      const { renderStudioVoice } = await import('./voices/physical/renderStudioVoice');
      const rendered = await renderStudioVoice(text, lang, true, { dialogue: delivery, stream: true });
      if (this.dialogueVoice !== voice || !this.playing.has(voice) || !rendered || document.hidden || !audioEngine.canPlayVoice) return;
      // Count synthesis, the previous buffer's tail and any simulation wait towards the pause.
      // A player who has just chosen a line expects the answer at once.
      const pause = direct ? Math.min(QUICK_REPLY, delivery.responseDelay) : delivery.responseDelay;
      const delay = Math.max(0, replyFrom + pause - ctx.currentTime);
      if (this.startVoice(voice, ctx, rendered.buffer, {
        delay,
        offset: 0, duration: rendered.buffer.duration, rate: 1, mood, visemes: rendered.visemes, stream: rendered.stream,
        position: { x: pos.x, y: pos.y + 0.45, z: pos.z }, radius, cheap,
      })) {
        this.lastDialogueEnd = ctx.currentTime + delay + (rendered.speechEnd ?? rendered.buffer.duration);
        if (this.dialogueSubtitle && this.line === this.dialogueSubtitle) {
          this.scheduleSubtitleClear(delay + rendered.buffer.duration);
        }
      }
    } catch {
      // The choice and subtitle already exist when synthesis is unavailable.
    } finally {
      this.renderingDialogue = false;
      if (this.dialogueVoice === voice && !voice.source) {
        this.stop(voice);
        this.dialogueVoice = null;
      }
      const pending = this.pendingDialogue;
      this.pendingDialogue = null;
      pending?.();
    }
  }

  public greet(speaker: Speaker, pos: SoundPos, listener: SoundPos, day: number, hour: number, direct = false): boolean {
    if (!this.canGreet(speaker, day)) return false;
    const phrase = hour < 11 ? 'morning' : hour >= 18 ? 'evening' : Math.random() < 0.5 ? 'hello' : 'hi';
    if (!this.say(speaker, phrase, pos, listener, direct)) return false;
    this.greetedDay.set(speaker, day);
    return true;
  }

  public say(speaker: Speaker, phrase: NpcPhrase, pos: SoundPos, listener: SoundPos, priority = false): boolean {
    if (speaker.singing || this.song?.speaker === speaker) return false;
    const cheap = this.mobile || userSettings.graphicsQuality === 'performance';
    const radius = priority ? 18 : cheap ? 10 : 14;
    const distanceSq = (pos.x - listener.x) ** 2 + (pos.y - listener.y) ** 2 + (pos.z - listener.z) ** 2;
    if (distanceSq >= radius ** 2 || document.hidden) return false;
    this.setListenerEyes(listener);
    const now = performance.now();
    if (!priority && (!this.ambientReady || now - (this.lastAmbient.get(speaker) ?? -Infinity) < 32_000)) return false;
    if (!priority) {
      this.nextAmbient = now + 14_000;
      this.lastAmbient.set(speaker, now);
    } else {
      this.nextAmbient = Math.max(this.nextAmbient, now + 4_000);
    }
    const lang = getNpcSpeechLanguage();
    const style = NPC_GAME_VOICE_STYLE;
    const rate = 1;
    const duration = voiceTimings[style][lang === 'ru' ? 'uk' : lang][phrase][1];
    const subtitle = { name: speaker.name, text: NPC_PHRASES[phrase][lang] };
    this.line = subtitle;
    this.publish();
    this.scheduleSubtitleClear(duration / rate);
    void this.play(phrase, lang, style, speaker, priority, rate, { x: pos.x, y: pos.y + 0.45, z: pos.z }, radius, cheap, (seconds) => {
      if (this.line === subtitle) this.scheduleSubtitleClear(seconds / rate);
    });
    return true;
  }

  public stopPreview(): void {
    for (const voice of this.playing) if (!voice.speaker) this.stop(voice);
  }

  public async preview(phrase: NpcPhrase, lang: NpcSpeechLanguage, style: NpcVoiceStyle = NPC_GAME_VOICE_STYLE,
    character?: CharacterVoice): Promise<boolean> {
    this.clear();
    return this.play(phrase, lang, style, null, true, 1, undefined, 0, false, undefined, character);
  }

  public async sing(speaker: Speaker, position: SoundPos, id: NpcSongId, onStop: () => void,
    lineup: Promise<(Speaker | null)[]>, backing: readonly Speaker[] = []): Promise<boolean> {
    const ctx = audioEngine.context;
    if (!ctx || !audioEngine.canPlayVoice) {
      onStop();
      return false;
    }

    this.stopSong();
    for (const voice of this.playing) {
      if (voice.speaker === speaker) this.stop(voice);
    }
    if (this.line?.name === speaker.name) this.clearSubtitle();
    const voice: SingingVoice = {
      speaker, priority: true, onStop, preparation: new AbortController(), position: { x: position.x, y: position.y + 0.45, z: position.z },
    };
    this.song = voice;
    const lang = getNpcSpeechLanguage();
    const cast = [speaker, ...backing].map(s => s.slot === undefined ? undefined : characterVoice(s.slot + 1, s.cognition?.speechProfile));
    const rendered = await prepareLocalSong(id, lang, voice.preparation.signal, cast).catch(() => null);
    if (this.song !== voice) return true;
    const singers = rendered ? await lineup : [];
    if (this.song !== voice) return true;
    for (const other of this.playing) {
      if (other.speaker && singers.includes(other.speaker)) this.stop(other);
    }
    voice.lyrics = rendered?.lyrics;
    voice.backing = singers;
    voice.startedAt = ctx.currentTime;
    if (rendered && audioEngine.canPlayVoice && this.startVoice(voice, ctx, rendered.buffer, {
      offset: 0, duration: rendered.buffer.duration, rate: 1, mood: 'happy',
      visemes: rendered.visemes, songExpressions: rendered.songExpressions, stream: rendered.stream,
      position: voice.position, radius: SONG_RADIUS, cheap: this.mobile || userSettings.graphicsQuality === 'performance',
    })) {
      const stopLead = voice.stopMouth;
      const stops: (() => void)[] = [];
      singers.forEach((singer, i) => {
        const part = rendered.backingParts?.[i];
        if (!singer?.model) return;
        // Songs without isolated backing cues still get a supporting dance.
        const track = part?.expression ?? rendered.songExpressions;
        const start = voice.startedAt! + (part?.delay ?? 0);
        stops.push(singer.model.faceAnimation.speak('happy',
          part ? speechMouth(ctx, rendered.buffer, start, 0, rendered.buffer.duration, 1, part.visemes) : () => 'rest',
          this.listenerEyes, track && singingPoseAt(track, () => ctx.currentTime - start)));
      });
      voice.stopMouth = () => {
        stopLead?.();
        for (const stop of stops) stop();
      };
      return true;
    }
    this.stop(voice);
    return false;
  }

  private setListenerEyes(listener: SoundPos): void {
    this.listenerEyes.x = listener.x;
    this.listenerEyes.y = listener.y + 0.53;
    this.listenerEyes.z = listener.z;
  }

  public updateListener(listener: SoundPos): void {
    this.setListenerEyes(listener);
    const pos = this.song?.position;
    if (pos && (pos.x - listener.x) ** 2 + (pos.y - listener.y) ** 2 + (pos.z - listener.z) ** 2 >= SONG_RADIUS ** 2) {
      this.stopSong();
    }
    const song = this.song;
    if (song?.lyrics && song.source && song.startedAt !== undefined && song.speaker) {
      const time = song.source.context.currentTime - song.startedAt;
      const cue = song.lyrics.find(cue => cue.start <= time && time < cue.end), text = cue?.text;
      if (text !== song.subtitle?.text) {
        const singer = cue?.singer && song.backing?.[cue.singer - 1] || song.speaker;
        song.subtitle = text ? { name: singer.name, text } : undefined;
        this.publish();
      }
    }
  }

  public stopSong(): void {
    if (this.song) this.stop(this.song);
  }

  private async play(
    phrase: NpcPhrase, lang: NpcSpeechLanguage, style: NpcVoiceStyle, speaker: Speaker | null, priority: boolean, rate: number,
    position?: SoundPos, radius = 0, cheap = false, onStart?: (duration: number) => void,
    previewCharacter?: CharacterVoice,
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
    let [offset, duration] = voiceTimings[style][lang === 'ru' ? 'uk' : lang][phrase];
    let buffer: AudioBuffer | null = null;
    let visemes: readonly VisemeCue[] | undefined, stream: VoiceStream | undefined;
    const override = style !== 'classic' ? getStressOverride(phrase, lang) : undefined;
    if (style !== 'classic' || lang === 'ru') {
      const character = speaker?.slot === undefined ? previewCharacter : characterVoice(speaker.slot + 1, speaker.cognition?.speechProfile);
      const rendered = await loadSynthesizedVoice(phrase, lang, style, override ?? defaultStressText(phrase, lang), character);
      if (rendered) {
        ({ buffer, visemes, stream } = rendered);
        offset = 0;
        duration = buffer.duration;
      } else if (!speaker && override !== undefined) {
        this.stop(voice);
        return false;
      }
    }
    if (!this.playing.has(voice)) return false;
    if (!buffer && style !== 'chipmunk' && lang !== 'ru') buffer = await loadVoice(voiceUrls[style][lang], ctx);
    if (!this.playing.has(voice)) return false;
    const stale = speaker && (lang !== getNpcSpeechLanguage() || performance.now() - requestedAt > 1800);
    if (!buffer || stale || !audioEngine.canPlayVoice) {
      this.playing.delete(voice);
      return false;
    }

    const started = this.startVoice(voice, ctx, buffer, {
      offset, duration, rate, position, radius, cheap, mood: speechMoods[phrase] ?? 'calm', visemes, stream,
    });
    if (started) onStart?.(duration);
    return started;
  }

  private startVoice(
    voice: Voice, ctx: AudioContext, buffer: AudioBuffer,
    { offset, duration, rate, position, radius, cheap, mood, visemes, songExpressions, stream, delay = 0 }: {
      stream?: VoiceStream;
      delay?: number;
      offset: number; duration: number; rate: number; position?: SoundPos; radius: number; cheap: boolean; mood: SpeakingMood;
      visemes?: readonly VisemeCue[];
      songExpressions?: SingingTrack;
    },
  ): boolean {
    if (position) voice.panner = audioEngine.createPanner(position, voice.priority ? 5 : 3, radius, 'voice', cheap) ?? undefined;
    const output = voice.panner ?? audioEngine.channel('voice');
    if (!output) {
      this.stop(voice);
      return false;
    }
    const start = ctx.currentTime + delay;
    if (stream && !stream.finished) voice.source = playStream(ctx, stream, output, start);
    else {
      voice.source = playBuffer(ctx, buffer, output, start, offset, duration, rate);
    }
    voice.source.onended = () => this.stop(voice, true);
    if (voice.speaker?.model) {
      const expression = songExpressions && singingPoseAt(songExpressions, () => offset + (ctx.currentTime - start) * rate);
      voice.stopMouth = voice.speaker.model.faceAnimation.speak(mood,
        speechMouth(ctx, buffer, start, offset, duration, rate, visemes), this.listenerEyes, expression);
    }
    return true;
  }

  private stop(voice: Voice, ended = false): void {
    this.playing.delete(voice);
    voice.stopMouth?.();
    const { source, panner } = voice;
    if (source) source.onended = null;
    const unplug = () => { source?.disconnect(); panner?.disconnect(); };
    if (source && !ended) {
      source.stop();
      window.setTimeout(unplug, RELEASE * 3000); // The voice still has to fade out.
    } else unplug();
    if (this.song === voice) {
      const song = this.song;
      this.song = null;
      song.preparation.abort();
      if (song.subtitle) this.publish();
      song.onStop();
    }
    if (this.dialogueVoice === voice) {
      if (!ended) this.lastDialogueEnd = -Infinity;
      this.dialogueVoice = null;
    }
  }

  private scheduleSubtitleClear(duration: number): void {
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
    this.stopDialogue();
    this.stopSong();
    for (const voice of this.playing) this.stop(voice);
    this.clearSubtitle();
  }
}
