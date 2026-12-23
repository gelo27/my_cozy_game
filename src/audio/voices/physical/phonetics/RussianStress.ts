import { RUSSIAN_WORDS } from './russianWords';
import { WordList } from './WordList';

const list = new WordList(RUSSIAN_WORDS, {
  any: /^(?:[ауыиеоюяйь]|[ая]ми?|[ая]х|[ое][йюмв]|[ыи][ейхм]|[ыи]ми|[ао][яей]|[ая]я|[оеыи]е|[ую]ю|[ое]го|[ое]му|[еи]шь|[еиаяую]т|[еи]те|[ьй]те|(?:[иаяеыо]|[ое]ва|ну)(?:л[аои]?|ть|в|вши)|ост(?:ь|и|ью|ей)|)$/,
  verb: /^(?:л[аои]?|ть|те|в|вши|ю|ешь|ет|ем|ете|ют|йт?е?|ни(?:е|ю|я|и|ем|й))$/,
  plural: /^(?:[ое]в|ей|[ая]ми?|[ая]х)$/,
  late: /^(?!)/, early: /^ост/, order: /^(?!)/,
  soften: [[/л(?=(?:ю|ять|ят)$)/, '']],
  prefix: /^(?:не|наи)/,
});

const words = (list: string) => new Set(list.split(' '));
const GENITIVE = words('без от до с со из для у около возле после кроме против вокруг вместо среди вдоль ради мимо нет не хватает много мало немного больше меньше пол два две три четыре оба обе полтора полторы');
const PLACE = words('в во на');
const NOT_ADJECTIVE = words('его него чего ничего кого никого');

/** The stressed vowel counted from the start, and whether that vowel is ё written as е. */
export function russianStress(word: string, vowels: number, previous = ''): { index: number; yo: boolean } | undefined {
  if (!vowels) return undefined;
  // У руки́ against две ру́ки: a form that also names several things keeps its singular stress after these words.
  // В саду́ against к са́ду.
  const singular = GENITIVE.has(previous) || /(ого|его|ой|ей)$/.test(previous) && !NOT_ADJECTIVE.has(previous);
  const known = list.find(word, singular ? 's' : PLACE.has(previous) ? 'l' : '') ?? (/..(ся|сь)$/.test(word) ? list.find(word.slice(0, -2)) : undefined);
  return known && (vowels > 1 || known.yo) ? { ...known, index: Math.min(vowels - 1, known.index) } : undefined;
}
