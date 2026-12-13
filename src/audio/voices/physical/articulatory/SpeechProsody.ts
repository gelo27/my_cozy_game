export interface WordProsody {
  readonly focus?: boolean;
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
