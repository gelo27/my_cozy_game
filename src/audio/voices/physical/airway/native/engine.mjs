// The numeric half of the airway voice in WebAssembly (voice.c). Every stage of the voice takes an engine as its last
// argument and hands its loops over to it. Without one it runs its own JavaScript, which sounds the same.

const names = text => Object.fromEntries(text.split(',').map((name, i) => [name, i]));
// Both lists follow the enums of voice.c.
const TABLES = names('AREAS,LOGS,GN,GRIP,TIGHT,PLACE,SHUT,TARGET,WEIGHT,BENDS,FREES,OWN,OPEN,OUT,DRY,RAW,ROWS,STRENGTH,VOICE,LEVEL,AIRY,TILT,VIGOUR,AH,AF,RUSH,OQ,ASIDE,NF,NQ,BRIGHT,STRUCK,PALATE,NECK,DIM,ROUND,HISSING,TEETH,DARK,TROWS,HUES,GAIN,SPOTS,BURSTS,POW,POWH,PLAIN,HRAW,HGAIN,S0,S1,S2,S3,KEPT,SAMPLES');
const OPTIONS = names('CR,N,RATE,LEN,LOSS,DAMP,WALL,MIST,LIVELY,LATERAL,HOLLOW,DRAIN,KEEN,NARROW,BODY,THUD,EDGE,LEAK,OPENING,PRESS,BREATH,HISS,AIR,CROWN,CROWNAT,CROWNHISS,GLOSS,SCALE,TIMBRE,CALMBODY,CALMBEND,SKEW,PHASE,TEETHN');
const DOUBLES = new Set(['AREAS', 'LOGS', 'GRIP', 'TARGET', 'WEIGHT', 'BENDS', 'FREES', 'OWN', 'OUT', 'SPOTS', 'BURSTS', 'POW', 'POWH', 'PLAIN']);
const M = 24, BASIS = 10, MARGIN = 128;

let compiled;
/** Memory of finished lines, ready for the next ones. Two cover a line spoken over another. */
const spare = [], KEEP = 2;

/** Voices opened from now on use this module, or plain JavaScript if there is none. */
export function useVoiceModule(module) { compiled = module ?? undefined; spare.length = 0; }
export const usesVoiceModule = () => !!compiled;

/** A module of one instruction that only browsers with SIMD accept. */
export const hasSimd = () => WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]));

function borrow() {
  const used = spare.pop();
  if (used) {
    // Back to the state of a new instance: its variables as they were, its tables empty.
    const bytes = new Uint8Array(used.x.memory.buffer);
    bytes.fill(0, used.fresh.length); bytes.set(used.fresh);
    return used;
  }
  const x = new WebAssembly.Instance(compiled).exports;
  return { x, fresh: new Uint8Array(x.memory.buffer).slice(0, x.heap()) };
}

/** Room for one line: `frames` planner steps, `length` tract samples, `size` finished samples. Nothing without a module. */
export function openEngine({ N, total, segs }, tractRate, outRate, size) {
  if (!compiled) return;
  const own = borrow(), { x } = own, length = Math.ceil(total * tractRate), ratio = tractRate / outRate;
  const steps = Math.ceil(size / 48) + 2, list = segs.length + 1;
  const sizes = {
    AREAS: N * M, LOGS: N * M, GRIP: N * 9, TARGET: N * 4, WEIGHT: N * 4, BENDS: N * BASIS, FREES: N * M, OWN: N * M,
    OPEN: length, OUT: length, DRY: length + 2 * MARGIN, ROWS: 513 * (2 * Math.ceil(11 * Math.max(1, ratio)) + 4),
    TROWS: steps * 8, HUES: steps * 8, GAIN: steps, HRAW: steps, HGAIN: steps, SPOTS: list * 4, BURSTS: list * 2,
    RAW: size, POW: size + 1, POWH: size + 1, PLAIN: size + 1, S0: size, S1: size, S2: size, S3: size, KEPT: size, SAMPLES: size,
  };
  const places = {};
  for (const name in TABLES) places[name] = x.alloc((sizes[name] ?? N) * (DOUBLES.has(name) ? 8 : 4) + 16);
  // The resampler looks a little before the first sample and past the last one, where silence has to lie.
  places.DRY += MARGIN * 4;
  // Memory grows only above, so these views hold until the line is over.
  const { buffer } = x.memory, addresses = new Uint32Array(buffer, x.tab(), Object.keys(TABLES).length), options = new Float64Array(buffer, x.opt(), Object.keys(OPTIONS).length), v = {};
  for (const name in TABLES) {
    addresses[TABLES[name]] = places[name];
    v[name] = new (DOUBLES.has(name) ? Float64Array : Float32Array)(buffer, places[name], name === 'DRY' ? length : sizes[name] ?? N);
  }
  return {
    x, v, length,
    set(values) { for (const name in values) options[OPTIONS[name]] = values[name]; },
    /** Copies planner curves into their tables. */
    fill(rows) { for (const name in rows) v[name].set(rows[name].length > v[name].length ? rows[name].subarray(0, v[name].length) : rows[name]); },
    omit(name) { addresses[TABLES[name]] = 0; },
    /** Puts ready filters into a row of voice.c, from place `first` on. */
    filters(row, first, list) {
      const table = new Float64Array(buffer, row, (first + list.length) * 9);
      list.forEach((f, i) => { if (f) table.set([f.b0, f.b1, f.b2, f.a1, f.a2], (first + i) * 9); });
    },
    /** The line is over and its views are not used any more. */
    release() { if (compiled && spare.length < KEEP && !spare.includes(own)) spare.push(own); },
  };
}
