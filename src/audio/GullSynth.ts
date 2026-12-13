// Herring gull contours: time (ms), fundamental (Hz), amplitudes of harmonics 1–4.
// The opening cry switches register. The short calls brighten as the pitch drops.
const contours = {
  mew: [
    [0, 960, 0, 0, 0, 0],
    [30, 1290, .28, .32, .16, .1],
    [55, 1170, .59, .35, .12, .04],
    [155, 1190, .72, .29, .05, .02],
    [178, 1370, .62, .13, .04, .01],
    [188, 1820, .74, .16, .03, 0],
    [365, 1880, .94, .16, .02, 0],
    [412, 1840, .89, .19, .04, 0],
    [427, 1360, .81, .13, .08, .02],
    [445, 1060, .46, .68, .34, .16],
    [470, 975, .31, .33, .25, .17],
    [505, 940, 0, 0, 0, 0],
  ],
  laugh: [
    [0, 970, 0, 0, 0, 0],
    [32, 1030, .19, .15, .08, .04],
    [62, 1080, .46, .28, .14, .06],
    [92, 1220, .82, .22, .14, .06],
    [117, 1180, 1, .26, .28, .11],
    [141, 1020, .59, .52, .47, .24],
    [170, 963, .32, .36, .45, .25],
    [205, 900, 0, 0, 0, 0],
  ],
  reply: [
    [0, 910, 0, 0, 0, 0],
    [38, 1040, .53, .36, .23, .12],
    [95, 1080, .61, .47, .58, .19],
    [154, 1050, .67, .34, .29, .11],
    [195, 975, .43, .32, .25, .13],
    [240, 820, 0, 0, 0, 0],
  ],
};

export type GullCall = keyof typeof contours;
const RATE = 24000;

/** Render once per bird and call type. No synthesis work during playback. */
export function renderGull(ctx: BaseAudioContext, kind: GullCall): AudioBuffer {
  const points = contours[kind];
  const buffer = ctx.createBuffer(1, points.at(-1)![0] * RATE / 1000, RATE);
  const samples = buffer.getChannelData(0);
  const brightness = 0.88 + Math.random() * 0.24;
  let phase = 0, drift = 0, breath = 0, low = 0;
  for (let j = 1; j < points.length; j++) {
    const a = points[j - 1], b = points[j];
    const start = a[0] * RATE / 1000, end = b[0] * RATE / 1000;
    for (let i = start; i < end; i++) {
      const u = (i - start) / (end - start);
      const k = u * u * (3 - 2 * u);
      const air = Math.random() * 2 - 1;
      drift += 0.012 * (air - drift);
      breath += 0.64 * (air - breath);
      low += 0.21 * (breath - low);
      const pitch = a[1] + (b[1] - a[1]) * k;
      const h1 = a[2] + (b[2] - a[2]) * k;
      const h2 = a[3] + (b[3] - a[3]) * k;
      const h3 = a[4] + (b[4] - a[4]) * k;
      const h4 = a[5] + (b[5] - a[5]) * k;
      // More jitter and breath on the raspy low notes than the high whistle.
      phase += (2 * Math.PI / RATE) * pitch * (1 + drift * (0.051 + 0.31 * h3));
      const s = Math.sin(phase), c = Math.cos(phase);
      const second = 2 * s * c;
      const third = s * (3 - 4 * s * s);
      const fourth = 2 * second * (1 - 2 * s * s);
      const voice = h1 * s + brightness * (h2 * second - h3 * third + h4 * fourth);
      samples[i] = (1 + drift) * voice + (0.06 * h1 + 0.52 * h3) * (breath - low);
    }
  }
  samples[samples.length - 1] = 0;
  return buffer;
}
