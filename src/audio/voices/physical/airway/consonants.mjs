// Where the tongue and lips stand during a consonant depends on the vowels around it: the т of та, ті
// and ту are three different shapes. Each consonant is therefore described beside the three extreme
// vowels а, і, у, and every other vowel lies between them (the idea comes from Birkholz, PLoS ONE 2013;
// the numbers are for Ukrainian and were set against recordings of a live speaker).

const ease = x => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };

/** How much of а, і and у there is in each vowel, by the place of the tongue. */
const corners = { 'а': [1, 0, 0], 'і': [0, 1, 0], 'у': [0, 0, 1], 'о': [0.5, 0, 0.5], 'е': [0.5, 0.5, 0], 'и': [0.35, 0.5, 0.15] };

// Second and third resonance (Hz, for a tract of the usual length) that the mouth heads for, beside а, і, у.
export const loci = {
  'п': [1050, 2000, 750, 2400, 2700, 2200], 'ф': [1050, 1900, 750, 2350, 2650, 2200],
  'т': [1700, 1750, 1050, 2700, 2850, 2550], 'н': [1480, 1720, 1100, 2650, 2800, 2500], 'с': [1380, 1700, 1100, 2650, 2800, 2500],
  'л': [1050, 1700, 900, 2650, 2750, 2550], 'р': [1270, 1650, 1000, 2200, 2400, 2100], 'ш': [1430, 1720, 1330, 2400, 2550, 2250],
  // Softened: the middle of the tongue lies along the palate, so the neighbouring vowel matters much less.
  'пь': [1800, 2150, 1600, 2600, 2850, 2500], 'ть': [1950, 2200, 1850, 2850, 3000, 2750], 'нь': [1950, 2200, 1850, 2800, 2950, 2700],
  'сь': [1800, 2200, 1850, 2800, 2950, 2700], 'ль': [1950, 2150, 1850, 2800, 2950, 2700], 'рь': [1800, 2050, 1700, 2500, 2700, 2400], 'шь': [1850, 2050, 1700, 2600, 2750, 2500],
};
const likeness = { 'б': 'п', 'м': 'п', 'д': 'т', 'з': 'с', 'ц': 'с', 'дз': 'с', 'ж': 'ш', 'ч': 'ш', 'дж': 'ш' };
// A language may bring a place of its own: a row like those above instead of a name.
export const locusOf = s => { if (s.place === null) return; if (Array.isArray(s.place)) return s.place; if (s.place) return loci[s.place]; const key = likeness[s.key] ?? s.key; return loci[s.soft ? key + 'ь' : key]; };

/** When the tongue lets go of ч and ц, as a part of their length. */
export const PARTING = 0.3;

const mix = (row, from, w) => row[from] * w[0] + row[from + 1] * w[1] + row[from + 2] * w[2];

/** Leads the resonances to each consonant's own place and lets them leave it as slowly as a tongue does. */
export function approach(curves, { segs, cr, N }, timbre, o) {
  const run = segs.filter(s => s.t1 > s.t0), f2 = Float32Array.from(curves.f2), f3 = Float32Array.from(curves.f3);
  run.forEach((s, i) => {
    const row = s.type === 'ph' && !s.isVowel && locusOf(s);
    if (!row) return;
    const vowel = way => { for (let k = i + way, n = 0; run[k] && n < 3 && (run[k].type === 'ph'); k += way, n++) if (run[k].isVowel) return corners[run[k].key]; return null; };
    const a = vowel(-1) ?? vowel(1) ?? [0.4, 0.3, 0.3], b = vowel(1) ?? a;
    const prev = run[i - 1], next = run[i + 1];
    const into = prev?.isVowel ? Math.min(o.linger, (prev.t1 - prev.t0) * 0.5) : 0.012, out = next?.isVowel ? Math.min(o.linger * (s.c === 'N' ? 1.2 : 1), (next.t1 - next.t0) * 0.5) : 0.012;
    for (let k = Math.max(0, Math.round((s.t0 - into) * cr)); k < Math.min(N, (s.t1 + out) * cr); k++) {
      const t = k / cr, x = ease((t - s.t0) / (s.t1 - s.t0)), w = a.map((v, j) => v + (b[j] - v) * x);
      const inside = s.c === 'N' ? 1 - o.within * ease((t - s.t0) / 0.01) * (1 - ease((t - s.t1 + 0.01) / 0.01)) : 1;
      const hold = o.locus * inside * (t < s.t0 ? o.ahead : o.ahead + (1 - o.ahead) * x) * ease((t - s.t0 + into) / into) * (1 - ease((t - s.t1) / out));
      curves.f2[k] += (mix(row, 0, w) * timbre - f2[k]) * hold; curves.f3[k] += (mix(row, 3, w) * timbre - f3[k]) * hold * 0.7;
    }
  });
}

/** Where along the mouth the closure sits and how wide it is. 0 is the folds, 23 the lips. */
export function contact(s, o) {
  const place = Math.round(s.cIdx);
  // The back of the tongue closes against whichever part of the palate the vowel already holds it near.
  if ('кґх'.includes(s.key)) return [Math.round(place + o.slide * Math.min(1, Math.max(-1, ((s.cavity ?? 1500) - 1500) / 700))), 1 + o.back];
  if (s.soft && 'тднлсзц'.includes(s.key[0]) && s.key !== 'дж') return [place - Math.round(o.palate), o.broad];
  return [place, 1];
}
