import type { Lang } from '../../i18n/i18n';
import type { MoodReason, QuarrelCause } from '../cognition/Temper';
import { Intent, type DialogueAct } from './DialogueProtocol';
import type { TalkSubject, TalkTheme, TalkTone } from './SmallTalk';
import { ukNameForm } from './UkrainianMorphology';

/** Up to three wordings of the same thing; DialogueAct.phrasing goes through them in turn. */
type Lines = readonly string[];
type PerJob = readonly [Lines, Lines, Lines, Lines, Lines];

/**
 * Placeholders: {who} the person talked about, {of} / {with} / {whom} its Ukrainian case forms, {job} a job.
 * First-person Ukrainian lines avoid the past tense and adjectives that would need the speaker's gender.
 */
interface TalkSet {
  jobs: readonly string[];
  favorite: PerJob;
  dislike: PerJob;
  themes: Record<Exclude<TalkTheme, 'favorite' | 'dislike' | 'morning' | 'evening' | 'story' | 'moody'>, Lines>;
  early: { morning: Lines; evening: Lines };
  late: { morning: Lines; evening: Lines };
  toPlayer: { promise: Lines; gift: Lines };
  moody: Record<MoodReason, Lines>;
  stories: readonly (readonly [setup: string, end: string])[];
  replies: Partial<Record<TalkTheme, Partial<Record<TalkTone, Lines>>>>;
  reproach: Record<QuarrelCause, Lines>;
  snap: Record<QuarrelCause, Lines>;
  /** Used where the person's name is unknown. */
  nameless: { friend: string; quarrel: string };
  acts: Partial<Record<Intent, Lines>>;
  /** Refusals and greetings that depend on how things stand between the two. */
  noQuarrel: Lines;
  noMood: Lines;
  friendInvite: Lines;
  friendAgree: Lines;
  /** Giving in to a reproach on the spot, and making up after a real quarrel. */
  giveIn: Lines;
  makeUp: Lines;
  bye: Lines;
  peace: Lines;
  whim: { job: Lines; company: Lines };
  outing: { fire: Lines; water: Lines };
}

const uk: TalkSet = {
  jobs: ['поливати грядки', 'збирати врожай', 'сіяти', 'рубати дерева', 'добувати камінь'],
  favorite: [
    ['Найбільше люблю поливати грядки. Вода дзюрчить, і на душі спокійно.', 'Дай мені лійку, і я цілий день усміхаюся.', 'Коли поливаєш, чути, як земля п’є. Гарно ж!'],
    ['Найкраще за все збирати врожай. Повний кошик, повне щастя!', 'Люблю, коли врожаю стільки, що ледь несеш.', 'Зірвеш стиглий помідор, і день уже вдався.'],
    ['Люблю сіяти. Кладеш насінинку, а вона потім дивує.', 'Сіяти — це моє. Наче пишеш листа літу.', 'Щоразу, як щось сходить, радію, мов уперше.'],
    ['Рубати дерева — це моє! Гуп, гуп, і клопотів як не було.', 'Люблю запах свіжої деревини. Кращого немає.', 'Сокира в руках, і настрій одразу бойовий.'],
    ['Камінь упертий. Але я теж не здаюся, і це мені подобається!', 'Люблю добувати камінь. Нікого поруч, тільки я і кирка.', 'Кожен камінь — це загадка. Ніколи не знаєш, де трісне.'],
  ],
  dislike: [
    ['Чесно? Поливати грядки мені набридло. Лійка щоразу важча.', 'Знову та лійка! У мене рукави ніколи не сохнуть.', 'Поливаєш, поливаєш, а земля все одно суха.'],
    ['Збирати врожай — не моє. Спина потім скаржиться до ночі.', 'Нагнися, зірви, неси. І так без кінця!', 'Від тих кошиків у мене вже руки до землі.'],
    ['Сіяти для мене мука. Насінини дрібні, а терпіння ще менше.', 'Рядочки, ямки, рядочки. Я від цього засинаю.', 'Знову сіяти? Краще вже камінь носити!'],
    ['Не люблю рубати дерева. Руки гудуть, і дерево шкода.', 'Після сокири навіть ложку важко тримати.', 'Гупаєш цілий день, а потім тріски в кишенях.'],
    ['Терпіти не можу добувати камінь. Пил усюди, навіть у снах.', 'Гепаєш, гепаєш, а каменю на жменьку.', 'Та кирка мене колись доконає!'],
  ],
  themes: {
    mastery: ['Помічаєш? {Job} у мене виходить дедалі швидше.', 'Колись {job} було важко. А тепер руки самі все пам’ятають.', 'Ще трохи, і мене зватимуть майстром!'],
    friend: ['{With} будь-яка робота — розвага.', 'Коли сумно, я йду до {of}. Допомагає краще за сон.', '{Who} мене розуміє з півслова. Такі люди на вагу золота.'],
    quarrel: ['Ми {with} посварилися. Ходжу тепер і серджуся.', 'Не питай мене про {whom}. Ми не розмовляємо!', 'Сварка {with} ніяк не йде з голови. Мабуть, і моя провина там є.'],
    promise: ['Мені обіцяли яблуко. Досі чекаю, і вже не дуже вірю.', 'Обіцяти всі вміють. А яблука як не було, так і немає!', 'Ніколи не вір обіцянкам на голодний шлунок.'],
    gift: ['А мене пригостили яблуком. Просто так!', 'Знаєш, як приємно, коли про тебе думають? Мені яблуко принесли!', 'Наш фермер — добра душа. Яблуком мене пригощає!'],
    rain: ['Оце ллє! Грядки радіють, а я не дуже.', 'Люблю, як дощ стукає по даху. Одразу ніхто нікуди не поспішає.', 'Під таким дощем весело тільки жабам.'],
    winter: ['Холодно сьогодні. Ніс уже не мій.', 'Взимку на фермі так тихо, що чути власні думки.', 'Мрію про гарячий чай і товсті шкарпетки.'],
    fire: ['Гарно біля вогню. Ніхто нікуди не жене.', 'Дивлюся на вогонь, і всі образи здаються дрібними.', 'Сюди б ще печеної картоплі, і був би найкращий вечір.'],
    water: ['Послухай воду. Вона ніколи ні з ким не свариться.', 'Тут біля води думки самі розкладаються по місцях.', 'Як довго дивитися на воду, побачиш рибу. Або заснеш.'],
  },
  early: {
    morning: ['Люблю світанок. Поки всі сплять, уся ферма моя!', 'Хто рано встає, той перший бачить, що робота нікуди не втекла.', 'Зранку повітря таке, хоч ложкою їж.'],
    evening: ['Ще тільки вечір, а я вже позіхаю.', 'Мені б уже під ковдру. Завтра вставати раніше за всіх.', 'Не розумію, як можна так пізно не спати.'],
  },
  late: {
    morning: ['Ранок — це не моє. До обіду мене краще не чіпати.', 'І хто придумав вставати так рано? Маю до нього розмову.', 'Очі вже відкриті, а я ще сплю.'],
    evening: ['Усі вже позіхають, а в мене тільки настрій з’явився!', 'Вечір — це мій час. Тихо, і ніхто не командує.', 'Спати? Зараз же починається найцікавіше!'],
  },
  toPlayer: {
    promise: ['Пам’ятаєш обіцяне яблуко? Я пам’ятаю. Його так і не було.', 'Я на тебе серджуся. Де моє обіцяне яблуко?', 'Обіцянки треба тримати. Я чекаю, а яблука немає!'],
    gift: ['Твоє яблуко тоді дуже виручило. Я такого не забуваю.', 'Знаєш, після твого яблука день одразу став кращим. Дякую ще раз!', 'Я всім розповідаю, яке в тебе добре серце.'],
  },
  moody: {
    quarrel: ['Ми {with} посварилися. Ось і весь мій настрій.', 'Та все через {whom}! Навіть бачитися не хочу.', 'Сварка {with} мене гризе. А зробити перший крок страшно.'],
    promise: ['Мені обіцяли яблуко й забули. Наче я порожнє місце!', 'Сиджу, чекаю, вірю. А воно он як виходить.', 'Важко радіти, коли слова нічого не варті.'],
    hunger: ['На голодний шлунок мене краще не чіпати!', 'Їсти хочу так, що навіть лопата здається смачною.', 'У животі бурчить, от і я бурчу.'],
    tired: ['Ледве ноги тягну. А ще всі чогось хочуть!', 'Сил немає навіть сердитися як слід.', 'Мені б годинку тиші, і знову стану людиною.'],
    job: ['Цілий день {job}! Скільки можна?', 'Знову {job}. А мене хтось питав, чого хочу я?', 'Від цієї роботи в мене вже око сіпається.'],
    rain: ['Мокро, сіро, холодно. Який тут настрій?', 'Цей дощ ллє просто мені в душу.', 'Чоботи мокрі, шкарпетки мокрі, і я весь день злюся.'],
    lonely: ['Ніхто до мене не заходить. Наче мене й немає.', 'Навколо стільки людей, а поговорити ні з ким.', 'Нудно. Хоч із жабами дружи!'],
    none: ['Не знаю чому, але сьогодні все дратує!', 'Від самого ранку все йде шкереберть.', 'Не чіпайте мене. Просто такий день.'],
  },
  stories: [
    ['Поливаю грядку, а за спиною хтось хлюпає. Обертаюся — нікого!', 'А то жаба ходить слідом і купається в калюжах. Тепер поливаємо вдвох.'],
    ['Несу найбільший кошик, пишаюся собою на всю ферму.', 'А там дірка. Озираюся, а за мною доріжка з помідорів!'],
    ['Сію якось рівненько, рядочок до рядочка.', 'Озираюся, а за мною йде качка й снідає. Довелося починати спочатку.'],
    ['Замахуюся сокирою, а на гілці сидить чайка й дивиться з докором.', 'Довелося перепросити й шукати інше дерево.'],
    ['Б’ю той камінь годину, другу, а він хоч би тріснув!', 'Сідаю перепочити, і він розколюється сам. Отакий характер!'],
    ['Ховаю якось яблуко на вечір у дуже надійне місце.', 'Таке надійне, що я й досі його шукаю!'],
    ['Закидаю вудку, і так смикає, що ледь стою на ногах!', 'Тягну, тягну, а то старий чобіт. Зате мій розмір!'],
    ['Виходжу зранку, а біля грядок сидить заєць і дивиться просто на мене.', 'Граємо в мовчанку хвилин п’ять. Заєць перемагає!'],
    ['Сниться мені, що грядки поливають себе самі. Яке щастя!', 'Прокидаюся, біжу перевіряти. Сухо. А шкода, гарний був сон.'],
    ['Сідаю пообідати на березі, поруч сідає чайка. Така вихована!', 'Відвертаюся на мить, а обіду вже немає. І чайки теж.'],
    ['Жаби біля води щовечора влаштовують концерт.', 'Одного разу підспівую їм. Замовкли й образилися на цілу ніч!'],
    ['Кажуть, вогонь знає відповідь на будь-яке питання.', 'Питаю його про вечерю, а він тільки тріщить. Мабуть, сам голодний.'],
    ['Качки плавають рівненько, одна за одною. Питаю, хто в них головний.', 'Усі разом кажуть: кря! Оце порядок, не те що в нас.'],
    ['Шукаю зранку рукавицю. Перевертаю все догори дриґом!', 'А вона в мене на руці. Тільки нікому не кажи!'],
  ],
  replies: {
    favorite: {
      same: ['О, я теж таке люблю! Наступного разу разом?', 'Оце так! Ми з тобою однакові.', 'Нарешті хтось мене розуміє!'],
      other: ['Серйозно? А я від цього тікаю.', 'От же ж! А для мене це кара.', 'Ну ти даєш! Мене туди й пирогом не заманиш.'],
      neutral: ['Кожному своє. Головне, щоб у радість.', 'Цікаво розповідаєш. Аж спробувати кортить.', 'Буває. А мені аби компанія добра.'],
    },
    dislike: {
      same: ['Ой, як я тебе розумію!', 'Нарешті хтось сказав це вголос!', 'І не кажи. Тікаймо звідси разом!'],
      other: ['Та ти що! Це ж найкраща робота.', 'А я це люблю. Міняймося?', 'Дивно. Мене від неї за вуха не відтягнеш.'],
      neutral: ['Тримайся. Колись і це скінчиться.', 'Буває. Головне, не бурчи на грядки.', 'Хтось же мусить і це робити.'],
    },
    mastery: {
      same: ['Видно руку майстра!', 'Навчиш мене? Тільки без криків.', 'Гляди, не захвали себе!'],
      other: ['Тоді змагаймося! Побачимо, хто швидший.', 'Ого! А в мене теж рука набита.', 'Не хвалися, я ще й не так умію.'],
    },
    friend: {
      same: ['Так, {with} не занудьгуєш.', 'Правда. {Who} — людина з добрим серцем.', 'І мені {with} завжди легко.'],
      other: ['Щось ми {with} ніяк не порозуміємося.', 'Дивно. А мене {who} тільки дратує.', 'Не знаю, що ти там бачиш.'],
      neutral: ['Треба й мені познайомитися ближче.', 'Добре мати такого друга.', 'Приведи якось до вогню, посидимо разом.'],
    },
    quarrel: {
      same: ['Помиріться! {Who} теж, мабуть, переживає.', 'Шкода. Ви ж обоє добрі люди.', 'Не затягуй. Потім важче просити вибачення.'],
      other: ['І правильно. {With} важко говорити.', 'Не дивуюся. Ми теж не дуже ладнаємо.', 'Я на твоєму боці!'],
      neutral: ['Дай собі час. Охолонеш, і поговорите.', 'Ой, не втягуй мене в це.', 'А з чого все почалося? Може, з дрібниці?'],
    },
    promise: { same: ['Прикро. Але, може, ще принесуть.', 'Оце так! А я ще вірю людям.', 'Не мовчи про це. Образу краще сказати вголос.'] },
    gift: { same: ['Оце по-людськи! Аж заздрю.', 'Приємно. Добро завжди повертається.', 'А мені? Я теж люблю яблука!'] },
    moody: {
      same: ['Іди сюди, посидь. Минеться.', 'Хочеш, просто помовчимо разом?', 'Обіймаю тебе. Завтра буде краще.'],
      other: ['Тільки не на мені злість зганяй.', 'Ой, у кожного свої клопоти.', 'Знову бурчиш? Ну бурчи, бурчи.'],
    },
    rain: {
      same: ['Еге ж. Сидіти б зараз у теплі.', 'І не кажи. Я вже скрізь мокну.', 'Скоріше б сонце!'],
      other: ['А мені подобається. Пахне мокрою землею!', 'Зате поливати не треба!', 'Ходімо стрибати по калюжах?'],
    },
    winter: {
      same: ['І не кажи. На мені вже все, що маю.', 'До весни я звідси не вийду.', 'Грітися, тільки грітися!'],
      other: ['Зате як рипить сніг! Краса.', 'Мороз бадьорить. Не бурчи!', 'А по-моєму, саме час для сніжок.'],
    },
    fire: {
      same: ['Посидьмо ще трохи. Справи почекають.', 'Так би й сидіти до ранку.', 'Тут навіть мовчати затишно.'],
      other: ['Тільки рукави бережи!', 'Гарно, але дим чомусь завжди йде на мене.', 'Довго сидіти не вмію. Ноги просяться гуляти.'],
    },
    water: {
      same: ['Правда. Тут навіть мовчати приємно.', 'Цить, рибу злякаєш!', 'От би човна. Попливли б куди очі бачать.'],
      other: ['Мені біля вогню затишніше.', 'Гарно, але сиро. Я до води не дуже.', 'А по-моєму, вода просто мокра.'],
    },
    morning: {
      same: ['От і я така людина!', 'Нарешті хтось живе як я.', 'Точнісінько як у мене.'],
      other: ['А я зовсім навпаки. Ми як день і ніч!', 'Не розумію тебе. Але поважаю.', 'Нам із тобою не можна жити під одним дахом.'],
    },
    evening: {
      same: ['От і я така людина!', 'Нарешті хтось живе як я.', 'Точнісінько як у мене.'],
      other: ['А я зовсім навпаки. Ми як день і ніч!', 'Не розумію тебе. Але поважаю.', 'Нам із тобою не можна жити під одним дахом.'],
    },
    story: {
      curious: ['І що далі?', 'Ну, не тягни!', 'Та ну! А потім?'],
      laugh: ['Ха-ха! Ну ти й вигадаєш!', 'Ой, не можу! Треба всім переказати.', 'Оце історія! Сміятимуся до вечора.'],
      doubt: ['Щось не віриться. Але розповідаєш гарно.', 'Вигадуєш! Ну зізнайся.', 'Та не було такого!'],
    },
  },
  reproach: {
    jealous: ['Це ж моя улюблена робота! Чому ти завжди встигаєш раніше?', 'Знову береш мою роботу! А мені що лишається?'],
    mess: ['Після тебе знову безлад! Невже так важко прибрати?', 'Скільки разів просити? Клади все на місце!'],
    idle: ['Я працюю за двох, а ти все відпочиваєш!', 'Може, хоч раз візьмеш лопату перед тим, як сідати?'],
    noise: ['Від твоїх жартів уже голова болить!', 'Можеш хоч хвилину помовчати?'],
    boss: ['Годі мені вказувати, що робити!', 'Ти мені не начальство. Командуй кимось іншим!'],
    gloom: ['З тобою поговориш, і весь настрій пропадає!', 'Чому ти завжди бачиш тільки погане?'],
    mood: ['Не чіпай мене сьогодні. Усе дратує!', 'Чого ти так дивишся? Займися своїм!'],
  },
  snap: {
    jealous: ['Хто перший прийшов, того й робота!', 'На ній що, твоє ім’я написане?'],
    mess: ['Зате я все знаходжу за хвилину!', 'Тобі треба, ти й прибирай!'],
    idle: ['Відпочивати теж треба вміти!', 'А ти рахуєш мої хвилини? Рахуй свої!'],
    noise: ['А тобі не завадило б хоч раз усміхнутися!', 'Нудно з тобою. Навіть жаби веселіші!'],
    boss: ['Хтось же має думати про порядок!', 'Слухай поради, і всім буде легше!'],
    gloom: ['Ну вибач, що я не свічуся від щастя!', 'Я бачу все як є. А ти літаєш у хмарах!'],
    mood: ['То не треба зриватися на мені!', 'Ого! Іди охолонь, а потім говори.'],
  },
  nameless: { friend: 'Добре, коли поруч є друзі.', quarrel: 'Є в мене тут одна сварка. Ніяк не йде з голови.' },
  acts: {
    [Intent.StormOff]: ['Усе, розмову закінчено!', 'От і поговорили. Бувай!', 'Не хочу більше тебе чути. Іду звідси!'],
    [Intent.CalmDown]: ['Годі вам! Ви ж не вороги.', 'Тихо, тихо. Давайте без крику.', 'Обоє маєте рацію, і обоє гарячкуєте!'],
    [Intent.Grumble]: ['Чого тобі? Я сьогодні не в гуморі.', 'Ох, тільки не зараз.', 'Краще сьогодні мене не чіпай.'],
    [Intent.Cheered]: ['Дякую. Справді полегшало.', 'Ну от, уже усміхаюся.', 'Добре, що ти поруч. Бурчати вже не хочеться.'],
    [Intent.PeaceAccepted]: ['Гадаєш, варто? Добре, піду й перепрошу.', 'Твоя правда. Спробую помиритися.', 'Ох. Ну гаразд, зроблю перший крок.'],
    [Intent.PeaceRefused]: ['Ні! Хай перший крок зробить хтось інший.', 'Не сьогодні. Я ще серджуся.', 'Миритися? Після такого? Ні!'],
    [Intent.SorryAccepted]: ['Гаразд, вибачаю. Але я пам’ятаю!', 'Добре вже. Не вмію довго сердитися.', 'Дякую, що визнаєш. Мені вже легше.'],
    [Intent.SorryDoubted]: ['Слова, слова. Повірю, коли побачу яблуко.', 'Знову обіцянки? Ні, спершу яблуко.', 'Мені ще прикро. Дай трохи часу.'],
    [Intent.WhimThanks]: ['Ура! Ти найкраща людина на фермі!', 'Оце розмова! Уже біжу.', 'Дякую! Побачиш, як усе закипить.'],
    [Intent.WhimSulk]: ['Ну й добре. Працюватиму з кислим обличчям!', 'Отак завжди. Ніхто мене не розуміє.', 'Гаразд. Але я ображаюся!'],
    [Intent.OutingDeclined]: ['Зараз не вийде. Може, пізніше?', 'Іншим разом. Маю тут клопіт.', 'Хочеться, але не зараз.'],
  },
  noQuarrel: ['Не хочу зараз із тобою говорити.', 'Ми ще не помирилися!', 'Ні. Я досі серджуся.'],
  noMood: ['Не зараз. Я не в гуморі.', 'Дай мені спокій, будь ласка.', 'Сьогодні я краще помовчу.'],
  friendInvite: ['ось ти де! Маєш хвилинку?', 'привіт! Без тебе нудно.', 'сідай ближче, поговоримо!'],
  friendAgree: ['Для тебе завжди маю час!', 'О, саме про тебе думаю! Кажи.', 'Нарешті! Розповідай усе.'],
  giveIn: ['Ой, вибач. Буду уважніше.', 'Гаразд, твоя правда. Виправлюся.', 'Не сердься. Я ненавмисно.'],
  makeUp: ['пробач, що тоді так вийшло. Не варто було кричати.', 'давай миритися. Без тебе якось тихо.', 'я все думаю про нашу сварку. Вибач мені.'],
  bye: ['Побіжу. Гарно поговорили!', 'Мушу йти. Ще побачимося!', 'Добра розмова — найкращий відпочинок. Бувай!'],
  peace: ['Мир! Я теж за тобою сумую.', 'І ти мені вибач. Обоє гарячкуємо.', 'Гаразд. Забудьмо, і ходімо далі разом.'],
  whim: {
    job: ['Не хочу більше {least}! Дай мені {most}.', 'Знову {least}? Можна я краще буду {most}? Будь ласочка!', 'Я сьогодні страйкую! Хочу {most}, і крапка.'],
    company: ['Мені нудно. Посидь зі мною трохи!', 'Усі зайняті, а мені хочеться компанії. Ходімо зі мною?', 'Ану кидай усе й ходімо відпочивати. Я наполягаю!'],
  },
  outing: {
    fire: ['Ходімо! Займу тобі місце біля вогню.', 'До вогню? Залюбки! Наздоганяй.', 'Оце діло! Посидимо біля багаття.'],
    water: ['Ходімо до води. Там так гарно!', 'До берега? Залюбки! Наздоганяй.', 'Оце діло! Посидимо біля води.'],
  },
};

const en: TalkSet = {
  jobs: ['watering', 'harvesting', 'sowing', 'chopping trees', 'mining stone'],
  favorite: [
    ['I love watering most of all. The water babbles and I calm right down.', 'Give me a watering can and I’ll smile all day.', 'When you water, you can hear the ground drink. Lovely!'],
    ['Nothing beats the harvest. Full basket, full heart!', 'I love it when there’s so much I can hardly carry it.', 'Pick one ripe tomato and the day is made.'],
    ['I love sowing. You plant a seed and it surprises you.', 'Sowing is my thing. It’s like writing a letter to summer.', 'Every time something sprouts, I’m as happy as the first time.'],
    ['Chopping trees is my thing! Thump, thump, and no more worries.', 'I love the smell of fresh wood. Nothing better.', 'Axe in hand, and I’m ready for anything.'],
    ['Stone is stubborn. So am I, and I like that!', 'I love mining. Nobody around, just me and the pickaxe.', 'Every stone is a riddle. You never know where it’ll crack.'],
  ],
  dislike: [
    ['Honestly? I’m sick of watering. The can gets heavier each time.', 'That watering can again! My sleeves never dry.', 'You water and water, and the ground is still dry.'],
    ['Harvesting isn’t for me. My back complains until night.', 'Bend, pick, carry. And it never ends!', 'Those baskets have stretched my arms to the ground.'],
    ['Sowing is torture. The seeds are tiny and my patience is smaller.', 'Rows, holes, rows. It puts me to sleep.', 'Sowing again? I’d rather carry rocks!'],
    ['I don’t like chopping trees. My arms ache and I pity the tree.', 'After the axe, even a spoon feels heavy.', 'You thump all day and end up with splinters in your pockets.'],
    ['I can’t stand mining. Dust everywhere, even in my dreams.', 'You bash and bash, and get a handful of stone.', 'That pickaxe will finish me one day!'],
  ],
  themes: {
    mastery: ['Have you noticed? I’m getting faster at {job}.', '{Job} used to be hard. Now my hands remember it all.', 'A bit more practice and they’ll call me a master!'],
    friend: ['Any job is fun with {who}.', 'When I’m sad, I go and see {who}. It beats a nap.', '{Who} gets me right away. People like that are worth gold.'],
    quarrel: ['{Who} and I had a fight. I’m still cross.', 'Don’t ask me about {who}. We’re not talking!', 'I can’t stop thinking about my fight with {who}. Maybe it’s my fault too.'],
    promise: ['Someone promised me an apple. I’m still waiting.', 'Everybody can promise. There’s still no apple!', 'Never trust a promise on an empty stomach.'],
    gift: ['I was treated to an apple. Just like that!', 'You know how nice it is when someone thinks of you? I got an apple!', 'Our farmer is a kind soul. I got an apple!'],
    rain: ['It’s pouring! The beds are happy, me not so much.', 'I love rain drumming on a roof. Nobody’s in a hurry.', 'Only frogs enjoy rain like this.'],
    winter: ['It’s cold today. I can’t feel my nose.', 'In winter the farm is so quiet you can hear yourself think.', 'I’m dreaming of hot tea and warm socks.'],
    fire: ['It’s lovely by the fire. Nobody rushes you.', 'I look at the fire and every grudge seems small.', 'Add a baked potato and this is the best evening ever.'],
    water: ['Listen to the water. It never argues with anyone.', 'By the water my thoughts sort themselves out.', 'Watch the water long enough and you’ll see a fish. Or fall asleep.'],
  },
  early: {
    morning: ['I love dawn. While they sleep, the whole farm is mine!', 'The early riser is the first to see that the work is still there.', 'Morning air is so good you could eat it with a spoon.'],
    evening: ['It’s only evening and I’m already yawning.', 'I should be under a blanket. I’m up before everyone tomorrow.', 'How can anyone stay up this late?'],
  },
  late: {
    morning: ['Mornings aren’t my thing. Best leave me alone until lunch.', 'Who invented getting up this early? We need to talk.', 'My eyes are open, but I’m still asleep.'],
    evening: ['They’re all yawning, and I’m just getting started!', 'Evening is my time. Quiet, and nobody gives orders.', 'Sleep? The best part is only beginning!'],
  },
  toPlayer: {
    promise: ['Remember the apple you promised? I do. It never came.', 'I’m cross with you. Where’s my promised apple?', 'Promises should be kept. I waited, and no apple!'],
    gift: ['That apple of yours really saved me. I don’t forget that.', 'You know, your apple made my whole day. Thanks again!', 'I tell everyone what a kind heart you have.'],
  },
  moody: {
    quarrel: ['{Who} and I had a fight. That’s my mood for you.', 'It’s all because of {who}! I don’t even want to look that way.', 'The fight with {who} is eating at me. Making the first step is scary.'],
    promise: ['I was promised an apple and forgotten. As if I’m nobody!', 'I sit, I wait, I believe. And look how that goes.', 'It’s hard to be happy when words mean nothing.'],
    hunger: ['Better not bother me on an empty stomach!', 'I’m so hungry even the shovel looks tasty.', 'My belly grumbles, so I grumble too.'],
    tired: ['I can barely drag my feet. And they all want something!', 'I’m too tired even to be properly angry.', 'Give me an hour of quiet and I’ll be human again.'],
    job: ['{Job} all day long! How much more?', '{Job} again. Did anyone ask what I want?', 'This job is making my eye twitch.'],
    rain: ['Wet, grey, cold. What mood do you expect?', 'This rain is pouring straight into my soul.', 'Wet boots, wet socks, and I’ve been cross all day.'],
    lonely: ['Nobody comes to see me. As if I’m not here.', 'So many people around and nobody to talk to.', 'I’m bored. I might as well befriend the frogs!'],
    none: ['I don’t know why, but everything annoys me today!', 'I got up on the wrong side of the bed.', 'Leave me be. It’s just one of those days.'],
  },
  stories: [
    ['I’m watering a bed and hear splashing behind me. I turn around, nobody!', 'It’s a frog, following me and bathing in the puddles. Now we water together.'],
    ['I’m carrying the biggest basket, proud as can be.', 'It has a hole. I look back and see a trail of tomatoes!'],
    ['So I’m sowing, nice and even, row by row.', 'I look back, and a duck is having breakfast behind me. I had to start over.'],
    ['I raise my axe, and a gull on the branch gives me a look.', 'I had to apologize and find another tree.'],
    ['I bash that stone for an hour, then another, and not a crack!', 'I sit down to rest, and it splits by itself. What a character!'],
    ['I once hid an apple for the evening in a very safe place.', 'So safe that I’m still looking for it!'],
    ['I cast my rod, and it pulls so hard I can barely stand!', 'I pull and pull, and it’s an old boot. My size, though!'],
    ['I step out in the morning, and a hare by the beds is staring right at me.', 'We have a staring contest for five minutes. The hare wins!'],
    ['I dream that the beds water themselves. What joy!', 'I wake up and run to check. Dry. Shame, it was a good dream.'],
    ['I sit down for lunch on the shore, and a gull sits next to me. So polite!', 'I look away for a second, and lunch is gone. So is the gull.'],
    ['The frogs by the water give a concert every evening.', 'Once I sang along. They went silent and sulked all night!'],
    ['They say fire knows the answer to any question.', 'I ask it about dinner, and it only crackles. It must be hungry too.'],
    ['The ducks swim in a perfect line. I ask who’s in charge.', 'They all say quack at once! Now that’s order, unlike us.'],
    ['I’m looking for my glove in the morning. I turn the place upside down!', 'And it’s on my hand. Don’t tell anyone!'],
  ],
  replies: {
    favorite: {
      same: ['Oh, I love that too! Together next time?', 'Look at that! You and I are the same.', 'Finally someone gets me!'],
      other: ['Seriously? I run away from that.', 'Well, well! That’s a punishment for me.', 'You’re something! You couldn’t lure me there with pie.'],
      neutral: ['To each their own. As long as it’s fun.', 'You make it sound good. I might try it.', 'Fair enough. All I need is good company.'],
    },
    dislike: {
      same: ['Oh, I know exactly how you feel!', 'Finally someone said it out loud!', 'Tell me about it. Let’s run away together!'],
      other: ['Come on! That’s the best job there is.', 'I love it. Want to swap?', 'Strange. You couldn’t drag me away from it.'],
      neutral: ['Hang in there. It’ll end someday.', 'It happens. Just don’t grumble at the beds.', 'Someone has to do it.'],
    },
    mastery: {
      same: ['I can see a master’s touch!', 'Will you teach me? No shouting, though.', 'Careful, don’t overpraise yourself!'],
      other: ['Then let’s race! We’ll see who’s faster.', 'Wow! I’ve had plenty of practice too.', 'Don’t boast, I can do even better.'],
    },
    friend: {
      same: ['Yes, it’s never dull with {who}.', 'True. {Who} has a heart of gold.', 'It’s easy to be around {who}.'],
      other: ['{Who} and I just don’t click.', 'Strange. {Who} only annoys me.', 'I don’t know what you see there.'],
      neutral: ['I should get to know them better.', 'It’s good to have a friend like that.', 'Bring them to the fire sometime, we’ll all sit together.'],
    },
    quarrel: {
      same: ['Make up! {Who} is probably upset too.', 'That’s a pity. You’re both good people.', 'Don’t wait too long. It only gets harder to say sorry.'],
      other: ['Quite right. {Who} is hard to talk to.', 'I’m not surprised. We don’t get along either.', 'I’m on your side!'],
      neutral: ['Give it time. Cool down, then talk.', 'Oh, don’t drag me into this.', 'How did it start? Over something small?'],
    },
    promise: { same: ['That’s a shame. Maybe it’ll still come.', 'Well, well! And I still trust people.', 'I wouldn’t hide it either. Hang in there!'] },
    gift: { same: ['Now that’s kind! I’m jealous.', 'Nice. Kindness always comes back.', 'What about me? I like apples too!'] },
    moody: {
      same: ['Come here, sit down. It’ll pass.', 'Want to just be quiet together?', 'Here’s a hug. Tomorrow will be better.'],
      other: ['Just don’t take it out on me.', 'Well, we all have our troubles.', 'Grumbling again? Go on, grumble.'],
    },
    rain: {
      same: ['Right. I’d love to be somewhere warm.', 'Tell me about it. I’m soaked.', 'I want the sun back!'],
      other: ['I like it. It smells of wet earth!', 'At least there’s no watering to do!', 'Want to go and jump in puddles?'],
    },
    winter: {
      same: ['Tell me about it. I’m wearing all I own.', 'I’m not coming out until spring.', 'Warmth, I need warmth!'],
      other: ['But listen to the snow crunch! Beautiful.', 'Frost wakes you up. Don’t grumble!', 'I say it’s time for snowballs.'],
    },
    fire: {
      same: ['Let’s sit a while longer. The work can wait.', 'I could sit here until morning.', 'Even silence is cosy here.'],
      other: ['Just mind your sleeves!', 'It’s nice, but the smoke always comes my way.', 'I can’t sit still for long. My feet want to walk.'],
    },
    water: {
      same: ['True. Even silence is nice here.', 'Shh, you’ll scare the fish!', 'If only we had a boat. We’d just sail away.'],
      other: ['I’m cosier by the fire.', 'It’s pretty, but damp. Water isn’t for me.', 'If you ask me, water is just wet.'],
    },
    morning: {
      same: ['I’m the same way!', 'Finally someone who lives like me.', 'Exactly like me.'],
      other: ['I’m the complete opposite. Like day and night!', 'I don’t get you. But I respect it.', 'We could never share a house.'],
    },
    evening: {
      same: ['I’m the same way!', 'Finally someone who lives like me.', 'Exactly like me.'],
      other: ['I’m the complete opposite. Like day and night!', 'I don’t get you. But I respect it.', 'We could never share a house.'],
    },
    story: {
      curious: ['And then what?', 'Come on, don’t stop!', 'No way! And then?'],
      laugh: ['Ha-ha! The things you come up with!', 'Oh, stop it! I have to tell the others.', 'What a story! I’ll be laughing until evening.'],
      doubt: ['I don’t quite believe it. But you tell it well.', 'You made that up! Admit it.', 'That never happened!'],
    },
  },
  reproach: {
    jealous: ['That’s my favourite job! Why do you always get there first?', 'You took my job again! What’s left for me?'],
    mess: ['You’ve left a mess again! Is it so hard to tidy up?', 'How many times? Put things back in their place!'],
    idle: ['I work for two, and you just keep resting!', 'Maybe pick up a shovel before you sit down for once?'],
    noise: ['Your jokes are giving me a headache!', 'Can you be quiet for one minute?'],
    boss: ['Stop telling me what to do!', 'You’re not my boss. Give your orders to someone else!'],
    gloom: ['One talk with you and my good mood is gone!', 'Why do you only ever see the bad side?'],
    mood: ['Leave me alone today. Everything annoys me!', 'What are you looking at? Mind your own business!'],
  },
  snap: {
    jealous: ['First come, first served!', 'Does it have your name on it?'],
    mess: ['At least I can find everything in a minute!', 'If you need it tidy, tidy it yourself!'],
    idle: ['Resting is a skill too!', 'You’re counting my minutes? Count your own!'],
    noise: ['It wouldn’t hurt you to smile for once!', 'You’re boring. Even the frogs are more fun!'],
    boss: ['Someone has to think about order!', 'If you ever took advice, we’d all have it easier!'],
    gloom: ['Well, sorry for not glowing with joy!', 'I see things as they are. You have your head in the clouds!'],
    mood: ['Don’t take it out on me!', 'Wow! Go cool off, then talk.'],
  },
  nameless: { friend: 'It’s good to have friends nearby.', quarrel: 'I had a fight with someone here. I can’t get it out of my head.' },
  acts: {
    [Intent.StormOff]: ['That’s it, we’re done talking!', 'Well, that was a nice chat. Bye!', 'I don’t want to hear any more. I’m leaving!'],
    [Intent.CalmDown]: ['Stop it, you two! You’re not enemies.', 'Easy, easy. No shouting, please.', 'You’re both right, and you’re both overheating!'],
    [Intent.Grumble]: ['What do you want? I’m not in the mood today.', 'Oh, not now, please.', 'Better leave me alone today.'],
    [Intent.Cheered]: ['Thanks. I do feel better.', 'There, I’m smiling already.', 'I’m glad you’re here. I don’t feel like grumbling now.'],
    [Intent.PeaceAccepted]: ['You think so? All right, I’ll go and say sorry.', 'You’re right. I’ll try to make up.', 'Oh well. I’ll take the first step.'],
    [Intent.PeaceRefused]: ['No! Let someone else take the first step.', 'Not today. I’m still angry.', 'Make up? After that? No!'],
    [Intent.SorryAccepted]: ['All right, I forgive you. But I’ll remember!', 'Oh, fine. I can’t stay angry for long.', 'Thanks for admitting it. I feel better.'],
    [Intent.SorryDoubted]: ['Words, words. I’ll believe it when I see an apple.', 'More promises? No, the apple first.', 'It still hurts. Give me some time.'],
    [Intent.WhimThanks]: ['Hooray! You’re the best person on the farm!', 'Now we’re talking! I’m on my way.', 'Thank you! Just watch me go.'],
    [Intent.WhimSulk]: ['Fine. I’ll work with a sour face!', 'It’s always like this. Nobody understands me.', 'All right. But I’m offended!'],
    [Intent.OutingDeclined]: ['It won’t work now. Maybe later?', 'Another time. I’ve got my hands full.', 'I’d love to, but not now.'],
  },
  noQuarrel: ['I don’t want to talk to you right now.', 'We haven’t made up yet!', 'No. I’m still angry.'],
  noMood: ['Not now. I’m not in the mood.', 'Leave me in peace, please.', 'I’d rather stay quiet today.'],
  friendInvite: ['there you are! Got a minute?', 'hi! It’s boring without you.', 'sit closer, let’s talk!'],
  friendAgree: ['I always have time for you!', 'Oh, I was just thinking about you! Go on.', 'Finally! Tell me all about it.'],
  giveIn: ['Oh, sorry. I’ll be more careful.', 'All right, you’re right. I’ll do better.', 'Don’t be angry. I didn’t mean to.'],
  makeUp: ['I’m sorry about how that went. I shouldn’t have shouted.', 'let’s make up. It’s too quiet without you.', 'I keep thinking about our fight. Forgive me.'],
  bye: ['I’m off. It was a nice chat!', 'I have to go. See you!', 'A good talk is the best rest. Bye!'],
  peace: ['Peace! I missed you too.', 'I’m sorry too. We both lost our heads.', 'All right. Let’s forget it and move on together.'],
  whim: {
    job: ['No more {least} for me! Let me do some {most}.', '{Least} again? Can I do {most} instead? Pretty please!', 'I’m on strike today! I want {most}, full stop.'],
    company: ['I’m bored. Come and sit with me!', 'They’re all busy, and I want company. Coming with me?', 'Drop it all and come and relax. I insist!'],
  },
  outing: {
    fire: ['Let’s go! I’ll save you a seat by the fire.', 'To the fire? Gladly! Catch up.', 'Now you’re talking! We’ll sit by the campfire.'],
    water: ['Let’s go to the water. It’s so pretty there!', 'To the shore? Gladly! Catch up.', 'Now you’re talking! We’ll sit by the water.'],
  },
};

const sets: Record<Lang, TalkSet> = { uk, en };
export const STORY_COUNT = uk.stories.length;

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** «зі Степаном», «із Софією», «з Петром». */
function withPerson(name: string): string {
  const form = ukNameForm(name, 'instrumental') ?? name;
  return `${/^(С[^аеиіоуюяєї]|З[^аеиіоуюяєї])/u.test(form) ? 'зі' : /^[СЗЦШЧЩЖ]/u.test(form) ? 'із' : 'з'} ${form}`;
}

function fill(line: string, lang: Lang, person: string | undefined, job: string | undefined, extra: Record<string, string> = {}): string {
  const forms: Record<string, string | undefined> = {
    who: person, job, ...extra,
    ...(lang === 'uk' && person ? {
      of: ukNameForm(person, 'genitive') ?? person, whom: ukNameForm(person, 'accusative') ?? person, with: withPerson(person),
    } : {}),
  };
  const text = line.replace(/\{(\w)(\w*)\}/g, (_, first: string, rest: string) => {
    const key = first.toLowerCase() + rest;
    const value = forms[key] ?? '';
    return first === first.toUpperCase() ? capital(value) : value;
  });
  return capital(text);
}

function subjectText(s: TalkSubject, set: TalkSet, lang: Lang, pick: (lines: Lines) => string, name: (id: number) => string | undefined): string {
  const person = s.person ? name(s.person) : undefined;
  const job = set.jobs[(s.job ?? 1) - 1];
  switch (s.theme) {
    case 'favorite':
    case 'dislike': return pick(set[s.theme][(s.job ?? 1) - 1]);
    case 'morning':
    case 'evening': return pick(set[s.early ? 'early' : 'late'][s.theme]);
    case 'story': return set.stories[(s.story ?? 0) % STORY_COUNT][s.part ?? 0];
    case 'moody': return s.reason === 'quarrel' && !person ? set.nameless.quarrel : fill(pick(set.moody[s.reason ?? 'none']), lang, person, job);
    case 'friend':
    case 'quarrel': return person ? fill(pick(set.themes[s.theme]), lang, person, job) : set.nameless[s.theme];
    case 'promise':
    case 'gift': return pick(s.toPlayer ? set.toPlayer[s.theme] : set.themes[s.theme]);
    default: return fill(pick(set.themes[s.theme]), lang, person, job);
  }
}

/** The human side of the conversation: opinions, stories, moods and quarrels. Undefined for every other act. */
export function talkText(act: DialogueAct, lang: Lang, name: (id: number) => string | undefined): string | undefined {
  const set = sets[lang];
  const pick = (lines: Lines) => lines[(act.phrasing ?? 0) % lines.length];
  const subject = act.subject;
  const listener = (act.audience?.length ?? 1) <= 1 && act.listener ? name(act.listener) : undefined;
  const address = listener && (lang === 'uk' ? ukNameForm(listener, 'vocative') : listener);
  const called = (line: string) => address ? `${address}, ${line}` : capital(line);
  switch (act.intent) {
    case Intent.SmallTalk:
      return subjectText(subject ?? { theme: 'favorite', job: 1 }, set, lang, pick, name);
    case Intent.SmallTalkReply: {
      const theme = subject?.theme ?? 'favorite';
      const tones = set.replies[theme] ?? set.replies.favorite!;
      const lines = tones[act.tone ?? 'neutral'] ?? tones.same ?? Object.values(tones)[0];
      const person = subject?.person ? name(subject.person) : undefined;
      const known = person ? lines : lines.filter((line) => !line.includes('{'));
      return fill(pick(known.length ? known : set.replies.favorite!.neutral!), lang, person, undefined);
    }
    case Intent.Reproach: return pick(set.reproach[act.cause ?? 'mood']);
    case Intent.SnapBack: return pick(set.snap[act.cause ?? 'mood']);
    case Intent.WhimRequest:
      if (act.whim !== 'job') return pick(set.whim.company);
      return fill(pick(set.whim.job), lang, undefined, undefined,
        { least: set.jobs[(subject?.job ?? 1) - 1], most: set.jobs[(act.wanted ?? 2) - 1] });
    case Intent.OutingAccepted: return pick(set.outing[act.place === 'water' ? 'water' : 'fire']);
    case Intent.Decline:
      if (act.replyToIntent === Intent.Apologize) return undefined;
      return act.tone === 'other' ? pick(set.noQuarrel) : act.tone === 'doubt' ? pick(set.noMood) : undefined;
    case Intent.Invite: return act.affinity === 'friend' && !act.proactive ? called(pick(set.friendInvite)) : undefined;
    case Intent.Agree: return act.affinity === 'friend' ? pick(set.friendAgree) : undefined;
    case Intent.Farewell: return act.affinity === 'friend' ? pick(set.bye) : undefined;
    case Intent.Apologize: return act.tone === 'same' ? pick(set.giveIn) : act.cause ? called(pick(set.makeUp)) : undefined;
    case Intent.Forgive: return act.cause ? pick(set.peace) : undefined;
    default: {
      const lines = set.acts[act.intent];
      return lines && pick(lines);
    }
  }
}
