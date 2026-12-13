import { Vector3 } from 'three';
import { describePlayerTopic, playerChoices, playerReply, type PlayerActions } from './PlayerDialogue';
import type { CrewPlaybackState } from './CrewSpeech';
import type { WorkerNPC } from '../WorkerNPC';
import { ACTIONS } from '../cognition/CognitiveCore';
import { EventKind, WORK_EVENTS } from '../cognition/CognitiveMemory';

import { inviteUtility, planIntent, type PlannedIntent } from './IntentPlanner';
import { carriesEvidence, Intent, Topic, type DialogueAct, type Evidence } from './DialogueProtocol';
export { Intent, Topic, type DialogueAct, type Evidence } from './DialogueProtocol';

export interface DialogueView {
  act: DialogueAct;
  choices: readonly Intent[];
}

type Profile = WorkerNPC['cognition']['dialogueProfile'];
type Trace = { act: DialogueAct; result: string; utility?: number; candidates?: readonly PlannedIntent[]; crewEnd?: boolean };
type CrewPhase = 'inviting' | 'opening' | 'responses' | 'voting' | 'apple' | 'followup';
type PresentAct = (act: DialogueAct, worker: WorkerNPC) => void;
interface CrewConversation {
  id: number;
  leader: WorkerNPC;
  members: WorkerNPC[];
  pending: WorkerNPC[];
  invited: WorkerNPC[];
  phase: CrewPhase;
  until: number;
  next: number;
  last: DialogueAct;
  prompt: number;
  topic?: Evidence;
  used: Set<Intent>;
  socialized: boolean;
  teaser?: number;
  fishing?: boolean;
  appleRecipient?: WorkerNPC;
  turns: number;
  proposer?: WorkerNPC;
  due?: number;
  votes: WorkerNPC[];
}
const WORK_ACTION = ACTIONS.indexOf('work') + 1;
const TALK_RADIUS = 3;
const TOPIC_SCAN = 24;
const PAIR_COOLDOWN = 24;
const SESSION_TIMEOUT = 25;
const REPORT_CONFIDENCE = 150;
const CREW_TURN_INTERVAL = 2.5;
const CREW_TURN_LIMIT = 8;
const CREW_TIMEOUT = 30;
const CREW_LIMIT = 2;
export function talkStyle(profile: Profile): DialogueAct['style'] {
  if (profile.playfulness >= 0.67) return 'playful';
  return profile.sociability >= 0.5 ? 'warm' : 'plain';
}

export function restUtility(profile: Profile, energy: number): number {
  return (100 - energy) * 0.006 + profile.comfort * 0.41 +
    profile.socialNeed * 0.22 + profile.sociability * 0.16 - 0.62;
}

function evidenceOf(worker: WorkerNPC): (Evidence & { age: number })[] {
  const recent = worker.cognition.memory.recent(TOPIC_SCAN);
  const clock = worker.cognition.dialogueProfile.minute;
  return recent.flatMap((entry) => {
    const valid = entry.actor >= 1 && entry.actor <= 30 && entry.action === WORK_ACTION &&
      entry.detail >= 1 && entry.detail <= WORK_EVENTS.length && entry.minute <= clock && clock - entry.minute <= 180;
    const report = entry.kind === EventKind.Report && entry.source >= 1 && entry.source <= 30 &&
      entry.confidence > 0 && entry.confidence < 255;
    const experience = entry.kind === EventKind.Outcome && (entry.witnessed || entry.reward > 0);
    if (!valid || (!report && !experience)) return [];
    return [{ actor: entry.actor, detail: entry.detail, minute: entry.evidenceMinute, age: Math.max(0, clock - entry.minute),
      source: entry.source || worker.slot + 1, confidence: entry.confidence }];
  });
}

/** Only the recipient's local memory can establish that it already knows this work topic. */
function alreadyKnows(known: readonly Evidence[], topic: Evidence): boolean {
  return known.some((entry) => entry.actor === topic.actor && entry.detail === topic.detail);
}

function topicFor(worker: WorkerNPC, accepted: (evidence: Evidence) => boolean): Evidence | undefined {
  const profile = worker.cognition.dialogueProfile;
  let score = -Infinity;
  let best: Evidence | undefined;
  for (const { age, ...evidence } of evidenceOf(worker)) {
    if (!accepted(evidence)) continue;
    const utility = evidence.confidence / 255 - age * 0.002 +
      (evidence.actor === profile.id ? profile.confidence * 0.15 : profile.openness * 0.15);
    if (utility > score) {
      score = utility;
      best = evidence;
    }
  }
  return best;
}

function canTalk(a: WorkerNPC, b: WorkerNPC): boolean {
  const aFeet = a.getFeet();
  const bFeet = b.getFeet();
  return aFeet.distanceToSquared(bFeet) <= TALK_RADIUS ** 2 && a.canWitness(bFeet) && b.canWitness(aFeet);
}

interface RestCommitments {
  when: () => number | undefined;
  available: (worker: WorkerNPC) => boolean;
  accept: (workers: readonly WorkerNPC[], due: number) => boolean;
  cast?: (worker: WorkerNPC) => Vector3 | undefined;
  fish?: (workers: readonly WorkerNPC[], casts: readonly Vector3[]) => boolean;
  reminder?: (speaker: WorkerNPC, audience: readonly WorkerNPC[]) => { id: number; due: number } | undefined;
}

/** One player session and bounded nearby crews, with at most one spoken act per tick. */
export class DialogueEngine {
  private sequence = 0;
  private actSequence = 0;
  private scanIn = 0;
  private cursor = 0;
  private time = 0;
  private readonly recentSpeech = new WeakMap<WorkerNPC, Map<Intent, number>>();
  private readonly lastReminder = new WeakMap<WorkerNPC, number>();
  private lastExchange = new WeakMap<WorkerNPC, number>();
  private lastPlayerTopic = new WeakMap<WorkerNPC, { actor: number; detail: number; at: number }>();
  private readonly trace: Trace[] = [];
  private readonly groups: CrewConversation[] = [];
  private session: { worker: WorkerNPC; last: DialogueAct; choices: readonly Intent[]; until: number;
    turns: number; seen: Set<string> } | null = null;
  private visit: { worker: WorkerNPC; until: number; opening?: DialogueAct } | null = null;
  private nextVisit = 5;
  private fishingPartner: { worker: WorkerNPC; until: number } | null = null;

  public get waitingToFish(): WorkerNPC | null { return this.fishingPartner?.worker ?? null; }

  private cancelFishingWait(): void {
    this.fishingPartner?.worker.approachPlayer(null);
    this.fishingPartner = null;
  }

  public playerCast(player: Vector3, catchAt: (cast: Vector3) => string | undefined): boolean {
    const worker = this.waitingToFish;
    this.cancelFishingWait();
    if (!worker || !worker.canVisitPlayer || worker.getPosition().distanceToSquared(player) > 25 ||
        !worker.canWitness(this.playerFeet.copy(player).setY(player.y - 0.75))) return false;
    const cast = this.restCommitments?.cast?.(worker);
    if (!cast || !this.restCommitments?.available(worker)) return false;
    worker.startFishingTrip(null, cast, catchAt);
    return true;
  }
  private visitCursor = 0;
  private readonly playerFeet = new Vector3();

  public constructor(private readonly restCommitments?: RestCommitments, private readonly playerActions?: PlayerActions) {}

  public get visitor(): WorkerNPC | null {
    return this.visit?.opening ? this.visit.worker : null;
  }

  public get approaching(): boolean { return !!this.visit || !!this.fishingPartner; }

  private releaseVisit(): void {
    if (!this.visit) return;
    const { worker, opening } = this.visit;
    worker.approachPlayer(null);
    this.visit = null;
    this.nextVisit = this.time + (opening ? 40 : 5);
    this.lastExchange.set(worker, this.time);
  }

  private reasonToVisit(worker: WorkerNPC): Intent | undefined {
    const mind = worker.cognition;
    const profile = mind.dialogueProfile;
    if (mind.player.next > mind.minute) return undefined;
    if (worker.needsFoodHelp || (mind.player.promise && worker.food < 40 && !worker.hasSnack)) return Intent.FoodRequest;
    if (mind.player.seeds > mind.minute) return Intent.SeedWarning;
    if (mind.player.trust < -15) return undefined;
    if (this.freshNews(worker)) return Intent.Report;
    if (this.restCommitments?.cast && profile.openness > 0.38 && worker.energy >= 40 && this.playerActions?.canFish?.(worker)) return Intent.InviteFishing;
    if (worker.energy < 40 && restUtility(profile, worker.energy) >= 0) return Intent.RestQuestion;
    if (profile.socialNeed + profile.sociability > 1.12) return Intent.WorkQuestion;
    return undefined;
  }

  private freshNews(worker: WorkerNPC): Evidence | undefined {
    return topicFor(worker, (entry) => entry.minute + 1 > worker.cognition.player.news);
  }

  /** One short, visible approach at a time. The player chooses whether to open the panel. */
  public updateVisits(workers: readonly WorkerNPC[], player: Vector3, enabled: boolean, ready: boolean, present: PresentAct): void {
    if (this.fishingPartner) {
      const { worker, until } = this.fishingPartner;
      if (this.session?.worker === worker && this.session.last.intent === Intent.FishingReady) return;
      if (!workers.includes(worker) || !worker.canVisitPlayer || this.time >= until ||
          worker.getPosition().distanceToSquared(player) > 25 || !worker.canWitness(this.playerFeet.copy(player).setY(player.y - 0.75))) {
        this.cancelFishingWait();
      }
      return;
    }
    if (!enabled || this.session) {
      this.releaseVisit();
      return;
    }
    const feet = this.playerFeet.copy(player);
    feet.y -= 0.75;
    if (!this.visit) {
      if (!ready || this.time < this.nextVisit || !workers.length) return;
      this.nextVisit = this.time + 1;
      let best: WorkerNPC | undefined;
      let bestScore = -Infinity;
      for (let i = 0; i < Math.min(4, workers.length); i++) {
        const worker = workers[this.visitCursor++ % workers.length];
        if (!worker.canVisitPlayer || !this.eligible(worker) || !worker.canWitness(feet)) continue;
        const reason = this.reasonToVisit(worker);
        if (!reason) continue;
        const score = (reason === Intent.FoodRequest ? 5 : reason === Intent.SeedWarning ? 4 :
          reason === Intent.Report ? 3 : 1) - worker.getFeet().distanceTo(feet) / 10;
        if (score > bestScore) { best = worker; bestScore = score; }
      }
      if (!best) return;
      this.visit = { worker: best, until: this.time + 12 };
    }
    const visit = this.visit;
    const worker = visit.worker;
    if (!workers.includes(worker) || !worker.canVisitPlayer || this.time >= visit.until ||
        !worker.canWitness(feet) || (visit.opening && worker.getFeet().distanceToSquared(feet) > 2.4 ** 2)) {
      this.releaseVisit();
      return;
    }
    worker.approachPlayer(feet);
    if (visit.opening || !ready || worker.getFeet().distanceToSquared(feet) > 1.85 ** 2) return;
    const intent = this.reasonToVisit(worker);
    if (!intent) { this.releaseVisit(); return; }
    const news = intent === Intent.Report ? this.freshNews(worker) : undefined;
    const act = this.act(++this.sequence, worker, 0, intent, 0, news);
    act.proactive = true;
    if (intent === Intent.FoodRequest && worker.cognition.player.promise) act.promised = true;
    visit.opening = act;
    visit.until = this.time + 14;
    const mind = worker.cognition;
    mind.player.next = mind.minute + 120;
    if (news) mind.player.news = Math.max(mind.player.news, news.minute + 1);
    if (intent === Intent.SeedWarning) mind.player.seeds = 0;
    this.remember(act, 'approached player');
    present(act, worker);
  }

  public get playerView(): DialogueView | null {
    return this.session ? { act: this.session.last, choices: this.session.choices } : null;
  }

  public get history(): readonly Trace[] {
    return this.trace;
  }

  public get crewMembers(): number {
    return this.groups.reduce((size, group) => size + group.members.length, 0);
  }

  public crewPlaybackState(id: number): CrewPlaybackState {
    if (this.groups.some((group) => group.id === id)) return 'active';
    return this.trace.some(({ act, crewEnd }) => act.conversation === id && crewEnd) ? 'finished' : 'interrupted';
  }

  public get crewCount(): number {
    return this.groups.length;
  }

  public start(worker: WorkerNPC): DialogueView {
    this.close('new conversation');
    this.cancelFishingWait();
    const invitation = this.visit?.worker === worker ? this.visit.opening : undefined;
    this.releaseVisit();
    const crew = this.groups.find((group) => group.invited.includes(worker));
    if (crew) this.endGroup(crew, 'player interrupted');
    const previous = this.lastPlayerTopic.get(worker);
    const evidence = invitation ? invitation.evidence : topicFor(worker, (topic) => !previous || this.time - previous.at >= PAIR_COOLDOWN ||
      topic.actor !== previous.actor || topic.detail !== previous.detail);
    if (evidence) this.lastPlayerTopic.set(worker, { actor: evidence.actor, detail: evidence.detail, at: this.time });
    const first = invitation ?? this.act(++this.sequence, worker, 0, evidence ? Intent.Report : Intent.Status, 0, evidence);
    const seen = new Set<string>();
    if (evidence) {
      seen.add(`${evidence.actor}/${evidence.detail}/${evidence.minute}`);
      worker.cognition.player.news = Math.max(worker.cognition.player.news, evidence.minute + 1);
    }
    this.session = { worker, last: first, choices: playerChoices(worker, first, 0), turns: 0, seen,
      until: this.time + SESSION_TIMEOUT };
    if (!invitation) this.remember(first, evidence ? 'personal memory' : 'current situation');
    return this.playerView!;
  }

  public choose(worker: WorkerNPC, replyTo: number, choice: Intent): DialogueView | null {
    const state = this.session;
    if (!state || state.worker !== worker || state.last.id !== replyTo || !state.choices.includes(choice)) return null;
    if (choice === Intent.End) {
      this.close('player ended');
      return null;
    }
    const root = state.last;
    const player = this.act(root.conversation, null, worker.slot + 1, choice, root.id, root.evidence);
    this.remember(player, 'player choice');
    let reply: DialogueAct;
    if (choice === Intent.AskSource) {
      reply = this.act(root.conversation, worker, 0, Intent.ExplainSource, player.id, root.evidence);
      this.remember(reply, 'source disclosed');
    } else if (choice === Intent.AcceptFishing) {
      const possible = !!this.restCommitments?.cast && this.playerActions?.canFish?.(worker) === true;
      if (possible) {
        this.fishingPartner = { worker, until: this.time + 35 };
        worker.approachPlayer(worker.getFeet());
      }
      reply = this.act(root.conversation, worker, 0, possible ? Intent.FishingReady : Intent.DeclineFishing, player.id);
      this.remember(reply, possible ? 'waiting for player cast' : 'cast unavailable');
    } else if (choice === Intent.OfferRest) {
      const utility = restUtility(worker.cognition.dialogueProfile, worker.energy);
      const accepted = worker.canTakeDialogueBreak() && (utility >= 0 || root.intent === Intent.RestQuestion);
      if (accepted) worker.takeDialogueBreak(0);
      reply = this.act(root.conversation, worker, 0, accepted ? Intent.AcceptRest : Intent.DeclineRest, player.id);
      this.remember(reply, accepted ? 'rest started' : 'rest declined', utility);
    } else if (choice === Intent.PlayerNews || choice === Intent.PlayerMemory) {
      const news = topicFor(worker, (entry) => !state.seen.has(`${entry.actor}/${entry.detail}/${entry.minute}`));
      if (news) {
        state.seen.add(`${news.actor}/${news.detail}/${news.minute}`);
        worker.cognition.player.news = Math.max(worker.cognition.player.news, news.minute + 1);
      }
      reply = this.act(root.conversation, worker, 0, news ? choice === Intent.PlayerNews ? Intent.Report : Intent.Recall : Intent.Answer,
        player.id, news);
      this.remember(reply, news ? 'shared memory' : 'no additional news');
    } else {
      const intent = playerReply(worker, choice, this.playerActions);
      reply = this.act(root.conversation, worker, 0, intent, player.id);
      describePlayerTopic(reply, worker, this.playerActions);
      this.remember(reply, 'player response');
    }
    reply.replyToIntent = choice;
    state.choices = playerChoices(worker, reply, ++state.turns);
    state.last = reply;
    state.until = this.time + SESSION_TIMEOUT;
    return this.playerView;
  }

  public close(reason = 'closed'): void {
    const state = this.session;
    if (!state) return;
    this.session = null;
    if (this.fishingPartner?.worker === state.worker) this.fishingPartner.until = this.time + 35;
    this.lastExchange.set(state.worker, this.time);
    this.nextVisit = this.time + 40;
    const last = state.last;
    this.remember(this.act(last.conversation, null, state.worker.slot + 1, Intent.End, last.id), reason);
  }

  public clear(): void {
    this.cancelFishingWait();
    this.releaseVisit();
    this.close('world changed');
    this.nextVisit = 5;
    this.visitCursor = 0;
    for (const group of [...this.groups]) this.endGroup(group, 'world changed');
    this.trace.length = 0;
    this.lastExchange = new WeakMap();
    this.lastPlayerTopic = new WeakMap();
    this.time = 0;
    this.scanIn = 0;
    this.cursor = 0;
  }

  public update(dt: number, workers: readonly WorkerNPC[], audible?: PresentAct): void {
    this.time += dt;
    if (this.session && (!workers.includes(this.session.worker) || this.session.worker.asleep || this.time >= this.session.until)) {
      this.close('interrupted or expired');
    }
    this.scanIn -= dt;
    const due = this.groups.find((group) => this.time >= group.next);
    if (due) {
      this.advanceGroup(due, workers, audible);
      return;
    }
    if (this.scanIn > 0 || workers.length < 2 || this.groups.length >= CREW_LIMIT) return;
    this.scanIn = 1;
    for (let attempt = 0; attempt < Math.min(2, workers.length); attempt++) {
      const source = workers[this.cursor++ % workers.length];
      if (!this.eligible(source)) continue;
      const profile = source.cognition.dialogueProfile;
      if (profile.sociability + profile.socialNeed * 0.5 < 0.48) continue;
      const topic = topicFor(source, () => true);
      const position = source.getFeet();
      const candidates = workers.filter((worker) => worker !== source && this.eligible(worker) &&
        position.distanceToSquared(worker.getFeet()) <= TALK_RADIUS ** 2);
      const informed = new Set(topic ? candidates.filter((candidate) => alreadyKnows(evidenceOf(candidate), topic)) : []);
      candidates.sort((a, b) => Number(informed.has(a)) - Number(informed.has(b)));
      const invited = [source];
      for (const candidate of candidates) {
        if (invited.every((member) => canTalk(member, candidate))) invited.push(candidate);
        if (invited.length === 3) break;
      }
      if (invited.length < 2) continue;
      const freshTopic = topic && invited.slice(1).some((candidate) => !informed.has(candidate)) ? topic : undefined;
      this.startGroup(source, invited, freshTopic, audible);
      return;
    }
  }

  private eligible(worker: WorkerNPC): boolean {
    return worker !== this.waitingToFish && worker !== this.visit?.worker && worker !== this.session?.worker && worker.canTalkToWorker &&
      !this.groups.some((group) => group.invited.includes(worker)) &&
      this.time - (this.lastExchange.get(worker) ?? -Infinity) >= PAIR_COOLDOWN;
  }

  private startGroup(source: WorkerNPC, invited: WorkerNPC[], topic: Evidence | undefined, audible?: PresentAct): void {
    const targets = invited.slice(1);
    const opening = this.act(++this.sequence, source, targets[0].slot + 1, Intent.Invite, 0);
    opening.audience = targets.map((target) => target.slot + 1);
    this.groups.push({
      id: opening.conversation, leader: source, members: [source], invited, pending: targets,
      phase: 'inviting', until: this.time + CREW_TIMEOUT, next: this.time + CREW_TURN_INTERVAL,
      last: opening, prompt: opening.id, topic, used: new Set([Intent.Invite]), socialized: false, turns: 1, votes: [],
    });
    for (const member of invited) {
      this.lastExchange.set(member, this.time);
      member.setDialogueFocus?.(member === source ? targets[0] : source);
    }
    this.remember(opening, 'group invited');
    audible?.(opening, source);
  }

  private advanceGroup(group: CrewConversation, workers: readonly WorkerNPC[], audible?: PresentAct): void {
    const valid = (worker: WorkerNPC) => workers.includes(worker) && worker.canTalkToWorker &&
      worker !== this.session?.worker && (worker === group.leader || canTalk(group.leader, worker));
    const present = new Set(group.invited.filter(valid));
    for (const member of group.invited) {
      if (!present.has(member)) this.releaseMember(member);
    }
    group.invited = group.invited.filter((member) => present.has(member));
    group.members = group.members.filter((member) => present.has(member));
    group.pending = group.pending.filter((member) => present.has(member));
    if (!group.invited.includes(group.leader) || group.invited.length < 2) {
      const declined = group.invited.includes(group.leader) && group.phase === 'inviting' && group.last.intent === Intent.Decline;
      this.endGroup(group, declined ? 'invitation declined' : 'group interrupted', declined);
      return;
    }
    if (this.time >= group.until || group.turns >= CREW_TURN_LIMIT) {
      this.endGroup(group, 'group finished', true);
      return;
    }
    if (group.phase === 'inviting') {
      const next = group.pending.shift();
      if (next) {
        const utility = inviteUtility(next.cognition.dialogueProfile, next.energy, next.food) + (next.trustFor?.(group.leader.slot) ?? 0) * 0.42;
        const admitted = utility >= 0 && group.members.every((member) => canTalk(member, next));
        this.groupAct(group, next, group.members.filter((member) => canTalk(member, next)),
          admitted ? Intent.Agree : Intent.Decline, audible, undefined, utility);
        if (admitted) group.members.push(next);
        else {
          this.releaseMember(next);
          group.invited = group.invited.filter((member) => member !== next);
        }
        return;
      }
      group.phase = 'opening';
    }
    if (group.members.length < 2) {
      this.endGroup(group, 'no participants remaining');
      return;
    }
    if (group.phase === 'apple') {
      this.acceptApple(group, audible);
      return;
    }
    if (group.phase === 'voting') {
      this.voteOnBreak(group, audible);
      return;
    }

    // Revisit a private disagreement only when both participants are alone.
    if (group.phase === 'opening' && group.members.length === 2) {
      const [a, b] = group.members;
      const apologizing = a.cognition.canReconcile(b.slot) ? a : b.cognition.canReconcile(a.slot) ? b : undefined;
      if (apologizing) {
        this.groupAct(group, apologizing, [apologizing === a ? b : a], Intent.Apologize, audible);
        group.phase = 'responses';
        return;
      }
    }
    const previous = group.last;
    const actorById = (id: number) => group.members.find((member) => member.slot + 1 === id);
    const directedReply = previous.intent === Intent.AskSource || previous.intent === Intent.Clarify ||
      previous.intent === Intent.Disagree || previous.intent === Intent.Apologize || previous.intent === Intent.Tease;
    const speaker = group.phase === 'opening' ? group.leader :
      directedReply ? actorById(previous.listener) ?? group.leader :
      previous.intent === Intent.OfferHelp ? actorById(previous.speaker) ?? group.leader :
        group.members[(group.members.indexOf(actorById(previous.speaker) ?? group.leader) + 1) % group.members.length];
    const audience = group.members.filter((member) => member !== speaker && canTalk(speaker, member));
    if (!audience.length) {
      this.endGroup(group, 'no audible listener');
      return;
    }
    const sourceQuestion = previous.intent === Intent.AskSource || previous.intent === Intent.Clarify;
    const askedAbout = previous.evidence;
    const knownSource = sourceQuestion && askedAbout && topicFor(speaker, (entry) =>
      entry.actor === askedAbout.actor && entry.detail === askedAbout.detail);
    if (knownSource) {
      this.groupAct(group, speaker, audience, Intent.ExplainSource, audible, knownSource);
      group.phase = 'responses';
      return;
    }
    const reminder = group.phase === 'opening' ? this.restCommitments?.reminder?.(speaker, audience) : undefined;
    if (reminder && ![speaker, ...audience].some((member) => this.lastReminder.get(member) === reminder.id)) {
      for (const member of [speaker, ...audience]) this.lastReminder.set(member, reminder.id);
      this.groupAct(group, speaker, audience, Intent.Remind, audible, undefined, undefined, undefined, 'appointment reminder', reminder.due);
      group.phase = 'responses';
      return;
    }
    const evidence = group.phase === 'opening' && speaker === group.leader ? group.topic :
      topicFor(speaker, (entry) => audience.some((target) => !alreadyKnows(evidenceOf(target), entry)));
    const rest = restUtility(speaker.cognition.dialogueProfile, speaker.energy);
    const remaining = CREW_TURN_LIMIT - group.turns;
    const canOffer = remaining >= audience.length + 2 && group.phase === 'responses';
    const canRest = canOffer && speaker.canTakeDialogueBreak();
    const appleRecipient = canOffer && !group.used.has(Intent.OfferApple) && speaker.canOfferApple
      ? audience.find((member) => member.food < 40 && !member.hasSnack) : undefined;
    const canFish = canOffer && this.restCommitments?.fish !== undefined && this.canFishWith(speaker) &&
      audience.some((member) => this.canFishWith(member));
    const due = canOffer && rest < 0 && this.canPromiseRest(speaker) &&
      audience.some((worker) => this.canPromiseRest(worker)) ? this.restCommitments?.when() : undefined;
    const plan = planIntent({
      profile: speaker.cognition.dialogueProfile, speaker: speaker.slot + 1, conversation: group.id,
      energy: speaker.energy, food: speaker.food, rest,
      canRest, canPromiseRest: due !== undefined, canFish, canOfferApple: !!appleRecipient,
      trust: speaker.trustFor?.(previous.speaker - 1),
      repeated: (intent) => {
        const heard = this.recentSpeech.get(speaker)?.get(intent);
        return heard !== undefined ? 0.18 * Math.max(0, 1 - (this.time - heard) / 55) : 0;
      },
      canApologize: group.teaser === speaker.slot + 1 && speaker.cognition.canReconcile(previous.speaker - 1),
      phase: group.phase === 'opening' ? 'opening' : 'response', previous, evidence, used: group.used,
    });
    const { intent, utility } = plan.choice;
    if (intent === Intent.Farewell) {
      this.groupAct(group, speaker, audience, intent, audible, undefined, utility, plan.candidates);
      this.endGroup(group, 'farewell', true);
      return;
    }
    const detail = carriesEvidence(intent) || intent === Intent.Answer || intent === Intent.OfferHelp ? evidence :
      intent === Intent.AskSource || intent === Intent.Clarify || intent === Intent.Praise || intent === Intent.Doubt ||
      intent === Intent.Joke || intent === Intent.Tease || intent === Intent.Surprise ? previous.evidence : undefined;
    if (intent === Intent.OfferApple && appleRecipient) {
      group.proposer = speaker;
      group.appleRecipient = appleRecipient;
      this.groupAct(group, speaker, [appleRecipient], intent, audible, undefined, utility, plan.candidates);
      group.phase = 'apple';
      return;
    }
    if (intent === Intent.OfferRest) group.due = due;
    this.groupAct(group, speaker, audience, intent, audible, detail, utility, plan.candidates);
    if (intent === Intent.OfferRest || intent === Intent.InviteFishing) {
      group.fishing = intent === Intent.InviteFishing;
      group.proposer = speaker;
      group.prompt = group.last.id;
      group.phase = 'voting';
      group.pending = audience;
      group.votes = [];
    } else if (group.phase === 'followup') {
      this.endGroup(group, 'agreement complete', true);
    } else if (intent === Intent.ChangeTopic && remaining > 1) {
      const oldTopic = group.topic;
      group.topic = topicFor(group.leader, (entry) => !oldTopic ||
        entry.actor !== oldTopic.actor || entry.detail !== oldTopic.detail);
      group.phase = 'opening';
    } else {
      group.phase = 'responses';
    }
  }

  private acceptApple(group: CrewConversation, audible?: PresentAct): void {
    const donor = group.proposer!;
    const recipient = group.appleRecipient!;
    if (!group.members.includes(donor) || !group.members.includes(recipient) || !canTalk(donor, recipient)) {
      this.endGroup(group, 'apple offered but participants left');
      return;
    }
    const trust = recipient.trustFor?.(donor.slot) ?? 0;
    const utility = (40 - recipient.food) * 0.035 + trust * 0.48 + recipient.cognition.dialogueProfile.openness * 0.15;
    const transferred = utility > 0.12 && donor.giveAppleTo(recipient);
    if (transferred) recipient.adjustTrust(donor.slot, 6);
    this.groupAct(group, recipient, [donor], transferred ? Intent.TakeApple : Intent.DeclineApple,
      audible, undefined, utility, undefined, transferred ? 'apple transferred' : 'apple declined or unavailable');
    group.phase = 'responses';
  }

  private canFishWith(worker: WorkerNPC): boolean {
    return worker.canTakeDialogueBreak() && this.canPromiseRest(worker) && !!this.restCommitments?.cast?.(worker);
  }

  private canPromiseRest(worker: WorkerNPC): boolean {
    return this.restCommitments?.available(worker) === true &&
      inviteUtility(worker.cognition.dialogueProfile, worker.energy, worker.food) >= 0.35;
  }

  private voteOnBreak(group: CrewConversation, audible?: PresentAct): void {
    const proposer = group.proposer!;
    const due = group.due;
    const utilityFor = (worker: WorkerNPC) => due === undefined
      ? restUtility(worker.cognition.dialogueProfile, worker.energy)
      : inviteUtility(worker.cognition.dialogueProfile, worker.energy, worker.food);
    const eligible = (worker: WorkerNPC) => group.fishing ? this.canFishWith(worker) : due === undefined
      ? worker.canTakeDialogueBreak() && utilityFor(worker) >= 0
      : this.canPromiseRest(worker);
    if (!group.members.includes(proposer) || !eligible(proposer)) {
      this.endGroup(group, 'rest proposal withdrawn');
      return;
    }
    const next = group.pending.shift();
    if (next) {
      const utility = utilityFor(next);
      const accepted = eligible(next) && canTalk(next, proposer);
      if (accepted) group.votes.push(next);
      this.groupAct(group, next, group.members.filter((member) => member !== next && canTalk(next, member)),
        group.fishing ? (accepted ? Intent.AcceptFishing : Intent.DeclineFishing) :
          (accepted ? Intent.AcceptRest : Intent.DeclineRest), audible, undefined, utility);
      return;
    }
    const agreeing: WorkerNPC[] = [];
    for (const worker of group.votes) {
      if (group.members.includes(worker) && eligible(worker) && canTalk(worker, proposer) &&
          (due === undefined || agreeing.every((other) => canTalk(worker, other)))) agreeing.push(worker);
    }
    if (!agreeing.length) {
      this.endGroup(group, 'no agreement', true);
      return;
    }
    if (group.fishing) {
      const participants = [proposer, ...agreeing];
      const casts = participants.map((worker) => this.restCommitments?.cast?.(worker));
      if (!casts.every((cast): cast is Vector3 => !!cast) || !this.restCommitments?.fish?.(participants, casts)) {
        this.endGroup(group, 'fishing unavailable');
        return;
      }
    } else if (due === undefined) {
      proposer.takeDialogueBreak(agreeing[0].slot + 1);
      for (const worker of agreeing) worker.takeDialogueBreak(proposer.slot + 1);
    } else if (!this.restCommitments?.accept([proposer, ...agreeing], due)) {
      this.endGroup(group, 'appointment unavailable');
      return;
    }
    for (const worker of group.members) {
      if (worker !== proposer && !agreeing.includes(worker)) worker.setDialogueFocus?.(null);
    }
    group.members = [proposer, ...agreeing];
    this.groupAct(group, proposer, agreeing, group.fishing ? Intent.FishingAgreement : Intent.Agreement, audible, undefined, undefined, undefined,
      group.fishing ? 'fishing scheduled' : due === undefined ? 'joint rest started' : 'appointment scheduled');
    group.phase = 'followup';
  }

  private groupAct(group: CrewConversation, speaker: WorkerNPC, audience: readonly WorkerNPC[], intent: Intent,
    audible?: PresentAct, evidence?: Evidence, utility?: number, candidates?: readonly PlannedIntent[], result = 'spoken', due = group.due): void {
    const inviteReply = group.phase === 'inviting' && (intent === Intent.Agree || intent === Intent.Decline);
    const vote = group.phase === 'voting' && (intent === Intent.AcceptRest || intent === Intent.DeclineRest ||
      intent === Intent.AcceptFishing || intent === Intent.DeclineFishing);
    const addressedToPreviousSpeaker = intent === Intent.AskSource || intent === Intent.Clarify ||
      intent === Intent.Disagree || intent === Intent.Apologize || intent === Intent.Forgive || intent === Intent.Tease ||
      (intent === Intent.Joke && group.last.intent === Intent.Tease) ||
      (intent === Intent.Decline && group.last.intent === Intent.Apologize);
    const reconciliation = intent === Intent.Apologize && group.phase === 'opening';
    const target = reconciliation ? audience[0] : vote ? group.proposer : inviteReply ? group.leader :
      addressedToPreviousSpeaker ? audience.find((member) => member.slot + 1 === group.last.speaker) : undefined;
    const primary = target && audience.includes(target) ? target : audience[0];
    const act = this.act(group.id, speaker, primary ? primary.slot + 1 : 0, intent,
      inviteReply || vote ? group.prompt : group.last.id, evidence);
    if (reconciliation) act.reconciliation = true;
    act.audience = audience.map((member) => member.slot + 1);
    act.replyToIntent = inviteReply ? Intent.Invite : vote ? group.fishing ? Intent.InviteFishing : Intent.OfferRest : group.last.intent;
    if (due !== undefined && act.topic === Topic.Rest) act.due = due;
    if (group.phase !== 'inviting' && primary) {
      speaker.setDialogueFocus?.(primary);
      for (const listener of audience) listener.setDialogueFocus?.(speaker);
      if (!group.socialized) {
        const rememberChat = (worker: WorkerNPC, partner: WorkerNPC) => worker.observeEvent({
          kind: EventKind.Conversation, action: 0, actor: partner.slot + 1, reward: 0, location: worker.getFeet(),
        });
        rememberChat(speaker, primary);
        for (const listener of audience) rememberChat(listener, speaker);
        group.socialized = true;
      }
    }
    if (evidence && (carriesEvidence(intent) || intent === Intent.Answer)) {
      for (const target of audience) {
        if (target.slot + 1 === evidence.actor || alreadyKnows(evidenceOf(target), evidence)) continue;
        target.observeEvent({
          kind: EventKind.Report, action: WORK_ACTION, detail: evidence.detail, actor: evidence.actor,
          source: speaker.slot + 1, evidenceMinute: evidence.minute,
          confidence: evidence.confidence === 255 ? REPORT_CONFIDENCE : Math.max(1, evidence.confidence - 35),
          reward: 0, location: target.getFeet(),
        });
      }
    }
    const previous = group.last;
    if (primary && intent === Intent.Disagree && previous.intent === Intent.Tease &&
        previous.listener === act.speaker && previous.speaker === act.listener) {
      speaker.adjustTrust?.(primary.slot, -16);
      primary.cognition.offended(speaker.slot);
      result = 'teasing rejected · trust decreased';
    }
    if (primary && intent === Intent.Decline && previous.intent === Intent.Apologize &&
        previous.listener === act.speaker && previous.speaker === act.listener) {
      primary.cognition.postponeApology(speaker.slot);
    }
    if (primary && intent === Intent.Forgive && previous.intent === Intent.Apologize &&
        previous.listener === act.speaker && previous.speaker === act.listener) {
      if (primary.cognition.owesApology(speaker.slot)) {
        speaker.adjustTrust(primary.slot, 8);
        primary.cognition.clearConflict(speaker.slot);
      }
      result = 'apology accepted';
    }
    if (intent === Intent.Joke && previous.intent === Intent.Tease && previous.listener === act.speaker) {
      const joker = audience.find((member) => member.slot + 1 === previous.speaker);
      if (joker) {
        joker.cognition.jokeWelcomed();
        speaker.adjustTrust(joker.slot, 2);
        result = 'joke welcomed';
      }
    }
    group.last = act;
    if (intent === Intent.Tease) group.teaser = act.speaker;
    if (intent === Intent.Apologize) group.teaser = undefined;
    group.used.add(intent);
    group.turns++;
    group.next = this.time + CREW_TURN_INTERVAL;
    this.remember(act, result, utility, candidates);
    audible?.(act, speaker);
  }

  private endGroup(group: CrewConversation, reason: string, finished = false): void {
    const index = this.groups.indexOf(group);
    if (index < 0) return;
    this.groups.splice(index, 1);
    for (const worker of group.invited) this.releaseMember(worker);
    const act = this.act(group.id, group.leader, 0, Intent.End, group.last.id);
    act.audience = group.members.filter((member) => member !== group.leader).map((member) => member.slot + 1);
    this.remember(act, reason, undefined, undefined, finished);
  }

  private releaseMember(worker: WorkerNPC): void {
    worker.setDialogueFocus?.(null);
    this.lastExchange.set(worker, this.time);
  }

  private act(conversation: number, speaker: WorkerNPC | null, listener: number, intent: Intent, replyTo: number, evidence?: Evidence): DialogueAct {
    let phrasing: number | undefined;
    if (speaker) {
      const recent = this.recentSpeech.get(speaker) ?? new Map<Intent, number>();
      phrasing = speaker.cognition.nextPhrasing(intent);
      recent.set(intent, this.time);
      this.recentSpeech.set(speaker, recent);
    }
    return {
      version: 1, conversation, id: ++this.actSequence, replyTo, speaker: speaker ? speaker.slot + 1 : 0, listener,
      intent, phrasing, voice: speaker?.cognition.speechProfile, topic: evidence ? Topic.Work :
        [Intent.InviteFishing, Intent.AcceptFishing, Intent.DeclineFishing, Intent.FishingAgreement].includes(intent) ? Topic.Fishing :
        [Intent.OfferApple, Intent.TakeApple, Intent.DeclineApple].includes(intent) ? Topic.Food : [Intent.OfferRest, Intent.AcceptRest, Intent.DeclineRest, Intent.Agreement, Intent.Remind].includes(intent) ? Topic.Rest : Topic.Status,
      evidence, style: speaker ? talkStyle(speaker.cognition.dialogueProfile) : 'plain',
      status: intent === Intent.Status && speaker
        ? speaker.food < 40 ? 'hunger' : speaker.task ? 'working' : speaker.activity === 'rest' ? 'rest' : 'idle'
        : undefined,
    };
  }

  private remember(act: DialogueAct, result: string, utility?: number, candidates?: readonly PlannedIntent[], crewEnd?: boolean): void {
    if (this.trace.length === 48) this.trace.shift();
    this.trace.push({ act, result, utility, candidates, crewEnd });
  }
}
