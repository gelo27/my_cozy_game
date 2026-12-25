import {
  NumCase,
  getUkNumeralWordsForStress,
  registerAccentedWords,
  resolveNumberToken,
  splitAccentedWord
} from './numbers';
import { contextStress, dictionaryStress } from './UkrainianStress';

export const VOWELS = 'аоуеиіяюєї';
export const APOSTROPHES = ["'", '’', 'ʼ', '`'];
export const DIGIT_WORDS = ['нуль', 'один', 'два', 'три', 'чотири', "п'ять", 'шість', 'сім', 'вісім', "дев'ять"];

export const FUNC_WORDS = new Set([
  'і', 'й', 'в', 'у', 'на', 'з', 'із', 'зі', 'до', 'та', 'що', 'не', 'ні', 'я', 'ти',
  'ми', 'ви', 'це', 'як', 'від', 'по', 'за', 'при', 'про', 'для', 'чи', 'бо', 'ж', 'б', 'би',
  'ще', 'а', 'о', 'к', 'без', 'над', 'під', 'між'
]);

export const WH_WORDS = new Set([
  'де', 'куди', 'звідки', 'коли', 'чому', 'хто', 'що', 'який', 'яка', 'яке', 'які', 'скільки', 'як', 'навіщо'
]);

export const STRESS_DICT: Record<string, number> = {
  'привіт': 1, 'сьогодні': 1, 'чудовий': 1, 'чудово': 1, 'усі': 1, 'всі': 0, 'модулі': 0, 'мовлення': 0,
  'синтезатор': 2, 'працює': 1, 'система': 1, 'стабільно': 1, 'активовано': 2, 'дякую': 0, 'будь': 0,
  'ласка': 0, 'добрий': 0, 'добре': 0, 'справи': 0, 'твої': 1, 'мене': 1, 'тебе': 1, 'тобі': 1, 'мені': 1,
  'слова': 1, 'мова': 0, 'україна': 2, 'українською': 2, 'розумію': 2, 'багато': 1, 'завжди': 1, 'вмію': 0,
  'чітко': 0, 'вимовляти': 2, 'слово': 0, 'слів': 0, 'чуєш': 0, 'зараз': 0, 'питання': 1, 'інтонація': 2,
  'замок': 0, 'замку': 0, 'горіх': 1, 'горіхи': 1, 'знайшов': 1, 'знайшла': 1, 'відчинив': 2, 'відчинила': 2,
  'дверях': 0, 'бачу': 0, 'біля': 0, 'бурундук': 2, 'бурундуки': 3, 'люблю': 1, 'легкий': 1, 'джміль': 0,
  'дзвін': 0, 'життя': 1, 'знання': 1, 'квітки': 1, 'базі': 0, 'сімя': 1, 'один': 1, 'веб': 0,
  'аудіо': 0, 'день': 0, 'роботу': 1, 'готовий': 1, 'фразу': 0,
  'слухай': 0, 'можу': 0, 'повірити': 1, 'вийшло': 0, 'саме': 0,
  'доброго': 0, 'ранку': 0, 'вітаю': 1, 'вечір': 0, 'готово': 1, 'гаразд': 1, 'тобою': 1, 'зачекаю': 2, 'тут': 0
};
registerAccentedWords(STRESS_DICT, getUkNumeralWordsForStress());
// Keep the accent on the inflected form, not on a guessed suffix.
// Opinions, stories, moods and quarrels (npc/dialogue/TalkLines).
registerAccentedWords(STRESS_DICT, `
  ніко́ли ніко́го ніко́му ніку́ди біжу́ му́шу відпочи́нок авже́ж аби́ або́ ану́ бага́ття бадьори́ть ба́чать ба́читися ба́чить ба́чиш бе́злад бережи́ бе́резі бере́ш бли́жче бойови́й боли́ть бо́ці
  бува́й бува́є бу́ду бурча́ти бурчи́ бурчи́ть бурчи́ш бурчу́ ва́жча ва́жче ва́рто ва́рті вго́лос вда́вся ве́село веселі́ші 
  вече́рю ве́чора взи́мку вибача́ю ви́гадаєш вига́дуєш ви́дно визнає́ш ви́йду ви́нен ви́правлюся ви́ручило ви́хована вихо́джу вихо́дить
  вка́зувати вла́сні влашто́вують вмі́ти вмі́ють вогню́ вого́нь вода́ воно́ вороги́ врожа́ю встава́ти встаю́ встає́ встига́єш втекла́
  втя́гуй ву́ха відверта́юся відкри́ті ві́дповідь відпочива́ти відпочива́єш відтя́гнеш ві́риться ві́ру ві́рю га́рний гаря́чий гарячку́ємо
  гарячку́єте ге́паєш гляди́ говори́ годи́ну го́ді голова́ головне́ головни́й голо́дний гра́ємо гризе́ гря́док грі́тися гуду́ть
  гуля́ти гу́морі гу́паєш гі́лці дава́йте Дари́ну да́хом даху́ дає́ш деда́лі деревини́ дзюрчи́ть диви́тися ди́виться ди́вишся
  дивлю́ся ди́вно диву́юся диву́є до́бра добро́ до́брі до́брим добува́ти до́вго довело́ся догори́ докона́є доко́ром допомага́є дорі́жка
  доще́м драту́є дриґо́м дрібни́ми дрібни́ці дрібні́ ду́же ду́мати ду́мають душа́ ді́ло ді́рка жа́ба жа́бам
  жа́бами жа́би жене́ живе́ животі́ жи́ти жме́ньку забува́ю забу́дьмо забу́ли зава́дило за́гадка за́здрю зазна́єшся займи́ся займу́
  за́йняті закида́ю закипи́ть закі́нчено зама́ниш зама́хуюся замо́вкли занудьгу́єш за́пах засина́ю засне́ш зате́ зати́шно зати́шніше
  затя́гуй захвали́ захо́дить за́єць збира́ти зва́тимуть зві́дси зганя́й здаю́ся здаю́ться здає́ться земле́ю земля́ Зла́ту злю́ся
  зляка́єш змага́ймося знахо́джу зна́є зно́ву зо́всім зра́нку зрива́тися зро́бить зроблю́ з’яви́вся зізна́йся зірве́ш зірви́
  ка́жеш кажи́ калю́жах ка́меню ка́ра карто́плі Катери́ну ка́чка ки́дай ки́мось кирка́ ки́слим кише́нях кладе́ш клади́ кло́поти
  кло́потів кло́піт ко́вдру ко́жен ко́жного ко́жному коли́сь кома́ндуй кома́ндує компа́нія компа́нії конце́рт корти́ть ко́шик ко́шиків
  кра́пка краса́ кра́щим кра́щого кри́ку кри́ків крича́ти куди́ купа́ється кінця́ ла́сочка ле́гко ле́гше ле́две лиша́ється ло́жкою
  ло́жку лопа́та лопа́ту лю́биш люде́й лю́ди люди́на люди́ною людськи́ лю́дям Лі́ду лі́йка лі́йку літа́єш лі́ту ма́йстра ма́йстром Ма́рту
  ма́ти ма́є мине́ться мири́тися мовча́нку мовча́ти мовчи́ мо́жеш мо́кну мо́кра мо́кро мо́крою мо́крі молодці́ моро́з мою́ моє́ моє́му мої́
  му́сить му́ха міня́ймося місця́х наби́та набри́дло навко́ло навпаки́ на́вчиш нагни́ся наді́йне Наді́ю наздоганя́й
  найбі́льше найбі́льший найкра́ща найкра́ще найкра́щий найцікаві́ше напи́сане наполяга́ю наре́шті на́стрій насту́пного насіни́нку
  нача́льство на́че на́шу невже́ нема́є ненавми́сно несе́ш неси́ несу́ несу́ть нога́х носи́ти но́чі ну́дно 
  ніхто́ обере́жно оберта́юся обли́ччям обо́є обража́юся обра́зилися обра́зу обі́ду обійма́ю обіця́ли обі́цяне обіця́нкам
  обіця́нки обіця́ти одна́кові одно́ одно́ю одра́зу озира́юся о́ко Окса́ну Оле́ну ота́к отаки́й охоло́неш охоло́нь оце́ о́чі
  пам’ята́ють па́хне переверта́ю перевіря́ти пе́ред пережива́є переказа́ти перемага́є перепроси́ти перепрошу́ пече́ної пирого́м пирі́г
  пита́в пита́й пита́ю пиша́юся пи́шеш пла́вають поба́чимо поба́чиш поба́чу поважа́ю поверта́ється по́вне по́вний пові́рю пові́тря
  пога́не поговори́ли погово́рите погово́риш подо́бається познайо́митися позіха́ю позіха́ють поле́гшало полива́ти полива́ю полива́ють
  полива́єш помири́лися помири́тися помирі́ться помовча́ти помовчимо́ помовчу́ помідо́р помідо́рів поміча́єш пообі́дати попливли́ пора́ди
  поро́жнє порозумі́ємося по́руч поря́док посвари́лися посидимо́ поси́дь поси́дьмо послу́хай поспіша́є по́тім почало́ся почека́ють
  почина́ти почне́ пра́вда пра́вильно працю́ю прибира́й прибра́ти приведи́ пригости́ли пригоща́є приду́мав прийшо́в при́кро принесли́
  принесу́ть прови́на прокида́юся пропада́є проси́ти про́сто про́сяться півсло́ва підспі́вую піду́ пі́зно піти́ ра́дість раді́ти раді́ю
  раді́ють разі́в ра́но ра́нок раху́й раху́єш ра́цію ри́бу рипи́ть роби́ розва́га розкажи́ розклада́ються розко́люється розмо́ва
  розмовля́ємо ро́змір розповіда́й розповіда́ю розповіда́єш розумі́є руба́ти рука́ рукави́ рукави́цю рука́х ру́ку руці́ рядо́чка
  рядо́чки рядо́чок рівне́нько сва́риться сва́рка сва́рку своє́ свої́ свої́м сві́жої світа́нок свічу́ся себе́ се́рджуся се́рдитися се́рдься
  серйо́зно се́рце се́рцем сиджу́ сиди́ть сиді́ти си́ро сказа́в ска́ржиться скорі́ше скі́льки скі́нчиться слі́дом слу́хаю смачно́ю сми́кає
  смія́тимуся сни́тися сни́ться сні́дає сні́жок собо́ю собі́ соки́ра соки́ри соки́рою Соломі́ю со́нна со́нце Софі́ю со́хнуть спа́ти спи́на
  спи́ною спо́кій спокі́йно споча́тку спра́вді спро́бувати спро́бую ста́лося ста́ну стари́й сти́глий стою́ страйку́ю стра́шно стриба́ти
  сту́кає сті́льки су́мно суму́ю суха́ су́хо схо́дить сіда́й сіда́ти сіда́ю сіда́є сі́пається сі́ро сі́ю таке́ таки́й таки́м тако́го такі́
  твого́ твоє́ твоє́му терпі́ння терпі́ти ти́хо ти́ші товсті́ того́ точні́сінько трима́йся трима́ти трима́ється трі́ски трі́сне
  трі́снув тріщи́ть туди́ тягни́ тягну́ тіка́ймо тіка́ю ті́льки уважні́ше ува́жно уве́сь улю́блена умі́ю упе́ртий упе́рше усе́ усміха́юся
  усміхну́тися усю́ди уся́ фе́рмер фе́рму хара́ктер хвали́ся хвили́ни хвили́ну хлю́пає хма́рах хова́ю ходжу́ хо́дить хо́лодно хо́чуть
  ціка́ве ці́лий ці́лу ціє́ї ча́йка ча́йки чека́ю че́сно чо́боти чо́біт човна́ чого́ чому́ чому́сь чіпа́й чіпа́йте чіпа́ти чу́ли шви́дше
  шви́дший шкарпе́тки шкере́берть шлу́нок шука́ти шука́ю ща́стя щове́чора щора́зу я́блука яки́й я́мки Яри́ну іди́ іду́ ім’я́ і́нше
  і́нший Іри́ну істо́рія 
`.trim().split(/\s+/));
// Game vocabulary.
registerAccentedWords(STRESS_DICT, `
  але́ ба́чити бе́рега бу́демо бу́дете було́ ви́бачення ви́бачте ви́сновком вихідни́й ву́дками
  га́рного годи́н дава́й де́рево добува́в добува́ємо добува́єте домо́вились домо́вилися домо́влений
  закида́ємо заки́немо заки́нути зали́шимо залюбки́ замо́вить запам’ята́лося збира́в збира́ємо збира́єте
  згада́лося зустрі́немося зустріча́ємося зу́стрічі коли́ коро́ткого ма́єте меда́ль мо́жемо моя́ мої́х
  на́віть неподалі́к новина́ особли́вого оча́х пере́казу поба́чимося побіжу́ погово́римо
  пожартува́лося полива́ємо полива́єте попро́сять пориба́лимо почина́ється почнемо́ працюва́в
  працюва́тиму працю́ємо прийду́ прийти́ проба́ч пропущу́ підкажи́ підхо́дить ро́зповідь розпові́м
  руба́в руба́ємо руба́єте самі́ спокійні́шого спра́вами сюди́ сі́яла сі́яли сі́яти сі́ємо сі́єте
  така́ таки́х твої́х тепе́р тоді́ уточни́ хвили́н хоті́лося хо́четься цього́ цьому́ чужи́х
  я́блуко я́блуком якра́з якщо́
  Андрі́й Андрі́єві Богда́н Богда́нові Ві́ктора Ві́кторе Ві́кторові Ві́ктором Ві́рою Га́лею
  Дани́лові Дари́ною Зла́тою Катери́ною Ле́вові Ле́сею Лі́дою Макси́м Макси́мові Ма́ртою
  Наді́єю Наза́р Наза́рові Окса́ною Оле́ною Оста́п Оста́пові Павла́ Павло́ Павло́м Павло́ві
  Петра́ Петро́ Петро́м Рома́н Рома́нові Соломі́єю Софі́єю Степа́н Степа́нові Тара́с Тара́сові
  Яри́ною І́гореві І́горем І́горю І́горя Іри́ною
  бере́ться ва́ми ва́жко вдало́ся ви́бач відпочи́ти ву́дки ву́дку гада́єш гада́ю гово́рить
  говори́ти да́лі да́ти дістава́й доре́чне за́раз займу́ся закида́й закінчі́мо залишу́ся запа́с запита́й
  збира́тиму згада́ю зміни́ти знайо́млюся зна́ти зна́ю зна́єш зробі́мо його́ ма́ю ма́тимеш мо́же мо́жна можли́во
  навчи́тися напе́вно наса́мперед насі́ння невда́лий невда́ло невели́ку нічо́го нія́к нови́ни ново́го новину́
  о́бмаль одну́ пам’ята́ймо перепочи́нку перепочи́ну перепочи́ти перекуси́ти переказа́ли пере́рва пере́рву
  пита́єш пізні́ше поговори́ти поговорі́мо поза́ду по́ки помі́чу попо́внити пориба́лю
  поспіша́ймо поста́вити потрі́бна почува́юся приє́мно приєдна́юся принесу́ принеси́ продо́вжуй про́тягом профе́сію
  ра́зом риболо́вля риболо́влі роби́ти роби́ли робо́та робо́ті розберемо́ся розповісти́ рюкзака́
  своє́ю свої́й свої́ми свою́ скри́ні спра́ву спра́вах те́мпу тро́хи урожа́ю усіма́ фе́рма фе́рмі хвили́нка
  бракува́ло бу́де вдає́ться ви́йде води́ всти́гли відпочи́немо ві́зьмеш га́рно годи́нку го́лодно гря́дку добува́ла
  добува́ли до́сі ду́маю жа́ртів закі́нчити за́тінку зачепи́ло збира́ла збира́ли збира́тися зві́дки змо́жу знайти́
  зро́бимо зроби́ти зу́стріч ка́жуть ка́мінь конкре́тного коро́тку кра́ще культу́ри ладна́ємо малува́то ма́єш мина́є
  мно́ю мрі́ю мі́сце насіни́ни неда́вно нове́ нудьгува́ти ньо́го обіця́ю пам’ята́ю пам’ята́єш переку́сиш пла́нах плану́ю
  поклади́ полива́ли пото́чну потрі́бно прига́дую пригоща́йся підкажі́ть ра́зу рані́ше ре́чі робо́ти розмо́ву руба́ла
  руба́ли са́пці сказа́ти скри́ню слова́ми спе́ршу спро́буймо спро́буємо схо́же сі́яв таку́ твоя́ ти́хе ти́ху то́чно тре́ба
  уже́ упійма́ти фе́рми часті́ше ча́су че́рез шокола́дну що́до і́ншим і́нших ї́сти
  Андрі́ю Андрі́я Андрі́єм Богда́на Богда́не Богда́ном Ві́ктор Ві́ра Ві́ри Ві́ро Га́лю Га́ля Га́лі Дани́ла Дани́ле
  Дани́ло Дани́лом Дари́на Дари́ни Дари́но Зла́та Зла́ти Зла́то Катери́на Катери́ни Катери́но Ле́ва Ле́ве Ле́вом Ле́сю
  Ле́ся Ле́сі Лі́да Лі́ди Лі́до Макси́ма Макси́ме Макси́мом Марка́ Марко́ Марко́м Ма́рку Ма́рта Ма́рти Ма́рто Наді́я
  Наза́ра Наза́ре Наза́ром Окса́на Оле́на Оле́ни Оле́но Оста́па Оста́пе Оста́пом Па́вле Пе́тре Рома́на Рома́не Рома́ном
  Соломі́я Соломі́є Соломі́ї Софі́я Софі́є Софі́ї Степа́на Степа́не Степа́ном Тара́са Тара́се Тара́сом Яри́на Яри́ни
  Яри́но І́гор Іри́на Іри́ни Іри́но
  хвили́нку хви́льку хо́чеш хо́чу ході́мо ціка́во чого́сь
  вона́ вони́ не́ї не́ю ньо́му ни́ми йому́ во́ду гро́ші гроше́й горі́ по́лі селі́ доро́га доро́гу доро́гою коро́ва коро́ву си́ру хлі́ба ставку́ птахи́ горо́д горо́ду горо́ді горо́дом обі́д грядки́
  ку́ри гу́си го́ри ці́ни ду́шу кущі́ борщу́ си́ній була́ прийшла́ пішла́ зайшла́ ско́ро ніде́ я́кось ма́буть дя́кувати
  ді́вчина ді́вчини ді́вчині ді́вчину ді́вчиною копа́ти копа́ю копа́єш копа́є копа́ємо копа́ють копа́в копа́ла копа́ли копа́й чу́ти яка́ яке́ які́ яку́
`.trim().split(/\s+/));

export function suffixStress(t: string, n: number): number {
  if (n < 2) return -1;
  // The particle never carries the stress: запита́лася follows запита́ла.
  const reflexive = /^(.*[аеєиіїоуюяйвлтш])(ся|сь)$/.exec(t);
  if (reflexive && n >= 3 && /(в|л[аио]|[аяую]ю|[ая]є|[ая]єш|[ая]ємо|[аую]ють|ти)$/.test(reflexive[1])) {
    const k = suffixStress(reflexive[1], n - (reflexive[2] === 'ся' ? 1 : 0));
    if (k >= 0) return k;
  }
  // збира́тиму and збира́тимеш keep the stress of збира́ти.
  const future = /^(.+ти)м(у|еш|е|емо|ете|уть)$/.exec(t);
  if (future) {
    const base = n - (/^(емо|ете)$/.test(future[2]) ? 2 : 1);
    return Object.hasOwn(STRESS_DICT, future[1]) ? STRESS_DICT[future[1]] : suffixStress(future[1], base);
  }
  // Переко́чувати, розмальо́вую: a verb made longer with -ува- keeps the stress before it. Відчува́ти has чу in its root.
  const longer = /^((?:пере|ви|за|при|роз|під|на|по|об|від|до|про|з|с|у|в).*(?:[аеєиіїоуюя][^аеєиіїоуюя]*[чшщж]|ов))ува?(?:в|л[аио]|ти|нн[яюі]|ю|єш?|ємо|єте|ють)$/.exec(t);
  if (longer && !/(?:^|від|по|пере|роз|при|спів|за)чува?/.test(t)) return longer[1].match(/[аеєиіїоуюя]/g)!.length - 1;
  const rules: Array<[RegExp, number]> = [
    [/(ція|ції|цію|сія|сії|сію)$/, n - 3],
    [/(ц|с)ією$/, n - 4],
    [/іш(ий|а|е|і|у)$/, n - 2],
    [/іш(ого|ому|ими|ою)$/, n - 3],
    [/(а|я)ймо$|(а|я)йте$/, n - 2],
    [/[аяую](ю|є|єш)$/, n - 2],
    [/[аяую](ємо|єте)$/, n - 3],
    [/(ать|ять|ить|іть|ишся|ешся)$/, n - 1],
    [/(ування|ювання)$/, n - 2],
    [/(ання|яння)$/, n - 2],
    [/ення$/, n >= 4 ? n - 2 : 0],
    [/(ості|остей)$/, n - 3],
    [/ість$/, n - 2],
    [/(ського|ському|ській|ська|ське|ські|ський|цький|зький)$/, n - 2],
    [/(увати|ювати|ивати|ати|яти)$/, n - 2],
    [/(ають|яють|ують|юють)$/, n - 2],
    [/(ала|ила|ула|ела|яла|іла|али|или|ули|ели|яли|іли|ало|ило|уло)$/, n - 2]
  ];
  for (const [re, k] of rules) if (re.test(t)) return Math.max(0, k);
  return -1;
}

export type IntentKey =
  | 'auto'
  | 'joyful'
  | 'excited'
  | 'surprised'
  | 'angry'
  | 'scared'
  | 'laughing'
  | 'crying'
  | 'sad'
  | 'tender'
  | 'confused'
  | 'sarcastic'
  | 'quiet'
  | 'whisper';

export type ContourStyle =
  | 'neutral'
  | 'bouncy'
  | 'excited'
  | 'surprised'
  | 'angry'
  | 'scared'
  | 'laughing'
  | 'crying'
  | 'sad'
  | 'tender'
  | 'confused'
  | 'sarcastic'
  | 'quiet'
  | 'whisper';

export interface IntentProfile {
  pace: number;
  comma: number;
  pauseMul?: number;
  gain: number;
  pitch: number;
  range: number;
  slopeMul?: number;
  stressLift?: number;
  crest: number;
  end: number;
  periodEndOverride?: number;
  decay: number;
  vowelDur?: number;
  unstressedDur?: number;
  burstMul?: number;
  tiltMul?: number;
  breathAdd?: number;
  voiceScale?: number;
  tremor?: number;
  jitterMul?: number;
  nasalAdd?: number;
  softOnset?: boolean;
  contourStyle?: ContourStyle;
  oqShift: number;
  taShift: number;
  reaction?: 'lively' | 'soft' | 'trailing';
}

export const INTENTS: Record<IntentKey, IntentProfile> = {
  auto: {
    pace: 1, comma: 1, pauseMul: 1, gain: 1, pitch: 0, range: 1,
    slopeMul: 1, stressLift: 1, crest: 0.56, end: 0, decay: 0.10,
    oqShift: 0, taShift: 0, contourStyle: 'neutral'
  },
  joyful: {
    pace: 1.07, comma: 0.82, pauseMul: 0.86, gain: 1.06, pitch: 1.0, range: 1.24,
    slopeMul: 0.65, stressLift: 1.32, crest: 0.45, end: -0.65, periodEndOverride: -1.45,
    decay: 0.06, vowelDur: 1.04, unstressedDur: 0.96, burstMul: 1.08, tiltMul: 1.14,
    oqShift: -0.04, taShift: -0.003, reaction: 'lively', contourStyle: 'bouncy'
  },
  excited: {
    pace: 1.15, comma: 0.72, pauseMul: 0.76, gain: 1.12, pitch: 1.35, range: 1.38,
    slopeMul: 0.52, stressLift: 1.48, crest: 0.38, end: -0.55, periodEndOverride: -1.25,
    decay: 0.04, vowelDur: 1.05, unstressedDur: 0.89, burstMul: 1.20, tiltMul: 1.22,
    oqShift: -0.06, taShift: -0.004, reaction: 'lively', contourStyle: 'excited'
  },
  surprised: {
    pace: 0.96, comma: 1.16, pauseMul: 1.06, gain: 1.10, pitch: 1.8, range: 1.56,
    slopeMul: 0.15, stressLift: 1.40, crest: 0.28, end: 0.95, periodEndOverride: 0.75,
    decay: 0.08, vowelDur: 1.10, unstressedDur: 0.96, burstMul: 1.18, tiltMul: 1.18,
    breathAdd: 0.025, oqShift: 0.02, taShift: -0.002, reaction: 'lively', contourStyle: 'surprised'
  },
  angry: {
    pace: 1.11, comma: 0.72, pauseMul: 0.74, gain: 1.16, pitch: 0.6, range: 1.42,
    slopeMul: 1.35, stressLift: 1.75, crest: 0.22, end: -1.25, periodEndOverride: -3.4,
    decay: 0.03, vowelDur: 0.95, unstressedDur: 0.84, burstMul: 1.45, tiltMul: 1.44,
    jitterMul: 1.75, oqShift: -0.11, taShift: -0.008, reaction: 'lively', contourStyle: 'angry'
  },
  // Fear (CREMA-D): a high, narrow, slightly shaky voice at about the usual pace, louder but hardly brighter.
  scared: {
    pace: 1.04, comma: 0.9, pauseMul: 0.92, gain: 1.04, pitch: 2, range: 0.8,
    slopeMul: 0.7, stressLift: 1.1, crest: 0.4, end: -0.3, periodEndOverride: -0.9,
    decay: 0.06, vowelDur: 1.0, unstressedDur: 0.95, burstMul: 1.05, tiltMul: 1.05,
    breathAdd: 0.03, tremor: 0.1, jitterMul: 1.4, oqShift: 0.02, taShift: 0, reaction: 'lively', contourStyle: 'scared'
  },
  // Words through laughter: slower, higher and breathy, the vowels stretched by the jerks of the laugh.
  laughing: {
    pace: 0.92, comma: 1.0, pauseMul: 1.0, gain: 1.04, pitch: 1.0, range: 1.25,
    slopeMul: 0.6, stressLift: 1.3, crest: 0.45, end: -0.5, periodEndOverride: -1.3,
    decay: 0.06, vowelDur: 1.15, unstressedDur: 1.0, burstMul: 1.0, tiltMul: 1.05,
    breathAdd: 0.06, oqShift: 0.03, taShift: 0.004, reaction: 'lively', contourStyle: 'laughing'
  },
  // Words through tears: slow, high, shaking and breathy, with long pauses for the sobs.
  crying: {
    pace: 0.84, comma: 1.5, pauseMul: 1.6, gain: 0.9, pitch: 1.0, range: 1.1,
    slopeMul: 1.2, stressLift: 0.9, crest: 0.55, end: -0.8, periodEndOverride: -2.4,
    decay: 0.2, vowelDur: 1.2, unstressedDur: 1.05, burstMul: 0.75, tiltMul: 0.8,
    breathAdd: 0.07, tremor: 0.2, jitterMul: 1.6, softOnset: true,
    oqShift: 0.08, taShift: 0.012, reaction: 'trailing', contourStyle: 'crying'
  },
  sad: {
    pace: 0.82, comma: 1.45, pauseMul: 1.38, gain: 0.86, pitch: -2.2, range: 0.74,
    slopeMul: 1.50, stressLift: 0.68, crest: 0.60, end: -0.90, periodEndOverride: -3.2,
    decay: 0.24, vowelDur: 1.24, unstressedDur: 1.08, burstMul: 0.72, tiltMul: 0.72,
    breathAdd: 0.065, tremor: 0.12, jitterMul: 1.35, softOnset: true,
    oqShift: 0.11, taShift: 0.014, reaction: 'trailing', contourStyle: 'sad'
  },
  tender: {
    pace: 0.90, comma: 1.22, pauseMul: 1.14, gain: 0.94, pitch: 0.5, range: 0.94,
    slopeMul: 0.78, stressLift: 1.10, crest: 0.52, end: -0.55, periodEndOverride: -1.65,
    decay: 0.13, vowelDur: 1.14, unstressedDur: 1.02, burstMul: 0.70, tiltMul: 0.80,
    breathAdd: 0.045, softOnset: true,
    oqShift: 0.08, taShift: 0.010, reaction: 'soft', contourStyle: 'tender'
  },
  confused: {
    pace: 0.86, comma: 1.65, pauseMul: 1.42, gain: 0.94, pitch: 0.3, range: 1.20,
    slopeMul: 0.10, stressLift: 0.85, crest: 0.72, end: 1.10, periodEndOverride: 1.7,
    decay: 0.08, vowelDur: 1.12, unstressedDur: 1.02, burstMul: 0.84, tiltMul: 0.88,
    breathAdd: 0.035, softOnset: true, oqShift: 0.06, taShift: 0.007, reaction: 'soft', contourStyle: 'confused'
  },
  sarcastic: {
    pace: 0.89, comma: 1.34, pauseMul: 1.18, gain: 1.02, pitch: -1.0, range: 1.35,
    slopeMul: 0.22, stressLift: 0.48, crest: 0.74, end: 0.45, periodEndOverride: -1.4,
    decay: 0.06, vowelDur: 1.26, unstressedDur: 0.92, burstMul: 1.10, tiltMul: 1.16,
    nasalAdd: 0.10, oqShift: -0.05, taShift: -0.003, reaction: 'soft', contourStyle: 'sarcastic'
  },
  quiet: {
    pace: 0.90, comma: 1.25, pauseMul: 1.18, gain: 0.56, pitch: -1.5, range: 0.62,
    slopeMul: 0.85, stressLift: 0.75, crest: 0.58, end: -0.45, periodEndOverride: -2.1,
    decay: 0.18, vowelDur: 1.06, unstressedDur: 1.0, burstMul: 0.62, tiltMul: 0.68,
    breathAdd: 0.105, voiceScale: 0.72, softOnset: true,
    oqShift: 0.13, taShift: 0.018, reaction: 'trailing', contourStyle: 'quiet'
  },
  whisper: {
    pace: 0.91, comma: 1.28, pauseMul: 1.20, gain: 0.92, pitch: 0, range: 0.42,
    slopeMul: 0.50, stressLift: 0.50, crest: 0.56, end: -0.2, periodEndOverride: -0.8,
    decay: 0.16, vowelDur: 1.08, unstressedDur: 1.0, burstMul: 0.86, tiltMul: 1.06,
    breathAdd: 0.80, voiceScale: 0.025, softOnset: true,
    oqShift: 0.22, taShift: 0.030, reaction: 'trailing', contourStyle: 'whisper'
  }
};

export type ReactionStyle =
  | 'surprise'
  | 'sigh'
  | 'hum'
  | 'joy'
  | 'disgust'
  | 'shush'
  | 'shiver'
  | 'laugh'
  | 'scoff'
  | 'pain';

export type LaughKind = 'open' | 'giggle' | 'deep' | 'chuckle' | 'snicker' | 'maniacal';

export interface InterjectionProfile {
  pattern: RegExp;
  vowel: number;
  duration: number[];
  stretch: number[];
  cap: number[];
  lively: [number, number, number];
  soft: [number, number, number];
  trailing: [number, number, number];
  breath?: boolean;
  style?: ReactionStyle;
  phones?: string[];
  jawOpen?: number;
  f2Glide?: [number, number];
  oqRange?: [number, number];
  tiltRange?: [number, number];
  breathCurve?: [number, number, number];
  vibrato?: boolean;
  contextualPunctOnly?: boolean;
  laughKind?: LaughKind;
  syllablePattern?: RegExp;
  syllablePhones?: Array<string | null>;
  syllableDur?: number[];
  syllableStretch?: number[];
}

export const REACTION_JOINER_SRC =
  /(?:м+(?:[-‑–]м+)+|а+(?:[-‑–]а+)+|о+(?:[-‑–]о+)+|у+(?:[-‑–]у+)+|е+(?:[-‑–]е+)+|і+(?:[-‑–]і+)+|о+-?г+о+(?:[-‑–]г+о+)*|е+-?г+е+(?:[-‑–]г+е+)*[-‑–]?й?|г+е+й[-‑–]г+е+й|о+й[-‑–]й+о+й(?:[-‑–]й+о+й)*|о+й(?:[-‑–]о+й)+|а+й[-‑–]я+й(?:[-‑–]я+й)*|а+й(?:[-‑–]а+й)+|н+у+[-‑–]н+у+|о+п+[-‑–]п+а+|о+в+[-‑–]в+а+|к+у+[-‑–]к+у+|т+у+к[-‑–]т+у+к|к+х+м+[-‑–]к+х+м+|к+х+е+(?:[-‑–]к+х+е+)*|г+[иі][-‑–]г+[иі](?:[-‑–]г+[иі])*|о+х[-‑–]о+х|а+х[-‑–]а+х|е+х[-‑–]е+х|у+х[-‑–]т[иы]+|т+с+[-‑–]с+|ш+[-‑–]ш+|п+ф+[-‑–]ф+|б+р+[-‑–]р+|а+(?:[-‑–][хг][аео])+|[іи]+(?:[-‑–][хг][іи])+|(?:м+у+а+|б+у+а+|у+а+)(?:[-‑–]?[хг]а+)+|(?:п+ф+|п+х+)[-‑–]?[хф]?[аео](?:[-‑–][хф]?[аео])*|(?:х[аіиеоє]|г[аіиео])(?:[-‑–](?:х[аіиеоє]|г[аіиео]))+)/u.source;

/** Seconds for a letter written `run` times. A long call keeps growing past its usual limit, only slower. */
export function drawnLength(duration: number, stretch: number, cap: number, run: number): number {
  const wish = duration + stretch * (run - 1);
  return wish <= cap || cap < 0.3 ? Math.min(cap, wish) : Math.min(cap * 1.7, cap + (wish - cap) * 0.45);
}
/** The same for a vowel inside an ordinary word, as a factor. */
export const drawnFactor = (run: number): number => run <= 5 ? 1 + 0.58 * (run - 1) : Math.min(5, 3.32 + 0.22 * (run - 5));

export const INTERJECTIONS: InterjectionProfile[] = [
  // Здивування, поклик та раптові вигуки (UK)
  {
    pattern: /^(о+)(г+)(о+)(?:(г+)(о+))?$/u,
    vowel: 2,
    duration: [0.090, 0.052, 0.185, 0.048, 0.145],
    stretch: [0.028, 0.015, 0.075, 0.015, 0.055],
    cap: [0.200, 0.100, 0.560, 0.095, 0.420],
    lively: [-0.4, 5.8, 2.2],
    soft: [-0.3, 3.2, -0.4],
    trailing: [-0.3, 2.0, -1.6],
    style: 'surprise',
    jawOpen: 80,
    oqRange: [0.46, 0.57],
    tiltRange: [5100, 3800],
    breathCurve: [0.05, 0.02, 0.05],
    vibrato: true
  },
  {
    pattern: /^(о+)(т)(а)(к)(о+)(ї)$/u,
    vowel: 4,
    duration: [0.075, 0.045, 0.070, 0.052, 0.175, 0.075],
    stretch: [0.02, 0, 0, 0, 0.060, 0.02],
    cap: [0.150, 0.045, 0.120, 0.052, 0.420, 0.150],
    lively: [0.2, 5.4, 2.6],
    soft: [0.0, 2.8, 0.6],
    trailing: [-0.2, 1.8, -0.8],
    style: 'surprise',
    jawOpen: 70,
    oqRange: [0.47, 0.59],
    tiltRange: [5000, 3600],
    vibrato: true
  },
  {
    pattern: /^(о+)(в{2,})(а+)$/u,
    vowel: 2,
    duration: [0.085, 0.085, 0.175],
    stretch: [0.025, 0.025, 0.068],
    cap: [0.170, 0.160, 0.500],
    lively: [-0.2, 5.6, 1.8],
    soft: [-0.2, 2.9, -0.6],
    trailing: [-0.2, 1.8, -1.6],
    style: 'surprise',
    jawOpen: 85,
    oqRange: [0.46, 0.58],
    tiltRange: [5100, 3700],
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
    jawOpen: 75,
    oqRange: [0.47, 0.58],
    tiltRange: [5000, 3700]
  },
  {
    pattern: /^(й)(о+)(й)$/u,
    vowel: 1,
    duration: [0.048, 0.165, 0.068],
    stretch: [0, 0.062, 0.014],
    cap: [0.052, 0.440, 0.080],
    lively: [-0.3, 5.6, -1.0],
    soft: [-0.15, 2.9, -1.5],
    trailing: [0.0, 2.0, -2.3],
    style: 'surprise',
    jawOpen: 75,
    f2Glide: [1220, 880],
    oqRange: [0.46, 0.57],
    tiltRange: [5100, 3600],
    vibrato: true
  },
  {
    pattern: /^(о+)(й)(?:й?)(о+)(й)(?:(?:й?)(о+)(й))?$/u,
    vowel: 2,
    duration: [0.085, 0.048, 0.130, 0.055, 0.115, 0.058],
    stretch: [0.02, 0, 0.042, 0, 0.038, 0],
    cap: [0.150, 0.048, 0.300, 0.055, 0.240, 0.065],
    lively: [1.6, 5.0, 1.4],
    soft: [0.8, 2.4, -1.2],
    trailing: [0.4, 1.4, -2.0],
    style: 'surprise',
    jawOpen: 65,
    oqRange: [0.47, 0.58],
    tiltRange: [4900, 3500],
    vibrato: true
  },
  {
    pattern: /^(о+)(й)$/u,
    vowel: 0,
    duration: [0.132, 0.068],
    stretch: [0.055, 0.015],
    cap: [0.420, 0.085],
    lively: [0.2, 5.2, 1.8],
    soft: [0.35, 1.4, -1.4],
    trailing: [0.10, 0.6, -2.1],
    style: 'surprise',
    jawOpen: 60,
    f2Glide: [900, 2040],
    oqRange: [0.47, 0.57],
    tiltRange: [5000, 3700],
    vibrato: true
  },
  {
    pattern: /^(а+)(й)(я+)(й)(?:(я+)(й))?$/u,
    vowel: 2,
    duration: [0.088, 0.046, 0.125, 0.052, 0.110, 0.055],
    stretch: [0.025, 0, 0.040, 0, 0.035, 0],
    cap: [0.170, 0.046, 0.280, 0.052, 0.240, 0.060],
    lively: [1.2, 5.2, 0.8],
    soft: [0.6, 2.6, -1.1],
    trailing: [0.2, 1.5, -1.9],
    style: 'pain',
    jawOpen: 82,
    oqRange: [0.46, 0.58],
    tiltRange: [5000, 3500],
    vibrato: true
  },
  {
    pattern: /^(а+)(й)(?:(а+)(й))?$/u,
    vowel: 0,
    duration: [0.132, 0.064, 0.120, 0.060],
    stretch: [0.055, 0.012, 0.045, 0.012],
    cap: [0.400, 0.080, 0.320, 0.075],
    lively: [0.3, 5.0, 1.3],
    soft: [0.3, 1.8, -1.3],
    trailing: [0.1, 0.8, -2.0],
    style: 'surprise',
    jawOpen: 85,
    f2Glide: [1250, 2060],
    oqRange: [0.47, 0.58],
    tiltRange: [4900, 3600],
    vibrato: true
  },
  {
    pattern: /^(в)(а+)(х+|у+)$/u,
    vowel: 1,
    duration: [0.056, 0.160, 0.082],
    stretch: [0, 0.068, 0.045],
    cap: [0.058, 0.520, 0.240],
    lively: [-0.3, 5.8, 1.2],
    soft: [0.0, 2.8, -1.2],
    trailing: [-0.1, 1.7, -2.1],
    style: 'surprise',
    jawOpen: 90,
    oqRange: [0.46, 0.58],
    tiltRange: [5200, 3600],
    vibrato: true
  },
  {
    pattern: /^(а+)(у{1,})$/u,
    vowel: 1,
    duration: [0.115, 0.210],
    stretch: [0.040, 0.085],
    cap: [0.280, 0.650],
    lively: [-0.3, 5.6, 2.2],
    soft: [-0.2, 3.0, -0.4],
    trailing: [-0.3, 1.9, -1.5],
    style: 'joy',
    jawOpen: 85,
    oqRange: [0.46, 0.58],
    tiltRange: [5100, 3600],
    vibrato: true
  },
  {
    pattern: /^(а+)(г)(о+)(в+)$/u,
    vowel: 2,
    duration: [0.090, 0.050, 0.195, 0.080],
    stretch: [0.025, 0, 0.075, 0.030],
    cap: [0.190, 0.050, 0.560, 0.180],
    lively: [-0.3, 5.8, 2.0],
    soft: [-0.2, 3.1, -0.3],
    trailing: [-0.2, 2.0, -1.4],
    style: 'joy',
    jawOpen: 80,
    oqRange: [0.46, 0.58],
    tiltRange: [5100, 3700],
    vibrato: true
  },
  {
    pattern: /^(т)(ю+)$/u,
    vowel: 1,
    duration: [0.062, 0.155],
    stretch: [0, 0.060],
    cap: [0.062, 0.420],
    lively: [1.4, 4.8, -1.4],
    soft: [0.6, 2.3, -1.7],
    trailing: [0.3, 1.2, -2.2],
    style: 'surprise',
    phones: ['т', 'у'],
    oqRange: [0.48, 0.60],
    tiltRange: [4800, 3400]
  },
  {
    pattern: /^(у+)(х+)(?:(т)(и+))?$/u,
    vowel: 0,
    duration: [0.150, 0.078, 0.050, 0.135],
    stretch: [0.052, 0.042, 0, 0.050],
    cap: [0.380, 0.240, 0.050, 0.340],
    lively: [0.5, 4.2, -1.2],
    soft: [0.5, 1.4, -2.0],
    trailing: [0.3, 0.6, -2.5],
    style: 'sigh',
    breath: true,
    oqRange: [0.50, 0.72],
    tiltRange: [4400, 2300],
    breathCurve: [0.05, 0.08, 0.22]
  },
  {
    pattern: /^(у+)(р+)(а+)$/u,
    vowel: 2,
    duration: [0.085, 0.058, 0.210],
    stretch: [0.032, 0.025, 0.090],
    cap: [0.220, 0.140, 0.680],
    lively: [-0.4, 6.2, 2.4],
    soft: [-0.2, 3.8, 0.4],
    trailing: [-0.2, 2.5, -0.8],
    style: 'joy',
    jawOpen: 95,
    oqRange: [0.45, 0.56],
    tiltRange: [5300, 3900],
    vibrato: true
  },
  {
    pattern: /^(б)(р)(а+)(в)(о+)$/u,
    vowel: 2,
    duration: [0.048, 0.052, 0.185, 0.050, 0.160],
    stretch: [0, 0, 0.068, 0, 0.068],
    cap: [0.048, 0.052, 0.500, 0.050, 0.480],
    lively: [-0.2, 6.0, 2.2],
    soft: [-0.1, 3.5, 0.2],
    trailing: [-0.2, 2.2, -1.0],
    style: 'joy',
    jawOpen: 90,
    oqRange: [0.45, 0.56],
    tiltRange: [5200, 3800],
    vibrato: true
  },
  {
    pattern: /^(г)(а)(й)(д)(а+)$/u,
    vowel: 4,
    duration: [0.052, 0.095, 0.048, 0.052, 0.175],
    stretch: [0, 0, 0, 0, 0.072],
    cap: [0.052, 0.120, 0.048, 0.052, 0.520],
    lively: [-0.3, 5.8, 2.0],
    soft: [-0.1, 3.2, 0.1],
    trailing: [-0.2, 2.0, -1.0],
    style: 'joy',
    jawOpen: 85,
    oqRange: [0.46, 0.57],
    tiltRange: [5200, 3800],
    vibrato: true
  },
  {
    pattern: /^(е+)(г)(е+)(г)(е+)(й)$/u,
    vowel: 4,
    duration: [0.085, 0.045, 0.105, 0.048, 0.195, 0.072],
    stretch: [0.025, 0, 0.030, 0, 0.080, 0.015],
    cap: [0.180, 0.045, 0.220, 0.048, 0.560, 0.095],
    lively: [-0.2, 6.0, 2.4],
    soft: [0.0, 3.4, 0.3],
    trailing: [-0.2, 2.2, -0.9],
    style: 'joy',
    jawOpen: 70,
    oqRange: [0.45, 0.56],
    tiltRange: [5200, 3800],
    vibrato: true
  },
  {
    pattern: /^(е+)(г)(е+)(ж?)$/u,
    vowel: 2,
    duration: [0.085, 0.048, 0.150, 0.068],
    stretch: [0.025, 0, 0.055, 0],
    cap: [0.180, 0.048, 0.380, 0.068],
    lively: [0.0, 4.6, 1.5],
    soft: [0.2, 2.4, -0.6],
    trailing: [0.0, 1.5, -1.5],
    style: 'joy',
    oqRange: [0.48, 0.59],
    tiltRange: [4700, 3400]
  },
  {
    pattern: /^(а+)(г)(е+)(й)$/u,
    vowel: 2,
    duration: [0.090, 0.048, 0.165, 0.068],
    stretch: [0.025, 0, 0.065, 0.015],
    cap: [0.180, 0.048, 0.480, 0.090],
    lively: [0.0, 5.4, 2.0],
    soft: [0.1, 2.8, -0.4],
    trailing: [-0.1, 1.8, -1.4],
    style: 'joy',
    oqRange: [0.46, 0.57],
    tiltRange: [5100, 3800],
    vibrato: true
  },
  {
    pattern: /^(г)(е+)(й)(г)(е+)(й)$/u,
    vowel: 4,
    duration: [0.052, 0.120, 0.052, 0.052, 0.175, 0.070],
    stretch: [0, 0.035, 0, 0, 0.068, 0.015],
    cap: [0.052, 0.250, 0.052, 0.052, 0.480, 0.090],
    lively: [0.2, 5.4, 2.2],
    soft: [0.1, 2.8, -0.4],
    trailing: [0.0, 1.7, -1.4],
    style: 'joy',
    oqRange: [0.46, 0.57],
    tiltRange: [5100, 3800],
    vibrato: true
  },
  {
    pattern: /^(г?)(е+)(й)$/u,
    vowel: 1,
    duration: [0.055, 0.150, 0.066],
    stretch: [0, 0.065, 0.015],
    cap: [0.055, 0.480, 0.085],
    lively: [0.2, 4.8, 1.8],
    soft: [0.2, 2.2, -0.7],
    trailing: [0.0, 1.2, -1.6],
    style: 'joy',
    jawOpen: 55,
    oqRange: [0.46, 0.57],
    tiltRange: [5000, 3800],
    vibrato: true
  },
  {
    pattern: /^(а+)(г)(а+)$/u,
    vowel: 2,
    duration: [0.082, 0.048, 0.155],
    stretch: [0.045, 0, 0.080],
    cap: [0.260, 0.052, 0.620],
    lively: [0.0, 3.8, 1.5],
    soft: [0.25, 2.3, -0.6],
    trailing: [0.0, 1.5, -1.6],
    style: 'joy',
    jawOpen: 55,
    oqRange: [0.50, 0.60],
    tiltRange: [4500, 3300],
    vibrato: true
  },
  {
    pattern: /^(к)(у+)(к)(у+)$/u,
    vowel: 3,
    duration: [0.055, 0.110, 0.058, 0.160],
    stretch: [0, 0.030, 0, 0.065],
    cap: [0.055, 0.220, 0.058, 0.460],
    lively: [1.4, 5.2, 1.6],
    soft: [0.8, 2.8, -0.6],
    trailing: [0.4, 1.8, -1.6],
    style: 'joy',
    oqRange: [0.48, 0.59],
    tiltRange: [4800, 3500],
    vibrato: true
  },
  {
    pattern: /^(т)(у+)(к)(т)(у+)(к)$/u,
    vowel: 4,
    duration: [0.052, 0.090, 0.056, 0.052, 0.105, 0.062],
    stretch: [0, 0.02, 0, 0, 0.03, 0],
    cap: [0.052, 0.160, 0.056, 0.052, 0.200, 0.062],
    lively: [1.0, 3.8, 0.6],
    soft: [0.5, 2.0, -0.8],
    trailing: [0.2, 1.2, -1.4],
    style: 'joy',
    oqRange: [0.49, 0.60],
    tiltRange: [4600, 3400]
  },
  {
    pattern: /^(т)(а{2,})(к+)$/u,
    vowel: 1,
    duration: [0.052, 0.195, 0.072],
    stretch: [0, 0.095, 0.020],
    cap: [0.052, 0.720, 0.140],
    lively: [0.2, 4.6, 1.2],
    soft: [0.0, 2.4, -0.8],
    trailing: [-0.2, 1.4, -1.8],
    style: 'joy',
    jawOpen: 88,
    oqRange: [0.47, 0.59],
    tiltRange: [5000, 3500],
    vibrato: true
  },
  {
    pattern: /^(д)(а{2,})$/u,
    vowel: 1,
    duration: [0.052, 0.195],
    stretch: [0, 0.095],
    cap: [0.052, 0.750],
    lively: [0.2, 4.8, 1.4],
    soft: [0.0, 2.4, -0.9],
    trailing: [-0.2, 1.4, -1.8],
    style: 'joy',
    jawOpen: 88,
    oqRange: [0.47, 0.59],
    tiltRange: [5000, 3500],
    vibrato: true
  },
  {
    pattern: /^(н)(і{2,})$/u,
    vowel: 1,
    duration: [0.056, 0.200],
    stretch: [0, 0.095],
    cap: [0.056, 0.760],
    lively: [0.6, 5.2, -0.6],
    soft: [0.3, 2.6, -1.5],
    trailing: [0.0, 1.5, -2.2],
    style: 'surprise',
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
    duration: [0.052, 0.145],
    stretch: [0, 0],
    cap: [0.052, 0.145],
    lively: [0.0, 3.5, 1.2],
    soft: [-0.3, 1.5, -0.9],
    trailing: [-0.4, 0.8, -1.7],
    style: 'surprise',
    oqRange: [0.51, 0.63],
    tiltRange: [4200, 3000],
    contextualPunctOnly: true
  },
  // Подовжені голосні та контекстні о!/а?!/у!/е?
  {
    pattern: /^(а{2,})$/u,
    vowel: 0,
    duration: [0.200],
    stretch: [0.105],
    cap: [0.850],
    lively: [0.2, 5.1, 1.2],
    soft: [-0.3, 2.5, -1.5],
    trailing: [-0.4, 1.6, -2.4],
    style: 'surprise',
    jawOpen: 95,
    oqRange: [0.46, 0.60],
    tiltRange: [5100, 3300],
    breathCurve: [0.08, 0.02, 0.07],
    vibrato: true
  },
  {
    pattern: /^(о{2,})$/u,
    vowel: 0,
    duration: [0.200],
    stretch: [0.105],
    cap: [0.850],
    lively: [-0.3, 5.4, 1.6],
    soft: [-0.4, 2.8, -1.2],
    trailing: [-0.4, 1.8, -2.1],
    style: 'surprise',
    jawOpen: 70,
    oqRange: [0.47, 0.61],
    tiltRange: [4800, 3100],
    breathCurve: [0.08, 0.02, 0.07],
    vibrato: true
  },
  {
    pattern: /^(у{2,})$/u,
    vowel: 0,
    duration: [0.195],
    stretch: [0.100],
    cap: [0.820],
    lively: [-0.2, 4.3, -0.4],
    soft: [-0.4, 2.3, -1.4],
    trailing: [-0.5, 1.5, -2.2],
    style: 'surprise',
    oqRange: [0.50, 0.64],
    tiltRange: [4200, 2700],
    vibrato: true
  },
  {
    pattern: /^(е{2,})$/u,
    vowel: 0,
    duration: [0.190],
    stretch: [0.095],
    cap: [0.780],
    lively: [0.2, 1.4, -0.5],
    soft: [-0.3, 0.6, -0.8],
    trailing: [-0.4, 0.2, -1.4],
    style: 'hum',
    oqRange: [0.56, 0.69],
    tiltRange: [3400, 2400],
    breathCurve: [0.03, 0.04, 0.09],
    vibrato: true
  },
  {
    pattern: /^(і{2,})$/u,
    vowel: 0,
    duration: [0.190],
    stretch: [0.095],
    cap: [0.780],
    lively: [0.0, 5.2, 0.8],
    soft: [-0.2, 2.6, -1.0],
    trailing: [-0.3, 1.6, -1.9],
    style: 'surprise',
    oqRange: [0.48, 0.61],
    tiltRange: [4700, 3300],
    vibrato: true
  },
  {
    pattern: /^([яюєї]{2,})$/u,
    vowel: 0,
    duration: [0.190],
    stretch: [0.095],
    cap: [0.780],
    lively: [0.0, 5.2, 1.0],
    soft: [-0.2, 2.6, -1.0],
    trailing: [-0.3, 1.6, -1.9],
    style: 'surprise',
    oqRange: [0.47, 0.60],
    tiltRange: [4900, 3300],
    vibrato: true
  },
  // Контекстні однобуквені вигуки (лише перед !, ?, …)
  {
    pattern: /^(о)$/u,
    vowel: 0,
    duration: [0.165],
    stretch: [0],
    cap: [0.165],
    lively: [-0.3, 5.2, 1.5],
    soft: [-0.3, 2.6, -1.0],
    trailing: [-0.3, 1.6, -1.9],
    style: 'surprise',
    jawOpen: 65,
    oqRange: [0.47, 0.59],
    tiltRange: [4800, 3400],
    breathCurve: [0.08, 0.02, 0.05],
    contextualPunctOnly: true
  },
  {
    pattern: /^(а)$/u,
    vowel: 0,
    duration: [0.165],
    stretch: [0],
    cap: [0.165],
    lively: [0.1, 4.9, 1.4],
    soft: [-0.2, 2.4, -1.2],
    trailing: [-0.3, 1.5, -2.0],
    style: 'surprise',
    jawOpen: 90,
    oqRange: [0.46, 0.58],
    tiltRange: [5000, 3600],
    breathCurve: [0.09, 0.02, 0.05],
    contextualPunctOnly: true
  },
  {
    pattern: /^(у)$/u,
    vowel: 0,
    duration: [0.165],
    stretch: [0],
    cap: [0.165],
    lively: [-0.2, 4.3, -0.4],
    soft: [-0.4, 2.2, -1.3],
    trailing: [-0.5, 1.4, -2.1],
    style: 'surprise',
    oqRange: [0.50, 0.62],
    tiltRange: [4200, 2900],
    contextualPunctOnly: true
  },
  {
    pattern: /^(е)$/u,
    vowel: 0,
    duration: [0.160],
    stretch: [0],
    cap: [0.160],
    lively: [0.2, 3.6, 1.0],
    soft: [-0.2, 1.6, -0.9],
    trailing: [-0.3, 0.8, -1.6],
    style: 'surprise',
    oqRange: [0.51, 0.63],
    tiltRange: [4300, 3000],
    contextualPunctOnly: true
  },
  // Зітхання, полегшення, огида та презирство
  {
    pattern: /^(о+)(х+)(о+)(х+)$/u,
    vowel: 2,
    duration: [0.120, 0.070, 0.145, 0.095],
    stretch: [0.035, 0.025, 0.045, 0.055],
    cap: [0.250, 0.140, 0.340, 0.300],
    lively: [0.6, 2.4, -1.6],
    soft: [0.6, 0.4, -2.2],
    trailing: [0.4, 0.0, -2.8],
    style: 'sigh',
    breath: true,
    oqRange: [0.55, 0.78],
    tiltRange: [3700, 1850],
    breathCurve: [0.05, 0.11, 0.25]
  },
  {
    pattern: /^(а+)(х{2,})(а+)(х+)$/u, // "Ахах" is a laugh.
    vowel: 2,
    duration: [0.115, 0.068, 0.140, 0.092],
    stretch: [0.032, 0.025, 0.045, 0.055],
    cap: [0.240, 0.140, 0.330, 0.290],
    lively: [0.6, 2.8, -1.5],
    soft: [0.5, 0.6, -2.1],
    trailing: [0.3, 0.1, -2.7],
    style: 'sigh',
    breath: true,
    oqRange: [0.54, 0.76],
    tiltRange: [3900, 1950],
    breathCurve: [0.05, 0.10, 0.24]
  },
  {
    pattern: /^(е+)(х+)(е+)(х+)$/u,
    vowel: 2,
    duration: [0.115, 0.068, 0.140, 0.092],
    stretch: [0.030, 0.025, 0.045, 0.055],
    cap: [0.240, 0.140, 0.330, 0.290],
    lively: [0.7, 2.4, -1.7],
    soft: [0.5, 0.2, -2.4],
    trailing: [0.3, -0.1, -2.9],
    style: 'sigh',
    breath: true,
    oqRange: [0.56, 0.78],
    tiltRange: [3600, 1850],
    breathCurve: [0.05, 0.10, 0.24]
  },
  {
    pattern: /^(х)(у+)(х+)$/u,
    vowel: 1,
    duration: [0.068, 0.150, 0.105],
    stretch: [0, 0.050, 0.065],
    cap: [0.068, 0.360, 0.340],
    lively: [1.0, 2.8, -2.6],
    soft: [0.7, 0.8, -2.8],
    trailing: [0.5, 0.3, -3.1],
    style: 'sigh',
    breath: true,
    oqRange: [0.56, 0.80],
    tiltRange: [3500, 1750],
    breathCurve: [0.14, 0.16, 0.28]
  },
  {
    pattern: /^(о+)(х+)$/u,
    vowel: 0,
    duration: [0.155, 0.100],
    stretch: [0.055, 0.070],
    cap: [0.420, 0.360],
    lively: [0.6, 2.4, -1.6],
    soft: [0.65, 0.2, -2.35],
    trailing: [0.50, -0.1, -2.95],
    style: 'sigh',
    breath: true,
    oqRange: [0.55, 0.78],
    tiltRange: [3700, 1850],
    breathCurve: [0.04, 0.11, 0.26],
    vibrato: true
  },
  {
    pattern: /^(е+)(х+)$/u,
    vowel: 0,
    duration: [0.152, 0.098],
    stretch: [0.052, 0.068],
    cap: [0.410, 0.350],
    lively: [0.8, 2.5, -1.7],
    soft: [0.60, 0.1, -2.65],
    trailing: [0.40, -0.2, -3.05],
    style: 'sigh',
    breath: true,
    oqRange: [0.56, 0.78],
    tiltRange: [3600, 1850],
    breathCurve: [0.04, 0.10, 0.25],
    vibrato: true
  },
  {
    pattern: /^(і+)(х+)$/u,
    vowel: 0,
    duration: [0.148, 0.095],
    stretch: [0.050, 0.065],
    cap: [0.380, 0.320],
    lively: [0.6, 3.0, -1.5],
    soft: [0.4, 0.5, -2.4],
    trailing: [0.2, 0.0, -2.9],
    style: 'sigh',
    breath: true,
    oqRange: [0.55, 0.76],
    tiltRange: [3800, 1950],
    breathCurve: [0.04, 0.10, 0.24]
  },
  {
    pattern: /^(ф)(ю+)(х*)$/u,
    vowel: 1,
    duration: [0.075, 0.175, 0.080],
    stretch: [0, 0.060, 0.045],
    cap: [0.075, 0.440, 0.240],
    lively: [1.4, 3.2, -2.6],
    soft: [0.9, 1.0, -2.8],
    trailing: [0.6, 0.3, -3.0],
    style: 'sigh',
    phones: ['ф', 'у', 'х'],
    breath: true,
    oqRange: [0.55, 0.79],
    tiltRange: [3600, 1780],
    breathCurve: [0.14, 0.15, 0.26]
  },
  {
    pattern: /^(т)(ь?)(х|ф)(у+)$/u,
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
    pattern: /^(п)(ф)(у+)$/u,
    vowel: 2,
    duration: [0.052, 0.075, 0.155],
    stretch: [0, 0.025, 0.055],
    cap: [0.052, 0.150, 0.380],
    lively: [2.2, 1.4, -3.1],
    soft: [1.5, 0.5, -2.8],
    trailing: [1.0, 0.2, -3.0],
    style: 'disgust',
    oqRange: [0.54, 0.74],
    tiltRange: [3900, 2050],
    breathCurve: [0.08, 0.10, 0.18]
  },
  {
    pattern: /^(ф)(е+|у+)$/u,
    vowel: 1,
    duration: [0.075, 0.165],
    stretch: [0, 0.068],
    cap: [0.075, 0.480],
    lively: [2.2, 1.5, -3.2],
    soft: [1.5, 0.5, -2.8],
    trailing: [1.0, 0.2, -3.0],
    style: 'disgust',
    oqRange: [0.54, 0.74],
    tiltRange: [3900, 2050],
    breathCurve: [0.06, 0.08, 0.16],
    vibrato: true
  },
  {
    pattern: /^(б)(е{2,})$/u,
    vowel: 1,
    duration: [0.056, 0.190],
    stretch: [0, 0.082],
    cap: [0.056, 0.580],
    lively: [1.6, 0.8, -3.1],
    soft: [1.0, 0.0, -2.8],
    trailing: [0.6, -0.3, -3.0],
    style: 'disgust',
    oqRange: [0.56, 0.76],
    tiltRange: [3600, 1850],
    breathCurve: [0.05, 0.08, 0.16]
  },
  {
    pattern: /^(п)(х)(е+)$/u,
    vowel: 2,
    duration: [0.048, 0.072, 0.130],
    stretch: [0, 0.025, 0.050],
    cap: [0.048, 0.140, 0.340],
    lively: [1.6, 0.6, -2.8],
    soft: [1.0, 0.0, -2.6],
    trailing: [0.6, -0.2, -2.9],
    style: 'scoff',
    breath: true,
    oqRange: [0.56, 0.76],
    tiltRange: [3700, 1950],
    breathCurve: [0.12, 0.14, 0.20]
  },
  // Роздуми та вагання
  {
    pattern: /^(м{2,})$/u,
    vowel: 0,
    duration: [0.155],
    stretch: [0.095],
    cap: [0.800],
    lively: [0.0, 3.0, 0.2],
    soft: [-0.65, 1.6, -0.75],
    trailing: [-0.5, 1.9, -1.8],
    style: 'hum',
    oqRange: [0.62, 0.72],
    tiltRange: [2900, 2300],
    vibrato: true
  },
  {
    pattern: /^(е+)(м{2,})$/u,
    vowel: 0,
    duration: [0.145, 0.150],
    stretch: [0.055, 0.070],
    cap: [0.420, 0.520],
    lively: [0.0, 1.6, -0.4],
    soft: [-0.4, 0.6, -0.8],
    trailing: [-0.5, 0.2, -1.4],
    style: 'hum',
    oqRange: [0.58, 0.72],
    tiltRange: [3200, 2300],
    vibrato: true
  },
  {
    pattern: /^(к)(х+)(м+)(?:(к)(х+)(м+))?$/u,
    vowel: 2,
    duration: [0.045, 0.068, 0.125, 0.042, 0.062, 0.135],
    stretch: [0, 0.025, 0.065, 0, 0.020, 0.065],
    cap: [0.045, 0.140, 0.420, 0.042, 0.120, 0.440],
    lively: [-0.4, 2.0, 1.0],
    soft: [-1.1, 0.6, 1.2],
    trailing: [-0.8, 0.9, -0.4],
    style: 'hum',
    breath: true,
    oqRange: [0.60, 0.71],
    tiltRange: [3000, 2350],
    breathCurve: [0.10, 0.06, 0.10]
  },
  {
    pattern: /^([гх])(м+)$/u,
    vowel: 1,
    duration: [0.054, 0.148],
    stretch: [0, 0.088],
    cap: [0.054, 0.720],
    lively: [-0.4, 2.2, 1.1],
    soft: [-1.25, 0.6, 1.3],
    trailing: [-0.9, 1.0, -0.35],
    style: 'hum',
    oqRange: [0.60, 0.71],
    tiltRange: [3000, 2350],
    vibrato: true
  },
  // Фізичні реакції, звуконаслідування, тиша, сміх
  {
    pattern: /^(б)(р{2,})$/u,
    vowel: 1,
    duration: [0.052, 0.215],
    stretch: [0, 0.095],
    cap: [0.052, 0.680],
    lively: [0.5, 1.8, -2.2],
    soft: [0.2, 1.2, -2.4],
    trailing: [0.0, 0.8, -2.8],
    style: 'shiver',
    phones: ['б', 'р']
  },
  {
    pattern: /^([тпц])(с{2,})$/u,
    vowel: 1,
    duration: [0.042, 0.240],
    stretch: [0, 0.090],
    cap: [0.042, 0.720],
    lively: [0, 0, 0],
    soft: [0, 0, 0],
    trailing: [0, 0, 0],
    style: 'shush',
    phones: ['т', 'с']
  },
  {
    pattern: /^(ц)(и)(т)(ь?)$/u,
    vowel: 1,
    duration: [0.058, 0.085, 0.068, 0],
    stretch: [0, 0.025, 0, 0],
    cap: [0.058, 0.160, 0.080, 0],
    lively: [0, 0, 0],
    soft: [0, 0, 0],
    trailing: [0, 0, 0],
    style: 'shush'
  },
  {
    pattern: /^(к)(и)(ш+)$/u,
    vowel: 2,
    duration: [0.055, 0.075, 0.200],
    stretch: [0, 0, 0.075],
    cap: [0.055, 0.075, 0.560],
    lively: [0, 0, 0],
    soft: [0, 0, 0],
    trailing: [0, 0, 0],
    style: 'shush'
  },
  {
    pattern: /^(ш{2,})$/u,
    vowel: 0,
    duration: [0.250],
    stretch: [0.095],
    cap: [0.740],
    lively: [0, 0, 0],
    soft: [0, 0, 0],
    trailing: [0, 0, 0],
    style: 'shush',
    phones: ['ш']
  },
  {
    pattern: /^(п)(ф{2,})$/u,
    vowel: 1,
    duration: [0.055, 0.195],
    stretch: [0, 0.080],
    cap: [0.055, 0.580],
    lively: [0, 0, 0],
    soft: [0, 0, 0],
    trailing: [0, 0, 0],
    style: 'scoff',
    phones: ['п', 'ф']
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
    pattern: /^(?:х[еє]х+|к+х+е+(?:к+х+е+)*|(?:х+[еє]+){2,}х*)$/u,
    vowel: 1,
    duration: [0.050, 0.088],
    stretch: [0, 0.018],
    cap: [0.06, 0.13],
    lively: [1.5, 2.4, -1.1],
    soft: [0.9, 1.6, -1.5],
    trailing: [0.4, 0.9, -2.0],
    style: 'laugh',
    laughKind: 'chuckle',
    syllablePattern: /(к?)(х+)([еє]+)(х+$)?/gu,
    syllableDur: [0.042, 0.052, 0.084, 0.048],
    syllableStretch: [0.006, 0.010, 0.020, 0.008],
    oqRange: [0.54, 0.68],
    tiltRange: [4100, 2750]
  },
  {
    pattern: /^(?:і+(?:[гх][иі]+)+|(?:[гх][иі]){2,}[иі]*)$/u,
    vowel: 1,
    duration: [0.042, 0.076],
    stretch: [0, 0.018],
    cap: [0.05, 0.11],
    lively: [3.2, 4.8, 0.4],
    soft: [2.2, 3.4, -0.4],
    trailing: [1.5, 2.2, -1.2],
    style: 'laugh',
    laughKind: 'giggle',
    syllablePattern: /([гх])([иі]+)|(і+)/gu,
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
    pattern: /^(?:а+(?:[гх]+а+){2,}х*|а+(?:ха+)+х+|х+а+х*|(?:[гх]+[аіео]+){2,}х*)$/u,
    vowel: 1,
    duration: [0.048, 0.095],
    stretch: [0, 0.02],
    cap: [0.06, 0.18],
    lively: [3.2, 4.5, -0.8],
    soft: [2.0, 2.8, -1.2],
    trailing: [1.4, 2.0, -1.8],
    style: 'laugh',
    laughKind: 'open',
    syllablePattern: /([гх])([аіео]+)|(а+)|(х)х*$/gu,
    syllableDur: [0.048, 0.095, 0.082],
    syllableStretch: [0.010, 0.024, 0.020],
    oqRange: [0.48, 0.62],
    tiltRange: [5000, 3550]
  },
  {
    pattern: /^(м)(я+)(у+)$/u,
    vowel: 1,
    duration: [0.062, 0.155, 0.145],
    stretch: [0, 0.060, 0.060],
    cap: [0.062, 0.420, 0.420],
    lively: [0.6, 5.4, 0.6],
    soft: [0.4, 2.8, -0.8],
    trailing: [0.2, 1.8, -1.6],
    style: 'joy',
    oqRange: [0.48, 0.60],
    tiltRange: [4800, 3300],
    vibrato: true
  },
  {
    pattern: /^(г)(а+)(в+)$/u,
    vowel: 1,
    duration: [0.054, 0.135, 0.075],
    stretch: [0, 0.045, 0.025],
    cap: [0.054, 0.340, 0.170],
    lively: [0.4, 5.0, -1.2],
    soft: [0.2, 2.4, -1.6],
    trailing: [0.0, 1.4, -2.0],
    style: 'joy',
    jawOpen: 85,
    oqRange: [0.46, 0.58],
    tiltRange: [5000, 3500]
  },
  {
    pattern: /^(м)(у{2,})$/u,
    vowel: 1,
    duration: [0.062, 0.210],
    stretch: [0, 0.095],
    cap: [0.062, 0.740],
    lively: [-0.3, 2.8, -0.6],
    soft: [-0.5, 1.5, -1.1],
    trailing: [-0.5, 0.8, -1.8],
    style: 'hum',
    oqRange: [0.54, 0.68],
    tiltRange: [3600, 2400],
    vibrato: true
  }
];

export const EN_WORDS: Record<string, string> = {
  'hello': 'хелоу', 'world': 'ворлд', 'using': 'юзінґ', 'pure': 'пюр', 'web': 'веб', 'audio': 'одіо',
  'api': 'ейпіай', 'speaking': 'спікінґ', 'am': 'ем', 'the': 'зе', 'is': 'із', 'you': 'ю', 'how': 'хау',
  'are': 'ар', 'i': 'ай', 'test': 'тест', 'english': 'інґліш', 'speech': 'спіч', 'voice': 'войс'
};

export const EN_RULES: Array<[RegExp, string]> = [
  [/tion/g, 'шн'], [/sh/g, 'ш'], [/ch/g, 'ч'], [/th/g, 'з'], [/ph/g, 'ф'], [/ck/g, 'к'], [/qu/g, 'кв'],
  [/oo/g, 'у'], [/ee/g, 'і'], [/ea/g, 'і'], [/c(?=[eiy])/g, 'с'],
  [/a/g, 'е'], [/b/g, 'б'], [/c/g, 'к'], [/d/g, 'д'], [/e/g, 'е'], [/f/g, 'ф'], [/g/g, 'ґ'], [/h/g, 'х'],
  [/i/g, 'і'], [/j/g, 'ж'], [/k/g, 'к'], [/l/g, 'л'], [/m/g, 'м'], [/n/g, 'н'], [/o/g, 'о'], [/p/g, 'п'],
  [/q/g, 'к'], [/r/g, 'р'], [/s/g, 'с'], [/t/g, 'т'], [/u/g, 'а'], [/v/g, 'в'], [/w/g, 'в'], [/x/g, 'кс'],
  [/y/g, 'і'], [/z/g, 'з']
];

export const SPEECH_PRESETS = [
  { label: 'К, Т, Д та Ж', text: 'Ка, та, да. Кіт, тік, дід. Ку, ту, ду. Бік, біт. Жар, шар. Жук, шум. Межа́. Ніж.' },
  { label: 'Ю та У', text: 'Ю́ля. У́ля. Люк. Лук. П’ю. Лю́ди. Бюро́. Воюва́ти. Я́на. Є́ва. Ї́жа.' },
  { label: 'Приголосні', text: 'Джмі́ль бі́ля кві́тки. Чу́єш дзві́н? Життя́. Знання́.' },
  { label: 'Реакції NPC', text: 'Ого́?! Гммм, ціка́во… М-м-м, сма́чно! Егеге́й, гайда́! Брр, хо́лодно! Ха-ха-ха!' },
  { label: 'Вигуки', text: 'Ой! Ти мене́ наляка́в! Йой, отако́ї?! Аууу, аго́в! Хух… Тсс, ти́хо! Урааа!' },
  { label: 'Затяжні вигуки', text: 'Ааааа! Ооооо, ваууу! Таааак! Ніііі… Еммм, кхм-кхм… Пффф, беее! Бравооо!' },
  { label: 'Види сміху', text: 'Ха-ха-ха! Хі-хі-хі, ой! Хех, ну ти даєш… Пф-ха! Хо-хо-хо! Муа-ха-ха! Ахахахаха!' },
  { label: 'Числа та відмінки', text: '1234! Шо́стий, бі́льше шести́! Бі́льше 6, до 25, між 2 і 3. 6-й день, у 2024 ро́ці, 1234-й.' },
  { label: 'Тест емоцій', text: 'Слу́хай, ти це чу́єш? Я не мо́жу пові́рити, що все ви́йшло са́ме та́к.' },
  { label: 'Привітання', text: 'Привіт! Як твої справи? Сьогодні чудовий день.' },
  { label: 'Робот-асистент', text: 'Система працює стабільно. Усі модулі активовано.' },
  { label: 'Питання (?)', text: 'Ти чуєш мене зараз? Інтонація питання працює чудово!' },
  { label: 'Акцент і наголос', text: '**Ти** знайшо́в горі́х? Ти знайшо́в **горі́х**? Я ба́чу за́мок. На две́рях — замо́к.' },
  { label: 'English test', text: 'Hello world! I am speaking using pure Web Audio API.' }
];

export type SongPresetKey = 'garden' | 'cave' | 'owl' | 'puddle' | 'bereza' | 'vecher' | 'morning' | 'starlight';

export const SONG_PRESETS: Record<SongPresetKey, { label: string; bpm: number; transpose: string; vibrato: boolean; style: string; lang?: 'uk' | 'ru' | 'en'; score: string }> = {
  garden: {
    label: 'Ягоди на світанку (UK)',
    bpm: 132, transpose: '0', vibrato: false, style: 'dance', lang: 'uk',
    score: [
      'Со́н C4 0.5', '+це E4 0.5', 'ся́ G4 1', '+є E4 0.5', '- 0.5',
      'Сад D4 0.5', 'спі F4 0.5', '+ва́ G4 1', '+є C4 0.5', '- 0.5',
      'Я́ E4 0.5', '+го F4 0.5', '+ди G4 0.5', 'чер A4 0.5', '+во́ B4 1', '+ні G4 0.5', '- 0.5',
      'Лі́ A4 0.5', '+то G4 0.5', 'на E4 0.5', 'до D4 0.5', '+ло́ C4 1.5', '+ні C4 0.5'
    ].join('\n')
  },
  cave: {
    label: 'Кристал у печері (UK)',
    bpm: 97, transpose: '-12', vibrato: false, style: 'march', lang: 'uk',
    score: [
      'Сві́т D4 1', '+ла D4 0.5', 'не F4 0.5', '+ма́ A4 1.5', '- 0.5',
      'На C4 0.5', '+вко́ D4 1', '+ло F4 0.5', 'пі E4 0.5', '+тьма́ D4 1.5',
      '- 0.5', 'Крис A4 0.5', '+та́л Bb4 1', 'бли A4 0.5', '+щи́ть F4 1.5',
      'А G4 0.5', 'по́ F4 0.5', '+лум E4 0.5', '+’я F4 0.5', 'трем E4 0.5', '+ти́ть D4 1.5'
    ].join('\n')
  },
  owl: {
    label: 'Колискова для сови (UK)',
    bpm: 72, transpose: 'auto', vibrato: true, style: 'lullaby', lang: 'uk',
    score: [
      'Спи A3 1.5', 'мо C4 0.5', '+я́ E4 1', 'со D4 1', '+ва́ C4 2',
      'Сти́х G3 1.5', '+ла A3 0.5', 'вже C4 1', 'тра B3 1', '+ва́ A3 2', '- 1',
      'Мі́ C4 1.5', '+сяць D4 0.5', 'край F4 1', 'вік E4 1', '+на́ D4 2',
      'Ніч B3 1.5', 'та B3 0.5', '+ка́ C4 1', 'яс G3 1', '+на́ F3 3'
    ].join('\n')
  },
  puddle: {
    label: 'Місяць у калюжі (UK)',
    bpm: 104, transpose: 'auto', vibrato: false, style: 'dance', lang: 'uk',
    score: [
      'Мі́ E4 0.5', '+сяць G4 0.5', 'впав A4 0.5', 'у G4 0.5', 'ка E4 0.5', '+лю́ E4 0.5', '+жу D4 1.5', '- 0.5',
      'Я E4 0.5', 'ді D4 0.5', '+ста C4 0.5', '+ну́ E4 0.5', '- 0.5', 'я G4 0.5', 'дру́ A4 0.5', '+жу C4 1.5',
      'Хай G4 0.5', 'блу A4 0.5', '+ка́ G4 0.5', '+є E4 0.5', 'по G4 0.5', 'во A4 0.5', '+ді́ G4 1.5', '- 0.5',
      'Ми́ E4 0.5', 'тут D4 0.5', 'а C4 0.5', 'він D4 0.5', '- 0.5', 'на E4 0.5', 'дні́ C4 2',
      'Ра́ A4 0.5', '+нок G4 0.5', 'ста́ A4 0.5', '+вить G4 0.5', 'са E4 0.5', '+мо G4 0.5', '+ва́р A4 1.5', '- 0.5',
      'Мі́ A4 0.5', '+сяць G4 0.5', 'ті́ F4 0.5', '+ка F4 0.5', '+є E4 0.5', 'як E4 0.5', 'па́р D4 1.5', '- 0.5',
      'Зі́ G4 0.5', '+рки A4 0.5', 'ті́ G4 0.5', '+хо E4 0.5', 'роз G4 0.5', '+бре A4 0.5', '+ли́сь B4 1.5', '- 0.5',
      'Я G4 0.5', 'до E4 0.5', 'ньо́ D4 0.5', '+го C4 0.5', 'ус E4 0.5', '+мі G4 0.5', '+хни́сь C4 2'
    ].join('\n')
  },
  bereza: {
    label: 'Белая берёза (RU)',
    bpm: 84, transpose: 'auto', vibrato: true, style: 'lullaby', lang: 'ru',
    score: [
      'Бе́ A3 1', '+ла C4 0.5', '+я E4 0.5', 'бе D4 0.5', '+рё E4 1', '+за C4 1.5', '- 0.5',
      'У G3 0.5', 'мо A3 0.5', '+е C4 1', '+го́ B3 0.5', 'ок C4 0.5', '+на́ A3 2', '- 1',
      'Вет C4 1', '+ром D4 0.5', 'ти́ E4 0.5', '+хо G4 1', 'ды́ F4 1', '+шит E4 1.5',
      'А D4 0.5', 'под C4 0.5', 'не́й B3 1', 'тра C4 0.5', '+ва́ A3 2.5'
    ].join('\n')
  },
  vecher: {
    label: 'Тихий вечер (RU)',
    bpm: 112, transpose: '0', vibrato: false, style: 'dance', lang: 'ru',
    score: [
      'Со́л C4 0.5', '+нце E4 0.5', 'та́ G4 1', '+ет E4 0.5', '- 0.5',
      'Ве́ D4 0.5', '+чер F4 0.5', 'на G4 1', '+ста́л C4 0.5', '- 0.5',
      'Звё E4 0.5', '+зды F4 0.5', 'све́ G4 0.5', '+тят A4 0.5', 'на́д B4 1', 'во G4 0.5', '+до́й C4 1', '- 0.5'
    ].join('\n')
  },
  morning: {
    label: 'Morning Light (US)',
    bpm: 108, transpose: '0', vibrato: false, style: 'dance', lang: 'en',
    score: [
      'Morn C4 0.5', '+ing E4 0.5', 'light G4 1', 'shines E4 0.5', '- 0.5',
      'Clear D4 0.5', 'blue F4 0.5', 'sky G4 1', 'bright C4 0.5', '- 0.5',
      'Wa E4 0.5', '+ter F4 0.5', 'flows G4 0.5', 'o A4 0.5', '+ver B4 1', 'stones G4 0.5', '- 0.5',
      'Sing A4 0.5', 'this G4 0.5', 'sweet E4 0.5', 'song D4 0.5', 'to C4 1', 'day C4 1'
    ].join('\n')
  },
  starlight: {
    label: 'Twinkle Star (US)',
    bpm: 92, transpose: 'auto', vibrato: true, style: 'lullaby', lang: 'en',
    score: [
      'Twin C4 1', '+kle C4 1', 'lit G4 1', '+tle G4 1', 'star A4 1', 'now A4 1', 'bright G4 2',
      'How F4 1', 'I F4 1', 'won E4 1', '+der E4 1', 'what D4 1', 'you D4 1', 'are C4 2'
    ].join('\n')
  }
};

export type ChoirSongKey =
  | 'dawn'
  | 'night'
  | 'field'
  | 'shchedryk'
  | 'sunny'
  | 'ru_evening'
  | 'ru_morning'
  | 'ru_dance'
  | 'ru_ulybka'
  | 'ru_vagon'
  | 'en_horizon'
  | 'en_lullaby'
  | 'en_cant_touch';

export interface ChoirBar {
  lead: string[];
  notes?: string[];
  section?: string;
  rap?: boolean;
  backing?: Record<string, string[]>;
  whistle?: Array<[number, string, number]>;
}

export interface ChoirArrangement {
  label: string;
  bpm: number;
  meter: number;
  style: string;
  lang?: 'uk' | 'ru' | 'en';
  feel?: string;
  percussion?: boolean;
  bars: ChoirBar[];
}

export const CHOIR_SONGS: Record<ChoirSongKey, ChoirArrangement> = {
  dawn: {
    label: 'Ягоди на світанку · 4/4',
    bpm: 114, meter: 4, style: 'dance',
    bars: [
      { lead: ['Ра́ C4 1', '+нок E4 1', 'роз G4 2'], notes: ['E4', 'G4', 'C3'] },
      { lead: ['+кві G4 0.5', '+та́ A4 1.5', '+є G4 1', '- 1'], notes: ['D4', 'B4', 'G3'] },
      { lead: ['Сад A4 1', 'ме E4 1', '+ні́ C4 2'], notes: ['C4', 'E4', 'A3'] },
      { lead: ['спі F4 0.5', '+ва́ A4 2', '+є F4 1', '- 0.5'], notes: ['C4', 'F4', 'F3'] },
      { lead: ['Я́ G4 1', '+го E4 0.5', '+ди C4 2.5'], notes: ['E4', 'G4', 'C3'] },
      { lead: ['чер F4 0.5', '+во́ A4 2', '+ні G4 1', '- 0.5'], notes: ['C4', 'A4', 'F3'] },
      { lead: ['Лі́ G4 1', '+то D4 1', 'на B4 2'], notes: ['D4', 'G4', 'G3'] },
      { lead: ['до E4 0.5', '+ло́ G4 1.5', '+ні C4 2'], notes: ['E4', 'G4', 'C3'] },
      { lead: ['Я́ G4 1', '+го A4 0.5', '+ди G4 1.5', '- 1'], notes: ['E4', 'G4', 'C3'], section: 'chorus' },
      { lead: ['Я́ E4 1', '+го F4 0.5', '+ди E4 1.5', '- 1'], notes: ['E4', 'G4', 'C3'], section: 'chorus' },
      { lead: ['Лі́ A4 1', '+то G4 0.5', 'на F4 0.5', 'до E4 1', '+ло́ F4 1'], notes: ['C4', 'A4', 'F3'], section: 'chorus' },
      { lead: ['+нях E4 2', '- 2'], notes: ['E4', 'G4', 'C3'], section: 'chorus' },
      { lead: ['Со́н G4 1', '+це A4 0.5', 'смі G4 0.5', '+є́ E4 1', '+ться G4 1'], notes: ['E4', 'G4', 'C3'], section: 'chorus' },
      { lead: ['у A4 0.5', 'зе G4 0.5', '+ле́ F4 1', '+них F4 2'], notes: ['C4', 'A4', 'F3'], section: 'chorus' },
      { lead: ['кро́ D4 1', '+нах B4 2', '- 1'], notes: ['D4', 'B4', 'G3'], section: 'chorus' },
      { lead: ['Гей E4 0.5', 'гей G4 0.5', 'гей C4 2.5', '- 0.5'], notes: ['E4', 'G4', 'C3'], section: 'chorus' },
      { lead: ['Ро E4 0.5', '+са́ A4 1.5', 'на G4 0.5', 'тра E4 1.5'], notes: ['C4', 'E4', 'A3'], section: 'verse' },
      { lead: ['+ви́ F4 1.5', '+ці C4 2', '- 0.5'], notes: ['C4', 'A4', 'F3'], section: 'verse' },
      { lead: ['Сти́г G4 1', '+лі E4 0.5', 'по C4 0.5', '+лу E4 2'], notes: ['E4', 'G4', 'C3'], section: 'verse' },
      { lead: ['+ни́ D4 1.5', '+ці G4 2', '- 0.5'], notes: ['D4', 'B4', 'G3'], section: 'verse' },
      { lead: ['Ко́ A4 1', '+шик F4 1', 'вже C4 1', 'важ F4 1'], notes: ['C4', 'A4', 'F3'], section: 'verse' },
      { lead: ['+ке́нь E4 1.5', '+кий C4 1.5', '- 1'], notes: ['E4', 'G4', 'C3'], section: 'verse' },
      { lead: ['Сад G4 1', 'і E4 0.5', '+ще́ D4 0.5', 'ти́ B4 2'], notes: ['D4', 'B4', 'G3'], section: 'verse' },
      { lead: ['+хень G4 1.5', '+кий C4 2', '- 0.5'], notes: ['E4', 'G4', 'C3'], section: 'verse' },
      { lead: ['Я́ G4 1', '+го A4 0.5', '+ди G4 1.5', '- 1'], notes: ['E4', 'G4', 'C3'], section: 'chorus' },
      { lead: ['Я́ E4 1', '+го F4 0.5', '+ди E4 1.5', '- 1'], notes: ['E4', 'G4', 'C3'], section: 'chorus' },
      { lead: ['Лі́ A4 1', '+то G4 0.5', 'на F4 0.5', 'до E4 1', '+ло́ F4 1'], notes: ['C4', 'A4', 'F3'], section: 'chorus' },
      { lead: ['+нях E4 2', '- 2'], notes: ['E4', 'G4', 'C3'], section: 'chorus' },
      { lead: ['Со́н G4 1', '+це A4 0.5', 'смі G4 0.5', '+є́ E4 1', '+ться G4 1'], notes: ['E4', 'G4', 'C3'], section: 'chorus' },
      { lead: ['у A4 0.5', 'зе G4 0.5', '+ле́ F4 1', '+них F4 2'], notes: ['C4', 'A4', 'F3'], section: 'chorus' },
      { lead: ['кро́ D4 1', '+нах B4 2', '- 1'], notes: ['D4', 'B4', 'G3'], section: 'chorus' },
      { lead: ['Гей E4 0.5', 'гей G4 0.5', 'гей C4 2.5', '- 0.5'], notes: ['E4', 'G4', 'C3'], section: 'chorus' }
    ]
  },
  night: {
    label: 'Місяць край вікна · 3/4',
    bpm: 74, meter: 3, style: 'lullaby',
    bars: [
      { lead: ['Спи A3 1.5', 'мо C4 0.5', '+я́ E4 1'], notes: ['C4', 'E4', 'A3'] },
      { lead: ['со D4 0.5', '+ва́ C4 2', '- 0.5'], notes: ['F4', 'A4', 'F3'] },
      { lead: ['Сти́х C4 1', '+ла D4 0.5', 'вже F4 1.5'], notes: ['D4', 'A4', 'D3'] },
      { lead: ['тра E4 0.5', '+ва́ B3 2', '- 0.5'], notes: ['E4', 'G#4', 'E3'] },
      { lead: ['Мі́ A3 1', '+сяць C4 0.5', 'край E4 1.5'], notes: ['C4', 'E4', 'A3'] },
      { lead: ['вік G4 0.5', '+на́ E4 2', '- 0.5'], notes: ['E4', 'G4', 'C3'] },
      { lead: ['Ніч D4 1', 'та F4 0.5', '+ка́ E4 1.5'], notes: ['F4', 'A4', 'D3'] },
      { lead: ['яс B3 0.5', '+на́ A3 2.5'], notes: ['C4', 'E4', 'A3'] }
    ]
  },
  field: {
    label: 'Гей, до поля! · 2/4',
    bpm: 126, meter: 2, style: 'march',
    bars: [
      { lead: ['Со́н G4 0.5', '+це B4 0.5', 'ви́ A4 0.5', '+йшло G4 0.5'], notes: ['D4', 'B4', 'G3'], section: 'verse' },
      { lead: ['Гей A4 0.5', 'вста F#4 0.5', '+ва́й D4 1'], notes: ['F#4', 'A4', 'D3'], section: 'verse' },
      { lead: ['На G4 0.5', 'ро A4 0.5', '+бо́ B4 0.5', '+ту G4 0.5'], notes: ['D4', 'B4', 'G3'], section: 'verse' },
      { lead: ['ви A4 0.5', '+ру F#4 0.5', '+ша́й D4 1'], notes: ['F#4', 'A4', 'D3'], section: 'verse' },
      { lead: ['Сі́ E4 0.5', '+єм G4 0.5', 'жи́ E4 0.5', '+то C4 0.5'], notes: ['E4', 'G4', 'C3'], section: 'verse' },
      { lead: ['і D4 0.5', 'пше G4 0.5', '+ни́ B4 0.5', '+цю G4 0.5'], notes: ['D4', 'B4', 'G3'], section: 'verse' },
      { lead: ['Щоб A4 0.5', 'спек F#4 0.5', '+ти́ D4 1'], notes: ['F#4', 'A4', 'D3'], section: 'verse' },
      { lead: ['па G4 0.5', '+ля A4 0.5', '+ни́ B4 0.5', '+цю G4 0.5'], notes: ['D4', 'B4', 'G3'], section: 'verse' },
      { lead: ['Гей B4 0.5', 'до A4 0.5', 'по́ G4 0.5', '+ля G4 0.5'], notes: ['D4', 'B4', 'G3'], section: 'chorus' },
      { lead: ['Раз D4 0.5', 'два F#4 0.5', 'три A4 1'], notes: ['F#4', 'A4', 'D3'], section: 'chorus' },
      { lead: ['На E4 0.5', 'до G4 0.5', '+ло́ A4 0.5', '+нях G4 0.5'], notes: ['E4', 'G4', 'C3'], section: 'chorus' },
      { lead: ['со́н B4 0.5', '+це A4 0.5', 'збе G4 0.5', '+ри́ G4 0.5'], notes: ['D4', 'B4', 'G3'], section: 'chorus' },
      { lead: ['Гей G4 0.5', 'до G4 0.5', 'по́ E4 0.5', '+ля C4 0.5'], notes: ['E4', 'G4', 'C3'], section: 'chorus' },
      { lead: ['Раз D4 0.5', 'два F#4 0.5', 'три A4 1'], notes: ['F#4', 'A4', 'D3'], section: 'chorus' },
      { lead: ['На B4 0.5', 'до A4 0.5', '+ло́ G4 0.5', '+нях D4 0.5'], notes: ['D4', 'B4', 'G3'], section: 'chorus' },
      { lead: ['со́н B4 0.5', '+це A4 0.5', 'збе F#4 0.5', '+ри́ G4 0.5'], notes: ['D4', 'B4', 'G3'], section: 'chorus' },
      { lead: ['Рі́в G4 0.5', '+но G4 0.5', 'ряд B4 0.5', 'за A4 0.5'], notes: ['D4', 'B4', 'G3'], section: 'verse' },
      { lead: ['ря A4 0.5', '+до́м F#4 1', '- 0.5'], notes: ['F#4', 'A4', 'D3'], section: 'verse' },
      { lead: ['Йде G4 0.5', 'жу A4 0.5', '+ра́в B4 0.5', '+лик G4 0.5'], notes: ['D4', 'B4', 'G3'], section: 'verse' },
      { lead: ['над G4 0.5', 'се E4 0.5', '+ло́м C4 1'], notes: ['E4', 'G4', 'C3'], section: 'verse' },
      { lead: ['Ве E4 0.5', '+се́ G4 0.5', '+ло E4 0.5', 'нам C4 0.5'], notes: ['E4', 'G4', 'C3'], section: 'verse' },
      { lead: ['у D4 0.5', 'по́ B4 0.5', '+лі G4 1'], notes: ['D4', 'B4', 'G3'], section: 'verse' },
      { lead: ['Бу́ A4 0.5', '+де F#4 0.5', 'хлі́ F#4 0.5', '+ба D4 0.5'], notes: ['F#4', 'A4', 'D3'], section: 'verse' },
      { lead: ['вдос G4 0.5', '+та́ль B4 0.5', 'вдо́ A4 0.5', '+ма G4 0.5'], notes: ['D4', 'B4', 'G3'], section: 'verse' },
      { lead: ['Гей B4 0.5', 'до A4 0.5', 'по́ G4 0.5', '+ля G4 0.5'], notes: ['D4', 'B4', 'G3'], section: 'chorus' },
      { lead: ['Раз D4 0.5', 'два F#4 0.5', 'три A4 1'], notes: ['F#4', 'A4', 'D3'], section: 'chorus' },
      { lead: ['На E4 0.5', 'до G4 0.5', '+ло́ A4 0.5', '+нях G4 0.5'], notes: ['E4', 'G4', 'C3'], section: 'chorus' },
      { lead: ['со́н B4 0.5', '+це A4 0.5', 'збе G4 0.5', '+ри́ G4 0.5'], notes: ['D4', 'B4', 'G3'], section: 'chorus' },
      { lead: ['Гей G4 0.5', 'до G4 0.5', 'по́ E4 0.5', '+ля C4 0.5'], notes: ['E4', 'G4', 'C3'], section: 'chorus' },
      { lead: ['Раз D4 0.5', 'два F#4 0.5', 'три A4 1'], notes: ['F#4', 'A4', 'D3'], section: 'chorus' },
      { lead: ['На B4 0.5', 'до A4 0.5', '+ло́ G4 0.5', '+нях D4 0.5'], notes: ['D4', 'B4', 'G3'], section: 'chorus' },
      { lead: ['со́н B4 0.5', '+це A4 0.5', 'збе F#4 0.5', '+ри́ G4 0.5'], notes: ['D4', 'B4', 'G3'], section: 'chorus' }
    ]
  },
  shchedryk: {
    label: 'Щедрик · 3/4',
    bpm: 118, meter: 3, style: 'carol', percussion: false,
    bars: [
      { lead: ['Ще́д Bb4 1', '+рик A4 0.5', 'ще́д Bb4 0.5', '+рик G4 1'], backing: { alto: ['- 3'], high: ['- 3'], bass: ['- 3'] } },
      { lead: ['щед Bb4 1', '+рі́ A4 0.5', '+воч Bb4 0.5', '+ка G4 1'], backing: { alto: ['- 3'], high: ['- 3'], bass: ['- 3'] } },
      { lead: ['При Bb4 1', '+ле A4 0.5', '+ті́ Bb4 0.5', '+ла G4 1'], backing: { alto: ['У Eb4 3'], high: ['- 3'], bass: ['- 3'] } },
      { lead: ['ла́с Bb4 1', '+ті A4 0.5', '+воч Bb4 0.5', '+ка G4 1'], backing: { alto: ['У D4 3'], high: ['- 3'], bass: ['- 3'] } },
      { lead: ['Ста́ Bb4 1', '+ла A4 0.5', 'со Bb4 0.5', '+бі́ G4 1'], backing: { alto: ['У D4 3'], high: ['У G4 3'], bass: ['Дум G3 3'] } },
      { lead: ['ще Bb4 1', '+бе A4 0.5', '+та́ Bb4 0.5', '+ти G4 1'], backing: { alto: ['У D4 3'], high: ['У G4 3'], bass: ['Дум G3 3'] } },
      { lead: ['Гос Bb4 1', '+по A4 0.5', '+да́ Bb4 0.5', '+ря G4 1'], backing: { alto: ['У Eb4 3'], high: ['У G4 3'], bass: ['Дум Eb3 3'] } },
      { lead: ['ви Bb4 1', '+кли A4 0.5', '+ка́ Bb4 0.5', '+ти G4 1'], backing: { alto: ['У D4 3'], high: ['У G4 3'], bass: ['Дум D3 3'] } },
      { lead: ['Ви́й Bb4 1', '+ди A4 0.5', 'ви́й Bb4 0.5', '+ди G4 1'], backing: { alto: ['У D4 3'], high: ['А G4 3'], bass: ['Дум G3 3'] } },
      { lead: ['гос Bb4 1', '+по A4 0.5', '+да́ Bb4 0.5', '+рю G4 1'], backing: { alto: ['У Eb4 3'], high: ['А C4 3'], bass: ['Дум C3 3'] } },
      { lead: ['По Bb4 1', '+ди A4 0.5', '+ви́ Bb4 0.5', '+ся G4 1'], backing: { alto: ['У D4 3'], high: ['А G4 3'], bass: ['Дум D3 3'] } },
      { lead: ['на Bb4 1', 'ко A4 0.5', '+ша́ Bb4 0.5', '+ру G4 1'], backing: { alto: ['У D4 3'], high: ['А G4 3'], bass: ['Дум G3 3'] } },
      { lead: ['Там Bb4 1', 'о A4 0.5', '+ве́ч Bb4 0.5', '+ки G4 1'], backing: { alto: ['У Eb4 3'], high: ['А G4 3'], bass: ['Дум Eb3 3'] } },
      { lead: ['по Bb4 1', '+ко A4 0.5', '+ти́ Bb4 0.5', '+лись G4 1'], backing: { alto: ['У F4 3'], high: ['А D4 3'], bass: ['Дум Bb3 3'] } },
      { lead: ['А Bb4 1', 'яг A4 0.5', '+ни́ч Bb4 0.5', '+ки G4 1'], backing: { alto: ['У Eb4 3'], high: ['А C4 3'], bass: ['Дум C3 3'] } },
      { lead: ['на Bb4 1', '+ро A4 0.5', '+ди́ Bb4 0.5', '+лись G4 1'], backing: { alto: ['У D4 3'], high: ['А G4 3'], bass: ['Дум D3 3'] } },
      { lead: ['Ще́д Bb4 1', '+рик A4 0.5', 'ще́д Bb4 0.5', '+рик G4 1'], backing: { alto: ['У D4 3'], high: ['У G4 1', 'у F4 0.5', 'у G4 0.5', 'у D4 1'], bass: ['Дум G3 3'] } },
      { lead: ['щед Bb4 1', '+рі́ A4 0.5', '+воч Bb4 0.5', '+ка G4 1'], backing: { alto: ['У Eb4 3'], high: ['У G4 1', 'у F4 0.5', 'у G4 0.5', 'у D4 1'], bass: ['Дум Eb3 3'] } },
      { lead: ['При Bb4 1', '+ле A4 0.5', '+ті́ Bb4 0.5', '+ла G4 1'], backing: { alto: ['У D4 3'], high: ['У G4 1', 'у F4 0.5', 'у G4 0.5', 'у D4 1'], bass: ['Дум D3 3'] } },
      { lead: ['ла́с Bb4 1', '+ті A4 0.5', '+воч Bb4 0.5', '+ка G4 1'], backing: { alto: ['- 3'], high: ['- 3'], bass: ['- 3'] } }
    ]
  },
  sunny: {
    label: 'Усміхни́сь · 4/4',
    bpm: 102, meter: 4, style: 'dance', feel: 'snap',
    bars: [
      { lead: ['- 4'], backing: { alto: ['- 4'], high: ['- 4'], bass: ['Дум C3 1', '- 0.5', 'бу G3 0.5', 'дум C3 1.5', '- 0.5'] }, whistle: [[0.5, 'E5', 0.5], [1.35, 'G5', 0.6], [2.5, 'A5', 0.45], [3.15, 'G5', 0.63]] },
      { lead: ['- 4'], backing: { alto: ['- 4'], high: ['- 4'], bass: ['Дум A3 1', '- 0.5', 'бу E3 0.5', 'дум A3 1.5', '- 0.5'] }, whistle: [[0, 'E5', 0.8], [1.35, 'C5', 0.6], [2.5, 'D5', 0.5], [3.15, 'E5', 0.64]] },
      { lead: ['Со́н F4 0.5', '+це A4 0.5', 'на G4 0.5', 'вік A4 1', '+ні́ F4 1.5'], backing: { alto: ['- 2', 'Мо C4 1.5', '- 0.5'], high: ['- 4'], bass: ['Дум F3 1', '- 0.5', 'бу C3 0.5', 'дум F3 1.5', '- 0.5'] } },
      { lead: ['Кіт G4 1', 'мур E4 0.5', '+ко́ G4 1', '+че E4 1', '- 0.5'], backing: { alto: ['У E4 3', '- 1'], high: ['- 4'], bass: ['Дум C3 1', '- 0.5', 'бу G3 0.5', 'дум C3 1.5', '- 0.5'] } },
      { lead: ['День A4 1', 'да F4 0.5', '+ру́ A4 1', '+є F4 0.5', '- 1'], backing: { alto: ['- 2', 'Мо F4 1.5', '- 0.5'], high: ['У A4 2', '- 2'], bass: ['Дум D3 1', '- 0.5', 'бу A3 0.5', 'дум D3 1.5', '- 0.5'] } },
      { lead: ['те D4 0.5', '+пло́ G4 1.5', 'ме E4 0.5', '+ні́ D4 1.5'], backing: { alto: ['У D4 3', '- 1'], high: ['У B4 2', '- 2'], bass: ['Дум G3 1', '- 0.5', 'бу D3 0.5', 'дум G3 1.5', '- 0.5'] } },
      { lead: ['Ти́ G4 0.5', '+хо B4 0.5', 'кап G4 0.5', '+не E4 1', 'дощ E4 1.5'], backing: { alto: ['- 2', 'Мо G4 1.5', '- 0.5'], high: ['У B4 2', '- 2'], bass: ['Дум E3 1', '- 0.5', 'бу B3 0.5', 'дум E3 1.5', '- 0.5'] } },
      { lead: ['І D4 0.5', 'ми G4 0.5', 'спі A4 0.5', '+ва́й B4 1.5', '+мо G4 1'], backing: { alto: ['У D4 3', '- 1'], high: ['У B4 2', '- 2'], bass: ['Дум G3 1', '- 0.5', 'бу D3 0.5', 'дум G3 1.5', '- 0.5'] } },
      { lead: ['У E4 0.5', '+смі G4 0.5', '+хни́сь A4 1.5', '- 1.5'], backing: { alto: ['- 2', 'Мо E4 1.5', '- 0.5'], high: ['- 2.5', 'Гей G4 1', '- 0.5'], bass: ['Дум C3 1', '- 0.5', 'бу G3 0.5', 'дум C3 1.5', '- 0.5'] }, whistle: [[2.75, 'G5', 0.43], [3.35, 'E5', 0.49]] },
      { lead: ['Хай E4 0.5', 'зі G4 0.5', '+грі́ A4 1', '+є G4 0.5', 'день E4 1.5'], backing: { alto: ['У C4 3', '- 1'], high: ['У E4 2', '- 2'], bass: ['Дум A3 1', '- 0.5', 'бу E3 0.5', 'дум A3 1.5', '- 0.5'] } },
      { lead: ['У F4 0.5', '+смі A4 0.5', '+хни́сь G4 1.5', '- 1.5'], backing: { alto: ['- 2', 'Мо C4 1.5', '- 0.5'], high: ['- 2.5', 'Гей A4 1', '- 0.5'], bass: ['Дум F3 1', '- 0.5', 'бу C3 0.5', 'дум F3 1.5', '- 0.5'] }, whistle: [[2.75, 'A5', 0.42], [3.35, 'F5', 0.49]] },
      { lead: ['Хай D4 0.5', 'лу G4 0.5', '+на́ A4 1', '+є G4 0.5', 'спів D4 1.5'], backing: { alto: ['У D4 3', '- 1'], high: ['У B4 2', '- 2'], bass: ['Дум G3 1', '- 0.5', 'бу D3 0.5', 'дум G3 1.5', '- 0.5'] } },
      { lead: ['Ла F4 0.5', 'ла A4 0.5', 'ла G4 1.5', '- 1.5'], backing: { alto: ['- 2', 'Мо F4 1.5', '- 0.5'], high: ['- 2.5', 'Гей A4 1', '- 0.5'], bass: ['Дум D3 1', '- 0.5', 'бу A3 0.5', 'дум D3 1.5', '- 0.5'] }, whistle: [[2.8, 'F5', 0.4], [3.4, 'A5', 0.48]] },
      { lead: ['На A4 0.5', 'до G4 0.5', '+ло́ F4 1', '+нях A4 0.5', 'світ F4 1.5'], backing: { alto: ['У C4 3', '- 1'], high: ['У A4 2', '- 2'], bass: ['Дум F3 1', '- 0.5', 'бу C3 0.5', 'дум F3 1.5', '- 0.5'] } },
      { lead: ['У D4 0.5', '+смі G4 0.5', '+хни́сь B4 2', '- 1'], backing: { alto: ['- 2', 'Мо D4 1.5', '- 0.5'], high: ['- 2.5', 'Гей B4 1', '- 0.5'], bass: ['Дум G3 1', '- 0.5', 'бу D3 0.5', 'дум G3 1.5', '- 0.5'] } },
      { lead: ['І G4 0.5', 'спі E4 0.5', '+ва́й C4 3'], backing: { alto: ['У E4 3', '- 1'], high: ['У G4 2', '- 2'], bass: ['Дум C3 4'] }, whistle: [[1.5, 'E5', 0.58], [2.35, 'G5', 0.52], [3, 'C5', 0.89]] }
    ]
  },
  ru_evening: {
    label: 'Тихий вечер у реки (RU) · 3/4',
    bpm: 88, meter: 3, style: 'lullaby', lang: 'ru', percussion: false,
    bars: [
      { lead: ['- 3'], backing: { alto: ['У C4 3'], high: ['- 3'], bass: ['Дум A3 3'] } },
      { lead: ['- 3'], backing: { alto: ['У D4 3'], high: ['У A4 3'], bass: ['Дум D3 3'] } },
      { lead: ['Ти́ C4 1', '+хий D4 0.5', 'ве́ E4 1', '+чер G4 0.5'], backing: { alto: ['У C4 3'], high: ['У G4 3'], bass: ['Дум C3 3'] } },
      { lead: ['у F4 0.5', 'ре E4 0.5', '+ки́ D4 1.5', '- 0.5'], backing: { alto: ['У A3 3'], high: ['У F4 3'], bass: ['Дум D3 3'] } },
      { lead: ['Та́ E4 1', '+ет D4 0.5', 'кра́ C4 1', '+сный B3 0.5'], backing: { alto: ['У B3 3'], high: ['У G#4 3'], bass: ['Дум E3 3'] } },
      { lead: ['луч C4 1', 'за D4 0.5', '+ка́ B3 1', '+та A3 0.5'], backing: { alto: ['У C4 3'], high: ['У E4 3'], bass: ['Дум A3 3'] } },
      { lead: ['Спи́т C4 1', 'вол D4 0.5', '+на́ E4 1', 'вда G4 0.5'], backing: { alto: ['У C4 3'], high: ['У G4 3'], bass: ['Дум C3 3'] } },
      { lead: ['+ли́ F4 1', 'ти E4 0.5', '+ха́ D4 1.5'], backing: { alto: ['У B3 3'], high: ['А G4 3'], bass: ['Дум G3 3'] } },
      { lead: ['Лу́ E4 1', '+чик F4 0.5', 'све́ G4 1', '+тит A4 0.5'], backing: { alto: ['У C4 3'], high: ['А E4 3'], bass: ['Дум C3 3'] } },
      { lead: ['се G4 0.5', '+ре F4 0.5', '+бро́м E4 1.5', '- 0.5'], backing: { alto: ['У C4 3'], high: ['А A4 3'], bass: ['Дум F3 3'] } },
      { lead: ['На́д F4 1', 'во E4 0.5', '+до́й D4 1', 'ту C4 0.5'], backing: { alto: ['У A3 3'], high: ['А F4 3'], bass: ['Дум D3 3'] } },
      { lead: ['+ма́н B3 1', 'плы C4 0.5', '+вёт D4 1.5'], backing: { alto: ['У G#3 3'], high: ['А E4 3'], bass: ['Дум E3 3'] } },
      { lead: ['Спи́ C4 1', 'мо D4 0.5', '+я́ E4 1', 'ре G4 0.5'], backing: { alto: ['У C4 3'], high: ['А G4 3'], bass: ['Дум C3 3'] } },
      { lead: ['+ка́ F4 1', 'до E4 0.5', 'у D4 0.5', '+тра́ C4 1'], backing: { alto: ['У A3 3'], high: ['А F4 3'], bass: ['Дум F3 3'] } },
      { lead: ['Но́чь B3 1', 'по C4 0.5', '+ко́ D4 1', '+ем B3 0.5'], backing: { alto: ['У G#3 3'], high: ['А E4 3'], bass: ['Дум E3 3'] } },
      { lead: ['об C4 1', '+ня B3 0.5', '+ла́ A3 1.5'], backing: { alto: ['У A3 3'], high: ['А E4 3'], bass: ['Дум A3 3'] } }
    ]
  },
  ru_morning: {
    label: 'Солнечный день (RU) · 4/4',
    bpm: 106, meter: 4, style: 'dance', lang: 'ru', feel: 'snap',
    bars: [
      { lead: ['- 4'], backing: { alto: ['- 4'], high: ['- 4'], bass: ['Дум C3 1', '- 0.5', 'бу G3 0.5', 'дум C3 1.5', '- 0.5'] }, whistle: [[0.5, 'E5', 0.45], [1.35, 'G5', 0.55], [2.5, 'A5', 0.45], [3.15, 'G5', 0.6]] },
      { lead: ['- 4'], backing: { alto: ['- 4'], high: ['- 4'], bass: ['Дум A3 1', '- 0.5', 'бу E3 0.5', 'дум A3 1.5', '- 0.5'] }, whistle: [[0, 'E5', 0.7], [1.35, 'C5', 0.55], [2.5, 'D5', 0.45], [3.15, 'E5', 0.6]] },
      { lead: ['У́т C4 0.5', '+ро E4 0.5', 'све́ G4 1', '+тит A4 0.5', 'я́с E4 0.5', '+но G4 1'], backing: { alto: ['- 2', 'У C4 1.5', '- 0.5'], high: ['- 4'], bass: ['Дум C3 1', '- 0.5', 'бу G3 0.5', 'дум C3 1.5', '- 0.5'] } },
      { lead: ['Ве́ F4 0.5', '+тер A4 0.5', 'пе́с G4 1', '+ню F4 0.5', 'но́ E4 0.5', '+сит D4 1'], backing: { alto: ['У D4 3', '- 1'], high: ['- 4'], bass: ['Дум D3 1', '- 0.5', 'бу A3 0.5', 'дум D3 1.5', '- 0.5'] } },
      { lead: ['Со́л E4 0.5', '+нце G4 0.5', 'вста́ B4 1', '+ло G4 0.5', 'ра́ A4 0.5', '+но F4 1'], backing: { alto: ['- 2', 'А E4 1.5', '- 0.5'], high: ['У G4 2', '- 2'], bass: ['Дум G3 1', '- 0.5', 'бу D3 0.5', 'дум G3 1.5', '- 0.5'] } },
      { lead: ['Сме́х E4 1', 'зве G4 0.5', '+ни́т A4 1', 'ве E4 0.5', '+сё C4 0.5', '+лый D4 0.5'], backing: { alto: ['У C4 3', '- 1'], high: ['У A4 2', '- 2'], bass: ['Дум A3 1', '- 0.5', 'бу E3 0.5', 'дум A3 1.5', '- 0.5'] } },
      { lead: ['Бе́ F4 0.5', '+лый A4 0.5', 'па́ G4 1', '+рус F4 0.5', 'та́ E4 0.5', '+ет D4 1'], backing: { alto: ['- 2', 'А C4 1.5', '- 0.5'], high: ['У A4 2', '- 2'], bass: ['Дум F3 1', '- 0.5', 'бу C3 0.5', 'дум F3 1.5', '- 0.5'] } },
      { lead: ['Над D4 0.5', 'ре G4 0.5', '+ко́й A4 1', 'ши G4 0.5', '+ро́ E4 0.5', '+кой D4 1'], backing: { alto: ['У D4 3', '- 1'], high: ['У B4 2', '- 2'], bass: ['Дум G3 1', '- 0.5', 'бу D3 0.5', 'дум G3 1.5', '- 0.5'] } },
      { lead: ['По́й E4 0.5', 'ду G4 0.5', '+ша́ A4 1.5', '- 1.5'], backing: { alto: ['- 2', 'А E4 1.5', '- 0.5'], high: ['- 2.5', 'Эй G4 1', '- 0.5'], bass: ['Дум C3 1', '- 0.5', 'бу G3 0.5', 'дум C3 1.5', '- 0.5'] }, whistle: [[2.7, 'G5', 0.42], [3.3, 'E5', 0.48]] },
      { lead: ['Со́л E4 0.5', '+неч G4 0.5', '+ный A4 1', 'на́ш G4 0.5', 'де́нь E4 1.5'], backing: { alto: ['У C4 3', '- 1'], high: ['А E4 2', '- 2'], bass: ['Дум A3 1', '- 0.5', 'бу E3 0.5', 'дум A3 1.5', '- 0.5'] } },
      { lead: ['По́й F4 0.5', 'ду A4 0.5', '+ша́ G4 1.5', '- 1.5'], backing: { alto: ['- 2', 'А C4 1.5', '- 0.5'], high: ['- 2.5', 'Эй A4 1', '- 0.5'], bass: ['Дум F3 1', '- 0.5', 'бу C3 0.5', 'дум F3 1.5', '- 0.5'] }, whistle: [[2.7, 'A5', 0.42], [3.3, 'F5', 0.48]] },
      { lead: ['Пу́сть D4 0.5', 'у G4 0.5', '+лы́б A4 1', '+ка G4 0.5', 'све́ D4 1', '+тит B3 0.5'], backing: { alto: ['У D4 3', '- 1'], high: ['А B4 2', '- 2'], bass: ['Дум G3 1', '- 0.5', 'бу D3 0.5', 'дум G3 1.5', '- 0.5'] } },
      { lead: ['Ла F4 0.5', 'ла A4 0.5', 'ла G4 1.5', '- 1.5'], backing: { alto: ['- 2', 'А F4 1.5', '- 0.5'], high: ['- 2.5', 'Эй A4 1', '- 0.5'], bass: ['Дум D3 1', '- 0.5', 'бу A3 0.5', 'дум D3 1.5', '- 0.5'] }, whistle: [[2.75, 'F5', 0.42], [3.35, 'A5', 0.48]] },
      { lead: ['Зо A4 0.5', '+ло G4 0.5', '+та́ F4 1', '+я A4 0.5', 'ра́ F4 1', '+дость E4 0.5'], backing: { alto: ['У C4 3', '- 1'], high: ['А A4 2', '- 2'], bass: ['Дум F3 1', '- 0.5', 'бу C3 0.5', 'дум F3 1.5', '- 0.5'] } },
      { lead: ['У D4 0.5', '+лы G4 0.5', '+бни́сь B4 2', '- 1'], backing: { alto: ['- 2', 'А D4 1.5', '- 0.5'], high: ['- 2.5', 'Эй B4 1', '- 0.5'], bass: ['Дум G3 1', '- 0.5', 'бу D3 0.5', 'дум G3 1.5', '- 0.5'] } },
      { lead: ['И G4 0.5', 'со E4 0.5', '+гре́й C4 3'], backing: { alto: ['У E4 3', '- 1'], high: ['А G4 2', '- 2'], bass: ['Дум C3 4'] }, whistle: [[1.5, 'E5', 0.55], [2.3, 'G5', 0.5], [3, 'C5', 0.85]] }
    ]
  },
  ru_dance: {
    label: 'Весёлый танец (RU) · 4/4',
    bpm: 116, meter: 4, style: 'dance', lang: 'ru', feel: 'snap',
    bars: [
      { lead: ['- 4'], backing: { alto: ['- 4'], high: ['- 4'], bass: ['Дум C3 1', '- 0.5', 'бу G3 0.5', 'дум C3 1.5', '- 0.5'] }, whistle: [[0.5, 'E5', 0.45], [1.3, 'G5', 0.5], [2.4, 'A5', 0.45], [3.1, 'G5', 0.55]] },
      { lead: ['- 2.5', 'Эй G4 1', '- 0.5'], backing: { alto: ['- 2.5', 'У E4 1', '- 0.5'], high: ['- 2.5', 'Эй C4 1', '- 0.5'], bass: ['Дум A3 1', '- 0.5', 'бу E3 0.5', 'дум A3 1.5', '- 0.5'] }, whistle: [[0.2, 'E5', 0.55], [1.2, 'C5', 0.5], [1.9, 'D5', 0.45]] },
      { lead: ['Пля́ C4 0.5', '+шут E4 0.5', 'но́ G4 0.5', '+ги A4 0.5', 'ве G4 0.5', '+се E4 0.5', '+ле́й D4 1'], backing: { alto: ['- 2', 'У C4 1.5', '- 0.5'], high: ['- 4'], bass: ['Дум C3 1', '- 0.5', 'бу G3 0.5', 'дум C3 1.5', '- 0.5'] } },
      { lead: ['Зо F4 0.5', '+вёт A4 0.5', 'та́ G4 0.5', '+нец F4 0.5', 'всех E4 0.5', 'дру D4 0.5', '+зе́й C4 1'], backing: { alto: ['У E4 3', '- 1'], high: ['- 4'], bass: ['Дум F3 1', '- 0.5', 'бу C3 0.5', 'дум F3 1.5', '- 0.5'] } },
      { lead: ['Каб E4 0.5', '+лу G4 0.5', '+ка́ B4 0.5', '+ми G4 0.5', 'бы́ст A4 0.5', '+ро F4 0.5', 'бьём E4 1'], backing: { alto: ['- 2', 'А E4 1.5', '- 0.5'], high: ['У G4 2', '- 2'], bass: ['Дум G3 1', '- 0.5', 'бу D3 0.5', 'дум G3 1.5', '- 0.5'] } },
      { lead: ['И D4 0.5', 'о G4 0.5', 'ра́ A4 0.5', '+до G4 0.5', '+сти E4 0.5', 'по D4 0.5', '+ём C4 1'], backing: { alto: ['У C4 3', '- 1'], high: ['У A4 2', '- 2'], bass: ['Дум A3 1', '- 0.5', 'бу E3 0.5', 'дум A3 1.5', '- 0.5'] } },
      { lead: ['Шаг F4 0.5', 'на A4 0.5', '+ле́ G4 0.5', '+во F4 0.5', 'шаг E4 0.5', 'на D4 0.5', '+пра́ C4 0.5', '+во E4 0.5'], backing: { alto: ['- 2', 'А C4 1.5', '- 0.5'], high: ['У A4 2', '- 2'], bass: ['Дум F3 1', '- 0.5', 'бу C3 0.5', 'дум F3 1.5', '- 0.5'] } },
      { lead: ['Кру́ G4 0.5', '+жим A4 0.5', 'бы́ст G4 0.5', '+ро E4 0.5', 'бра́ D4 0.5', '+во G4 0.5', 'бра́ E4 0.5', '+во D4 0.5'], backing: { alto: ['У D4 3', '- 1'], high: ['У B4 2', '- 2'], bass: ['Дум G3 1', '- 0.5', 'бу D3 0.5', 'дум G3 1.5', '- 0.5'] } },
      { lead: ['Эй E4 0.5', 'тан G4 0.5', '+цу́й A4 1', 'сме E4 0.5', '+ле́й G4 1.5'], backing: { alto: ['- 2', 'А E4 1.5', '- 0.5'], high: ['- 2.5', 'Эй G4 1', '- 0.5'], bass: ['Дум C3 1', '- 0.5', 'бу G3 0.5', 'дум C3 1.5', '- 0.5'] }, whistle: [[2.65, 'G5', 0.42], [3.25, 'E5', 0.48]] },
      { lead: ['Ста́ E4 0.5', '+ло G4 0.5', 'сра́ A4 0.5', '+зу G4 0.5', 'ве E4 0.5', '+се C4 0.5', '+ле́й D4 1'], backing: { alto: ['У C4 3', '- 1'], high: ['А E4 2', '- 2'], bass: ['Дум A3 1', '- 0.5', 'бу E3 0.5', 'дум A3 1.5', '- 0.5'] } },
      { lead: ['Гро́м F4 0.5', '+ко A4 0.5', 'хло́ G4 0.5', '+пай F4 0.5', 'раз E4 0.5', 'два D4 0.5', 'три́ C4 1'], backing: { alto: ['- 2', 'А C4 1.5', '- 0.5'], high: ['- 2.5', 'Эй A4 1', '- 0.5'], bass: ['Дум F3 1', '- 0.5', 'бу C3 0.5', 'дум F3 1.5', '- 0.5'] }, whistle: [[2.7, 'A5', 0.42], [3.3, 'F5', 0.48]] },
      { lead: ['Как D4 0.5', 'тан G4 0.5', '+цу́ A4 0.5', '+ют G4 0.5', 'по E4 0.5', '+смо D4 0.5', '+три́ C4 1'], backing: { alto: ['У D4 3', '- 1'], high: ['А B4 2', '- 2'], bass: ['Дум G3 1', '- 0.5', 'бу D3 0.5', 'дум G3 1.5', '- 0.5'] } },
      { lead: ['По F4 0.5', '+вер A4 0.5', '+ни́сь G4 1', 'ли A4 0.5', '+хо́й F4 0.5', 'вол E4 0.5', '+но́й D4 0.5'], backing: { alto: ['- 2', 'А F4 1.5', '- 0.5'], high: ['У A4 2', '- 2'], bass: ['Дум D3 1', '- 0.5', 'бу A3 0.5', 'дум D3 1.5', '- 0.5'] } },
      { lead: ['За A4 0.5', '+кру G4 0.5', '+жи́ F4 1', 'весь E4 0.5', 'ша́р G4 0.5', 'зем E4 0.5', '+но́й F4 0.5'], backing: { alto: ['У C4 3', '- 1'], high: ['А A4 2', '- 2'], bass: ['Дум F3 1', '- 0.5', 'бу C3 0.5', 'дум F3 1.5', '- 0.5'] } },
      { lead: ['Ла D4 0.5', 'ла G4 0.5', 'ла B4 1', 'по A4 0.5', '+ёт G4 0.5', 'при E4 0.5', '+бо́й D4 0.5'], backing: { alto: ['- 2', 'А D4 1.5', '- 0.5'], high: ['- 2.5', 'Эй B4 1', '- 0.5'], bass: ['Дум G3 1', '- 0.5', 'бу D3 0.5', 'дум G3 1.5', '- 0.5'] }, whistle: [[2.7, 'F5', 0.42], [3.3, 'G5', 0.48]] },
      { lead: ['Мы G4 0.5', 'тан E4 0.5', '+цу́ D4 0.5', '+ем E4 0.5', 'всей G4 0.5', 'тол E4 0.5', '+по́й C4 1'], backing: { alto: ['У E4 3', '- 1'], high: ['А G4 2', '- 2'], bass: ['Дум C3 1', '- 0.5', 'бу G3 0.5', 'дум C3 1.5', '- 0.5'] } },
      { lead: ['Эй E4 0.5', 'тан G4 0.5', '+цу́й A4 1', 'сме E4 0.5', '+ле́й G4 1.5'], backing: { alto: ['- 2', 'А E4 1.5', '- 0.5'], high: ['- 2.5', 'Эй G4 1', '- 0.5'], bass: ['Дум C3 1', '- 0.5', 'бу G3 0.5', 'дум C3 1.5', '- 0.5'] }, whistle: [[2.65, 'G5', 0.42], [3.25, 'E5', 0.48]] },
      { lead: ['Ста́ E4 0.5', '+ло G4 0.5', 'сра́ A4 0.5', '+зу G4 0.5', 'ве E4 0.5', '+се C4 0.5', '+ле́й D4 1'], backing: { alto: ['У C4 3', '- 1'], high: ['А E4 2', '- 2'], bass: ['Дум A3 1', '- 0.5', 'бу E3 0.5', 'дум A3 1.5', '- 0.5'] } },
      { lead: ['Гро́м F4 0.5', '+ко A4 0.5', 'хло́ G4 0.5', '+пай F4 0.5', 'раз E4 0.5', 'два D4 0.5', 'три́ C4 1'], backing: { alto: ['- 2', 'А C4 1.5', '- 0.5'], high: ['- 2.5', 'Эй A4 1', '- 0.5'], bass: ['Дум F3 1', '- 0.5', 'бу C3 0.5', 'дум F3 1.5', '- 0.5'] }, whistle: [[2.7, 'A5', 0.42], [3.3, 'F5', 0.48]] },
      { lead: ['Пля́ G4 0.5', '+шем E4 0.5', 'до D4 0.5', 'за E4 0.5', '+ри́ C4 2'], backing: { alto: ['У E4 3', '- 1'], high: ['А G4 2', '- 2'], bass: ['Дум C3 4'] }, whistle: [[1.5, 'E5', 0.55], [2.3, 'G5', 0.5], [3, 'C5', 0.85]] }
    ]
  },
  ru_ulybka: {
    label: 'Улыбка — Крошка Енот (RU) · 4/4',
    bpm: 108, meter: 4, style: 'dance', lang: 'ru', feel: 'snap',
    bars: [
      { lead: ['- 3', 'От G3 0.5', 'у E4 0.5'], backing: { alto: ['У C4 2', '- 2'], high: ['У E4 2', '- 2'], bass: ['Дум C3 1', '- 0.5', 'бу G3 0.5', 'дум C3 1.5', '- 0.5'] }, whistle: [[0.25, 'G5', 0.4], [0.9, 'E5', 0.4], [1.6, 'G5', 0.45]] },
      { lead: ['+лы́б D4 0.5', '+ки C4 1', 'хму́ A3 0.5', '+рый C4 0.5', 'де́нь B3 1', 'свет A3 0.5'], backing: { alto: ['У E4 2', 'У F4 2'], high: ['- 4'], bass: ['Дум C3 1', '- 0.5', 'бу G3 0.5', 'дум F3 1', '- 0.5', 'бу D3 0.5'] } },
      { lead: ['+ле́й G3 2', '- 1', 'От G3 0.5', 'у F4 0.5'], backing: { alto: ['У D4 2', '- 2'], high: ['- 2', 'А B4 1', '- 1'], bass: ['Дум G3 1', '- 0.5', 'бу D3 0.5', 'дум G3 1.5', '- 0.5'] } },
      { lead: ['+лы́б E4 0.5', '+ки D4 0.5', 'в_не́ B3 0.5', '+бе D4 0.5', 'ра́ C4 0.5', '+ду B3 0.5', '+га A3 0.5', 'про G3 0.5'], backing: { alto: ['У D4 2', 'У F4 2'], high: ['- 4'], bass: ['Дум G3 1', '- 0.5', 'бу D3 0.5', 'дум G3 1', '- 0.5', 'бу B3 0.5'] } },
      { lead: ['+снё E4 1', '+тся C4 1.5', '- 0.5', 'По C4 0.5', '+де C4 0.5'], backing: { alto: ['У E4 2', '- 2'], high: ['- 2', 'А G4 1', '- 1'], bass: ['Дум C3 1', '- 0.5', 'бу G3 0.5', 'дум C3 1.5', '- 0.5'] } },
      { lead: ['+ли́сь A4 1', 'у G4 0.5', '+лы́б F4 0.5', '+ко D4 0.5', '+ю F4 1', 'сво E4 0.5'], backing: { alto: ['У F4 2', 'У D4 2'], high: ['- 4'], bass: ['Дум F3 1', '- 0.5', 'бу C3 0.5', 'дум D3 1', '- 0.5', 'бу A3 0.5'] } },
      { lead: ['+е́й D4 2', '- 1', 'И B3 0.5', 'о D4 0.5'], backing: { alto: ['У F4 2', '- 2'], high: ['- 2', 'А A4 1', '- 1'], bass: ['Дум G3 1', '- 0.5', 'бу D3 0.5', 'дум G3 1.5', '- 0.5'] } },
      { lead: ['+на́ G4 0.5', 'к_те F4 0.5', '+бе́ E4 0.5', 'не D4 0.5', 'ра́з C4 0.5', 'е B3 0.5', '+щё A3 0.5', 'вер G3 0.5'], backing: { alto: ['У D4 2', 'У F4 2'], high: ['- 4'], bass: ['Дум G3 1', '- 0.5', 'бу D3 0.5', 'дум G3 1', '- 0.5', 'бу B3 0.5'] } },
      { lead: ['+нё D4 1', '+тся C4 1.5', '- 1.5'], backing: { alto: ['У E4 2.5', '- 1.5'], high: ['- 1.5', 'А G4 1', 'Эй G4 0.5', '- 1'], bass: ['Дум C3 1', '- 0.5', 'бу G3 0.5', 'дум C3 1.5', '- 0.5'] }, whistle: [[2.5, 'E5', 0.45], [3.2, 'G5', 0.55]] },
      { lead: ['И E4 0.5', 'то E4 0.5', '+гда́ E4 0.5', 'на D4 0.5', '+вер E4 0.5', '+ня F4 0.5', '+ка́ E4 1'], backing: { alto: ['У C4 3', '- 1'], high: ['А G4 2', '- 2'], bass: ['Дум C3 1', '- 0.5', 'бу G3 0.5', 'дум C3 1.5', '- 0.5'] } },
      { lead: ['Вдруг D4 0.5', 'за D4 0.5', '+пля́ D4 0.5', '+шут C4 0.5', 'об D4 0.5', '+ла E4 0.5', '+ка́ D4 1'], backing: { alto: ['У B3 3', '- 1'], high: ['А G4 2', '- 2'], bass: ['Дум G3 1', '- 0.5', 'бу D3 0.5', 'дум G3 1.5', '- 0.5'] } },
      { lead: ['И C4 0.5', 'куз C4 0.5', '+не́ C4 0.5', '+чик B3 0.5', 'за C4 0.5', '+пи D4 0.5', '+ли́ C4 0.5', '+ка B3 0.5'], backing: { alto: ['У A3 2', 'У F4 2'], high: ['А E4 2', 'А A4 2'], bass: ['Дум A3 1', '- 0.5', 'бу E3 0.5', 'дум F3 1', '- 0.5', 'бу C3 0.5'] } },
      { lead: ['+ет A3 0.5', 'на G3 0.5', 'скри́п E4 1', '+ке D4 1.5', '- 0.5'], backing: { alto: ['У F4 2', 'У D4 1.5', '- 0.5'], high: ['- 1.5', 'Эй B4 1', '- 1.5'], bass: ['Дум D3 1', '- 0.5', 'бу A3 0.5', 'дум G3 1.5', '- 0.5'] }, whistle: [[2.5, 'G5', 0.4], [3.15, 'B5', 0.45]] },
      { lead: ['С_го E4 0.5', '+лу E4 0.5', '+бо́ E4 0.5', '+го D4 0.5', 'ру E4 0.5', '+чей F4 0.5', '+ка́ E4 1'], backing: { alto: ['У C4 3', '- 1'], high: ['А G4 2', '- 2'], bass: ['Дум C3 1', '- 0.5', 'бу G3 0.5', 'дум C3 1.5', '- 0.5'] } },
      { lead: ['На D4 0.5', '+чи D4 0.5', '+на́ D4 0.5', '+е C4 0.5', '+тся D4 0.5', 'ре E4 0.5', '+ка́ D4 1'], backing: { alto: ['У B3 3', '- 1'], high: ['А G4 2', '- 2'], bass: ['Дум G3 1', '- 0.5', 'бу D3 0.5', 'дум G3 1.5', '- 0.5'] } },
      { lead: ['Ну C4 0.5', 'а C4 0.5', 'дру́ж C4 0.5', '+ба B3 0.5', 'на C4 0.5', '+чи D4 0.5', '+на́ C4 0.5', '+е B3 0.5'], backing: { alto: ['У A3 2', 'У F4 2'], high: ['А E4 2', 'А A4 2'], bass: ['Дум A3 1', '- 0.5', 'бу E3 0.5', 'дум F3 1', '- 0.5', 'бу C3 0.5'] } },
      { lead: ['+тся A3 0.5', 'с_у G3 0.5', '+лы́б D4 1', '+ки C4 2'], backing: { alto: ['У D4 1', 'У B3 1', 'У E4 2'], high: ['А F4 1', 'А G4 1', 'А G4 2'], bass: ['Дум G3 1', 'бу G3 1', 'дум C3 2'] }, whistle: [[2.0, 'E5', 0.45], [2.6, 'G5', 0.45], [3.15, 'C5', 0.7]] }
    ]
  },
  ru_vagon: {
    label: 'Голубой вагон — Крокодил Гена (RU) · 4/4',
    bpm: 114, meter: 4, style: 'dance', lang: 'ru', feel: 'snap',
    // Give the two final vowels in лучшее separate notes to prevent vowel merging.
    bars: [
      { lead: ['- 4'], backing: { alto: ['У Bb3 2', '- 2'], high: ['У G4 2', '- 2'], bass: ['Дум G3 1', '- 0.5', 'бу D3 0.5', 'дум G3 1.5', '- 0.5'] }, whistle: [[0.25, 'D5', 0.4], [0.9, 'G5', 0.4], [1.6, 'A5', 0.45], [2.4, 'G5', 0.4], [3.1, 'D5', 0.45]] },
      { lead: ['- 4'], backing: { alto: ['У C4 2', 'У Bb3 2'], high: ['У F#4 2', 'У G4 2'], bass: ['Дум D3 1', '- 0.5', 'бу A3 0.5', 'дум G3 1.5', '- 0.5'] }, whistle: [[0.25, 'F5', 0.4], [1.0, 'G5', 0.45], [1.8, 'A5', 0.45], [2.6, 'G5', 0.65]] },
      { lead: ['Ме́д D4 0.5', '+ле G4 0.5', '+нно F#4 0.5', 'ми G4 0.5', '+ну́ A4 0.5', '+ты G4 0.5', 'у F4 0.5', '+плы G4 0.5'], backing: { alto: ['У Bb3 3', '- 1'], high: ['- 4'], bass: ['Дум G3 1', '- 0.5', 'бу D3 0.5', 'дум G3 1.5', '- 0.5'] } },
      { lead: ['+ва́ F4 1', '+ют Eb4 1', 'вда́ль Eb4 1.5', '- 0.5'], backing: { alto: ['У C4 3', '- 1'], high: ['- 2', 'У G4 1.5', '- 0.5'], bass: ['Дум C3 1', '- 0.5', 'бу G3 0.5', 'дум C3 1.5', '- 0.5'] } },
      { lead: ['Встре́ C4 0.5', '+чи F4 0.5', 'с_ни́ E4 0.5', '+ми F4 0.5', 'ты́ G4 1', 'у F4 0.5', '+же́ C4 0.5'], backing: { alto: ['У A3 2', 'У Bb3 2'], high: ['- 4'], bass: ['Дум F3 1', '- 0.5', 'бу C3 0.5', 'дум F3 1.5', '- 0.5'] } },
      { lead: ['не Eb4 1', 'жди́ D4 2', '- 1'], backing: { alto: ['У Bb3 2', 'У C4 1.5', '- 0.5'], high: ['- 1.5', 'А F4 1.5', '- 1'], bass: ['Дум Bb3 1', '- 0.5', 'бу F3 0.5', 'дум D3 1.5', '- 0.5'] } },
      { lead: ['И D4 0.5', 'хо G4 0.5', '+тя́ F#4 0.5', 'нам G4 0.5', 'про́ A4 0.5', '+шло G4 0.5', '+го F4 0.5', 'нем G4 0.5'], backing: { alto: ['У Bb3 3', '- 1'], high: ['У D4 2', '- 2'], bass: ['Дум G3 1', '- 0.5', 'бу D3 0.5', 'дум G3 1.5', '- 0.5'] } },
      { lead: ['+но́ F4 1', '+го Eb4 1', 'жа́ль G4 1.5', '- 0.5'], backing: { alto: ['У C4 3', '- 1'], high: ['У Eb4 2', '- 2'], bass: ['Дум C3 1', '- 0.5', 'бу G3 0.5', 'дум C3 1.5', '- 0.5'] } },
      { lead: ['Лу́ч D4 0.5', '+ше Bb4 0.5', 'е A4 1', 'ко G4 0.5', '+не́ч F#4 0.5', '+но G4 1'], backing: { alto: ['У Bb3 2', 'У C4 2'], high: ['У D4 2', '- 2'], bass: ['Дум G3 1', '- 0.5', 'бу D3 0.5', 'дум D3 1.5', '- 0.5'] } },
      { lead: ['впе A4 0.5', '+ре F#4 0.5', '+ди́ G4 2', '- 1'], backing: { alto: ['У C4 1.5', 'У Bb3 1.5', '- 1'], high: ['- 1.5', 'А D4 1', 'Эй G4 0.5', '- 1'], bass: ['Дум D3 1', '- 0.5', 'бу A3 0.5', 'дум G3 1.5', '- 0.5'] }, whistle: [[2.4, 'D5', 0.45], [3.1, 'G5', 0.5]] },
      { lead: ['Ска́ G4 0.5', '+тер D4 0.5', '+тью G4 1', 'ска́ F4 0.5', '+тер Eb4 0.5', '+тью C4 1'], backing: { alto: ['У B3 2', 'У Eb4 2'], high: ['А D4 2', 'А G4 2'], bass: ['Дум G3 1', '- 0.5', 'бу B3 0.5', 'дум C3 1.5', '- 0.5'] } },
      { lead: ['да́ль Eb4 0.5', '+ний D4 0.5', 'пу́ть A3 1', 'сте́ Eb4 0.5', '+ле D4 0.5', '+тся Bb3 1'], backing: { alto: ['У C4 2', 'У D4 2'], high: ['А F#4 2', 'А G4 2'], bass: ['Дум D3 1', '- 0.5', 'бу A3 0.5', 'дум G3 1.5', '- 0.5'] } },
      { lead: ['И G4 0.5', 'у F#4 0.5', '+пи G4 0.5', '+ра́ A4 1', '+е G4 0.5', '+тся Eb4 1'], backing: { alto: ['У B3 2', 'У C4 2'], high: ['А D4 2', 'А G4 2'], bass: ['Дум G3 1', '- 0.5', 'бу D3 0.5', 'дум C3 1.5', '- 0.5'] } },
      { lead: ['пря́ D4 0.5', '+мо Bb4 0.5', 'в_не A4 0.5', '+бо Bb4 0.5', '+скло́н G4 1.5', '- 0.5'], backing: { alto: ['У C4 2', 'У Bb3 1.5', '- 0.5'], high: ['А F#4 2', 'Эй G4 1', '- 1'], bass: ['Дум D3 1', '- 0.5', 'бу A3 0.5', 'дум G3 1.5', '- 0.5'] }, whistle: [[2.5, 'G5', 0.4], [3.15, 'A5', 0.45]] },
      { lead: ['Ка́ж G4 0.5', '+до D4 0.5', '+му G4 1', 'ка́ж F4 0.5', '+до Eb4 0.5', '+му C4 1'], backing: { alto: ['У B3 2', 'У Eb4 2'], high: ['А D4 2', 'А G4 2'], bass: ['Дум G3 1', '- 0.5', 'бу B3 0.5', 'дум C3 1.5', '- 0.5'] } },
      { lead: ['в_лу́ч Eb4 0.5', '+ше D4 0.5', 'е A3 1', 'ве́ Eb4 0.5', '+ри D4 0.5', '+тся Bb3 1'], backing: { alto: ['У C4 2', 'У D4 2'], high: ['А F#4 2', 'А G4 2'], bass: ['Дум D3 1', '- 0.5', 'бу A3 0.5', 'дум G3 1.5', '- 0.5'] } },
      { lead: ['Ка́ G4 0.5', '+ти F#4 0.5', '+тся G4 0.5', 'ка́ A4 1', '+ти G4 0.5', '+тся Eb4 1'], backing: { alto: ['У B3 2', 'У C4 2'], high: ['А D4 2', 'А G4 2'], bass: ['Дум G3 1', '- 0.5', 'бу D3 0.5', 'дум C3 1.5', '- 0.5'] } },
      { lead: ['го D4 0.5', '+лу Bb4 0.5', '+бо́й A4 0.5', 'ва Bb4 0.5', '+го́н G4 2'], backing: { alto: ['У C4 1', 'У D4 1', 'У Bb3 2'], high: ['А F#4 1', 'А F#4 1', 'А G4 2'], bass: ['Дум D3 1', 'бу D3 1', 'дум G3 2'] }, whistle: [[2.0, 'D5', 0.45], [2.6, 'G5', 0.45], [3.15, 'D5', 0.7]] }
    ]
  },
  en_horizon: {
    label: 'Bright Horizon (US) · 4/4',
    bpm: 100, meter: 4, style: 'dance', lang: 'en', feel: 'snap',
    bars: [
      { lead: ['- 4'], backing: { alto: ['- 4'], high: ['- 4'], bass: ['Boom C3 1', '- 0.5', 'ba G3 0.5', 'boom C3 1.5', '- 0.5'] }, whistle: [[0.5, 'E5', 0.48], [1.35, 'G5', 0.55], [2.5, 'A5', 0.45], [3.15, 'G5', 0.6]] },
      { lead: ['- 4'], backing: { alto: ['- 4'], high: ['- 4'], bass: ['Boom A3 1', '- 0.5', 'ba E3 0.5', 'boom A3 1.5', '- 0.5'] }, whistle: [[0, 'E5', 0.72], [1.35, 'C5', 0.55], [2.5, 'D5', 0.48], [3.15, 'E5', 0.6]] },
      { lead: ['Gold F4 0.5', '+en A4 0.5', 'light G4 0.5', 'shines A4 1', 'bright F4 1.5'], backing: { alto: ['- 2', 'Ooh C4 1.5', '- 0.5'], high: ['- 4'], bass: ['Boom F3 1', '- 0.5', 'ba C3 0.5', 'boom F3 1.5', '- 0.5'] } },
      { lead: ['Cool G4 0.5', 'wind E4 0.5', 'blows G4 1', 'a E4 0.5', '+way E4 1', '- 0.5'], backing: { alto: ['Ooh E4 3', '- 1'], high: ['- 4'], bass: ['Boom C3 1', '- 0.5', 'ba G3 0.5', 'boom C3 1.5', '- 0.5'] } },
      { lead: ['Clear A4 1', 'blue F4 0.5', 'skies A4 1', 'ring F4 0.5', '- 1'], backing: { alto: ['- 2', 'Ooh F4 1.5', '- 0.5'], high: ['Ooh A4 2', '- 2'], bass: ['Boom D3 1', '- 0.5', 'ba A3 0.5', 'boom D3 1.5', '- 0.5'] } },
      { lead: ['Sing D4 0.5', 'this G4 1.5', 'song E4 0.5', 'to D4 0.5', '+day D4 1'], backing: { alto: ['Ooh D4 3', '- 1'], high: ['Ooh B4 2', '- 2'], bass: ['Boom G3 1', '- 0.5', 'ba D3 0.5', 'boom G3 1.5', '- 0.5'] } },
      { lead: ['Sil G4 0.5', '+ver B4 0.5', 'waves G4 0.5', 'roll E4 1', 'by E4 1.5'], backing: { alto: ['- 2', 'Ooh G4 1.5', '- 0.5'], high: ['Ooh B4 2', '- 2'], bass: ['Boom E3 1', '- 0.5', 'ba B3 0.5', 'boom E3 1.5', '- 0.5'] } },
      { lead: ['We D4 0.5', 'dance G4 0.5', 'to A4 0.5', '+geth B4 1', '+er G4 1.5'], backing: { alto: ['Ooh D4 3', '- 1'], high: ['Ooh B4 2', '- 2'], bass: ['Boom G3 1', '- 0.5', 'ba D3 0.5', 'boom G3 1.5', '- 0.5'] } },
      { lead: ['Bright E4 0.5', 'ho G4 0.5', '+ri A4 1', '+zon G4 0.5', '- 1.5'], backing: { alto: ['- 2', 'Ahh E4 1.5', '- 0.5'], high: ['- 2.5', 'Hey G4 1', '- 0.5'], bass: ['Boom C3 1', '- 0.5', 'ba G3 0.5', 'boom C3 1.5', '- 0.5'] }, whistle: [[2.7, 'G5', 0.42], [3.3, 'E5', 0.48]] },
      { lead: ['Feel E4 0.5', 'the G4 0.5', 'o A4 1', '+cean G4 0.5', 'rise E4 1.5'], backing: { alto: ['Ahh C4 3', '- 1'], high: ['Ahh E4 2', '- 2'], bass: ['Boom A3 1', '- 0.5', 'ba E3 0.5', 'boom A3 1.5', '- 0.5'] } },
      { lead: ['Shin F4 0.5', '+ing A4 0.5', 'o G4 0.5', '+ver F4 0.5', 'all F4 1', '- 1'], backing: { alto: ['- 2', 'Ahh C4 1.5', '- 0.5'], high: ['- 2.5', 'Hey A4 1', '- 0.5'], bass: ['Boom F3 1', '- 0.5', 'ba C3 0.5', 'boom F3 1.5', '- 0.5'] }, whistle: [[2.7, 'A5', 0.42], [3.3, 'F5', 0.48]] },
      { lead: ['Hear D4 0.5', 'the G4 0.5', 'mel A4 0.5', '+o G4 0.5', '+dy E4 1', 'ring D4 1'], backing: { alto: ['Ahh D4 3', '- 1'], high: ['Ahh B4 2', '- 2'], bass: ['Boom G3 1', '- 0.5', 'ba D3 0.5', 'boom G3 1.5', '- 0.5'] } },
      { lead: ['La F4 0.5', 'la A4 0.5', 'la G4 1.5', '- 1.5'], backing: { alto: ['- 2', 'Ahh F4 1.5', '- 0.5'], high: ['- 2.5', 'Hey A4 1', '- 0.5'], bass: ['Boom D3 1', '- 0.5', 'ba A3 0.5', 'boom D3 1.5', '- 0.5'] }, whistle: [[2.75, 'F5', 0.42], [3.35, 'A5', 0.48]] },
      { lead: ['Sweet A4 0.5', 'har G4 0.5', '+mo F4 1', '+ny A4 0.5', 'glows F4 1.5'], backing: { alto: ['Ahh C4 3', '- 1'], high: ['Ahh A4 2', '- 2'], bass: ['Boom F3 1', '- 0.5', 'ba C3 0.5', 'boom F3 1.5', '- 0.5'] } },
      { lead: ['Bright D4 0.5', 'ho G4 0.5', '+ri B4 1', '+zon B4 1', '- 1'], backing: { alto: ['- 2', 'Ahh D4 1.5', '- 0.5'], high: ['- 2.5', 'Hey B4 1', '- 0.5'], bass: ['Boom G3 1', '- 0.5', 'ba D3 0.5', 'boom G3 1.5', '- 0.5'] } },
      { lead: ['For G4 0.5', '+ev E4 0.5', '+er C4 1.5', 'now C4 1.5'], backing: { alto: ['Ahh E4 3', '- 1'], high: ['Ahh G4 2', '- 2'], bass: ['Boom C3 4'] }, whistle: [[1.5, 'E5', 0.55], [2.3, 'G5', 0.5], [3, 'C5', 0.85]] }
    ]
  },
  en_lullaby: {
    label: 'Silver River Lullaby (US) · 3/4',
    bpm: 78, meter: 3, style: 'lullaby', lang: 'en', percussion: false,
    bars: [
      { lead: ['- 3'], backing: { alto: ['Ooh C4 3'], high: ['- 3'], bass: ['Boom A3 3'] } },
      { lead: ['- 3'], backing: { alto: ['Ooh D4 3'], high: ['Ooh A4 3'], bass: ['Boom D3 3'] } },
      { lead: ['Sil C4 1', '+ver D4 0.5', 'riv E4 1', '+er G4 0.5'], backing: { alto: ['Ooh C4 3'], high: ['Ooh G4 3'], bass: ['Boom C3 3'] } },
      { lead: ['flows F4 1', 'so E4 0.5', 'slow D4 1.5'], backing: { alto: ['Ooh A3 3'], high: ['Ooh F4 3'], bass: ['Boom D3 3'] } },
      { lead: ['Gen E4 1', '+tle D4 0.5', 'breeze C4 1', 'be B3 0.5'], backing: { alto: ['Ooh B3 3'], high: ['Ooh G#4 3'], bass: ['Boom E3 3'] } },
      { lead: ['+low C4 1', 'the D4 0.5', 'moon B3 1', '+light A3 0.5'], backing: { alto: ['Ooh C4 3'], high: ['Ooh E4 3'], bass: ['Boom A3 3'] } },
      { lead: ['Star C4 1', '+light D4 0.5', 'waits E4 1', 'a G4 0.5'], backing: { alto: ['Ooh C4 3'], high: ['Ooh G4 3'], bass: ['Boom C3 3'] } },
      { lead: ['+bove F4 1', 'the E4 0.5', 'shore D4 1.5'], backing: { alto: ['Ooh B3 3'], high: ['Ahh G4 3'], bass: ['Boom G3 3'] } },
      { lead: ['Drift E4 1', 'a F4 0.5', '+way G4 1', 'to A4 0.5'], backing: { alto: ['Ooh C4 3'], high: ['Ahh E4 3'], bass: ['Boom C3 3'] } },
      { lead: ['qui G4 0.5', '+et F4 0.5', 'dreams E4 1.5', '- 0.5'], backing: { alto: ['Ooh C4 3'], high: ['Ahh A4 3'], bass: ['Boom F3 3'] } },
      { lead: ['Moon F4 1', '+beams E4 0.5', 'fall D4 1', 'be C4 0.5'], backing: { alto: ['Ooh A3 3'], high: ['Ahh F4 3'], bass: ['Boom D3 3'] } },
      { lead: ['+neath B3 1', 'the C4 0.5', 'night D4 1.5'], backing: { alto: ['Ooh G#3 3'], high: ['Ahh E4 3'], bass: ['Boom E3 3'] } },
      { lead: ['Sleep C4 1', 'my D4 0.5', 'love E4 1', 'to G4 0.5'], backing: { alto: ['Ooh C4 3'], high: ['Ahh G4 3'], bass: ['Boom C3 3'] } },
      { lead: ['+night F4 1', 'and E4 0.5', 'rest D4 1', 'in C4 0.5'], backing: { alto: ['Ooh A3 3'], high: ['Ahh F4 3'], bass: ['Boom F3 3'] } },
      { lead: ['peace B3 1', 'till C4 0.5', 'morn D4 1', '+ing B3 0.5'], backing: { alto: ['Ooh G#3 3'], high: ['Ahh E4 3'], bass: ['Boom E3 3'] } },
      { lead: ['light C4 1', 'shines B3 0.5', 'bright A3 1.5'], backing: { alto: ['Ooh A3 3'], high: ['Ahh E4 3'], bass: ['Boom A3 3'] } }
    ]
  },
  en_cant_touch: {
    label: "M.C. Hammer — U Can't Touch This (US) · 4/4",
    bpm: 133, meter: 4, style: 'rap', lang: 'en', feel: 'hiphop',
    bars: [
      { lead: ['- 4'], section: 'intro', backing: { alto: ['Da D4 0.75', '- 0.25', 'da C4 0.5', 'da B3 0.5', 'da A3 0.75', '- 0.25', 'da E3 0.5', 'da G3 0.5'], high: ['Da F4 0.75', '- 0.25', 'da E4 0.5', 'da D4 0.5', 'da C4 0.75', '- 0.25', 'da B3 0.5', 'da D4 0.5'], bass: ['Boom D4 1', 'ba C4 0.5', 'ba B3 0.5', 'boom A3 1', 'ba E3 0.5', 'ba G3 0.5'] } },
      { lead: ['- 1.5', 'U C4 0.5', "can't D4 0.5", 'touch C4 0.5', 'this A3 1'], section: 'chorus', backing: { alto: ['Da A3 1', '- 0.5', 'U A3 0.5', "can't B3 0.5", 'touch A3 0.5', 'this A3 1'], high: ['Da C4 1', '- 0.5', 'U E4 0.5', "can't E4 0.5", 'touch D4 0.5', 'this C4 1'], bass: ['boom A3 1', '- 3'] } },
      { lead: ['- 4'], section: 'intro', backing: { alto: ['Da D4 0.75', '- 0.25', 'da C4 0.5', 'da B3 0.5', 'da A3 0.75', '- 0.25', 'da E3 0.5', 'da G3 0.5'], high: ['Da F4 0.75', '- 0.25', 'da E4 0.5', 'da D4 0.5', 'da C4 0.75', '- 0.25', 'da B3 0.5', 'da D4 0.5'], bass: ['Boom D4 1', 'ba C4 0.5', 'ba B3 0.5', 'boom A3 1', 'ba E3 0.5', 'ba G3 0.5'] } },
      { lead: ['- 1.5', 'U C4 0.5', "can't D4 0.5", 'touch C4 0.5', 'this A3 1'], section: 'chorus', backing: { alto: ['Da A3 1', '- 0.5', 'U A3 0.5', "can't B3 0.5", 'touch A3 0.5', 'this A3 1'], high: ['Da C4 1', '- 0.5', 'U E4 0.5', "can't E4 0.5", 'touch D4 0.5', 'this C4 1'], bass: ['boom A3 1', '- 3'] } },
      { lead: ['My C4 0.5', 'my C4 0.5', 'my C4 0.5', 'my D4 0.5', 'mu E4 0.5', '+sic D4 0.5', 'hits D4 0.5', 'me C4 0.5'], section: 'verse', rap: true, backing: { alto: ['Ooh D4 0.75', '- 0.25', 'ooh C4 0.5', 'ooh B3 0.5', 'ooh A3 1', '- 1'], high: ['- 4'], bass: ['Boom D4 1', 'ba C4 0.5', 'ba B3 0.5', 'boom A3 1', 'ba E3 0.5', 'ba G3 0.5'] } },
      { lead: ['so C4 0.5', 'hard A3 1', 'makes C4 0.5', 'me C4 0.5', 'say D4 0.5', 'oh E4 0.5', 'my D4 0.5'], section: 'verse', rap: true, backing: { alto: ['Ooh A3 1', '- 3'], high: ['- 2', 'Hey E4 1', '- 1'], bass: ['boom A3 1', '- 3'] } },
      { lead: ['Lord E4 1', '- 0.5', 'Thank D4 0.5', 'you C4 0.5', 'for C4 0.5', 'bless E4 0.5', '+ing D4 0.5'], section: 'verse', rap: true, backing: { alto: ['Ooh D4 0.75', '- 0.25', 'ooh C4 0.5', 'ooh B3 0.5', 'ooh A3 1', '- 1'], high: ['- 4'], bass: ['Boom D4 1', 'ba C4 0.5', 'ba B3 0.5', 'boom A3 1', 'ba E3 0.5', 'ba G3 0.5'] } },
      { lead: ['me C4 0.75', '- 0.25', 'with C4 0.25', 'a C4 0.25', 'mind D4 0.5', 'to C4 0.5', 'rhyme D4 0.5', 'and C4 0.5', 'two D4 0.5'], section: 'verse', rap: true, backing: { alto: ['Ooh A3 1', '- 3'], high: ['- 2', 'Hey C4 1', '- 1'], bass: ['boom A3 1', '- 3'] } },
      { lead: ['hype E4 0.5', 'feet C4 1', '- 1.5', 'It C4 0.5', 'feels D4 0.5'], section: 'verse', rap: true, backing: { alto: ['Ooh D4 0.75', '- 0.25', 'ooh C4 0.5', 'ooh B3 0.5', 'ooh A3 1', '- 1'], high: ['Ahh F4 0.75', '- 0.25', 'ahh E4 0.5', 'ahh D4 0.5', 'ahh C4 1', '- 1'], bass: ['Boom D4 1', 'ba C4 0.5', 'ba B3 0.5', 'boom A3 1', 'ba E3 0.5', 'ba G3 0.5'] } },
      { lead: ['good E4 0.75', '- 0.25', 'when C4 0.25', 'you C4 0.25', 'know D4 0.5', "you're C4 0.5", 'down A3 0.75', '- 0.25', 'a C4 0.5'], section: 'verse', rap: true, backing: { alto: ['Ooh A3 1', '- 3'], high: ['Ooh C4 1', '- 3'], bass: ['boom A3 1', '- 3'] } },
      { lead: ['su E4 0.25', '+per D4 0.25', 'dope D4 0.5', 'home E4 0.5', '+boy C4 0.5', 'from C4 0.25', 'the C4 0.25', 'Oak D4 0.5', '+town C4 0.5', 'and C4 0.25', "I'm C4 0.25"], section: 'verse', rap: true, backing: { alto: ['Ooh D4 0.75', '- 0.25', 'ooh C4 0.5', 'ooh B3 0.5', 'ooh A3 1', '- 1'], high: ['Ahh F4 0.75', '- 0.25', 'ahh E4 0.5', 'ahh D4 0.5', 'ahh C4 1', '- 1'], bass: ['Boom D4 1', 'ba C4 0.5', 'ba B3 0.5', 'boom A3 1', 'ba E3 0.5', 'ba G3 0.5'] } },
      { lead: ['known D4 0.5', 'as C4 0.25', 'such C4 0.75', 'and C4 0.25', 'this D4 0.25', 'is C4 0.25', 'a C4 0.25', 'beat E4 1', 'uh D4 0.5'], section: 'verse', rap: true, backing: { alto: ['Ooh A3 1', '- 1', 'Hey C4 1', '- 1'], high: ['Ooh C4 1', '- 1', 'Hey E4 1', '- 1'], bass: ['boom A3 1', '- 3'] } },
      { lead: ['you C4 0.25', "can't D4 0.25", 'touch C4 0.75', '- 0.75', 'I C4 0.5', 'told E4 0.5', 'you D4 0.25', 'home D4 0.5', '+boy C4 0.25'], section: 'verse', rap: true, backing: { alto: ['Da D4 0.75', '- 0.25', 'da C4 0.5', 'da B3 0.5', 'da A3 0.75', '- 0.25', 'da E3 0.5', 'da G3 0.5'], high: ['Oh F4 0.75', '- 0.25', 'oh E4 0.5', 'oh D4 0.5', 'oh C4 0.75', '- 0.25', 'oh B3 0.5', 'oh D4 0.5'], bass: ['Boom D4 1', 'ba C4 0.5', 'ba B3 0.5', 'boom A3 1', 'ba E3 0.5', 'ba G3 0.5'] } },
      { lead: ['- 1.5', 'U C4 0.5', "can't D4 0.5", 'touch C4 0.5', 'this A3 1'], section: 'chorus', backing: { alto: ['Da A3 1', '- 0.5', 'U A3 0.5', "can't B3 0.5", 'touch A3 0.5', 'this A3 1'], high: ['Da C4 1', '- 0.5', 'U E4 0.5', "can't E4 0.5", 'touch D4 0.5', 'this C4 1'], bass: ['boom A3 1', '- 3'] } },
      { lead: ['Yeah E4 0.5', "that's D4 0.5", 'how D4 0.5', "we're C4 0.25", 'liv D4 0.25', '+ing C4 0.5', 'you C4 0.5', 'know D4 1'], section: 'verse', rap: true, backing: { alto: ['Oh D4 0.75', '- 0.25', 'oh C4 0.5', 'oh B3 0.5', 'oh A3 0.75', '- 0.25', 'oh E3 0.5', 'oh G3 0.5'], high: ['Oh F4 0.75', '- 0.25', 'oh E4 0.5', 'oh D4 0.5', 'oh C4 0.75', '- 0.25', 'oh B3 0.5', 'oh D4 0.5'], bass: ['Boom D4 1', 'ba C4 0.5', 'ba B3 0.5', 'boom A3 1', 'ba E3 0.5', 'ba G3 0.5'] } },
      { lead: ['- 1.5', 'U C4 0.5', "can't D4 0.5", 'touch C4 0.5', 'this A3 1'], section: 'chorus', backing: { alto: ['Da A3 1', '- 0.5', 'U A3 0.5', "can't B3 0.5", 'touch A3 0.5', 'this A3 1'], high: ['Da C4 1', '- 0.5', 'U E4 0.5', "can't E4 0.5", 'touch D4 0.5', 'this C4 1'], bass: ['boom A3 1', '- 3'] } },
      { lead: ['Look D4 0.5', 'in C4 0.25', 'my C4 0.25', 'eyes E4 1', 'man C4 1', '- 1'], section: 'verse', rap: true, backing: { alto: ['Oh D4 0.75', '- 0.25', 'oh C4 0.5', 'oh B3 0.5', 'oh A3 0.75', '- 0.25', 'oh E3 0.5', 'oh G3 0.5'], high: ['Oh F4 0.75', '- 0.25', 'oh E4 0.5', 'oh D4 0.5', 'oh C4 0.75', '- 0.25', 'oh B3 0.5', 'oh D4 0.5'], bass: ['Boom D4 1', 'ba C4 0.5', 'ba B3 0.5', 'boom A3 1', 'ba E3 0.5', 'ba G3 0.5'] } },
      { lead: ['- 1.5', 'U C4 0.5', "can't D4 0.5", 'touch C4 0.5', 'this A3 1'], section: 'chorus', backing: { alto: ['Da A3 1', '- 0.5', 'U A3 0.5', "can't B3 0.5", 'touch A3 0.5', 'this A3 1'], high: ['Da C4 1', '- 0.5', 'U E4 0.5', "can't E4 0.5", 'touch D4 0.5', 'this C4 1'], bass: ['boom A3 1', '- 3'] } },
      { lead: ['Stop E4 1', '- 1', 'Ham E4 0.5', '+mer D4 0.5', 'time C4 1'], section: 'break', rap: true, backing: { alto: ['Hey A3 1', '- 3'], high: ['Hey E4 1', '- 3'], bass: ['Boom A3 1', '- 3'] } },
      { lead: ['- 4'], section: 'intro', backing: { alto: ['Da D4 0.75', '- 0.25', 'da C4 0.5', 'da B3 0.5', 'da A3 0.75', '- 0.25', 'da E3 0.5', 'da G3 0.5'], high: ['Da F4 0.75', '- 0.25', 'da E4 0.5', 'da D4 0.5', 'da C4 0.75', '- 0.25', 'da B3 0.5', 'da D4 0.5'], bass: ['Boom D4 1', 'ba C4 0.5', 'ba B3 0.5', 'boom A3 1', 'ba E3 0.5', 'ba G3 0.5'] } },
      { lead: ['Break E4 0.5', 'it D4 0.5', 'down C4 0.5', 'U C4 0.5', "can't D4 0.5", 'touch C4 0.5', 'this A3 1'], section: 'chorus', backing: { alto: ['Da A3 1', '- 0.5', 'U A3 0.5', "can't B3 0.5", 'touch A3 0.5', 'this A3 1'], high: ['Da C4 1', '- 0.5', 'U E4 0.5', "can't E4 0.5", 'touch D4 0.5', 'this C4 1'], bass: ['boom A3 1', '- 3'] } },
      { lead: ['Oh E4 1', 'oh D4 0.5', 'oh C4 1', '- 1.5'], section: 'verse', rap: true, backing: { alto: ['Oh D4 0.75', '- 0.25', 'oh C4 0.5', 'oh B3 0.5', 'oh A3 0.75', '- 0.25', 'oh E3 0.5', 'oh G3 0.5'], high: ['Oh F4 0.75', '- 0.25', 'oh E4 0.5', 'oh D4 0.5', 'oh C4 0.75', '- 0.25', 'oh B3 0.5', 'oh D4 0.5'], bass: ['Boom D4 1', 'ba C4 0.5', 'ba B3 0.5', 'boom A3 1', 'ba E3 0.5', 'ba G3 0.5'] } },
      { lead: ['- 1.5', 'U C4 0.5', "can't D4 0.5", 'touch C4 0.5', 'this A3 1'], section: 'chorus', backing: { alto: ['Da A3 1', '- 0.5', 'U A3 0.5', "can't B3 0.5", 'touch A3 0.5', 'this A3 1'], high: ['Da C4 1', '- 0.5', 'U E4 0.5', "can't E4 0.5", 'touch D4 0.5', 'this C4 1'], bass: ['boom A3 1', '- 3'] } },
      { lead: ['- 1.5', 'U C4 0.5', "can't D4 0.5", 'touch C4 0.5', 'this A3 1'], section: 'chorus', backing: { alto: ['Da D4 0.75', '- 0.25', '- 0.5', 'U A3 0.5', "can't B3 0.5", 'touch A3 0.5', 'this A3 1'], high: ['Da F4 0.75', '- 0.25', '- 0.5', 'U E4 0.5', "can't E4 0.5", 'touch D4 0.5', 'this C4 1'], bass: ['Boom D4 1', 'ba C4 0.5', 'ba B3 0.5', 'boom A3 2'] } }
    ]
  }
};

export const CHOIR_MIX = {
  lead:    { label: 'Соліст',           gain: 0.85, pan: 0,     timbre: 1.0 },
  alto:    { label: 'Нижній підголосок', gain: 0.26, pan: -0.42, timbre: 0.96 },
  high:    { label: 'Верхній підголосок',gain: 0.22, pan: 0.42,  timbre: 1.19 },
  bass:    { label: 'Бас',              gain: 0.39, pan: -0.07, timbre: 0.83 },
  beat:    { label: 'Вокальна перкусія', gain: 0.53, pan: 0.10,  timbre: 1.0 },
  whistle: { label: 'Насвистування',    gain: 0.55, pan: 0.27,  timbre: 1.0 }
} as const;

export const SONG_DELIVERY: Record<string, { consonant: number; attack: number; release: number; sustain: number; accents: number[] }> = {
  dance:   { consonant: 0.78, attack: 0.012, release: 0.046, sustain: 0.86, accents: [1, 0.92, 0.96, 0.91] },
  march:   { consonant: 0.90, attack: 0.009, release: 0.085, sustain: 0.70, accents: [1.10, 0.88, 1.02, 0.88] },
  rap:     { consonant: 0.84, attack: 0.007, release: 0.068, sustain: 0.64, accents: [1.14, 0.88, 1.08, 0.90] },
  lullaby: { consonant: 0.76, attack: 0.052, release: 0.026, sustain: 0.98, accents: [0.78, 0.73, 0.77, 0.72] },
  carol:   { consonant: 0.80, attack: 0.017, release: 0.038, sustain: 0.86, accents: [1.04, 0.80, 0.86, 0.94] }
};

export interface SongNote {
  accent?: number;
  midi?: number;
  from?: number;
  to?: number;
  duration: number;
  line?: number;
  rap?: boolean;
}

export interface ParsedSong {
  text: string;
  notes: SongNote[];
  transpose: 'auto' | number;
  vibrato: boolean;
  legato?: boolean;
  style?: string;
  lang?: 'uk' | 'ru' | 'en';
}

export function parseSong(score: string, bpm: number, transpose: 'auto' | number, vibrato: boolean): ParsedSong {
  if (!Number.isFinite(bpm) || bpm < 50 || bpm > 200) throw Error('Темп має бути від 50 до 200 BPM.');
  if (transpose !== 'auto' && ![-12, 0, 12].includes(transpose)) throw Error('Виберіть тональність зі списку.');

  const notes: SongNote[] = [];
  const pitchClasses: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  let text = '', offset = 0, total = 0;
  const lines = score.split(/\r?\n/u);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const [syllable, note, length, extra] = line.split(/\s+/u);
    const rest = syllable === '-';
    const beats = Number((rest ? note : length)?.replace(',', '.'));
    if (extra || (rest && length) || !Number.isFinite(beats) || beats < 0.25 || beats > 8) {
      throw Error('Рядок ' + (i + 1) + ' має містити тривалість від 0,25 до 8 долей.');
    }
    total += beats * 60 / bpm;
    if (notes.length >= 192 || total > 120) throw Error('Партитура має вміщатися у дві хвилини та 192 рядки.');
    if (rest) {
      if (text && !text.endsWith('\n')) { text += '\n'; offset++; }
      notes.push({ duration: beats * 60 / bpm });
      continue;
    }
    const rawSpelling = syllable.replace(/^\+/u, '');
    const spelling = rawSpelling.replace(/_/gu, ' ');
    const join = rawSpelling !== syllable;
    const pitch = /^([A-G])([#b♯♭]?)([34])$/iu.exec(note || '');
    const songVowels = 'аоуеиіяюєїыэё';
    const isLatinSyllable = /^[a-z'’ʼ´\u0301]+$/iu.test(rawSpelling);
    const cyrValid = /^(?:[вск]_)?[а-щьюяєіїґыэёъ'’ʼ´\u0301]+$/iu.test(rawSpelling);
    const vowels = Array.from(spelling.toLowerCase()).filter(ch => songVowels.includes(ch));
    const latinPlain = rawSpelling.toLowerCase().replace(/[^a-z]/g, '');
    const latinBody = latinPlain.length >= 3 && latinPlain.endsWith('e') && /[aeiouy]/u.test(latinPlain.slice(0, -1))
      ? latinPlain.slice(0, -1)
      : latinPlain;
    const latinClusters = (latinBody.match(/[aeiouy]+/g) || []).length;
    const singleSustainedCyrVowel = vowels.length >= 1 && (
      vowels.every(v => v === vowels[0]) ||
      (Object.hasOwn(IOTATED_VOWELS, vowels[0]) && vowels.slice(1).every(v => v === IOTATED_VOWELS[vowels[0]]))
    );
    const validSyllable = isLatinSyllable ? latinClusters >= 1 && latinClusters <= 2 : (cyrValid && singleSustainedCyrVowel);
    if ((!validSyllable && spelling !== 'ммм') || (join && (!text || text.endsWith('\n')))) {
      throw Error('Рядок ' + (i + 1) + ' має містити один склад.');
    }
    if (!pitch) throw Error('Вкажіть ноту від C3 до B4 у рядку ' + (i + 1) + '.');
    const accidental = '#♯'.includes(pitch[2]) && pitch[2] ? 1 : pitch[2] ? -1 : 0;
    const midi = 12 * (Number(pitch[3]) + 1) + pitchClasses[pitch[1].toUpperCase()] + accidental;
    if (midi < 48 || midi > 71) throw Error('Нота у рядку ' + (i + 1) + ' виходить за межі C3–B4.');
    if (!join && text && !text.endsWith('\n')) { text += ' '; offset++; }
    const from = offset;
    offset += Array.from(spelling).length;
    text += spelling;
    notes.push({ midi, from, to: offset, duration: beats * 60 / bpm, line: i + 1 });
  }
  if (!notes.some(n => n.midi !== undefined)) throw Error('Додайте хоча б один склад з нотою.');
  return { text: text.trimEnd(), notes, transpose, vibrato };
}

export function choirScore(arrangement: ChoirArrangement, part: 'lead' | 'alto' | 'high' | 'bass'): ParsedSong {
  const { bars, bpm, meter, style, lang } = arrangement;
  const brisk = meter !== 3;
  const bassSyll = lang === 'en' ? 'Boom ' : 'Дум ';
  const heySyll = lang === 'en' ? 'Hey ' : lang === 'ru' ? 'Эй ' : 'Гей ';
  const vowelLow = lang === 'en' ? 'Ooh' : 'У';
  const vowelHigh = lang === 'en' ? 'Ahh' : 'А';
  const barNotesRap: boolean[] = [];
  const score = bars.flatMap(({ lead, notes, section, backing, rap }, i) => {
    if (part === 'lead') {
      const isRap = rap ?? (style === 'rap' && (section === 'verse' || section === 'break'));
      for (const l of lead) if (l.trim()) barNotesRap.push(isRap);
      return lead;
    }
    if (backing) return backing[part];
    if (i === 0 || (part === 'high' && i === 1)) return ['- ' + meter];
    if (part === 'bass') {
      if (meter === 2 && i < bars.length - 1) return [bassSyll + notes![2] + ' 0.5', '- 0.5', bassSyll + notes![2] + ' 0.5', '- 0.5'];
      return meter === 4 && i < bars.length - 1
        ? [bassSyll + notes![2] + ' 1.5', '- 0.5', bassSyll + notes![2] + ' 1.5', '- 0.5']
        : [bassSyll + notes![2] + ' ' + meter];
    }
    const pitch = notes![part === 'alto' ? 0 : 1];
    if (meter === 2 && i < bars.length - 1) {
      if (section === 'chorus' && part === 'high') return ['- 1', heySyll + pitch + ' 0.5', '- 0.5'];
      return part === 'alto' ? [vowelLow + ' ' + pitch + ' 1', '- 1'] : ['- 1', vowelLow + ' ' + pitch + ' 1'];
    }
    const vowel = part === 'high' && (section === 'chorus' || (!section && i >= 4)) ? vowelHigh : vowelLow;
    return meter === 4 && (i < 4 || section === 'verse') ? ['- 2', vowel + ' ' + pitch + ' 2'] : [vowel + ' ' + pitch + ' ' + meter];
  }).join('\n');
  const parsed = parseSong(score, bpm, part === 'bass' ? -12 : part === 'lead' ? 'auto' : 0, !brisk && style !== 'rap');
  if (part === 'lead') {
    parsed.notes.forEach((n, idx) => {
      if (barNotesRap[idx]) n.rap = true;
    });
  }
  const partStyle = part === 'lead' ? style : (style === 'rap' ? 'march' : style);
  return { ...parsed, style: partStyle, lang };
}

export const IOTATED_VOWELS: Record<string, string> = { 'я': 'а', 'ю': 'у', 'є': 'е', 'ї': 'і' };
export const FULL_SOFT = new Set(['т', 'д', 'н', 'с', 'з', 'ц', 'дз', 'л', 'р']);
export const IOT_GLIDE_MIN = 0.049;
export const VOICEN: Record<string, string> = { 'п': 'б', 'т': 'д', 'х': 'г', 'к': 'ґ', 'ш': 'ж', 'с': 'з', 'ц': 'дз', 'ч': 'дж' };
export const VOICED_OBS = new Set(['б', 'д', 'г', 'ґ', 'ж', 'з', 'дж', 'дз']);
export const MIN_DURATION: Record<string, number> = {
  'а': 0.052, 'о': 0.049, 'у': 0.045, 'е': 0.048, 'и': 0.043, 'і': 0.043,
  'м': 0.042, 'н': 0.040, 'л': 0.040, 'р': 0.033, 'й': 0.026, 'в': 0.037,
  'з': 0.047, 'ж': 0.067, 'г': 0.039, 'с': 0.054, 'ш': 0.058, 'ф': 0.050, 'х': 0.046,
  'б': 0.038, 'д': 0.039, 'ґ': 0.044, 'п': 0.042, 'т': 0.044, 'к': 0.049,
  'ц': 0.061, 'ч': 0.064, 'дз': 0.064, 'дж': 0.067
};

export const STRESS_MARK = '\u0301';
export const isStressMark = (ch: string) => ch === STRESS_MARK || ch === '´';

const HUM_WORD = /м+(?:[-‑–]м+)+/u.source;
const FOCUS_WORD = HUM_WORD + '|' + /(?:\d+(?:[-‑–][\p{L}]+)?|[\p{L}\p{M}'’ʼ´]+)/u.source;
// **слово** from the editor, or *слово* written by hand.
const FOCUS_MARK = /(?<!\*)\*\*?/u.source + '(' + FOCUS_WORD + ')' + /\*\*?(?!\*)/u.source;
export const focusMatches = (text: string) => text.matchAll(new RegExp(FOCUS_MARK, 'giu'));
/** Where each marked word begins in the text. */
export const focusStarts = (text: string) => new Set(Array.from(focusMatches(text), m => (m.index ?? 0) + m[0].indexOf(m[1])));
// ~these words~ are whispered.
export const whisperedLetters = (text: string) => {
  const marked = new Set<number>();
  let k = 0, open = -1;
  for (const ch of text) { if (ch === '~') open = open < 0 ? k : -1; else if (open >= 0) marked.add(k); k++; }
  // An unclosed ~ marks nothing.
  if (open >= 0) for (const i of [...marked]) if (i > open) marked.delete(i);
  return marked;
};

export function toggleTextFocus(text: string, start: number, end: number) {
  for (const word of text.matchAll(new RegExp(FOCUS_MARK + '|' + FOCUS_WORD, 'giu'))) {
    const marked = word[0].startsWith('*');
    const plain = marked ? word[1] : word[0];
    const from = word.index ?? 0;
    const to = from + word[0].length;
    if (start < from || end > to || !/\p{L}/u.test(plain)) continue;
    const before = text.slice(0, from);
    const after = text.slice(to);
    const clauseStart = before.search(/[^.!?,;:…\n]*$/u);
    const clauseLength = (after.match(/^[^.!?,;:…\n]*/u)?.[0] ?? '').length;
    const unmark = (part: string) => part.replaceAll(new RegExp(FOCUS_MARK, 'giu'), '$1');
    const left = unmark(before.slice(clauseStart));
    const right = unmark(after.slice(0, clauseLength));
    const replacement = left + (marked ? plain : '**' + plain + '**') + right;
    const selection = clauseStart + left.length + (marked ? 0 : 2);
    return { start: clauseStart, end: to + clauseLength, replacement, selection, length: plain.length, plain, marked };
  }
  return null;
}

export function setTextStress(text: string, start: number, end: number) {
  const letters = /[a-zа-щьюяєіїґыэёъ'’ʼ\u0301´]+/giu;
  const allVowels = 'аоуеиіяюєїыэёaeiouy';
  for (const word of text.matchAll(letters)) {
    const wIdx = word.index ?? 0;
    const offset = start - wIdx;
    if (offset < 0 || end > wIdx + word[0].length) continue;
    const selected = word[0].slice(offset, end - wIdx);
    const before = word[0].slice(0, offset);
    const target = start === end
      ? before.replace(/[\u0301´]+$/u, '').length - 1
      : /^[аеиіоуяюєїыэёaeiouy][\u0301´]*$/iu.test(selected) ? offset : -1;
    const vowel = word[0][target];
    if (!vowel || !allVowels.includes(vowel.toLowerCase())) continue;

    const prefix = word[0].slice(0, target).replace(/[\u0301´]/gu, '');
    const suffix = word[0].slice(target + 1).replace(/[\u0301´]/gu, '');
    const replacement = prefix + vowel + STRESS_MARK + suffix;
    return { start: wIdx, end: wIdx + word[0].length, replacement, caret: wIdx + prefix.length + 2 };
  }
  return null;
}

// =========================================================================
// PHONEME PHYSICAL & ARTICULATORY DEFINITIONS (24-section waveguide + LF)
// =========================================================================

export type PhonemeClass = 'V' | 'N' | 'L' | 'T' | 'F' | 'P' | 'A';

export interface PhonemeSpec {
  c: PhonemeClass;
  f1: number;
  f2: number;
  f3: number;
  f4: number;
  av?: number;
  af?: number;
  ah?: number;
  nf?: number;
  nq?: number;
  vb?: number;
  nz?: number;
  velum?: number;
  cIdx: number;
  trill?: number;
  dur: number;
  areas: number[];
  jaw: number;
  tongueX: number;
  tongueY: number;
  tongueTip: number;
  lips: number;
}

// Helper to synthesize smooth consonant tract area profile from a neutral base + constriction pinch
function makeConsonantAreas(cIdx: number, minArea: number, width: number, lipArea = 2.2, pharynxArea = 2.8): number[] {
  const out: number[] = [];
  for (let i = 0; i < 24; i++) {
    const x = i / 23;
    const base = pharynxArea + (lipArea - pharynxArea) * x;
    const d = (i - cIdx) / width;
    const pinch = Math.exp(-d * d);
    const a = base * (1 - pinch) + minArea * pinch;
    out.push(Number(Math.max(0.02, a).toFixed(2)));
  }
  return out;
}

export const PHONEMES: Record<string, PhonemeSpec> = {
  // ГОЛОСНІ (exact reference targets + sagittal tract geometry)
  'а': {
    c: 'V', f1: 760, f2: 1250, f3: 2550, f4: 3500, dur: 0.115, cIdx: 5,
    areas: [2.15, 1.70, 1.36, 1.12, 1.00, 0.97, 1.06, 1.31, 1.84, 2.87, 4.88, 7.60, 8.20, 8.40, 8.40, 8.20, 7.80, 7.40, 7.00, 6.80, 6.60, 6.40, 6.20, 6.00],
    jaw: 0.88, tongueX: 0.35, tongueY: 0.12, tongueTip: 0.08, lips: 0.65
  },
  'о': {
    c: 'V', f1: 500, f2: 880, f3: 2450, f4: 3400, dur: 0.115, cIdx: 22,
    areas: [4.63, 3.61, 2.65, 1.90, 1.40, 1.12, 1.01, 1.05, 1.29, 1.83, 2.92, 4.98, 7.20, 7.80, 7.80, 7.40, 6.80, 6.00, 5.10, 4.20, 3.24, 2.30, 1.65, 1.26],
    jaw: 0.58, tongueX: 0.22, tongueY: 0.45, tongueTip: 0.05, lips: -0.58
  },
  'у': {
    c: 'V', f1: 320, f2: 700, f3: 2300, f4: 3300, dur: 0.115, cIdx: 23,
    areas: [2.71, 1.85, 1.13, 0.66, 0.41, 0.35, 0.35, 0.35, 0.57, 1.29, 3.65, 6.40, 7.50, 7.80, 7.80, 7.60, 7.20, 6.60, 5.80, 4.80, 2.90, 1.70, 0.68, 0.36],
    jaw: 0.32, tongueX: 0.15, tongueY: 0.82, tongueTip: 0.05, lips: -0.88
  },
  'е': {
    c: 'V', f1: 565, f2: 1920, f3: 2580, f4: 3550, dur: 0.110, cIdx: 16,
    areas: [0.48, 0.52, 0.62, 0.80, 1.10, 1.54, 2.19, 2.97, 3.73, 4.30, 4.54, 4.42, 4.07, 3.62, 3.19, 2.86, 2.64, 2.53, 2.50, 2.54, 2.61, 2.65, 2.63, 2.53],
    jaw: 0.60, tongueX: 0.72, tongueY: 0.52, tongueTip: 0.22, lips: 0.28
  },
  'и': {
    c: 'V', f1: 410, f2: 1600, f3: 2370, f4: 3450, dur: 0.105, cIdx: 17,
    areas: [0.96, 0.82, 0.78, 0.83, 0.96, 1.18, 1.48, 1.81, 2.12, 2.34, 2.41, 2.32, 2.12, 1.89, 1.64, 1.45, 1.30, 1.20, 1.12, 1.08, 1.04, 0.99, 0.93, 0.86],
    jaw: 0.44, tongueX: 0.58, tongueY: 0.62, tongueTip: 0.28, lips: 0.12
  },
  'і': {
    c: 'V', f1: 270, f2: 2380, f3: 3150, f4: 3800, dur: 0.110, cIdx: 16,
    areas: [0.61, 0.88, 1.32, 1.96, 2.77, 3.62, 4.24, 4.38, 3.96, 3.17, 2.30, 1.56, 1.03, 0.69, 0.49, 0.38, 0.35, 0.35, 0.40, 0.53, 0.79, 1.27, 2.15, 3.68],
    jaw: 0.22, tongueX: 0.92, tongueY: 0.92, tongueTip: 0.42, lips: 0.42
  },

  // СОНОРНІ
  'м': {
    c: 'N', f1: 250, f2: 1000, f3: 2200, f4: 3200, av: 0.12, nz: 1000, velum: 0.95, dur: 0.085, cIdx: 23,
    areas: makeConsonantAreas(23, 0.025, 1.8, 0.025, 3.0),
    jaw: 0.10, tongueX: 0.42, tongueY: 0.38, tongueTip: 0.15, lips: -0.98
  },
  'н': {
    c: 'N', f1: 260, f2: 1500, f3: 2450, f4: 3400, av: 0.125, nz: 1650, velum: 0.92, dur: 0.080, cIdx: 19,
    areas: makeConsonantAreas(19, 0.025, 1.7, 2.0, 2.9),
    jaw: 0.22, tongueX: 0.66, tongueY: 0.68, tongueTip: 0.96, lips: 0.15
  },
  'л': {
    c: 'L', f1: 360, f2: 1100, f3: 2500, f4: 3450, av: 0.28, dur: 0.075, cIdx: 19,
    areas: makeConsonantAreas(19, 0.32, 1.8, 2.4, 2.5),
    jaw: 0.36, tongueX: 0.44, tongueY: 0.54, tongueTip: 0.88, lips: 0.12
  },
  'р': {
    c: 'T', f1: 420, f2: 1350, f3: 2150, f4: 3250, av: 0.40, ah: 0.04, trill: 1.0, dur: 0.075, cIdx: 19,
    areas: makeConsonantAreas(19, 0.34, 1.8, 2.2, 2.6),
    jaw: 0.34, tongueX: 0.56, tongueY: 0.60, tongueTip: 0.86, lips: 0.14
  },
  'й': {
    c: 'L', f1: 275, f2: 2220, f3: 2950, f4: 3650, av: 0.20, dur: 0.065, cIdx: 16,
    areas: [0.75, 1.05, 1.55, 2.20, 2.95, 3.65, 4.10, 4.10, 3.70, 2.95, 2.15, 1.45, 0.95, 0.64, 0.42, 0.32, 0.28, 0.32, 0.44, 0.65, 0.98, 1.48, 2.25, 3.20],
    jaw: 0.24, tongueX: 0.88, tongueY: 0.90, tongueTip: 0.40, lips: 0.32
  },
  'в': {
    c: 'L', f1: 315, f2: 850, f3: 2200, f4: 3200, av: 0.29, af: 0.05, nf: 3500, nq: 0.8, dur: 0.075, cIdx: 22,
    areas: makeConsonantAreas(22, 0.18, 1.8, 0.45, 3.0),
    jaw: 0.20, tongueX: 0.30, tongueY: 0.42, tongueTip: 0.12, lips: -0.62
  },

  // ЩІЛИННІ
  'з': {
    c: 'F', f1: 280, f2: 1550, f3: 2500, f4: 3500, av: 0.17, af: 0.21, nf: 5600, nq: 2.0, dur: 0.085, cIdx: 20,
    areas: makeConsonantAreas(20, 0.13, 1.6, 1.8, 3.2),
    jaw: 0.16, tongueX: 0.72, tongueY: 0.74, tongueTip: 0.84, lips: 0.18
  },
  'ж': {
    c: 'F', f1: 345, f2: 1510, f3: 2180, f4: 3290, av: 0.39, af: 0.48, nf: 2310, nq: 1.22, dur: 0.112, cIdx: 17,
    areas: makeConsonantAreas(17, 0.16, 1.9, 1.4, 3.0),
    jaw: 0.22, tongueX: 0.64, tongueY: 0.76, tongueTip: 0.76, lips: -0.35
  },
  'г': {
    c: 'F', f1: 450, f2: 1100, f3: 2300, f4: 3300, av: 0.22, ah: 0.12, af: 0.04, nf: 1500, nq: 0.8, dur: 0.075, cIdx: 6,
    areas: makeConsonantAreas(6, 0.35, 2.4, 2.8, 1.6),
    jaw: 0.44, tongueX: 0.28, tongueY: 0.42, tongueTip: 0.12, lips: 0.15
  },
  'с': {
    c: 'F', f1: 300, f2: 1600, f3: 2600, f4: 3600, av: 0, af: 0.55, nf: 6400, nq: 1.8, dur: 0.095, cIdx: 20,
    areas: makeConsonantAreas(20, 0.11, 1.5, 1.8, 3.2),
    jaw: 0.14, tongueX: 0.74, tongueY: 0.75, tongueTip: 0.88, lips: 0.20
  },
  'ш': {
    c: 'F', f1: 320, f2: 1700, f3: 2450, f4: 3450, av: 0, af: 0.58, nf: 2900, nq: 1.6, dur: 0.095, cIdx: 17,
    areas: makeConsonantAreas(17, 0.14, 1.8, 1.4, 3.1),
    jaw: 0.20, tongueX: 0.66, tongueY: 0.78, tongueTip: 0.78, lips: -0.38
  },
  'ф': {
    c: 'F', f1: 300, f2: 1000, f3: 2300, f4: 3300, av: 0, af: 0.26, nf: 4200, nq: 0.6, dur: 0.085, cIdx: 22,
    areas: makeConsonantAreas(22, 0.12, 1.6, 0.28, 3.0),
    jaw: 0.14, tongueX: 0.40, tongueY: 0.42, tongueTip: 0.12, lips: -0.72
  },
  'х': {
    c: 'F', f1: 450, f2: 1100, f3: 2300, f4: 3300, av: 0, af: 0.20, ah: 0.12, nf: 1700, nq: 0.9, dur: 0.085, cIdx: 12,
    areas: makeConsonantAreas(12, 0.18, 2.2, 2.5, 2.8),
    jaw: 0.36, tongueX: 0.26, tongueY: 0.76, tongueTip: 0.10, lips: 0.10
  },

  // ВИБУХОВІ
  'б': {
    c: 'P', f1: 240, f2: 850, f3: 2200, f4: 3200, av: 0, vb: 0.06, af: 0.10, nf: 1200, nq: 0.7, dur: 0.070, cIdx: 23,
    areas: makeConsonantAreas(23, 0.02, 1.6, 0.02, 3.0),
    jaw: 0.08, tongueX: 0.42, tongueY: 0.38, tongueTip: 0.15, lips: -1.0
  },
  'д': {
    c: 'P', f1: 260, f2: 1650, f3: 2550, f4: 3500, av: 0, vb: 0.06, af: 0.13, nf: 3200, nq: 1.1, dur: 0.070, cIdx: 19,
    areas: makeConsonantAreas(19, 0.02, 1.6, 2.0, 2.9),
    jaw: 0.16, tongueX: 0.68, tongueY: 0.70, tongueTip: 1.0, lips: 0.15
  },
  'ґ': {
    c: 'P', f1: 280, f2: 1250, f3: 2200, f4: 3200, av: 0, vb: 0.06, af: 0.10, nf: 1800, nq: 1.1, dur: 0.070, cIdx: 12,
    areas: makeConsonantAreas(12, 0.02, 2.0, 2.4, 2.6),
    jaw: 0.24, tongueX: 0.24, tongueY: 0.88, tongueTip: 0.10, lips: 0.12
  },
  'п': {
    c: 'P', f1: 300, f2: 900, f3: 2200, f4: 3200, av: 0, af: 0.28, ah: 0.20, nf: 1300, nq: 0.7, dur: 0.075, cIdx: 23,
    areas: makeConsonantAreas(23, 0.02, 1.6, 0.02, 3.0),
    jaw: 0.08, tongueX: 0.42, tongueY: 0.38, tongueTip: 0.15, lips: -1.0
  },
  'т': {
    c: 'P', f1: 300, f2: 1700, f3: 2600, f4: 3600, av: 0, af: 0.32, ah: 0.18, nf: 3600, nq: 1.0, dur: 0.075, cIdx: 19,
    areas: makeConsonantAreas(19, 0.02, 1.6, 2.0, 2.9),
    jaw: 0.16, tongueX: 0.70, tongueY: 0.72, tongueTip: 1.0, lips: 0.15
  },
  'к': {
    c: 'P', f1: 290, f2: 1510, f3: 2150, f4: 3350, av: 0, af: 0.48, ah: 0.18, nf: 1770, nq: 2.35, dur: 0.092, cIdx: 12,
    areas: makeConsonantAreas(12, 0.02, 2.0, 2.4, 2.6),
    jaw: 0.24, tongueX: 0.24, tongueY: 0.88, tongueTip: 0.10, lips: 0.12
  },

  // АФРИКАТИ
  'ц': {
    c: 'A', f1: 300, f2: 1650, f3: 2600, f4: 3600, av: 0, af: 0.55, nf: 6000, nq: 1.8, dur: 0.100, cIdx: 20,
    areas: makeConsonantAreas(20, 0.02, 1.6, 1.8, 3.1),
    jaw: 0.15, tongueX: 0.72, tongueY: 0.75, tongueTip: 0.94, lips: 0.18
  },
  'ч': {
    c: 'A', f1: 320, f2: 1750, f3: 2500, f4: 3500, av: 0, af: 0.55, nf: 3200, nq: 1.6, dur: 0.100, cIdx: 17,
    areas: makeConsonantAreas(17, 0.02, 1.8, 1.4, 3.0),
    jaw: 0.20, tongueX: 0.66, tongueY: 0.78, tongueTip: 0.84, lips: -0.35
  },
  'дз': {
    c: 'A', f1: 300, f2: 1660, f3: 2570, f4: 3560, av: 0.19, vb: 0.095, af: 0.36, nf: 5500, nq: 1.7, dur: 0.103, cIdx: 20,
    areas: makeConsonantAreas(20, 0.02, 1.6, 1.8, 3.1),
    jaw: 0.16, tongueX: 0.72, tongueY: 0.75, tongueTip: 0.94, lips: 0.18
  },
  'дж': {
    c: 'A', f1: 320, f2: 1680, f3: 2410, f4: 3430, av: 0.21, vb: 0.105, af: 0.40, nf: 2810, nq: 1.55, dur: 0.106, cIdx: 17,
    areas: makeConsonantAreas(17, 0.02, 1.8, 1.4, 3.0),
    jaw: 0.20, tongueX: 0.66, tongueY: 0.78, tongueTip: 0.84, lips: -0.35
  }
};

// =========================================================================
// TEXT -> PHONETIC SEGMENTS
// =========================================================================

export interface Segment {
  type: 'ph' | 'gap' | 'pause';
  char: string;
  srcIdx: number;
  repeatSrc?: number[];
  key?: string;
  c?: PhonemeClass;
  f1?: number;
  f2?: number;
  f3?: number;
  f4?: number;
  av?: number;
  af?: number;
  ah?: number;
  nf?: number;
  nq?: number;
  vb?: number;
  nz?: number;
  velum?: number;
  cIdx?: number;
  trill?: number;
  areas?: number[];
  jaw?: number;
  tongueX?: number;
  tongueY?: number;
  tongueTip?: number;
  lips?: number;
  dur0?: number;
  dur: number;
  durMul: number;
  isVowel?: boolean;
  soft?: boolean;
  li?: number;
  letterWidth?: number;
  iotGlide?: boolean;
  iotation?: 'soft' | 'glide';
  w?: WordMeta;
  isStressed?: boolean;
  isPretonic?: boolean;
  isFocus?: boolean;
  isReactionCore?: boolean;
  isFinalVowel?: boolean;
  /** The phrase asks with a question word or offers a last choice, so it falls at the end. */
  settles?: boolean;
  isTail?: boolean;
  wordInitial?: boolean;
  wordFinal?: boolean;
  phraseKind?: string;
  /** On a pause: two or more exclamation marks, so the sentence before it is shouted. */
  shout?: boolean;
  /** Written between ~ marks: said without voice. */
  whisper?: boolean;
  phrase?: PhraseMeta;
  p?: number;
  level?: number;
  songMidi?: number;
  songAccent?: number;
  songRap?: boolean;
  kind?: string;
  implicit?: boolean;
  func?: boolean;
  t0: number;
  t1: number;
}

export interface WordMeta {
  text: string;
  isFunc: boolean;
  isLatin: boolean;
  focus?: boolean;
  nSyll?: number;
  lang?: 'uk' | 'ru' | 'en';
  reaction?: InterjectionProfile;
  reactionCore?: Segment;
  reactionEnd?: Segment;
  reactionKind?: string;
  laughKind?: LaughKind;
}

export interface PhraseMeta {
  segs: Segment[];
  pause: Segment | null;
  t0: number;
  t1: number;
  kind: string;
  focus: Segment | null;
  nucleus: Segment | undefined;
  wh: boolean;
  wc: number;
  list?: 'mid' | 'last';
  lang?: 'uk' | 'ru' | 'en';
}

function rnd(i: number) {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}
export { rnd };

function latinToCyrillic(word: string) {
  if (EN_WORDS[word]) return EN_WORDS[word];
  let w = word;
  for (const [pat, rep] of EN_RULES) w = w.replace(pat, rep);
  return w;
}

function mkPh(key: string, src: number, extra: Partial<Segment> = {}): Segment {
  const base = PHONEMES[key];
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

function interjectionSegments(letters: string[], tk: RawToken, allowContextual = false): Segment[] | null {
  const text = letters.join('');
  const tkSrc = tk.src as number[];
  for (const profile of INTERJECTIONS) {
    if (profile.contextualPunctOnly && !allowContextual) continue;
    const match = profile.pattern.exec(text);
    if (!match) continue;
    const w: WordMeta = { text, isFunc: false, isLatin: false, focus: tk.focus, reaction: profile };
    const sounds: Segment[] = [];
    let coreSoundIdx = -1;

    if (profile.syllablePattern) {
      const flags = profile.syllablePattern.flags.includes('g') ? profile.syllablePattern.flags : `${profile.syllablePattern.flags}g`;
      const sylls = Array.from(text.matchAll(new RegExp(profile.syllablePattern.source, flags)));
      if (!sylls.length) continue;
      const effectiveKind: LaughKind = (profile.laughKind === 'open' && sylls.length >= 5) ? 'maniacal' : (profile.laughKind ?? 'open');
      w.laughKind = effectiveKind;
      const nSyll = sylls.length;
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
            if (prev && !prev.isVowel) prev.soft = true;
            continue;
          }
          const customKey = profile.syllablePhones?.[gi];
          const isIot = !customKey && Object.hasOwn(IOTATED_VOWELS, run[0]);
          if (isIot) {
            const prev = sounds[sounds.length - 1];
            if (run[0] !== 'ї' && prev && !prev.isVowel && prev.key !== 'й') {
              prev.soft = true;
            } else {
              const av = run[0] === 'ю' ? 0.41 : 0.35;
              const dur0 = run[0] === 'ю' ? 0.075 : 0.064;
              sounds.push(mkPh('й', tkSrc[first], { av, dur0, w, iotGlide: true }));
            }
          }
          const baseKey = customKey || (isIot ? IOTATED_VOWELS[run[0]] : run[0]);
          const durVal = profile.syllableDur?.[gi] ?? profile.duration[gi] ?? 0.08;
          const stretchVal = profile.syllableStretch?.[gi] ?? 0.015;
          const rawDur = Math.min(durVal + stretchVal * 4, durVal + stretchVal * (run.length - 1));
          const soundIdx = sounds.length;
          const seg = mkPh(baseKey, tkSrc[first], {
            w,
            char: run[0],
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
        if (prev && !prev.isVowel) prev.soft = true;
        continue;
      }
      const isIot = Object.hasOwn(IOTATED_VOWELS, run[0]);
      if (isIot) {
        const prev = sounds[sounds.length - 1];
        if (run[0] !== 'ї' && prev && !prev.isVowel && prev.key !== 'й') {
          prev.soft = true;
        } else {
          const av = run[0] === 'ю' ? 0.41 : 0.35;
          const dur0 = run[0] === 'ю' ? 0.075 : 0.064;
          sounds.push(mkPh('й', tkSrc[first], { av, dur0, w, iotGlide: true }));
        }
      }
      const baseKey = profile.phones?.[i] || (isIot ? IOTATED_VOWELS[run[0]] : run[0]);
      const durVal = profile.duration[i] ?? profile.duration[profile.duration.length - 1] ?? 0.1;
      const stretchVal = profile.stretch[i] ?? 0;
      const capVal = profile.cap[i] ?? durVal;
      const soundIdx = sounds.length;
      if (i === profile.vowel) coreSoundIdx = soundIdx;
      if ((tk.mark ?? -1) >= first && (tk.mark ?? -1) < at && VOWELS.includes(run[0])) coreSoundIdx = soundIdx;
      sounds.push(mkPh(baseKey, tkSrc[first], {
        w,
        char: run[0],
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

function wordToSegments(tk: RawToken, allowContextual = false, isSong = false, context = -1): Segment[] {
  let orig = (tk.letters ?? []).slice();
  let letters = orig.map(c => Array.from(c.toLowerCase())[0] || c);
  let src = (tk.src as number[]).slice();
  let mark = tk.mark ?? -1;

  const reaction = isSong ? null : interjectionSegments(letters, tk, allowContextual);
  if (reaction) return reaction;

  const isLatin = letters.some(c => /[a-z]/.test(c));
  if (isLatin) {
    const ua = Array.from(latinToCyrillic(letters.join('')));
    const n = src.length;
    src = ua.map((_, k) => (tk.src as number[])[Math.min(n - 1, Math.floor(k * n / ua.length))]);
    letters = ua;
    orig = ua;
    mark = -1;
  } else if (mark < 0) {
    const hasLower = orig.some(c => c !== c.toUpperCase());
    if (hasLower) {
      for (let i = 1; i < orig.length; i++) {
        if (VOWELS.includes(letters[i]) && orig[i] !== orig[i].toLowerCase()) { mark = i; break; }
      }
    }
  }

  const out: Segment[] = [];
  const spelling = letters.join('');
  let aposPending = false;
  for (let i = 0; i < letters.length; i++) {
    const ch = letters[i], s = src[i];
    if (APOSTROPHES.includes(ch)) { aposPending = true; continue; }
    if (ch === 'ь') {
      const prev = out[out.length - 1];
      if (prev && !prev.isVowel) { prev.soft = true; prev.durMul *= 1.08; }
      continue;
    }
    const prevL = letters[i - 1] || '', nextL = letters[i + 1] || '';
    if (!isLatin && ch === 'т' && prevL === 'с' && (nextL === 'н' || nextL === 'д')) {
      aposPending = false;
      continue;
    }
    const pair = ch + (letters[i + 1] || '');
    if (!isLatin && (pair === 'дж' || pair === 'дз')) {
      const before = spelling.slice(0, i + 1);
      const atPrefix = /^(?:під|від|над|перед|од)$/u.test(before);
      if (!atPrefix || spelling.startsWith('піджак')) {
        out.push(mkPh(pair, s, { li: i, repeatSrc: [s, src[i + 1]] }));
        i++;
        aposPending = false;
        continue;
      }
    }
    if (ch === 'щ') {
      out.push(mkPh('ш', s, { dur0: 0.075, li: i }), mkPh('ч', s, { dur0: 0.085, li: i }));
      aposPending = false;
      continue;
    }
    if (Object.hasOwn(IOTATED_VOWELS, ch)) {
      const prev = out[out.length - 1];
      const stretchSame = prev && prev.isVowel && prev.char === ch && (isSong || letters[i + 1] === ch || letters[i - 2] === ch);
      if (stretchSame) {
        out.push(mkPh(IOTATED_VOWELS[ch], s, { char: ch, li: i }));
        aposPending = false;
        continue;
      }
      const spelledSoft = ch !== 'ї' && prev && !prev.isVowel && prev.key !== 'й'
        && !aposPending && letters[i - 1] !== 'ь';
      if (spelledSoft) {
        prev.soft = true;
      } else {
        const av = ch === 'ю' ? 0.41 : 0.35;
        const dur0 = ch === 'ю' ? 0.082 : 0.072;
        out.push(mkPh('й', s, { av, dur0, li: i, iotGlide: true }));
      }
      out.push(mkPh(IOTATED_VOWELS[ch], s, {
        char: ch, li: i, iotation: spelledSoft ? 'soft' : 'glide'
      }));
      aposPending = false;
      continue;
    }
    if (PHONEMES[ch]) {
      out.push(mkPh(ch, s, { li: i }));
      aposPending = false;
    }
  }
  if (!out.length) return out;

  for (let k = 0; k < out.length - 1; k++) {
    const a = out[k], b = out[k + 1];
    if (!a.isVowel && a.key !== 'й' && b.isVowel && b.key === 'і' && !b.iotation) a.soft = true;
  }

  if (!isLatin) {
    let write = 0;
    for (const current of out) {
      const previous = out[write - 1];
      if (previous && !current.isVowel && previous.key === current.key
        && (previous.li ?? -1) + (previous.letterWidth || 1) === current.li) {
        previous.soft ||= current.soft;
        previous.durMul = Math.min(2.05, previous.durMul + 0.68);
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

    // Collapse sustained identical vowels (2+ in singing like "Ааа", 3+ in speech like "Таааак!")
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
        if (!isSong && runLen >= 3) cur.isStressed = true;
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

  for (let k = out.length - 2; k >= 0; k--) {
    const a = out[k], b = out[k + 1];
    let nk: string | null = null;
    if (a.key === 'г' && b.key === 'к') nk = 'х';
    else if (a.key && b.key && VOICEN[a.key] && VOICED_OBS.has(b.key)) nk = VOICEN[a.key];
    if (nk) out[k] = mkPh(nk, a.srcIdx, { soft: a.soft, durMul: a.durMul, li: a.li, repeatSrc: a.repeatSrc });
  }

  const text = letters.filter(c => !APOSTROPHES.includes(c)).join('');
  const vIdx: number[] = [];
  out.forEach((p, k) => { if (p.isVowel) vIdx.push(k); });
  const n = vIdx.length;
  const isFunc = (!isSong && mark < 0 && n <= 1 && FUNC_WORDS.has(text)) || n === 0;
  let stressK = -1;
  if (n > 0) {
    if (mark >= 0) {
      const k = vIdx.findIndex(idx => out[idx].li === mark || out[idx].repeatSrc?.includes(src[mark]));
      stressK = k >= 0 ? k : -1;
    }
    if (stressK < 0) {
      const forcedK = vIdx.findIndex(idx => out[idx].isStressed);
      if (forcedK >= 0) stressK = forcedK;
      else if (context >= 0 && !isLatin) stressK = Math.min(n - 1, context);
      else if (!isLatin && Object.hasOwn(STRESS_DICT, text)) stressK = Math.min(n - 1, STRESS_DICT[text]);
      else if (isFunc) stressK = -1;
      else {
        const known = isLatin || isSong ? -1 : dictionaryStress(text);
        const sk = isLatin || known >= 0 ? known : suffixStress(text, n);
        stressK = sk >= 0 ? Math.min(n - 1, sk) : (n <= 2 ? 0 : n - 2);
      }
    }
  }
  const w: WordMeta = { text, isFunc, isLatin, focus: tk.focus, nSyll: n };
  out.forEach(p => { p.w = w; });
  vIdx.forEach((idx, k) => { out[idx].isStressed = (k === stressK); });
  out[0].wordInitial = true;
  out[out.length - 1].wordFinal = true;
  return out;
}

export function textToSegments(rawText: string, options: { isSong?: boolean } = {}): Segment[] {
  const isSong = Boolean(options.isSong);
  const raw = Array.from(rawText);
  const focused = focusStarts(rawText);
  const humJoiners = new Set<number>();
  for (const match of rawText.matchAll(new RegExp(/(?<![\p{L}\p{M}])/u.source + REACTION_JOINER_SRC + /(?![\p{L}\p{M}])/u.source, 'giu'))) {
    for (let i = 0; i < match[0].length; i++) {
      if ('-‑–'.includes(match[0][i])) humJoiners.add((match.index ?? 0) + i);
    }
  }
  const isLetter = (c: string) => /\p{L}/u.test(c);
  const isApos = (c: string) => APOSTROPHES.includes(c);
  const tokens: RawToken[] = [];
  let cur: RawToken | null = null;
  const flush = () => { if (cur) { tokens.push(cur); cur = null; } };
  const HYPH_ORD_RE = /^(?:й|ий|ій|ого|ього|го|ому|ьому|му|им|ім|ої|ьої|ї|ою|ьою|их|іх|ими|іми|ти|ми|ма|тьма|ома|а|я|у|ю|е|є|і|м|х)$/iu;
  const BARE_ORD_RE = /^(?:й|ий|ій|ого|ього|го|ому|ьому|му|ої|ьої|ою|ьою|их|іх|ими|іми|ти|тьма)$/iu;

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
      if (vowel && VOWELS.includes(vowel.toLowerCase())) cur!.mark = cur!.letters!.length - 1;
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

  // Resolve numeric tokens into properly declined & stressed Ukrainian words
  const resolvedTokens: RawToken[] = [];
  const UK_CONJ = new Set(['і', 'й', 'та', 'або', 'чи', 'до', 'по']);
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
      if (!UK_CONJ.has(wStr)) prevNumCase = undefined;
      continue;
    }
    const nextTk = tokens[i + 1];
    const nextWord = nextTk?.type === 'word' ? nextTk.letters!.join('').toLowerCase() : undefined;
    const prevIsConj = Boolean(prevWord && (prevWord === 'і' || prevWord === 'й' || prevWord === 'та' || prevWord === 'або' || prevWord === 'чи'));
    const res = resolveNumberToken({
      intPart: tk.intPart!,
      decPart: tk.decPart,
      suffix: tk.suffix,
      prevWord,
      prevWord2,
      prevIsConjunction: prevIsConj,
      prevNumCase,
      nextWord,
      lang: 'uk'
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

  const plain = resolvedTokens.map(tk => tk.type === 'word' ? tk.letters!.filter(c => !APOSTROPHES.includes(c)).join('').toLowerCase() : '');
  const sentenceAt = (idx: number) => {
    const ends = (i: number) => i < 0 || i >= plain.length || '.!?…'.includes(resolvedTokens[i].ch || ' ');
    let from = idx, to = idx;
    while (!ends(from - 1)) from--;
    while (!ends(to + 1)) to++;
    return plain.slice(from, to + 1).filter(Boolean);
  };
  for (let idx = 0; idx < resolvedTokens.length; idx++) {
    const tk = resolvedTokens[idx];
    if (tk.type === 'word') {
      const nextTk = resolvedTokens[idx + 1];
      const allowCtx = nextTk?.type === 'punct' && '!?…'.includes(nextTk.ch || '');
      const vowels = Array.from(plain[idx]).filter(c => VOWELS.includes(c)).length;
      const context = isSong || vowels < 2 ? -1 : contextStress(plain[idx], vowels, plain[idx - 1], plain[idx + 1], sentenceAt(idx));
      const phs = wordToSegments(tk, allowCtx, isSong, context);
      if (!phs.length) continue;
      flushPunct();
      if (prevWasWord) segs.push({ type: 'gap', char: ' ', srcIdx: phs[0].srcIdx, func: prevFunc || phs[0].w?.isFunc, dur: 0, durMul: 1, t0: 0, t1: 0 });
      segs.push(...phs);
      prevWasWord = true;
      prevFunc = !!phs[0].w?.isFunc;
    } else {
      if (!pending) pending = { chars: '', src: tk.src as number };
      pending.chars += tk.ch;
      prevWasWord = false;
    }
  }
  flushPunct();
  if (segs.length && segs[segs.length - 1].type !== 'pause') {
    segs.push({ type: 'pause', kind: 'period', implicit: true, char: '.', srcIdx: raw.length - 1, dur: 0, durMul: 1, t0: 0, t1: 0 });
  }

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
