export type UkCase = 'nominative' | 'genitive' | 'dative' | 'accusative' | 'instrumental' | 'locative' | 'vocative';
export type UkGender = 'masculine' | 'feminine';

type NameForms = readonly [UkGender, string, string, string, string, string, string];
const names: Readonly<Record<string, NameForms>> = {
  Петро: ['masculine', 'Петра', 'Петрові', 'Петра', 'Петром', 'Петрові', 'Петре'],
  Оксана: ['feminine', 'Оксани', 'Оксані', 'Оксану', 'Оксаною', 'Оксані', 'Оксано'],
  Тарас: ['masculine', 'Тараса', 'Тарасові', 'Тараса', 'Тарасом', 'Тарасові', 'Тарасе'],
  Галя: ['feminine', 'Галі', 'Галі', 'Галю', 'Галею', 'Галі', 'Галю'],
  Богдан: ['masculine', 'Богдана', 'Богданові', 'Богдана', 'Богданом', 'Богданові', 'Богдане'],
  Ліда: ['feminine', 'Ліди', 'Ліді', 'Ліду', 'Лідою', 'Ліді', 'Лідо'],
  Остап: ['masculine', 'Остапа', 'Остапові', 'Остапа', 'Остапом', 'Остапові', 'Остапе'],
  Ярина: ['feminine', 'Ярини', 'Ярині', 'Ярину', 'Яриною', 'Ярині', 'Ярино'],
  Степан: ['masculine', 'Степана', 'Степанові', 'Степана', 'Степаном', 'Степанові', 'Степане'],
  Марта: ['feminine', 'Марти', 'Марті', 'Марту', 'Мартою', 'Марті', 'Марто'],
  Ігор: ['masculine', 'Ігоря', 'Ігореві', 'Ігоря', 'Ігорем', 'Ігореві', 'Ігорю'],
  Софія: ['feminine', 'Софії', 'Софії', 'Софію', 'Софією', 'Софії', 'Софіє'],
  Марко: ['masculine', 'Марка', 'Маркові', 'Марка', 'Марком', 'Маркові', 'Марку'],
  Олена: ['feminine', 'Олени', 'Олені', 'Олену', 'Оленою', 'Олені', 'Олено'],
  Данило: ['masculine', 'Данила', 'Данилові', 'Данила', 'Данилом', 'Данилові', 'Даниле'],
  Віра: ['feminine', 'Віри', 'Вірі', 'Віру', 'Вірою', 'Вірі', 'Віро'],
  Назар: ['masculine', 'Назара', 'Назарові', 'Назара', 'Назаром', 'Назарові', 'Назаре'],
  Ірина: ['feminine', 'Ірини', 'Ірині', 'Ірину', 'Іриною', 'Ірині', 'Ірино'],
  Максим: ['masculine', 'Максима', 'Максимові', 'Максима', 'Максимом', 'Максимові', 'Максиме'],
  Злата: ['feminine', 'Злати', 'Златі', 'Злату', 'Златою', 'Златі', 'Злато'],
  Лев: ['masculine', 'Лева', 'Левові', 'Лева', 'Левом', 'Левові', 'Леве'],
  Катерина: ['feminine', 'Катерини', 'Катерині', 'Катерину', 'Катериною', 'Катерині', 'Катерино'],
  Павло: ['masculine', 'Павла', 'Павлові', 'Павла', 'Павлом', 'Павлові', 'Павле'],
  Соломія: ['feminine', 'Соломії', 'Соломії', 'Соломію', 'Соломією', 'Соломії', 'Соломіє'],
  Роман: ['masculine', 'Романа', 'Романові', 'Романа', 'Романом', 'Романові', 'Романе'],
  Леся: ['feminine', 'Лесі', 'Лесі', 'Лесю', 'Лесею', 'Лесі', 'Лесю'],
  Віктор: ['masculine', 'Віктора', 'Вікторові', 'Віктора', 'Віктором', 'Вікторові', 'Вікторе'],
  Надія: ['feminine', 'Надії', 'Надії', 'Надію', 'Надією', 'Надії', 'Надіє'],
  Андрій: ['masculine', 'Андрія', 'Андрієві', 'Андрія', 'Андрієм', 'Андрієві', 'Андрію'],
  Дарина: ['feminine', 'Дарини', 'Дарині', 'Дарину', 'Дариною', 'Дарині', 'Дарино'],
};
const cases = { genitive: 1, dative: 2, accusative: 3, instrumental: 4, locative: 5, vocative: 6 } as const;

export function ukNameGender(name: string | undefined): UkGender | undefined {
  return name !== undefined && Object.hasOwn(names, name) ? names[name][0] : undefined;
}

export function ukNameForm(name: string | undefined, grammaticalCase: UkCase): string | undefined {
  if (!name || !Object.hasOwn(names, name)) return undefined;
  return grammaticalCase === 'nominative' ? name : names[name][cases[grammaticalCase]];
}

type SixForms = readonly [string, string, string, string, string, string];
interface WorkForms {
  infinitive: string;
  past: readonly [string, string, string];
  present: SixForms;
  object?: string;
}
// Keep this order in sync with WORK_EVENTS (the stable event detail codes).
const work: readonly WorkForms[] = [
  { infinitive: 'поливати', past: ['поливав', 'поливала', 'поливали'], present: ['поливаю', 'поливаєш', 'поливає', 'поливаємо', 'поливаєте', 'поливають'], object: 'грядки' },
  { infinitive: 'збирати', past: ['збирав', 'збирала', 'збирали'], present: ['збираю', 'збираєш', 'збирає', 'збираємо', 'збираєте', 'збирають'], object: 'врожай' },
  { infinitive: 'сіяти', past: ['сіяв', 'сіяла', 'сіяли'], present: ['сію', 'сієш', 'сіє', 'сіємо', 'сієте', 'сіють'] },
  { infinitive: 'рубати', past: ['рубав', 'рубала', 'рубали'], present: ['рубаю', 'рубаєш', 'рубає', 'рубаємо', 'рубаєте', 'рубають'], object: 'дерево' },
  { infinitive: 'добувати', past: ['добував', 'добувала', 'добували'], present: ['добуваю', 'добуваєш', 'добуває', 'добуваємо', 'добуваєте', 'добувають'], object: 'камінь' },
];
const future: SixForms = ['буду', 'будеш', 'буде', 'будемо', 'будете', 'будуть'];

export function ukWork(detail: number, {
  person = 3, gender, plural = false, tense = 'past', negated = false,
}: {
  person?: 1 | 2 | 3; gender?: UkGender; plural?: boolean;
  tense?: 'past' | 'present' | 'future' | 'infinitive'; negated?: boolean;
} = {}): string | undefined {
  const forms = work[detail - 1];
  if (!forms) return undefined;
  const index = (plural ? 3 : 0) + person - 1;
  const verb = tense === 'past' ? forms.past[plural || !gender ? 2 : gender === 'feminine' ? 1 : 0] :
    tense === 'present' ? forms.present[index] : tense === 'future' ? `${future[index]} ${forms.infinitive}` : forms.infinitive;
  return `${negated ? 'не ' : ''}${verb}${forms.object ? ` ${forms.object}` : ''}`;
}

const units = {
  minute: ['хвилина', 'хвилини', 'хвилин'],
  hour: ['година', 'години', 'годин'],
  day: ['день', 'дні', 'днів'],
} as const;

export function ukQuantity(value: number, unit: keyof typeof units): string {
  const n = Math.max(0, Math.floor(value));
  const last = n % 10, lastTwo = n % 100;
  const form = lastTwo >= 11 && lastTwo <= 14 ? 2 : last === 1 ? 0 : last >= 2 && last <= 4 ? 1 : 2;
  return `${n} ${units[unit][form]}`;
}

const speechStress: Readonly<Record<string, string>> = {
  домовилися: 'домо́вилися', десятій: 'деся́тій', нещодавно: 'нещода́вно', поливав: 'полива́в',
  поливала: 'полива́ла', врожай: 'врожа́й', урожай: 'урожа́й', перепочинемо: 'перепочи́немо',
  перепочинеш: 'перепочи́неш', прохання: 'проха́ння', надіє: 'Наді́є', надії: 'Наді́ї',
  оксано: 'Окса́но', оксани: 'Окса́ни', завтра: 'за́втра', ранку: 'ра́нку',
  // Spelled alike but stressed by meaning: the one meant in these lines
  дерева: 'дере́ва', голови: 'голови́', землі: 'землі́', ноги: 'но́ги', руки: 'ру́ки', качки: 'качки́',
  думки: 'думки́', вагу: 'вагу́', весни: 'весни́', листа: 'листа́', золота: 'зо́лота', образи: 'обра́зи',
  теплі: 'теплі́', другу: 'дру́гу', варта: 'ва́рта', мука: 'му́ка', шкода: 'шкода́', дружи: 'дружи́',
  самого: 'са́мого',
};

export function ukSpeechText(text: string): string {
  return text.replace(/\p{L}+(?:[’'-]\p{L}+)*/gu, (word, offset) => {
    if (word === 'ніколи' && /нудьгувати\s+$/iu.test(text.slice(0, offset))) return 'ні́коли';
    if (word === 'душі' && /(до|на)\s+$/iu.test(text.slice(0, offset))) return 'душі́';
    const lower = word.toLocaleLowerCase('uk');
    if (!Object.hasOwn(speechStress, lower)) return word;
    const stress = speechStress[lower];
    return word[0] === word[0].toLocaleUpperCase('uk') ? stress[0].toLocaleUpperCase('uk') + stress.slice(1)
      : stress[0].toLocaleLowerCase('uk') + stress.slice(1);
  });
}
