import type { WorkerNPC } from '../WorkerNPC';
import { Intent, type DialogueAct } from './DialogueProtocol';

export interface PlayerActions {
  takeApple: () => boolean;
  canFish?: (worker: WorkerNPC) => boolean;
  plan: (worker: WorkerNPC) => { due: number; fishing: boolean } | undefined;
  acquaintances: () => readonly WorkerNPC[];
}

export function playerChoices(worker: WorkerNPC, act: DialogueAct, turns: number): Intent[] {
  if (turns >= 12 || act.intent === Intent.AcceptRest || act.intent === Intent.FishingReady || act.intent === Intent.PlayerLater) return [Intent.End];
  const choices: Intent[] = [];
  if (act.intent === Intent.InviteFishing) {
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
      Intent.OfferRest, Intent.WorkQuestion, Intent.PlayerTopics);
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
