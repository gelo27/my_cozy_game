import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { Scene, Vector3 } from 'three';
import { createServer } from 'vite';

let server, CognitiveCore, WORK_EVENTS, TRAITS, QUARREL_CAUSES, Temper, TaskBoard, createLeisurePlaces, LEISURE_KINDS;
let DialogueEngine, Intent, dialogueText, dialogueChoiceText, ukSpeechText, STRESS_DICT, textToSegments, STORY_COUNT, moodOf, pickSubject, replyTone, t;
let PhysicsWorld, GridNavigator, WorkerManager, worldSettings, EventKind;

before(async () => {
  const noop = () => {};
  const context = new Proxy({
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    createLinearGradient: () => ({ addColorStop: noop }),
    createRadialGradient: () => ({ addColorStop: noop }),
  }, { get: (target, key) => target[key] ?? noop });
  globalThis.document = {
    documentElement: {},
    createElement: () => ({ getContext: () => context, toDataURL: () => '' }),
    createElementNS: () => ({ addEventListener: noop, removeEventListener: noop }),
  };
  server = await createServer({
    configFile: false, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, watch: null, ws: false },
  });
  const load = (path) => server.ssrLoadModule(path);
  ({ CognitiveCore, TRAITS } = await load('/src/npc/cognition/CognitiveCore.ts'));
  ({ WORK_EVENTS, EventKind } = await load('/src/npc/cognition/CognitiveMemory.ts'));
  ({ QUARREL_CAUSES, Temper } = await load('/src/npc/cognition/Temper.ts'));
  ({ TaskBoard } = await load('/src/npc/TaskBoard.ts'));
  ({ createLeisurePlaces, LEISURE_KINDS } = await load('/src/npc/LeisurePlaces.ts'));
  ({ DialogueEngine, Intent } = await load('/src/npc/dialogue/DialogueEngine.ts'));
  ({ dialogueText, dialogueChoiceText } = await load('/src/npc/dialogue/DialogueText.ts'));
  ({ ukSpeechText } = await load('/src/npc/dialogue/UkrainianMorphology.ts'));
  ({ STRESS_DICT, textToSegments } = await load('/src/audio/voices/physical/phonetics/ukrainian.ts'));
  ({ STORY_COUNT } = await load('/src/npc/dialogue/TalkLines.ts'));
  ({ moodOf, pickSubject, replyTone } = await load('/src/npc/dialogue/SmallTalk.ts'));
  ({ t } = await load('/src/i18n/i18n.ts'));
  ({ PhysicsWorld } = await load('/src/physics/PhysicsWorld.ts'));
  ({ GridNavigator } = await load('/src/navigation/GridNavigator.ts'));
  ({ WorkerManager } = await load('/src/npc/WorkerManager.ts'));
  ({ worldSettings } = await load('/src/world/WorldSettings.ts'));
});
after(async () => server?.close());

const ROSTER = 30;
const names = (lang) => Array.from({ length: ROSTER }, (_, i) => t(`worker.name${i}`, undefined, lang));

/** Every personal line that can be spoken. */
function* personalActs() {
  const base = { speaker: 1, listener: 2, style: 'warm' };
  const jobs = [1, 2, 3, 4, 5];
  const reasons = ['quarrel', 'promise', 'hunger', 'tired', 'job', 'rain', 'lonely', 'none'];
  const subjects = [
    ...jobs.flatMap((job) => ['favorite', 'dislike', 'mastery'].map((theme) => ({ theme, job }))),
    ...['friend', 'quarrel'].map((theme) => ({ theme, person: 3 })),
    ...['promise', 'gift'].flatMap((theme) => [{ theme }, { theme, toPlayer: true }]),
    ...reasons.flatMap((reason) => jobs.map((job) => ({ theme: 'moody', reason, job, person: reason === 'quarrel' ? 3 : undefined }))),
    ...['rain', 'winter', 'fire', 'water'].map((theme) => ({ theme })),
    ...['morning', 'evening'].flatMap((theme) => [{ theme, early: true }, { theme, early: false }]),
    ...Array.from({ length: STORY_COUNT }, (_, story) => [0, 1].map((part) => ({ theme: 'story', story, part }))).flat(),
  ];
  for (const phrasing of [0, 1, 2]) {
    for (const subject of subjects) {
      yield { ...base, phrasing, intent: Intent.SmallTalk, subject };
      for (const tone of ['same', 'other', 'neutral', 'curious', 'laugh', 'doubt']) yield { ...base, phrasing, intent: Intent.SmallTalkReply, subject, tone };
    }
    for (const cause of QUARREL_CAUSES) for (const intent of [Intent.Reproach, Intent.SnapBack, Intent.StormOff, Intent.Apologize, Intent.Forgive]) yield { ...base, phrasing, intent, cause };
    for (const job of jobs) for (const wanted of jobs) yield { ...base, phrasing, intent: Intent.WhimRequest, whim: 'job', subject: { theme: 'dislike', job }, wanted };
    yield { ...base, phrasing, intent: Intent.WhimRequest, whim: 'company' };
    yield { ...base, phrasing, intent: Intent.Apologize, tone: 'same' };
    for (const place of ['fire', 'water']) yield { ...base, phrasing, intent: Intent.OutingAccepted, place };
    for (const tone of ['other', 'doubt']) yield { ...base, phrasing, intent: Intent.Decline, tone, replyToIntent: Intent.Invite };
    for (const intent of [Intent.Invite, Intent.Agree, Intent.Farewell]) yield { ...base, phrasing, intent, affinity: 'friend' };
    for (let intent = Intent.CalmDown; intent <= Intent.PlayerLaugh; intent++) yield { ...base, phrasing, intent };
  }
}

test('every personal line is complete, short enough to say and pronounced with a known stress', () => {
  const unknown = new Set();
  for (const lang of ['uk', 'en']) {
    const roster = names(lang);
    for (const act of personalActs()) {
      for (const third of act.subject?.person ? roster : [undefined, roster[2]]) {
        const line = dialogueText(act, lang, (id) => third && (id === 3 ? third : roster[id - 1]));
        assert.ok(line.trim() && !/[{}]|undefined| {2}|\(\)/.test(line), `${Intent[act.intent]} ${JSON.stringify(act.subject)}: ${line}`);
        assert.ok(line.length <= 100, line);
        // The player's own choices are button labels
        if (!Intent[act.intent].startsWith('Player')) assert.match(line, /[.!?]$/u, line);
        if (lang === 'en') continue;
        assert.doesNotMatch(line, /[a-z]/i, line);
        const spoken = ukSpeechText(line);
        const marked = new Set([...spoken.matchAll(/[\p{L}\u0301’']+/gu)].filter(([w]) => w.includes('\u0301')).map(([w]) => w.toLowerCase().replace(/[\u0301’']/g, '')));
        for (const { w } of textToSegments(spoken)) if (w && !w.reaction && w.nSyll > 1 && !marked.has(w.text) && !Object.hasOwn(STRESS_DICT, w.text)) unknown.add(w.text);
      }
    }
  }
  assert.deepEqual([...unknown].sort(), [], 'Add these words with their stress mark to STRESS_DICT');
});

const at = new Vector3();
const minds = () => Array.from({ length: ROSTER }, (_, slot) => new CognitiveCore(slot));
const work = (mind, kind, times) => { for (let i = 0; i < times; i++) mind.outcome('work', 1, at, undefined, WORK_EVENTS.indexOf(kind) + 1); };

test('everybody has a favourite and a least liked job, and the crew does not share one taste or one bedtime', () => {
  const crew = minds();
  for (const mind of crew) {
    const tastes = WORK_EVENTS.map((kind) => mind.jobTaste(kind));
    assert.ok(Math.abs(Math.max(...tastes) - 1) < 1e-6 && Math.abs(Math.min(...tastes) + 1) < 1e-6);
    assert.equal(mind.jobTaste(mind.favoriteJob), Math.max(...tastes));
    assert.equal(mind.jobTaste(WORK_EVENTS[mind.leastLiked - 1]), Math.min(...tastes));
    assert.ok(mind.dayShift >= -0.75 && mind.dayShift <= 1.25);
  }
  assert.equal(new Set(crew.map((mind) => mind.favoriteJob)).size, WORK_EVENTS.length);
  const shifts = crew.map((mind) => mind.dayShift);
  assert.ok(Math.max(...shifts) - Math.min(...shifts) > 1);
});

test('practice grows into a skill, survives a reload and is recovered from the memories of an older save', () => {
  const mind = new CognitiveCore(3);
  assert.equal(mind.jobSkill('chop'), 0);
  work(mind, 'chop', 20);
  const skill = mind.jobSkill('chop');
  assert.ok(skill > 0.2 && skill < 0.5);
  assert.equal(mind.jobSkill('mine'), 0);
  const save = JSON.parse(JSON.stringify(mind.serialize()));
  const same = new CognitiveCore(3);
  assert.equal(same.restore(save), true);
  assert.equal(same.jobSkill('chop'), skill);
  const { jobs, temper, ...older } = save;
  const veteran = new CognitiveCore(3);
  assert.equal(veteran.restore(older), true);
  assert.ok(veteran.jobSkill('chop') > 0.2);
  for (const bad of [[1, 2, 3], [1, 2, 3, 4, -5], [1, 2, 3, 4, 0.5]]) assert.equal(same.restore({ ...save, jobs: bad }), false);
});

test('an empty chest does not teach a person not to eat', () => {
  const mind = new CognitiveCore(0);
  const eating = () => mind.debug(50, 50).scores.find(({ action }) => action === 'eat').preference;
  const before = eating();
  for (let i = 0; i < 20; i++) mind.outcome('eat', -0.7, at);
  assert.equal(eating(), before);
  mind.outcome('eat', 0.5, at);
  assert.ok(eating() > before);
});

test('a broken promise is held against the player, but not by someone who slept through it', () => {
  const awake = new CognitiveCore(0), asleep = new CognitiveCore(0);
  for (const mind of [awake, asleep]) mind.player.promise = mind.minute + 180;
  assert.equal(awake.advance(2, 'work'), false);
  assert.equal(awake.advance(1.5, 'work'), true);
  assert.equal(awake.advance(1, 'work'), false);
  assert.equal(awake.player.trust, -10);
  assert.ok(awake.temper.broken > 0);
  assert.equal(asleep.advance(4, 'sleep'), false);
  assert.equal(asleep.player.trust, 0);
});

test('mood has a reason, fades with time and survives a reload', () => {
  const mind = new CognitiveCore(0);
  mind.setTrait('sensitivity', 1);
  mind.setTrait('optimism', 0);
  mind.setTrait('calmness', 0);
  assert.equal(mind.moodFor(90, 90).grumpy, false);
  assert.deepEqual([mind.moodFor(5, 90).grumpy, mind.moodFor(5, 90).reason], [true, 'hunger']);
  mind.fellOut(7, 'idle', 240);
  const upset = mind.moodFor(90, 90);
  assert.deepEqual([upset.grumpy, upset.reason], [true, 'quarrel']);
  const save = JSON.parse(JSON.stringify(mind.serialize()));
  const copy = new CognitiveCore(0);
  assert.equal(copy.restore(save), true);
  assert.deepEqual(copy.moodFor(90, 90), upset);
  assert.equal(copy.quarrelWith(7).cause, 'idle');
  for (const bad of [{ stirred: 2 }, { quarrels: [[7, 99, 0]] }, { quarrels: [[70, 0, 0]] }, { tales: -1 }, { broken: NaN }]) {
    assert.equal(copy.restore({ ...save, temper: { ...save.temper, ...bad } }), false, JSON.stringify(bad));
  }
  assert.equal(copy.canReconcile(7), false);
  copy.advance(5, 'leisure');
  assert.equal(copy.canReconcile(7), true);
  copy.madeUp(7);
  assert.equal(copy.quarrelWith(7), undefined);
  assert.equal(copy.moodFor(90, 90).grumpy, false);
  mind.advance(80, 'leisure');
  assert.equal(mind.quarrelWith(7), undefined, 'even without an apology it is over in a few days');
});

/** A villager without a body: enough for a conversation. */
function person(slot, traits = {}, x = 0) {
  const cognition = new CognitiveCore(slot);
  for (const [name, value] of Object.entries(traits)) cognition.setTrait(name, value);
  const trust = new Map();
  return {
    slot, cognition, position: new Vector3(x, 0, 0), energy: 80, food: 80, role: 'all', task: null, errand: null, hasSnack: false,
    asleep: false, activity: 'leisure', left: 0, canOfferApple: false, focus: null,
    get canTalkToWorker() { return !this.asleep; },
    trustFor: (other) => (trust.get(other) ?? 0) / 100,
    adjustTrust: (other, change) => { trust.set(other, Math.max(-100, Math.min(100, (trust.get(other) ?? 0) + change))); },
    getFeet() { return this.position.clone(); },
    getPosition() { return this.position.clone(); },
    canWitness: () => true,
    observeEvent: (event) => cognition.observe(event),
    setDialogueFocus() {},
    canTakeDialogueBreak: () => false,
    leaveCompany() { this.left++; },
    setRole(role) { this.role = role; },
    acceptPlayerApple() { this.food += 24; },
  };
}
const noon = () => ({ hour: 12, raining: false, winter: false, place: null });
const human = (scene = noon, actions) => new DialogueEngine(undefined, actions, scene);
function listen(engine, crew, seconds) {
  const lines = [];
  for (let s = 0; s < seconds; s += 0.2) engine.update(0.2, crew, (act) => lines.push(act));
  return lines;
}
const tidy = { orderliness: 1, confidence: 1, patience: 0, calmness: 0, openness: 0, sociability: 1, resilience: 1, optimism: 0.5 };
const messy = { orderliness: 0, confidence: 1, patience: 0, calmness: 0, openness: 0, sociability: 1, resilience: 1, optimism: 0.5 };

test('two who clash quarrel out loud, avoid each other, and later one of them says sorry', () => {
  let quarrel, a, b, engine;
  for (let slot = 0; slot < 12 && !quarrel; slot++) {
    a = person(slot, tidy); b = person(slot + 12, messy, 1);
    engine = human();
    const lines = listen(engine, [a, b], 120);
    const end = lines.findIndex((act) => act.intent === Intent.StormOff);
    if (end >= 0) quarrel = lines.slice(0, end + 1);
  }
  assert.ok(quarrel, 'such a pair does fall out');
  assert.deepEqual(quarrel.slice(-3).map((act) => Intent[act.intent]), ['Reproach', 'SnapBack', 'StormOff']);
  assert.equal(new Set(quarrel.slice(-3).map((act) => act.cause)).size, 1, 'they argue about one thing');
  assert.equal(a.left + b.left, 1, 'one of them walks off');
  assert.ok(a.trustFor(b.slot) < 0 && b.trustFor(a.slot) < 0);
  assert.ok(a.cognition.quarrelWith(b.slot) && b.cognition.quarrelWith(a.slot));

  // Straight afterwards there is nothing but the cold shoulder
  const cold = listen(engine, [a, b], 90);
  assert.ok(cold.every((act) => [Intent.Invite, Intent.Decline].includes(act.intent)), cold.map((act) => Intent[act.intent]).join());
  const hurt = a.trustFor(b.slot);
  for (const one of [a, b]) one.cognition.advance(6, 'leisure');
  let peace;
  for (let i = 0; i < 6 && !peace; i++) {
    const lines = listen(engine, [a, b], 60);
    const sorry = lines.find((act) => act.intent === Intent.Apologize && act.reconciliation);
    assert.ok(i || sorry?.cause, 'the apology is about the quarrel');
    assert.match(i ? 'сварку' : dialogueText(sorry, 'uk', () => undefined), /сварку|миритися|кричати/);
    peace = lines.find((act) => act.intent === Intent.Forgive);
    for (const one of [a, b]) one.cognition.advance(7, 'leisure');
  }
  assert.ok(peace?.cause);
  assert.ok(!a.cognition.quarrelWith(b.slot) && !b.cognition.quarrelWith(a.slot));
  assert.ok(a.trustFor(b.slot) > hurt);
});

test('a calm friend standing by talks them down before it gets worse', () => {
  let scene;
  for (let slot = 0; slot < 24 && !scene; slot++) {
    const crew = [person(slot % 10, tidy), person(slot % 9 + 10, messy, 1), person(slot % 8 + 20, { calmness: 1, sociability: 1, orderliness: 0.5 }, 2)];
    const lines = listen(human(), crew, 120);
    const step = lines.findIndex((act) => act.intent === Intent.CalmDown);
    if (step > 0) scene = { lines: lines.slice(step - 2, step + 2), crew };
  }
  assert.ok(scene);
  assert.deepEqual(scene.lines.slice(0, 3).map((act) => Intent[act.intent]), ['Reproach', 'SnapBack', 'CalmDown']);
  assert.ok(![scene.lines[0].speaker, scene.lines[1].speaker].includes(scene.lines[2].speaker), 'by the third person');
  assert.ok([Intent.Apologize, Intent.StormOff].includes(scene.lines[3].intent));
});

test('what people say about themselves is true, and stories are told to the end', () => {
  const crew = Array.from({ length: 12 }, (_, slot) => person(slot, {}, slot * 0.2));
  crew[0].cognition.temper.gift = 1;
  const engine = human(() => ({ hour: 20, raining: false, winter: false, place: 'fire' }));
  const byId = (id) => crew.find((one) => one.slot + 1 === id);
  const lines = listen(engine, crew, 1500);
  const talks = lines.filter((act) => act.intent === Intent.SmallTalk);
  assert.ok(new Set(talks.map((act) => act.subject.theme)).size >= 6);
  for (const act of lines) {
    const s = act.subject;
    const mind = byId(act.speaker).cognition;
    if (act.intent === Intent.SmallTalk) {
      if (s.theme === 'favorite') assert.equal(WORK_EVENTS[s.job - 1], mind.favoriteJob);
      if (s.theme === 'dislike') assert.equal(s.job, mind.leastLiked);
      if (s.theme === 'morning' || s.theme === 'rain') assert.fail(`${s.theme} on a dry evening`);
      if (s.theme === 'evening') assert.equal(s.early, mind.dayShift <= 0);
      if (s.theme === 'story' && s.part === 0) {
        const rest = lines.filter((other) => other.conversation === act.conversation && other.id > act.id).slice(0, 3);
        if (rest.length === 3) {
          assert.equal(rest[0].tone, 'curious');
          assert.deepEqual([rest[1].subject.story, rest[1].subject.part, rest[1].speaker], [s.story, 1, act.speaker]);
          assert.ok(['laugh', 'doubt'].includes(rest[2].tone));
        }
      }
    } else if (act.intent === Intent.SmallTalkReply && s.theme === 'favorite' && act.tone === 'same') {
      assert.ok(mind.jobTaste(WORK_EVENTS[s.job - 1]) > 0.35, 'nobody pretends to like it');
    }
  }
  const talk = new Map();
  for (const act of talks) {
    const said = talk.get(act.conversation) ?? new Set();
    const text = dialogueText(act, 'uk', (id) => t(`worker.name${id - 1}`, undefined, 'uk'));
    assert.ok(!said.has(text), `said twice in one conversation: ${text}`);
    talk.set(act.conversation, said.add(text));
  }
});

test('the player hears about a broken promise first and can make up for it', () => {
  const npc = person(4, { sensitivity: 0.4, patience: 0.6 });
  npc.cognition.player.promise = 60;
  npc.cognition.advance(2, 'work');
  const engine = human();
  let view = engine.start(npc);
  assert.deepEqual([view.act.intent, view.act.subject.theme], [Intent.SmallTalk, 'promise']);
  assert.match(dialogueText(view.act, 'uk', () => undefined), /яблук/);
  assert.ok(view.choices.includes(Intent.PlayerSorry));
  const before = npc.cognition.player.trust;
  view = engine.choose(npc, view.act.id, Intent.PlayerSorry);
  assert.equal(view.act.intent, Intent.SorryAccepted);
  assert.ok(npc.cognition.player.trust > before && npc.cognition.player.trust < 0, 'forgiven, not forgotten');
  assert.equal(npc.cognition.temper.broken, 0);
  assert.ok(view.choices.length <= 5 && !view.choices.includes(Intent.PlayerSorry));
});

test('someone sick of its job asks for another one: a yes pleases it, a no makes it sulk', () => {
  for (const [answer, reply] of [['PlayerAllow', 'WhimThanks'], ['PlayerRefuse', 'WhimSulk']]) {
    const npc = person(2);
    const least = WORK_EVENTS[npc.cognition.leastLiked - 1];
    npc.role = least;
    work(npc.cognition, least, 12);
    const engine = human();
    let view = engine.start(npc);
    assert.equal(view.act.intent, Intent.WhimRequest);
    assert.equal(WORK_EVENTS[view.act.wanted - 1], npc.cognition.favoriteJob);
    assert.deepEqual(view.choices.slice(0, 2), [Intent.PlayerAllow, Intent.PlayerRefuse]);
    const mood = moodOf(npc).level;
    view = engine.choose(npc, view.act.id, Intent[answer]);
    assert.equal(Intent[view.act.intent], reply);
    assert.equal(npc.role, answer === 'PlayerAllow' ? npc.cognition.favoriteJob : least);
    assert.equal(moodOf(npc).level < mood, answer === 'PlayerAllow');
    assert.equal(npc.cognition.whim(least), undefined, 'and does not ask again at once');
  }
});

test('a grumpy person tells what is wrong, and the player can send it to make peace', () => {
  const npc = person(5, { sensitivity: 1, optimism: 0, calmness: 0, openness: 1, confidence: 0.2 });
  npc.cognition.fellOut(9, 'noise', 600);
  const engine = human();
  let view = engine.start(npc);
  assert.equal(view.act.intent, Intent.Grumble);
  view = engine.choose(npc, view.act.id, Intent.PlayerWhatsWrong);
  assert.deepEqual([view.act.subject.reason, view.act.subject.person], ['quarrel', 10]);
  assert.equal(npc.cognition.canReconcile(9), false);
  view = engine.choose(npc, view.act.id, Intent.PlayerMakePeace);
  assert.equal(view.act.intent, Intent.PeaceAccepted);
  assert.equal(npc.cognition.canReconcile(9), true);
});

test('every personal choice leads somewhere and never offers more than five buttons', () => {
  const actions = { takeApple: () => true, plan: () => undefined, acquaintances: () => [], outing: () => 'fire', goOuting: () => true };
  const seen = new Set();
  for (let slot = 0; slot < ROSTER; slot++) for (let first = 0; first < 4; first++) {
    const npc = person(slot);
    const engine = human(noon, actions);
    let view = engine.start(npc);
    for (let step = 0; view && step < 12; step++) {
      assert.ok(view.choices.length >= 1 && view.choices.length <= 5, `${Intent[view.act.intent]}: ${view.choices.map((c) => Intent[c])}`);
      assert.equal(new Set(view.choices).size, view.choices.length);
      assert.equal(view.choices.at(-1), Intent.End);
      for (const choice of view.choices) assert.ok(dialogueChoiceText(choice, 'uk'));
      seen.add(view.act.intent);
      const open = view.choices.filter((choice) => choice !== Intent.End && choice !== Intent.PlayerLater);
      if (!open.length) break;
      view = engine.choose(npc, view.act.id, open[(step * 3 + first + slot) % open.length]);
    }
  }
  for (const name of ['SmallTalk', 'PlayerThanks', 'OutingAccepted', 'PlayerPlans']) assert.ok(seen.has(Intent[name]), name);
});

test('shores, roofs and fires are found on the height map and only when they are there', () => {
  const world = { fires: () => [], ground: (x) => x > 12 ? -2 : 0, water: (x) => x > 12 ? -0.3 : -Infinity, roofed: (x, z) => x < -8 && x > -12 && Math.abs(z) < 2,
    raining: () => true, cold: () => false, shoreRevision: () => '1', shelterRevision: () => '1' };
  const places = createLeisurePlaces(world);
  const shores = places.shores(at);
  assert.ok(shores.length > 0);
  for (const { stand, water } of shores) assert.ok(stand.x <= 12.5 && water.x > 11.5, `${stand.x} ${water.x}`);
  const roofs = places.shelters(at);
  assert.ok(roofs.length > 0 && roofs.every((spot) => places.sheltered(spot)));
  assert.equal(places.sheltered(at), false);
  const desert = createLeisurePlaces({ ...world, ground: () => 0, water: () => -Infinity, roofed: () => false });
  assert.deepEqual([desert.shores(at).length, desert.shelters(at).length], [0, 0]);
});

async function yard(run, board = null) {
  const physics = new PhysicsWorld();
  await physics.init();
  physics.world.createCollider(physics.rapier.ColliderDesc.cuboid(40, 0.1, 40).setTranslation(0, -0.1, 0));
  physics.world.step();
  const nav = new GridNavigator(physics, () => 0, { cell: 0.5, radius: 0.28, height: 1.5, maxStepUp: 0.45, maxDrop: 1.2, minFloorY: () => -1, doors: () => [] });
  const crew = new WorkerManager(physics, new Scene(), nav, null, () => [], () => 0, board, new Vector3());
  const previous = worldSettings.timeOfDay;
  const state = { fires: [], roofs: false, raining: false };
  crew.places = {
    fires: () => state.fires, shores: () => [], raining: () => state.raining, cold: () => false,
    shelters: () => state.roofs ? [new Vector3(9, 0, 0), new Vector3(9.8, 0, 0.6), new Vector3(9, 0, 1.2)] : [],
    sheltered: (p) => state.roofs && p.x > 8,
  };
  const player = new Vector3(0, 0.75, -30);
  try {
    worldSettings.timeOfDay = 12;
    await run({ crew, state, player, live: (seconds, until) => {
      for (let i = 0; i < seconds * 30; i++) {
        crew.update(1 / 30, player);
        if (until?.()) return true;
      }
      return !until;
    } });
  } finally {
    worldSettings.timeOfDay = previous;
    for (const worker of [...crew.workers]) crew.remove(worker);
    physics.dispose();
  }
}

test('free time is spent with a friend, by the fire, or under a roof when it rains', () => yard(({ crew, state, live }) => {
  const guest = crew.spawn(new Vector3(-6, 0, 0), 0), host = crew.spawn(new Vector3(6, 0, 0), 1);
  for (const one of crew.workers) { one.energy = 90; one.food = 90; one.setRole('off'); }
  host.cognition.setTrait('energy', 0.5);
  guest.adjustTrust(host.slot, 60);
  guest.cognition.setTrait('sociability', 1);
  guest.cognition.setNeed('social', 1);
  guest.cognition.setNeed('fun', 1);
  assert.ok(live(40, () => guest.leisureKind === 'friend' && guest.getFeet().distanceTo(host.getFeet()) < 2.5), 'walks up to the friend');
  assert.equal(guest.leisureFriend, host.name);

  // After a quarrel it goes anywhere but there
  guest.cognition.fellOut(host.slot, 'boss', 600);
  host.cognition.fellOut(guest.slot, 'boss', 600);
  guest.leaveCompany();
  state.fires = [new Vector3(-10, 0, 8)];
  for (const one of crew.workers) one.cognition.setNeed('comfort', 1);
  assert.equal(live(20, () => guest.leisureKind === 'friend'), false);
  worldSettings.timeOfDay = 19;
  let sat = null;
  assert.ok(live(90, () => sat = crew.workers.find((one) => one.leisureKind === 'fire' && one.getFeet().distanceTo(state.fires[0]) < 2.6 && one.model.restingOnGround)), 'sits down by the fire');
  assert.equal(crew.workers.filter((one) => one.leisureKind === 'fire').length, 1, 'they do not share the fire while they are not talking');

  state.raining = state.roofs = true;
  assert.ok(live(60, () => crew.workers.every((one) => one.getFeet().x > 7.5)), 'everybody waits out the rain under the roof');
}));

test('the player can take someone to the fire, and the time together counts', () => yard(({ crew, state, player, live }) => {
  const npc = crew.spawn(new Vector3(0, 0, 0), 6);
  npc.energy = 90; npc.food = 90;
  assert.equal(npc.outingPlace, undefined);
  state.fires = [new Vector3(7, 0, 0)];
  live(1);
  assert.equal(npc.outingPlace, 'fire');
  assert.equal(npc.goOutWithPlayer(12), true);
  player.set(7, 0.75, 2);
  const trust = npc.cognition.player.trust;
  assert.ok(live(20, () => npc.model.restingOnGround));
  assert.ok(live(60, () => npc.cognition.player.trust > trust));
}));

test('a hungry crowd around one chest is fed, and nobody sits down in front of it', () => {
  let apples = 200;
  const store = { hasChest: true, count: (id) => id === 'apple' ? apples : 0, put() {},
    take(id, n) { if (id !== 'apple' || apples < n) return false; apples -= n; return true; } };
  const board = { store, hasPlantingSeeds: true, update() {}, claim: () => null, release() {}, isValid: () => false };
  return yard(({ crew, live }) => {
    const chest = new Vector3(0, 0, 0);
    crew.findChest = () => chest;
    for (let i = 0; i < 16; i++) {
      const one = crew.spawn(new Vector3(Math.cos(i * Math.PI / 8) * 7, 0, Math.sin(i * Math.PI / 8) * 7), i);
      one.food = 0;
      one.energy = 30;
    }
    assert.ok(live(75, () => crew.workers.every((one) => one.food >= 40)), crew.workers.map((one) => Math.round(one.food)).join());
    live(25);
    const blocking = crew.workers.filter((one) => one.model.restingOnGround && one.getFeet().distanceTo(chest) < 4);
    assert.deepEqual(blocking.map((one) => one.name), []);
  }, board);
});

test('even with endless work the evening belongs to people, while the morning belongs to the farm', () => {
  const chosen = (offHours) => minds().map((mind) => {
    for (let hour = 0; hour < 8; hour++) {
      mind.advance(1, 'work');
      mind.decide({ food: 80, energy: 90, canWork: true, canEat: true });
      for (let i = 0; i < 3; i++) mind.outcome('work', 0.9, at, undefined, (mind.slot + i) % 5 + 1);
    }
    return mind.decide({ food: 80, energy: 75, canWork: true, canEat: true, offHours });
  });
  const relaxing = (actions) => actions.filter((action) => action === 'leisure').length;
  assert.ok(relaxing(chosen(0)) <= ROSTER * 0.2);
  const evening = relaxing(chosen(1));
  assert.ok(evening >= ROSTER * 0.6 && evening < ROSTER, `${evening}: the keenest still finish something`);
});

test('watching the others work does not use up all curiosity', () => {
  const mind = new CognitiveCore(0);
  mind.setNeed('curiosity', 0.9);
  for (let i = 0; i < 100; i++) mind.observe({ kind: EventKind.Outcome, action: 1, actor: 2, location: at, reward: 1, detail: 1 });
  assert.ok(mind.debug(80, 80).needs.curiosity >= 0.35);
});
