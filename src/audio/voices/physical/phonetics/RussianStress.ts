import { StressTable } from './StressTable';

// Built by tools/russian-stress/build.py from OpenRussian.org data (CC BY-SA 4.0).
const table = new StressTable(), YO = 16;
export const installRussianStress = (raw: Uint8Array): void => table.install(raw);

const words = (list: string) => new Set(list.split(' '));
const GENITIVE = words('без от до с со из для у около возле после кроме против вокруг вместо среди вдоль ради мимо нет не хватает много мало немного больше меньше пол два две три четыре оба обе полтора полторы');
const NOT_ADJECTIVE = words('его него чего ничего кого никого');

/** The stressed vowel counted from the start, and whether that vowel is ё written as е. */
export function russianStress(word: string, vowels: number, previous = ''): { index: number; yo: boolean } | undefined {
  if (!vowels || !table.loaded) return undefined;
  let value = vowels === 1 ? table.exact(word, 'y') : -1;
  if (vowels > 1) {
    // У руки́ against две ру́ки: a form that also names several things keeps its singular stress after these words.
    if (GENITIVE.has(previous) || /(ого|его|ой|ей)$/.test(previous) && !NOT_ADJECTIVE.has(previous)) value = table.exact(word, 's');
    if (value < 0) value = table.ending(word);
  }
  return value < 0 ? undefined : { index: Math.max(0, vowels - 1 - value % YO), yo: value >= YO };
}
