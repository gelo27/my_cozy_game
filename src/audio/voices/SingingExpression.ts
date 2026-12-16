import type { ParsedSong, Segment } from './physical/phonetics/ukrainian';

export type SingingExpression = 'gentle' | 'lift' | 'sustain';

export interface SingingPose {
  browLift: number;
  eyeClose: number;
  sway: number;
  nod: number;
  open: number;
}

interface Gesture {
  time: number;
  sway: number;
  open: number;
}

// Group fast syllables into one weight shift. Keep rests and tempo changes on the score clock.
export function singingGestures(song: ParsedSong, start: number): Gesture[] {
  const gentle = song.style === 'lullaby';
  const strength = gentle ? 0.55 : song.style === 'dance' ? 1 : 0.84;
  const gestures: Gesture[] = [{ time: start, sway: 0, open: 0 }];
  let side = 1;
  let time = start;
  let next = start;
  for (const note of song.notes) {
    if (note.midi === undefined) {
      if (note.duration >= 0.4) gestures.push({ time: time + 0.32, sway: 0, open: 0 });
    } else if (time >= next) {
      const held = Math.min(1, note.duration / 0.85);
      gestures.push({
        time: time + 0.22,
        sway: side * strength,
        open: strength * (0.22 + 0.52 * held + (note.midi >= 72 ? 0.18 : 0)),
      });
      side *= -1;
      next = time + (gentle ? 0.62 : 0.38);
    }
    time += note.duration;
  }
  while (gestures.length > 1 && gestures.at(-1)!.time > time - 0.22) gestures.pop();
  gestures.push({ time, sway: 0, open: 0 });
  return gestures;
}

export interface SingingTrack {
  face: readonly SingingExpressionCue[];
  gestures: readonly Gesture[];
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
export function singingPoseAt({ face: cues, gestures }: SingingTrack, timeAt: () => number): () => SingingPose {
  let cursor = 0;
  let gesture = 0;
  const pose = { browLift: 0, eyeClose: 0, sway: 0, nod: 0, open: 0 };
  return () => {
    const time = timeAt();
    while (cursor < cues.length && cues[cursor].end <= time) cursor++;
    const cue = cues[cursor];
    const start = cues[cursor - 1]?.end ?? 0;
    const progress = cue ? Math.max(0, Math.min(1, (time - start) / 0.14, (cue.end - time) / 0.18)) : 0;
    const amount = progress * progress * (3 - 2 * progress);
    pose.browLift = cue?.expression === 'lift' ? amount : 0;
    pose.eyeClose = cue?.expression === 'sustain' ? amount : 0;
    while (gesture + 1 < gestures.length && gestures[gesture + 1].time <= time) gesture++;
    const a = gestures[gesture], b = gestures[gesture + 1];
    // Stay still through instrumental breaks until just before the next sung note.
    const from = b && !a.sway ? Math.max(a.time, b.time - 0.32) : a.time;
    const phase = b ? Math.max(0, (time - from) / (b.time - from)) : 0;
    const blend = phase * phase * (3 - 2 * phase);
    pose.sway = a.sway + ((b?.sway ?? 0) - a.sway) * blend;
    pose.open = a.open + ((b?.open ?? 0) - a.open) * blend;
    pose.nod = Math.sin(Math.PI * phase) ** 2 * Math.abs(b?.sway ?? 0);
    return pose;
  };
}
