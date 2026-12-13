import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { createServer } from 'vite';

const location = { x: 2, y: 0, z: -1 };
const context = { food: 90, energy: 85, canWork: true, canEat: true };
let server, CognitiveCore, CognitiveMemory, EventKind, isCognitionSave, DECISION_INTERVAL;
let SemanticEventBus, withinPerception, EVENT_BUDGET, DELIVERY_BUDGET;

before(async () => {
  server = await createServer({
    configFile: false, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, watch: null, ws: false },
  });
  ({ CognitiveCore, isCognitionSave, DECISION_INTERVAL } = await server.ssrLoadModule('/src/npc/cognition/CognitiveCore.ts'));
  ({ CognitiveMemory, EventKind } = await server.ssrLoadModule('/src/npc/cognition/CognitiveMemory.ts'));
  ({ SemanticEventBus, withinPerception, EVENT_BUDGET, DELIVERY_BUDGET } =
    await server.ssrLoadModule('/src/npc/cognition/SemanticEventBus.ts'));
});

after(async () => server?.close());

test('stable 24-trait profiles diverge in the same situation', () => {
  const profiles = Array.from({ length: 30 }, (_, slot) => new CognitiveCore(slot));
  assert.equal(profiles[3].traits.length, 24);
  assert.deepEqual(profiles[3].traits, new CognitiveCore(3).traits);
  assert.equal(new Set(profiles.map((core) => Array.from(core.traits).join(','))).size, 30);
  const decisions = profiles.map((core) => {
    const save = core.serialize();
    save.needs.fill(0.35);
    assert.equal(core.restore(save), true);
    return core.decide({ ...context, energy: 66 });
  });
  assert.ok(new Set(decisions).size > 1, decisions.join(','));
  assert.ok(profiles[0].debug(80, 90).needs.hunger > 0);
  const previous = profiles[0].debug(80, 90).needs;
  profiles[0].advance(2, 'work');
  const next = profiles[0].debug(60, 80).needs;
  assert.ok(next.hunger > previous.hunger && next.rest > previous.rest && next.purpose < previous.purpose);
});

test('the shipped exhausted crew splits between looking for food and taking a break', async () => {
  const { workers } = JSON.parse(await readFile(new URL('../public/worlds/default.world.json', import.meta.url), 'utf8'));
  const actions = workers.map(({ slot, food, energy }) => new CognitiveCore(slot).decide({
    food, energy, canWork: energy >= 25, canEat: true,
  }));
  assert.ok(actions.includes('eat'), actions.join(', '));
  assert.ok(actions.includes('rest'), actions.join(', '));
});

test('inertia and personal success or failure change decisions', () => {
  const core = Array.from({ length: 30 }, (_, slot) => new CognitiveCore(slot))
    .find((candidate) => candidate.decide(context) === 'work');
  assert.ok(core);
  const work = () => core.debug(90, 85).scores.find((entry) => entry.action === 'work');
  const initialScore = work().score;
  assert.equal(core.decide(context), 'work');
  assert.ok(work().score > initialScore);
  for (let i = 0; i < 25; i++) core.outcome('work', -1, location);
  assert.notEqual(core.decide(context), 'work');
  assert.ok(work().preference < -0.3);
  for (let i = 0; i < 25; i++) core.outcome('work', 1, location);
  assert.equal(core.decide(context), 'work');
  assert.ok(work().preference > 0.3);
  assert.notEqual(core.decide({ ...context, canWork: false }), 'work');
  assert.equal(core.decide({ ...context, food: 5 }), 'eat');
});

test('perception isolates private knowledge and captures witnesses before deferred delivery', () => {
  const actor = { slot: 0, cognition: new CognitiveCore(0) };
  const observer = (slot, point, blocked = false) => ({
    slot, point, blocked, cognition: new CognitiveCore(slot),
    canWitness(eventPoint) { return withinPerception(this.point, eventPoint) && !this.blocked; },
    observeEvent(event) { this.cognition.observe(event); },
  });
  const near = observer(1, { x: 3, y: 0, z: 0 });
  const far = observer(2, { x: 100, y: 0, z: 0 });
  const blocked = observer(3, near.point, true);
  const upstairs = observer(4, { ...near.point, y: 2 });
  const event = actor.cognition.outcome('work', 0.85, location, 732, 1);
  const bus = new SemanticEventBus();
  bus.emit(actor, event, [actor, near, far, blocked, upstairs]);
  far.point = { ...near.point };
  near.point = { x: 100, y: 0, z: 0 };
  assert.equal(bus.flush([actor, near, far, blocked, upstairs]), 1);
  const remembered = near.cognition.memory.recent()[0];
  assert.equal(remembered.actor, 1);
  assert.equal(remembered.detail, 1);
  assert.equal(remembered.target, 0);
  assert.equal(remembered.reward, 0);
  assert.equal(remembered.witnessed, true);
  assert.equal(near.cognition.memory.knownFacts().length, 1);
  assert.ok(near.cognition.debug(90, 85).scores.every((entry) => entry.preference === 0));
  assert.equal(actor.cognition.memory.recent()[0].target, 732);
  for (const entry of [far, blocked, upstairs]) assert.equal(entry.cognition.memory.counts.episodes, 0);
});

test('semantic work is bounded per frame and removed listeners cannot receive pending events', () => {
  const bus = new SemanticEventBus();
  const source = {};
  let receipts = 0;
  const observers = Array.from({ length: 29 }, () => ({ canWitness: () => true, observeEvent: () => receipts++ }));
  const event = { kind: EventKind.Outcome, action: 1, actor: 1, reward: 1, location };
  for (let i = 0; i <= EVENT_BUDGET; i++) bus.emit(source, event, observers);
  assert.equal(bus.stats.queued, EVENT_BUDGET);
  assert.equal(bus.stats.dropped, 1);
  const active = observers.slice(1);
  assert.equal(bus.flush(active), DELIVERY_BUDGET - 1);
  assert.ok(DECISION_INTERVAL.near < DECISION_INTERVAL.mid && DECISION_INTERVAL.mid < DECISION_INTERVAL.far);
  while (bus.stats.queued) assert.ok(bus.flush(active) <= DELIVERY_BUDGET);
  assert.equal(receipts, EVENT_BUDGET * active.length);
  bus.clear();
  assert.deepEqual(bus.stats, { queued: 0, dropped: 0 });
});

test('fixed record limits and ring order survive serialization and a subsequent write', () => {
  const memory = new CognitiveMemory();
  const count = 1170;
  for (let i = 1; i <= count; i++) {
    memory.record({ kind: EventKind.Outcome, action: 1, actor: i, reward: 0.4, location }, i, false);
  }
  assert.deepEqual(memory.counts, { episodes: 1024, facts: 256, bytes: 36864 });
  const packed = memory.serialize();
  assert.equal(atob(packed.episodes).length, 1024 * 32);
  assert.equal(atob(packed.facts).length, 256 * 16);
  const restored = new CognitiveMemory();
  restored.restore(packed);
  assert.deepEqual(restored.recent(1024), memory.recent(1024));
  assert.equal(restored.recent(1024).at(-1).actor, count - 1023);
  assert.equal(restored.knownFacts()[0].actor, count - 255);
  const repeated = { kind: EventKind.Outcome, action: 1, actor: count, reward: 1, location };
  restored.record(repeated, count + 1, false);
  assert.equal(restored.knownFacts().at(-1).times, 2);
  restored.record({ ...repeated, actor: count + 1 }, count + 2, false);
  assert.equal(restored.knownFacts().some((fact) => fact.actor === count - 255), false);
  assert.equal(restored.recent(1024).at(-1).actor, count - 1021);
});

test('versioned cognition restores its exact state and rejects malformed or oversized blobs', () => {
  const core = new CognitiveCore(12);
  core.advance(4.7, 'work');
  core.decide(context);
  core.outcome('work', 0.8, location);
  const saved = JSON.parse(JSON.stringify(core.serialize()));
  const restored = new CognitiveCore(12);
  assert.ok(isCognitionSave(saved));
  assert.equal(restored.restore(saved), true);
  assert.deepEqual(restored.serialize(), saved);
  assert.equal(restored.decide(context), core.decide(context));
  assert.equal(restored.restore({ ...saved, version: 99 }), false);
  assert.equal(restored.restore({ ...saved, memory: { ...saved.memory, facts: 'AAAA' } }), false);
  assert.equal(restored.restore({ ...saved, memory: { ...saved.memory, episodes: 'AAAA'.repeat(12000) } }), false);
  assert.equal(restored.memory.counts.episodes, 1);
});

test('editing needs, traits and action weights updates decisions and survives saving', () => {
  const slot = 4;
  const core = new CognitiveCore(slot);
  const baseline = core.serialize();
  const workScore = (subject) => {
    subject.decide(context);
    return subject.debug(context.food, context.energy).scores.find(({ action }) => action === 'work').score;
  };
  const editWithoutInertia = (diligence) => {
    const subject = new CognitiveCore(slot);
    subject.setTrait('diligence', diligence);
    return workScore(subject);
  };
  assert.ok(editWithoutInertia(1) > editWithoutInertia(0));

  core.setNeed('comfort', 0.7);
  core.setNeed('social', 2);
  core.setTrait('sociability', 1);
  core.setPreference('work', -0.2);
  assert.equal(core.dialogueProfile.sociability, 1);
  assert.equal(core.debug(100, 100).needs.social, 1);
  assert.equal(core.debug(100, 100).needs.comfort, 0.7);
  const save = JSON.parse(JSON.stringify(core.serialize()));
  assert.ok(isCognitionSave(save));
  assert.equal(isCognitionSave({ ...save, traits: [0] }), false);
  const loaded = new CognitiveCore(slot);
  assert.equal(loaded.restore(save), true);
  assert.deepEqual(loaded.serialize(), save);
  assert.equal(workScore(loaded), workScore(core));

  loaded.satisfyNeeds();
  assert.ok(Object.values(loaded.debug(100, 100).needs).every((need) => need === 0));
  loaded.resetTraits();
  assert.deepEqual(loaded.traits, new CognitiveCore(slot).traits);
  assert.equal(loaded.serialize().traits, undefined);
  core.restore(baseline);
  assert.deepEqual(core.serialize(), baseline);
});
