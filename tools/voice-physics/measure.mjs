export function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
  for (let len = 2; len <= n; len <<= 1) for (let i = 0; i < n; i += len) for (let k = 0; k < len / 2; k++) {
    const a = -2 * Math.PI * k / len, c = Math.cos(a), s = Math.sin(a), p = i + k, q = p + len / 2;
    const x = re[q] * c - im[q] * s, y = re[q] * s + im[q] * c;
    re[q] = re[p] - x; im[q] = im[p] - y; re[p] += x; im[p] += y;
  }
}
export const rms = x => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / Math.max(1, x.length));
export const db = x => 20 * Math.log10(Math.max(1e-9, x));
export const edges = [80, 250, 500, 1000, 2000, 3000, 4500, 6500, 9000, 11800];
/** Average level per band in dB for the frames where `use(t)` holds. */
export function bands(x, use = () => true, rate = 24000) {
  const N = 1024, sum = new Float64Array(edges.length - 1);
  let frames = 0;
  for (let i = 0; i + N <= x.length; i += 256) {
    if (!use((i + N / 2) / rate)) continue;
    const re = Float64Array.from({ length: N }, (_, k) => x[i + k] * (0.5 - 0.5 * Math.cos(2 * Math.PI * k / N))), im = new Float64Array(N);
    fft(re, im); frames++;
    for (let k = 1; k < N / 2; k++) { const f = k * rate / N, b = edges.findIndex((e, j) => f >= e && f < edges[j + 1]); if (b >= 0 && b < sum.length) sum[b] += re[k] ** 2 + im[k] ** 2; }
  }
  return [...sum].map(v => 10 * Math.log10(v / Math.max(1, frames) + 1e-12));
}
export const kind = (plan, test) => t => plan.segs.some(s => s.type === 'ph' && test(s) && t > s.t0 + 0.2 * s.dur && t < s.t1 - 0.2 * s.dur);
