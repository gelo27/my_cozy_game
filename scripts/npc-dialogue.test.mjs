import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { Vector3 } from 'three';
import { createServer } from 'vite';

let server, CrewSpeech, CognitiveCore, EventKind, DialogueEngine, Intent, Topic, dialogueText, restUtility, ukNameForm, ukWork, ukQuantity, ukSpeechText, t;
before(async () => {
  server = await createServer({
    configFile: false, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, watch: null, ws: false },
  });
  ({ CrewSpeech } = await server.ssrLoadModule('/src/npc/dialogue/CrewSpeech.ts'));
  ({ CognitiveCore } = await server.ssrLoadModule('/src/npc/cognition/CognitiveCore.ts'));
  ({ EventKind } = await server.ssrLoadModule('/src/npc/cognition/CognitiveMemory.ts'));
  ({ DialogueEngine, Intent, Topic, restUtility } = await server.ssrLoadModule('/src/npc/dialogue/DialogueEngine.ts'));
  ({ dialogueText } = await server.ssrLoadModule('/src/npc/dialogue/DialogueText.ts'));
  ({ ukNameForm, ukWork, ukQuantity, ukSpeechText } = await server.ssrLoadModule('/src/npc/dialogue/UkrainianMorphology.ts'));
  ({ t } = await server.ssrLoadModule('/src/i18n/i18n.ts'));
});
after(async () => server?.close());

for (const [id, file, score] of [
  ['uk_tin', 'ChyiaTin', 'chyiaTinScore'],
  ['uk_kyshenia', 'Kyshenia', 'kysheniaScore'],
]) test(`${id} keeps the accompaniment, sung vowels and subtitles in time`, async () => {
  const { NPC_SONGS } = await server.ssrLoadModule('/src/audio/voices/npcSongs.ts');
  const { bars, [score]: makeScore, lyrics } = await server.ssrLoadModule(`/src/audio/voices/physical/${file}.ts`);
  const { planUtterance } = await server.ssrLoadModule('/src/audio/voices/physical/articulatory/planner.ts');
  const song = makeScore();
  const lang = NPC_SONGS[id].lang;
  assert.equal(lang, 'uk');
  for (const [, ...notes] of bars) {
    assert.equal(notes.reduce((sum, note) => sum + Number(note.split(' ').at(-1)), 0), 4, notes.join(', '));
  }
  const normalize = line => line.toLowerCase().replaceAll('-', ' ').replace(/[^а-яіїєґ ]/gu, '').trim().replace(/ +/g, ' ');
  assert.deepEqual(song.text.split('\n').map(normalize), lyrics.map(normalize));
  const plan = planUtterance(song.text, { basePitch: 278, timbre: 1.24, speed: 1, expressiveness: 1.35,
    robotMode: false, chipmunkMode: true, oqBase: 0.58, breathiness: 1, nasalBias: 0 }, { lang, song });
  assert.deepEqual(plan.segs.filter(s => s.isVowel).map(s => s.songMidi),
    song.notes.filter(n => n.midi !== undefined).map(n => n.midi));
  assert.ok(song.notes.every(n => n.duration >= 0.34));
  assert.ok(plan.segs.filter(s => s.isVowel).every(s => s.dur >= 0.199));
  assert.ok(plan.curves.f0.every(Number.isFinite));
});

test('dialogue delivery follows the question, speaker and phrase boundaries', async () => {
  const { DialogueProsody } = await server.ssrLoadModule('/src/audio/voices/DialogueProsody.ts');
  const { planUtterance } = await server.ssrLoadModule('/src/audio/voices/physical/articulatory/planner.ts');
  const options = { basePitch: 278, timbre: 1.24, speed: 1, expressiveness: 1.35,
    robotMode: false, chipmunkMode: true, oqBase: 0.58, breathiness: 1, nasalBias: 0 };
  const act = { conversation: 1, id: 2, speaker: 1, replyTo: 1, intent: Intent.Answer, style: 'plain' };
  const speech = new DialogueProsody();
  const line = 'Завтра о десятій ранку.';
  function render(text, delivery, lang = 'uk') {
    const plan = planUtterance(lang === 'uk' ? ukSpeechText(text) : text, { ...options, speed: delivery.speed },
      { lang, dialogue: delivery, intent: delivery.intent, intonation: delivery.intonation });
    assert.ok(plan.curves.f0.every(Number.isFinite));
    return plan.segs;
  }
  function answer(question) {
    speech.prepare({ ...act, id: 1, speaker: 2, intent: Intent.AskTopic }, question);
    return render(line, speech.prepare(act, line)).find(s => s.isFocus)?.w.text;
  }
  assert.equal(answer('Коли зустрінемося?'), 'завтра');
  assert.equal(answer('О котрій зустрінемося?'), 'десятій');
  const delivery = speech.prepare(act, line);
  assert.notEqual(delivery.pitch, speech.prepare({ ...act, speaker: 3 }, line).pitch);
  assert.notEqual(delivery.speed, speech.prepare({ ...act, id: 3 }, line).speed);
  const question = 'А звідки така новина?';
  assert.equal(render(question, delivery)[0].phrase.wh, true);
  const long = 'Ми прийдемо сюди завтра о десятій ранку.';
  const longPlan = render(long, delivery);
  assert.ok(longPlan.some(s => s.type === 'gap' && s.dur > 0.05));
  assert.equal(longPlan.filter(s => s.isFocus).length, 1);
  const fishing = 'Закинемо вудки з цього берега?';
  const ask = render(fishing, speech.prepare({ ...act, intent: Intent.InviteFishing }, fishing));
  assert.equal(ask.find(s => s.isFocus)?.w.text, 'закинемо');
  assert.equal(ask.find(s => s.isFocus)?.li, 3);
  const decline = 'Може, іншим разом.';
  const refusal = speech.prepare({ ...act, intent: Intent.DeclineRest }, decline);
  assert.equal(refusal.intent, 'tender');
  assert.ok(render(decline, refusal).find(s => s.type === 'pause').dur > 0.25);
  const english = 'Would you like an apple?';
  const offer = speech.prepare({ ...act, intent: Intent.OfferApple }, english);
  assert.equal(render(english, offer, 'en').find(s => s.isFocus)?.w.text, 'apple');
});

test('Ukrainian dialogue stresses the correct vowel after phonetic conversion', async () => {
  const { textToSegments } = await server.ssrLoadModule('/src/audio/voices/physical/phonetics/ukrainian.ts');
  for (const marked of [
    'Петро́ працюва́в я́блуко заки́немо бе́рега пропущу́ збира́в руба́в де́рево',
    'зустрі́немося домо́вились зу́стрічі прийду́ хо́четься ви́бачте запам’ята́лося',
    'І́горю Тара́с Павло́ Наза́р Андрі́й Оста́п Степа́н',
  ].join(' ').split(' ')) {
    const plain = marked.replace('́', '');
    const vowels = textToSegments(ukSpeechText(plain)).filter(s => s.isVowel);
    const expected = marked.split('́')[0].match(/[аеєиіїоуюя]/giu).length - 1;
    assert.deepEqual(vowels.flatMap((s, i) => s.isStressed ? [i] : []), [expected], marked);
  }
});

function worker(slot, x, energy = 25) {
  const cognition = new CognitiveCore(slot);
  const trust = new Map();
  return {
    slot, cognition, position: new Vector3(x, 0, 0), energy, food: 80,
    active: true, asleep: false, blocked: false, rests: [], focus: null, hasSnack: false,
    get canOfferApple() { return this.hasSnack && this.food >= 40; },
    trustFor(other) { return (trust.get(other) ?? 0) / 100; },
    adjustTrust(other, delta) { trust.set(other, Math.max(-100, Math.min(100, (trust.get(other) ?? 0) + delta))); },
    giveAppleTo(recipient) {
      if (!this.canOfferApple || recipient.hasSnack || recipient.food >= 40) return false;
      this.hasSnack = false;
      recipient.hasSnack = true;
      return true;
    },
    get canTalkToWorker() { return this.active && !this.asleep; },
    getFeet() { return this.position.clone(); },
    canWitness() { return !this.blocked; },
    observeEvent(event) { cognition.observe(event); },
    setDialogueFocus(member) { this.focus = member; },
    canTakeDialogueBreak() { return this.active && !this.asleep && this.food >= 15; },
    takeDialogueBreak(partner) {
      assert.ok(this.canTakeDialogueBreak());
      this.rests.push(partner);
      this.active = false;
    },
  };
}

function sociableSource(x, energy = 25) {
  const slot = Array.from({ length: 30 }, (_, i) => i).find((i) => {
    const core = new CognitiveCore(i);
    const p = core.dialogueProfile;
    return p.sociability + p.socialNeed * 0.5 >= 0.48 && restUtility(p, energy) >= 0;
  });
  assert.ok(slot !== undefined);
  return worker(slot, x, energy);
}
const other = (source, offset = 1) => (source.slot + offset) % 30;
const actor = (source) => other(source, 7) + 1;
function witness(source, actorId) {
  source.observeEvent({
    kind: EventKind.Outcome, actor: actorId, action: 1, detail: 1,
    location: source.getFeet(), reward: 0.8, target: 0xdeadbeef,
  });
}

function makeRestEager(worker) {
  worker.cognition.setTrait('comfortSeeking', 1);
  worker.cognition.setTrait('sociability', 1);
  worker.cognition.setNeed('social', 1);
  return worker;
}

function ticks(engine, group, seconds = 22, presenter) {
  for (let i = 0; i < seconds; i++) engine.update(1, group, presenter);
}

test('three-worker exchange passes a report through local LOS and starts a shared action only after two decisions', () => {
  const source = makeRestEager(sociableSource(0));
  const listener = makeRestEager(worker(other(source), 2, 16));
  const third = worker(other(source, 2), 1);
  third.blocked = true;
  witness(source, actor(source));
  const engine = new DialogueEngine();
  engine.update(1, [source, third, listener]);
  assert.equal(engine.history[0].act.intent, Intent.Invite);
  assert.deepEqual(listener.rests, []);
  ticks(engine, [source, third, listener]);
  assert.ok(engine.history.some(({ act }) => act.intent === Intent.AcceptRest));
  assert.ok(engine.history.some(({ act }) => act.intent === Intent.Agreement));
  assert.deepEqual(source.rests, [listener.slot + 1]);
  assert.deepEqual(listener.rests, [source.slot + 1]);
  assert.deepEqual(third.rests, []);
  assert.equal(third.cognition.memory.counts.episodes, 0);
  const heard = listener.cognition.memory.recent()[0];
  assert.equal(heard.kind, EventKind.Report);
  assert.equal(heard.actor, actor(source));
  assert.equal(heard.source, source.slot + 1);
  assert.equal(heard.confidence, 150);
  assert.equal(heard.target, 0);
  assert.equal(heard.reward, 0);
  const restored = new CognitiveCore(listener.slot);
  assert.equal(restored.restore(JSON.parse(JSON.stringify(listener.cognition.serialize()))), true);
  assert.deepEqual(restored.memory.recent(), listener.cognition.memory.recent());
  assert.ok(restored.memory.knownFacts().some((fact) => fact.kind === EventKind.Report));
});

test('a report can be accepted while the proposed action is refused, even across repeated updates', () => {
  const source = makeRestEager(sociableSource(0));
  const listener = worker(other(source), 2, 100);
  witness(source, actor(source));
  assert.ok(restUtility(listener.cognition.dialogueProfile, listener.energy) < 0);
  const engine = new DialogueEngine();
  ticks(engine, [source, listener]);
  assert.ok(engine.history.some(({ act }) => act.intent === Intent.DeclineRest));
  assert.equal(listener.cognition.memory.recent().filter((entry) => entry.kind === EventKind.Report).length, 1);
  for (let i = 0; i < 100; i++) engine.update(1, [source, listener]);
  assert.equal(listener.cognition.memory.recent().filter((entry) => entry.kind === EventKind.Report).length, 1);
  assert.equal(source.rests.length + listener.rests.length, 0);
});

test('three admitted NPCs speak and hear independently while only consenting NPCs rest', () => {
  const source = makeRestEager(sociableSource(0, 18));
  const second = makeRestEager(worker(other(source), 1, 16));
  const third = worker(other(source, 2), 2, 100);
  const fourth = worker(other(source, 3), 2.5, 100);
  witness(source, actor(source));
  const engine = new DialogueEngine();
  ticks(engine, [source, second, third, fourth]);
  const timeline = engine.history.map(({ act }) => act).filter((act) => act.conversation === 1);
  assert.deepEqual(timeline[0].audience, [second.slot + 1, third.slot + 1]);
  const joins = timeline.filter((act) => act.intent === Intent.Agree);
  assert.deepEqual(joins.map((act) => act.speaker), [second.slot + 1, third.slot + 1]);
  assert.ok(joins.every((act) => act.replyTo === timeline[0].id));
  const refusals = timeline.filter((act) => act.intent === Intent.DeclineRest);
  assert.deepEqual(refusals.map((act) => act.speaker), [third.slot + 1]);
  assert.ok(second.cognition.memory.knownFacts().some((fact) => fact.kind === EventKind.Report));
  assert.ok(third.cognition.memory.knownFacts().some((fact) => fact.kind === EventKind.Report));
  assert.equal(fourth.cognition.memory.counts.episodes, 0);
  assert.deepEqual(source.rests, [second.slot + 1]);
  assert.deepEqual(second.rests, [source.slot + 1]);
  assert.deepEqual(third.rests, []);
  assert.ok(timeline.filter((act) => act.intent !== Intent.End).length <= 8);
});

test('an invitee can leave or refuse a conversation before a report is delivered', () => {
  const source = sociableSource(0);
  const leaving = worker(other(source), 2);
  const hungry = worker(other(source, 2), 1, 10);
  hungry.food = 0;
  witness(source, actor(source));
  const crew = [source, leaving, hungry];
  const engine = new DialogueEngine();
  engine.update(1, crew);
  leaving.position.x = 8;
  ticks(engine, crew, 10);
  assert.ok(engine.history.some(({ act }) => act.intent === Intent.Decline && act.speaker === hungry.slot + 1));
  assert.ok(engine.history.some(({ act }) => act.intent === Intent.End));
  for (const worker of [leaving, hungry]) {
    assert.equal(worker.cognition.memory.counts.episodes, 0);
    assert.equal(worker.focus, null);
  }
});

test('two nearby crews run independently and a player conversation releases only the participating crew', () => {
  const first = makeRestEager(sociableSource(0));
  const firstPeer = worker(other(first), 1);
  const second = makeRestEager(worker(other(first, 10), 10));
  const secondPeer = worker(other(first, 11), 11);
  const workers = [first, firstPeer, second, secondPeer];
  const engine = new DialogueEngine();
  engine.update(1, workers);
  engine.update(1, workers);
  assert.equal(engine.crewCount, 2);
  assert.equal(first.focus, firstPeer);
  assert.equal(second.focus, secondPeer);
  engine.start(first);
  assert.equal(engine.crewCount, 1);
  assert.equal(first.focus, null);
  assert.equal(firstPeer.focus, null);
  assert.equal(secondPeer.focus, second);
  assert.ok(engine.history.some(({ result }) => result === 'player interrupted'));
  engine.clear();
  assert.equal(engine.crewCount, 0);
  assert.equal(second.focus, null);
  assert.equal(secondPeer.focus, null);
});

test('player dialogue branches on local evidence, validates replies once, and closes on timeout or removed NPC', () => {
  const source = sociableSource(0);
  const unknowing = worker(other(source), 10, 100);
  const engine = new DialogueEngine();
  assert.equal(engine.start(unknowing).act.intent, Intent.Status);
  assert.equal(engine.choose(unknowing, engine.playerView.act.id, Intent.AskSource), null);

  witness(source, actor(source));
  const start = engine.start(source);
  assert.equal(start.act.intent, Intent.Report);
  const reply = engine.choose(source, start.act.id, Intent.AskSource);
  assert.equal(reply.act.intent, Intent.ExplainSource);
  assert.match(dialogueText(reply.act, 'uk', () => undefined), /на моїх очах/);
  assert.equal(engine.choose(source, start.act.id, Intent.AskSource), null);
  const agreement = engine.choose(source, reply.act.id, Intent.OfferRest);
  assert.equal(agreement.act.intent, Intent.AcceptRest);
  assert.deepEqual(source.rests, [0]);
  assert.equal(engine.choose(source, reply.act.id, Intent.OfferRest), null);
  engine.update(26, [source]);
  assert.equal(engine.playerView, null);
  engine.start(unknowing);
  engine.update(0.016, [source]);
  assert.equal(engine.playerView, null);
});

test('deterministic semantic trace is independent of whether there is a presenter', () => {
  const run = (present) => {
    const source = sociableSource(0);
    const listener = worker(other(source), 2);
    witness(source, actor(source));
    const engine = new DialogueEngine();
    const speech = [];
    for (let i = 0; i < 100; i++) engine.update(1, [source, listener], present ? (act) => speech.push(act) : undefined);
    return { history: engine.history, memory: listener.cognition.serialize(), speech };
  };
  const foreground = run(true);
  const background = run(false);
  assert.ok(foreground.speech.length > 1);
  assert.equal(background.speech.length, 0);
  assert.deepEqual(foreground.history, background.history);
  assert.deepEqual(foreground.memory, background.memory);
});

test('all registered dialogue intents render a nonempty bilingual frame', () => {
  const intents = Object.values(Intent).filter((value) => typeof value === 'number');
  assert.equal(intents.length, 68);
  for (const intent of intents) {
    const act = { version: 1, conversation: 1, id: 1, replyTo: 0, speaker: 1, listener: 2,
      intent, topic: Topic.Work, style: 'warm', evidence: { actor: 3, detail: 1, minute: 0, source: 1, confidence: 255 } };
    for (const lang of ['uk', 'en']) assert.ok(dialogueText(act, lang, () => undefined).trim(), `${Intent[intent]} ${lang}`);
  }
});

test('Ukrainian frames use gender agreement and preserve the distinction between direct observation and hearsay', () => {
  const source = sociableSource(0);
  const workerA = (id) => id === 1 ? 'Петро' : id === 2 ? 'Оксана' : undefined;
  const engine = new DialogueEngine();
  witness(source, 2);
  const report = engine.start(source).act;
  assert.match(dialogueText({ ...report, speaker: 3 }, 'uk', workerA), /Оксана поливала/);
  const uncertain = { ...report, phrasing: 0, speaker: 3, evidence: { ...report.evidence, actor: 1, source: 2, confidence: 150 } };
  assert.equal(dialogueText(uncertain, 'uk', workerA), 'Кажуть, Петро поливав грядки.');
  assert.equal(dialogueText({ ...uncertain, phrasing: 1 }, 'uk', workerA), 'За словами Оксани, Петро поливав грядки.');
  assert.equal(dialogueText({ ...uncertain, phrasing: 2 }, 'uk', workerA), 'Як мені переказали, Петро поливав грядки.');
  assert.equal(dialogueText({ ...uncertain, intent: Intent.ExplainSource }, 'uk', workerA), 'За словами Оксани.');
  assert.equal(dialogueText({ ...uncertain, evidence: { ...uncertain.evidence, actor: 25 } }, 'uk', workerA),
    'Кажуть, на фермі поливали грядки.');
});


test('Ukrainian work phrases, names and time expressions use grammatical forms without guessing names', () => {
  for (let slot = 0; slot < 30; slot++) {
    const name = t(`worker.name${slot}`, undefined, 'uk');
    for (const grammaticalCase of ['nominative', 'genitive', 'dative', 'accusative', 'instrumental', 'locative', 'vocative']) {
      assert.ok(ukNameForm(name, grammaticalCase), `${name}: ${grammaticalCase}`);
    }
  }
  assert.equal(ukNameForm('Андрій', 'vocative'), 'Андрію');
  assert.equal(ukNameForm('Надія', 'instrumental'), 'Надією');
  assert.equal(ukNameForm('constructor', 'vocative'), undefined);
  assert.equal(ukNameForm('Джо', 'genitive'), undefined);
  assert.equal(ukWork(2, { gender: 'feminine' }), 'збирала врожай');
  assert.equal(ukWork(3, { person: 2, tense: 'present', plural: true }), 'сієте');
  assert.equal(ukWork(5, { person: 1, tense: 'future', plural: true, negated: true }), 'не будемо добувати камінь');
  assert.deepEqual([1, 2, 5, 11, 24].map((n) => ukQuantity(n, 'day')), ['1 день', '2 дні', '5 днів', '11 днів', '24 дні']);
  const act = { intent: Intent.Greeting, speaker: 1, listener: 2, style: 'warm' };
  const plain = dialogueText(act, 'uk', () => 'Надія');
  assert.equal(plain, 'Надіє, вітаю! Як тобі цей день?');
  assert.equal(ukSpeechText(plain), 'Наді́є, вітаю! Як тобі цей день?');
  assert.equal(ukSpeechText('constructor'), 'constructor');
  assert.equal(ukSpeechText('Нудьгувати ніколи. Мені до душі.'), 'Нудьгувати ні́коли. Мені до душі́.');
  assert.equal(ukSpeechText('Я ніколи не кажу.'), 'Я ніколи не кажу.');
  assert.equal(dialogueText({ ...act, intent: Intent.Status, status: 'working' }, 'uk', () => 'Надія'),
    'Маю справу на фермі, але готова трохи поговорити.');
  assert.equal(dialogueText({ ...act, audience: [2, 3] }, 'uk', () => 'Надія'), 'Привіт! Як вам цей день?');
  assert.equal(dialogueText({ ...act, intent: Intent.Report, evidence: { actor: 1, detail: 1 } }, 'uk', () => 'Джо'),
    'Це моя робота. Нещодавно довелося поливати грядки.');
});

test('a future meeting is recorded after a vote without starting an immediate break', () => {
  const a = worker(0, 0, 100);
  const b = worker(1, 2, 100);
  for (const npc of [a, b]) {
    npc.cognition.setTrait('sociability', 1);
    npc.cognition.setTrait('comfortSeeking', 0);
    npc.cognition.setTrait('playfulness', 0);
    npc.cognition.setNeed('social', 0.5);
  }
  const due = 1440 + 600;
  const scheduled = [];
  const engine = new DialogueEngine({
    when: () => due,
    available: () => true,
    accept: (members, minute) => {
      assert.ok(engine.history.some(({ act }) => act.intent === Intent.AcceptRest && act.due === minute));
      assert.equal(engine.history.some(({ act }) => act.intent === Intent.Agreement), false);
      scheduled.push({ slots: members.map(({ slot }) => slot).sort(), minute });
      return true;
    },
  });
  ticks(engine, [a, b], 23);
  assert.deepEqual(scheduled, [{ slots: [0, 1], minute: due }]);
  assert.deepEqual(a.rests, []);
  assert.deepEqual(b.rests, []);
  const agreement = engine.history.find(({ act }) => act.intent === Intent.Agreement).act;
  assert.equal(agreement.due, due);
  assert.match(dialogueText(agreement, 'uk', () => undefined, 0), /завтра о десятій ранку/);
  assert.match(dialogueText(agreement, 'en', () => undefined, 1), /today at 10:00/);

  const unavailable = new DialogueEngine({ when: () => due, available: () => true, accept: () => false });
  ticks(unavailable, [a, b], 23);
  assert.ok(unavailable.history.some(({ act }) => act.intent === Intent.AcceptRest));
  assert.equal(unavailable.history.some(({ act }) => act.intent === Intent.Agreement), false);
});


test('previous commitments can prompt a bounded reminder in a later conversation', () => {
  const a = worker(0, 0, 100);
  const b = worker(1, 2, 100);
  a.cognition.setTrait('sociability', 1);
  b.cognition.setTrait('sociability', 1);
  const due = 1440 + 600;
  const engine = new DialogueEngine({
    when: () => due,
    available: () => false,
    accept: () => assert.fail('remembering is not creating a new commitment'),
    reminder: (speaker, audience) => {
      assert.equal(audience.length, 1);
      assert.notEqual(speaker, audience[0]);
      return { id: 1, due };
    },
  });
  ticks(engine, [a, b], 65);
  const reminders = engine.history.filter(({ act }) => act.intent === Intent.Remind);
  assert.equal(reminders.length, 1);
  assert.equal(reminders[0].act.due, due);
  assert.deepEqual(a.rests, []);
  assert.deepEqual(b.rests, []);
});


function friendlyPair() {
  const pair = [worker(0, 0, 100), worker(1, 2, 100)];
  for (const member of pair) {
    member.cognition.setTrait('sociability', 1);
    member.cognition.setTrait('comfortSeeking', 0);
    member.cognition.setTrait('openness', 1);
    member.cognition.setNeed('social', 0.5);
  }
  return pair;
}

test('a fishing invitation is voted on, revalidated and committed only with fishable water', () => {
  const members = friendlyPair();
  let water = true;
  const commits = [];
  const engine = new DialogueEngine({
    available: () => true, when: () => undefined, accept: () => false,
    cast: (member) => water ? member.getFeet().add(new Vector3(0, 0, 4)) : undefined,
    fish: (participants, casts) => {
      assert.ok(engine.history.some(({ act }) => act.intent === Intent.AcceptFishing));
      commits.push(participants.map(({ slot }, i) => [slot, casts[i].z]));
      return true;
    },
  });
  ticks(engine, members, 23);
  assert.deepEqual(commits, [[[1, 4], [0, 4]]]);
  assert.ok(engine.history.some(({ act }) => act.intent === Intent.FishingAgreement));
  assert.ok(members.every((member) => member.rests.length === 0));

  const cancelled = new DialogueEngine({
    available: () => true, when: () => undefined, accept: () => false,
    cast: (member) => water ? member.getFeet().add(new Vector3(0, 0, 4)) : undefined,
    fish: () => assert.fail('the spot dried up before the group committed'),
  });
  ticks(cancelled, members, 23, (act) => { if (act.intent === Intent.AcceptFishing) water = false; });
  assert.ok(cancelled.history.some(({ act }) => act.intent === Intent.InviteFishing));
  assert.ok(!cancelled.history.some(({ act }) => act.intent === Intent.FishingAgreement));
});

test('an apple offer transfers one owned item after consent and can fail without thanking for it', () => {
  const [donor, recipient] = friendlyPair();
  donor.hasSnack = true;
  recipient.food = 25;
  const engine = new DialogueEngine();
  ticks(engine, [donor, recipient], 23, (act) => {
    if (act.intent === Intent.OfferApple) assert.deepEqual([donor.hasSnack, recipient.hasSnack], [true, false]);
  });
  assert.ok(engine.history.some(({ act }) => act.intent === Intent.TakeApple));
  assert.deepEqual([donor.hasSnack, recipient.hasSnack], [false, true]);
  assert.equal(recipient.trustFor(donor.slot), 0.06);

  donor.hasSnack = true;
  recipient.hasSnack = false;
  const interrupted = new DialogueEngine();
  ticks(interrupted, [donor, recipient], 23, (act) => {
    if (act.intent === Intent.OfferApple) donor.hasSnack = false;
  });
  assert.ok(interrupted.history.some(({ act }) => act.intent === Intent.DeclineApple));
  assert.equal(recipient.hasSnack, false);
  assert.equal(recipient.trustFor(donor.slot), 0.06);
});

test('rejected teasing lowers directional trust and an accepted apology only partially repairs it', () => {
  const [target, teaser] = friendlyPair();
  target.cognition.setTrait('confidence', 1);
  teaser.cognition.setTrait('confidence', 0);
  teaser.cognition.setTrait('playfulness', 1);
  witness(target, target.slot + 1);
  const engine = new DialogueEngine();
  const changes = [];
  ticks(engine, [target, teaser], 23, (act) => {
    if ([Intent.Tease, Intent.Disagree, Intent.Apologize, Intent.Forgive].includes(act.intent)) {
      changes.push([Intent[act.intent], target.trustFor(teaser.slot)]);
    }
  });
  assert.deepEqual(changes, [['Tease', 0], ['Disagree', -0.16], ['Apologize', -0.16], ['Forgive', -0.08]]);
  assert.equal(teaser.trustFor(target.slot), 0);

  const [hurt, jokester] = friendlyPair();
  hurt.adjustTrust(jokester.slot, -89);
  hurt.cognition.setTrait('confidence', 1);
  jokester.cognition.setTrait('confidence', 0);
  jokester.cognition.setTrait('playfulness', 1);
  witness(hurt, hurt.slot + 1);
  const refused = new DialogueEngine();
  ticks(refused, [hurt, jokester], 23);
  assert.ok(refused.history.some(({ act }) => act.intent === Intent.Decline && act.replyToIntent === Intent.Apologize));
  assert.equal(hurt.trustFor(jokester.slot), -1);
});

test('curated wording varies without changing the speech act', () => {
  const act = { intent: Intent.FishingAgreement, speaker: 1, listener: 2, style: 'warm' };
  for (const language of ['uk', 'en']) {
    const phrases = [0, 1, 2].map((phrasing) => dialogueText({ ...act, phrasing }, language, () => undefined));
    assert.equal(new Set(phrases).size, 3);
    assert.ok(phrases.every((text) => text.length < 90));
  }
  const [a, b] = friendlyPair();
  const engine = new DialogueEngine();
  const openings = [];
  ticks(engine, [a, b], 120, (act) => {
    if (act.intent === Intent.Invite && act.speaker === a.slot + 1) openings.push(act.phrasing);
  });
  assert.ok(openings.length >= 2);
  assert.notEqual(openings[0], openings[1]);
});


test('30 workers keep group and memory budgets over 240 simulated game days', () => {
  const workers = Array.from({ length: 30 }, (_, index) => {
    const member = worker(index, Math.floor(index / 3) * 10 + index % 3, 100);
    member.cognition.setTrait('sociability', 1);
    member.cognition.setTrait('comfortSeeking', 0);
    return member;
  });
  const engine = new DialogueEngine();
  let spoken = 0;
  const days = 240;
  for (let hour = 0; hour < days * 24; hour++) {
    for (const npc of workers) npc.cognition.advance(1, 'leisure');
    witness(workers[hour % workers.length], (hour + 7) % workers.length + 1);
    for (let turn = 0; turn < 8; turn++) engine.update(3, workers, () => { spoken++; });
    assert.ok(engine.crewCount <= 2);
    assert.ok(engine.crewMembers <= 6);
    assert.ok(engine.history.length <= 48);
  }
  assert.ok(spoken > 5000);
  for (const npc of workers) {
    assert.ok(npc.cognition.memory.counts.episodes <= 1024);
    assert.ok(npc.cognition.memory.counts.facts <= 256);
  }
});


test('audible turns wait for the current line and a different crew waits through the gap', () => {
  const speech = new CrewSpeech();
  const played = [];
  let state = 'active';
  const update = (dt, ready) => speech.update(dt, ready, () => state, (line) => { played.push(line); return true; });
  speech.offer(1, 'invitation', true, true);
  update(0, true);
  speech.offer(1, 'reply', false, false);
  speech.offer(2, 'other crew', true, true);
  update(3, false);
  assert.deepEqual(played, ['invitation']);
  state = 'finished';
  update(0, true);
  assert.deepEqual(played, ['invitation', 'reply']);
  update(2, false);
  assert.equal(speech.reserved, true);
  update(0, true);
  speech.offer(2, 'too early', true, true);
  update(2, true);
  assert.equal(speech.reserved, true);
  update(0.5, true);
  speech.offer(2, 'middle of a muted conversation', false, true);
  update(0, true);
  assert.equal(speech.reserved, false);
  state = 'active';
  speech.offer(3, 'fresh invitation', true, true);
  update(0, true);
  assert.deepEqual(played, ['invitation', 'reply', 'fresh invitation']);
});

test('an interrupted crew discards queued replies but keeps the slot until the current line finishes', () => {
  const speech = new CrewSpeech();
  const played = [];
  let state = 'active';
  const update = (dt, ready) => speech.update(dt, ready, () => state, (line) => { played.push(line); return true; });
  speech.offer(1, 'already playing', true, true);
  update(0, true);
  speech.offer(1, 'stale reply', false, false);
  state = 'interrupted';
  update(1, false);
  speech.offer(2, 'incoming', true, true);
  assert.equal(speech.reserved, true);
  update(1, true);
  assert.deepEqual(played, ['already playing']);
  assert.equal(speech.reserved, true);
  update(3, true);
  assert.equal(speech.reserved, false);
});

test('an interrupted pair waits after leaving the crew even when its entrance cooldown already elapsed', () => {
  const [a, b] = friendlyPair();
  const engine = new DialogueEngine();
  engine.update(1, [a, b]);
  const first = engine.history[0].act.conversation;
  engine.update(25, [a, b]);
  b.blocked = true;
  engine.update(3, [a, b]);
  assert.equal(engine.crewPlaybackState(first), 'interrupted');
  assert.equal(engine.crewCount, 0);
  b.blocked = false;
  ticks(engine, [a, b], 22);
  assert.equal(engine.crewCount, 0);
  ticks(engine, [a, b], 4);
  assert.equal(engine.crewCount, 1);
});


test('speech preferences and an unfinished apology survive reload and close once in private', () => {
  const [a, b] = friendlyPair();
  const before = a.cognition.speechProfile;
  a.cognition.offended(b.slot);
  b.adjustTrust(a.slot, -16);
  assert.ok(a.cognition.speechProfile.polite >= before.polite);
  const previous = a.cognition.nextPhrasing(Intent.Invite);
  const data = JSON.parse(JSON.stringify(a.cognition.serialize()));
  const reloaded = new CognitiveCore(a.slot);
  assert.equal(reloaded.restore(data), true);
  assert.deepEqual(reloaded.speechProfile, a.cognition.speechProfile);
  assert.notEqual(reloaded.nextPhrasing(Intent.Invite), previous);
  assert.equal(reloaded.restore({ ...data, speech: { ...data.speech, variants: [[1, 99]] } }), false);
  a.cognition = reloaded;
  const engine = new DialogueEngine();
  ticks(engine, [a, b], 22);
  const apology = engine.history.find(({ act }) => act.reconciliation)?.act;
  assert.ok(apology);
  assert.equal(apology.listener, b.slot + 1);
  assert.match(dialogueText(apology, 'uk', () => 'Оксана'), /Оксано, пробач за той жарт/);
  assert.equal(b.trustFor(a.slot), -0.08);
  assert.equal(a.cognition.owesApology(b.slot), false);
  ticks(engine, [a, b], 60);
  assert.equal(b.trustFor(a.slot), -0.08);
  assert.equal(reloaded.restore({ ...data, speech: undefined }), true);
  assert.equal(reloaded.owesApology(b.slot), false);
});

test('a declined apology leaves space before the next private attempt', () => {
  const [a, b] = friendlyPair();
  a.cognition.offended(b.slot);
  b.adjustTrust(a.slot, -100);
  ticks(new DialogueEngine(), [a, b], 22);
  assert.equal(a.cognition.owesApology(b.slot), true);
  assert.equal(a.cognition.canReconcile(b.slot), false);
  const loaded = new CognitiveCore(a.slot);
  assert.ok(loaded.restore(a.cognition.serialize()));
  loaded.advance(5, 'leisure');
  assert.equal(loaded.canReconcile(b.slot), false);
  loaded.advance(1, 'leisure');
  assert.equal(loaded.canReconcile(b.slot), true);
});

test('grammatical composition responds to personality and preserves the subject and source', () => {
  const names = (id) => ['Петро', 'Марта', 'Надія'][id - 1];
  const brief = { direct: 1, polite: 0, talkative: 0, favorite: 0, expressive: 0, humor: 0 };
  const chatty = { ...brief, direct: 0, talkative: 1, polite: 1, expressive: 1 };
  const act = { speaker: 1, listener: 3, intent: Intent.Report, phrasing: 1, voice: brief,
    evidence: { actor: 2, source: 1, detail: 2, confidence: 255 } };
  assert.equal(dialogueText(act, 'uk', names), 'Марта збирала врожай.');
  assert.equal(dialogueText({ ...act, voice: chatty }, 'uk', names), 'До речі, нещодавно Марта збирала врожай.');
  assert.equal(dialogueText({ ...act, intent: Intent.AskTopic, voice: chatty }, 'uk', names),
    'Надіє, підкажи, будь ласка, що нового на фермі?');
  assert.equal(dialogueText({ ...act, intent: Intent.RequestHelp, voice: chatty, audience: [2, 3] }, 'uk', names),
    'Підкажіть, будь ласка, що тут уже встигли зробити?');
});

test('agreement outcomes affect trust only once and only for participants who observed them', async () => {
  const { AgreementBook } = await server.ssrLoadModule('/src/npc/dialogue/AgreementBook.ts');
  const [a, b] = friendlyPair();
  const book = new AgreementBook();
  for (const w of [a, b]) {
    w.goToRestMeeting = () => {};
    w.cancelMeeting = () => {};
    w.readyForRestMeeting = () => true;
    w.takeDialogueBreak = () => {};
  }
  assert.ok(book.schedule([a, b], 10, 0));
  book.advance(10, [a, b]);
  book.complete(1, a, [a, b]);
  assert.equal(a.trustFor(b.slot), 0);
  book.restore(JSON.parse(JSON.stringify(book.serialize())));
  book.complete(1, b, [a, b]);
  book.complete(1, b, [a, b]);
  assert.equal(a.trustFor(b.slot), 0.04);
  assert.equal(b.trustFor(a.slot), 0.04);
  assert.ok(book.schedule([a, b], 20, 10));
  b.readyForRestMeeting = () => false;
  book.advance(20, [a, b]);
  book.advance(201, [a, b]);
  book.advance(202, [a, b]);
  assert.equal(a.trustFor(b.slot), -0.01);
  assert.equal(b.trustFor(a.slot), 0.04);
});


function visitingWorker(slot = 0) {
  const visitor = worker(slot, 5, 85);
  visitor.canVisitPlayer = true;
  visitor.approachPlayer = (feet) => { visitor.destination = feet?.clone() ?? null; };
  visitor.role = 'plant';
  visitor.setRole = (role) => { visitor.role = role; };
  visitor.acceptPlayerApple = () => { visitor.food += 24; };
  return visitor;
}

test('a visitor speaks once on arrival, waits for the player and respects dismissal and sight', () => {
  const visitor = visitingWorker();
  const engine = new DialogueEngine();
  const player = new Vector3(0, 0.75, 0);
  const calls = [];
  const update = (seconds) => {
    engine.update(seconds, [visitor]);
    engine.updateVisits([visitor], player, true, true, (act) => calls.push(act));
  };
  witness(visitor, 4);
  visitor.blocked = true;
  update(6);
  assert.equal(engine.approaching, false);
  visitor.blocked = false;
  update(1);
  assert.equal(engine.approaching, true);
  assert.equal(engine.visitor, null);
  assert.equal(calls.length, 0);
  visitor.position.x = 1.5;
  update(1);
  update(1);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].intent, Intent.Report);
  assert.equal(engine.playerView, null);
  assert.equal(engine.visitor, visitor);
  const first = engine.start(visitor);
  assert.equal(first.act.id, calls[0].id);
  assert.equal(visitor.destination, null);
  const later = engine.choose(visitor, first.act.id, Intent.PlayerLater);
  assert.deepEqual(later.choices, [Intent.End]);
  engine.close();
  engine.clear();
  update(60);
  assert.equal(engine.approaching, false);
  assert.equal(calls.length, 1);
});

test('a player can discuss plans, wishes, friendships, memories, and change work without replaying a stale choice', () => {
  const npc = visitingWorker();
  const friend = worker(1, 4);
  npc.adjustTrust(friend.slot, 15);
  npc.cognition.setTrait('openness', 1);
  const engine = new DialogueEngine(undefined, {
    acquaintances: () => [npc, friend], plan: () => ({ due: 2040, fishing: false }), takeApple: () => false,
  });
  let view = engine.start(npc);
  const choose = (intent) => {
    assert.ok(view.choices.includes(intent), Intent[intent]);
    assert.ok(view.choices.length <= 5);
    view = engine.choose(npc, view.act.id, intent);
    return view.act;
  };
  choose(Intent.PlayerTopics);
  assert.equal(choose(Intent.PlayerFriends).person, 2);
  assert.equal(choose(Intent.PlayerMemory).intent, Intent.Answer);
  choose(Intent.PlayerTopics);
  assert.equal(choose(Intent.PlayerPlans).due, 2040);
  assert.ok(choose(Intent.PlayerWish).plan);
  choose(Intent.WorkQuestion);
  const previous = view.act.id;
  assert.equal(choose(Intent.SetHarvest).intent, Intent.HarvestAccepted);
  assert.equal(npc.role, 'harvest');
  assert.equal(engine.choose(npc, previous, Intent.SetHarvest), null);
});

test('food requests, inventory checks, promises and trust round-trip across a player session', () => {
  const npc = visitingWorker();
  npc.position.x = 1;
  npc.food = 18;
  npc.needsFoodHelp = true;
  let apples = 0;
  const engine = new DialogueEngine(undefined, {
    acquaintances: () => [], plan: () => undefined, takeApple: () => {
      if (!apples) return false;
      apples--;
      return true;
    },
  });
  engine.update(6, [npc]);
  engine.updateVisits([npc], new Vector3(0, 0.75, 0), true, true, () => {});
  let view = engine.start(npc);
  assert.equal(view.act.intent, Intent.FoodRequest);
  view = engine.choose(npc, view.act.id, Intent.GiveApple);
  assert.equal(view.act.intent, Intent.AppleMissing);
  assert.equal(npc.food, 18);
  view = engine.choose(npc, view.act.id, Intent.PromiseApple);
  assert.equal(view.act.intent, Intent.PromiseNoted);
  const saved = JSON.parse(JSON.stringify(npc.cognition.serialize()));
  engine.clear();
  npc.cognition = new CognitiveCore(0);
  assert.equal(npc.cognition.restore(saved), true);
  assert.equal(npc.cognition.player.promise, 180);
  assert.equal(npc.cognition.restore({ ...saved, player: { ...saved.player, trust: 101 } }), false);
  apples = 2;
  view = engine.start(npc);
  const previous = view.act.id;
  assert.equal(engine.choose(npc, previous, Intent.GiveApple).act.intent, Intent.AppleThanks);
  assert.equal(engine.choose(npc, previous, Intent.GiveApple), null);
  assert.equal(npc.food, 42);
  assert.equal(apples, 1);
  assert.equal(npc.cognition.player.trust, 8);
  assert.equal(npc.cognition.player.promise, 0);
});

test('seed warning requires a personal observation and expires if ignored', () => {
  const npc = visitingWorker();
  npc.position.x = 1;
  npc.board = { seedsPerField: 3 };
  npc.cognition.setTrait('sociability', 0);
  const engine = new DialogueEngine();
  const player = new Vector3(0, 0.75, 0);
  const lines = [];
  const tick = (dt) => {
    engine.update(dt, [npc]);
    engine.updateVisits([npc], player, true, true, (act) => lines.push(act));
  };
  tick(6);
  assert.equal(lines.length, 0);
  npc.cognition.player.seeds = 180;
  tick(1);
  assert.equal(lines[0].intent, Intent.SeedWarning);
  tick(15);
  assert.equal(engine.visitor, null);
  assert.equal(npc.destination, null);
  assert.equal(npc.cognition.player.seeds, 0);
});


test('a fishing companion waits for the player cast, rechecks the bank and times out safely', () => {
  const visitor = visitingWorker();
  visitor.position.x = 1;
  visitor.getPosition = () => visitor.getFeet().setY(0.75);
  visitor.cognition.setTrait('openness', 1);
  const player = new Vector3(0, 0.75, 0);
  const trips = [];
  visitor.startFishingTrip = (id, cast) => trips.push([id, cast.z]);
  let water = true;
  const create = () => {
    const engine = new DialogueEngine({
      available: () => true, when: () => undefined, accept: () => false,
      cast: () => water ? new Vector3(1, 0, 4) : undefined,
    }, { takeApple: () => false, acquaintances: () => [], plan: () => undefined, canFish: () => true });
    visitor.cognition.player.next = 0;
    engine.update(6, [visitor]);
    engine.updateVisits([visitor], player, true, true, () => {});
    const view = engine.start(visitor);
    assert.equal(view.act.intent, Intent.InviteFishing);
    assert.equal(engine.choose(visitor, view.act.id, Intent.AcceptFishing).act.intent, Intent.FishingReady);
    engine.close();
    return engine;
  };
  const first = create();
  assert.equal(trips.length, 0);
  assert.equal(first.playerCast(player, () => undefined), true);
  assert.equal(first.playerCast(player, () => undefined), false);
  assert.deepEqual(trips, [[null, 4]]);
  const second = create();
  water = false;
  assert.equal(second.playerCast(player, () => undefined), false);
  const third = create();
  third.update(36, [visitor]);
  third.updateVisits([visitor], player, true, true, () => {});
  assert.equal(third.waitingToFish, null);
  assert.equal(visitor.destination, null);
  assert.equal(trips.length, 1);
});
