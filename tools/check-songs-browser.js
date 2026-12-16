import { NPC_SONGS } from '../src/audio/voices/npcSongs';
import { prepareSong } from '../src/audio/voices/SongPlayback';

async function check() {
  const timings = [];
  for (const id of Object.keys(NPC_SONGS)) {
    for (const lang of ['uk', 'en', 'ru']) {
      const start = performance.now();
      const pending = prepareSong(id, lang);
      if (pending !== prepareSong(id, lang)) throw Error('Duplicate request ' + id);
      const song = await pending;
      if (id === 'uk_ieva' && song?.backingParts?.length !== 2) throw Error('Missing polka singers');
      for (const part of song?.backingParts ?? []) {
        // Short bass pulses may never trigger a held vowel or brow accent.
        if (!part.visemes.some(v => v.shape !== 'rest') || !part.expression.gestures.length ||
            part.visemes.at(-1).end + part.delay > song.buffer.duration + 0.05) throw Error('Backing cues ' + id);
      }
      timings.push(performance.now() - start);
      if (!song || song !== await prepareSong(id, lang) || !song.songExpressions?.face.length ||
          !song.lyrics.length || song.lyrics.some(line => !line.text || line.end > song.buffer.duration) ||
          Math.abs(song.buffer.duration - song.visemes.at(-1).end - 0.17) > 0.05) {
        throw Error('Check recording and cues for ' + id + ' ' + lang);
      }
    }
  }
  timings.sort((a, b) => a - b);
  return JSON.stringify({ count: timings.length, medianMs: timings[Math.floor(timings.length / 2)], maxMs: timings.at(-1) });
}
const report = (id, body) => fetch(location.href, { method: 'POST', headers: { 'x-song': id }, body });
check().then(result => report('done', result), error => report('error', String(error)));
