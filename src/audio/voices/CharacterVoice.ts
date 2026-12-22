import type { DialogueAct } from '../../npc/dialogue/DialogueProtocol';
import { uk } from '../../i18n/uk';
import { ukNameGender } from '../../npc/dialogue/UkrainianMorphology';

export const voiceDefaults = {
  profile: 'auto' as 'auto' | 'masculine' | 'feminine',
  pitch: 0, resonance: 0, pace: 0, softness: 0, expression: 0,
};
export type VoiceSettings = typeof voiceDefaults;
export const voiceLimits = { pitch: 4, resonance: 10, pace: 20, softness: 100, expression: 40 };
const settings = new Map<number, VoiceSettings>();
const storageKey = (id: number) => 'farm-npc-voice-v1.' + id;

export function voiceSettings(id: number): VoiceSettings {
  const cached = settings.get(id);
  if (cached) return cached;
  const result = { ...voiceDefaults };
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey(id)) ?? 'null');
    if (saved?.profile === 'masculine' || saved?.profile === 'feminine') result.profile = saved.profile;
    for (const key of Object.keys(voiceLimits) as (keyof typeof voiceLimits)[]) {
      if (Number.isFinite(saved?.[key]) && Math.abs(saved[key]) <= voiceLimits[key]) result[key] = saved[key];
    }
  } catch { /* Storage is optional. */ }
  settings.set(id, result);
  return result;
}

export function setVoiceSettings(id: number, next: VoiceSettings) {
  settings.set(id, { ...next });
  try {
    if (next === voiceDefaults) localStorage.removeItem(storageKey(id));
    else localStorage.setItem(storageKey(id), JSON.stringify(next));
    return true;
  } catch { return false; }
}

export function rosterGender(speaker: number) {
  return ukNameGender(uk[`worker.name${speaker - 1}` as keyof typeof uk]);
}

export function variation(seed: number) {
  const n = Math.sin(seed * 12.9898 + 7.31) * 43758.5453;
  return 2 * (n - Math.floor(n)) - 1;
}

/** The middle of a register, before anything personal is added. */
export function registerVoice(gender?: 'masculine' | 'feminine') {
  const register = gender === 'masculine' ? -1 : gender === 'feminine' ? 1 : 0;
  return { pitch: register * 2.85, resonance: 1 + register * 0.068, oqBase: 0.58 + register * 0.018 };
}

// Stable identity across turns. Pitch is in semitones, resonance scales the formants independently.
export function characterVoice(speaker: number, traits?: DialogueAct['voice']) {
  // Use the same roster as Ukrainian verb agreement even when playing in English.
  // Dialogue speaker IDs start at one, worker slots at zero.
  const tuning = voiceSettings(speaker);
  const gender = tuning.profile === 'auto' ? rosterGender(speaker) : tuning.profile;
  const usual = registerVoice(gender);
  const centered = (value = 0.5) => Math.max(-1, Math.min(1, 2 * value - 1));
  const lively = centered(traits?.expressive);
  const playful = centered(traits?.humor);
  const firm = centered(traits?.direct);
  const soft = (centered(traits?.polite) - firm) / 2;
  return {
    gender,
    pitch: tuning.pitch + usual.pitch + variation(speaker + 101) * 0.86 + lively * 0.58 + playful * 0.42 - firm * 0.32,
    resonance: usual.resonance + tuning.resonance / 100 + variation(speaker + 307) * 0.024 + playful * 0.023 - firm * 0.014,
    oqBase: usual.oqBase + tuning.softness * 0.0005 + soft * 0.037 + variation(speaker + 409) * 0.012,
    breathiness: 1 + tuning.softness * 0.002 + soft * 0.13 - lively * 0.045,
    pace: 1 + tuning.pace / 100 + centered(traits?.talkative) * 0.061 + firm * 0.018,
    expression: 1 + tuning.expression / 100,
  };
}

export type CharacterVoice = ReturnType<typeof characterVoice>;
