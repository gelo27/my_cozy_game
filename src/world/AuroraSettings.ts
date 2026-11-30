const STORAGE_KEY = 'skyAurora';
const MAX_SEED = 0x7fffffff;

const DEFAULTS = {
  enabled: false,
  color: '#18d9a8',
  intensity: 1,
  speed: 1,
  azimuth: 0,
  frequency: 0.35,
  seed: 0,
};

type AuroraSettings = typeof DEFAULTS;

function load(): AuroraSettings {
  try {
    const data = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<AuroraSettings> | null;
    const number = (value: unknown, fallback: number, max: number) =>
      typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(0, value)) : fallback;
    return {
      enabled: data?.enabled === true,
      color: typeof data?.color === 'string' && /^#[0-9a-f]{6}$/i.test(data.color) ? data.color : DEFAULTS.color,
      intensity: number(data?.intensity, DEFAULTS.intensity, 2),
      speed: number(data?.speed, DEFAULTS.speed, 3),
      azimuth: number(data?.azimuth, DEFAULTS.azimuth, 359),
      frequency: number(data?.frequency, DEFAULTS.frequency, 1),
      seed: Math.floor(number(data?.seed, DEFAULTS.seed, MAX_SEED)),
    };
  } catch {
    return { ...DEFAULTS };
  }
}

export function setAuroraSeed(seed: number): void {
  if (Number.isFinite(seed)) {
    setAuroraSettings({ seed: Math.floor(Math.min(MAX_SEED, Math.max(0, seed))) });
  }
}

export function generateAuroraSeed(): void {
  const offset = 1 + Math.floor(Math.random() * MAX_SEED);
  setAuroraSeed((auroraSettings.seed + offset) % (MAX_SEED + 1));
}

export const auroraSettings = load();

export function setAuroraSettings(patch: Partial<AuroraSettings>): void {
  Object.assign(auroraSettings, patch);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(auroraSettings));
  } catch {
    // The current session can still use the settings.
  }
}
