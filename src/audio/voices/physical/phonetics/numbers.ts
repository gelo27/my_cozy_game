export type NumLang = 'uk' | 'ru';
export type NumCase = 'nom' | 'gen' | 'dat' | 'ins' | 'loc';
export type NumGender = 'm' | 'f' | 'n' | 'pl';

export interface OrdinalSpec {
  ncase: NumCase;
  gender: NumGender;
  /** Used in Russian to distinguish feminine gen/dat/ins/loc from masculine/neuter */
  accFem?: boolean;
}

export interface ParsedNumContext {
  words: string[];
}

// =========================================================================
// STRESS DICTIONARY REGISTRATION HELPER
// =========================================================================

const ALL_VOWELS = 'аоуеиіяюєїыэё';

export function registerAccentedWords(dict: Record<string, number>, accentedWords: Iterable<string>): void {
  for (const raw of accentedWords) {
    const clean = raw.toLowerCase().replace(/['’ʼ`]/g, '');
    let vowelCount = 0;
    let stressIdx = -1;
    for (const ch of clean) {
      if (ch === '\u0301' || ch === '´') {
        if (vowelCount > 0) stressIdx = vowelCount - 1;
        continue;
      }
      if (ALL_VOWELS.includes(ch)) vowelCount++;
    }
    const plain = clean.replace(/[\u0301´]/g, '');
    if (stressIdx >= 0 && plain && !Object.hasOwn(dict, plain)) {
      dict[plain] = stressIdx;
    }
  }
}

export function splitAccentedWord(word: string): { letters: string[]; mark: number } {
  const letters: string[] = [];
  let mark = -1;
  for (const ch of Array.from(word)) {
    if (ch === '\u0301' || ch === '´') {
      if (letters.length > 0 && ALL_VOWELS.includes(letters[letters.length - 1].toLowerCase())) {
        mark = letters.length - 1;
      }
      continue;
    }
    letters.push(ch);
  }
  return { letters, mark };
}

// =========================================================================
// ORDINAL DECLENSION HELPERS
// =========================================================================

interface HardOrdForms {
  stem: string;
  endStressed?: boolean; // e.g. второ́й, шесто́й, седьмо́й, восьмо́й, сороково́й, нулево́й (RU) / сорокови́й (UK)
  mascNom?: string;      // override e.g. о́й vs ы́й
}

function declineUkOrd(spec: HardOrdForms, c: NumCase, g: NumGender, accFem = false): string {
  const s = spec.stem;
  const end = Boolean(spec.endStressed);
  if (g === 'pl') {
    if (c === 'nom') return s + (end ? 'і́' : 'і');
    if (c === 'gen' || c === 'loc') return s + (end ? 'и́х' : 'их');
    if (c === 'dat') return s + (end ? 'и́м' : 'им');
    return s + (end ? 'и́ми' : 'ими');
  }
  if (g === 'f') {
    if (c === 'nom') return s + (end ? 'а́' : 'а');
    if (accFem) return s + (end ? 'у́' : 'у');
    if (c === 'gen') return s + (end ? 'о́ї' : 'ої');
    if (c === 'ins') return s + (end ? 'о́ю' : 'ою');
    return s + (end ? 'і́й' : 'ій');
  }
  if (g === 'n') {
    if (c === 'nom') return s + (end ? 'е́' : 'е');
  }
  // Masculine or oblique neuter
  if (c === 'nom') return s + (spec.mascNom ?? (end ? 'и́й' : 'ий'));
  if (c === 'gen') return s + (end ? 'о́го' : 'ого');
  if (c === 'dat' || c === 'loc') return s + (end ? 'о́му' : 'ому');
  return s + (end ? 'и́м' : 'им');
}

function declineUkSoftThird(c: NumCase, g: NumGender, accFem = false): string {
  if (g === 'pl') {
    if (c === 'nom') return 'тре́ті';
    if (c === 'gen' || c === 'loc') return 'тре́тіх';
    if (c === 'dat') return 'тре́тім';
    return 'тре́тіми';
  }
  if (g === 'f') {
    if (c === 'nom') return 'тре́тя';
    if (accFem) return 'тре́тю';
    if (c === 'gen') return 'тре́тьої';
    if (c === 'ins') return 'тре́тьою';
    return 'тре́тій';
  }
  if (g === 'n' && c === 'nom') return 'тре́тє';
  if (c === 'nom') return 'тре́тій';
  if (c === 'gen') return 'тре́тього';
  if (c === 'dat' || c === 'loc') return 'тре́тьому';
  return 'тре́тім';
}

function declineRuOrd(spec: HardOrdForms, c: NumCase, g: NumGender, accFem = false): string {
  const s = spec.stem;
  const end = Boolean(spec.endStressed);
  if (g === 'pl') {
    if (c === 'nom') return s + (end ? 'ы́е' : 'ые');
    if (c === 'gen' || c === 'loc') return s + (end ? 'ы́х' : 'ых');
    if (c === 'dat') return s + (end ? 'ы́м' : 'ым');
    return s + (end ? 'ы́ми' : 'ыми');
  }
  if (g === 'f') {
    if (c === 'nom') return s + (end ? 'а́я' : 'ая');
    if (accFem) return s + (end ? 'у́ю' : 'ую');
    return s + (end ? 'о́й' : 'ой');
  }
  if (g === 'n' && c === 'nom') return s + (end ? 'о́е' : 'ое');
  if (c === 'nom') return s + (spec.mascNom ?? (end ? 'о́й' : 'ый'));
  if (c === 'gen') return s + (end ? 'о́го' : 'ого');
  if (c === 'dat') return s + (end ? 'о́му' : 'ому');
  if (c === 'ins') return s + (end ? 'ы́м' : 'ым');
  return s + (end ? 'о́м' : 'ом');
}

function declineRuSoftThird(c: NumCase, g: NumGender, accFem = false): string {
  if (g === 'pl') {
    if (c === 'nom') return 'тре́тьи';
    if (c === 'gen' || c === 'loc') return 'тре́тьих';
    if (c === 'dat') return 'тре́тьим';
    return 'тре́тьими';
  }
  if (g === 'f') {
    if (c === 'nom') return 'тре́тья';
    if (accFem) return 'тре́тью';
    return 'тре́тьей';
  }
  if (g === 'n' && c === 'nom') return 'тре́тье';
  if (c === 'nom') return 'тре́тий';
  if (c === 'gen') return 'тре́тьего';
  if (c === 'dat') return 'тре́тьему';
  if (c === 'ins') return 'тре́тьим';
  return 'тре́тьем';
}

// =========================================================================
// UKRAINIAN NUMBER TABLES
// =========================================================================

type CaseForms = Record<NumCase, string>;

const UK_ZERO: CaseForms = { nom: 'нуль', gen: 'нуля́', dat: 'нулю́', ins: 'нуле́м', loc: 'нулі́' };

const UK_ONE: Record<'m' | 'f' | 'n', CaseForms> = {
  m: { nom: 'оди́н', gen: 'одного́', dat: 'одному́', ins: 'одни́м', loc: 'одно́му' },
  f: { nom: 'одна́', gen: 'одніє́ї', dat: 'одні́й', ins: 'одніє́ю', loc: 'одні́й' },
  n: { nom: 'одне́', gen: 'одного́', dat: 'одному́', ins: 'одни́м', loc: 'одно́му' }
};

const UK_TWO: Record<'m' | 'f' | 'n', CaseForms> = {
  m: { nom: 'два', gen: 'двох', dat: 'двом', ins: 'двома́', loc: 'двох' },
  f: { nom: 'дві', gen: 'двох', dat: 'двом', ins: 'двома́', loc: 'двох' },
  n: { nom: 'два', gen: 'двох', dat: 'двом', ins: 'двома́', loc: 'двох' }
};

const UK_UNITS: Record<number, CaseForms> = {
  3: { nom: 'три', gen: 'трьох', dat: 'трьом', ins: 'трьома́', loc: 'трьох' },
  4: { nom: 'чоти́ри', gen: 'чотирьо́х', dat: 'чотирьо́м', ins: 'чотирма́', loc: 'чотирьо́х' },
  5: { nom: "п'ять", gen: "п'яти́", dat: "п'яти́", ins: "п'ятьма́", loc: "п'яти́" },
  6: { nom: 'шість', gen: 'шести́', dat: 'шести́', ins: 'шістьма́', loc: 'шести́' },
  7: { nom: 'сім', gen: 'семи́', dat: 'семи́', ins: 'сімома́', loc: 'семи́' },
  8: { nom: 'ві́сім', gen: 'восьми́', dat: 'восьми́', ins: 'вісьмома́', loc: 'восьми́' },
  9: { nom: "де́в'ять", gen: "дев'яти́", dat: "дев'яти́", ins: "дев'ятьма́", loc: "дев'яти́" }
};

const UK_TEENS: Record<number, CaseForms> = {
  10: { nom: 'де́сять', gen: 'десяти́', dat: 'десяти́', ins: 'десятьма́', loc: 'десяти́' },
  11: { nom: 'одина́дцять', gen: 'одина́дцяти', dat: 'одина́дцяти', ins: 'одина́дцятьма', loc: 'одина́дцяти' },
  12: { nom: 'двана́дцять', gen: 'двана́дцяти', dat: 'двана́дцяти', ins: 'двана́дцятьма', loc: 'двана́дцяти' },
  13: { nom: 'трина́дцять', gen: 'трина́дцяти', dat: 'трина́дцяти', ins: 'трина́дцятьма', loc: 'трина́дцяти' },
  14: { nom: 'чотирна́дцять', gen: 'чотирна́дцяти', dat: 'чотирна́дцяти', ins: 'чотирна́дцятьма', loc: 'чотирна́дцяти' },
  15: { nom: "п'ятна́дцять", gen: "п'ятна́дцяти", dat: "п'ятна́дцяти", ins: "п'ятна́дцятьма", loc: "п'ятна́дцяти" },
  16: { nom: 'шістна́дцять', gen: 'шістна́дцяти', dat: 'шістна́дцяти', ins: 'шістна́дцятьма', loc: 'шістна́дцяти' },
  17: { nom: 'сімна́дцять', gen: 'сімна́дцяти', dat: 'сімна́дцяти', ins: 'сімна́дцятьма', loc: 'сімна́дцяти' },
  18: { nom: 'вісімна́дцять', gen: 'вісімна́дцяти', dat: 'вісімна́дцяти', ins: 'вісімна́дцятьма', loc: 'вісімна́дцяти' },
  19: { nom: "дев'ятна́дцять", gen: "дев'ятна́дцяти", dat: "дев'ятна́дцяти", ins: "дев'ятна́дцятьма", loc: "дев'ятна́дцяти" }
};

const UK_TENS: Record<number, CaseForms> = {
  2: { nom: 'два́дцять', gen: 'двадцяти́', dat: 'двадцяти́', ins: 'двадцятьма́', loc: 'двадцяти́' },
  3: { nom: 'три́дцять', gen: 'тридцяти́', dat: 'тридцяти́', ins: 'тридцятьма́', loc: 'тридцяти́' },
  4: { nom: 'со́рок', gen: 'сорока́', dat: 'сорока́', ins: 'сорока́', loc: 'сорока́' },
  5: { nom: "п'ятдеся́т", gen: "п'ятдесяти́", dat: "п'ятдесяти́", ins: "п'ятдесятьма́", loc: "п'ятдесяти́" },
  6: { nom: 'шістдеся́т', gen: 'шістдесяти́', dat: 'шістдесяти́', ins: 'шістдесятьма́', loc: 'шістдесяти́' },
  7: { nom: 'сімдеся́т', gen: 'сімдесяти́', dat: 'сімдесяти́', ins: 'сімдесятьма́', loc: 'сімдесяти́' },
  8: { nom: 'вісімдеся́т', gen: 'вісімдесяти́', dat: 'вісімдесяти́', ins: 'вісімдесятьма́', loc: 'вісімдесяти́' },
  9: { nom: "дев'яно́сто", gen: "дев'яно́ста", dat: "дев'яно́ста", ins: "дев'яно́ста", loc: "дев'яно́ста" }
};

const UK_HUNDREDS: Record<number, CaseForms> = {
  1: { nom: 'сто', gen: 'ста', dat: 'ста', ins: 'ста', loc: 'ста' },
  2: { nom: 'дві́сті', gen: 'двохсо́т', dat: 'двомста́м', ins: 'двомаста́ми', loc: 'двохста́х' },
  3: { nom: 'три́ста', gen: 'трьохсо́т', dat: 'трьомста́м', ins: 'трьомаста́ми', loc: 'трьохста́х' },
  4: { nom: 'чоти́риста', gen: 'чотирьохсо́т', dat: 'чотирьомста́м', ins: 'чотирмаста́ми', loc: 'чотирьохста́х' },
  5: { nom: "п'ятсо́т", gen: "п'ятисо́т", dat: "п'ятиста́м", ins: "п'ятьмаста́ми", loc: "п'ятиста́х" },
  6: { nom: 'шістсо́т', gen: 'шестисо́т', dat: 'шестиста́м', ins: 'шістьмаста́ми', loc: 'шестиста́х' },
  7: { nom: 'сімсо́т', gen: 'семисо́т', dat: 'семиста́м', ins: 'сімомаста́ми', loc: 'семиста́х' },
  8: { nom: 'вісімсо́т', gen: 'восьмисо́т', dat: 'восьмиста́м', ins: 'вісьмомаста́ми', loc: 'восьмиста́х' },
  9: { nom: "дев'ятсо́т", gen: "дев'ятисо́т", dat: "дев'ятиста́м", ins: "дев'ятьмаста́ми", loc: "дев'ятиста́х" }
};

const UK_ORD_UNITS: Record<number, HardOrdForms> = {
  1: { stem: 'пе́рш' },
  2: { stem: 'дру́г' },
  // 3 handled by declineUkSoftThird
  4: { stem: 'четве́рт' },
  5: { stem: "п'я́т" },
  6: { stem: 'шо́ст' },
  7: { stem: 'сьо́м' },
  8: { stem: 'во́сьм' },
  9: { stem: "дев'я́т" }
};

const UK_ORD_TEENS: Record<number, HardOrdForms> = {
  10: { stem: 'деся́т' },
  11: { stem: 'одина́дцят' },
  12: { stem: 'двана́дцят' },
  13: { stem: 'трина́дцят' },
  14: { stem: 'чотирна́дцят' },
  15: { stem: "п'ятна́дцят" },
  16: { stem: 'шістна́дцят' },
  17: { stem: 'сімна́дцят' },
  18: { stem: 'вісімна́дцят' },
  19: { stem: "дев'ятна́дцят" }
};

const UK_ORD_TENS: Record<number, HardOrdForms> = {
  2: { stem: 'двадця́т' },
  3: { stem: 'тридця́т' },
  4: { stem: 'сороко́в' },
  5: { stem: "п'ятдеся́т" },
  6: { stem: 'шістдеся́т' },
  7: { stem: 'сімдеся́т' },
  8: { stem: 'вісімдеся́т' },
  9: { stem: "дев'яно́ст" }
};

const UK_ORD_HUNDREDS: Record<number, HardOrdForms> = {
  1: { stem: 'со́т' },
  2: { stem: 'двохсо́т' },
  3: { stem: 'трьохсо́т' },
  4: { stem: 'чотирьохсо́т' },
  5: { stem: "п'ятисо́т" },
  6: { stem: 'шестисо́т' },
  7: { stem: 'семисо́т' },
  8: { stem: 'восьмисо́т' },
  9: { stem: "дев'ятисо́т" }
};

interface ScaleForms {
  gender: 'm' | 'f';
  sg: CaseForms;
  paucalNom: string;
  plNom: string;
  plOblique: Record<Exclude<NumCase, 'nom'>, string>;
  ordStem: string;
}

const UK_SCALES: ScaleForms[] = [
  {
    gender: 'f',
    sg: { nom: 'ти́сяча', gen: 'ти́сячі', dat: 'ти́сячі', ins: 'ти́сячею', loc: 'ти́сячі' },
    paucalNom: 'ти́сячі',
    plNom: 'ти́сяч',
    plOblique: { gen: 'ти́сяч', dat: 'ти́сячам', ins: 'ти́сячами', loc: 'ти́сячах' },
    ordStem: 'ти́сячн'
  },
  {
    gender: 'm',
    sg: { nom: 'мільйо́н', gen: 'мільйо́на', dat: 'мільйо́ну', ins: 'мільйо́ном', loc: 'мільйо́ні' },
    paucalNom: 'мільйо́ни',
    plNom: 'мільйо́нів',
    plOblique: { gen: 'мільйо́нів', dat: 'мільйо́нам', ins: 'мільйо́нами', loc: 'мільйо́нах' },
    ordStem: 'мільйо́нн'
  },
  {
    gender: 'm',
    sg: { nom: 'мілья́рд', gen: 'мілья́рда', dat: 'мілья́рду', ins: 'мілья́рдом', loc: 'мілья́рді' },
    paucalNom: 'мілья́рди',
    plNom: 'мілья́рдів',
    plOblique: { gen: 'мілья́рдів', dat: 'мілья́рдам', ins: 'мілья́рдами', loc: 'мілья́рдах' },
    ordStem: 'мілья́рдн'
  },
  {
    gender: 'm',
    sg: { nom: 'трильйо́н', gen: 'трильйо́на', dat: 'трильйо́ну', ins: 'трильйо́ном', loc: 'трильйо́ні' },
    paucalNom: 'трильйо́ни',
    plNom: 'трильйо́нів',
    plOblique: { gen: 'трильйо́нів', dat: 'трильйо́нам', ins: 'трильйо́нами', loc: 'трильйо́нах' },
    ordStem: 'трильйо́нн'
  }
];

// =========================================================================
// RUSSIAN NUMBER TABLES
// =========================================================================

const RU_ZERO: CaseForms = { nom: 'ноль', gen: 'нуля́', dat: 'нулю́', ins: 'нулём', loc: 'нуле́' };

const RU_ONE: Record<'m' | 'f' | 'n', CaseForms> = {
  m: { nom: 'оди́н', gen: 'одного́', dat: 'одному́', ins: 'одни́м', loc: 'одно́м' },
  f: { nom: 'одна́', gen: 'одно́й', dat: 'одно́й', ins: 'одно́й', loc: 'одно́й' },
  n: { nom: 'одно́', gen: 'одного́', dat: 'одному́', ins: 'одни́м', loc: 'одно́м' }
};

const RU_TWO: Record<'m' | 'f' | 'n', CaseForms> = {
  m: { nom: 'два', gen: 'двух', dat: 'двум', ins: 'двумя́', loc: 'двух' },
  f: { nom: 'две', gen: 'двух', dat: 'двум', ins: 'двумя́', loc: 'двух' },
  n: { nom: 'два', gen: 'двух', dat: 'двум', ins: 'двумя́', loc: 'двух' }
};

const RU_UNITS: Record<number, CaseForms> = {
  3: { nom: 'три', gen: 'трёх', dat: 'трём', ins: 'тремя́', loc: 'трёх' },
  4: { nom: 'четы́ре', gen: 'четырёх', dat: 'четырём', ins: 'четырьмя́', loc: 'четырёх' },
  5: { nom: 'пять', gen: 'пяти́', dat: 'пяти́', ins: 'пятью́', loc: 'пяти́' },
  6: { nom: 'шесть', gen: 'шести́', dat: 'шести́', ins: 'шестью́', loc: 'шести́' },
  7: { nom: 'семь', gen: 'семи́', dat: 'семи́', ins: 'семью́', loc: 'семи́' },
  8: { nom: 'во́семь', gen: 'восьми́', dat: 'восьми́', ins: 'восьмью́', loc: 'восьми́' },
  9: { nom: 'де́вять', gen: 'девяти́', dat: 'девяти́', ins: 'девятью́', loc: 'девяти́' }
};

const RU_TEENS: Record<number, CaseForms> = {
  10: { nom: 'де́сять', gen: 'десяти́', dat: 'десяти́', ins: 'десятью́', loc: 'десяти́' },
  11: { nom: 'оди́ннадцать', gen: 'оди́ннадцати', dat: 'оди́ннадцати', ins: 'оди́ннадцатью', loc: 'оди́ннадцати' },
  12: { nom: 'двена́дцать', gen: 'двена́дцати', dat: 'двена́дцати', ins: 'двена́дцатью', loc: 'двена́дцати' },
  13: { nom: 'трина́дцать', gen: 'трина́дцати', dat: 'трина́дцати', ins: 'трина́дцатью', loc: 'трина́дцати' },
  14: { nom: 'четы́рнадцать', gen: 'четы́рнадцати', dat: 'четы́рнадцати', ins: 'четы́рнадцатью', loc: 'четы́рнадцати' },
  15: { nom: 'пятна́дцать', gen: 'пятна́дцати', dat: 'пятна́дцати', ins: 'пятна́дцатью', loc: 'пятна́дцати' },
  16: { nom: 'шестна́дцать', gen: 'шестна́дцати', dat: 'шестна́дцати', ins: 'шестна́дцатью', loc: 'шестна́дцати' },
  17: { nom: 'семна́дцать', gen: 'семна́дцати', dat: 'семна́дцати', ins: 'семна́дцатью', loc: 'семна́дцати' },
  18: { nom: 'восемна́дцать', gen: 'восемна́дцати', dat: 'восемна́дцати', ins: 'восемна́дцатью', loc: 'восемна́дцати' },
  19: { nom: 'девятна́дцать', gen: 'девятна́дцати', dat: 'девятна́дцати', ins: 'девятна́дцатью', loc: 'девятна́дцати' }
};

const RU_TENS: Record<number, CaseForms> = {
  2: { nom: 'два́дцать', gen: 'двадцати́', dat: 'двадцати́', ins: 'двадцатью́', loc: 'двадцати́' },
  3: { nom: 'три́дцать', gen: 'тридцати́', dat: 'тридцати́', ins: 'тридцатью́', loc: 'тридцати́' },
  4: { nom: 'со́рок', gen: 'сорока́', dat: 'сорока́', ins: 'сорока́', loc: 'сорока́' },
  5: { nom: 'пятьдеся́т', gen: 'пяти́десяти', dat: 'пяти́десяти', ins: 'пятью́десятью', loc: 'пяти́десяти' },
  6: { nom: 'шестьдеся́т', gen: 'шести́десяти', dat: 'шести́десяти', ins: 'шестью́десятью', loc: 'шести́десяти' },
  7: { nom: 'се́мьдесят', gen: 'семи́десяти', dat: 'семи́десяти', ins: 'семью́десятью', loc: 'семи́десяти' },
  8: { nom: 'во́семьдесят', gen: 'восьми́десяти', dat: 'восьми́десяти', ins: 'восьмью́десятью', loc: 'восьми́десяти' },
  9: { nom: 'девяно́сто', gen: 'девяно́ста', dat: 'девяно́ста', ins: 'девяно́ста', loc: 'девяно́ста' }
};

const RU_HUNDREDS: Record<number, CaseForms> = {
  1: { nom: 'сто', gen: 'ста', dat: 'ста', ins: 'ста', loc: 'ста' },
  2: { nom: 'две́сти', gen: 'двухсо́т', dat: 'двумста́м', ins: 'двумяста́ми', loc: 'двухста́х' },
  3: { nom: 'три́ста', gen: 'трёхсо́т', dat: 'трёмста́м', ins: 'тремяста́ми', loc: 'трёхста́х' },
  4: { nom: 'четы́реста', gen: 'четырёхсо́т', dat: 'четырёмста́м', ins: 'четырьмяста́ми', loc: 'четырёхста́х' },
  5: { nom: 'пятьсо́т', gen: 'пятисо́т', dat: 'пятиста́м', ins: 'пятьюста́ми', loc: 'пятиста́х' },
  6: { nom: 'шестьсо́т', gen: 'шестисо́т', dat: 'шестиста́м', ins: 'шестьюста́ми', loc: 'шестиста́х' },
  7: { nom: 'семьсо́т', gen: 'семисо́т', dat: 'семиста́м', ins: 'семьюста́ми', loc: 'семиста́х' },
  8: { nom: 'восемьсо́т', gen: 'восьмисо́т', dat: 'восьмиста́м', ins: 'восьмьюста́ми', loc: 'восьмиста́х' },
  9: { nom: 'девятьсо́т', gen: 'девятисо́т', dat: 'девятиста́м', ins: 'девятьюста́ми', loc: 'девятиста́х' }
};

const RU_ORD_UNITS: Record<number, HardOrdForms> = {
  1: { stem: 'пе́рв' },
  2: { stem: 'втор', endStressed: true },
  // 3 handled by declineRuSoftThird
  4: { stem: 'четвёрт' },
  5: { stem: 'пя́т' },
  6: { stem: 'шест', endStressed: true },
  7: { stem: 'седьм', endStressed: true },
  8: { stem: 'восьм', endStressed: true },
  9: { stem: 'девя́т' }
};

const RU_ORD_TEENS: Record<number, HardOrdForms> = {
  10: { stem: 'деся́т' },
  11: { stem: 'оди́ннадцат' },
  12: { stem: 'двена́дцат' },
  13: { stem: 'трина́дцат' },
  14: { stem: 'четы́рнадцат' },
  15: { stem: 'пятна́дцат' },
  16: { stem: 'шестна́дцат' },
  17: { stem: 'семна́дцат' },
  18: { stem: 'восемна́дцат' },
  19: { stem: 'девятна́дцат' }
};

const RU_ORD_TENS: Record<number, HardOrdForms> = {
  2: { stem: 'двадца́т' },
  3: { stem: 'тридца́т' },
  4: { stem: 'сороков', endStressed: true },
  5: { stem: 'пятидеся́т' },
  6: { stem: 'шестидеся́т' },
  7: { stem: 'семидеся́т' },
  8: { stem: 'восьмидеся́т' },
  9: { stem: 'девяно́ст' }
};

const RU_ORD_HUNDREDS: Record<number, HardOrdForms> = {
  1: { stem: 'со́т' },
  2: { stem: 'двухсо́т' },
  3: { stem: 'трёхсо́т' },
  4: { stem: 'четырёхсо́т' },
  5: { stem: 'пятисо́т' },
  6: { stem: 'шестисо́т' },
  7: { stem: 'семисо́т' },
  8: { stem: 'восьмисо́т' },
  9: { stem: 'девятисо́т' }
};

const RU_SCALES: ScaleForms[] = [
  {
    gender: 'f',
    sg: { nom: 'ты́сяча', gen: 'ты́сячи', dat: 'ты́сяче', ins: 'ты́сячей', loc: 'ты́сяче' },
    paucalNom: 'ты́сячи',
    plNom: 'ты́сяч',
    plOblique: { gen: 'ты́сяч', dat: 'ты́сячам', ins: 'ты́сячами', loc: 'ты́сячах' },
    ordStem: 'ты́сячн'
  },
  {
    gender: 'm',
    sg: { nom: 'миллио́н', gen: 'миллио́на', dat: 'миллио́ну', ins: 'миллио́ном', loc: 'миллио́не' },
    paucalNom: 'миллио́на',
    plNom: 'миллио́нов',
    plOblique: { gen: 'миллио́нов', dat: 'миллио́нам', ins: 'миллио́нами', loc: 'миллио́нах' },
    ordStem: 'миллио́нн'
  },
  {
    gender: 'm',
    sg: { nom: 'миллиа́рд', gen: 'миллиа́рда', dat: 'миллиа́рду', ins: 'миллиа́рдом', loc: 'миллиа́рде' },
    paucalNom: 'миллиа́рда',
    plNom: 'миллиа́рдов',
    plOblique: { gen: 'миллиа́рдов', dat: 'миллиа́рдам', ins: 'миллиа́рдами', loc: 'миллиа́рдах' },
    ordStem: 'миллиа́рдн'
  },
  {
    gender: 'm',
    sg: { nom: 'триллио́н', gen: 'триллио́на', dat: 'триллио́ну', ins: 'триллио́ном', loc: 'триллио́не' },
    paucalNom: 'триллио́на',
    plNom: 'триллио́нов',
    plOblique: { gen: 'триллио́нов', dat: 'триллио́нам', ins: 'триллио́нами', loc: 'триллио́нах' },
    ordStem: 'триллио́нн'
  }
];

// =========================================================================
// ALL ACCENTED NUMERAL WORDS FOR STRESS DICTIONARIES
// =========================================================================

function collectAllOrdForms(lang: NumLang, spec: HardOrdForms): string[] {
  const fn = lang === 'uk' ? declineUkOrd : declineRuOrd;
  const out: string[] = [];
  const cases: NumCase[] = ['nom', 'gen', 'dat', 'ins', 'loc'];
  const genders: NumGender[] = ['m', 'f', 'n', 'pl'];
  for (const g of genders) {
    for (const c of cases) out.push(fn(spec, c, g, false));
    if (g === 'f') out.push(fn(spec, 'nom', 'f', true));
  }
  return out;
}

export function getUkNumeralWordsForStress(): string[] {
  const words: string[] = [
    ...Object.values(UK_ZERO),
    ...Object.values(UK_ONE.m), ...Object.values(UK_ONE.f), ...Object.values(UK_ONE.n),
    ...Object.values(UK_TWO.m), ...Object.values(UK_TWO.f),
    ...Object.values(UK_UNITS).flatMap(c => Object.values(c)),
    ...Object.values(UK_TEENS).flatMap(c => Object.values(c)),
    ...Object.values(UK_TENS).flatMap(c => Object.values(c)),
    ...Object.values(UK_HUNDREDS).flatMap(c => Object.values(c)),
    ...UK_SCALES.flatMap(sc => [
      ...Object.values(sc.sg), sc.paucalNom, sc.plNom, ...Object.values(sc.plOblique),
      ...collectAllOrdForms('uk', { stem: sc.ordStem }),
      ...collectAllOrdForms('uk', { stem: 'двох' + sc.ordStem }),
      ...collectAllOrdForms('uk', { stem: 'трьох' + sc.ordStem }),
      ...collectAllOrdForms('uk', { stem: 'чотирьох' + sc.ordStem })
    ]),
    ...collectAllOrdForms('uk', { stem: 'нульов', endStressed: true }),
    ...Object.values(UK_ORD_UNITS).flatMap(s => collectAllOrdForms('uk', s)),
    ...Object.values(UK_ORD_TEENS).flatMap(s => collectAllOrdForms('uk', s)),
    ...Object.values(UK_ORD_TENS).flatMap(s => collectAllOrdForms('uk', s)),
    ...Object.values(UK_ORD_HUNDREDS).flatMap(s => collectAllOrdForms('uk', s)),
    'тре́тій', 'тре́тя', 'тре́тє', 'тре́ті', 'тре́тього', 'тре́тьому', 'тре́тім', 'тре́тьої', 'тре́тьою', 'тре́тю', 'тре́тіх', 'тре́тіми',
    'ці́лих', 'ці́ла', 'ці́лої', 'деся́тих', 'деся́та', 'деся́тої', 'со́тих', 'со́та', 'со́тої', 'ти́сячних', 'ти́сячна', 'ти́сячної',
    'бі́льше', 'ме́нше', 'по́над', 'бли́зько', 'пі́сля', 'мі́ж', 'ро́ці', 'ро́ку', 'рокі́в'
  ];
  return words;
}

export function getRuNumeralWordsForStress(): string[] {
  const words: string[] = [
    ...Object.values(RU_ZERO),
    ...Object.values(RU_ONE.m), ...Object.values(RU_ONE.f), ...Object.values(RU_ONE.n),
    ...Object.values(RU_TWO.m), ...Object.values(RU_TWO.f),
    ...Object.values(RU_UNITS).flatMap(c => Object.values(c)),
    ...Object.values(RU_TEENS).flatMap(c => Object.values(c)),
    ...Object.values(RU_TENS).flatMap(c => Object.values(c)),
    ...Object.values(RU_HUNDREDS).flatMap(c => Object.values(c)),
    ...RU_SCALES.flatMap(sc => [
      ...Object.values(sc.sg), sc.paucalNom, sc.plNom, ...Object.values(sc.plOblique),
      ...collectAllOrdForms('ru', { stem: sc.ordStem }),
      ...collectAllOrdForms('ru', { stem: 'двух' + sc.ordStem }),
      ...collectAllOrdForms('ru', { stem: 'трёх' + sc.ordStem }),
      ...collectAllOrdForms('ru', { stem: 'четырёх' + sc.ordStem })
    ]),
    ...collectAllOrdForms('ru', { stem: 'нулев', endStressed: true }),
    ...Object.values(RU_ORD_UNITS).flatMap(s => collectAllOrdForms('ru', s)),
    ...Object.values(RU_ORD_TEENS).flatMap(s => collectAllOrdForms('ru', s)),
    ...Object.values(RU_ORD_TENS).flatMap(s => collectAllOrdForms('ru', s)),
    ...Object.values(RU_ORD_HUNDREDS).flatMap(s => collectAllOrdForms('ru', s)),
    'тре́тий', 'тре́тья', 'тре́тье', 'тре́тьи', 'тре́тьего', 'тре́тьему', 'тре́тьим', 'тре́тьем', 'тре́тьей', 'тре́тью', 'тре́тьих', 'тре́тьими',
    // Also spelling variants with е instead of ё when typed manually
    'четырех', 'четырехсот', 'четвертый', 'четвертая', 'четвертое', 'четвертые', 'четвертого', 'четвертому', 'четвертым', 'четвертом', 'четвертой', 'четвертую', 'четвертых', 'четвертыми',
    'трех', 'трехсот', 'трем', 'тремя', 'нулем',
    'це́лых', 'це́лая', 'це́лой', 'деся́тых', 'деся́тая', 'деся́той', 'со́тых', 'со́тая', 'со́той', 'ты́сячных', 'ты́сячная', 'ты́сячной',
    'бо́льше', 'ме́ньше', 'свы́ше', 'о́коло', 'по́сле', 'ме́жду', 'году́', 'го́да', 'миллио́на', 'миллио́нов'
  ];
  return words;
}

// =========================================================================
// CORE CARDINAL & ORDINAL GENERATION
// =========================================================================

function triadToCardinalWords(
  n: number,
  lang: NumLang,
  ncase: NumCase,
  gender: 'm' | 'f' | 'n'
): string[] {
  const out: string[] = [];
  const h = Math.floor(n / 100);
  const rem = n % 100;
  const H = lang === 'uk' ? UK_HUNDREDS : RU_HUNDREDS;
  const T = lang === 'uk' ? UK_TENS : RU_TENS;
  const TE = lang === 'uk' ? UK_TEENS : RU_TEENS;
  const U = lang === 'uk' ? UK_UNITS : RU_UNITS;
  const ONE = lang === 'uk' ? UK_ONE : RU_ONE;
  const TWO = lang === 'uk' ? UK_TWO : RU_TWO;

  if (h > 0) out.push(H[h][ncase]);
  if (rem >= 10 && rem <= 19) {
    out.push(TE[rem][ncase]);
  } else {
    const t = Math.floor(rem / 10);
    const u = rem % 10;
    if (t >= 2) out.push(T[t][ncase]);
    if (u === 1) out.push(ONE[gender][ncase]);
    else if (u === 2) out.push(TWO[gender][ncase]);
    else if (u >= 3) out.push(U[u][ncase]);
  }
  return out;
}

function scaleNounForm(triadVal: number, scale: ScaleForms, ncase: NumCase): string {
  const mod100 = triadVal % 100;
  const mod10 = triadVal % 10;
  if (ncase === 'nom') {
    if (mod10 === 1 && mod100 !== 11) return scale.sg.nom;
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return scale.paucalNom;
    return scale.plNom;
  }
  if (mod10 === 1 && mod100 !== 11) return scale.sg[ncase];
  return scale.plOblique[ncase];
}

export function integerToCardinalWords(
  numStr: string,
  lang: NumLang,
  ncase: NumCase = 'nom',
  gender: 'm' | 'f' | 'n' = 'm'
): string[] {
  const digits = lang === 'uk'
    ? ['нуль', 'оди́н', 'два', 'три', 'чоти́ри', "п'ять", 'шість', 'сім', 'ві́сім', "де́в'ять"]
    : ['ноль', 'оди́н', 'два', 'три', 'четы́ре', 'пять', 'шесть', 'семь', 'во́семь', 'де́вять'];

  // Preserve digit-by-digit reading for leading zeros like "007", "05"
  if (numStr.length > 1 && numStr.startsWith('0')) {
    return Array.from(numStr, d => digits[Number(d)] ?? digits[0]);
  }
  if (numStr.length > 15) {
    return Array.from(numStr, d => digits[Number(d)] ?? digits[0]);
  }
  const n = Number(numStr);
  if (!Number.isFinite(n) || n < 0) {
    return Array.from(numStr, d => digits[Number(d)] ?? digits[0]);
  }
  if (n === 0) {
    return [(lang === 'uk' ? UK_ZERO : RU_ZERO)[ncase]];
  }

  const scales = lang === 'uk' ? UK_SCALES : RU_SCALES;
  const triads: number[] = [];
  let tmp = n;
  while (tmp > 0) {
    triads.push(tmp % 1000);
    tmp = Math.floor(tmp / 1000);
  }

  const out: string[] = [];
  for (let idx = triads.length - 1; idx >= 0; idx--) {
    const tVal = triads[idx];
    if (tVal === 0) continue;
    if (idx === 0) {
      out.push(...triadToCardinalWords(tVal, lang, ncase, gender));
    } else {
      const scale = scales[idx - 1];
      if (!scale) continue;
      // Omit "одна/один" only when this is the leading triad and equals 1 (e.g. 1234 -> "тисяча двісті тридцять чотири")
      const isLeadingUnit = idx === triads.length - 1 && tVal === 1;
      if (!isLeadingUnit) {
        out.push(...triadToCardinalWords(tVal, lang, ncase, scale.gender));
      }
      out.push(scaleNounForm(tVal, scale, ncase));
    }
  }
  return out;
}

function triadToOrdinalLastWord(n: number, lang: NumLang, spec: OrdinalSpec): string {
  const { ncase, gender, accFem } = spec;
  const rem = n % 100;
  const h = Math.floor(n / 100);
  const declineHard = lang === 'uk' ? declineUkOrd : declineRuOrd;
  const declineThird = lang === 'uk' ? declineUkSoftThird : declineRuSoftThird;
  const ORD_U = lang === 'uk' ? UK_ORD_UNITS : RU_ORD_UNITS;
  const ORD_TE = lang === 'uk' ? UK_ORD_TEENS : RU_ORD_TEENS;
  const ORD_T = lang === 'uk' ? UK_ORD_TENS : RU_ORD_TENS;
  const ORD_H = lang === 'uk' ? UK_ORD_HUNDREDS : RU_ORD_HUNDREDS;

  if (rem === 0 && h > 0) {
    return declineHard(ORD_H[h], ncase, gender, accFem);
  }
  if (rem >= 10 && rem <= 19) {
    return declineHard(ORD_TE[rem], ncase, gender, accFem);
  }
  const u = rem % 10;
  const t = Math.floor(rem / 10);
  if (u === 0 && t >= 2) {
    return declineHard(ORD_T[t], ncase, gender, accFem);
  }
  if (u === 3) {
    return declineThird(ncase, gender, accFem);
  }
  return declineHard(ORD_U[u], ncase, gender, accFem);
}

export function integerToOrdinalWords(
  numStr: string,
  lang: NumLang,
  spec: OrdinalSpec
): string[] {
  if ((numStr.length > 1 && numStr.startsWith('0')) || numStr.length > 15) {
    return integerToCardinalWords(numStr, lang, spec.ncase === 'nom' ? 'nom' : 'gen');
  }
  const n = Number(numStr);
  if (!Number.isFinite(n) || n < 0) return integerToCardinalWords(numStr, lang);
  const declineHard = lang === 'uk' ? declineUkOrd : declineRuOrd;

  if (n === 0) {
    return [declineHard({ stem: lang === 'uk' ? 'нульов' : 'нулев', endStressed: true }, spec.ncase, spec.gender, spec.accFem)];
  }

  const scales = lang === 'uk' ? UK_SCALES : RU_SCALES;
  const triads: number[] = [];
  let tmp = n;
  while (tmp > 0) {
    triads.push(tmp % 1000);
    tmp = Math.floor(tmp / 1000);
  }

  // Find lowest non-zero triad index; ONLY that triad takes the ordinal form!
  const lowestIdx = triads.findIndex(v => v > 0);
  const out: string[] = [];

  for (let idx = triads.length - 1; idx >= 0; idx--) {
    const tVal = triads[idx];
    if (tVal === 0) continue;

    if (idx > lowestIdx) {
      // Preceding components stay nominative cardinal!
      if (idx === 0) {
        out.push(...triadToCardinalWords(tVal, lang, 'nom', 'm'));
      } else {
        const scale = scales[idx - 1];
        const isLeadingUnit = idx === triads.length - 1 && tVal === 1;
        if (!isLeadingUnit) {
          out.push(...triadToCardinalWords(tVal, lang, 'nom', scale.gender));
        }
        out.push(scaleNounForm(tVal, scale, 'nom'));
      }
      continue;
    }

    // Lowest non-zero triad -> becomes ordinal!
    if (idx === 0) {
      const h = Math.floor(tVal / 100);
      const rem = tVal % 100;
      const H = lang === 'uk' ? UK_HUNDREDS : RU_HUNDREDS;
      const T = lang === 'uk' ? UK_TENS : RU_TENS;

      if (h > 0 && rem > 0) out.push(H[h].nom);
      if (rem >= 20) {
        const t = Math.floor(rem / 10);
        const u = rem % 10;
        if (u > 0) out.push(T[t].nom);
      }
      out.push(triadToOrdinalLastWord(tVal, lang, spec));
    } else {
      // Pure scale ordinal: e.g. 1000-й -> ти́сячний, 2000-й -> двох ти́сячний, 25000-й -> два́дцять п'яти́ ти́сячний
      const scale = scales[idx - 1];
      if (tVal !== 1) {
        out.push(...triadToCardinalWords(tVal, lang, 'gen', scale.gender));
      }
      out.push(declineHard({ stem: scale.ordStem }, spec.ncase, spec.gender, spec.accFem));
    }
  }
  return out;
}

// =========================================================================
// DECIMALS
// =========================================================================

export function decimalToWords(
  intStr: string,
  decStr: string,
  lang: NumLang,
  ncase: NumCase = 'nom'
): string[] {
  const intVal = Number(intStr);
  const decLen = decStr.length;
  const trimmedDec = decStr.replace(/^0+/, '') || '0';
  const decVal = Number(trimmedDec);

  if (decLen > 6 || !Number.isFinite(intVal) || !Number.isFinite(decVal)) {
    return [
      ...integerToCardinalWords(intStr, lang, ncase),
      lang === 'uk' ? 'ко́ма' : 'запята́я',
      ...integerToCardinalWords(decStr, lang, 'nom')
    ];
  }

  const intIsSg1 = intVal % 10 === 1 && intVal % 100 !== 11;
  const decIsSg1 = decVal % 10 === 1 && decVal % 100 !== 11;

  const wholeWord = lang === 'uk'
    ? (ncase === 'nom' ? (intIsSg1 ? 'ці́ла' : 'ці́лих') : ncase === 'gen' ? (intIsSg1 ? 'ці́лої' : 'ці́лих') : ncase === 'dat' ? (intIsSg1 ? 'ці́лій' : 'ці́лим') : ncase === 'ins' ? (intIsSg1 ? 'ці́лою' : 'ці́лими') : (intIsSg1 ? 'ці́лій' : 'ці́лих'))
    : (ncase === 'nom' ? (intIsSg1 ? 'це́лая' : 'це́лых') : (intIsSg1 ? 'це́лой' : 'це́лых'));

  const denomStemsUk = ['деся́т', 'со́т', 'ти́сячн', 'десятити́сячн', 'стоти́сячн', 'мільйо́нн'];
  const denomStemsRu = ['деся́т', 'со́т', 'ты́сячн', 'десятиты́сячн', 'стоты́сячн', 'миллио́нн'];
  const stem = (lang === 'uk' ? denomStemsUk : denomStemsRu)[decLen - 1];

  const denomGender: NumGender = decIsSg1 ? 'f' : 'pl';
  const denomCase: NumCase = ncase === 'nom' ? (decIsSg1 ? 'nom' : 'gen') : ncase;
  const denomWord = lang === 'uk'
    ? declineUkOrd({ stem }, denomCase, denomGender, false)
    : declineRuOrd({ stem }, denomCase, denomGender, false);

  return [
    ...integerToCardinalWords(intStr, lang, ncase, 'f'),
    wholeWord,
    ...integerToCardinalWords(trimmedDec, lang, ncase, 'f'),
    denomWord
  ];
}

// =========================================================================
// CONTEXTUAL GRAMMAR & SUFFIX RESOLUTION
// =========================================================================

const UK_GEN_TRIGGERS = new Set([
  'більше', 'менше', 'понад', 'близько', 'майже', 'біля', 'до', 'від', 'од',
  'після', 'крім', 'окрім', 'без', 'замість', 'для', 'проти', 'серед', 'посеред',
  'навколо', 'довкола', 'поряд', 'поруч', 'неподалік', 'вище', 'нижче',
  'раніше', 'пізніше', 'старше', 'молодше', 'дорожче', 'дешевше', 'довше', 'коротше',
  'краще', 'гірше', 'скоріше', 'швидше', 'частіше', 'рідше'
]);

const RU_GEN_TRIGGERS = new Set([
  'больше', 'меньше', 'более', 'менее', 'свыше', 'около', 'порядка', 'до', 'от',
  'из', 'изо', 'без', 'после', 'кроме', 'помимо', 'вместо', 'для', 'против',
  'среди', 'вокруг', 'возле', 'у', 'выше', 'ниже', 'раньше', 'позже', 'старше',
  'моложе', 'дороже', 'дешевле', 'дольше', 'короче', 'лучше', 'хуже', 'скорее',
  'быстрее', 'чаще', 'реже'
]);

const UK_INS_TRIGGERS = new Set(['між', 'поміж', 'над', 'під', 'перед']);
const RU_INS_TRIGGERS = new Set(['между', 'меж', 'над', 'под', 'перед']);

const UK_DAT_TRIGGERS = new Set(['завдяки', 'всупереч', 'супроти', 'наперекір', 'дорівнює']);
const RU_DAT_TRIGGERS = new Set(['к', 'ко', 'благодаря', 'вопреки', 'согласно', 'подобно', 'равно']);

const UK_MONTHS_GEN = new Set([
  'січня', 'лютого', 'березня', 'квітня', 'травня', 'червня',
  'липня', 'серпня', 'вересня', 'жовтня', 'листопада', 'грудня'
]);

const RU_MONTHS_GEN = new Set([
  'января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
  'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'
]);

const UK_YEAR_NOM = new Set(['рік']);
const UK_YEAR_GEN = new Set(['року', 'р']);
const UK_YEAR_LOC = new Set(['році', 'роках']);

const RU_YEAR_NOM = new Set(['год']);
const RU_YEAR_GEN = new Set(['года', 'г']);
const RU_YEAR_LOC = new Set(['году', 'годах']);

const UK_FEM_TWO_PREFIXES = [
  'хвилин', 'годин', 'секунд', 'добу', 'доби', 'діб', 'неділ', 'книг', 'книж', 'штук', 'грив', 'копій',
  'тисяч', 'машин', 'руки', 'ноги', 'вулиц', 'задач', 'версі', 'помил', 'букв', 'літер',
  'цифр', 'спроб', 'іде', 'ночі', 'речі', 'частин', 'фраз', 'пісн', 'пісен', 'точк', 'точок',
  'ложк', 'ложок', 'чашк', 'чашок', 'пляшк', 'пляшок', 'таріл', 'кімнат', 'кварт', 'школ', 'країн', 'мови',
  'людин', 'жін', 'дівч', 'кішк', 'кішок', 'собак', 'голів', 'голов', 'сторон', 'сторін', 'справ',
  'карт', 'ліні', 'порці', 'сторінк', 'сторінок', 'мил', 'тонн', 'пари', 'сері', 'крапл', 'зірк', 'зірок', 'риб', 'пташ'
];

const RU_FEM_TWO_PREFIXES = [
  'минут', 'секунд', 'недел', 'книг', 'штук', 'копе', 'тысяч', 'машин', 'руки', 'ноги',
  'улиц', 'задач', 'верси', 'ошиб', 'букв', 'цифр', 'попыт', 'иде', 'ночи', 'вещи',
  'част', 'волн', 'фраз', 'песн', 'песен', 'точ', 'ложк', 'ложек', 'чашк', 'чашек', 'бутыл', 'тарел',
  'комнат', 'квартир', 'школ', 'стран', 'женщ', 'девуш', 'девоч', 'кошк', 'кошек', 'собак',
  'голов', 'сторон', 'карт', 'лини', 'порци', 'страниц', 'строк', 'строч', 'сери',
  'цел', 'модел', 'рол', 'мысл', 'тонн', 'пары', 'капл', 'рыб', 'птиц', 'звезд', 'звёзд'
];

const FEM_ONE_EXCEPTIONS = new Set([
  'ніч', 'ночь', 'річ', 'вещь', 'мить', 'сіль', 'соль', 'тінь', 'тень',
  'жизнь', 'дверь', 'тетрадь', 'кровать', 'новость', 'скорость', 'площадь',
  'мысль', 'роль', 'модель', 'цель', 'часть', 'очередь', 'тень', 'версия',
  'помилка', 'ошибка', 'хвилина', 'минута', 'година', 'секунда', 'книга', 'книжка'
]);

export function inferFollowingGender(nextWord: string | undefined, numLastDigit: number, lang: NumLang): 'm' | 'f' | 'n' {
  if (!nextWord) return 'm';
  const w = nextWord.toLowerCase().replace(/[\u0301´]/g, '');
  if (!w) return 'm';
  const femList = lang === 'uk' ? UK_FEM_TWO_PREFIXES : RU_FEM_TWO_PREFIXES;
  if (femList.some(p => w.startsWith(p))) return 'f';
  if (numLastDigit === 1) {
    if (FEM_ONE_EXCEPTIONS.has(w)) return 'f';
    if (/(?:а|я)$/u.test(w) && !/(?:мя|ча|ща|дядя|дедушка|мужчина|папа|юноша)$/u.test(w)) {
      if (/^(?:имя|время|племя|знамя|пламя|ім'я|імя|плем'я)$/u.test(w)) return 'n';
      return 'f';
    }
    if (/(?:о|е|є)$/u.test(w)) return 'n';
  }
  return 'm';
}

export function resolveOrdinalSuffix(
  suffix: string,
  prevWord: string | undefined,
  nextWord: string | undefined,
  lang: NumLang
): OrdinalSpec | 'cardinal_gen' | 'cardinal_ins' | null {
  const s = suffix.toLowerCase();
  const pw = prevWord?.toLowerCase().replace(/[\u0301´]/g, '');
  const nw = nextWord?.toLowerCase().replace(/[\u0301´]/g, '');

  // Cardinal oblique shortcuts attached with hyphen: 6-ти, 5-ти, 7-ми, 8-ми, 5-тьма, 2-ма, 3-ма
  if (/^(?:ти|ми|ти́|ми́)$/u.test(s)) return 'cardinal_gen';
  if (/^(?:ма|тьма|ома|тью)$/u.test(s)) return 'cardinal_ins';

  // Masculine Nominative
  if (s === 'й' || s === 'ий' || s === 'ый') return { ncase: 'nom', gender: 'm' };

  if (lang === 'uk') {
    if (s === 'ій') {
      if (pw && ['на', 'у', 'в', 'при', 'по', 'о', 'об'].includes(pw)) return { ncase: 'loc', gender: 'f' };
      return { ncase: 'nom', gender: 'm' };
    }
    if (s === 'го' || s === 'ого' || s === 'ього') return { ncase: 'gen', gender: 'm' };
    if (s === 'му' || s === 'ому' || s === 'ьому') {
      const isLoc = pw ? ['у', 'в', 'на', 'при', 'по', 'о', 'об'].includes(pw) : false;
      return { ncase: isLoc ? 'loc' : 'dat', gender: 'm' };
    }
    if (s === 'м' || s === 'им' || s === 'ім') return { ncase: 'ins', gender: 'm' };
    if (s === 'а' || s === 'я') return { ncase: 'nom', gender: 'f' };
    if (s === 'ї' || s === 'ої' || s === 'ьої') return { ncase: 'gen', gender: 'f' };
    if (s === 'у' || s === 'ю') return { ncase: 'nom', gender: 'f', accFem: true };
    if (s === 'ою' || s === 'ьою') return { ncase: 'ins', gender: 'f' };
    if (s === 'е' || s === 'є') return { ncase: 'nom', gender: 'n' };
    if (s === 'і') return { ncase: 'nom', gender: 'pl' };
    if (s === 'х' || s === 'их' || s === 'іх') {
      const isLoc = pw ? ['у', 'в', 'на', 'при', 'по', 'о', 'об'].includes(pw) : false;
      return { ncase: isLoc ? 'loc' : 'gen', gender: 'pl' };
    }
    if (s === 'ми' || s === 'ими' || s === 'іми') return { ncase: 'ins', gender: 'pl' };
  } else {
    // Russian
    if (s === 'ой') {
      const femOblPrep = pw && ['в', 'во', 'на', 'у', 'от', 'до', 'из', 'с', 'со', 'к', 'по', 'о', 'об', 'при', 'для', 'без', 'после', 'около'].includes(pw);
      const femNext = nw && inferFollowingGender(nw, 1, 'ru') === 'f';
      if (femOblPrep || femNext) return { ncase: 'gen', gender: 'f' };
      return { ncase: 'nom', gender: 'm' };
    }
    if (s === 'ий') return { ncase: 'nom', gender: 'm' };
    if (s === 'го' || s === 'ого' || s === 'его') return { ncase: 'gen', gender: 'm' };
    if (s === 'му' || s === 'ому' || s === 'ему') return { ncase: 'dat', gender: 'm' };
    if (s === 'м' || s === 'ым' || s === 'им') {
      const isLoc = pw ? ['в', 'во', 'на', 'при', 'о', 'об', 'обо'].includes(pw) : false;
      return { ncase: isLoc ? 'loc' : 'ins', gender: 'm' };
    }
    if (s === 'ом' || s === 'ем') return { ncase: 'loc', gender: 'm' };
    if (s === 'а' || s === 'я' || s === 'ая' || s === 'яя') return { ncase: 'nom', gender: 'f' };
    if (s === 'ю' || s === 'ую' || s === 'юю') return { ncase: 'nom', gender: 'f', accFem: true };
    if (s === 'ей') return { ncase: 'gen', gender: 'f' };
    if (s === 'е' || s === 'ое' || s === 'ее') return { ncase: 'nom', gender: 'n' };
    if (s === 'и' || s === 'ые' || s === 'ие') return { ncase: 'nom', gender: 'pl' };
    if (s === 'х' || s === 'ых' || s === 'их') return { ncase: 'gen', gender: 'pl' };
    if (s === 'ми' || s === 'ыми' || s === 'ими') return { ncase: 'ins', gender: 'pl' };
  }
  return null;
}

export interface NumResolveInput {
  intPart: string;
  decPart?: string;
  suffix?: string;
  prevWord?: string;
  prevWord2?: string;
  prevIsConjunction?: boolean;
  prevNumCase?: NumCase;
  nextWord?: string;
  lang: NumLang;
}

export interface NumResolveResult {
  words: string[];
  resolvedCase: NumCase;
}

export function resolveNumberToken(input: NumResolveInput): NumResolveResult {
  const { intPart, decPart, suffix, prevWord, prevIsConjunction, prevNumCase, nextWord, lang } = input;
  const pw = prevWord?.toLowerCase().replace(/[\u0301´]/g, '');
  const nw = nextWord?.toLowerCase().replace(/[\u0301´]/g, '');

  // Determine contextual case from preceding preposition / comparative (or inherited across "і"/"или")
  let ctxCase: NumCase = 'nom';
  if (pw) {
    if (lang === 'uk') {
      if (UK_GEN_TRIGGERS.has(pw) || pw === 'з' || pw === 'із' || pw === 'зі') ctxCase = 'gen';
      else if (UK_INS_TRIGGERS.has(pw)) ctxCase = 'ins';
      else if (UK_DAT_TRIGGERS.has(pw)) ctxCase = 'dat';
    } else {
      if (RU_GEN_TRIGGERS.has(pw) || pw === 'с' || pw === 'со') ctxCase = 'gen';
      else if (RU_INS_TRIGGERS.has(pw)) ctxCase = 'ins';
      else if (RU_DAT_TRIGGERS.has(pw)) ctxCase = 'dat';
    }
  }
  if (ctxCase === 'nom' && prevIsConjunction && prevNumCase && prevNumCase !== 'nom') {
    ctxCase = prevNumCase;
  }

  // 1. Explicit decimal (e.g. 3.5, 3,14)
  if (decPart !== undefined) {
    return {
      words: decimalToWords(intPart, decPart, lang, ctxCase),
      resolvedCase: ctxCase
    };
  }

  // 2. Explicit ordinal / case suffix (e.g. 6-й, 6-го, 2024-му, 6-ти)
  if (suffix) {
    const ordSpec = resolveOrdinalSuffix(suffix, pw, nw, lang);
    if (ordSpec === 'cardinal_gen') {
      return {
        words: integerToCardinalWords(intPart, lang, 'gen', inferFollowingGender(nw, 1, lang)),
        resolvedCase: 'gen'
      };
    }
    if (ordSpec === 'cardinal_ins') {
      return {
        words: integerToCardinalWords(intPart, lang, 'ins', inferFollowingGender(nw, 2, lang)),
        resolvedCase: 'ins'
      };
    }
    if (ordSpec) {
      return {
        words: integerToOrdinalWords(intPart, lang, ordSpec),
        resolvedCase: ordSpec.ncase
      };
    }
  }

  const nVal = Number(intPart);
  const notLeadingZero = !(intPart.length > 1 && intPart.startsWith('0'));

  // 3. Calendar date: e.g. "6 травня", "до 6 травня", "24 августа" -> neuter genitive ordinal
  if (notLeadingZero && nVal >= 1 && nVal <= 31 && nw) {
    const isMonth = lang === 'uk' ? UK_MONTHS_GEN.has(nw) : RU_MONTHS_GEN.has(nw);
    if (isMonth) {
      return {
        words: integerToOrdinalWords(intPart, lang, { ncase: 'gen', gender: 'n' }),
        resolvedCase: 'gen'
      };
    }
  }

  // 4. Year expressions: "2024 рік", "2024 року", "у 2024 році" / "в 2024 году"
  if (notLeadingZero && nVal >= 1000 && nVal <= 2999) {
    if (lang === 'uk') {
      if (nw && UK_YEAR_LOC.has(nw)) {
        return { words: integerToOrdinalWords(intPart, 'uk', { ncase: 'loc', gender: 'm' }), resolvedCase: 'loc' };
      }
      if (nw && UK_YEAR_GEN.has(nw)) {
        return { words: integerToOrdinalWords(intPart, 'uk', { ncase: 'gen', gender: 'm' }), resolvedCase: 'gen' };
      }
      if (nw && UK_YEAR_NOM.has(nw)) {
        return { words: integerToOrdinalWords(intPart, 'uk', { ncase: 'nom', gender: 'm' }), resolvedCase: 'nom' };
      }
    } else {
      if (nw && RU_YEAR_LOC.has(nw)) {
        return { words: integerToOrdinalWords(intPart, 'ru', { ncase: 'loc', gender: 'm' }), resolvedCase: 'loc' };
      }
      if (nw && RU_YEAR_GEN.has(nw)) {
        return { words: integerToOrdinalWords(intPart, 'ru', { ncase: 'gen', gender: 'm' }), resolvedCase: 'gen' };
      }
      if (nw && RU_YEAR_NOM.has(nw)) {
        return { words: integerToOrdinalWords(intPart, 'ru', { ncase: 'nom', gender: 'm' }), resolvedCase: 'nom' };
      }
    }
    // Heuristic: "у 1998" / "в 2024" (end of clause, no noun after) -> locative ordinal year
    if (!nw && nVal >= 1800 && nVal <= 2099 && pw && (pw === 'у' || pw === 'в' || pw === 'во')) {
      return { words: integerToOrdinalWords(intPart, lang, { ncase: 'loc', gender: 'm' }), resolvedCase: 'loc' };
    }
  }

  // 5. Standard cardinal with contextual case & gender agreement
  const lastTwo = nVal % 100;
  const lastOne = (lastTwo >= 11 && lastTwo <= 19) ? 0 : nVal % 10;
  const gender = inferFollowingGender(nw, lastOne, lang);
  return {
    words: integerToCardinalWords(intPart, lang, ctxCase, gender),
    resolvedCase: ctxCase
  };
}
