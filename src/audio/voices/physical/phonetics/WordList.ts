/** How the words of a language end. Every pattern has to match the whole ending. */
export interface WordEndings {
  /** What nouns, adjectives and present tenses add to a stem, and what verbs add before -ти or -ть. */
  any: RegExp;
  /** What follows the last vowel of a verb stem. */
  verb: RegExp;
  /** The plural besides its first form. */
  plural: RegExp;
  /** Endings of two syllables that take the stress on the second one. */
  late: RegExp;
  /** Endings that send the stress of вузьки́й back to the stem: ву́зькість. */
  early: RegExp;
  /** Orders such as пусті́ть, stressed on the ending beside пу́стить. */
  order: RegExp;
  /** A last consonant that changes before an ending, such as книжка and книжці. */
  soften: [ending: RegExp, letter: string][];
  /** Prefixes that leave the stress where it was. */
  prefix: RegExp;
}

interface Entry { kind: '-' | '=' | '~' | '%' | '!'; stressed: number; vowels: number; yo: boolean; first: string }
export interface Stress { index: number; yo: boolean }

const isVowel = (c: string) => 'аеєиіїоуюяыэё'.includes(c);
const count = (text: string) => Array.from(text).filter(isVowel).length;

/** Words written by hand with a capital letter for the stress. ukrainianWords.ts explains the marks. */
export class WordList {
  private readonly words = new Map<string, Stress>();
  private readonly stems = new Map<string, Entry[]>();

  public constructor(private text: string, private readonly endings: WordEndings) {}

  /** Reads the list when the first word is spoken. */
  private load(): void {
    const text = this.text;
    this.text = '';
    for (const item of text.trim().split(/\s+/)) {
      const [, mark, letters, kind, first] = /^([sl]:)?([^-=~%!]+)([-=~%!])?(.*)$/.exec(item)!;
      const lower = letters.toLowerCase(), key = lower.replaceAll('ё', 'е'), at = Array.from(letters).findIndex((c, i) => c !== lower[i]);
      const yo = at < 0 ? lower.indexOf('ё') : -1, place = at < 0 ? yo : at, stressed = place < 0 ? -1 : count(lower.slice(0, place));
      const isYo = place >= 0 && lower[place] === 'ё';
      if (kind) this.stems.set(key, [...this.stems.get(key) ?? [], { kind: kind as Entry['kind'], stressed, vowels: count(lower), yo: isYo, first }]);
      else this.words.set((mark ?? '') + key, { index: stressed, yo: isYo });
    }
    // Книжо́к, but хмари́нок: the vowel that enters before the last letter.
    for (const [stem, entries] of [...this.stems]) for (const { kind, vowels, stressed, yo } of entries) {
      const word = stem.slice(0, -1) + 'ок';
      if (!/[^аеєиіїоуюяыэьй]к$/.test(stem) || this.words.has(word)) continue;
      if (kind === '~') this.words.set(word, { index: vowels, yo: false });
      else if (kind === '-' && stressed >= 0) this.words.set(word, { index: stressed, yo });
    }
  }

  /** `reading` tells apart equal spellings: "s" after words that take the genitive, "l" after «на», «у». */
  public find(word: string, reading: '' | 's' | 'l' = ''): Stress | undefined {
    if (this.text) this.load();
    const known = reading && this.words.get(`${reading}:${word}`) || this.words.get(word) || this.byStem(word, reading);
    if (known) return known;
    for (const [ending, letter] of this.endings.soften) {
      const softened = ending.exec(word), other = softened && this.byStem(word.slice(0, softened.index) + letter + word.slice(softened.index + 1), reading);
      if (other) return other;
    }
    const prefix = this.endings.prefix.exec(word)?.[0], rest = prefix && this.find(word.slice(prefix.length), reading);
    return rest ? { ...rest, index: rest.index + count(prefix) } : undefined;
  }

  private byStem(word: string, reading: string): Stress | undefined {
    for (let length = word.length; length > 1; length--) {
      const entries = this.stems.get(word.slice(0, length)), ending = word.slice(length);
      for (const entry of entries ?? []) {
        let onStem = this.onStem(entry, ending, reading, word[length - 1]);
        if (onStem === undefined) continue;
        const { stressed, vowels, yo, kind } = entry;
        if (onStem && this.endings.order.test(ending) && this.stems.get(word.slice(0, length) + 'и')?.some(e => e.kind === '=' && e.stressed === vowels)) onStem = false;
        if (onStem && stressed >= 0) return { index: stressed, yo };
        const last = vowels - 1 + (this.endings.early.test(ending) ? 0 : count(ending));
        return { index: Math.min(last, vowels + (this.endings.late.test(ending) ? 1 : 0)), yo: (kind === '-' ? /^е(шь|т|м|те)$/ : /^е[йюм]$/).test(ending) };
      }
    }
    return undefined;
  }

  /** Whether the stem carries the stress before this ending, or nothing if the two do not belong together. */
  private onStem({ kind, stressed, first }: Entry, ending: string, reading: string, last: string): boolean | undefined {
    const { any, verb, plural } = this.endings;
    if (kind === '=') return verb.test(ending) || !ending && last === 'и' ? stressed >= 0 : undefined;
    if (!any.test(ending) || !ending && isVowel(last)) return undefined;
    if (kind === '-') return stressed >= 0;
    const several = ending === first ? reading !== 's' && !(reading === 'l' && /[іе]/.test(first)) : plural.test(ending);
    if (kind === '~') return !several;
    if (kind === '%') return several || !ending;
    return ending === first ? several : /^[ую]?$/.test(ending);
  }
}
