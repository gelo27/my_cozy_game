import type { CognitiveCore } from '../cognition/CognitiveCore';
import type { QuarrelCause } from '../cognition/Temper';
import type { TalkSubject, TalkTone } from './SmallTalk';

export enum Intent {
  Status = 1, Report, AskSource, ExplainSource, OfferRest, AcceptRest, DeclineRest, End,
  Greeting, Farewell, AskTopic, Answer, Clarify, Recall, Hypothesize, Doubt, Praise, Complain,
  Joke, Tease, Thank, RequestHelp, OfferHelp, Invite, Agree, Decline, Disagree, Apologize,
  Forgive, Help, Agreement, Remind, Surprise, Boast, ChangeTopic,
  InviteFishing, AcceptFishing, DeclineFishing, FishingAgreement, OfferApple, TakeApple, DeclineApple,
  FoodRequest, SeedWarning, SeedDetails, WorkQuestion, PlayerPlans, PlayerFriends, PlayerNews,
  PlayerTopics, PlayerLater, GiveApple, PromiseApple, AppleThanks, AppleMissing, PromiseNoted,
  SetHarvest, HarvestAccepted, StayOnJob, JobContinues, PersonalBoundary, RestQuestion, PlayerEncourage,
  PlayerThanks, PlayerWish, PlayerMemory, PlayerCheckIn, FishingReady,
  // People talk: opinions, stories, quarrels, moods and whims (TalkLines)
  SmallTalk, SmallTalkReply, Reproach, SnapBack, StormOff, CalmDown, Grumble, PlayerWhatsWrong, PlayerCheer, Cheered,
  PlayerMakePeace, PeaceAccepted, PeaceRefused, PlayerSorry, SorryAccepted, SorryDoubted, WhimRequest, PlayerAllow,
  PlayerRefuse, WhimThanks, WhimSulk, PlayerOuting, OutingAccepted, OutingDeclined, PlayerTaste, PlayerStory, PlayerMore,
  PlayerLaugh,
}

export enum Topic {
  Status = 1, Work, Rest, Fishing, Food,
}

export interface Evidence {
  actor: number;
  detail: number;
  minute: number;
  source: number;
  confidence: number;
}

export interface DialogueAct {
  version: 1;
  conversation: number;
  id: number;
  replyTo: number;
  replyToIntent?: Intent;
  speaker: number;
  listener: number;
  audience?: readonly number[];
  intent: Intent;
  topic: Topic;
  evidence?: Evidence;
  due?: number;
  amount?: number;
  person?: number;
  plan?: 'fish' | 'break' | 'work' | 'rest' | 'explore' | 'social' | 'idle';
  affinity?: 'friend' | 'tense' | 'neutral';
  phrasing?: number;
  voice?: CognitiveCore['speechProfile'];
  reconciliation?: boolean;
  proactive?: boolean;
  promised?: boolean;
  subject?: TalkSubject;
  tone?: TalkTone;
  cause?: QuarrelCause;
  whim?: 'job' | 'company';
  /** Job detail code the speaker would rather do. */
  wanted?: number;
  place?: 'fire' | 'water';
  status?: 'hunger' | 'working' | 'rest' | 'idle';
  style: 'plain' | 'warm' | 'playful';
}

export const carriesEvidence = (intent: Intent): boolean =>
  intent === Intent.Report || intent === Intent.Recall || intent === Intent.Hypothesize ||
  intent === Intent.Boast || intent === Intent.Help;
