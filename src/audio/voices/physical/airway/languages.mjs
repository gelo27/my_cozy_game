import { isLaughBreath } from './calls.mjs';
import { laughing } from './laugh.mjs';
// English and Russian sounds for the airway. Each takes the working rules of the closest Ukrainian sound;
// its own resonances and lengths come from the planner. What has no Ukrainian relative is described here.
//   key: whose rules it follows, tone: whose colour, place: where the consonant leads the resonances (null: the planner knows),
//   reach: how much further than its target the mouth aims, since front vowels stop short of it, rush: pitch of the hiss in Hz.
// American l: the back of the tongue is drawn up and back, so it stays dark beside every vowel (CMU ARCTIC).
const darkL = [900, 1050, 780, 2750, 2850, 2650];
const en = {
  iy: { key: 'і', reach: [1.05, 1.05, 1.05] }, ih: { key: 'и', reach: [1.07, 1.1, 1.07] }, eh: { key: 'е', reach: [1.1, 1.1, 1.08] }, ae: { key: 'е', tone: 'а', open: 'а', reach: [1.18, 1.12, 1.1] }, aa: { key: 'а' }, ao: { key: 'о' }, ah: { key: 'а' },
  uh: { key: 'у', tone: 'о' }, uw: { key: 'у' }, er: { key: 'и', tone: 'а' }, axr: { key: 'и', tone: 'а' }, ax: { key: 'и', tone: 'а' },
  ey: { key: 'е', glide: true, reach: [1.08, 1.1, 1.06] }, ay: { key: 'а', glide: true }, oy: { key: 'о', glide: true }, aw: { key: 'а', glide: true }, ow: { key: 'о', glide: true },
  m: { key: 'м' }, n: { key: 'н' }, ng: { key: 'н', place: null, cIdx: 13 },
  l: { key: 'л', place: darkL }, dl: { key: 'л', place: darkL },
  // The tongue bunches up in the middle of the mouth and touches nothing.
  r: { key: 'r', place: null, narrow: true }, w: { key: 'в', place: null, narrow: true }, y: { key: 'й' },
  f: { key: 'ф' }, v: { key: 'в', place: 'п' }, th: { key: 'ф', place: 'т', faint: 0.55, rush: 2600 }, dh: { key: 'в', c: 'L', place: 'т' },
  s: { key: 'с' }, z: { key: 'з' }, sh: { key: 'ш', faint: 0.75 }, zh: { key: 'ж' }, ch: { key: 'ч' }, jh: { key: 'дж' },
  hh: { key: 'h', c: 'H', place: null }, // Only breath, in the shape of the vowel that follows.
  p: { key: 'п', puff: true }, t: { key: 'т', puff: true }, k: { key: 'к', puff: true }, b: { key: 'б' }, d: { key: 'д' }, g: { key: 'ґ' },
  dx: { key: 'р', c: 'T', place: 'т', cIdx: 19 },
};
const ru = {
  'ɐ': { key: 'а' }, 'ə': { key: 'и', tone: 'а' }, 'э': { key: 'е' }, 'ɛ': { key: 'е', reach: [1.05, 1.07, 1.05] }, 'е': { key: 'е', reach: [1.05, 1.08, 1.06] }, 'и': { key: 'і', reach: [1.05, 1.04, 1.05] }, 'ɪ': { key: 'і', reach: [1.03, 1.04, 1.03] }, 'ы': { key: 'и' },
  'г': { key: 'ґ' }, 'щ': { key: 'ш', soft: true }, 'ч': { key: 'ч', soft: true }, 'л': { key: 'л', hard: null }, 'в': { key: 'в', place: 'п' },
};
const tables = { en, ru };
const laughBreath = { key: 'h', c: 'H', place: null };

export function translate(take) {
  const table = tables[take.plan.lang], plan = laughing(take.plan, take.basePitch);
  if (!table && plan === take.plan) return take;
  return { ...take, plan: { ...plan, segs: plan.segs.map(s => {
    const way = s.type === 'ph' && (!plan.isSong && (plan.lang !== 'en' || s.key === 'х') && isLaughBreath(s) ? laughBreath : table?.[s.key]);
    if (!way) return s;
    const { hard, ...rest } = way, own = { ...s, ...rest, spoken: s.key };
    if (hard !== undefined && !s.soft) own.place = hard;
    return own;
  }) } };
}
