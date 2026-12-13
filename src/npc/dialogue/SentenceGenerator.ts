import type { Lang } from '../../i18n/i18n';
import { Intent, type DialogueAct } from './DialogueProtocol';
import { ukNameForm, ukNameGender, ukWork } from './UkrainianMorphology';

const workEnglish = ['watering the beds', 'gathering the harvest', 'sowing', 'chopping a tree', 'mining stone'];
const introductions = {
  uk: ['До речі', 'Знаєш', 'Ось що', 'Слухай'],
  en: ['By the way', 'You know', 'Here’s the thing', 'Listen'],
};

function sentence(body: string, lead = '', punctuation = '.'): string {
  const text = lead ? `${lead}, ${body}` : body;
  return text.charAt(0).toUpperCase() + text.slice(1) + punctuation;
}

/** Select syntax only after resolving who actually did the work and how the speaker knows. */
function report(act: DialogueAct, lang: Lang, name: (id: number) => string | undefined): string | undefined {
  const fact = act.evidence;
  if (!fact || !Number.isInteger(fact.detail) || !workEnglish[fact.detail - 1]) return undefined;
  const self = fact.actor === act.speaker;
  const actor = name(fact.actor);
  const rumor = fact.confidence < 255 || act.intent === Intent.Hypothesize;
  const uk = lang === 'uk';
  const variant = act.phrasing === 1 || act.phrasing === 2 ? act.phrasing : 0;
  const voice = act.voice!;
  const source = fact.source === act.speaker ? undefined : name(fact.source);
  const from = uk ? ukNameForm(source, 'genitive') : source;
  let clause: string;
  if (uk) {
    const gender = ukNameGender(actor);
    const verb = ukWork(fact.detail, { gender });
    if (gender) clause = `${self ? 'я' : actor} ${verb}`;
    else if (self) clause = `мені довелося ${ukWork(fact.detail, { tense: 'infinitive' })}`;
    else clause = `на фермі ${verb}`;
  } else {
    clause = `${self ? 'I' : actor || 'someone'} was ${workEnglish[fact.detail - 1]}`;
  }
  if (rumor) {
    if (from && variant === 1) return sentence(clause, uk ? `За словами ${from}` : `According to ${from}`);
    return uk ? sentence(clause, variant === 2 ? 'Як мені переказали' : 'Кажуть') : sentence(`I heard ${clause}`);
  }
  if (act.intent === Intent.Recall) return sentence(clause, uk ? 'Пригадую' : 'As I recall');
  if (act.intent === Intent.Boast && self) {
    return sentence(clause) + (uk ? ' І як же гарно вийшло!' : ' I’m proud of how that went!');
  }
  if (voice.direct > 0.7 || voice.talkative < 0.3) return sentence(clause);
  const time = uk ? ['нещодавно', 'трохи раніше', 'ось недавно'] : ['earlier', 'a little while ago', 'just a while ago'];
  if (variant === 1 && voice.talkative > 0.62) {
    const lead = favorite(act, lang);
    return sentence(uk ? `нещодавно ${clause}` : `${clause} earlier`, lead);
  }
  if (!self && variant === 2) return uk ? sentence(`на моїх очах ${clause}`) : sentence(`I saw ${actor || 'someone'} ${workEnglish[fact.detail - 1]}`);
  return sentence(uk ? `${time[variant]} ${clause}` : `${clause} ${time[variant]}`);
}

function favorite(act: DialogueAct, lang: Lang): string {
  const index = act.voice!.favorite;
  if ((act.audience?.length ?? 1) > 1 && lang === 'uk') {
    if (index === 1) return 'Знаєте';
    if (index === 3) return 'Слухайте';
  }
  return introductions[lang][index];
}

const questions = {
  uk: {
    chat: ['є хвилинка поговорити', 'поговоримо трохи', 'можна на хвильку'],
    rest: ['перепочинемо разом', 'зробимо коротку перерву', 'відпочинемо трохи'],
    fish: ['закинемо вудки з цього берега', 'порибалимо тут разом', 'спробуємо тут щось упіймати'],
    apple: ['хочеш яблуко', 'візьмеш яблуко', 'перекусиш яблуком'],
  },
  en: {
    chat: ['do you have a minute to talk', 'can we chat for a bit', 'got a moment'],
    rest: ['shall we rest together', 'shall we take a quick break', 'how about a little rest'],
    fish: ['shall we cast from this bank', 'want to fish here together', 'shall we try our luck here'],
    apple: ['want an apple', 'would you like an apple', 'how about an apple for a snack'],
  },
};

export function composeSentence(act: DialogueAct, lang: Lang, name: (id: number) => string | undefined): string | undefined {
  const voice = act.voice;
  if (!voice) return undefined;
  const uk = lang === 'uk';
  const many = (act.audience?.length ?? 1) > 1;
  const listener = !many && act.listener ? name(act.listener) : undefined;
  const address = uk ? ukNameForm(listener, 'vocative') : listener;
  const variant = act.phrasing === 1 || act.phrasing === 2 ? act.phrasing : 0;
  const polite = voice.polite >= 0.55;
  if (act.evidence && [Intent.Report, Intent.Answer, Intent.Recall, Intent.Boast, Intent.Help, Intent.Hypothesize].includes(act.intent)) {
    return report(act, lang, name);
  }
  if (act.intent === Intent.Apologize && act.reconciliation) {
    return sentence(uk ? 'пробач за той жарт. Я досі про нього думаю' : 'I’m sorry about that joke. It’s been on my mind', address);
  }
  if (act.intent === Intent.Tease && voice.humor > 0.65 && act.replyToIntent === Intent.Boast) {
    return uk ? 'То де ж твоя медаль за таку роботу?' : 'So where’s your medal for all that work?';
  }
  if (act.intent === Intent.Joke && act.replyToIntent === Intent.Tease) {
    return uk ? 'А медаль можна шоколадну?' : 'Can my medal be made of chocolate?';
  }
  if (act.intent === Intent.Greeting) {
    const greeting = uk ? (polite ? 'вітаю' : 'привіт') : (polite ? 'hello' : 'hi');
    const opening = sentence(greeting, address, voice.expressive > 0.5 ? '!' : '.');
    if (voice.talkative < 0.4) return opening;
    const question = uk ? ['Як справи?', 'Як минає день?', 'Що нового?'] : ['How are you?', 'How’s your day going?', 'What’s new?'];
    return opening + ' ' + question[variant];
  }
  if (act.intent === Intent.AskTopic || act.intent === Intent.RequestHelp) {
    const ask = uk ? (many ? 'підкажіть' : 'підкажи') : 'could you tell me';
    const subject = uk ? (act.intent === Intent.RequestHelp ? 'що тут уже встигли зробити' : 'що нового на фермі') :
      (act.intent === Intent.RequestHelp ? 'what’s been done here' : 'what’s new on the farm');
    if (voice.direct > 0.65 && !polite) return sentence(subject, address, '?');
    const body = uk ? `${ask}${polite ? ', будь ласка' : ''}, ${subject}` : `${ask} ${subject}`;
    return sentence(body, address, '?');
  }
  if (act.due !== undefined) return undefined;
  const key = act.intent === Intent.Invite ? 'chat' : act.intent === Intent.OfferRest ? 'rest' :
    act.intent === Intent.InviteFishing ? 'fish' : act.intent === Intent.OfferApple ? 'apple' : undefined;
  if (!key) return undefined;
  const body = questions[lang][key][variant];
  const lead = address && (polite || variant === 0) ? address :
    voice.talkative > 0.6 && variant === 1 ? favorite(act, lang) : '';
  const question = sentence(body, lead, '?');
  if (key === 'apple' && voice.talkative > 0.65 && variant === 2) {
    return (uk ? 'У мене є яблуко. ' : 'I have an apple. ') + question;
  }
  return question;
}
