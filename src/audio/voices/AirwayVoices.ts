import type { AirwayTuning } from './AirwayTuning';
import { controlDefault, type AirwayControl } from './airwayControls';
import type { CharacterVoice } from './CharacterVoice';
import { registerVoice } from './CharacterVoice';

type Person = Omit<CharacterVoice, 'gender'> & {
  /** Length of the mouth against the measured speaker, whose colour corrections move along with it. */
  size: number;
  tuning: AirwayTuning;
};

// The simulated airway speaks with two young voices: a sparkling girl and a teenage boy.
const voices: Record<'feminine' | 'masculine', Person> = {
  feminine: {
    pitch: 5.9, resonance: 1.304, size: 1.45, oqBase: 0.57, breathiness: 0.95, pace: 1.03, expression: 1.15,
    tuning: {
      airway: { phase: 50, edge: 2.1, rough: 0.25 },
      speech: { range: 4.2, peak: 1.8, wave: 0.05, drift: 0.25, smile: 0.05, fall: 0.5, curl: 2 },
    },
  },
  masculine: {
    pitch: -5.6, resonance: 1.007, size: 1.12, oqBase: 0.53, breathiness: 0.85, pace: 1.03, expression: 1.05,
    tuning: {
      airway: { phase: 50, edge: 2.1, rough: 0.25 },
      speech: { range: 4.2, peak: 1.8, smile: 0.05, fall: 0.75, curl: 1 },
    },
  },
};

/** What a slider shows for this worker before anything is changed. */
export const voiceDefault = (control: AirwayControl, gender: CharacterVoice['gender']): number =>
  voices[gender ?? 'feminine'].tuning[control.stage]?.[control.key] ?? controlDefault(control);

/** Gives a worker one of the two voices. What sets this worker apart from others, editor settings included, stays. */
export function airwayPerson(own: CharacterVoice | undefined, changes: AirwayTuning): { character: CharacterVoice; tuning: AirwayTuning } {
  const { size, tuning, ...voice } = voices[own?.gender ?? 'feminine'], usual = registerVoice(own?.gender), mouth = own ? own.resonance / usual.resonance : 1;
  return {
    character: {
      gender: own?.gender,
      pitch: voice.pitch + (own ? own.pitch - usual.pitch : 0),
      resonance: voice.resonance * mouth,
      oqBase: voice.oqBase + (own ? own.oqBase - usual.oqBase : 0),
      breathiness: voice.breathiness * (own?.breathiness ?? 1),
      pace: voice.pace * (own?.pace ?? 1),
      expression: voice.expression * (own?.expression ?? 1),
    },
    tuning: {
      ...changes,
      airway: { ...tuning.airway, ...changes.airway },
      speech: { ...tuning.speech, ...changes.speech },
      tone: { size: size * mouth, ...changes.tone },
    },
  };
}

// Held notes lay bare what speech hides: breath, rough folds and a loud hum. Consonants must carry over them.
const sung = { rough: 0.2, mist: 0.3, hum: 3.9, sharp: 0.3, shHiss: 0.1, chHiss: 0.14 };

/** The same person singing. The melody belongs to the score, so only the voice itself is taken over. */
export function airwaySinger(own: CharacterVoice | undefined, changes: AirwayTuning): { character: CharacterVoice; tuning: AirwayTuning } {
  const { character, tuning } = airwayPerson(own, changes);
  return { character, tuning: { ...tuning, speech: { smile: tuning.speech?.smile ?? 0 }, airway: { ...tuning.airway, ...sung, ...changes.airway } } };
}
