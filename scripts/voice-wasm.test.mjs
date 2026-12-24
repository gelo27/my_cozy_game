import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { createServer } from 'vite';
import { openAirway, speakAirway } from '../src/audio/voices/physical/airway/voice.mjs';
import { hasSimd, useVoiceModule, usesVoiceModule } from '../src/audio/voices/physical/airway/native/engine.mjs';

const compiled = kind => new WebAssembly.Module(readFileSync(new URL(`../src/audio/voices/physical/airway/native/voice-${kind}.wasm`, import.meta.url)));
const modules = { simd: compiled('simd'), plain: compiled('plain') };

let server, planUtterance, registerInfo, characterVoice, airwayPerson, airwaySinger, controls, scores;
before(async () => {
  server = await createServer({
    configFile: false, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, watch: null, ws: false },
  });
  ({ planUtterance, registerInfo } = await server.ssrLoadModule('/src/audio/voices/physical/articulatory/planner.ts'));
  ({ characterVoice } = await server.ssrLoadModule('/src/audio/voices/CharacterVoice.ts'));
  ({ airwayPerson, airwaySinger } = await server.ssrLoadModule('/src/audio/voices/AirwayVoices.ts'));
  ({ airwayControls: controls } = await server.ssrLoadModule('/src/audio/voices/airwayControls.ts'));
  scores = JSON.parse(readFileSync(new URL('../src/audio/voices/npcSongScores.json', import.meta.url)));
});
after(async () => { useVoiceModule(); await server?.close(); });

/** A take is used up by the voice, so every rendering plans its own. */
function line(text, lang, speaker, changes = {}, song) {
  const { character: c, tuning } = (song ? airwaySinger : airwayPerson)(characterVoice(speaker), changes);
  const basePitch = 278 * 2 ** (c.pitch / 12), timbre = 1.24 * c.resonance;
  const plan = planUtterance(text, {
    basePitch, timbre, speed: song ? 1 : c.pace, expressiveness: 1.35, robotMode: false, chipmunkMode: true,
    oqBase: c.oqBase, breathiness: c.breathiness, nasalBias: 0,
  }, { lang, song, intonation: c.expression });
  return [{ plan, timbre, basePitch, oqBase: c.oqBase, bass: registerInfo(basePitch, timbre).bass }, tuning];
}
function render(module, ...args) {
  useVoiceModule(module);
  return speakAirway(...line(...args)).samples;
}
/** How far the difference lies below the sound itself, in dB. */
function closeness(a, b) {
  assert.equal(a.length, b.length);
  let sound = 0, error = 0;
  for (let i = 0; i < a.length; i++) { sound += a[i] ** 2; error += (a[i] - b[i]) ** 2; }
  assert.ok(sound > 0);
  return 10 * Math.log10(sound / error);
}

const LINES = [
  ['Привіт! Сьогодні чудова погода, правда? Я щойно посадила пшеницю.', 'uk', 1],
  ['Доброго ранку, сусіде! Лопата біля річки, ґанок, дзвін, джміль, щука, ключ.', 'uk', 2],
  ['Доброе утро! Рыжая белка жуёт шишку.', 'ru', 3],
  ['Hello there! The wheat is ready, let us harvest it before the rain.', 'en', 4],
  ['Так.', 'uk', 5],
];

test('both voice modules speak like the JavaScript voice', () => {
  for (const args of LINES) {
    const plain = render(undefined, ...args);
    for (const [kind, module] of Object.entries(modules)) {
      const db = closeness(plain, render(module, ...args));
      assert.ok(db > 100, `${kind}: ${args[0]} ${db.toFixed(0)} dB`);
    }
  }
});

test('a song sounds the same through the voice module', () => {
  const entry = scores.scores.uk_birthday.uk, song = scores.pool[entry.song];
  const plain = render(undefined, song.text, entry.lang, 2, {}, structuredClone(song));
  const db = closeness(plain, render(modules.simd, song.text, entry.lang, 2, {}, structuredClone(song)));
  assert.ok(db > 100, `${db.toFixed(0)} dB`);
});

test('every voice slider keeps both engines together at its ends', () => {
  const failed = [];
  for (const end of ['min', 'max']) for (const stage of new Set(controls.map(c => c.stage))) for (const c of controls.filter(c => c.stage === stage)) {
    const args = ['Жаба лізе, шум.', 'uk', 1, { [stage]: { [c.key]: c[end] } }];
    const db = closeness(render(undefined, ...args), render(modules.simd, ...args));
    if (!(db > 80)) failed.push(`${stage}.${c.key}=${c[end]}: ${db.toFixed(0)} dB`);
  }
  assert.deepEqual(failed, []);
});

test('lines worked out in turns and in reused memory do not touch each other', () => {
  const alone = LINES.map(args => render(modules.simd, ...args));
  useVoiceModule(modules.simd);
  for (let round = 0; round < 2; round++) {
    const open = LINES.map(args => openAirway(...line(...args))).map(o => ({ o, pieces: o.pieces() }));
    for (let left = open.slice(); left.length;) left = left.filter(l => !l.pieces.next().done);
    open.forEach(({ o }, i) => assert.deepEqual(o.samples, alone[i]));
  }
});

test('the voice falls back to JavaScript without a module', () => {
  assert.equal(hasSimd(), true); // Node has it. The probe itself must be a valid module.
  useVoiceModule();
  assert.equal(usesVoiceModule(), false);
  assert.ok(speakAirway(...line(...LINES[4])).samples.some(v => Math.abs(v) > 0.1));
});
