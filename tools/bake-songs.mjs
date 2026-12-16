// node tools/bake-songs.mjs after changing song scores, synthesis or singing animations.
// Uses Chrome, Python and the same LAME installation as bake-npc-voices.
import { build } from 'esbuild';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';

// --check builds the real playback module with Vite and measures local Chrome decoding.
const check = process.argv.includes('--check');
const assets = new Map();
let script;
if (check) {
  const vite = await import('vite');
  const { output } = await vite.build({ configFile: false, publicDir: false, logLevel: 'error',
    build: { write: false, rollupOptions: { input: 'tools/check-songs-browser.js' } } });
  for (const item of output) {
    if (item.type === 'asset') assets.set('/' + item.fileName, item.source);
    else if (item.isEntry) script = item.code;
  }
} else {
  // Pass a song id to regenerate just that recording, e.g. node tools/bake-songs.mjs uk_ieva.
  const bundle = await build({ entryPoints: ['tools/bake-songs-browser.js'], bundle: true, write: false,
    define: { SONG_ID: JSON.stringify(process.argv[2] ?? '') } });
  script = bundle.outputFiles[0].text;
}
const dir = 'src/audio/voices/songs';
mkdirSync(dir, { recursive: true });
const profile = mkdtempSync(join(tmpdir(), 'npc-songs-'));
const token = '/' + randomUUID();
const done = Promise.withResolvers();
const server = createServer(async (req, res) => {
  if (assets.has(req.url)) return res.end(assets.get(req.url));
  if (req.url !== token) return res.writeHead(404).end();
  if (req.method === 'GET') {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.end('<script type="module">' + script + '</script>');
  }
  try {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const data = Buffer.concat(chunks);
    const id = req.headers['x-song'];
    if (id === 'error') throw Error(data.toString());
    if (id === 'done') {
      if (check) console.log(data.toString());
      done.resolve();
    }
    else {
      if (check) throw Error('Unexpected upload');
      if (!/^(uk|ru)_[a-z]+(-(uk|ru|en))?$/.test(id)) throw Error('Invalid song');
      const cut = data.indexOf(10);
      const file = join(profile, 'song.mp3');
      execFileSync('python', ['tools/encode-npc-voice-mp3.py', file, '80'],
        { input: data.subarray(cut + 1), windowsHide: true });
      // One request per song. A single JSON line precedes the MP3 bytes.
      const song = Buffer.concat([data.subarray(0, cut + 1), readFileSync(file)]);
      writeFileSync(join(dir, id + '.bin'), song);
      console.log(id, song.length);
    }
    res.end('ok');
  } catch (error) {
    res.writeHead(500).end();
    done.reject(error);
  }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const chrome = spawn(process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  ['--headless', '--no-first-run', '--disable-background-networking', '--disable-extensions',
    '--user-data-dir=' + profile, 'http://127.0.0.1:' + server.address().port + token],
  { windowsHide: true, stdio: 'ignore' });
chrome.on('error', done.reject);
chrome.on('exit', code => done.reject(Error('Chrome exited ' + code)));
const timeout = setTimeout(() => done.reject(Error('Render timed out')), 900000);
try { await done.promise; } finally {
  clearTimeout(timeout);
  chrome.kill();
  server.close();
  server.closeAllConnections();
  rmSync(profile, { recursive: true, force: true, maxRetries: 10 });
}
