import { NPC_SONGS } from '../src/audio/voices/npcSongs';
import { localizedArrangement, renderStudioSong } from '../src/audio/voices/physical/renderStudioVoice';

async function send(id, body) {
  const response = await fetch(location.href, { method: 'POST', headers: { 'x-song': id }, body });
  if (!response.ok) throw Error(id + ' failed');
}

async function bake() {
  const ids = SONG_ID ? SONG_ID.split(',') : Object.keys(NPC_SONGS);
  for (const id of ids) {
    if (!Object.hasOwn(NPC_SONGS, id)) throw Error('Unknown song ' + id);
    const groups = new Map();
    for (const lang of ['uk', 'en', 'ru']) {
      const { lang: voice, lines } = localizedArrangement(id, lang);
      if (!groups.has(voice)) groups.set(voice, {});
      groups.get(voice)[lang] = lines;
    }
    for (const [voice, captions] of groups) {
      const { buffer, lyrics, ...track } = await renderStudioSong(id, voice);
      if (buffer.sampleRate !== 24000 || buffer.numberOfChannels !== 1) throw Error(id);
      const metadata = JSON.stringify({ ...track, captions, times: lyrics.map(({ start, end }) => ({ start, end })) },
        (_, value) => typeof value === 'number' ? Math.round(value * 10000) / 10000 : value);
      const pcm = Int16Array.from(buffer.getChannelData(0), x => Math.round(Math.max(-1, Math.min(1, x)) * 32767));
      await send(groups.size === 1 ? id : id + '-' + voice, new Blob([metadata, '\n', pcm]));
    }
  }
  await send('done');
}
bake().catch(error => send('error', String(error)));
