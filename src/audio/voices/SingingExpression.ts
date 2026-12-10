import type { Segment } from './physical/phonetics/ukrainian';

export type SingingExpression = 'gentle' | 'lift' | 'sustain';

export interface SingingPose {
  browLift: number;
  eyeClose: number;
}

export interface SingingExpressionCue {
  readonly end: number;
  readonly expression: SingingExpression;
}

/** Build the facial phrasing on the same timeline as the synthesized vowels and rests. */
export function singingExpressions(segments: readonly Segment[]): SingingExpressionCue[] {
  const cues: SingingExpressionCue[] = [];
  const add = (end: number, expression: SingingExpression) => {
    if (end > (cues.at(-1)?.end ?? 0)) cues.push({ end, expression });
  };
  let previousPitch: number | undefined;
  let lastGesture = -Infinity;

  for (const segment of segments) {
    if (segment.type === 'pause') {
      previousPitch = undefined;
      continue;
    }
    const pitch = segment.songMidi;
    if (!segment.isVowel || pitch === undefined) continue;

    const { t0, t1 } = segment;
    const duration = t1 - t0;
    const accent = previousPitch === undefined || pitch - previousPitch >= 4 || (segment.songAccent ?? 0) >= 1.035;
    previousPitch = pitch;
    if (t0 - lastGesture < 0.95) continue;
    if (!segment.songRap && duration >= 0.5) {
      const holdStart = t0 + Math.min(0.17, duration * 0.24);
      add(holdStart, 'gentle');
      add(Math.min(t1 - 0.04, holdStart + 0.67), 'sustain');
      lastGesture = holdStart;
    } else if (accent && duration >= 0.11) {
      add(t0, 'gentle');
      add(t0 + 0.36, 'lift');
      lastGesture = t0;
    }
  }
  return cues;
}

/** Sample the gestures with an eased attack and release, using elapsed audio time. */
export function singingPoseAt(cues: readonly SingingExpressionCue[], timeAt: () => number): () => SingingPose {
  let cursor = 0;
  const pose = { browLift: 0, eyeClose: 0 };
  return () => {
    const time = timeAt();
    while (cursor < cues.length && cues[cursor].end <= time) cursor++;
    const cue = cues[cursor];
    const start = cues[cursor - 1]?.end ?? 0;
    const progress = cue ? Math.max(0, Math.min(1, (time - start) / 0.14, (cue.end - time) / 0.18)) : 0;
    const amount = progress * progress * (3 - 2 * progress);
    pose.browLift = cue?.expression === 'lift' ? amount : 0;
    pose.eyeClose = cue?.expression === 'sustain' ? amount : 0;
    return pose;
  };
}
