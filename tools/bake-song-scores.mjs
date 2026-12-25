// node tools/bake-song-scores.mjs after changing the notes, words or translations of an NPC song.
import { writeFileSync } from 'node:fs';
import { createServer } from 'vite';

const server = await createServer({
  configFile: false, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true, watch: null, ws: false },
});
try {
  const { NPC_SONGS } = await server.ssrLoadModule('/src/audio/voices/npcSongs.ts');
  const { localizedArrangement } = await server.ssrLoadModule('/src/audio/voices/physical/renderStudioVoice.ts');
  // Songs without words share one score between the languages, so equal parts are stored once.
  const pool = [], places = new Map(), scores = {};
  const place = part => {
    const key = JSON.stringify(part);
    if (!places.has(key)) places.set(key, pool.push(part) - 1);
    return places.get(key);
  };
  for (const id of Object.keys(NPC_SONGS)) {
    scores[id] = {};
    for (const language of ['uk', 'en', 'ru']) {
      const { song, lines, lang, backing, backingLines } = localizedArrangement(id, language);
      scores[id][language] = {
        song: place(song), lines: place(lines), lang,
        ...(backing && { backing: place(backing) }), ...(backingLines && { backingLines: place(backingLines) }),
      };
    }
  }
  writeFileSync(process.argv[2] ?? 'src/audio/voices/npcSongScores.json', JSON.stringify({ scores, pool }));
} finally { await server.close(); }
