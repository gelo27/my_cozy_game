import { StressTable } from './StressTable';

// "^s" and "^l" hold the genitive and locative singular where they differ: до руки́, на мосту́.
const table = new StressTable();
export const installUkrainianStress = (raw: Uint8Array): void => table.install(raw);

/** Index of the stressed vowel from the start, or -1 while the dictionary is not loaded. */
export function dictionaryStress(word: string, vowels: number): number {
  const fromEnd = table.ending(word);
  return fromEnd < 0 ? -1 : Math.max(0, vowels - 1 - fromEnd);
}

const words = (list: string) => new Set(list.split(' '));
const GENITIVE = words('без від од до з із зі для біля коло після крім окрім проти навпроти навколо довкола замість посеред серед поблизу неподалік вздовж уздовж заради '
  + 'немає нема бракує бракувало вистачає вистачить вистачало досить трохи більше менше пів два дві три чотири обидва обидві півтора півтори');
const LOCATIVE = words('в у на по при о');
const BEFORE_PRONOUN = words('в у на по за про через від од до з із зі для біля коло після крім окрім проти навпроти навколо замість заради без повз поза крізь');
const PRONOUN = words('мене тебе себе кого чого того цього всього усього');
const PRONOUN_LOCATIVE = words('тому цьому чому кому всьому усьому');
/** Substances and seasons are nearly always singular: набрати води́, посеред зими́. */
const SINGULAR = words('води землі трави роси зими весни золи смоли кори');
const NOT_ADJECTIVE = words('його нього чого нічого кого нікого мої твої свої');

/** Stress that depends on the neighbouring words, or -1. Neighbours are empty at a phrase edge. */
export function contextStress(word: string, vowels: number, previous = '', next = '', sentence: string[] = []): number {
  if (PRONOUN.has(word) && BEFORE_PRONOUN.has(previous)) return vowels - 2;
  if (PRONOUN_LOCATIVE.has(word) && LOCATIVE.has(previous)) return vowels - 2;
  // Ні́чого робити, but не хочу нічо́го робити.
  if (/^(нічого|ніколи|ніде|нікуди)$/.test(word) && /ти(ся|сь)?$/.test(next) && !sentence.includes('не')) return 0;
  if (word === 'замок') return previous === 'на' || sentence.some(w => /^(ключ|двер|відч|відімк|замкн|зам[ио]ка|скрин|хвіртк|злама)/.test(w)) ? 1 : 0;
  if (word === 'плачу') return next === 'за' || sentence.some(w => /^(грош|грив|монет|ціну|борг)/.test(w)) ? 1 : 0;
  if (word === 'брати') return /^(мої|твої|наші|ваші|їхні|його|її|ці|ті|обидва|старші|менші)$/.test(previous) ? 1 : 0;
  if (!table.loaded) return -1;
  const adjective = /(ого|ої|єї)$/.test(previous) && !NOT_ADJECTIVE.has(previous);
  const locative = LOCATIVE.has(previous) || /[іо]й$/.test(previous);
  const plural = /[ії]$/.test(previous) && !GENITIVE.has(previous);
  if (SINGULAR.has(word) && plural && !adjective) return dictionaryStress(word, vowels);
  const marker = adjective || GENITIVE.has(previous) || SINGULAR.has(word)
    || (previous === 'у' && /^(сестри|жінки|дочки|доньки|тітки|подруги)$/.test(word)) ? 's' : locative ? 'l' : '';
  if (!marker) return -1;
  const fromEnd = table.exact(word, marker);
  return fromEnd < 0 ? -1 : Math.max(0, vowels - 1 - fromEnd);
}
