import type { NpcSpeechLanguage } from '../../../config/userSettings';
import type { ParsedSong } from './phonetics/ukrainian';
import { planUtterance } from './articulatory/planner';

export interface SongSinger { basePitch: number; timbre: number; oqBase: number; breathiness: number }
export interface SongPlanRequest {
  /** The lead and then the backing voices. Without them all parts share the neutral voice of the filter engine. */
  singers?: SongSinger[];
  song: ParsedSong;
  lang: NpcSpeechLanguage;
  backing?: ParsedSong[];
}

export function prepareSongPlan({ song, lang, backing, singers }: SongPlanRequest) {
  const timbre = 1.24;
  const lead = planUtterance(song.text, {
    basePitch: 278, timbre, speed: 1, expressiveness: 1.35,
    robotMode: false, chipmunkMode: true, oqBase: 0.58, breathiness: 1, nasalBias: 0, ...singers?.[0],
  }, { lang, song, intonation: 1 });
  const parts = backing?.map((part, i) => planUtterance(part.text, {
    basePitch: 278 * (i === 0 ? 0.94 : 0.82), timbre: timbre * (i === 0 ? 0.97 : 0.93),
    speed: 1, expressiveness: 0.9, robotMode: false, chipmunkMode: true,
    oqBase: 0.61, breathiness: 1, nasalBias: 0, ...singers?.[i + 1],
  }, { lang, song: part }));
  return { lead, parts };
}

export type PreparedSongPlan = ReturnType<typeof prepareSongPlan>;
