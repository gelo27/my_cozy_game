import { Intent, type DialogueAct, type Evidence } from './DialogueProtocol';

interface SpeakerProfile {
  sociability: number;
  socialNeed: number;
  openness: number;
  playfulness: number;
  confidence: number;
}

export interface TalkContext {
  profile: SpeakerProfile;
  speaker: number;
  conversation: number;
  energy: number;
  food: number;
  rest: number;
  canRest: boolean;
  canPromiseRest?: boolean;
  canApologize: boolean;
  canFish?: boolean;
  canOfferApple?: boolean;
  trust?: number;
  repeated?: (intent: Intent) => number;
  phase: 'opening' | 'response';
  /** People who also talk about themselves need no filler and do not question what the other has seen. */
  personal?: boolean;
  previous?: DialogueAct;
  evidence?: Evidence;
  used: ReadonlySet<Intent>;
}

export interface PlannedIntent {
  intent: Intent;
  utility: number;
}

export function inviteUtility(p: SpeakerProfile, energy: number, food: number): number {
  return 0.22 + p.sociability * 0.45 + p.openness * 0.2 + p.socialNeed * 0.22 -
    Math.max(0, 30 - food) * 0.018 - Math.max(0, 30 - energy) * 0.018;
}

/** Candidates are constrained by the current turn, then scored from the speaking NPC's state. */
export function planIntent(c: TalkContext): { choice: PlannedIntent; candidates: PlannedIntent[] } {
  const p = c.profile;
  const candidates: PlannedIntent[] = [];
  const rank = (intent: Intent, utility: number) => {
    const tieBreak = (Math.imul(c.conversation + intent * 17, 2654435761) ^ Math.imul(c.speaker, 2246822519)) >>> 0;
    candidates.push({ intent, utility: utility + tieBreak / 0xffffffff * 0.06 - (c.used.has(intent) ? 0.55 : 0) - (c.repeated?.(intent) ?? 0) });
  };
  const last = c.previous?.intent;
  const heard = c.previous?.evidence;
  const work = c.evidence;
  if (c.phase === 'opening') {
    if (work) {
      if (work.confidence < 255) rank(Intent.Hypothesize, 0.64 + p.openness * 0.24);
      else rank(Intent.Report, 0.74 + p.sociability * 0.15);
      rank(Intent.Recall, 0.55 + p.openness * 0.33);
      if (work.actor === c.speaker && work.confidence === 255) rank(Intent.Boast, 0.42 + p.confidence * 0.6);
    } else {
      rank(Intent.Greeting, 0.45 + p.sociability * 0.22);
      rank(Intent.Status, 0.43 + p.confidence * 0.16);
      rank(Intent.AskTopic, 0.42 + p.openness * 0.3);
      if (c.food < 40 || c.energy < 40) rank(Intent.Complain, 0.58 + p.confidence * 0.24);
      rank(Intent.RequestHelp, 0.3 + p.openness * 0.5);
    }
  } else {
    rank(Intent.Farewell, (c.personal ? 0.42 : 0.25) + Math.max(0, 30 - c.energy) * 0.01);
    if (!c.personal) rank(Intent.ChangeTopic, 0.29 + p.openness * 0.18);
    if (c.canRest && c.rest >= 0) rank(Intent.OfferRest, 0.76 + c.rest * 0.6);
    else if (c.canPromiseRest) rank(Intent.OfferRest, 0.65 + p.sociability * 0.28);
    if (c.canFish) rank(Intent.InviteFishing, 0.71 + p.openness * 0.25);
    if (c.canOfferApple) rank(Intent.OfferApple, 1.05 + p.sociability * 0.14);
    if (last === Intent.AskTopic || last === Intent.RequestHelp) {
      if (work) {
        rank(last === Intent.RequestHelp ? Intent.Help : Intent.Answer, 0.92 + p.openness * 0.12);
        if (last === Intent.RequestHelp) rank(Intent.OfferHelp, 0.7 + p.sociability * 0.3);
      } else rank(Intent.Answer, 0.66 + p.confidence * 0.18);
    }
    if (last === Intent.OfferHelp && work) rank(Intent.Help, 1);
    if (last === Intent.Help || last === Intent.Praise) rank(Intent.Thank, 0.61 + p.sociability * 0.3);
    if (last === Intent.Apologize) {
      candidates.length = 0;
      const trust = c.trust ?? 0;
      rank(Intent.Forgive, 0.8 + p.openness * 0.2 + trust * 0.65);
      rank(Intent.Decline, 0.57 - trust * 0.52);
    }
    if (last === Intent.Tease) {
      rank(Intent.Disagree, 0.76 + p.confidence * 0.2 - (c.trust ?? 0) * 0.28);
      if ((c.trust ?? 0) > 0.15) rank(Intent.Joke, 0.64 + p.playfulness * 0.25 + c.trust! * 0.32);
    }
    if (last === Intent.Disagree && c.canApologize) rank(Intent.Apologize, 0.87 + p.openness * 0.2);
    if (last === Intent.Agreement) rank(Intent.Remind, 0.65 + p.confidence * 0.25);
    if (heard) {
      const doubtful = heard.confidence < 255 && last !== Intent.ExplainSource;
      if (!c.personal || doubtful) {
        rank(Intent.AskSource, 0.51 + p.openness * 0.32);
        rank(Intent.Clarify, 0.48 + p.openness * 0.33);
      }
      rank(Intent.Surprise, 0.49 + (1 - p.confidence) * 0.29);
      rank(Intent.Praise, 0.49 + p.sociability * 0.32);
      if (last !== Intent.Tease) rank(Intent.Joke, 0.43 + p.playfulness * 0.43);
      if (last === Intent.Boast) rank(Intent.Tease, 0.48 + p.playfulness * 0.48 + (c.trust ?? 0) * 0.1);
      if (heard.confidence < 255) rank(Intent.Doubt, 0.57 + p.confidence * 0.28);
    }
    if (last === Intent.Complain || last === Intent.Boast) {
      rank(Intent.Disagree, 0.49 + p.confidence * 0.32);
    }
    if (!heard && (last === Intent.Greeting || last === Intent.Status || last === Intent.ChangeTopic)) {
      rank(Intent.AskTopic, 0.51 + p.openness * 0.3);
      if (work) rank(Intent.Recall, 0.51 + p.confidence * 0.3);
      if (c.food < 40) rank(Intent.Complain, 0.54 + p.confidence * 0.26);
    }
  }
  candidates.sort((a, b) => b.utility - a.utility || a.intent - b.intent);
  return { choice: candidates[0], candidates };
}
