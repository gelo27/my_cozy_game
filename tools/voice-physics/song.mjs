// Sings a song of the game with the airway voice and mixes it with the game's own guitar.
// node tools/voice-physics/song.mjs <work-dir> <out.wav>
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { OUT_RATE } from '../../src/audio/voices/physical/airway/dsp.mjs';
import { speakAirway } from '../../src/audio/voices/physical/airway/voice.mjs';

const root = resolve(import.meta.dirname, '../..'), work = resolve(process.argv[2]), file = resolve(process.argv[3]);
mkdirSync(work, { recursive: true });
const { build } = createRequire(join(root, 'node_modules/vite/package.json'))('esbuild');
const shared = { bundle: true, loader: { '.mp3': 'dataurl' }, define: { 'import.meta.url': '"http://localhost/"' } };
const physical = './src/audio/voices/physical/';

await build({ ...shared, format: 'esm', platform: 'node', outfile: join(work, 'plan.mjs'), stdin: { resolveDir: root, loader: 'ts', contents: `
  export { prepareSongPlan } from '${physical}SongPlanner';
  export { chyiaTinScore } from '${physical}ChyiaTin';
  export { registerInfo } from '${physical}articulatory/planner';` } });
const { prepareSongPlan, chyiaTinScore, registerInfo } = await import(pathToFileURL(join(work, 'plan.mjs')));
const plan = prepareSongPlan({ song: chyiaTinScore(), lang: 'uk' }).lead, timbre = 1.24, basePitch = 278;

// Held notes lay bare what speech hides: breath, rough folds and a loud hum. Consonants must carry over them.
const sung = { rough: 0.2, mist: 0.04, hum: 3.9, sharp: 0.3, shHiss: 0.1, chHiss: 0.14 };

const started = performance.now();
const { samples: vocal, segs } = speakAirway({ plan, timbre, basePitch, oqBase: 0.58, bass: registerInfo(basePitch, timbre).bass }, { airway: sung });
console.log(`sung in ${((performance.now() - started) / 1000).toFixed(1)} s for ${plan.total.toFixed(1)} s of song`);
if (!vocal.every(Number.isFinite)) throw Error('non-finite sample');
writeFileSync(join(work, 'vocal.f32'), vocal);
writeFileSync(join(work, 'segs.json'), JSON.stringify(segs.map(({ type, key, t0, t1, songMidi, isVowel, isStressed }) => ({ type, key, t0, t1, songMidi, isVowel, isStressed }))));

// The guitar and the room need the browser's audio engine, exactly as in the game.
const page = await build({ ...shared, write: false, external: ['*.worker.ts'], stdin: { resolveDir: root, loader: 'ts', contents: `
  import { chyiaTinScore, mixChyiaTin } from '${physical}ChyiaTin';
  import { prepareSongPlan } from '${physical}SongPlanner';
  import { renderStudioVoice } from '${physical}renderStudioVoice';
  const post = (name: string, body: BodyInit) => fetch('/?' + name, { method: 'POST', body });
  (async () => {
    const data = new Float32Array(await (await fetch('/vocal')).arrayBuffer());
    const ctx = new OfflineAudioContext(1, data.length, ${OUT_RATE}), buffer = ctx.createBuffer(1, data.length, ${OUT_RATE});
    buffer.getChannelData(0).set(data);
    const source = ctx.createBufferSource(); source.buffer = buffer; source.start();
    mixChyiaTin(ctx, source, ctx.destination, ${plan.segs[0].t0});
    await post('mix', (await ctx.startRendering()).getChannelData(0));
    const song = chyiaTinScore();
    const now = await renderStudioVoice(song.text, 'uk', true, { song, mix: mixChyiaTin, prepared: prepareSongPlan({ song, lang: 'uk' }) });
    await post('now', now!.buffer.getChannelData(0));
    await post('done', '');
  })().catch(e => post('error', String(e.stack)));` } });
const parts = {}, finished = Promise.withResolvers();
const server = createServer(async (req, res) => {
  if (req.url === '/vocal') return res.end(Buffer.from(vocal.buffer));
  if (req.url === '/app.js') return res.setHeader('Content-Type', 'text/javascript; charset=utf-8').end(page.outputFiles[0].text);
  if (req.method === 'GET') return res.setHeader('Content-Type', 'text/html; charset=utf-8').end('<script src="/app.js"></script>');
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  res.end();
  const name = req.url.slice(2), body = Buffer.concat(chunks);
  if (name === 'done') finished.resolve(); else if (name === 'error') finished.reject(Error(body.toString()));
  else parts[name] = new Float32Array(new Uint8Array(body).buffer);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const chrome = spawn(process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  ['--headless', '--no-first-run', '--disable-background-networking', '--disable-extensions',
    '--user-data-dir=' + mkdtempSync(join(work, 'chrome-')), `http://127.0.0.1:${server.address().port}/`], { windowsHide: true, stdio: 'ignore' });
chrome.on('error', finished.reject);
const timer = setTimeout(() => finished.reject(Error('timeout')), 120000);
try { await finished.promise; } finally { clearTimeout(timer); chrome.kill(); server.close(); server.closeAllConnections(); }

function wav(samples) {
  const top = samples.reduce((m, v) => Math.max(m, Math.abs(v)), 0), b = Buffer.alloc(44 + samples.length * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + samples.length * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(OUT_RATE, 24); b.writeUInt32LE(OUT_RATE * 2, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((v, i) => b.writeInt16LE(Math.round(v / top * 0.9 * 32767), 44 + i * 2));
  return b;
}
writeFileSync(file, wav(parts.mix));
writeFileSync(join(work, 'vocal.wav'), wav(vocal));
writeFileSync(join(work, 'now.wav'), wav(parts.now));
