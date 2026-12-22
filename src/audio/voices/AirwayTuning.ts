import { airwayControls, soundDefaults, soundRows, tunedSounds, type AirwayStage, type SoundTable } from './airwayControls';

export type NpcVoiceEngine = 'airway' | 'classic';
/** Only the values that were changed by hand. The two voices of AirwayVoices.ts differ, so a value equal to
 * the engine's own one is a change too. */
export type AirwayTuning = Partial<Record<AirwayStage, Record<string, number>> &
  Record<SoundTable, Record<string, Record<string, number>>>>;

const ENGINE_KEY = 'farm-npc-voice-engine', TUNING_KEY = 'farm-npc-airway-tuning';
const stored = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };

let engine: NpcVoiceEngine | undefined;
let tuning: AirwayTuning | undefined;
let revision = 0;

export function npcVoiceEngine(): NpcVoiceEngine {
  if (!engine) {
    const saved = stored(ENGINE_KEY);
    engine = saved === 'airway' || saved === 'classic' ? saved : 'airway';
  }
  return engine;
}

let slowLines = 0;
/** Seconds of work per second of speech. A device that cannot keep up gets the earlier voice until the next
 * launch, unless the player chose this one. The first lines are slow everywhere, so a single one proves nothing. */
export function reportAirwayPace(pace: number): void {
  slowLines = pace > 0.85 ? slowLines + 1 : 0;
  if (slowLines >= 3 && engine === 'airway' && stored(ENGINE_KEY) !== 'airway') {
    engine = 'classic';
    revision++;
  }
}

const fits = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && value >= min && value <= max;

/** Keeps known values within their sliders, whatever the source holds. */
export function cleanTuning(source: any): AirwayTuning {
  const result: AirwayTuning = {};
  for (const { stage, key, min, max } of airwayControls) {
    const value = source?.[stage]?.[key];
    if (fits(value, min, max)) (result[stage] ??= {})[key] = value;
  }
  for (const table of Object.keys(soundRows) as SoundTable[]) for (const sound of tunedSounds) {
    const own = soundDefaults(table, sound);
    if (own) for (const [key, , min, max] of soundRows[table]) {
      const value = source?.[table]?.[sound]?.[key];
      if (fits(value, min, max) && value !== own[Number(key)]) ((result[table] ??= {})[sound] ??= {})[key] = value;
    }
  }
  return result;
}

export function airwayTuning(): AirwayTuning {
  if (!tuning) {
    try { tuning = cleanTuning(JSON.parse(stored(TUNING_KEY) ?? '{}')); } catch { tuning = {}; }
  }
  return tuning;
}

/** Changes with every edit, so finished lines are rendered anew. */
export const airwayRevision = () => `${npcVoiceEngine()}${revision}`;

function save(key: string, value: string): boolean {
  revision++;
  try { localStorage.setItem(key, value); return true; } catch { return false; }
}

export function setNpcVoiceEngine(next: NpcVoiceEngine): boolean {
  engine = next;
  return save(ENGINE_KEY, next);
}

export function setAirwayTuning(next: AirwayTuning): boolean {
  tuning = cleanTuning(next);
  return save(TUNING_KEY, JSON.stringify(tuning));
}
