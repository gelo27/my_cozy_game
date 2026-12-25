import type { WorkerNPC } from '../WorkerNPC';
import { WORK_EVENTS } from '../cognition/CognitiveMemory';
import { Intent, type DialogueAct } from './DialogueProtocol';
import { moodOf, nextStory, type TalkScene, type TalkSubject } from './SmallTalk';

export interface PlayerActions {
  takeApple: () => boolean;
  canFish?: (worker: WorkerNPC) => boolean;
  plan: (worker: WorkerNPC) => { due: number; fishing: boolean } | undefined;
  acquaintances: () => readonly WorkerNPC[];
  /** Where the two could go and sit together right now. */
  outing?: (worker: WorkerNPC) => 'fire' | 'water' | undefined;
  goOuting?: (worker: WorkerNPC) => boolean;
}

/** The choices that follow a personal turn of the conversation; undefined for the ordinary ones. */
function humanChoices(worker: WorkerNPC, act: DialogueAct, outing: boolean): Intent[] | undefined {
  const hungry = worker.food < 40 && !worker.hasSnack;
  const together = outing ? [Intent.PlayerOuting] : [];
  switch (act.intent) {
    case Intent.PlayerTopics: return [Intent.PlayerStory, Intent.PlayerTaste, Intent.PlayerFriends, Intent.PlayerPlans];
    case Intent.Grumble: return [Intent.PlayerWhatsWrong, Intent.PlayerTopics];
    case Intent.WhimRequest: return [act.whim === 'job' ? Intent.PlayerAllow : Intent.PlayerOuting, Intent.PlayerRefuse];
    case Intent.OutingAccepted: return [];
    case Intent.PlayerThanks: return [Intent.PlayerStory, ...together, Intent.PlayerNews, Intent.PlayerTopics];
    case Intent.Cheered: case Intent.PeaceAccepted: case Intent.PeaceRefused: case Intent.SorryAccepted: case Intent.SorryDoubted:
    case Intent.WhimThanks: case Intent.WhimSulk: case Intent.OutingDeclined:
      return [Intent.PlayerStory, Intent.PlayerCheckIn, Intent.PlayerTopics];
    case Intent.SmallTalk: {
      const subject = act.subject;
      if (subject?.theme === 'story') {
        return subject.part === 0 ? [Intent.PlayerMore, Intent.PlayerTopics] : [Intent.PlayerLaugh, Intent.PlayerStory, Intent.PlayerTopics];
      }
      if (subject?.theme === 'promise') return [Intent.PlayerSorry, ...(hungry ? [Intent.GiveApple] : []), Intent.PlayerTopics];
      if (subject?.theme === 'quarrel' || subject?.reason === 'quarrel') return [Intent.PlayerMakePeace, Intent.PlayerCheer, Intent.PlayerTopics];
      if (subject?.theme === 'moody') {
        return [...(subject.reason === 'hunger' && hungry ? [Intent.GiveApple] : []),
          ...(subject.reason === 'job' && worker.role !== worker.cognition.favoriteJob ? [Intent.PlayerAllow] : []),
          Intent.PlayerCheer, ...together, Intent.PlayerTopics].slice(0, 4);
      }
      return [Intent.PlayerTaste, Intent.PlayerStory, ...(together.length ? together : [Intent.PlayerNews]), Intent.PlayerTopics];
    }
    default: return undefined;
  }
}

/** `human` is there when the person talks about itself too (the game; not a bare engine). */
export function playerChoices(worker: WorkerNPC, act: DialogueAct, turns: number, human?: { outing: boolean }): Intent[] {
  if (turns >= 12 || act.intent === Intent.AcceptRest || act.intent === Intent.FishingReady || act.intent === Intent.PlayerLater) return [Intent.End];
  const choices: Intent[] = [];
  const personal = human && humanChoices(worker, act, human.outing);
  if (personal) {
    if (!personal.length) return [Intent.End];
    choices.push(...personal);
  } else if (act.intent === Intent.InviteFishing) {
    choices.push(Intent.AcceptFishing, Intent.DeclineFishing, Intent.PlayerTopics);
  } else if (act.intent === Intent.RestQuestion) {
    choices.push(Intent.OfferRest, Intent.StayOnJob, Intent.PlayerTopics);
  } else if (act.intent === Intent.SeedWarning || act.intent === Intent.SeedDetails || act.intent === Intent.WorkQuestion) {
    if (act.intent === Intent.SeedWarning) choices.push(Intent.SeedDetails);
    if (worker.role !== 'harvest' && !worker.task && !worker.errand) choices.push(Intent.SetHarvest);
    choices.push(Intent.StayOnJob, Intent.PlayerTopics);
  } else if (act.intent === Intent.PlayerTopics) {
    choices.push(Intent.PlayerNews, Intent.PlayerCheckIn, Intent.PlayerFriends, Intent.PlayerPlans);
  } else if (act.intent === Intent.PlayerPlans || act.intent === Intent.PlayerWish) {
    choices.push(act.intent === Intent.PlayerPlans ? Intent.PlayerWish : Intent.PlayerPlans,
      human?.outing ? Intent.PlayerOuting : Intent.OfferRest, Intent.WorkQuestion, Intent.PlayerTopics);
  } else if (act.intent === Intent.PlayerFriends || act.intent === Intent.PersonalBoundary) {
    choices.push(Intent.PlayerMemory, Intent.PlayerWish, Intent.PlayerTopics);
  } else {
    if (act.evidence && act.intent !== Intent.ExplainSource) choices.push(Intent.AskSource);
    if (worker.food < 40 && !worker.hasSnack && act.intent !== Intent.AppleThanks) {
      choices.push(Intent.GiveApple);
      if (!worker.cognition.player.promise) choices.push(Intent.PromiseApple);
    }
    if (act.intent !== Intent.DeclineRest && choices.length < 2) choices.push(Intent.OfferRest);
    if (act.intent === Intent.Report || act.intent === Intent.ExplainSource) choices.push(Intent.PlayerEncourage);
    if ((act.intent === Intent.Status || act.intent === Intent.PlayerCheckIn) && worker.food >= 40) choices.push(Intent.PlayerNews);
    choices.push(Intent.PlayerTopics);
  }
  if (act.proactive && choices.length >= 4) {
    const optional = choices.findIndex((choice) => choice === Intent.PlayerEncourage || choice === Intent.OfferRest ||
      choice === Intent.PlayerTopics);
    if (optional >= 0) choices.splice(optional, 1);
  }
  if (choices.length < 4) choices.push(Intent.PlayerLater);
  return [...choices, Intent.End];
}

export function describePlayerTopic(act: DialogueAct, worker: WorkerNPC, actions?: PlayerActions): void {
  const mind = worker.cognition;
  if (act.intent === Intent.PlayerCheckIn) {
    act.status = worker.food < 40 ? 'hunger' : worker.energy < 40 ? 'rest' : worker.task ? 'working' : 'idle';
  }
  if (act.intent === Intent.PlayerPlans) {
    const appointment = actions?.plan(worker);
    act.due = appointment?.due;
    act.plan = appointment ? appointment.fishing ? 'fish' : 'break' :
      worker.task || worker.errand ? 'work' : worker.energy < 40 ? 'rest' : 'idle';
  }
  if (act.intent === Intent.PlayerWish) {
    const profile = mind.dialogueProfile;
    act.plan = worker.energy < 40 ? 'rest' : profile.socialNeed > 0.55 ? 'social' :
      profile.openness > 0.55 ? 'explore' : 'work';
  }
  if (act.intent === Intent.SeedDetails) act.amount = worker.board?.seedsPerField;
  if (act.intent === Intent.PlayerFriends) {
    const known = actions?.acquaintances().filter((w) => w !== worker && !!worker.trustFor(w.slot)) ?? [];
    known.sort((a, b) => Math.abs(worker.trustFor(b.slot)) - Math.abs(worker.trustFor(a.slot)));
    const other = known[0];
    if (!other || mind.player.trust < 0 || mind.player.trust + mind.dialogueProfile.openness * 40 < 12) {
      act.intent = Intent.PersonalBoundary;
      return;
    }
    act.person = other.slot + 1;
    act.affinity = worker.trustFor(other.slot) > 0 ? 'friend' : 'tense';
  }
}

export function playerReply(worker: WorkerNPC, choice: Intent, actions?: PlayerActions): Intent {
  const mind = worker.cognition;
  switch (choice) {
    case Intent.GiveApple:
      if (worker.food >= 40 || worker.hasSnack || !actions?.takeApple()) return Intent.AppleMissing;
      worker.acceptPlayerApple();
      mind.changePlayerTrust(mind.player.promise ? 8 : 4);
      mind.temper.gift = Math.max(1, mind.minute);
      mind.temper.broken = 0;
      mind.temper.stir(-0.4);
      mind.player.promise = 0;
      return Intent.AppleThanks;
    case Intent.PromiseApple:
      if (worker.food >= 40 || worker.hasSnack || mind.player.promise) return Intent.AppleMissing;
      mind.player.promise = mind.minute + 180;
      return Intent.PromiseNoted;
    case Intent.SetHarvest:
      if (worker.task || worker.errand || worker.asleep) return Intent.JobContinues;
      worker.setRole('harvest');
      return Intent.HarvestAccepted;
    case Intent.StayOnJob: return Intent.JobContinues;
    case Intent.PlayerCheckIn: return Intent.PlayerCheckIn;
    case Intent.PlayerEncourage: return Intent.PlayerThanks;
    case Intent.PlayerLater:
      mind.player.next = mind.minute + 240;
      return Intent.PlayerLater;
    default: return choice;
  }
}

type Reply = Partial<DialogueAct> & { intent: Intent };

/** Answers to the personal choices, with what they change in the person; undefined for the ordinary ones. */
export function humanReply(worker: WorkerNPC, root: DialogueAct, choice: Intent, scene: TalkScene, recent: readonly string[],
  actions?: PlayerActions): Reply | undefined {
  const mind = worker.cognition;
  const { temper } = mind;
  const t = mind.traits;
  const mood = moodOf(worker, scene.raining);
  const talk = (subject: TalkSubject): Reply => ({ intent: Intent.SmallTalk, subject });
  switch (choice) {
    case Intent.PlayerWhatsWrong: {
      if (mind.player.trust < -40) return { intent: Intent.PersonalBoundary };
      if (mood.reason === 'promise') return talk({ theme: 'promise', toPlayer: true });
      const quarrel = mood.reason === 'quarrel' ? temper.lastQuarrel(mind.minute) : undefined;
      return talk({ theme: 'moody', reason: mood.reason, job: mind.leastLiked, person: quarrel && quarrel.slot + 1 });
    }
    case Intent.PlayerCheer:
      temper.stir(-0.35);
      mind.changePlayerTrust(2);
      return { intent: Intent.Cheered };
    case Intent.PlayerMakePeace: {
      const quarrel = temper.lastQuarrel(mind.minute);
      if (!quarrel) return { intent: Intent.Cheered };
      if (0.5 * t[21] - 0.4 * t[15] - mind.player.trust / 100 + 0.3 * mood.level > 0.25) return { intent: Intent.PeaceRefused };
      mind.softened(quarrel.slot);
      return { intent: Intent.PeaceAccepted };
    }
    case Intent.PlayerSorry: {
      if (mind.player.trust < -45 || t[8] - t[4] > 0.5) return { intent: Intent.SorryDoubted };
      if (temper.broken) mind.changePlayerTrust(6);
      temper.broken = 0;
      temper.stir(-0.2);
      return { intent: Intent.SorryAccepted };
    }
    case Intent.PlayerAllow:
      worker.setRole(mind.favoriteJob);
      mind.changePlayerTrust(5);
      temper.stir(-0.4);
      temper.whim = mind.minute + 2880;
      return { intent: Intent.WhimThanks };
    case Intent.PlayerRefuse:
      mind.changePlayerTrust(-2);
      temper.stir(0.25);
      temper.whim = mind.minute + 1440;
      return { intent: Intent.WhimSulk };
    case Intent.PlayerOuting: {
      const place = actions?.outing?.(worker);
      if (!place || !actions?.goOuting?.(worker)) return { intent: Intent.OutingDeclined };
      temper.whim = mind.minute + 1440;
      return { intent: Intent.OutingAccepted, place };
    }
    case Intent.PlayerTaste: {
      const favorite: TalkSubject = { theme: 'favorite', job: WORK_EVENTS.indexOf(mind.favoriteJob) + 1 };
      return talk(recent.includes(`favorite/${favorite.job}`) ? { theme: 'dislike', job: mind.leastLiked } : favorite);
    }
    case Intent.PlayerStory: return talk(nextStory(worker));
    case Intent.PlayerMore:
      temper.tales++;
      return talk({ ...(root.subject ?? nextStory(worker)), part: 1 });
    case Intent.PlayerLaugh:
      mind.changePlayerTrust(1);
      temper.stir(-0.1);
      return { intent: Intent.PlayerThanks };
    default: return undefined;
  }
}
