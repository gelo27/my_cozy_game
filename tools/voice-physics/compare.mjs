// Builds the listening test from the captured phrases: the shipped voice, the same
// filters with living vocal folds, and the full airway simulation.
// node tools/voice-physics/compare.mjs <work-dir> <out-dir>
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { OUT_RATE } from '../../src/audio/voices/physical/airway/dsp.mjs';
import { speakAirway } from '../../src/audio/voices/physical/airway/voice.mjs';
import { finish, renderFilters } from './filters.mjs';

const [work, outDir] = process.argv.slice(2);
const rms = x => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
const speech = (x, plan) => { // Level over vowels only, so a louder с cannot make a voice quieter.
  const parts = plan.segs.filter(s => s.isVowel).flatMap(s => [...x.subarray(Math.round(s.t0 * OUT_RATE), Math.round(s.t1 * OUT_RATE))]);
  return rms(parts);
};
const silence = s => new Float32Array(Math.round(s * OUT_RATE));
const join1 = parts => { const o = new Float32Array(parts.reduce((n, p) => n + p.length, 0)); let k = 0; for (const p of parts) { o.set(p, k); k += p.length; } return o; };
function wav(samples) {
  const b = Buffer.alloc(44 + samples.length * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + samples.length * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(OUT_RATE, 24); b.writeUInt32LE(OUT_RATE * 2, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((v, i) => b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), 44 + i * 2));
  return b;
}

const names = ['now', 'folds', 'tract'], voices = names.map(() => []), all = [], spent = [0, 0];
let seconds = 0;
for (const file of readdirSync(work).filter(f => /^\d\.json$/.test(f)).sort()) {
  const take = JSON.parse(readFileSync(join(work, file))), raw = readFileSync(join(work, file.replace('json', 'f32')));
  const now = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length)), seed = parseInt(file) + 1;
  seconds += take.plan.total;
  let t = performance.now();
  const folds = finish(renderFilters(take, { folds: true, seed }), take.bass);
  spent[0] += performance.now() - t; t = performance.now();
  const { samples: tract, segs } = speakAirway(take), human = { plan: { segs } };
  spent[1] += performance.now() - t;
  const set = [now, folds, tract].map((x, i) => { const g = 0.12 / speech(x, i === 2 ? human.plan : take.plan); return x.map(v => v * g); });
  const peak = Math.max(...set.map(x => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0))), g = Math.min(1, 0.95 / peak);
  if (!set.every(x => x.every(Number.isFinite))) throw Error('non-finite sample in ' + file);
  console.log(take.text, '| crest', set.map(x => (x.reduce((m, v) => Math.max(m, Math.abs(v)), 0) / rms(x)).toFixed(1)).join(' '),
    '| largest step', set.map(x => x.reduce((m, v, i) => i ? Math.max(m, Math.abs(v - x[i - 1])) : 0, 0).toFixed(2)).join(' '));
  set.forEach((x, i) => { const y = x.map(v => v * g); voices[i].push(y, silence(0.5)); all.push(y, silence(0.45)); });
  all.push(silence(0.8));
}
mkdirSync(outDir, { recursive: true });
// Offsets let the checks find each phrase again, since the third voice is paced differently.
writeFileSync(join(work, 'lengths.json'), JSON.stringify(voices.map(v => v.map(x => x.length))));
names.forEach((n, i) => writeFileSync(join(outDir, n + '.wav'), wav(join1(voices[i]))));
writeFileSync(join(outDir, 'compare.wav'), wav(join1(all)));
console.log(`ms per second of speech: folds ${(spent[0] / seconds).toFixed(0)}, airway ${(spent[1] / seconds).toFixed(0)}; compare.wav ${(join1(all).length / OUT_RATE).toFixed(1)} s`);
