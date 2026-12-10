import type { Segment } from './physical/phonetics/ukrainian';

export type SpeechViseme = 'rest' | 'narrow' | 'open' | 'round' | 'closed';

export interface VisemeCue {
  readonly end: number;
  readonly shape: SpeechViseme;
}

export function speechVisemes(segments: readonly Segment[]): VisemeCue[] {
  const cues: VisemeCue[] = [];
  for (const segment of segments) {
    const key = segment.key?.replace(/[ʲ'’]$/, '') ?? '';
    const shape: SpeechViseme = segment.type !== 'ph' ? 'rest' :
      /^[mpbмпб]$/u.test(key) ? 'closed' :
        (segment.lips ?? 0) < -0.3 && (segment.isVowel || key === 'w') ? 'round' :
          (segment.jaw ?? 0) >= 0.57 ? 'open' : 'narrow';
    if (segment.t1 > (cues.at(-1)?.end ?? 0)) cues.push({ end: segment.t1, shape });
  }
  return cues;
}
