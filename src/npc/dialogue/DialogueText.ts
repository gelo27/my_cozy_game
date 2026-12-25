import { composeSentence } from './SentenceGenerator';
import { talkText } from './TalkLines';
import type { Lang } from '../../i18n/i18n';
import { Intent, type DialogueAct } from './DialogueProtocol';
import { ukNameForm, ukNameGender, ukQuantity, ukWork } from './UkrainianMorphology';

const tasks = {
  uk: ['поливали грядки', 'збирали врожай', 'сіяли', 'рубали дерево', 'добували камінь'],
  en: ['watering the beds', 'gathering the harvest', 'sowing', 'chopping a tree', 'mining stone'],
} satisfies Record<Lang, readonly string[]>;
function restTime(due: number, uk: boolean, day?: number): string {
  const offset = Math.floor(due / 1440) - (day ?? Math.floor(due / 1440) - 1);
  const minute = due % 1440;
  const clock = `${Math.floor(minute / 60)}:${String(minute % 60).padStart(2, '0')}`;
  const time = minute === 600 && uk ? 'о десятій ранку' : uk ? `о ${clock}` : `at ${clock}`;
  if (offset === 1) return uk ? `завтра ${time}` : `tomorrow ${time}`;
  if (offset === 0) return uk ? `сьогодні ${time}` : `today ${time}`;
  if (offset < 0) return uk ? 'у домовлений час' : 'at the agreed time';
  return uk ? `через ${ukQuantity(offset, 'day')} ${time}` : `in ${offset} days ${time}`;
}

export function dialogueText(act: DialogueAct, lang: Lang, name: (id: number) => string | undefined, day?: number): string {
  const composed = talkText(act, lang, name) ?? composeSentence(act, lang, name);
  if (composed) return composed;
  const uk = lang === 'uk';
  const warm = act.style === 'warm';
  const playful = act.style === 'playful';
  const info = act.evidence;
  const group = (act.audience?.length ?? 1) > 1;
  const vocative = uk && !group
    ? ukNameForm(name(act.listener), 'vocative') : undefined;
  const address = vocative ? `${vocative}, ` : '';
  const appointment = act.due === undefined ? undefined : restTime(act.due, uk, day);
  const variant = (first: string, second: string, third: string) => [first, second, third][act.phrasing ?? 0] ?? first;
  switch (act.intent) {
    case Intent.FishingReady:
      return uk ? 'Діставай вудку й закидай тут. Я приєднаюся!' : 'Get your rod and cast here. I’ll join you!';
    case Intent.FoodRequest:
      if (act.promised) return uk ? 'Пам’ятаєш про яблуко? Якщо вже маєш, саме час перекусити.' :
        'Remember the apple you mentioned? I could use a snack now.';
      return uk ? 'Ніяк не вдається перекусити. У тебе є яблуко?' : 'I haven’t managed to eat. Have you got an apple?';
    case Intent.SeedWarning:
      return uk ? 'У скрині бракувало насіння навіть на одну грядку. Що робити далі?' :
        'Last time I checked, there wasn’t enough seed for one bed. What should I do?';
    case Intent.SeedDetails:
      if (!act.amount) return uk ? 'Треба поповнити запас насіння у скрині.' : 'We could use more seeds in the chest.';
      return uk ? `На одну грядку потрібно ${act.amount} насінини однієї культури. Поклади їх у скриню.` :
        `One bed takes ${act.amount} seeds of the same crop. Put them in the chest.`;
    case Intent.WorkQuestion:
      return uk ? 'Яку роботу мені зараз поставити на перше місце?' : 'What job should I prioritize?';
    case Intent.RestQuestion:
      return uk ? 'Щось я вже без сил. Як гадаєш, час перепочити?' : 'I’m getting tired. Think it’s time for a break?';
    case Intent.PlayerTopics:
      return uk ? 'Про що хочеш поговорити?' : 'What would you like to talk about?';
    case Intent.PlayerLater:
      return uk ? 'Гаразд, поговоримо іншим разом.' : 'All right, let’s talk another time.';
    case Intent.AppleThanks:
      return uk ? 'Дякую за яблуко! Тепер маю більше сил.' : 'Thanks for the apple! I feel better already.';
    case Intent.AppleMissing:
      return uk ? 'Зараз не вийшло. Нічого, розберемося пізніше.' : 'That didn’t work out. We can try later.';
    case Intent.PromiseNoted:
      return uk ? 'Дякую! Якщо матимеш яблуко, принеси його протягом трьох годин.' :
        'Thanks! Bring it within the next three hours if you can.';
    case Intent.HarvestAccepted:
      return uk ? 'Добре, насамперед збиратиму врожай.' : 'All right, I’ll prioritize harvesting.';
    case Intent.JobContinues:
      return uk ? 'Тоді поки залишуся при своїй роботі.' : 'I’ll stick to my current job for now.';
    case Intent.PersonalBoundary:
      return uk ? 'Мені поки не хочеться говорити про інших. Запитай краще про мене.' :
        'I’d rather keep that private. Ask me about myself instead.';
    case Intent.PlayerFriends: {
      const person = act.person ? name(act.person) : undefined;
      const partner = uk ? ukNameForm(person, 'instrumental') : person;
      if (!partner) return uk ? 'Поки що знайомлюся з усіма.' : 'I’m still getting to know everyone.';
      if (act.affinity === 'tense') return uk ? `Ми з ${partner} поки не завжди ладнаємо.` : `${partner} and I don’t always get along.`;
      return uk ? `Ми з ${partner} добре ладнаємо.` : `${partner} and I get on well.`;
    }
    case Intent.PlayerPlans:
      if (appointment && act.plan === 'fish') return uk ? `У мене в планах риболовля ${appointment}.` : `I’m going fishing ${appointment}.`;
      if (appointment) return uk ? `Ми домовилися перепочити разом ${appointment}.` : `We’re meeting for a break ${appointment}.`;
      if (act.plan === 'idle') return uk ? 'Нічого конкретного ще не планую.' : 'I haven’t made any firm plans yet.';
      if (act.plan === 'work') return uk ? 'Спершу хочу закінчити поточну справу.' : 'I’d like to finish my current task first.';
      return uk ? 'Хочу трохи відпочити.' : 'I’d like a little rest.';
    case Intent.PlayerWish:
      if (act.plan === 'social') return uk ? 'Хотілося б частіше збиратися всім разом.' : 'I wish we could meet up more often.';
      if (act.plan === 'explore') return uk ? 'Мрію знайти нове тихе місце біля води.' : 'I’d love to find a quiet new spot by the water.';
      if (act.plan === 'rest') return uk ? 'Зараз мрію про тиху годинку в затінку.' : 'I could use a quiet hour in the shade.';
      return uk ? 'Хочу навчитися чогось нового на фермі.' : 'I’d love to learn something new on the farm.';
    case Intent.PlayerThanks:
      return uk ? 'Приємно, що тобі цікаво. Дякую!' : 'I’m glad you’re interested. Thanks!';
    case Intent.GiveApple:
    case Intent.PromiseApple:
    case Intent.SetHarvest:
    case Intent.StayOnJob:
    case Intent.PlayerNews:
    case Intent.PlayerMemory:
    case Intent.PlayerEncourage:
    case Intent.PlayerWhatsWrong:
    case Intent.PlayerCheer:
    case Intent.PlayerMakePeace:
    case Intent.PlayerSorry:
    case Intent.PlayerAllow:
    case Intent.PlayerRefuse:
    case Intent.PlayerOuting:
    case Intent.PlayerTaste:
    case Intent.PlayerStory:
    case Intent.PlayerMore:
    case Intent.PlayerLaugh:
      return dialogueChoiceText(act.intent, lang);
    case Intent.PlayerCheckIn:
      if (act.status === 'hunger') return uk ? 'Поки що голодно. Зараз би щось перекусити.' : 'I’m hungry. A little snack would help.';
      if (act.status === 'rest') return uk ? 'Сил уже малувато. Хочеться трохи перепочити.' : 'I’m low on energy. A break would be nice.';
      if (act.status === 'working') return uk ? 'Зі мною все гаразд. Зараз маю трохи роботи.' : 'I’m doing fine. I have some work to do.';
      return uk ? 'Почуваюся добре. Дякую, що питаєш!' : 'I feel good. Thanks for asking!';
    case Intent.Report: {
      const task = info && tasks[lang][info.detail - 1];
      if (!task) return uk ? 'На фермі є робота.' : 'There is work on the farm.';
      const actor = info.actor === act.speaker ? undefined : name(info.actor);
      if (uk) {
        const gender = ukNameGender(name(info.actor));
        const verb = ukWork(info.detail, { gender });
        if (info.actor === act.speaker && gender) return `Я нещодавно ${verb}.`;
        if (info.actor === act.speaker) return `Це моя робота. Нещодавно довелося ${ukWork(info.detail, { tense: 'infinitive' })}.`;
        const work = actor && gender ? `${actor} ${verb}` : `на фермі ${verb}`;
        if (info.confidence < 255) return `Кажуть, ${work}.`;
        const lead = playful ? 'На фермі нудьгувати ніколи' : warm ? 'Є новина з ферми' : 'Це було на моїх очах';
        const scene = work[0].toUpperCase() + work.slice(1);
        return variant(`${lead}. Нещодавно ${work}.`, `Можу сказати точно: нещодавно ${work}.`,
          `${scene}. Це було на моїх очах.`);
      }
      if (info.actor === act.speaker) return `I was ${task} earlier.`;
      const subject = actor ?? 'someone';
      const lead = info.confidence < 255 ? `I heard ${subject} was` : playful ? `Never a dull day. I saw ${subject}` :
        warm ? `A bit of farm news. I saw ${subject}` : `I saw ${subject}`;
      return `${lead} ${task}.`;
    }
    case Intent.ExplainSource: {
      if (info?.actor === act.speaker) return uk ? 'Це моя робота, я добре пам’ятаю.' : 'It was my own work. I remember it.';
      if (info && info.confidence < 255) {
        const source = name(info.source);
        if (!source) return uk ? 'Це з чужих слів.' : 'I heard it from someone else.';
        const genitive = ukNameForm(source, 'genitive');
        return uk ? genitive ? `За словами ${genitive}.` : 'Це з чужих слів.' : `I heard it from ${source}.`;
      }
      return uk ? 'Це було на моїх очах.' : 'I saw it myself.';
    }
    case Intent.InviteFishing:
      if (act.proactive) return uk ? 'Тут можна закинути вудку. Порибалимо разом?' : 'We can cast from here. Want to fish together?';
      return uk ? address ? `${address}закинемо вудки з цього берега?` :
        variant('Ходімо порибалимо тут неподалік?', 'Як щодо риболовлі? Тут саме є де закинути вудку.', 'Закинемо вудки з цього берега?') :
        variant('Fancy fishing here?', 'How about fishing? There’s room to cast from here.', 'Shall we cast from this bank?');
    case Intent.AcceptFishing:
      return uk ? variant('Я за. Залюбки порибалю.', 'Добре, залишуся й порибалю з вами.', 'О, риболовля мені до душі.') :
        variant('Count me in.', 'Sure, I’ll stay and fish.', 'I’d love to fish for a bit.');
    case Intent.DeclineFishing:
      if (act.replyToIntent === Intent.DeclineFishing) return uk ? 'Гаразд, якось іншим разом.' : 'All right, another time.';
      if (act.replyToIntent === Intent.AcceptFishing) return uk ? 'Зараз тут не вийде закинути. Спробуймо пізніше.' : 'We can’t cast here now. Let’s try later.';
      return uk ? 'Я цього разу пропущу. Може, іншим разом.' : 'I’ll sit this one out. Maybe another time.';
    case Intent.FishingAgreement:
      return uk ? variant('Домовилися. За хвильку закидаємо вудки.', 'Гаразд, за хвильку зустрічаємося тут із вудками.', 'Тоді порибалимо тут. Почнемо за хвильку.') :
        variant('Deal. We’ll cast here in a moment.', 'All right. Bring your rod here in a moment.', 'Let’s fish from here. We’ll start shortly.');
    case Intent.OfferApple:
      return uk ? address ? `${address}хочеш яблуко?` :
        variant('Маю яблуко. Хочеш?', 'Пригощайся яблуком, якщо хочеш.', 'Може, перекусиш яблуком?') :
        variant('I have an apple. Want it?', 'Would you like an apple?', 'How about an apple for a snack?');
    case Intent.TakeApple:
      return uk ? variant('Дякую! Зараз яблуко якраз доречне.', 'О, дякую, саме хотілося перекусити.', 'Дякую за яблуко.') :
        variant('Thanks! That hits the spot.', 'Oh, thanks. I could use a snack.', 'Thanks for the apple.');
    case Intent.DeclineApple:
      return uk ? 'Дякую. Може, іншим разом.' : 'Thanks. Maybe another time.';
    case Intent.AcceptRest:
      if (appointment) return uk ? `Добре, прийду сюди ${appointment}.` : `All right, I’ll come here ${appointment}.`;
      return uk ? playful ? 'Домовились. Навіть сапці потрібна перерва.' : 'Добре, трохи перепочину.' :
        playful ? 'Deal. Even a hoe needs a break.' : 'All right. I’ll take a short break.';
    case Intent.DeclineRest:
      if (appointment) return uk ? 'Дякую, але не обіцяю, що зможу прийти.' : 'Thanks, but I can’t promise I’ll make it.';
      return uk ? warm ? 'Дякую, але зараз мені це не підходить.' : 'Зараз краще займуся своїми справами.' :
        warm ? 'Thanks, but now isn’t a good time.' : 'I’ll stick to what I was doing.';
    case Intent.Status:
      if (act.status === 'hunger') return uk ? 'Ох, хочеться їсти. Саме час щось перекусити.' : 'I could use something to eat.';
      if (act.status === 'working') {
        if (!uk) return 'I have a job on the farm. I can talk for a moment.';
        const gender = ukNameGender(name(act.speaker));
        if (!gender) return 'Маю справу на фермі. Є хвилинка, поки не повернуся до роботи.';
        return `Маю справу на фермі, але ${gender === 'feminine' ? 'готова' : 'готовий'} трохи поговорити.`;
      }
      if (act.status === 'rest') return uk ? 'Трохи перепочину. Можемо поговорити.' : 'I’m taking a short break. We can talk.';
      return uk ? warm ? 'Вітаю! Як справи?' : 'Є хвилинка поговорити.' :
        warm ? 'Hello! How’s it going?' : 'I have a moment to talk.';
    case Intent.Greeting:
      if (address) return variant(`${address}вітаю! Як тобі цей день?`, `${address}привіт! Як справи?`,
        `${address}добре тебе бачити!`);
      return uk ? warm ? group ? 'Привіт! Як вам цей день?' : 'Привіт! Як тобі цей день?' : 'Вітаю.' :
        warm ? 'Hi! How’s your day going?' : 'Hello.';
    case Intent.Farewell:
      return uk ? address ? `${address}до зустрічі.` : variant('Ще побачимося.', 'Гарного дня!', 'До зустрічі на фермі.') :
        variant('See you later.', 'Have a good day!', 'See you around the farm.');
    case Intent.AskTopic:
      return uk ? `Що ${group ? 'вам' : 'тобі'} запам’яталося сьогодні на фермі?` : 'What stood out on the farm today?';
    case Intent.Answer:
      return info ? dialogueText({ ...act, intent: Intent.Report }, lang, name, day) :
        uk ? 'Поки нічого особливого не згадаю.' : 'Nothing comes to mind just now.';
    case Intent.AskSource:
      return uk ? variant('Звідки ти це знаєш?', 'Це було на твоїх очах чи тобі переказали?', 'А звідки така новина?') :
        variant('How do you know?', 'Did you see it yourself, or did someone tell you?', 'Where did you hear that?');
    case Intent.Clarify:
      return uk ? 'Уточни, будь ласка. Це було на твоїх очах?' : 'Could you clarify? Did you see it yourself?';
    case Intent.Recall: {
      const report = dialogueText({ ...act, intent: Intent.Report }, lang, name, day);
      return uk ? `О, згадалося. ${report}` : `That reminds me. ${report}`;
    }
    case Intent.Hypothesize: {
      const task = info && tasks[lang][info.detail - 1];
      if (!task) return uk ? 'Можливо, сьогодні ще буде робота.' : 'There might be more work today.';
      return uk ? `Схоже, нещодавно ${task}. Так мені переказали.` : `They may have been ${task}. That’s what I heard.`;
    }
    case Intent.Doubt:
      return uk ? variant('Можливо. З переказу важко знати напевно.', 'Ой, чого тільки люди не кажуть.', 'Не вірю, поки не побачу.') :
        variant('Maybe. It’s hard to be sure secondhand.', 'Oh, people say all sorts of things.', 'I won’t believe it until I see it.');
    case Intent.Praise:
      return uk ? variant('Добре, коли хтось береться за справу.', 'Молодці! На таких ферма й тримається.', 'Оце я розумію, робота!') :
        variant('It’s good when someone gets things moving.', 'Well done! That’s what keeps the farm going.', 'Now that’s what I call work!');
    case Intent.Complain:
      return uk ? variant('Сьогодні сил обмаль. Хочеться спокійнішого темпу.', 'Ох, ноги вже не несуть.', 'Щось я сьогодні як сонна муха.') :
        variant('I’m running low today. A slower pace would help.', 'Oh, my legs are giving out.', 'I’m as slow as a sleepy fly today.');
    case Intent.Joke:
      return uk ? variant('Ще трохи — і грядки самі попросять вихідний.', 'А хто не працював, той мені пиріг винен!', 'Гляди, скоро лопата тобі почне снитися.') :
        variant('At this rate, the garden beds will ask for a day off.', 'And whoever skipped work owes me a pie!', 'Careful, you’ll soon be dreaming of shovels.');
    case Intent.Tease:
      return uk ? variant('Ого, ще трохи — і ферма замовить тобі медаль.', 'Обережно, бо зазнаєшся!', 'Та ми вже чули. Разів десять.') :
        variant('Careful, the farm might order you a medal.', 'Watch out, it’ll go to your head!', 'We’ve heard. About ten times.');
    case Intent.Thank:
      if (act.replyToIntent === Intent.Praise) {
        return uk ? variant('Дякую на доброму слові!', 'Приємно це чути.', 'Та пусте, але дякую!') :
          variant('Thanks for the kind words!', 'That’s nice to hear.', 'Oh, it’s nothing, but thanks!');
      }
      return uk ? variant('Дякую за розповідь.', 'Добре, що ти мені кажеш.', 'Буду знати!') :
        variant('Thanks for telling me.', 'I’m glad you told me.', 'Good to know!');
    case Intent.RequestHelp:
      return uk ? `${group ? 'Підкажіть' : 'Підкажи'}, що тут нещодавно робили?` : 'Could someone tell me what’s been done here lately?';
    case Intent.OfferHelp:
      return uk ? 'Можу розповісти те, що знаю.' : 'I can share what I know.';
    case Intent.Help:
      return info ? dialogueText({ ...act, intent: Intent.Report }, lang, name, day) :
        uk ? 'Як щось помічу, розповім.' : 'I’ll tell you if I notice something.';
    case Intent.Invite:
      return uk ? address ? variant(`${address}є хвилинка поговорити?`, `${address}можна тебе на хвильку?`, `${address}поговоримо трохи?`) :
        variant('Є хвилинка поговорити?', 'Маєте час на розмову?', 'Поговоримо трохи?') :
        variant('Have a minute to talk?', 'Can we talk for a moment?', 'Up for a quick chat?');
    case Intent.Agree:
      return uk ? variant('Так, маю хвилинку.', 'Авжеж, кажи.', 'Слухаю тебе уважно.') :
        variant('Yes, I have a minute.', 'Sure, go on.', 'I’m all ears.');
    case Intent.Decline:
      if (act.replyToIntent === Intent.Apologize) return uk ? 'Дякую за вибачення. Мені ще треба трохи часу.' : 'Thanks for apologizing. I still need a little time.';
      return uk ? 'Дякую, цього разу побіжу у справах.' : 'Thanks, I’ll get back to my errands this time.';
    case Intent.Disagree:
      if (act.replyToIntent === Intent.Tease) return uk ? variant('Мені цей жарт не до душі.', 'Краще без таких жартів, будь ласка.', 'Мене це зачепило.') :
        variant('I didn’t like that joke.', 'Please don’t joke about me like that.', 'That hurt a bit.');
      return uk ? 'Не поспішаймо з висновком.' : 'I wouldn’t jump to that conclusion.';
    case Intent.Apologize:
      return uk ? variant(`${group ? 'Вибачте' : 'Вибач'}. Невдалий жарт.`, 'Пробач, будь ласка. Невдало пожартувалося.', 'Розумію. Вибач за той жарт.') :
        variant('Sorry. That was a bad joke.', 'I’m sorry. The joke landed badly.', 'I understand. Sorry about the joke.');
    case Intent.Forgive:
      return uk ? variant('Дякую за вибачення. Ходімо далі.', 'Гаразд. Давай залишимо це позаду.', 'Дякую. Тепер можемо говорити далі.') :
        variant('Thanks for apologizing. Let’s move on.', 'All right. Let’s put that behind us.', 'Thanks. We can keep talking.');
    case Intent.OfferRest:
      if (appointment) return uk ? `Зустрінемося тут ${appointment}, щоб разом перепочити?` :
        `Shall we meet here ${appointment} for a break?`;
      return uk ? variant('Може, трохи перепочинемо разом?', 'Зробімо невелику перерву?', 'Як щодо короткого перепочинку?') :
        variant('Shall we take a short break together?', 'Time for a little break?', 'How about a quick rest?');
    case Intent.Agreement:
      if (appointment) return uk ? `Домовилися. Зустрічаємося тут ${appointment}.` :
        `Agreed. We’ll meet here ${appointment}.`;
      return uk ? 'Домовилися. Перерва починається.' : 'Agreed. Time for a break.';
    case Intent.Remind:
      if (appointment) return uk ? `Пам’ятаймо про зустріч тут ${appointment}.` : `Remember, we’re meeting here ${appointment}.`;
      return uk ? 'Пам’ятаймо, що домовилися трохи перепочити.' : 'Remember, we agreed to take a short break.';
    case Intent.Surprise:
      return uk ? variant('Ого, цікаво це чути.', 'Та невже?', 'От тобі й маєш!') :
        variant('Oh, that’s interesting to hear.', 'You don’t say?', 'Well, look at that!');
    case Intent.Boast:
      return uk ? `Гадаю, мені це добре вдалося. ${dialogueText({ ...act, intent: Intent.Report }, lang, name, day)}` :
        `I’m proud of that. ${dialogueText({ ...act, intent: Intent.Report }, lang, name, day)}`;
    case Intent.ChangeTopic:
      return uk ? 'А поговорімо ще про щось.' : 'Let’s talk about something else too.';
    case Intent.End:
      return uk ? 'На цьому й закінчімо.' : 'Let’s leave it there.';
    default:
      return '';
  }
}

const playerLabels: Partial<Record<Intent, [string, string]>> = {
  [Intent.AcceptFishing]: ['Так, порибалімо разом', 'Yes, let’s fish together'],
  [Intent.DeclineFishing]: ['Сьогодні без мене', 'Count me out today'],
  [Intent.PlayerTopics]: ['Поговорімо про інше', 'Change the subject'],
  [Intent.PlayerNews]: ['Які новини на фермі?', 'Any farm news?'],
  [Intent.PlayerMemory]: ['Що тобі запам’яталося?', 'What do you remember?'],
  [Intent.PlayerFriends]: ['З ким ти ладнаєш?', 'Who do you get along with?'],
  [Intent.PlayerPlans]: ['Які в тебе плани?', 'What are your plans?'],
  [Intent.PlayerWish]: ['Про що ти мрієш?', 'What do you dream about?'],
  [Intent.PlayerCheckIn]: ['Як ти почуваєшся?', 'How are you feeling?'],
  [Intent.PlayerLater]: ['Поговоримо пізніше', 'Let’s talk later'],
  [Intent.GiveApple]: ['Дати яблуко з рюкзака', 'Give an apple from my backpack'],
  [Intent.PromiseApple]: ['Принесу яблуко протягом трьох годин', 'I’ll bring an apple within three hours'],
  [Intent.SeedDetails]: ['Скільки насіння потрібно?', 'How many seeds do you need?'],
  [Intent.WorkQuestion]: ['Обговорімо роботу', 'Let’s discuss work'],
  [Intent.SetHarvest]: ['Змінити професію на збір урожаю', 'Switch to harvesting'],
  [Intent.StayOnJob]: ['Продовжуй свою роботу', 'Keep your current job'],
  [Intent.PlayerEncourage]: ['Дякую за новину!', 'Thanks for the news!'],
  [Intent.PlayerWhatsWrong]: ['Що сталося?', 'What’s wrong?'],
  [Intent.PlayerCheer]: ['Тримайся, усе буде добре!', 'Hang in there, it’ll be fine!'],
  [Intent.PlayerMakePeace]: ['Помиріться, сварка того не варта', 'Make up, it’s not worth a fight'],
  [Intent.PlayerSorry]: ['Вибач, це моя провина', 'I’m sorry, that’s my fault'],
  [Intent.PlayerAllow]: ['Гаразд, роби те, що любиш', 'All right, do what you love'],
  [Intent.PlayerRefuse]: ['Ні, не зараз', 'No, not now'],
  [Intent.PlayerOuting]: ['Ходімо посидимо разом', 'Let’s go and sit together'],
  [Intent.PlayerTaste]: ['Яка робота тобі до душі?', 'What work do you enjoy?'],
  [Intent.PlayerStory]: ['Розкажи щось цікаве', 'Tell me a story'],
  [Intent.PlayerMore]: ['І що далі?', 'And then what?'],
  [Intent.PlayerLaugh]: ['Ха-ха, оце історія!', 'Ha-ha, what a story!'],
};

export function dialogueChoiceText(intent: Intent, lang: Lang): string {
  const label = playerLabels[intent];
  if (label) return label[lang === 'uk' ? 0 : 1];
  if (intent === Intent.AskSource) return lang === 'uk' ? 'Звідки ти це знаєш?' : 'How do you know?';
  if (intent === Intent.OfferRest) return lang === 'uk' ? 'Може, перепочинеш?' : 'How about a break?';
  return lang === 'uk' ? 'Завершити розмову' : 'End conversation';
}
