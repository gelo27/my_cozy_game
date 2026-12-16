import { Intent, type DialogueAct } from '../../npc/dialogue/DialogueProtocol';
import type { IntentKey, Segment, WordMeta } from './physical/phonetics/ukrainian';
import type { WordProsody } from './physical/articulatory/SpeechProsody';
import { dialogueContour } from './DialogueContour';
import { characterVoice, variation, type CharacterVoice } from './CharacterVoice';

const emotions: Partial<Record<Intent, IntentKey>> = {
  [Intent.Greeting]: 'joyful', [Intent.Farewell]: 'tender', [Intent.Praise]: 'joyful',
  [Intent.Joke]: 'joyful', [Intent.Tease]: 'joyful', [Intent.Boast]: 'excited',
  [Intent.Thank]: 'tender', [Intent.TakeApple]: 'joyful', [Intent.OfferApple]: 'tender',
  [Intent.AcceptRest]: 'joyful', [Intent.AcceptFishing]: 'joyful', [Intent.Agree]: 'joyful',
  [Intent.Surprise]: 'surprised', [Intent.Doubt]: 'confused', [Intent.Clarify]: 'confused',
  [Intent.Complain]: 'sad', [Intent.Apologize]: 'sad', [Intent.Forgive]: 'tender',
  [Intent.OfferRest]: 'tender', [Intent.Invite]: 'tender', [Intent.InviteFishing]: 'joyful',
  [Intent.OfferHelp]: 'tender', [Intent.RequestHelp]: 'tender',
};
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
  planWords: (segments: readonly Segment[]) => WordProsody[];
}

interface Turn { id: number; speaker: number; text: string; opening: number; intent: Intent }

// Use the actual pronounced words, including expanded clock times and contractions.
function planWords(segments: readonly Segment[], act: DialogueAct, previous: string, hesitant: boolean, emphasis: number) {
  const words: WordMeta[] = [];
  const boundaries = new Map<number, string>();
  const breaths = new Set<number>();
  const ukrainian = segments.some(s => s.w && /[а-яіїєґ]/u.test(s.w.text));
  for (const s of segments) {
    if (s.w && words.at(-1) !== s.w) words.push(s.w);
    if (s.type === 'pause') boundaries.set(words.length - 1, s.kind ?? 'period');
  }
  const given = new Set(previous.toLowerCase().match(/[\p{L}’']+/gu));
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
    let focus = -1, best = -Infinity;
    for (let j = start; j <= i; j++) {
      const w = words[j], t = w.text;
      if (w.focus) { focus = j; break; }
      const subject = /^(я|ти|ми|він|вона|вони|ви|i|we|he|she|they|you)$/.test(t);
      const actor = who && (subject || (j === start && act.evidence && !given.has(t)));
      const contrast = /^(але|а|зате|but|instead)$/.test(words[j - 1]?.text);
      if ((!actor && !(contrast && subject) && (w.isFunc || weak.has(t))) || w.reaction) continue;
      let score = given.has(t) ? -2 : 0;
      if (actor) score = 8;
      if (contrast) score = 4;
      if (yesNo && news.has(act.intent) && j === start + 1 && weak.has(words[start].text)) score = 3;
      if (where && /^(на|у|в|до|біля|з|із|in|at|by|to|from)$/.test(words[j - 1]?.text)) score = 6;
      if (act.intent === Intent.Clarify && given.has(t)) score = 3;
      if (when && /^(завтра|сьогодні|tomorrow|today)$/.test(t)) score = 6;
      if ((clock || act.due !== undefined && !when) && /^(о|об|at)$/.test(words[j - 1]?.text)) score = 5;
      if (act.intent === Intent.ExplainSource && /^(моїх|моя|чужих|my|myself|someone)$/.test(t)) score = 4;
      if (news.has(act.intent) && /^(раніше|earlier|нещодавно|сьогодні|today)$/.test(t)) score -= 2;
      if (invitations.has(act.intent) && /^(яблук|перепоч|поговор|рибол|пориб|apple|fish|talk|break)/.test(t)) score += 2;
      if (ukrainian && kind === 'question' && /^(закинемо|хочеш|перекусиш|зустрінемося|ходімо|підемо)$/.test(t)) score += 3;
      if (act.intent === Intent.Tease && kind === 'question' && /^(хто|who)$/.test(t)) score += 5;
      if (score >= best) { best = score; focus = j; }
    }
    for (let j = start; j <= i; j++) {
      const w = words[j], primary = j === focus;
      const light = !primary && (weak.has(w.text) || w.isFunc);
      const hold = hesitant && j === 0 && !primary;
      const scale = hold ? 1.19 : primary ? emphasis : light ? 0.84 : j < focus ? 0.88 : 0.94;
      result.push({
        focus: primary,
        vowels: {
          stressed: scale,
          unstressed: primary ? 0.98 : scale,
          phraseFinal: hold ? 1.19 : primary ? 1.12 : 1.02,
        },
        gapAfter: light ? 0.72 : primary ? 1.3 : hesitant && j === start && i - start >= 3 ? 2.1 : 1,
        pauseAfter: breaths.has(j) ? 0.065 : j === focus - 1 && j > start && !light && !breaths.has(j - 1) ? 0.052 :
          j !== i ? undefined : kind === 'light' ? 0.075 :
          kind === 'comma' && start === 0 && i === 0 ? (hesitant ? 0.29 : 0.13) :
          hesitant && start === 0 && i < words.length - 1 ? 0.39 : undefined,
      });
    }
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
    const intent = tired ? 'sad' : hesitant && act.intent !== Intent.Doubt ? 'tender' :
      emotions[act.intent] ?? (act.style === 'playful' ? 'joyful' : 'auto');
    const energy = variation(act.speaker);
    const expressiveness = (act.voice?.expressive ?? 0.5) - 0.5;
    const character = characterVoice(act.speaker, act.voice);
    const take = variation(act.id * 31 + act.speaker);
    const contour = dialogueContour(act, tired, hesitant, take);
    const opening = !playerLine && reply?.speaker === act.speaker ? reply.opening * 0.55 :
      question !== undefined && invitations.has(question) ? (hesitant ? -0.55 : 0.7) :
      question === Intent.AskSource || question === Intent.AskTopic ? 0.55 :
      act.intent === Intent.Clarify ? 0.95 : hesitant ? -0.45 : take * 0.35;
    this.turns.set(act.conversation, { id: act.id, speaker: act.speaker, text, opening, intent: act.intent });
    if (this.turns.size > 32) this.turns.delete(this.turns.keys().next().value);
    return {
      intent, opening, character,
      shape: contour.shape,
      responseDelay: playerLine || reply || question !== undefined ? contour.responseDelay : 0,
      pitch: character.pitch + take * 0.1,
      speed: contour.pace * character.pace * ((act.style === 'plain' ? 0.98 : act.style === 'playful' ? 1.035 : 1) +
        energy * 0.03 + take * 0.014),
      pauseScale: 1 - energy * 0.105 - take * 0.03 + (hesitant ? 0.12 : 0),
      intonation: (tired ? 0.85 : uncertain ? 0.91 : act.style === 'playful' ? 1.06 : 0.99) + energy * 0.075 + expressiveness * 0.16,
      planWords: segments => planWords(segments, act, previous, hesitant || tired, 1.13 + energy * 0.035),
    };
  }
}
