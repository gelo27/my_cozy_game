import {
  NumCase,
  getRuNumeralWordsForStress,
  registerAccentedWords,
  resolveNumberToken,
  splitAccentedWord
} from './numbers';
import {
  APOSTROPHES,
  EN_RULES,
  EN_WORDS,
  INTERJECTIONS,
  drawnFactor,
  drawnLength,
  IOT_GLIDE_MIN,
  InterjectionProfile,
  LaughKind,
  PHONEMES,
  PhonemeSpec,
  PhraseMeta,
  REACTION_JOINER_SRC,
  Segment,
  WordMeta,
  focusStarts,
  isStressMark
} from './ukrainian';
import { russianStress } from './RussianStress';

export const RU_VOWELS = 'аоуэыияюеё';
export const RU_DIGIT_WORDS = ['ноль', 'один', 'два', 'три', 'четыре', 'пять', 'шесть', 'семь', 'восемь', 'девять'];

export const RU_FUNC_WORDS = new Set([
  'и', 'й', 'в', 'во', 'на', 'с', 'со', 'к', 'ко', 'о', 'об', 'обо', 'от', 'до', 'по', 'за',
  'из', 'изо', 'у', 'не', 'ни', 'но', 'а', 'да', 'ли', 'бы', 'б', 'же', 'ж', 'то',
  'я', 'ты', 'он', 'мы', 'вы', 'она', 'оно', 'они', 'как', 'при', 'про', 'для',
  'без', 'над', 'под', 'меж', 'чем', 'или', 'уж', 'вот', 'тут', 'там', 'ведь', 'все'
]);

export const RU_WH_WORDS = new Set([
  'где', 'куда', 'откуда', 'когда', 'почему', 'зачем', 'кто', 'что', 'какой', 'какая',
  'какое', 'какие', 'чей', 'чья', 'чьё', 'чьи', 'сколько', 'как',
  'кого', 'кому', 'кем', 'ком', 'чего', 'чему', 'чем', 'чём', 'какого', 'какому', 'каким', 'каком', 'какую', 'каких', 'какими',
  'чьего', 'чьему', 'чьим', 'чьём', 'чьей', 'чью', 'чьих', 'отчего', 'насколько', 'который', 'которая', 'которое', 'которые', 'которую'
]);

export const RU_FULL_SOFT = new Set(['т', 'д', 'н', 'с', 'з', 'л', 'р', 'ч', 'щ']);
export const RU_ALWAYS_HARD = new Set(['ж', 'ш', 'ц']);
export const RU_ALWAYS_SOFT = new Set(['ч', 'щ', 'й']);

export const RU_DEVOICE: Record<string, string> = {
  'б': 'п', 'в': 'ф', 'г': 'к', 'д': 'т', 'ж': 'ш', 'з': 'с'
};
export const RU_VOICE: Record<string, string> = {
  'п': 'б', 'ф': 'в', 'к': 'г', 'т': 'д', 'ш': 'ж', 'с': 'з', 'х': 'г', 'ч': 'дж', 'ц': 'дз'
};
export const RU_VOICELESS_OBS = new Set(['п', 'ф', 'к', 'т', 'ш', 'с', 'х', 'ц', 'ч', 'щ']);
// Note: 'в' in Russian devoices before voiceless, but does NOT voice preceding voiceless!
export const RU_VOICING_TRIGGER = new Set(['б', 'г', 'д', 'ж', 'з']);
export const RU_DEVOICING_TARGET = new Set(['б', 'в', 'г', 'д', 'ж', 'з']);

export const RU_MIN_DURATION: Record<string, number> = {
  'а': 0.054, 'ɐ': 0.044, 'ə': 0.036, 'о': 0.052, 'у': 0.047, 'э': 0.050, 'е': 0.050, 'ɛ': 0.044,
  'ы': 0.050, 'и': 0.046, 'ɪ': 0.038,
  'м': 0.042, 'н': 0.040, 'л': 0.042, 'р': 0.034, 'й': 0.026, 'в': 0.038,
  'з': 0.047, 'ж': 0.068, 'г': 0.044, 'с': 0.054, 'ш': 0.060, 'щ': 0.088, 'ф': 0.050, 'х': 0.046,
  'б': 0.038, 'д': 0.039, 'п': 0.042, 'т': 0.044, 'к': 0.049,
  'ц': 0.064, 'ч': 0.066, 'дж': 0.066, 'дз': 0.064
};

// Russian acoustic targets & tract geometry
export const RU_PHONEMES: Record<string, PhonemeSpec> = {
  // Гласные (ударные и редуцированные)
  'а': PHONEMES['а'],
  // A live Moscow-norm speaker (Lingua Libre) opens the first pretonic [ɐ] as wide as a stressed а, a little further forward.
  'ɐ': { ...PHONEMES['а'], f1: 740, f2: 1400, f3: 2520, f4: 3480, dur: 0.096, jaw: 0.68, tongueX: 0.42, tongueY: 0.25 },
  'ə': { ...PHONEMES['а'], f1: 490, f2: 1380, f3: 2500, f4: 3450, dur: 0.064, jaw: 0.46, tongueX: 0.50, tongueY: 0.46 },
  'о': { ...PHONEMES['о'], f1: 485, f2: 860, f3: 2440, f4: 3400, dur: 0.115 },
  'у': { ...PHONEMES['у'], f1: 315, f2: 690, f3: 2300, f4: 3300, dur: 0.112 },
  'э': { ...PHONEMES['е'], f1: 575, f2: 1760, f3: 2560, f4: 3520, dur: 0.110 },
  'е': { ...PHONEMES['е'], f1: 455, f2: 2040, f3: 2670, f4: 3580, dur: 0.110 },
  // Безударное финальное -е после мягких согласных (на по́лке, в ко́мнате, мо́ре): передний [e̽]
  'ɛ': { ...PHONEMES['е'], f1: 435, f2: 1910, f3: 2630, f4: 3540, dur: 0.082, jaw: 0.44, tongueX: 0.78, tongueY: 0.68 },
  'и': { ...PHONEMES['і'], dur: 0.110 },
  // Иканье lands almost on [i] (лиса, пятно), not on the Ukrainian и.
  'ɪ': { ...PHONEMES['і'], f1: 300, f2: 2200, f3: 2850, f4: 3650, dur: 0.074, jaw: 0.26, tongueX: 0.88, tongueY: 0.86 },
  'ы': {
    ...PHONEMES['и'],
    f1: 355, f2: 1460, f3: 2320, f4: 3380, dur: 0.105, cIdx: 13,
    areas: [1.35, 1.15, 0.98, 0.92, 0.95, 1.08, 1.32, 1.65, 2.02, 2.25, 2.15, 1.65, 1.05, 0.78, 0.82, 1.05, 1.35, 1.55, 1.65, 1.65, 1.55, 1.45, 1.32, 1.18],
    jaw: 0.38, tongueX: 0.42, tongueY: 0.74, tongueTip: 0.15, lips: 0.05
  },

  // Сонорные
  'м': PHONEMES['м'],
  'н': PHONEMES['н'],
  // Русское твёрдое Л заметно веляризованное [ɫ]
  'л': {
    ...PHONEMES['л'],
    f1: 390, f2: 880, f3: 2450, f4: 3420, av: 0.33, dur: 0.078,
    tongueX: 0.32, tongueY: 0.62, tongueTip: 0.85
  },
  'р': { ...PHONEMES['р'], av: 0.42 },
  'й': PHONEMES['й'],
  // Русское В — губно-зубное [v], более собранное чем украинское
  'в': {
    ...PHONEMES['в'],
    f1: 310, f2: 1030, f3: 2320, f4: 3250, av: 0.30, af: 0.15, nf: 3650, nq: 0.90, dur: 0.074,
    lips: -0.72
  },

  // Щелевые
  'з': PHONEMES['з'],
  'ж': {
    ...PHONEMES['ж'],
    f1: 350, f2: 1330, f3: 2080, f4: 3240, av: 0.38, af: 0.48, nf: 2150, nq: 1.30, dur: 0.108
  },
  'г': { ...PHONEMES['ґ'], c: 'P', vb: 0.11, af: 0.18 }, // Русское Г — взрывное [ɡ]!
  'с': PHONEMES['с'],
  'ш': {
    ...PHONEMES['ш'],
    f1: 330, f2: 1420, f3: 2260, f4: 3360, av: 0, af: 0.58, nf: 2680, nq: 1.65, dur: 0.098
  },
  // Русское Щ — долгое мягкое [ɕː]
  'щ': {
    ...PHONEMES['ш'],
    f1: 300, f2: 2080, f3: 2820, f4: 3660, av: 0, af: 0.58, nf: 3750, nq: 1.50, dur: 0.138,
    tongueX: 0.82, tongueY: 0.88, lips: 0.10
  },
  'ф': { ...PHONEMES['ф'], af: 0.30, nq: 0.80 },
  'х': { ...PHONEMES['х'], af: 0.26, ah: 0.15 },

  // Взрывные
  'б': { ...PHONEMES['б'], vb: 0.11, af: 0.16 },
  'д': { ...PHONEMES['д'], vb: 0.11, af: 0.19 },
  'п': PHONEMES['п'],
  'т': PHONEMES['т'],
  'к': PHONEMES['к'],

  // Аффрикаты
  'ц': {
    ...PHONEMES['ц'],
    f1: 310, f2: 1580, f3: 2550, f4: 3550, af: 0.55, nf: 6200, nq: 1.85, dur: 0.102
  },
  // Русское Ч — всегда мягкое [tɕ]
  'ч': {
    ...PHONEMES['ч'],
    f1: 310, f2: 2040, f3: 2760, f4: 3600, af: 0.56, nf: 4050, nq: 1.55, dur: 0.102
  },
  'дз': PHONEMES['дз'],
  'дж': PHONEMES['дж']
};

export const RU_STRESS_DICT: Record<string, number> = {
  'привет': 1, 'здравствуйте': 0, 'здравствуй': 0, 'спасибо': 1, 'пожалуйста': 1,
  'хорошо': 2, 'плохо': 0, 'нормально': 1, 'отлично': 1, 'чудесно': 1, 'прекрасно': 1,
  'замечательно': 2, 'конечно': 1, 'наверное': 1, 'возможно': 1, 'скучно': 0, 'нарочно': 1,
  'сегодня': 1, 'сейчас': 1, 'вчера': 1, 'завтра': 0, 'утро': 0, 'утром': 0, 'вечер': 0,
  'вечером': 0, 'ночь': 0, 'ночью': 0, 'день': 0, 'года': 0, 'время': 0, 'минута': 1, 'секунда': 1,
  'молоко': 2, 'корова': 1, 'огород': 2, 'дорога': 1, 'дороги': 1, 'дорогой': 2,
  'голова': 2, 'сторона': 2, 'город': 0, 'города': 0, 'москва': 1, 'россия': 1,
  'русский': 0, 'русская': 0, 'русское': 0, 'русские': 0, 'язык': 1, 'голос': 0, 'голосом': 0,
  'слово': 0, 'слова': 1, 'речь': 0, 'звук': 0, 'звучит': 1, 'буква': 0, 'буквы': 0,
  'человек': 2, 'люди': 0, 'люблю': 1, 'любишь': 0, 'семья': 1, 'друзья': 1, 'друг': 0,
  'работа': 1, 'работает': 1, 'система': 1, 'стабильно': 1, 'модули': 0, 'подключены': 3,
  'погода': 1, 'солнце': 0, 'счастье': 0, 'сердце': 0, 'жизнь': 0, 'праздник': 0, 'честный': 0,
  'окно': 1, 'дома': 0, 'стена': 1, 'дверь': 0, 'двери': 0, 'замок': 0, 'замка': 0,
  'вода': 1, 'земля': 1, 'небо': 0, 'звезда': 1, 'месяц': 0, 'ветер': 0, 'дождь': 0,
  'море': 0, 'поле': 0, 'деревня': 1, 'берёза': 1, 'береза': 1, 'берёзу': 1, 'зелёный': 1,
  'ягода': 0, 'малина': 1, 'тишина': 2, 'машина': 1, 'чашка': 0, 'чая': 0, 'щука': 0, 'реке': 1,
  'вопрос': 1, 'ответ': 1, 'понимаю': 2, 'говорю': 2, 'говорит': 2, 'говорить': 2,
  'сказал': 1, 'сказала': 1, 'знаю': 0, 'знаешь': 0, 'вижу': 0, 'слышу': 0, 'слышишь': 0,
  'думаю': 0, 'хочу': 1, 'могу': 1, 'можно': 0, 'нужно': 0, 'надо': 0, 'очень': 0,
  'всегда': 1, 'никогда': 2, 'потом': 1, 'тогда': 1, 'здесь': 0, 'рядом': 0,
  'далеко': 2, 'близко': 0, 'быстро': 0, 'медленно': 0, 'тихо': 0, 'громко': 0, 'красиво': 1,
  'мука': 1, 'муки': 1, 'большой': 1, 'большого': 1, 'старый': 0, 'старого': 1, 'новый': 0, 'нового': 0,
  'добрый': 0, 'доброе': 0, 'доброго': 0, 'хорошего': 1, 'синего': 0, 'красного': 0,
  'моего': 2, 'твоего': 2, 'своего': 2, 'нашего': 0, 'вашего': 0, 'этого': 0, 'того': 1,
  'кого': 1, 'чего': 1, 'него': 1, 'одного': 2, 'всего': 1, 'ничего': 2, 'меня': 1, 'тебя': 1,
  'тебе': 1, 'себе': 1, 'его': 1, 'её': 1, 'твои': 1, 'мои': 1, 'свои': 1, 'дела': 1,
  'идёшь': 1, 'идёт': 1, 'придёшь': 1, 'читаешь': 1, 'читает': 1, 'видит': 0, 'видел': 0,
  'бурундук': 2, 'соловей': 2, 'сказка': 0, 'история': 1, 'музыка': 0, 'песня': 0,
  'интересно': 2, 'удивительно': 2, 'понятно': 1, 'правда': 0, 'лёгкий': 0, 'мягкий': 0,
  'мужчина': 1, 'яичница': 1, 'скворечник': 1, 'горчичник': 1, 'один': 1, 'четыре': 1,
  'книга': 0, 'тетрадь': 1, 'письмо': 1, 'хлеб': 0, 'сахар': 0, 'кофе': 0, 'обед': 1, 'ужин': 0, 'завтрак': 0,
  'осень': 0, 'весна': 1, 'зима': 1, 'лето': 0, 'весело': 0, 'грустно': 0, 'холодно': 0, 'тепло': 1,
  'первый': 0, 'второй': 1, 'третий': 0, 'десять': 0, 'тысяча': 0, 'миллион': 2,
  'руке': 1, 'ноге': 1, 'строке': 1, 'доске': 1, 'щеке': 1, 'тоске': 1, 'языке': 2,
  'вдалеке': 2, 'налегке': 2, 'потолке': 2, 'уголке': 2, 'цветке': 1, 'песке': 1,
  'полке': 0, 'шапке': 0, 'книжке': 0, 'ветке': 0, 'сумке': 0, 'аптеке': 1, 'собаке': 1, 'девочке': 0,
  'настал': 1, 'водой': 1, 'ночной': 1, 'фонарь': 1, 'горит': 1, 'вдали': 1, 'река': 1, 'рекой': 1, 'реки': 1,
  'луна': 1, 'серебро': 2, 'любовь': 1, 'поёт': 1, 'кружится': 1, 'сияет': 1, 'весной': 1, 'зимой': 1,
  'душа': 1, 'душе': 1, 'душой': 1, 'глаза': 1, 'свеча': 1, 'волна': 1, 'мечта': 1,
  'стоит': 1, 'летит': 1, 'молчит': 1, 'блестит': 1, 'бежит': 1, 'покой': 1, 'светло': 1, 'темно': 1,
  'высоко': 2, 'глубоко': 2, 'звездой': 1, 'тихонько': 1, 'дорожка': 1, 'берег': 0, 'берега': 2,
  'снега': 1, 'поля': 1, 'леса': 1, 'моря': 1, 'ветра': 1, 'рассвет': 1, 'закат': 1, 'заря': 1, 'зарёй': 1,
  'трава': 1, 'домой': 1, 'рукой': 1, 'строкой': 1, 'тобой': 1, 'собой': 1, 'родной': 1, 'живей': 1,
  'золотая': 2, 'золотой': 2, 'широкой': 1, 'улыбнись': 2, 'пришёл': 1, 'пришла': 1, 'пришло': 1,
  'пускай': 1, 'отразилась': 2, 'дарит': 0, 'синее': 0, 'тепла': 1, 'добра': 1, 'землёй': 1, 'счастья': 0,
  'заката': 1, 'тиха': 1, 'серебром': 2, 'туман': 1, 'утра': 1, 'покоем': 1, 'обняла': 2,
  'звенит': 1, 'улыбка': 1, 'согрей': 1, 'радость': 0, 'парус': 0, 'носил': 1, 'носит': 0, 'встало': 0,
  'пляшут': 0, 'пляшем': 0, 'ноги': 0, 'веселей': 2, 'танец': 0, 'каблуками': 2, 'радости': 0,
  'налево': 1, 'направо': 1, 'кружим': 0, 'браво': 0, 'танцуй': 1, 'смелей': 1, 'стало': 0,
  'сразу': 0, 'хлопай': 0, 'танцуют': 1, 'посмотри': 2, 'повернись': 2, 'лихой': 1,
  'волной': 1, 'закружи': 2, 'земной': 1, 'прибой': 1, 'танцуем': 1, 'толпой': 1, 'зари': 1,
  'улыбки': 1, 'хмурый': 0, 'светлей': 1, 'небе': 0, 'радуга': 0, 'проснётся': 1, 'поделись': 2,
  'улыбкою': 1, 'вернётся': 1, 'наверняка': 3, 'вдруг': 0, 'запляшут': 1, 'облака': 2,
  'кузнечик': 1, 'запиликает': 2, 'скрипке': 0, 'голубого': 2, 'ручейка': 2, 'начинается': 2, 'дружба': 0,
  'минуты': 1, 'уплывают': 2, 'встречи': 0, 'ними': 0, 'уже': 1, 'хотя': 1, 'прошлого': 0, 'немного': 1,
  'лучшее': 0, 'впереди': 2, 'скатертью': 0, 'дальний': 0, 'стелется': 0, 'упирается': 2, 'прямо': 0,
  'небосклон': 2, 'каждому': 0, 'верится': 0, 'катится': 0, 'голубой': 2, 'вагон': 1,
  'подожду': 2, 'готово': 1, 'ладно': 0
};
registerAccentedWords(RU_STRESS_DICT, getRuNumeralWordsForStress());

export function ruSuffixStress(t: string, n: number): number {
  if (n < 2) return -1;
  const rules: Array<[RegExp, number]> = [
    [/(ать|ять|ить|еть|уть|овать|евать)$/u, n - 1],
    [/(ировать)$/u, n - 3],
    [/(ание|яние|ение)$/u, n - 2],
    [/(ация|яция)$/u, n - 2],
    [/(ость|есть)$/u, n - 2],
    [/(остей|естей)$/u, n - 3],
    [/(иться|ться|ится|атся|ятся)$/u, n - 2],
    [/(ишься|ешься)$/u, n - 2],
    [/(ала|ила|ела|ула|ыла|али|или|ели|ули|ыли|ало|ило|ело)$/u, n - 2],
    [/(очк|ечк|ушк|юшк|ишк)(а|е|и|у|ой)$/u, n - 3],
    [/(ого|его|ому|ему)$/u, n - 2],
    [/(ский|ская|ское|ские|ского|скому|ской)$/u, n - 2],
    [/(ают|яют|уют|ют)$/u, n - 2]
  ];
  for (const [re, k] of rules) if (re.test(t)) return Math.max(0, k);
  return -1;
}

const RU_INTERJECTIONS: InterjectionProfile[] = [
  // Русское «ого» с аканьем ([ɐɡo]) и взрывным [ɡ]
  {
    pattern: /^(о+)(г+)(о+)(?:(г+)(о+))?$/u,
    vowel: 2,
    duration: [0.084, 0.056, 0.185, 0.052, 0.145],
    stretch: [0.025, 0.014, 0.075, 0.014, 0.055],
    cap: [0.180, 0.095, 0.540, 0.090, 0.400],
    lively: [-0.4, 5.9, 2.2],
    soft: [-0.3, 3.2, -0.5],
    trailing: [-0.3, 2.0, -1.6],
    style: 'surprise',
    phones: ['ɐ', 'г', 'о', 'г', 'о'],
    jawOpen: 78,
    oqRange: [0.46, 0.57],
    tiltRange: [5100, 3800],
    breathCurve: [0.05, 0.02, 0.05],
    vibrato: true
  },
  {
    pattern: /^(в)(а+)(у+)$/u,
    vowel: 1,
    duration: [0.058, 0.160, 0.082],
    stretch: [0, 0.068, 0.045],
    cap: [0.058, 0.520, 0.240],
    lively: [-0.3, 6.2, 0.8],
    soft: [0.0, 3.0, -1.2],
    trailing: [-0.1, 1.8, -2.0],
    style: 'surprise',
    jawOpen: 92,
    f2Glide: [1300, 780],
    oqRange: [0.46, 0.58],
    tiltRange: [5200, 3600],
    vibrato: true
  },
  {
    pattern: /^(о+)(п+)(а+)$/u,
    vowel: 0,
    duration: [0.115, 0.072, 0.140],
    stretch: [0.035, 0.020, 0.060],
    cap: [0.260, 0.130, 0.440],
    lively: [0.6, 5.2, 1.4],
    soft: [0.2, 2.6, -0.8],
    trailing: [0.0, 1.6, -1.7],
    style: 'surprise',
    phones: ['о', 'п', 'а'],
    jawOpen: 75,
    oqRange: [0.47, 0.58],
    tiltRange: [5000, 3700]
  },
  {
    pattern: /^(о+)(й)(ё+)(й)(?:(ё+)(й))?$/u,
    vowel: 2,
    duration: [0.086, 0.046, 0.130, 0.054, 0.112, 0.056],
    stretch: [0.022, 0, 0.042, 0, 0.035, 0],
    cap: [0.160, 0.046, 0.300, 0.054, 0.240, 0.064],
    lively: [1.5, 5.2, 1.2],
    soft: [0.7, 2.5, -1.1],
    trailing: [0.3, 1.5, -1.9],
    style: 'pain',
    jawOpen: 72,
    oqRange: [0.47, 0.58],
    tiltRange: [5000, 3500],
    vibrato: true
  },
  {
    pattern: /^(у+)(х+)(?:(т)(ы+))?$/u,
    vowel: 0,
    duration: [0.150, 0.078, 0.052, 0.135],
    stretch: [0.052, 0.042, 0, 0.052],
    cap: [0.380, 0.240, 0.052, 0.340],
    lively: [0.5, 4.3, -1.1],
    soft: [0.5, 1.5, -2.0],
    trailing: [0.3, 0.6, -2.5],
    style: 'sigh',
    breath: true,
    oqRange: [0.50, 0.72],
    tiltRange: [4400, 2250],
    breathCurve: [0.05, 0.08, 0.22]
  },
  {
    pattern: /^(а+)(х+)$/u,
    vowel: 0,
    duration: [0.155, 0.098],
    stretch: [0.052, 0.068],
    cap: [0.420, 0.360],
    lively: [0.6, 3.6, -1.4],
    soft: [0.5, 0.5, -2.2],
    trailing: [0.4, 0.1, -2.7],
    style: 'sigh',
    breath: true,
    jawOpen: 65,
    oqRange: [0.54, 0.76],
    tiltRange: [3900, 1900],
    breathCurve: [0.05, 0.10, 0.25],
    vibrato: true
  },
  {
    pattern: /^(э+)(х+)$/u,
    vowel: 0,
    duration: [0.152, 0.098],
    stretch: [0.052, 0.068],
    cap: [0.410, 0.350],
    lively: [0.8, 2.5, -1.7],
    soft: [0.6, 0.1, -2.6],
    trailing: [0.4, -0.2, -3.0],
    style: 'sigh',
    phones: ['э', 'х'],
    breath: true,
    oqRange: [0.56, 0.78],
    tiltRange: [3600, 1850],
    breathCurve: [0.04, 0.10, 0.25],
    vibrato: true
  },
  {
    pattern: /^(э+)(г)(е+)(г)(е+)(й)$/u,
    vowel: 4,
    duration: [0.085, 0.048, 0.105, 0.050, 0.195, 0.072],
    stretch: [0.025, 0, 0.030, 0, 0.080, 0.015],
    cap: [0.180, 0.048, 0.220, 0.050, 0.560, 0.095],
    lively: [-0.2, 6.0, 2.4],
    soft: [0.0, 3.4, 0.3],
    trailing: [-0.2, 2.2, -0.9],
    style: 'joy',
    phones: ['э', 'г', 'е', 'г', 'е', 'й'],
    jawOpen: 70,
    oqRange: [0.45, 0.56],
    tiltRange: [5200, 3800],
    vibrato: true
  },
  {
    pattern: /^(э+)(г)(е+)$/u,
    vowel: 2,
    duration: [0.085, 0.050, 0.155],
    stretch: [0.025, 0, 0.060],
    cap: [0.180, 0.050, 0.420],
    lively: [0.0, 4.8, 1.6],
    soft: [0.2, 2.5, -0.5],
    trailing: [0.0, 1.5, -1.5],
    style: 'joy',
    phones: ['э', 'г', 'е'],
    oqRange: [0.48, 0.59],
    tiltRange: [4700, 3400],
    vibrato: true
  },
  {
    pattern: /^(э+)(й)$/u,
    vowel: 0,
    duration: [0.135, 0.065],
    stretch: [0.060, 0.015],
    cap: [0.440, 0.085],
    lively: [0.3, 4.6, 1.8],
    soft: [0.3, 1.5, -1.0],
    trailing: [0.1, 0.6, -1.8],
    style: 'joy',
    jawOpen: 55,
    oqRange: [0.46, 0.57],
    tiltRange: [5000, 3800],
    vibrato: true
  },
  {
    pattern: /^(н)(е{2,})(т+)$/u,
    vowel: 1,
    duration: [0.056, 0.200, 0.068],
    stretch: [0, 0.095, 0.015],
    cap: [0.056, 0.760, 0.120],
    lively: [0.6, 5.2, -0.6],
    soft: [0.3, 2.6, -1.5],
    trailing: [0.0, 1.5, -2.2],
    style: 'surprise',
    phones: ['н', 'е', 'т'],
    oqRange: [0.48, 0.62],
    tiltRange: [4700, 3200],
    vibrato: true
  },
  {
    pattern: /^(н)(е{2,})$/u,
    vowel: 1,
    duration: [0.056, 0.200],
    stretch: [0, 0.095],
    cap: [0.056, 0.760],
    lively: [0.6, 5.0, -0.6],
    soft: [0.3, 2.4, -1.5],
    trailing: [0.0, 1.4, -2.2],
    style: 'surprise',
    phones: ['н', 'е'],
    oqRange: [0.48, 0.62],
    tiltRange: [4700, 3200],
    vibrato: true
  },
  {
    pattern: /^(н)(у+)(н)(у+)$/u,
    vowel: 3,
    duration: [0.050, 0.115, 0.052, 0.155],
    stretch: [0, 0.035, 0, 0.065],
    cap: [0.050, 0.240, 0.052, 0.450],
    lively: [0.4, 3.6, 1.2],
    soft: [0.0, 1.8, -0.8],
    trailing: [-0.2, 1.0, -1.6],
    style: 'surprise',
    oqRange: [0.51, 0.63],
    tiltRange: [4200, 3000],
    vibrato: true
  },
  {
    pattern: /^(н)(у{2,})$/u,
    vowel: 1,
    duration: [0.052, 0.175],
    stretch: [0, 0.080],
    cap: [0.052, 0.620],
    lively: [0.0, 3.6, 1.0],
    soft: [-0.3, 1.5, -1.1],
    trailing: [-0.4, 0.8, -1.9],
    style: 'surprise',
    oqRange: [0.51, 0.64],
    tiltRange: [4200, 2900],
    vibrato: true
  },
  {
    pattern: /^(н)(у)$/u,
    vowel: 1,
    duration: [0.050, 0.145],
    stretch: [0, 0],
    cap: [0.050, 0.145],
    lively: [0.0, 3.4, 1.0],
    soft: [-0.4, 1.4, -1.0],
    trailing: [-0.4, 0.7, -1.8],
    style: 'surprise',
    oqRange: [0.52, 0.64],
    tiltRange: [4100, 2900],
    contextualPunctOnly: true
  },
  {
    pattern: /^(э{2,})$/u,
    vowel: 0,
    duration: [0.185],
    stretch: [0.095],
    cap: [0.760],
    lively: [0.2, 1.8, -0.4],
    soft: [-0.3, 0.6, -0.8],
    trailing: [-0.4, 0.2, -1.4],
    style: 'hum',
    oqRange: [0.56, 0.69],
    tiltRange: [3400, 2400],
    breathCurve: [0.03, 0.04, 0.09],
    vibrato: true
  },
  {
    pattern: /^(э+)(м{2,})$/u,
    vowel: 0,
    duration: [0.145, 0.150],
    stretch: [0.055, 0.070],
    cap: [0.420, 0.520],
    lively: [0.0, 1.6, -0.4],
    soft: [-0.4, 0.6, -0.8],
    trailing: [-0.5, 0.2, -1.4],
    style: 'hum',
    phones: ['э', 'м'],
    oqRange: [0.58, 0.72],
    tiltRange: [3200, 2300],
    vibrato: true
  },
  {
    pattern: /^(ы{2,})$/u,
    vowel: 0,
    duration: [0.185],
    stretch: [0.090],
    cap: [0.720],
    lively: [-0.2, 2.2, -0.6],
    soft: [-0.4, 0.9, -1.0],
    trailing: [-0.5, 0.4, -1.6],
    style: 'hum',
    oqRange: [0.54, 0.68],
    tiltRange: [3600, 2400],
    vibrato: true
  },
  {
    pattern: /^(ё{2,})$/u,
    vowel: 0,
    duration: [0.185],
    stretch: [0.090],
    cap: [0.740],
    lively: [0.0, 5.2, 1.0],
    soft: [-0.2, 2.6, -1.0],
    trailing: [-0.3, 1.6, -1.9],
    style: 'surprise',
    oqRange: [0.47, 0.60],
    tiltRange: [4900, 3300],
    vibrato: true
  },
  {
    pattern: /^(э)$/u,
    vowel: 0,
    duration: [0.155],
    stretch: [0],
    cap: [0.155],
    lively: [0.2, 4.0, 1.2],
    soft: [-0.2, 1.8, -0.9],
    trailing: [-0.3, 0.8, -1.6],
    style: 'surprise',
    oqRange: [0.50, 0.62],
    tiltRange: [4400, 3100],
    contextualPunctOnly: true
  },
  {
    pattern: /^(т)(ь?)(ф)(у+)$/u,
    vowel: 3,
    duration: [0.052, 0, 0.076, 0.155],
    stretch: [0, 0, 0.025, 0.055],
    cap: [0.052, 0, 0.150, 0.380],
    lively: [2.2, 1.4, -3.1],
    soft: [1.5, 0.5, -2.8],
    trailing: [1.0, 0.2, -3.0],
    style: 'disgust',
    oqRange: [0.54, 0.74],
    tiltRange: [3900, 2050],
    breathCurve: [0.08, 0.10, 0.18]
  },
  {
    pattern: /^(?:п+ф+(?:х?[аео]+)+|п+х+[аео]+(?:х+[аео]+)*)$/u,
    vowel: 1,
    duration: [0.048, 0.088],
    stretch: [0, 0.02],
    cap: [0.06, 0.14],
    lively: [1.8, 2.6, -1.0],
    soft: [1.0, 1.8, -1.4],
    trailing: [0.4, 1.0, -1.8],
    style: 'laugh',
    laughKind: 'snicker',
    syllablePattern: /(п+)(ф+)|(п+)(х+)([аео]+)|(х+)([аео]+)/gu,
    syllableDur: [0.048, 0.074, 0.045, 0.052, 0.072, 0.046, 0.078],
    syllableStretch: [0.008, 0.022, 0.008, 0.010, 0.020, 0.010, 0.020],
    oqRange: [0.56, 0.72],
    tiltRange: [3900, 2600]
  },
  {
    pattern: /^(?:х[еэ]х+|к+х+[еэ]+(?:к+х+[еэ]+)*|(?:х+[еэ]+){2,}х*)$/u,
    vowel: 1,
    duration: [0.050, 0.088],
    stretch: [0, 0.018],
    cap: [0.06, 0.13],
    lively: [1.5, 2.4, -1.1],
    soft: [0.9, 1.6, -1.5],
    trailing: [0.4, 0.9, -2.0],
    style: 'laugh',
    laughKind: 'chuckle',
    syllablePattern: /(к?)(х+)([еэ]+)(х+$)?/gu,
    syllableDur: [0.042, 0.052, 0.084, 0.048],
    syllableStretch: [0.006, 0.010, 0.020, 0.008],
    oqRange: [0.54, 0.68],
    tiltRange: [4100, 2750]
  },
  {
    pattern: /^(?:и+(?:х[и]+)+|(?:хи){2,}и*)$/u,
    vowel: 1,
    duration: [0.042, 0.076],
    stretch: [0, 0.018],
    cap: [0.05, 0.11],
    lively: [3.2, 4.8, 0.4],
    soft: [2.2, 3.4, -0.4],
    trailing: [1.5, 2.2, -1.2],
    style: 'laugh',
    laughKind: 'giggle',
    syllablePattern: /(х)(и+)|(и+)/gu,
    syllableDur: [0.042, 0.076, 0.070],
    syllableStretch: [0.008, 0.018, 0.018],
    oqRange: [0.46, 0.60],
    tiltRange: [5400, 3900]
  },
  {
    pattern: /^(?:му+а*|бу+а+)(?:[гх]+а+){2,}х*$/u,
    vowel: 2,
    duration: [0.062, 0.082, 0.135],
    stretch: [0.01, 0.02, 0.03],
    cap: [0.08, 0.14, 0.25],
    lively: [2.4, 4.2, -2.8],
    soft: [1.5, 2.8, -2.6],
    trailing: [0.8, 1.8, -3.0],
    style: 'laugh',
    laughKind: 'deep',
    syllablePattern: /(м|б)(у+)(а+)?|([гх])(а+)/gu,
    syllableDur: [0.060, 0.084, 0.125, 0.058, 0.135],
    syllableStretch: [0.010, 0.018, 0.028, 0.012, 0.030],
    oqRange: [0.47, 0.63],
    tiltRange: [4400, 2850],
    vibrato: true
  },
  {
    pattern: /^(?:[гх]о){2,}о*$/u,
    vowel: 1,
    duration: [0.056, 0.126],
    stretch: [0, 0.025],
    cap: [0.07, 0.20],
    lively: [2.2, 3.8, -2.4],
    soft: [1.4, 2.5, -2.4],
    trailing: [0.8, 1.6, -2.8],
    style: 'laugh',
    laughKind: 'deep',
    syllablePattern: /([гх])(о+)/gu,
    syllableDur: [0.056, 0.126],
    syllableStretch: [0.012, 0.028],
    oqRange: [0.48, 0.64],
    tiltRange: [4350, 2800]
  },
  {
    pattern: /^(?:у+а+)(?:[гх]а+){2,}$/u,
    vowel: 1,
    duration: [0.074, 0.105],
    stretch: [0.02, 0.025],
    cap: [0.12, 0.20],
    lively: [3.8, 5.6, -1.4],
    soft: [2.4, 3.8, -1.6],
    trailing: [1.5, 2.5, -2.2],
    style: 'laugh',
    laughKind: 'maniacal',
    syllablePattern: /(у+)(а+)|([гх])(а+)/gu,
    syllableDur: [0.072, 0.105, 0.048, 0.095],
    syllableStretch: [0.018, 0.024, 0.010, 0.022],
    oqRange: [0.45, 0.62],
    tiltRange: [5300, 3600],
    vibrato: true
  },
  {
    pattern: /^(?:а+(?:х+а+){2,}х*|а+(?:ха+)+х+|х+а+х*|(?:х+[аиео]+){2,}х*)$/u,
    vowel: 1,
    duration: [0.048, 0.095],
    stretch: [0, 0.02],
    cap: [0.06, 0.18],
    lively: [3.2, 4.5, -0.8],
    soft: [2.0, 2.8, -1.2],
    trailing: [1.4, 2.0, -1.8],
    style: 'laugh',
    laughKind: 'open',
    syllablePattern: /(х)([аиео]+)|(а+)|(х)х*$/gu,
    syllableDur: [0.048, 0.095, 0.082],
    syllableStretch: [0.010, 0.024, 0.020],
    oqRange: [0.48, 0.62],
    tiltRange: [5000, 3550]
  },
  ...INTERJECTIONS
];

export const RU_SPEECH_PRESETS = [
  { label: 'Приветствие (RU)', text: 'Приве́т! Как твои́ дела́? Сего́дня отли́чный день!' },
  { label: 'Аканье и редукция', text: 'Молоко́, корова, хорошо́! Огоро́д у доро́ги, голова́ и сторона́.' },
  { label: 'Ы и мягкость', text: 'Сыр, мир, мышь, тишь. Пять братьев. Люблю́ берёзу и зелёный лес.' },
  { label: 'Ж, Ш, Ч, Щ', text: 'Жизнь, маши́на, тишина́. Ча́шка ча́я и щу́ка в реке́. Сча́стье есть!' },
  { label: 'Оглушение', text: 'Го́род, друг, хлеб, ска́зка, вчера́, коне́чно, пра́здник. Что ты ви́дел?' },
  { label: 'Вопрос (ИК-3)', text: 'Ты **слы́шишь** меня́ сейча́с? Э́то рабо́тает хорошо́? Куда́ ты идёшь?' },
  { label: 'Реакции (RU)', text: 'Огооо?! Ваууу, вот э́то дааа! Эгеге́й! Нууу… Нееет! Брр, хо́лодно! Кхм-кхм, тсс! Ха-ха-ха!' },
  { label: 'Виды смеха (RU)', text: 'Ха-ха-ха! Хи-хи-хи! Хех, ну коне́чно… Пф-ха! Хо-хо-хо! Муа-ха-ха! Ахахахаха!' },
  { label: 'Числа и падежи (RU)', text: '1234! Шесто́й, бо́льше шести́! Бо́льше 6, до 25, ме́жду 2 и 3. 6-й день, в 2024 году́, 1234-й.' },
  { label: 'Тест эмоций (RU)', text: 'Слу́шай, ты э́то слы́шишь? Я не могу́ пове́рить, что всё вы́шло и́менно та́к.' },
  { label: 'Робот-диктор (RU)', text: 'Систе́ма рабо́тает стаби́льно. Все мо́дули подключены́.' },
  { label: 'За́мок и замо́к (RU)', text: 'Я ви́жу ста́рый за́мок. На две́ри виси́т большо́й замо́к.' }
];

const RU_MARKERS = new Set([
  'привет', 'дела', 'хорошо', 'плохо', 'спасибо', 'пожалуйста', 'здравствуйте', 'здравствуй',
  'что', 'чтобы', 'это', 'этот', 'эта', 'эти', 'как', 'меня', 'тебя', 'сегодня', 'сейчас',
  'вчера', 'завтра', 'очень', 'можно', 'нужно', 'надо', 'здесь', 'туда', 'куда', 'зачем',
  'почему', 'молоко', 'корова', 'город', 'огород', 'москва', 'россия', 'русский', 'русская',
  'голос', 'речь', 'слово', 'жизнь', 'солнце', 'счастье', 'сердце', 'друзья', 'друг', 'другом',
  'хлеб', 'любовь', 'комната', 'комнате', 'дому', 'дома', 'время', 'лучший', 'белая',
  'человек', 'люди', 'работа', 'работает', 'система', 'модули', 'подключены', 'конечно',
  'скучно', 'праздник', 'честный', 'сказка', 'машина', 'тишина', 'чашка', 'щука', 'берёза',
  'зелёный', 'лес', 'снег', 'сыр', 'мир', 'мышь', 'тишь', 'пять', 'братьев', 'люблю',
  'вижу', 'слышу', 'слышишь', 'идёшь', 'идёт', 'придёшь', 'видел', 'нет', 'да', 'или',
  'его', 'её', 'тебе', 'мне', 'твои', 'мои', 'свои', 'всегда', 'никогда', 'хорошего',
  'больше', 'меньше', 'более', 'менее', 'свыше', 'около', 'после', 'между',
  'первый', 'второй', 'третий', 'четвёртый', 'четвертый', 'пятый', 'шестой', 'седьмой', 'восьмой', 'девятый', 'десятый',
  'четыре', 'шесть', 'семь', 'восемь', 'девять', 'десять', 'двадцать', 'тридцать',
  'двести', 'четыреста', 'тысяча', 'тысячи', 'тысяч', 'году', 'года', 'пяти', 'девяти', 'десяти'
]);

const UK_MARKERS = new Set([
  'привіт', 'справи', 'добре', 'дякую', 'будь', 'ласка', 'що', 'щоб', 'це', 'цей', 'ця', 'ці',
  'як', 'мене', 'тебе', 'сьогодні', 'зараз', 'вчора', 'дуже', 'можна', 'треба', 'тут', 'куди',
  'чому', 'навіщо', 'місто', 'україна', 'українською', 'працює', 'усі', 'всі', 'активовано',
  'знайшов', 'горіх', 'біля', 'замку', 'відчинив', 'дверях', 'бачу', 'чуєш', 'джміль', 'квітки',
  'дзвін', 'життя', 'знання', 'налякав', 'забув', 'тепер', 'зрозумів', 'йой', 'смачно',
  'більше', 'менше', 'понад', 'близько', 'після', 'між',
  'перший', 'другий', 'третій', 'четвертий', 'пятий', 'шостий', 'сьомий', 'восьмий', 'девятий', 'десятий',
  'чотири', 'шість', 'сім', 'вісім', 'двадцять', 'тридцять',
  'двісті', 'чотириста', 'тисяча', 'тисячі', 'тисяч', 'році', 'року', 'років'
]);

export function detectTextLanguage(text: string): 'uk' | 'ru' | 'en' {
  const lower = text.toLowerCase().replace(/\u0301/g, '');
  const latinCount = (lower.match(/[a-z]/g) || []).length;
  const cyrillicCount = (lower.match(/[а-яіїєґыэёъ]/g) || []).length;
  if (latinCount > 0 && latinCount >= cyrillicCount) return 'en';
  if (/[іїєґ]/u.test(lower)) return 'uk';
  if (/[ыэёъ]/u.test(lower)) return 'ru';
  let ruScore = 0;
  let ukScore = 0;
  const words = lower.match(/\p{L}+/gu) || [];
  for (const w of words) {
    if (RU_MARKERS.has(w)) ruScore += 2;
    if (UK_MARKERS.has(w)) ukScore += 2;
    if (/(?:ого|его|ться|тся|ишь|ешь|ая|ое|ые)$/u.test(w)) ruScore += 1;
    if (/(?:ої|ій|ться|єш|еться|ати|яти|іти)$/u.test(w)) ukScore += 1;
  }
  return ruScore > ukScore ? 'ru' : 'uk';
}

function mkRuPh(key: string, src: number, extra: Partial<Segment> = {}): Segment {
  const base = RU_PHONEMES[key] || PHONEMES[key] || PHONEMES['а'];
  return {
    ...base,
    type: 'ph',
    key,
    char: key,
    srcIdx: src,
    dur0: base.dur,
    dur: base.dur,
    isVowel: base.c === 'V',
    soft: false,
    durMul: 1,
    li: -1,
    t0: 0,
    t1: 0,
    areas: base.areas.slice(),
    ...extra
  };
}

interface RawToken {
  type: 'word' | 'punct' | 'num';
  letters?: string[];
  src?: number[] | number;
  mark?: number;
  focus?: boolean;
  ch?: string;
  intPart?: string;
  decPart?: string;
  suffix?: string;
  srcFrom?: number;
  srcTo?: number;
}

function ruLatinToCyrillic(word: string) {
  if (EN_WORDS[word]) return EN_WORDS[word];
  let w = word;
  for (const [pat, rep] of EN_RULES) w = w.replace(pat, rep);
  return w;
}

function ruInterjectionSegments(letters: string[], tk: RawToken, allowContextual = false): Segment[] | null {
  const text = letters.join('');
  const tkSrc = tk.src as number[];
  for (const profile of RU_INTERJECTIONS) {
    if (profile.contextualPunctOnly && !allowContextual) continue;
    const match = profile.pattern.exec(text);
    if (!match) continue;
    const w: WordMeta = { text, isFunc: false, isLatin: false, focus: tk.focus, reaction: profile, lang: 'ru' };
    const sounds: Segment[] = [];
    let coreSoundIdx = -1;

    if (profile.syllablePattern) {
      const flags = profile.syllablePattern.flags.includes('g') ? profile.syllablePattern.flags : `${profile.syllablePattern.flags}g`;
      const sylls = Array.from(text.matchAll(new RegExp(profile.syllablePattern.source, flags)));
      if (!sylls.length) continue;
      const effectiveKind: LaughKind = (profile.laughKind === 'open' && sylls.length >= 5) ? 'maniacal' : (profile.laughKind ?? 'open');
      w.laughKind = effectiveKind;
      const nSyll = sylls.length;
      const iotMap: Record<string, string> = { 'я': 'а', 'ю': 'у', 'е': 'е', 'ё': 'о' };
      for (let sIdx = 0; sIdx < nSyll; sIdx++) {
        const m = sylls[sIdx];
        const isLast = sIdx === nSyll - 1;
        const isMid = sIdx > 0 && !isLast;
        const rateMul = effectiveKind === 'maniacal'
          ? (isLast ? 1.32 : isMid ? 0.84 : 0.96)
          : effectiveKind === 'deep'
            ? (isLast ? 1.28 : 1.08)
            : effectiveKind === 'giggle'
              ? (isLast ? 1.12 : 0.88)
              : (isLast ? 1.16 : 1.0);
        let localAt = m.index ?? 0;
        const groups = m.slice(1);
        for (let gi = 0; gi < groups.length; gi++) {
          const run = groups[gi];
          if (!run) continue;
          const first = localAt;
          localAt += run.length;
          if (run[0] === 'ь') {
            const prev = sounds[sounds.length - 1];
            if (prev && !prev.isVowel && !RU_ALWAYS_HARD.has(prev.key || '')) prev.soft = true;
            continue;
          }
          const rawCh = run[0];
          const customKey = profile.syllablePhones?.[gi];
          const isIot = !customKey && Object.hasOwn(iotMap, rawCh);
          if (isIot) {
            const prev = sounds[sounds.length - 1];
            const hasPreCons = prev && !prev.isVowel && prev.key !== 'й';
            if (hasPreCons && !RU_ALWAYS_HARD.has(prev.key || '')) {
              prev.soft = true;
            } else if (!hasPreCons) {
              const av = rawCh === 'ю' ? 0.40 : 0.34;
              const dur0 = rawCh === 'ю' ? 0.075 : 0.064;
              sounds.push(mkRuPh('й', tkSrc[first], { av, dur0, w, iotGlide: true }));
            }
          }
          const phKey = customKey || (iotMap[rawCh] ?? rawCh);
          const durVal = profile.syllableDur?.[gi] ?? profile.duration[gi] ?? 0.08;
          const stretchVal = profile.syllableStretch?.[gi] ?? 0.015;
          const rawDur = Math.min(durVal + stretchVal * 4, durVal + stretchVal * (run.length - 1));
          const soundIdx = sounds.length;
          const seg = mkRuPh(phKey, tkSrc[first], {
            w,
            char: rawCh,
            dur0: rawDur * rateMul,
            repeatSrc: run.length > 1 ? tkSrc.slice(first, localAt) : undefined
          });
          if (coreSoundIdx < 0 && seg.isVowel) coreSoundIdx = soundIdx;
          sounds.push(seg);
        }
      }
      if (!sounds.length) continue;
      const clampedCore = Math.max(0, Math.min(sounds.length - 1, coreSoundIdx >= 0 ? coreSoundIdx : 0));
      sounds[0].wordInitial = true;
      sounds[sounds.length - 1].wordFinal = true;
      w.reactionCore = sounds[clampedCore];
      w.reactionCore.isReactionCore = true;
      w.reactionCore.isStressed = true;
      w.reactionEnd = sounds[sounds.length - 1];
      return sounds;
    }

    let at = 0;
    const groups = match.slice(1);
    for (let i = 0; i < groups.length; i++) {
      const run = groups[i];
      if (!run) continue;
      const first = at;
      at += run.length;
      if (run[0] === 'ь') {
        const prev = sounds[sounds.length - 1];
        if (prev && !prev.isVowel && !RU_ALWAYS_HARD.has(prev.key || '')) prev.soft = true;
        continue;
      }
      const rawCh = run[0];
      const iotMap: Record<string, string> = { 'я': 'а', 'ю': 'у', 'е': 'е', 'ё': 'о' };
      const isIot = Object.hasOwn(iotMap, rawCh);
      if (isIot && !profile.phones?.[i]) {
        const prev = sounds[sounds.length - 1];
        const hasPreCons = prev && !prev.isVowel && prev.key !== 'й';
        if (hasPreCons && !RU_ALWAYS_HARD.has(prev.key || '')) {
          prev.soft = true;
        } else if (!hasPreCons) {
          const av = rawCh === 'ю' ? 0.40 : 0.34;
          const dur0 = rawCh === 'ю' ? 0.075 : 0.064;
          sounds.push(mkRuPh('й', tkSrc[first], { av, dur0, w, iotGlide: true }));
        }
      }
      const phKey = profile.phones?.[i] || (iotMap[rawCh] ?? rawCh);
      const durVal = profile.duration[i] ?? profile.duration[profile.duration.length - 1] ?? 0.1;
      const stretchVal = profile.stretch[i] ?? 0;
      const capVal = profile.cap[i] ?? durVal;
      const soundIdx = sounds.length;
      if (i === profile.vowel) coreSoundIdx = soundIdx;
      if ((tk.mark ?? -1) >= first && (tk.mark ?? -1) < at && RU_VOWELS.includes(rawCh)) coreSoundIdx = soundIdx;
      sounds.push(mkRuPh(phKey, tkSrc[first], {
        w,
        char: rawCh,
        dur0: drawnLength(durVal, stretchVal, capVal, run.length),
        repeatSrc: run.length > 1 ? tkSrc.slice(first, at) : undefined
      }));
    }
    if (!sounds.length) continue;
    const clampedCore = Math.max(0, Math.min(sounds.length - 1, coreSoundIdx >= 0 ? coreSoundIdx : profile.vowel));
    sounds[0].wordInitial = true;
    sounds[sounds.length - 1].wordFinal = true;
    w.reactionCore = sounds[clampedCore];
    w.reactionCore.isReactionCore = true;
    w.reactionCore.isStressed = true;
    w.reactionEnd = sounds[sounds.length - 1];
    return sounds;
  }
  return null;
}

const RU_GENITIVE_V_EXCEPTIONS = new Set([
  'сегодня', 'его', 'кого', 'чего', 'него', 'того', 'этого', 'одного', 'всего', 'ничего',
  'самого', 'какого', 'такого', 'всякого', 'иного', 'другого', 'любого', 'моего', 'твоего',
  'своего', 'нашего', 'вашего', 'некого', 'нечего'
]);
const RU_NON_GENITIVE_OGO = new Set(['итого', 'много', 'немного', 'строго', 'нестрого', 'дорого', 'недорого', 'убого', 'полого', 'лого']);
const RU_CHN_TO_SHN = new Set(['конечно', 'скучно', 'нарочно', 'яичница', 'скворечник', 'горчичник', 'прачечная', 'пустячный']);

const RU_IOT_MAP: Record<string, string> = { 'я': 'а', 'ю': 'у', 'е': 'е', 'ё': 'о' };

function ruWordToSegments(tk: RawToken, allowContextual = false, isSong = false, previous = ''): Segment[] {
  let orig = (tk.letters ?? []).slice();
  let letters = orig.map(c => Array.from(c.toLowerCase())[0] || c);
  let src = (tk.src as number[]).slice();
  let mark = tk.mark ?? -1;

  const reaction = isSong ? null : ruInterjectionSegments(letters, tk, allowContextual);
  if (reaction) return reaction;

  const isLatin = letters.some(c => /[a-z]/.test(c));
  if (isLatin) {
    const ru = Array.from(ruLatinToCyrillic(letters.join('')));
    const n = src.length;
    src = ru.map((_, k) => (tk.src as number[])[Math.min(n - 1, Math.floor(k * n / ru.length))]);
    letters = ru;
    orig = ru;
    mark = -1;
  } else if (mark < 0) {
    const hasLower = orig.some(c => c !== c.toUpperCase());
    if (hasLower) {
      for (let i = 1; i < orig.length; i++) {
        if (RU_VOWELS.includes(letters[i]) && orig[i] !== orig[i].toLowerCase()) { mark = i; break; }
      }
    }
  }

  // Normalize Ukrainian stray chars if user forced RU mode
  letters = letters.map(ch => ch === 'і' ? 'и' : ch === 'ґ' ? 'г' : ch === 'є' ? 'е' : ch === 'ї' ? 'и' : ch);
  const spelling = letters.filter(c => !APOSTROPHES.includes(c)).join('');

  // Find stressed vowel index (letter position!) before building phonemes
  const vowelLetterIdxs: number[] = [];
  for (let i = 0; i < letters.length; i++) {
    if (RU_VOWELS.includes(letters[i])) vowelLetterIdxs.push(i);
  }
  const nSyll = vowelLetterIdxs.length;
  const isFunc = (!isSong && mark < 0 && nSyll <= 1 && RU_FUNC_WORDS.has(spelling)) || nSyll === 0;
  const known = isLatin || isSong || mark >= 0 || letters.includes('ё') ? undefined : russianStress(spelling, nSyll, previous);
  // «Идет» is read as «идёт».
  if (known?.yo && letters[vowelLetterIdxs[known.index]] === 'е') letters[vowelLetterIdxs[known.index]] = 'ё';
  let stressedLetterIdx = -1;

  if (nSyll > 0) {
    // 'ё' is always stressed if no explicit mark overrides it
    const yoIdx = letters.indexOf('ё');
    if (mark >= 0 && RU_VOWELS.includes(letters[mark])) {
      stressedLetterIdx = mark;
    } else if (yoIdx >= 0) {
      stressedLetterIdx = yoIdx;
    } else if (!isLatin && Object.hasOwn(RU_STRESS_DICT, spelling)) {
      const k = Math.min(nSyll - 1, RU_STRESS_DICT[spelling]);
      stressedLetterIdx = vowelLetterIdxs[k];
    } else if (isFunc) {
      stressedLetterIdx = -1;
    } else if (known) {
      stressedLetterIdx = vowelLetterIdxs[known.index];
    } else {
      const sk = isLatin ? -1 : ruSuffixStress(spelling, nSyll);
      const k = sk >= 0 ? Math.min(nSyll - 1, sk) : (nSyll <= 2 ? 0 : nSyll - 2);
      stressedLetterIdx = vowelLetterIdxs[k];
    }
  }

  // Detect morphological genitive -ого/-его -> -ово/-ево
  const genitiveVAt = (() => {
    if (isLatin || spelling.length < 3) return -1;
    if (RU_GENITIVE_V_EXCEPTIONS.has(spelling)) return letters.lastIndexOf('г');
    if (!RU_NON_GENITIVE_OGO.has(spelling) && /(?:о|е)го$/u.test(spelling) && spelling.length >= 5) {
      return letters.lastIndexOf('г');
    }
    return -1;
  })();

  const out: Segment[] = [];
  let hardSignPending = false;
  let softSignPending = false;

  for (let i = 0; i < letters.length; i++) {
    let ch = letters[i];
    const s = src[i];

    if (APOSTROPHES.includes(ch) || ch === 'ъ') {
      hardSignPending = true;
      softSignPending = false;
      continue;
    }
    if (ch === 'ь') {
      const prev = out[out.length - 1];
      if (prev && !prev.isVowel && !RU_ALWAYS_HARD.has(prev.key || '')) {
        prev.soft = true;
        prev.durMul *= 1.07;
      }
      softSignPending = true;
      hardSignPending = false;
      continue;
    }

    // Silent cluster simplifications: стн -> сн, здн -> зн, лнц -> нц, рдц -> рц, вств -> ств
    const next1 = letters[i + 1] || '', next2 = letters[i + 2] || '';
    const prev1 = letters[i - 1] || '';
    if ((ch === 'т' && prev1 === 'с' && next1 === 'н') ||
        (ch === 'д' && prev1 === 'з' && next1 === 'н') ||
        (ch === 'л' && prev1 === 'о' && next1 === 'н' && next2 === 'ц') ||
        (ch === 'д' && prev1 === 'р' && next1 === 'ц') ||
        (ch === 'в' && prev1 === 'а' && next1 === 'с' && next2 === 'т' && letters[i + 3] === 'в')) {
      continue;
    }

    // что / чтобы / ничто -> што
    if (ch === 'ч' && next1 === 'т' && (spelling === 'что' || spelling === 'чтобы' || spelling === 'ничто')) {
      out.push(mkRuPh('ш', s, { li: i }));
      hardSignPending = softSignPending = false;
      continue;
    }

    // чн -> шн (конечно, скучно, ...)
    if (ch === 'ч' && next1 === 'н' && RU_CHN_TO_SHN.has(spelling)) {
      out.push(mkRuPh('ш', s, { li: i }));
      hardSignPending = softSignPending = false;
      continue;
    }

    // чш -> тш [tʂ] (лучший, лучше)
    if (ch === 'ч' && next1 === 'ш') {
      out.push(mkRuPh('т', s, { li: i }));
      hardSignPending = softSignPending = false;
      continue;
    }

    // тся / ться -> цːа
    if ((ch === 'т' && next1 === 'ь' && next2 === 'с' && letters[i + 3] === 'я') ||
        (ch === 'т' && next1 === 'с' && next2 === 'я')) {
      out.push(mkRuPh('ц', s, { li: i, durMul: 1.55, repeatSrc: src.slice(i, i + (next1 === 'ь' ? 3 : 2)) }));
      i += (next1 === 'ь' ? 2 : 1);
      hardSignPending = softSignPending = false;
      continue;
    }

    // сч / зч / жч -> щ [ɕː]
    if ((ch === 'с' || ch === 'з' || ch === 'ж') && next1 === 'ч') {
      out.push(mkRuPh('щ', s, { li: i, soft: true, repeatSrc: [s, src[i + 1]] }));
      i++;
      hardSignPending = softSignPending = false;
      continue;
    }

    // жд in дождь -> жж or жд (normal cluster handles itself cleanly)

    // легкий / мягкий -> лёгкий / мя[х]кий
    if (ch === 'г' && next1 === 'к') {
      out.push(mkRuPh('х', s, { li: i }));
      hardSignPending = softSignPending = false;
      continue;
    }

    // бог -> бох
    if (spelling === 'бог' && i === 2) {
      out.push(mkRuPh('х', s, { li: i }));
      continue;
    }

    // Genitive -ого/-его -> -ово/-ево
    if (i === genitiveVAt) {
      ch = 'в';
    }

    // Iotated vowels: я, ю, е, ё
    if (Object.hasOwn(RU_IOT_MAP, ch)) {
      const prev = out[out.length - 1];
      const stretchSame = prev && prev.isVowel && prev.char === ch && (isSong || next1 === ch || prev1 === ch);
      if (stretchSame) {
        out.push(mkRuPh(prev.key || RU_IOT_MAP[ch], s, {
          char: ch,
          li: i,
          isStressed: i === stressedLetterIdx
        }));
        hardSignPending = softSignPending = false;
        continue;
      }
      const hasPreCons = prev && !prev.isVowel && prev.key !== 'й';
      const afterHardSibilant = hasPreCons && RU_ALWAYS_HARD.has(prev.key || '');
      const insertGlide = !hasPreCons || hardSignPending || softSignPending;

      if (insertGlide) {
        const av = ch === 'ю' ? 0.40 : 0.34;
        const dur0 = ch === 'ю' ? 0.080 : 0.070;
        out.push(mkRuPh('й', s, { av, dur0, li: i, iotGlide: true }));
      } else if (!afterHardSibilant) {
        prev.soft = true;
      }

      const targetBase = afterHardSibilant && ch === 'е' ? 'э' : RU_IOT_MAP[ch];
      out.push(mkRuPh(targetBase, s, {
        char: ch,
        li: i,
        iotation: insertGlide ? 'glide' : (afterHardSibilant ? undefined : 'soft'),
        isStressed: i === stressedLetterIdx
      }));
      hardSignPending = softSignPending = false;
      continue;
    }

    // 'и' after hard sibilants ж, ш, ц -> 'ы', or after ь -> 'й'+'и' (воробьи, листья)
    if (ch === 'и') {
      const prev = out[out.length - 1];
      const hasPreCons = prev && !prev.isVowel && prev.key !== 'й';
      if (softSignPending && hasPreCons) {
        out.push(mkRuPh('й', s, { av: 0.30, dur0: 0.055, li: i, iotGlide: true }));
      }
      if (hasPreCons && RU_ALWAYS_HARD.has(prev.key || '')) {
        out.push(mkRuPh('ы', s, { char: 'и', li: i, isStressed: i === stressedLetterIdx }));
      } else {
        if (hasPreCons && !softSignPending && !hardSignPending) prev.soft = true;
        out.push(mkRuPh('и', s, { char: 'и', li: i, isStressed: i === stressedLetterIdx }));
      }
      hardSignPending = softSignPending = false;
      continue;
    }

    // Plain vowels: а, о, у, э, ы
    if (RU_VOWELS.includes(ch)) {
      const prev = out[out.length - 1];
      if (prev && (prev.key === 'ч' || prev.key === 'щ')) prev.soft = true;
      out.push(mkRuPh(ch, s, { char: ch, li: i, isStressed: i === stressedLetterIdx }));
      hardSignPending = softSignPending = false;
      continue;
    }

    // Consonants
    if (RU_PHONEMES[ch]) {
      const soft = RU_ALWAYS_SOFT.has(ch);
      out.push(mkRuPh(ch, s, { li: i, soft }));
      hardSignPending = softSignPending = false;
    }
  }

  if (!out.length) return out;

  // Enforce always-hard / always-soft invariant
  for (const seg of out) {
    if (seg.isVowel) continue;
    if (RU_ALWAYS_HARD.has(seg.key || '')) seg.soft = false;
    if (RU_ALWAYS_SOFT.has(seg.key || '')) seg.soft = true;
  }

  // Collapse geminate consonants (e.g., ванна, группа, класс, ссора)
  if (!isLatin) {
    let write = 0;
    for (const current of out) {
      const previous = out[write - 1];
      if (previous && !current.isVowel && previous.key === current.key
        && (previous.li ?? -1) + (previous.letterWidth || 1) === current.li) {
        previous.soft ||= current.soft;
        previous.durMul = Math.min(1.95, previous.durMul + 0.60);
        previous.repeatSrc ||= [previous.srcIdx];
        if (current.repeatSrc) previous.repeatSrc.push(...current.repeatSrc);
        else previous.repeatSrc.push(current.srcIdx);
        previous.letterWidth = (current.li ?? 0) - (previous.li ?? 0) + (current.letterWidth || 1);
      } else {
        if ((current.key?.length ?? 0) === 2) current.letterWidth = 2;
        out[write++] = current;
      }
    }
    out.length = write;

    // Collapse sustained identical vowels (2+ in singing like "Ааа", 3+ in speech like "Дааа!")
    const collapsed: Segment[] = [];
    for (let i = 0; i < out.length; ) {
      const cur = out[i];
      if (!cur.isVowel) {
        collapsed.push(cur);
        i++;
        continue;
      }
      let j = i + 1;
      while (j < out.length && out[j].isVowel && out[j].key === cur.key
        && (out[j - 1].li ?? -1) + (out[j - 1].letterWidth || 1) === out[j].li) {
        j++;
      }
      const runLen = j - i;
      if ((isSong && runLen >= 2) || runLen >= 3) {
        cur.durMul = isSong ? Math.min(3.4, cur.durMul + 0.58 * (runLen - 1)) : cur.durMul * drawnFactor(runLen);
        cur.repeatSrc = out.slice(i, j).map(s => s.srcIdx);
        cur.letterWidth = ((out[j - 1].li ?? cur.li ?? 0) - (cur.li ?? 0)) + 1;
        cur.isStressed = out.slice(i, j).some(s => s.isStressed) || (!isSong && runLen >= 3);
        collapsed.push(cur);
        i = j;
      } else {
        collapsed.push(cur);
        i++;
      }
    }
    out.length = 0;
    out.push(...collapsed);
  }

  // Regressive assimilation for voicing & devoicing inside word
  for (let k = out.length - 2; k >= 0; k--) {
    const a = out[k], b = out[k + 1];
    if (a.isVowel || b.isVowel || !a.key || !b.key) continue;
    let nk: string | null = null;
    if (RU_DEVOICING_TARGET.has(a.key) && RU_VOICELESS_OBS.has(b.key)) {
      nk = RU_DEVOICE[a.key] || null;
    } else if (RU_VOICELESS_OBS.has(a.key) && RU_VOICING_TRIGGER.has(b.key)) {
      nk = RU_VOICE[a.key] || null;
    }
    if (nk) {
      out[k] = mkRuPh(nk, a.srcIdx, { char: a.char, soft: a.soft && !RU_ALWAYS_HARD.has(nk), durMul: a.durMul, li: a.li, repeatSrc: a.repeatSrc });
    }
    // Regressive palatalization in dental clusters (e.g., зн', сн', ст', зд', нт')
    if (b.soft && ['с', 'з', 'т', 'д', 'н'].includes(a.key) && ['т', 'д', 'н', 'с', 'з', 'ч', 'щ', 'л'].includes(b.key)) {
      a.soft = true;
    }
  }

  // Word-final obstruent devoicing (e.g., го́род -> т, друг -> к, хлеб -> п, любовь -> ф')
  for (let k = out.length - 1; k >= 0; k--) {
    const seg = out[k];
    if (seg.isVowel || !seg.key) break;
    if (['м', 'н', 'л', 'р', 'й'].includes(seg.key)) break;
    const devoiced = RU_DEVOICE[seg.key];
    if (devoiced) {
      out[k] = mkRuPh(devoiced, seg.srcIdx, {
        char: seg.char,
        soft: seg.soft && !RU_ALWAYS_HARD.has(devoiced),
        durMul: seg.durMul,
        li: seg.li,
        repeatSrc: seg.repeatSrc
      });
    } else if (!RU_VOICELESS_OBS.has(seg.key)) {
      break;
    }
  }

  // Vowel Reduction (Аканье / Иканье) based on distance from stressed vowel!
  const vIndices: number[] = [];
  out.forEach((p, idx) => { if (p.isVowel) vIndices.push(idx); });
  let stressedSlot = vIndices.findIndex(idx => out[idx].isStressed);
  if (stressedSlot < 0 && !isFunc && vIndices.length > 0) stressedSlot = 0;

  for (let slot = 0; slot < vIndices.length; slot++) {
    const vIdx = vIndices[slot];
    const v = out[vIdx];
    const prev = vIdx > 0 ? out[vIdx - 1] : null;
    const prevHardSib = !!(prev && RU_ALWAYS_HARD.has(prev.key || ''));
    const prevSoft = !!(prev && (prev.soft || prev.key === 'й' || RU_ALWAYS_SOFT.has(prev.key || '')));
    const key = v.key || 'а';

    if (slot === stressedSlot) {
      v.isStressed = true;
      continue;
    }

    const dist = stressedSlot >= 0 ? stressedSlot - slot : 99; // dist === 1 -> 1st pretonic
    const isInitial = vIdx === 0;
    let reducedKey: string | null = null;

    if (key === 'о' || key === 'а') {
      if (prevSoft && key === 'а' && dist > 0) {
        reducedKey = dist === 1 ? 'ɪ' : (isSong ? 'ɐ' : 'ə');
      } else if (isSong) {
        // In singing, avoid muffled dead schwa [ə] on sustained/melodic notes while preserving authentic akanie/ikanie
        if (prevSoft && key === 'а' && prev?.key !== 'й') {
          reducedKey = 'ɪ';
        } else {
          reducedKey = 'ɐ';
        }
      } else if (prevHardSib && key === 'а' && dist !== 1) {
        reducedKey = 'ə';
      } else if (dist === 1 || isInitial) {
        reducedKey = 'ɐ'; // First pretonic or word-initial: distinct Russian [ɐ]
      } else {
        reducedKey = 'ə'; // 2+ pretonic or post-tonic: schwa [ə]
      }
    } else if (key === 'е' || key === 'э') {
      if (prevHardSib || key === 'э') {
        reducedKey = dist === 1 ? 'ы' : (isSong ? 'ɛ' : 'ə');
      } else if (vIdx === out.length - 1 && dist < 0) {
        reducedKey = 'ɛ'; // Final unstressed -е after soft consonant (по́лке, реке/мо́ре, ко́мнате) -> front [e̽], NOT schwa
      } else {
        reducedKey = 'ɪ'; // Иканье: [ɪ]
      }
    } else if (key === 'и') {
      reducedKey = isSong ? 'и' : 'ɪ';
    }

    if (reducedKey && reducedKey !== key) {
      out[vIdx] = mkRuPh(reducedKey, v.srcIdx, {
        char: v.char,
        li: v.li,
        durMul: v.durMul,
        iotation: v.iotation,
        isStressed: false,
        isPretonic: dist === 1
      });
    } else if (dist === 1) {
      v.isPretonic = true;
    }
  }

  const w: WordMeta = { text: spelling, isFunc, isLatin, focus: tk.focus, nSyll, lang: 'ru' };
  out.forEach(p => { p.w = w; });
  out[0].wordInitial = true;
  out[out.length - 1].wordFinal = true;
  return out;
}

export function ruTextToSegments(rawText: string, options: { isSong?: boolean } = {}): Segment[] {
  const isSong = Boolean(options.isSong);
  const raw = Array.from(rawText);
  const focused = focusStarts(rawText);
  const humJoiners = new Set<number>();
  const RU_REACTION_JOINER = '(?:' + REACTION_JOINER_SRC + '|' + /(?:ы+(?:[-‑–]ы+)+|э+(?:[-‑–]э+)+|о+й[-‑–]ё+й(?:[-‑–]ё+й)*|э+-?г+е+(?:[-‑–]г+е+)*[-‑–]?й?|и+(?:[-‑–]х[и]+)+|х[еэ](?:[-‑–]х[еэ])+)/.source + ')';
  for (const match of rawText.matchAll(new RegExp(/(?<![\p{L}\p{M}])/u.source + RU_REACTION_JOINER + /(?![\p{L}\p{M}])/u.source, 'giu'))) {
    for (let i = 0; i < match[0].length; i++) {
      if ('-‑–'.includes(match[0][i])) humJoiners.add((match.index ?? 0) + i);
    }
  }

  const isLetter = (c: string) => /\p{L}/u.test(c);
  const isApos = (c: string) => APOSTROPHES.includes(c);
  const tokens: RawToken[] = [];
  let cur: RawToken | null = null;
  const flush = () => { if (cur) { tokens.push(cur); cur = null; } };
  const HYPH_ORD_RE = /^(?:й|ый|ой|ий|ая|яя|ое|ее|ую|юю|ые|ие|ых|их|ыми|ими|ого|его|го|ому|ему|му|ым|им|ом|ем|ей|ти|ми|тью|а|я|е|и|ю|м|х)$/iu;
  const BARE_ORD_RE = /^(?:й|ый|ой|ий|ая|яя|ое|ее|ую|юю|ые|ие|ых|их|ыми|ими|ого|его|го|ому|ему|му|ти|тью)$/iu;

  for (let k = 0, offset = 0; k < raw.length; ) {
    const ch = raw[k];
    if (humJoiners.has(offset)) {
      offset += ch.length;
      k++;
      continue;
    }
    if (isApos(ch) && cur && k + 1 < raw.length && isLetter(raw[k + 1])) {
      cur.letters!.push("'");
      (cur.src as number[]).push(k);
      offset += ch.length;
      k++;
    } else if (isLetter(ch) && !isApos(ch)) {
      if (!cur) cur = { type: 'word', letters: [], src: [], mark: -1, focus: focused.has(offset) };
      cur.letters!.push(ch);
      (cur.src as number[]).push(k);
      offset += ch.length;
      k++;
    } else if (isStressMark(ch)) {
      const vowel = cur?.letters?.at(-1);
      if (vowel && RU_VOWELS.includes(vowel.toLowerCase())) cur!.mark = cur!.letters!.length - 1;
      offset += ch.length;
      k++;
    } else if (/\d/.test(ch)) {
      flush();
      const startK = k;
      const startOff = offset;
      let intPart = '';
      while (k < raw.length && /\d/.test(raw[k])) {
        intPart += raw[k];
        offset += raw[k].length;
        k++;
      }
      let decPart: string | undefined;
      if (k + 1 < raw.length && (raw[k] === '.' || raw[k] === ',') && /\d/.test(raw[k + 1])) {
        let peek = k + 1;
        while (peek < raw.length && /\d/.test(raw[peek])) peek++;
        if (!(peek + 1 < raw.length && raw[peek] === '.' && /\d/.test(raw[peek + 1]))) {
          offset += raw[k].length;
          k++;
          decPart = '';
          while (k < raw.length && /\d/.test(raw[k])) {
            decPart += raw[k];
            offset += raw[k].length;
            k++;
          }
        }
      }
      let suffix: string | undefined;
      if (decPart === undefined && k < raw.length) {
        const hasHyphen = raw[k] === '-' || raw[k] === '‑' || raw[k] === '–';
        let sk = hasHyphen ? k + 1 : k;
        let soff = hasHyphen ? offset + raw[k].length : offset;
        let sfx = '';
        while (sk < raw.length && (isLetter(raw[sk]) || isStressMark(raw[sk]))) {
          if (!isStressMark(raw[sk])) sfx += raw[sk];
          soff += raw[sk].length;
          sk++;
        }
        const re = hasHyphen ? HYPH_ORD_RE : BARE_ORD_RE;
        if (sfx && re.test(sfx) && (sk >= raw.length || !/\d/.test(raw[sk]))) {
          suffix = sfx;
          k = sk;
          offset = soff;
        }
      }
      tokens.push({
        type: 'num',
        intPart,
        decPart,
        suffix,
        srcFrom: startK,
        srcTo: k - 1,
        focus: focused.has(startOff)
      });
    } else if (ch === '-' || ch === '–' || ch === '—') {
      const joiner = cur && raw[k + 1] && isLetter(raw[k + 1]) && (cur.letters?.length ?? 0) > 0;
      flush();
      if (!joiner) tokens.push({ type: 'punct', ch: ',', src: k });
      offset += ch.length;
      k++;
    } else if (/\s/.test(ch)) {
      flush();
      if (ch === '\n') tokens.push({ type: 'punct', ch: '.', src: k });
      offset += ch.length;
      k++;
    } else if ('.,!?;:…'.includes(ch)) {
      flush();
      tokens.push({ type: 'punct', ch, src: k });
      offset += ch.length;
      k++;
    } else {
      flush();
      offset += ch.length;
      k++;
    }
  }
  flush();

  // Resolve numeric tokens into properly declined & stressed Russian words before clitic assimilation
  const resolvedTokens: RawToken[] = [];
  const RU_CONJ = new Set(['и', 'да', 'или', 'до', 'по']);
  let prevWord: string | undefined;
  let prevWord2: string | undefined;
  let prevNumCase: NumCase | undefined;

  for (let i = 0; i < tokens.length; i++) {
    const tk = tokens[i];
    if (tk.type === 'punct') {
      resolvedTokens.push(tk);
      prevWord = undefined;
      prevWord2 = undefined;
      prevNumCase = undefined;
      continue;
    }
    if (tk.type === 'word') {
      resolvedTokens.push(tk);
      const wStr = tk.letters!.join('').toLowerCase();
      prevWord2 = prevWord;
      prevWord = wStr;
      if (!RU_CONJ.has(wStr)) prevNumCase = undefined;
      continue;
    }
    const nextTk = tokens[i + 1];
    const nextWord = nextTk?.type === 'word' ? nextTk.letters!.join('').toLowerCase() : undefined;
    const prevIsConj = Boolean(prevWord && (prevWord === 'и' || prevWord === 'или' || prevWord === 'да'));
    const res = resolveNumberToken({
      intPart: tk.intPart!,
      decPart: tk.decPart,
      suffix: tk.suffix,
      prevWord,
      prevWord2,
      prevIsConjunction: prevIsConj,
      prevNumCase,
      nextWord,
      lang: 'ru'
    });
    const spanFrom = tk.srcFrom ?? 0;
    const spanLen = Math.max(1, (tk.srcTo ?? spanFrom) - spanFrom + 1);
    res.words.forEach((word, wIdx) => {
      const { letters, mark } = splitAccentedWord(word);
      const mappedSrcIdx = spanFrom + Math.min(spanLen - 1, Math.floor((wIdx * spanLen) / res.words.length));
      resolvedTokens.push({
        type: 'word',
        letters,
        src: letters.map(() => mappedSrcIdx),
        mark,
        focus: tk.focus && wIdx === 0
      });
    });
    prevWord2 = prevWord;
    prevWord = res.words[res.words.length - 1]?.toLowerCase() ?? tk.intPart;
    prevNumCase = res.resolvedCase;
  }

  // First build word segments per word token, then apply Russian preposition clitic assimilation across gap
  const wordSegGroups: Array<{ kind: 'word'; phs: Segment[] } | { kind: 'punct'; ch: string; src: number }> = [];
  for (let idx = 0; idx < resolvedTokens.length; idx++) {
    const tk = resolvedTokens[idx];
    if (tk.type === 'word') {
      const nextTk = resolvedTokens[idx + 1];
      const allowCtx = nextTk?.type === 'punct' && '!?…'.includes(nextTk.ch || '');
      const before = resolvedTokens[idx - 1]?.letters?.join('').toLowerCase();
      const phs = ruWordToSegments(tk, allowCtx, isSong, before);
      if (phs.length) wordSegGroups.push({ kind: 'word', phs });
    } else {
      wordSegGroups.push({ kind: 'punct', ch: tk.ch!, src: tk.src as number });
    }
  }

  // Clitic preposition voicing/devoicing across word boundary (e.g., в комнате -> ф, с другом -> з, в реке -> в)
  const RU_SONORANT_OR_V = new Set(['м', 'н', 'л', 'р', 'й', 'в']);
  for (let g = 0; g < wordSegGroups.length - 1; g++) {
    const a = wordSegGroups[g], b = wordSegGroups[g + 1];
    if (a.kind !== 'word' || b.kind !== 'word') continue;
    const wText = a.phs[0].w?.text || '';
    if (!RU_FUNC_WORDS.has(wText)) continue;
    const lastA = a.phs[a.phs.length - 1];
    const firstB = b.phs[0];
    if (lastA.isVowel || !lastA.key || !firstB.key) continue;

    if (!firstB.isVowel && RU_VOICELESS_OBS.has(lastA.key) && RU_VOICING_TRIGGER.has(firstB.key)) {
      const voiced = RU_VOICE[lastA.key];
      if (voiced) {
        a.phs[a.phs.length - 1] = mkRuPh(voiced, lastA.srcIdx, {
          char: lastA.char, soft: lastA.soft && !RU_ALWAYS_HARD.has(voiced), durMul: lastA.durMul, li: lastA.li, w: lastA.w, wordInitial: lastA.wordInitial, wordFinal: lastA.wordFinal
        });
      }
    } else if (!firstB.isVowel && RU_DEVOICING_TARGET.has(lastA.key) && RU_VOICELESS_OBS.has(firstB.key)) {
      const dev = RU_DEVOICE[lastA.key];
      if (dev) {
        a.phs[a.phs.length - 1] = mkRuPh(dev, lastA.srcIdx, {
          char: lastA.char, soft: lastA.soft && !RU_ALWAYS_HARD.has(dev), durMul: lastA.durMul, li: lastA.li, w: lastA.w, wordInitial: lastA.wordInitial, wordFinal: lastA.wordFinal
        });
      }
    } else if ((wText === 'в' || wText === 'без' || wText === 'из' || wText === 'над' || wText === 'под' || wText === 'об')
      && (firstB.isVowel || RU_SONORANT_OR_V.has(firstB.key))) {
      // Restore original voiced consonant before vowel or sonorant (was devoiced as word-final!)
      const origChar = wText[wText.length - 1];
      if (RU_PHONEMES[origChar] && lastA.key !== origChar) {
        a.phs[a.phs.length - 1] = mkRuPh(origChar, lastA.srcIdx, {
          char: lastA.char, soft: lastA.soft, durMul: lastA.durMul, li: lastA.li, w: lastA.w, wordInitial: lastA.wordInitial, wordFinal: lastA.wordFinal
        });
      }
    }
  }

  const segs: Segment[] = [];
  let pending: { chars: string; src: number } | null = null;
  let prevWasWord = false, prevFunc = false;

  const flushPunct = () => {
    if (!pending) return;
    const s = pending.chars;
    let kind = 'comma';
    if (s.includes('?') && s.includes('!')) kind = 'surprised_question';
    else if (s.includes('?')) kind = 'question';
    else if ((s.match(/!/g) || []).length >= 2) kind = 'excl_strong';
    else if (s.includes('!')) kind = 'excl';
    else if (s.includes('…') || (s.match(/\./g) || []).length >= 3) kind = 'ellipsis';
    else if (s.includes('.')) kind = 'period';
    if (segs.length && segs[segs.length - 1].type !== 'pause') {
      segs.push({ type: 'pause', kind, shout: (s.match(/!/g) || []).length >= 2, char: s[0], srcIdx: pending.src, dur: 0, durMul: 1, t0: 0, t1: 0 });
    }
    pending = null;
  };

  for (const item of wordSegGroups) {
    if (item.kind === 'word') {
      flushPunct();
      if (prevWasWord) segs.push({ type: 'gap', char: ' ', srcIdx: item.phs[0].srcIdx, func: prevFunc || item.phs[0].w?.isFunc, dur: 0, durMul: 1, t0: 0, t1: 0 });
      segs.push(...item.phs);
      prevWasWord = true;
      prevFunc = !!item.phs[0].w?.isFunc;
    } else {
      if (!pending) pending = { chars: '', src: item.src };
      pending.chars += item.ch;
      prevWasWord = false;
    }
  }
  flushPunct();
  if (segs.length && segs[segs.length - 1].type !== 'pause') {
    segs.push({ type: 'pause', kind: 'period', implicit: true, char: '.', srcIdx: raw.length - 1, dur: 0, durMul: 1, t0: 0, t1: 0 });
  }

  // If a phrase has only function words ("Да!", "Нет?"), stress the last one
  let start = 0;
  for (let i = 0; i < segs.length; i++) {
    if (segs[i].type !== 'pause') continue;
    const chunk = segs.slice(start, i).filter(s => s.type === 'ph');
    if (chunk.length && chunk.every(s => s.w?.isFunc)) {
      const w = chunk[chunk.length - 1].w!;
      w.isFunc = false;
      const vs = chunk.filter(s => s.w === w && s.isVowel);
      if (vs.length && !vs.some(s => s.isStressed)) vs[vs.length - 1].isStressed = true;
    }
    start = i + 1;
  }
  return segs;
}
