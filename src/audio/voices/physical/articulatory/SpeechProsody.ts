export interface WordProsody {
  readonly focus?: boolean;
  /** Relative strength of the word's pitch accent in Ukrainian dialogue, 1 by default. */
  readonly prominence?: number;
  readonly vowels?: {
    readonly scale?: number;
    readonly stressed?: number;
    readonly unstressed?: number;
    readonly phraseFinal?: number;
  };
  readonly pauseAfter?: number;
  readonly gapAfter?: number;
}

/** Entries follow spoken word order, starting with the first word of the utterance. */
export type SpeechProsody = readonly (WordProsody | undefined)[];
