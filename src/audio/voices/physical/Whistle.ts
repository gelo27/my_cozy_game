import type { UtterancePlan } from './articulatory/planner';

// Whistling replaces the rounded vowel on the same breath. Retain the mouth
// animation and let the singer switch back to normal phonation for the verse.
export function scheduleWhistle(ctx: OfflineAudioContext, out: AudioNode, plan: UtterancePlan) {
  const { curves, cr } = plan;
  const whistle = ctx.createOscillator();
  const volume = ctx.createGain();
  volume.gain.value = 0;
  whistle.connect(volume).connect(out);
  let prevEnd = -1, prevHz = 0;
  for (const seg of plan.segs) {
    if (seg.key !== 'у' || seg.songMidi === undefined) continue;
    const { t0, t1 } = seg;
    const hz = 1760 * 2 ** ((seg.songMidi - 69) / 12);
    const connected = t0 - prevEnd < 0.015;
    const glide = Math.min(0.044, (t1 - t0) * 0.2);
    whistle.frequency.setValueAtTime(connected ? prevHz : hz * 0.969, t0);
    whistle.frequency.exponentialRampToValueAtTime(hz, t0 + glide);
    for (let t = t0 + 0.17; t < t1 - 0.04; t += 0.04) {
      whistle.frequency.linearRampToValueAtTime(hz * (1 + 0.005 * Math.sin(31 * (t - t0))), t);
    }
    volume.gain.setValueAtTime(0, t0);
    volume.gain.linearRampToValueAtTime(0.245, t0 + glide);
    volume.gain.linearRampToValueAtTime(0.19, t1 - glide);
    volume.gain.linearRampToValueAtTime(0, t1);
    for (let i = Math.ceil(t0 * cr); i < t1 * cr; i++) {
      curves.av[i] = 0;
      curves.ah[i] *= 0.3;
    }
    prevEnd = t1;
    prevHz = hz;
  }
  whistle.start();
  whistle.stop(plan.total);
}
