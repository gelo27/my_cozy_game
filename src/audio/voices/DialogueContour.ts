import { Intent, type DialogueAct } from '../../npc/dialogue/DialogueProtocol';
import type { PhraseMeta, WordMeta } from './physical/phonetics/ukrainian';
import { interpolatePitch, ukrainianMelody, type MelodyMood, type MelodyPoint } from './UkrainianMelody';

// Semitones relative to the speaker at entry, approach, peak, release and end.
const contours = {
  statement: [0.3, -1, 4, -0.8, -3],
  doubt: [-0.7, -2, 2.8, 0.4, 2],
  wonder: [2, -0.5, 5.8, 1, -2],
  sigh: [-0.6, -1, 1.3, -2, -4],
  invite: [1, -1.2, 4.3, 0.3, 1.4],
  echo: [-1, -1.5, 5.1, 2, 0.7],
  eager: [2, 0.1, 4.1, -0.6, -2.4],
  hesitate: [-1.2, -2, 0.9, -0.6, -2.6],
  tease: [0.4, -1, 4.6, 1, -2],
  proud: [1, -1, 5, 0.3, -2],
  agree: [0.3, -0.8, 4.3, -0.4, -2.7],
  gentle: [0.2, -0.8, 2.3, -0.5, -1.8],
  continuation: [0.2, -0.6, 2, 0.5, 1],
  question: [0.5, -1.2, 3.4, 0.6, 1.8],
};
type Tone = keyof typeof contours;
// Ukrainian pitch follows the sentence itself. The intent only adjusts range, register and ending.
const moods: Record<Tone, Omit<MelodyMood, 'take'>> = {
  statement: { range: 1, shift: 0, end: 0 },
  doubt: { range: 0.86, shift: -0.2, end: 0.8 },
  wonder: { range: 1.22, shift: 0.5, end: 0 },
  sigh: { range: 0.7, shift: -0.8, end: -0.3 },
  invite: { range: 1.02, shift: 0.2, end: 0.3 },
  echo: { range: 1.08, shift: 0.2, end: 0.2 },
  eager: { range: 1.12, shift: 0.5, end: 0.2 },
  hesitate: { range: 0.78, shift: -0.4, end: 0.5 },
  tease: { range: 1.1, shift: 0.2, end: 0.3 },
  proud: { range: 1.1, shift: 0.3, end: 0 },
  agree: { range: 1, shift: 0.2, end: 0 },
  gentle: { range: 0.86, shift: 0, end: 0.3 },
  continuation: { range: 1, shift: 0, end: 0 },
  question: { range: 1, shift: 0, end: 0 },
};
const tones: Partial<Record<Intent, Tone>> = {
  [Intent.Doubt]: 'doubt', [Intent.Clarify]: 'echo', [Intent.Surprise]: 'wonder',
  [Intent.Tease]: 'tease', [Intent.Joke]: 'tease', [Intent.Boast]: 'proud',
  [Intent.Greeting]: 'eager', [Intent.Praise]: 'eager', [Intent.FishingReady]: 'eager',
  [Intent.AcceptRest]: 'agree', [Intent.AcceptFishing]: 'agree', [Intent.Agree]: 'agree',
  [Intent.TakeApple]: 'agree', [Intent.HarvestAccepted]: 'agree', [Intent.Agreement]: 'agree',
  [Intent.FishingAgreement]: 'agree', [Intent.Thank]: 'gentle', [Intent.AppleThanks]: 'gentle',
  [Intent.Apologize]: 'gentle', [Intent.Forgive]: 'gentle', [Intent.Farewell]: 'gentle',
  [Intent.OfferHelp]: 'gentle', [Intent.RequestHelp]: 'gentle',
  [Intent.Invite]: 'invite', [Intent.InviteFishing]: 'invite', [Intent.OfferRest]: 'invite',
  [Intent.OfferApple]: 'invite',
};

function phraseTone(ph: PhraseMeta, tone: Tone): Tone {
  if (ph.kind === 'comma') return tone === 'hesitate' ? tone : 'continuation';
  if (ph.kind === 'ellipsis') return tone === 'sigh' ? tone : 'hesitate';
  if (ph.kind === 'surprised_question') return 'echo';
  if (ph.kind === 'question') {
    if (ph.wh) return tone === 'tease' ? tone : 'statement';
    return ['invite', 'echo', 'doubt'].includes(tone) ? tone : 'question';
  }
  if (ph.kind.startsWith('excl') && tone === 'statement') return 'eager';
  return tone === 'invite' || tone === 'echo' ? 'gentle' : tone;
}

export function dialogueContour(act: DialogueAct, tired: boolean, hesitant: boolean, take: number) {
  const tone = tired ? 'sigh' : hesitant && act.intent !== Intent.Doubt ? 'hesitate' : tones[act.intent] ?? 'statement';
  const bright = act.style === 'playful';
  const slow = tired || hesitant;
  const range = (bright ? 1.04 : act.style === 'plain' ? 0.94 : 1) +
    ((act.voice?.expressive ?? 0.5) - 0.5) * 0.28 + take * 0.045;
  const delay = slow ? 0.51 : tone === 'agree' || tone === 'echo' || tone === 'wonder' ? 0.18 : 0.32;
  return {
    responseDelay: delay + take * 0.04,
    pace: slow ? 0.94 : bright ? 1.06 : tone === 'agree' ? 1.04 : 1,
    melody(phrases: readonly PhraseMeta[], index: number, prominence: (word: WordMeta) => number) {
      const mood = moods[tone];
      return ukrainianMelody(phrases, index, { ...mood, range: mood.range * range, take }, prominence);
    },
    shape(phrases: PhraseMeta[], cr: number, base: number, f0: Float32Array, av: Float32Array) {
      for (const ph of phrases) {
        const v = ph.nucleus;
        if (!v || ph.t1 <= ph.t0 || v.dur <= 0) continue;
        const english = ph.lang === 'en';
        // Interjections have their own pitch gestures, which still need the blend below.
        if (!english && !ph.segs.some(s => s.w?.reaction)) {
          // The pitch is already final. Support the nucleus lightly and let the phrase settle.
          const middle = v.t0 + v.dur * 0.45;
          for (let i = Math.ceil(ph.t0 * cr); i < ph.t1 * cr; i++) {
            const t = i / cr;
            const accent = Math.exp(-(((t - middle) / 0.12) ** 2));
            const fade = Math.max(0, Math.min(1, (t - middle) / 0.3));
            av[i] = Math.min(1.5, av[i] * 10 ** ((1.1 * accent - fade * (slow ? 1.8 : 1)) / 20));
          }
          continue;
        }
        const rising = english && ph.kind === 'question' && !ph.wh && !v.w?.reaction;
        const peak = v.t0 + v.dur * ((rising ? 0.36 : slow ? 0.68 : bright ? 0.42 : 0.53) + take * 0.05);
        const [start, low, high, release, end] = contours[phraseTone(ph, tone)];
        const points: MelodyPoint[] = [[ph.t0, start]];
        if (rising) {
          // Follow the English low accent instead of superimposing a high
          // accent on the same vowel. Keep the speaker's intent in the rise.
          const last = ph.segs.find(s => s.isFinalVowel) ?? v;
          points.push([peak, low * 0.75], [last.t1, 1.4 + end * 0.65]);
        } else {
          if (peak - ph.t0 > 0.15) points.push([Math.max(ph.t0 + 0.05, peak - 0.155), low]);
          points.push([peak, high]);
          if (ph.t1 - peak > 0.27) points.push([peak + 0.19, release]);
          points.push([ph.t1, end]);
        }
        for (let i = Math.ceil(ph.t0 * cr); i < ph.t1 * cr; i++) {
          const t = i / cr;
          // Keep secondary accents on long phrases and language-specific question contours.
          const near = Math.max(0, 1 - Math.max(0, Math.abs(t - peak) - 0.18) / 0.55);
          const mix = (0.36 + 0.38 * near) * (english ? 0.84 : 1);
          const original = 12 * Math.log2(f0[i] / base);
          const pitch = original + mix * (interpolatePitch(points, t) * range - original);
          f0[i] = Math.min(600, Math.max(50, base * 2 ** (pitch / 12)));
          const emphasis = Math.exp(-(((t - peak) / 0.115) ** 2));
          const fade = Math.max(0, Math.min(1, (t - peak) / 0.24));
          av[i] = Math.min(1.5, av[i] * 10 ** ((2.45 * emphasis - fade * (slow ? 2.3 : 1.25)) / 20));
        }
      }
    },
  };
}
