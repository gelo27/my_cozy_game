import { Intent, type DialogueAct } from '../../npc/dialogue/DialogueProtocol';
import type { IntentKey, Segment, WordMeta } from './physical/phonetics/ukrainian';
import type { WordProsody } from './physical/articulatory/SpeechProsody';
import { dialogueContour } from './DialogueContour';
import { feltIn } from './EmotionCues';
import { ukrainianQuestionWord } from './UkrainianMelody';
import { characterVoice, variation, type CharacterVoice } from './CharacterVoice';

const emotions: Partial<Record<Intent, IntentKey>> = {
  [Intent.Greeting]: 'joyful', [Intent.Farewell]: 'tender', [Intent.Praise]: 'joyful',
  [Intent.Joke]: 'joyful', [Intent.Tease]: 'joyful', [Intent.Boast]: 'excited',
  [Intent.Thank]: 'tender', [Intent.TakeApple]: 'joyful', [Intent.OfferApple]: 'tender',
  [Intent.AcceptRest]: 'joyful', [Intent.AcceptFishing]: 'joyful', [Intent.Agree]: 'joyful',
  [Intent.Surprise]: 'surprised', [Intent.Doubt]: 'confused', [Intent.Clarify]: 'confused',
  [Intent.Complain]: 'sad', [Intent.Apologize]: 'sad', [Intent.Forgive]: 'tender',
  [Intent.OfferRest]: 'tender', [Intent.Invite]: 'tender', [Intent.InviteFishing]: 'joyful',
  [Intent.SnapBack]: 'angry', [Intent.Reproach]: 'angry', [Intent.StormOff]: 'angry', [Intent.CalmDown]: 'tender',
  [Intent.Grumble]: 'sad', [Intent.Cheered]: 'tender', [Intent.PeaceAccepted]: 'tender', [Intent.PeaceRefused]: 'angry',
  [Intent.SorryAccepted]: 'tender', [Intent.SorryDoubted]: 'sad', [Intent.WhimThanks]: 'excited', [Intent.WhimSulk]: 'sad',
  [Intent.OutingAccepted]: 'joyful', [Intent.OutingDeclined]: 'tender',
  [Intent.OfferHelp]: 'tender', [Intent.RequestHelp]: 'tender',
};
/** Opinions and moods sound the way the speaker feels about them. */
function subjectEmotion(act: DialogueAct): IntentKey | undefined {
  if (act.intent === Intent.SmallTalkReply) {
    return act.tone === 'laugh' ? 'laughing' : act.tone === 'doubt' ? 'confused' : act.tone === 'curious' ? 'surprised' :
      act.subject?.theme === 'moody' && act.tone === 'same' ? 'tender' : act.tone === 'same' ? 'joyful' : undefined;
  }
  if (act.intent !== Intent.SmallTalk || !act.subject) return undefined;
  switch (act.subject.theme) {
    case 'quarrel': case 'moody': case 'promise': return 'sad';
    case 'dislike': return 'confused';
    case 'story': case 'gift': return 'excited';
    case 'favorite': case 'mastery': return 'joyful';
    default: return 'tender';
  }
}
const refusals = new Set([Intent.Decline, Intent.DeclineRest, Intent.DeclineApple, Intent.DeclineFishing, Intent.Disagree]);
const news = new Set([Intent.Answer, Intent.Report, Intent.Recall, Intent.Help, Intent.Boast]);
const invitations = new Set([Intent.Invite, Intent.InviteFishing, Intent.OfferApple, Intent.OfferRest]);
const weak = new Set('я ти він вона ми ви вони мені тобі це на у в і й а за о з із до тут ще але чи i you he she we it on at the a to in and or for is was have'.split(' '));

export interface DialogueDelivery {
  character: CharacterVoice;
  shape: ReturnType<typeof dialogueContour>['shape'];
  responseDelay: number;
  intent: IntentKey;
  intonation: number;
  speed: number;
  pitch: number;
  pauseScale: number;
  opening: number;
  melody: ReturnType<typeof dialogueContour>['melody'];
  planWords: (segments: readonly Segment[]) => WordProsody[];
}

// «Порибалимо…?», «Хочеш…?»: a question opening with such a verb asks about the action.
const askingVerb = /..([еєиї]мо|[еєиї]мося|[еєиї]те|[еєиї]ш|[еєиї]шся)$/;
const linkWord = /^(і|й|та|або|що|щоб|бо|коли|де|як|яка|який|яке|які|на|в|у|з|із|зі|до|для|від|біля|після|через|про|за|під|над|перед|без)$/;

/** Find a breath near the middle of a long stretch that has no punctuation. */
function longPhraseBreath(words: readonly WordMeta[], start: number, end: number): number {
  let best = -1, distance = Infinity;
  for (let i = start + 2; i + 3 <= end; i++) {
    // Keep a preposition with the word it governs.
    if (words[i].isFunc || linkWord.test(words[i].text) || !linkWord.test(words[i + 1].text)) continue;
    const d = Math.abs(i + 0.5 - (start + end) / 2);
    if (d < distance) { best = i; distance = d; }
  }
  return best;
}

interface Turn { id: number; speaker: number; text: string; opening: number; intent: Intent; speed: number; recent: string[] }

const plainWords = (text: string) => text.toLowerCase().replace(/[\u0301’']/g, '').match(/\p{L}+/gu) ?? [];

/** Compare inflected forms: «віднесеш» mentions «віднесу», «яблуко» mentions «яблуком». */
function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  const long = Math.max(a.length, b.length), short = Math.min(a.length, b.length);
  if (short < 3 || long - short > 3) return false;
  let shared = 0;
  while (shared < short && a[shared] === b[shared]) shared++;
  return shared === short && long - short === 1 || shared >= Math.max(4, long * 0.65);
}

// Use the actual pronounced words, including expanded clock times and contractions.
function planWords(segments: readonly Segment[], act: DialogueAct, previous: string, recent: readonly string[], hesitant: boolean, emphasis: number) {
  const words: WordMeta[] = [];
  const boundaries = new Map<number, string>();
  const breaths = new Set<number>();
  const ukrainian = segments.some(s => s.w && /[а-яіїєґ]/u.test(s.w.text));
  for (const s of segments) {
    if (s.w && words.at(-1) !== s.w) words.push(s.w);
    if (s.type === 'pause') boundaries.set(words.length - 1, s.kind ?? 'period');
  }
  const given = new Set(previous.toLowerCase().match(/[\p{L}’']+/gu));
  const heard = plainWords(previous);
  const isGiven = (t: string) => ukrainian ? heard.some(word => sameWord(word, t)) : given.has(t);
  // Words from earlier turns and from the beginning of this one.
  const mentioned = [...recent];
  const clock = /котрій|який час|what time/.test(previous);
  const when = /коли|when/.test(previous);
  const who = /(?:^|[^\p{L}])(?:хто|who)(?!\p{L})/u.test(previous);
  const where = /(?:^|[^\p{L}])(?:де|куди|звідки|where)(?!\p{L})/u.test(previous);
  const yesNo = previous.includes('?') && !who && !when && !where && !clock &&
    !/(?:^|\s)(що|як|чому|what|how|why)(?!\p{L})/u.test(previous);
  const result: WordProsody[] = [];
  let start = 0;
  for (let i = 0; i < words.length; i++) {
    const next = words[i + 1]?.text;
    const lead = i - start < 3 && /^(я чув|я чула|кажуть|схоже|можливо|нещодавно|я цього разу|i heard|maybe|this time)$/
      .test(words.slice(start, i + 1).map(w => w.text).join(' '));
    const clause = i - start >= 2 && !boundaries.has(i + 2) &&
      /^(але|щоб|бо|якщо|чи|but|because|if|or|before|поки|тоді|завтра|tomorrow)$/.test(next);
    if (!boundaries.has(i) && i + 2 < words.length && !boundaries.has(i + 1) && (lead || clause)) {
      if (ukrainian) breaths.add(i);
      else boundaries.set(i, 'light');
    }
    const kind = boundaries.get(i);
    if (!kind) continue;
    if (ukrainian && i - start >= 7 && ![...breaths].some(b => b >= start && b < i)) {
      const breath = longPhraseBreath(words, start, i);
      if (breath >= 0) breaths.add(breath);
    }
    const asks = kind === 'question' && !ukrainianQuestionWord(words.slice(start, i + 1));
    const alternative = asks && words.slice(start + 1, i).some(w => w.text === 'чи');
    let focus = -1, best = -Infinity;
    for (let j = start; j <= i; j++) {
      const w = words[j], t = w.text;
      if (w.focus) { focus = j; break; }
      const subject = /^(я|ти|ми|він|вона|вони|ви|i|we|he|she|they|you)$/.test(t);
      const actor = who && (subject || (j === start && act.evidence && !isGiven(t)));
      const contrast = /^(але|а|зате|but|instead)$/.test(words[j - 1]?.text);
      if ((!actor && !(contrast && subject) && (w.isFunc || weak.has(t))) || w.reaction) continue;
      let score = isGiven(t) ? -2 : 0;
      if (actor) score = 8;
      if (contrast && (!ukrainian || subject)) score = 4;
      if (yesNo && news.has(act.intent) && j === start + 1 && weak.has(words[start].text)) score = 3;
      if (where && /^(на|у|в|до|біля|з|із|in|at|by|to|from)$/.test(words[j - 1]?.text)) score = 6;
      if (act.intent === Intent.Clarify && isGiven(t)) score = 3;
      if (when && /^(завтра|сьогодні|tomorrow|today)$/.test(t)) score = 6;
      if ((clock || act.due !== undefined && !when) && /^(о|об|at)$/.test(words[j - 1]?.text)) score = 5;
      if (act.intent === Intent.ExplainSource && /^(моїх|моя|чужих|my|myself|someone)$/.test(t)) score = 4;
      if (news.has(act.intent) && /^(раніше|earlier|нещодавно|сьогодні|today)$/.test(t)) score -= 2;
      if (invitations.has(act.intent) && /^(яблук|перепоч|поговор|рибол|пориб|apple|fish|talk|break)/.test(t)) score += 2;
      if (ukrainian && asks && !alternative) {
        if (j - start < 2 && (askingVerb.test(t) || /^(ходімо|підемо)$/.test(t))) score += 3;
        if (/^(є|маєш|маєте|можна)$/.test(words[j - 1]?.text)) score += 4;
      }
      if (act.intent === Intent.Tease && kind === 'question' && /^(хто|who)$/.test(t)) score += 5;
      if (score >= best) { best = score; focus = j; }
    }
    // An answer that repeats part of the question puts its weight on the new part.
    const narrow = ukrainian && (best >= 3 && !asks ||
      words.slice(start, i + 1).some((w, j) => j + start !== focus && !w.isFunc && !weak.has(w.text) && isGiven(w.text)));
    for (let j = start; j <= i; j++) {
      const w = words[j], primary = j === focus;
      const old = ukrainian && !primary && !w.isFunc && !weak.has(w.text) &&
        (isGiven(w.text) ? 0.45 : mentioned.some(word => sameWord(word, w.text)) ? 0.7 : 0);
      const light = !primary && (weak.has(w.text) || w.isFunc);
      const hold = hesitant && j === 0 && !primary;
      const scale = hold ? 1.19 : ukrainian ? (primary ? 1 + (emphasis - 1) * 0.45 : light ? 0.86 : old ? 0.88 : 0.96) :
        primary ? emphasis : light ? 0.84 : j < focus ? 0.88 : 0.94;
      result.push({
        focus: primary,
        prominence: light ? 0.3 : old ? old : primary && narrow ? 1.35 : breaths.has(j) ? 1.2 : 1,
        vowels: {
          stressed: scale,
          unstressed: primary ? 0.98 : scale,
          phraseFinal: hold ? 1.19 : primary ? (ukrainian ? 1.06 : 1.12) : 1.02,
        },
        gapAfter: light ? 0.72 : primary ? (ukrainian ? 1 : 1.3) : hesitant && j === start && i - start >= 3 ? 2.1 : 1,
        pauseAfter: breaths.has(j) ? 0.065 : !ukrainian && j === focus - 1 && j > start && !light && !breaths.has(j - 1) ? 0.052 :
          j !== i ? undefined : kind === 'light' ? 0.075 :
          kind === 'comma' && start === 0 && i === 0 ? (hesitant ? 0.29 : 0.13) :
          hesitant && start === 0 && i < words.length - 1 ? 0.39 : undefined,
      });
    }
    for (const w of words.slice(start, i + 1)) if (!w.isFunc && !weak.has(w.text)) mentioned.push(w.text);
    start = i + 1;
  }
  return result;
}

export class DialogueProsody {
  private readonly turns = new Map<number, Turn>();

  prepare(act: DialogueAct, text: string, playerLine?: string): DialogueDelivery {
    const last = this.turns.get(act.conversation);
    const reply = last && last.id === act.replyTo ? last : undefined;
    const previous = (playerLine ?? reply?.text ?? '').toLowerCase().replace(/\u0301/g, '');
    const question = act.replyToIntent ?? reply?.intent;
    const uncertain = act.intent === Intent.Hypothesize || (news.has(act.intent) && (act.evidence?.confidence ?? 255) < 255);
    const hesitant = refusals.has(act.intent) || uncertain || act.intent === Intent.Doubt;
    const tired = act.status === 'hunger' || act.intent === Intent.Complain;
    const intent = feltIn(text) ?? (tired ? 'sad' : hesitant && act.intent !== Intent.Doubt ? 'tender' :
      emotions[act.intent] ?? subjectEmotion(act) ?? (act.style === 'playful' ? 'joyful' : 'auto'));
    const energy = variation(act.speaker);
    const expressiveness = (act.voice?.expressive ?? 0.5) - 0.5;
    const character = characterVoice(act.speaker, act.voice);
    const take = variation(act.id * 31 + act.speaker);
    const contour = dialogueContour(act, tired, hesitant, take);
    const opening = !playerLine && reply?.speaker === act.speaker ? reply.opening * 0.55 :
      question !== undefined && invitations.has(question) ? (hesitant ? -0.55 : 0.7) :
      question === Intent.AskSource || question === Intent.AskTopic ? 0.55 :
      act.intent === Intent.Clarify ? 0.95 : hesitant ? -0.45 : take * 0.35;
    const recent = last?.recent ?? [];
    let speed = contour.pace * character.pace * ((act.style === 'plain' ? 0.98 : act.style === 'playful' ? 1.035 : 1) +
      energy * 0.03 + take * 0.014);
    // People drift towards the pace of the person they are answering.
    if (reply && !playerLine && reply.speaker !== act.speaker) speed += (reply.speed - speed) * 0.18;
    this.turns.set(act.conversation, { id: act.id, speaker: act.speaker, text, opening, intent: act.intent, speed,
      recent: [...recent, ...plainWords(text)].slice(-40) });
    if (this.turns.size > 32) this.turns.delete(this.turns.keys().next().value);
    return {
      intent, opening, character,
      shape: contour.shape,
      melody: contour.melody,
      responseDelay: playerLine || reply || question !== undefined ? contour.responseDelay : 0,
      pitch: character.pitch + take * 0.1,
      speed,
      pauseScale: 1 - energy * 0.105 - take * 0.03 + (hesitant ? 0.12 : 0),
      intonation: (tired ? 0.85 : uncertain ? 0.91 : act.style === 'playful' ? 1.06 : 0.99) + energy * 0.075 + expressiveness * 0.16,
      planWords: segments => planWords(segments, act, previous, recent, hesitant || tired, 1.13 + energy * 0.035),
    };
  }
}
