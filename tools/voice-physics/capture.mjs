// Renders the test phrases with the shipped voice in Chrome and saves the sound
// together with the planner curves, so every variant shares timing and melody.
// node tools/voice-physics/capture.mjs <work-dir> [rows.json]
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { basename, join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
const work = resolve(process.argv[2]);
mkdirSync(work, { recursive: true });
const { build } = createRequire(join(root, 'node_modules/vite/package.json'))('esbuild');

// [speaker, intent, text, language]
const rows = process.argv[3] ? JSON.parse(readFileSync(process.argv[3], 'utf8')) : [
  [8, 'AskTopic', 'У мене є яблуко. Перекусиш?'],
  [2, 'Answer', 'Я поливав грядки біля хати.'],
  [3, 'Answer', 'Завтра посаджу помідори, огірки та соняшники.'],
  [5, 'Answer', 'Корова дала молоко, а качки плавають у ставку.'],
  [6, 'Answer', 'Набери води, бо в мене брудні руки.'],
  [8, 'Answer', 'Вона бачила, як він ходить до річки.'],
];

const entry = `
import { DialogueProsody } from './src/audio/voices/DialogueProsody';
import { Intent as I } from './src/npc/dialogue/DialogueProtocol';
import { renderStudioVoice } from './src/audio/voices/physical/renderStudioVoice';
import { CognitiveCore } from './src/npc/cognition/CognitiveCore';
import { talkStyle } from './src/npc/dialogue/DialogueEngine';
import { ukSpeechText } from './src/npc/dialogue/UkrainianMorphology';
const typed = (k, v) => v instanceof Float32Array ? Array.from(v, x => +x.toPrecision(7)) : k === 'w' || k === 'phrase' ? undefined : v;
const post = (name, body) => fetch(location.pathname + '?' + name, { method: 'POST', body });
(async () => {
  const engine = new DialogueProsody();
  for (const [i, [speaker, intent, text, lang = 'uk']] of ${JSON.stringify(rows)}.entries()) {
    const npc = new CognitiveCore(speaker - 1);
    const act = { version: 1, id: i + 1, conversation: i + 1, replyTo: i, speaker, listener: 9, intent: I[intent],
      style: talkStyle(npc.dialogueProfile), voice: npc.speechProfile };
    const { buffer } = await renderStudioVoice(lang === 'uk' ? ukSpeechText(text) : text, lang, true, { engine: 'airway', dialogue: engine.prepare(act, text) });
    await post(i + '.f32', buffer.getChannelData(0));
    await post(i + '.json', JSON.stringify({ text, ...window.voiceCapture }, typed));
  }
  await post('done', '');
})().catch(e => post('error', String(e.stack)));`;

const bundle = await build({
  stdin: { contents: entry, resolveDir: root, loader: 'ts' },
  bundle: true, write: false, external: ['*.worker.ts'], loader: { '.mp3': 'dataurl' },
  define: { 'import.meta.url': 'location.href' },
  plugins: [{
    name: 'capture-plan',
    setup(b) {
      b.onLoad({ filter: /renderStudioVoice\.ts$/ }, ({ path }) => {
        const source = readFileSync(path, 'utf8');
        const marker = 'const spoken = await speakInWorker(take, person.tuning).catch(() => null);';
        if (source.split(marker).length !== 2) throw Error('renderStudioVoice changed, update the capture marker');
        return { loader: 'ts', contents: source.replace(marker,
          `(window as any).voiceCapture = { ...take, chipmunk, tuning: person.tuning };\nconst spoken = null as any;`) };
      });
    },
  }],
});

const finished = Promise.withResolvers();
const words = join(root, 'src/audio/voices/physical/phonetics');
const server = createServer(async (req, res) => {
  const { pathname, search } = new URL(req.url, 'http://x');
  if (req.method === 'GET') {
    if (pathname.endsWith('.bin')) return res.end(readFileSync(join(words, basename(pathname))));
    if (pathname === '/app.js') return res.setHeader('Content-Type', 'text/javascript; charset=utf-8').end(bundle.outputFiles[0].text);
    return res.setHeader('Content-Type', 'text/html; charset=utf-8').end(`<script>
    </script><script src="/app.js"></script>`);
  }
  const parts = [];
  for await (const part of req) parts.push(part);
  res.end();
  const name = search.slice(1), body = Buffer.concat(parts);
  if (name === 'done') finished.resolve();
  else if (name === 'error') finished.reject(Error(body.toString()));
  else if (/^\d+\.(f32|json)$/.test(name)) writeFileSync(join(work, name), body);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const chrome = spawn(process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  ['--headless', '--no-first-run', '--disable-background-networking', '--disable-extensions',
    '--user-data-dir=' + mkdtempSync(join(work, 'chrome-')), `http://127.0.0.1:${server.address().port}/`],
  { windowsHide: true, stdio: 'ignore' });
chrome.on('error', finished.reject);
const timer = setTimeout(() => finished.reject(Error('timeout')), 400000);
try { await finished.promise; } finally { clearTimeout(timer); chrome.kill(); server.close(); server.closeAllConnections(); }
