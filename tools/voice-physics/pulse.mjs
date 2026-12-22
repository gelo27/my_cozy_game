const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

// Liljencrants-Fant pulse (derivative of the airflow), addressed by Fant's Rd.
const pulses = new Map();
function pulse(Rd) {
  const key = Math.round(Rd * 40);
  let p = pulses.get(key);
  if (p) return p;
  Rd = key / 40;
  const Ra = (-1 + 4.8 * Rd) / 100, Rk = (22.4 + 11.8 * Rd) / 100;
  const Rg = Rk / (4 * (0.11 * Rd / (0.5 + 1.2 * Rk) - Ra));
  const tp = 1 / (2 * Rg), te = Math.min(0.97, tp * (1 + Rk)), ta = Math.min(Ra, (1 - te) * 0.6), wg = Math.PI / tp;
  let eps = 1 / ta;
  for (let i = 0; i < 60; i++) eps = (1 - Math.exp(-eps * (1 - te))) / ta;
  const tail = Math.exp(-eps * (1 - te));
  const returnArea = -(1 / (eps * ta)) * ((1 - tail) / eps - (1 - te) * tail);
  const opening = a => { // Area of the open phase once scaled to reach -1 at te.
    const E0 = -1 / (Math.exp(a * te) * Math.sin(wg * te));
    return E0 * (Math.exp(a * te) * (a * Math.sin(wg * te) - wg * Math.cos(wg * te)) + wg) / (a * a + wg * wg);
  };
  let lo = -40, hi = 80;
  for (let i = 0; i < 70; i++) { const mid = (lo + hi) / 2; if (opening(mid) + returnArea > 0) lo = mid; else hi = mid; }
  const a = (lo + hi) / 2, E0 = -1 / (Math.exp(a * te) * Math.sin(wg * te));
  p = { te, value: x => x < te ? E0 * Math.exp(a * x) * Math.sin(wg * x) : -(Math.exp(-eps * (x - te)) - tail) / (eps * ta) };
  pulses.set(key, p);
  return p;
}
const rdFromOq = oq => oq < 0.65 ? 0.6 + (oq - 0.52) * 3.08 : 1 + (oq - 0.65) * 7.7;

/** Flow derivative and instantaneous glottal opening for the filter-based voice. */
export function foldSource(cycles, length, rate) {
  const wave = new Float32Array(length), open = new Float32Array(length);
  for (const { t, period, oq, gain } of cycles) {
    const shape = pulse(clamp(rdFromOq(oq), 0.4, 2.6)), end = Math.min(length, Math.ceil((t + period) * rate));
    for (let i = Math.max(0, Math.ceil(t * rate)); i < end; i++) {
      const x = (i / rate - t) / period;
      wave[i] = gain * shape.value(x);
      open[i] = x < shape.te ? Math.sin(Math.PI * x / shape.te) : 0;
    }
  }
  return { wave, open };
}
