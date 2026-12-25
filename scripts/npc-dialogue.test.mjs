import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { gunzipSync } from 'node:zlib';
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

test('trio gathers behind the lead, releases blocked singers and cancels cleanly', async () => {
  const { SongGroup } = await server.ssrLoadModule('/src/npc/SongGroup.ts');
  const worker = x => ({
    canJoinSong: true, getFeet: () => new Vector3(x, 0, 0),
    joinSong(song, spot) { this.singing = song; this.spot = spot; },
    leaveSong() { this.singing = null; },
  });
  const [lead, left, right, far, busy] = [0, -2, 3, 8, 1].map(worker);
  busy.canJoinSong = false;
  const crew = [lead, busy, far, right, left];
  const player = new Vector3(0, 1, 2);
  const group = new SongGroup(lead, 'uk_ieva');
  const ready = group.gather(crew, player);
  assert.ok(left.spot.x < 0 && right.spot.x > 0 && left.spot.z < 0 && right.spot.z < 0);
  assert.ok(!busy.singing && !far.singing);
  right.inSongPosition = true;
  group.update(1);
  assert.ok(left.singing);
  group.update(4);
  assert.deepEqual(await ready, [null, right]);
  assert.ok(!left.singing);
  group.stop();
  assert.ok(!lead.singing && !right.singing);
  const next = new SongGroup(lead, 'uk_ieva');
  const waiting = next.gather(crew, player);
  next.stop();
  assert.deepEqual(await waiting, []);
  assert.ok(crew.every(w => !w.singing));
  left.inSongPosition = true;
  const full = new SongGroup(lead, 'uk_ieva');
  const together = full.gather(crew, player);
  full.update(0.016);
  assert.deepEqual(await together, [left, right]);
  full.stop();
  // The girl's part goes to the nearest girl, wherever she stands.
  const { rosterGender } = await server.ssrLoadModule('/src/audio/voices/CharacterVoice.ts');
  const slots = [0, 1, 2, 3, 4, 5, 6, 7], girl = slots.find(s => rosterGender(s + 1) === 'feminine'), boy = slots.find(s => rosterGender(s + 1) === 'masculine');
  left.slot = right.slot = boy;
  far.slot = girl;
  const roles = new SongGroup(lead, 'uk_pidmanula');
  roles.gather(crew, player);
  assert.deepEqual(roles.backing, [far]);
  roles.stop();
});

test('singers follow note timing, group fast syllables and settle during rests', async () => {
  const { singingGestures, singingPoseAt } = await server.ssrLoadModule('/src/audio/voices/SingingExpression.ts');
  const notes = [
    { midi: 65, duration: 0.2 }, { midi: 66, duration: 0.3 },
    { midi: 72, duration: 1 }, { duration: 3 }, { midi: 64, duration: 0.8 },
  ];
  const gestures = singingGestures({ notes }, 0.5);
  let time = 0;
  const sample = singingPoseAt({ face: [], gestures }, () => time);
  assert.equal(sample().sway, 0);
  time = 0.72;
  const first = { ...sample() };
  assert.ok(first.sway > 0);
  time = 0.97;
  assert.ok(sample().nod > 0.8);
  time = 1.22;
  assert.ok(sample().sway < 0 && sample().open > first.open);
  time = 4;
  assert.equal(sample().open, 0);
  assert.equal(sample().sway, 0);
  time = 5.22;
  assert.ok(sample().sway > 0);
  time = 6;
  assert.equal(sample().sway, 0);
  assert.equal(sample().open, 0);
});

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

test('Pam pam staggers three voices and sustains closed-mouth humming in time', async () => {
  const { pamPamScore, lyrics } = await server.ssrLoadModule('/src/audio/voices/physical/PamPam.ts');
  const { planUtterance } = await server.ssrLoadModule('/src/audio/voices/physical/articulatory/planner.ts');
  const lead = pamPamScore();
  const pulse = 30 / 92;
  const duration = lead.notes.reduce((seconds, note) => seconds + note.duration, 0);
  assert.ok(duration > 60 && duration < 65);
  assert.deepEqual(pamPamScore().text.split('\n'), lyrics.map(line => line.toLowerCase().replaceAll('-', ' ')));
  for (const part of [0, 1, 2]) {
    const song = pamPamScore(part);
    const plan = planUtterance(song.text, { basePitch: 278, timbre: 1.24, speed: 1, expressiveness: 1.35,
      robotMode: false, chipmunkMode: true, oqBase: 0.58, breathiness: 1, nasalBias: 0 }, { lang: 'uk', song });
    const first = plan.segs.find(s => s.type !== 'pause');
    assert.ok(Math.abs(first.t0 - plan.segs[0].t0 - (part * 3 + (part === 1 ? 0.08 : 0)) * pulse) < 0.001);
    assert.ok(Math.abs(plan.segs.at(-1).t1 - plan.segs[0].t0 - duration) < 0.001);
    assert.ok(plan.segs.some(s => s.key === 'м' && s.dur >= 2 * pulse));
    assert.ok(plan.curves.f0.every(Number.isFinite));
  }
});

test('Happy Birthday keeps the melody and all three voices aligned', async () => {
  const { birthdayScore, birthdayLyrics } = await server.ssrLoadModule('/src/audio/voices/physical/PamPam.ts');
  const lead = birthdayScore();
  assert.deepEqual(lead.notes.flatMap(n => n.midi ?? []), [
    58, 58, 60, 58, 63, 62, 58, 58, 60, 58, 65, 63,
    58, 58, 70, 67, 63, 62, 60, 68, 68, 67, 63, 65, 63,
  ]);
  assert.deepEqual(birthdayLyrics.map(line => line.split('-').length), [6, 6, 7, 6]);
  const seconds = song => song.notes.reduce((total, n) => total + n.duration, 0);
  for (const part of [1, 2]) {
    const harmony = birthdayScore(part);
    assert.ok(Math.abs(seconds(harmony) - seconds(lead)) < 0.001);
    assert.match(harmony.text, /ммм/);
  }
});

for (const [id, opening] of [
  ['uk_entertainer', [62, 64, 60, 57, 59, 55]],
  ['uk_turkish', [57, 55, 54, 55, 58]],
  ['uk_cancan', [58, 58, 60, 63, 62, 60]],
  ['uk_shchedryk', [65, 64, 65, 62]],
  ['uk_oiia', [61, 63, 63, 63]],
]) test(id + ' keeps its theme and three chipmunk parts in time', async () => {
  const { classicTrio } = await server.ssrLoadModule('/src/audio/voices/physical/ClassicTrios.ts');
  const { planUtterance } = await server.ssrLoadModule('/src/audio/voices/physical/articulatory/planner.ts');
  const { song, backing, lines } = classicTrio(id);
  assert.deepEqual(song.notes.slice(0, opening.length).map(n => n.midi), opening);
  assert.equal(lines.length, song.text.split('\n').length);
  const seconds = song.notes.reduce((sum, n) => sum + n.duration, 0);
  for (const part of [song, ...backing]) {
    const allowed = id === 'uk_oiia' ? ['о', 'і', 'а', 'пам', 'ммм'] : ['пам', 'ммм'];
    assert.ok(part.text.split(/\s+/).every(t => allowed.includes(t)));
    const plan = planUtterance(part.text, { basePitch: 278, timbre: 1.24, speed: 1, expressiveness: 1.35,
      robotMode: false, chipmunkMode: true, oqBase: 0.58, breathiness: 1, nasalBias: 0 }, { lang: 'uk', song: part });
    assert.ok(Math.abs(plan.segs.at(-1).t1 - plan.segs[0].t0 - seconds) < 0.001);
    assert.ok(plan.curves.f0.every(Number.isFinite));
  }
});

test('OIIA fits twelve distinct vowel attacks into the 1.6 second reference bar', async () => {
  const { oiiaTrio, shapeOiia } = await server.ssrLoadModule('/src/audio/voices/physical/Oiia.ts');
  const { planUtterance } = await server.ssrLoadModule('/src/audio/voices/physical/articulatory/planner.ts');
  const { song } = oiiaTrio();
  const plan = planUtterance(song.text, { basePitch: 278, timbre: 1.24, speed: 1, expressiveness: 1.35,
    robotMode: false, chipmunkMode: true, oqBase: 0.58, breathiness: 1, nasalBias: 0 }, { lang: 'uk', song });
  shapeOiia(plan);
  const start = plan.segs[0].t0;
  const at = ms => Math.round((start + ms / 1000) * plan.cr);
  const onsets = plan.segs.filter(s => s.isVowel && s.t0 < start + 1.6);
  assert.deepEqual(onsets.map(s => Math.round(1000 * (s.t0 - start))),
    [0, 200, 300, 400, 600, 700, 800, 900, 1000, 1100, 1200, 1400]);
  for (const ms of [200, 300, 900, 1000, 1100]) {
    assert.ok(plan.curves.av[at(ms + 20)] > 0.5);
    assert.equal(plan.curves.av[at(ms + 90)], 0);
  }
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
  const basket = 'Я віднесу кошик.';
  const focusFor = previous => render(basket, speech.prepare(act, basket, previous)).find(s => s.isFocus)?.w.text;
  assert.equal(focusFor('Хто віднесе кошик?'), 'я');
  assert.equal(focusFor('Що ти віднесеш?'), 'кошик');
  assert.equal(focusFor('Ти точно віднесеш кошик?'), 'віднесу');
  const reply = intent => speech.prepare({ ...act, intent }, 'Добре.', 'Зробимо перерву?');
  assert.ok(reply(Intent.Doubt).responseDelay > reply(Intent.Agree).responseDelay);
  const two = 'Гаразд, а де зустрінемось?';
  const parts = render(two, speech.prepare(act, two));
  assert.equal(parts.filter(s => s.isFocus).length, 2);
  assert.equal(parts.find(s => s.w?.text === 'де').phrase.wh, true);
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

test('Ukrainian melody follows the structure of sentences it has never seen', async () => {
  const { DialogueProsody } = await server.ssrLoadModule('/src/audio/voices/DialogueProsody.ts');
  const { planUtterance } = await server.ssrLoadModule('/src/audio/voices/physical/articulatory/planner.ts');
  function speak(text, intent = Intent.Answer) {
    const dialogue = new DialogueProsody().prepare({ conversation: 1, id: 2, speaker: 1, replyTo: 1, intent, style: 'plain' }, text);
    const plan = planUtterance(text, { basePitch: 278, timbre: 1.24, speed: dialogue.speed, expressiveness: 1.35,
      robotMode: false, chipmunkMode: true, oqBase: 0.58, breathiness: 1, nasalBias: 0 },
      { lang: 'uk', dialogue, intent: dialogue.intent, intonation: dialogue.intonation });
    const pitch = t => 12 * Math.log2(plan.curves.f0[Math.round(t * plan.cr)] / 278);
    const top = word => Math.max(...plan.segs.filter(s => s.isVowel && s.w?.text === word)
      .flatMap(s => [0.1, 0.3, 0.5, 0.7, 0.9].map(u => pitch(s.t0 + s.dur * u))));
    const last = plan.segs.findLast(s => s.isVowel);
    return { plan, top, end: pitch(last.t0 + last.dur * 0.95), focus: plan.segs.filter(s => s.isFocus).map(s => s.w.text) };
  }
  for (const [text, first, last] of [
    ['Стари́й рудий ко́тик спить бі́ля те́плої пе́чі.', 'старий', 'печі'],
    ['Су́сіди вчо́ра привезли́ но́ві до́шки для парка́ну.', 'сусіди', 'паркану'],
    ['Ми́ша схова́ла зе́рно під ґа́нком.', 'миша', 'ґанком'],
  ]) {
    const said = speak(text);
    assert.ok(said.top(first) > said.top(last) + 0.5, `${text} descends`);
    assert.ok(said.end < -1.5, `${text} closes low`);
  }
  const statement = speak('Сусі́ди полагодили парка́н.');
  const question = speak('Сусі́ди полагодили парка́н?');
  assert.ok(question.top('паркан') > statement.top('паркан') + 2);
  assert.ok(question.end > statement.end + 2);
  for (const [text, word] of [['Зві́дки прилеті́ли ці пта́шки?', 'звідки'], ['А про що ду́має твій ко́тик?', 'що'], ['Яко́ї фа́рби бракує́ для парка́ну?', 'якої']]) {
    const said = speak(text);
    assert.equal(said.plan.segs[0].phrase.wh, true, text);
    assert.ok(said.top(word) > said.top(said.focus.at(-1)) + 0.5, text);
    assert.ok(said.end < -0.5, text);
  }
  assert.deepEqual(speak('Побудуємо новий міст?').focus, ['побудуємо']);
  const choice = speak('Вари́ти ка́шу чи борщ?');
  assert.ok(choice.top('кашу') > choice.top('борщ') + 1 && choice.end < -0.5);
  const long = speak('Мій молодший брат сьогодні знайшов великий білий гриб біля старого дуба за нашою хатою.');
  assert.ok(long.plan.segs.some(s => s.type === 'gap' && s.dur > 0.05));
});

test('Ukrainian replies weigh new words against the conversation and keep a spoken rhythm', async () => {
  const { DialogueProsody } = await server.ssrLoadModule('/src/audio/voices/DialogueProsody.ts');
  const { planUtterance } = await server.ssrLoadModule('/src/audio/voices/physical/articulatory/planner.ts');
  const act = { conversation: 1, id: 2, speaker: 1, replyTo: 1, intent: Intent.Answer, style: 'plain' };
  function render(speech, act, text, previous) {
    const dialogue = speech.prepare(act, text, previous);
    const plan = planUtterance(text, { basePitch: 278, timbre: 1.24, speed: dialogue.speed, expressiveness: 1.35,
      robotMode: false, chipmunkMode: true, oqBase: 0.58, breathiness: 1, nasalBias: 0 },
      { lang: 'uk', dialogue, intent: dialogue.intent, intonation: dialogue.intonation });
    const vowels = word => plan.segs.filter(s => s.isVowel && (!word || s.w.text === word));
    const top = word => Math.max(...vowels(word).flatMap(s => [0.2, 0.4, 0.6, 0.8]
      .map(u => 12 * Math.log2(plan.curves.f0[Math.round((s.t0 + s.dur * u) * plan.cr)] / 278))));
    return { vowels, top, focus: plan.segs.find(s => s.isFocus).w.text, length: word => vowels(word).reduce((n, s) => n + s.dur, 0) };
  }
  const line = 'Сусі́дка прине́сла я́блука.';
  const fresh = render(new DialogueProsody(), act, line);
  const known = render(new DialogueProsody(), act, line, 'А що роблять сусідки?');
  assert.ok(known.top('сусідка') < fresh.top('сусідка') - 0.8);
  assert.ok(known.length('сусідка') < fresh.length('сусідка'));
  assert.ok(known.top('яблука') > fresh.top('яблука') + 0.3);
  assert.equal(render(new DialogueProsody(), act, line, 'Хто бачив яблуко?').focus !== 'яблука', true);

  const speech = new DialogueProsody();
  render(speech, { ...act, id: 1, speaker: 2 }, 'Сусі́дка прийшла́.');
  render(speech, act, 'До́бре.');
  const later = render(speech, { ...act, id: 3, speaker: 2, replyTo: 2 }, line);
  const unrelated = render(new DialogueProsody(), { ...act, id: 3, speaker: 2, replyTo: 2 }, line);
  assert.ok(later.top('сусідка') < unrelated.top('сусідка') - 0.4);

  const mean = list => list.reduce((n, s) => n + s.dur, 0) / list.length;
  const said = render(new DialogueProsody(), act, 'На́ша ма́ма вчора купи́ла вели́ку ка́чку та мале́ньке каченя́тко.');
  const inner = said.vowels().filter(s => s.w.text !== 'каченятко' && !s.w.isFunc);
  assert.ok(mean(inner.filter(s => s.isStressed)) > mean(inner.filter(s => !s.isStressed)) * 1.3);
  assert.ok(inner.every(s => s.dur > 0.045));
  const ending = said.vowels('каченятко').at(-1), middle = said.vowels('купила').at(-1);
  assert.ok(ending.dur > middle.dur * 1.15);
});

test('every reachable Ukrainian line uses words with a known stress', async () => {
  const { STRESS_DICT, textToSegments } = await server.ssrLoadModule('/src/audio/voices/physical/phonetics/ukrainian.ts');
  const unknown = new Set(), checked = new Set();
  const voices = [undefined];
  for (const talkative of [0.2, 0.5, 0.8]) for (const favorite of [0, 1, 2, 3]) for (const high of [0.2, 0.9])
    voices.push({ talkative, favorite, direct: 1 - high, polite: high, humor: high, expressive: high });
  const intents = Object.values(Intent).filter(value => typeof value === 'number');
  const names = [undefined, ...Array.from({ length: 30 }, (_, i) => t(`worker.name${i}`, undefined, 'uk'))];
  function check(act, name) {
    const spoken = ukSpeechText(dialogueText({ speaker: 1, listener: 2, topic: Topic.Work, ...act }, 'uk', name, 0) ?? '');
    if (checked.has(spoken)) return;
    checked.add(spoken);
    const marked = new Set([...spoken.matchAll(/[\p{L}\u0301’']+/gu)].filter(([w]) => w.includes('\u0301'))
      .map(([w]) => w.toLowerCase().replace(/[\u0301’']/g, '')));
    for (const { w } of textToSegments(spoken)) {
      if (w && !w.reaction && w.nSyll > 1 && !marked.has(w.text) && !Object.hasOwn(STRESS_DICT, w.text)) unknown.add(w.text);
    }
  }
  for (const intent of intents) for (const voice of voices) for (const style of ['plain', 'warm', 'playful']) for (const phrasing of [0, 1, 2]) {
    const act = { intent, voice, style, phrasing };
    check(act, () => undefined);
    for (const replyToIntent of [Intent.Tease, Intent.Boast, Intent.Apologize, Intent.AcceptFishing]) check({ ...act, replyToIntent }, () => 'Оксана');
    check({ ...act, audience: [2, 3], reconciliation: true, proactive: true, promised: true, due: 2040 }, () => undefined);
    for (const actor of [1, 3]) for (const confidence of [150, 255])
      check({ ...act, evidence: { actor, detail: 1 + phrasing, minute: 0, source: 3, confidence } }, () => 'Петро');
  }
  for (const intent of intents) {
    for (const status of ['hunger', 'working', 'rest', 'idle']) for (const style of ['plain', 'warm']) check({ intent, status, style }, () => 'Петро');
    for (const plan of ['fish', 'break', 'work', 'rest', 'explore', 'social', 'idle']) for (const due of [undefined, 600, 2040, 8000]) check({ intent, plan, due }, () => 'Оксана');
    for (const affinity of ['friend', 'tense', 'neutral']) check({ intent, affinity, person: 3 }, () => 'Оксана');
    for (const amount of [1, 2, 5]) check({ intent, amount }, () => 'Оксана');
  }
  for (const name of names) for (const detail of [1, 2, 3, 4, 5]) for (const phrasing of [0, 1, 2]) {
    const evidence = { actor: 3, detail, minute: 0, source: 4, confidence: 150 };
    for (const confidence of [150, 255]) for (const voice of [undefined, voices[1]])
      check({ intent: Intent.Report, phrasing, voice, evidence: { ...evidence, confidence } }, () => name);
    for (const intent of [Intent.Greeting, Intent.ExplainSource, Intent.PlayerFriends]) check({ intent, phrasing, evidence, person: 3 }, () => name);
  }
  assert.deepEqual([...unknown].sort(), [], 'Add these words with their stress mark to STRESS_DICT');
});

test('English dialogue carries pitch movement on the audible part of the final syllable', async () => {
  const { DialogueProsody } = await server.ssrLoadModule('/src/audio/voices/DialogueProsody.ts');
  const { planUtterance } = await server.ssrLoadModule('/src/audio/voices/physical/articulatory/planner.ts');
  function movement(text, intent) {
    const dialogue = new DialogueProsody().prepare({ conversation: 1, id: 2, speaker: 1, replyTo: 1, intent, style: 'plain' }, text);
    const plan = planUtterance(text, { basePitch: 278, timbre: 1.24, speed: dialogue.speed, expressiveness: 1.35,
      robotMode: false, chipmunkMode: true, oqBase: 0.58, breathiness: 1, nasalBias: 0 },
      { lang: 'en', dialogue, intent: dialogue.intent, intonation: dialogue.intonation });
    const vowel = plan.segs.find(s => s.isFinalVowel);
    const sample = (curve, fraction) => curve[Math.round((vowel.t0 + vowel.dur * fraction) * plan.cr)];
    const { f0, tilt } = plan.curves;
    assert.ok(sample(tilt, 0.38) > sample(tilt, 0.86));
    return 12 * Math.log2(sample(f0, 0.9) / sample(f0, 0.38));
  }
  assert.ok(movement('Can you wait?', Intent.Clarify) > 1);
  assert.ok(movement('I can wait.', Intent.Answer) < -1);
  assert.ok(movement('Why wait?', Intent.Clarify) < -1);
});

test('English speech links words while preserving focus and phrase boundaries', async () => {
  const { planUtterance } = await server.ssrLoadModule('/src/audio/voices/physical/articulatory/planner.ts');
  const options = { basePitch: 210, timbre: 1, speed: 1, expressiveness: 1,
    robotMode: false, chipmunkMode: false, oqBase: 0.58, breathiness: 1, nasalBias: 0 };
  function plan(text, robotMode = false) {
    const result = planUtterance(text, { ...options, robotMode }, { lang: 'en' });
    for (const curve of Object.values(result.curves)) assert.ok(curve.every(Number.isFinite));
    return result.segs;
  }
  const can = parts => parts.find(s => s.w?.text === 'can' && s.isVowel);
  assert.equal(can(plan('I can wait.')).key, 'ax');
  assert.equal(can(plan('I **can** wait.')).key, 'ae');
  assert.equal(can(plan('I can.')).key, 'ae');
  assert.equal(can(plan('I can wait.', true)).key, 'ae');
  const stop = text => plan(text).find(s => s.w?.text === 'want' && s.wordFinal);
  assert.equal(stop('I want to go.').af, 0);
  assert.ok(stop('I want, to go.').af > 0);
  const linked = plan('Got it.');
  assert.ok(linked.some(s => s.key === 'dx'));
  assert.ok(linked.find(s => s.type === 'gap').dur < 0.005);
});

test('Ukrainian stress follows the dictionary and the neighbouring words', async () => {
  const { textToSegments } = await server.ssrLoadModule('/src/audio/voices/physical/phonetics/ukrainian.ts');
  const marked = text => {
    const words = new Map();
    for (const s of textToSegments(text)) if (s.w) {
      if (!words.has(s.w)) words.set(s.w, []);
      if (s.isVowel) words.get(s.w).push(s.isStressed);
    }
    return [...words].map(([w, flags]) => {
      let i = -1;
      return [...w.text].map(c => 'аеєиіїоуюя'.includes(c) && flags[++i] && flags.length > 1 ? `${c}\u0301` : c).join('');
    }).join(' ');
  };
  for (const expected of [
    // Words the game never uses today.
    'за́втра посаджу́ помідо́ри огірки́ гарбузи́ та со́няшники',
    'трактори́стка переко́чувала старе́зний холоди́льник че́рез картопли́ння',
    'коро́ва дала́ молоко́ качки́ пла́вають у ставку́',
    // One spelling, several stresses.
    'полива́ю грядки́ бі́ля гря́дки', 'мої́ ру́ки бі́ля пра́вої руки́', 'у ме́не є я́блуко', 'мене́ ніхто́ не ба́чив',
    'до цьо́го ча́су', 'цього́ ро́ку', 'у то́му лі́сі', 'тому́ й прийшо́в', 'на душі́ те́пло', 'на́ші ду́ші',
    'посере́д по́ля', 'широ́кі поля́', 'дві кни́жки', 'старі́ книжки́', 'мої́ се́стри', 'у сестри́',
    'на мосту́', 'бі́ля мо́сту', 'набери́ води́', 'стари́й за́мок', 'замо́к на две́рі',
    'ні́чого роби́ти', 'не хо́чу нічо́го роби́ти', 'одинадцяти́ рокі́в',
  ]) assert.equal(marked(expected.replaceAll('\u0301', '')), expected);
  // A mark written by hand always wins.
  assert.equal(marked('за́мок на две́рі'), 'за́мок на две́рі');
});

test('Russian stress and ё come from the dictionary', async () => {
  const { ruTextToSegments } = await server.ssrLoadModule('/src/audio/voices/physical/phonetics/russian.ts');
  const stressed = text => {
    const words = new Map();
    for (const s of ruTextToSegments(text)) if (s.w && s.isVowel) words.set(s.w, [...words.get(s.w) ?? [], s.isStressed]);
    return [...words.values()].filter(v => v.length > 1).map(v => v.indexOf(true) + 1).join(' ');
  };
  assert.equal(stressed('завтра посажу помидоры огурцы и подсолнухи'), '1 3 3 3 2');
  assert.equal(stressed('щука плавает в чистой реке куст вырос у реки'), '1 1 1 2 1 2');
  assert.equal(stressed('мои руки чистые'), '2 1 1');
  assert.equal(stressed('нет правой руки'), '1 2');
  // «Идет» and «лед» are read with ё.
  for (const text of ['идет', 'лед']) assert.ok(ruTextToSegments(text).some(s => s.key === 'о' && s.isStressed), text);
  // A mark written by hand always wins.
  assert.equal(stressed('за́мок'), '1');
  assert.equal(stressed('замо́к'), '2');
});

test('English words, names, clocks and numbers are pronounced from the dictionary', async () => {
  const { enTextToSegments } = await server.ssrLoadModule('/src/audio/voices/physical/phonetics/english.ts');
  const said = text => enTextToSegments(text).filter(s => s.type === 'ph').map(s => (s.isStressed ? '*' : '') + s.key).join(' ');
  assert.equal(said('house'), 'hh *aw s');
  assert.equal(said('some'), 's *ah m');
  assert.equal(said('enough'), 'ih n *ah f');
  assert.match(said('cucumbers'), /^k y \*uw k ax m b axr z$/);
  assert.equal(said("Solomiya's"), said('Solomiya') + ' z');
  // Endings and compounds are built from the words of the dictionary.
  assert.equal(said('birdhouses'), 'b *er d hh aw s ih z');
  assert.equal(said('striped'), 's t r *ay p t');
  assert.equal(said('happiest'), 'hh *ae p iy ax s t');
  for (const [digits, words] of [['7:30', 'seven thirty'], ['10:00', "ten o'clock"], ['10:05', 'ten oh five'], ['14:30', 'two thirty'],
    ['12', 'twelve'], ['1,250', 'one thousand two hundred fifty'], ['21st', 'twenty first'], ['2.5', 'two point five'], ['007', 'zero zero seven']]) {
    assert.equal(said(digits), said(words), digits);
  }
});

test('the simulated voice has a sparkling girl and a teenage boy and keeps every worker apart', async () => {
  const { airwayPerson } = await server.ssrLoadModule('/src/audio/voices/AirwayVoices.ts');
  const { characterVoice } = await server.ssrLoadModule('/src/audio/voices/CharacterVoice.ts');
  const people = Array.from({ length: 30 }, (_, i) => airwayPerson(characterVoice(i + 1), {}));
  const tone = gender => people.filter(p => p.character.gender === gender).map(p => 278 * 2 ** (p.character.pitch / 12));
  const girls = tone('feminine'), boys = tone('masculine');
  assert.equal(girls.length, 15);
  assert.equal(boys.length, 15);
  assert.ok(Math.min(...girls) > 1.3 * Math.max(...boys));
  assert.equal(new Set(people.map(p => JSON.stringify(p))).size, 30);
  // A slider moved in the editor wins over the voice.
  assert.equal(airwayPerson(characterVoice(1), { speech: { fall: 1 } }).tuning.speech.fall, 1);
});

test('English and Russian sentence tunes tell statements from questions', async () => {
  const { planUtterance } = await server.ssrLoadModule('/src/audio/voices/physical/articulatory/planner.ts');
  const { translate } = await server.ssrLoadModule('/src/audio/voices/physical/airway/languages.mjs');
  const { lively } = await server.ssrLoadModule('/src/audio/voices/physical/airway/lively.mjs');
  const tune = (text, lang) => {
    const plan = planUtterance(text, { basePitch: 278, timbre: 1.24, speed: 1, expressiveness: 1.35, robotMode: false, chipmunkMode: true, oqBase: 0.58, breathiness: 1, nasalBias: 0 }, { lang });
    const spoken = lively(translate({ plan, timbre: 1.24, basePitch: 278, oqBase: 0.58 })).plan;
    const vowels = spoken.segs.filter(s => s.isVowel), at = t => 12 * Math.log2(spoken.curves.f0[Math.round(t * spoken.cr)] / 278);
    assert.ok(spoken.curves.f0.every(Number.isFinite));
    const nucleus = vowels.findLast(s => s.isFocus) ?? vowels.findLast(s => s.isStressed), last = vowels.at(-1);
    return { turn: at(nucleus.t1) - at(nucleus.t0), end: at(last.t1) - at(nucleus.t0) };
  };
  assert.ok(tune('You have a minute to talk.', 'en').turn < -2);
  assert.ok(tune('Do you have a minute to talk?', 'en').end > 3);
  assert.ok(tune('What job should I choose?', 'en').end < -2);
  assert.ok(tune('Это шоколадную медаль подарили.', 'ru').end < -2);
  const question = tune('А медаль можно шоколадную?', 'ru');
  assert.ok(question.turn > 3 && question.end < question.turn - 3);
  assert.ok(tune('Какую работу выбрать?', 'ru').end < -1);
});

test('the simulated voice calls, laughs, hums and screams in three languages', async () => {
  const load = path => server.ssrLoadModule(path);
  const { planUtterance } = await load('/src/audio/voices/physical/articulatory/planner.ts');
  const { airwayPerson } = await load('/src/audio/voices/AirwayVoices.ts');
  const { characterVoice } = await load('/src/audio/voices/CharacterVoice.ts');
  const { translate } = await load('/src/audio/voices/physical/airway/languages.mjs');
  const { lively } = await load('/src/audio/voices/physical/airway/lively.mjs');
  const { speakAirway } = await load('/src/audio/voices/physical/airway/voice.mjs'), { OUT_RATE: RATE } = await load('/src/audio/voices/physical/airway/dsp.mjs');
  const say = (text, lang = 'uk', sound = false) => {
    const { character: v, tuning } = airwayPerson(characterVoice(2), {}), basePitch = 278 * 2 ** (v.pitch / 12), timbre = 1.24 * v.resonance;
    const plan = planUtterance(text, { basePitch, timbre, speed: v.pace, expressiveness: 1.35 * v.expression, robotMode: false, chipmunkMode: true, oqBase: v.oqBase, breathiness: v.breathiness, nasalBias: 0 }, { lang });
    const take = { plan, timbre, basePitch, oqBase: v.oqBase, bass: 0 }, spoken = lively(translate(take), tuning.speech).plan;
    const vowels = spoken.segs.filter(s => s.isVowel), at = t => 12 * Math.log2(spoken.curves.f0[Math.round(t * spoken.cr)] / basePitch);
    const longest = vowels.reduce((a, b) => !a || b.t1 - b.t0 > a.t1 - a.t0 ? b : a, null);
    const x = sound && speakAirway(take, tuning).samples;
    const level = (a, b) => { let sum = 1e-12; for (let i = Math.round(a * RATE); i < b * RATE; i++) sum += x[i] ** 2; return 10 * Math.log10(sum / ((b - a) * RATE)); };
    return { spoken, vowels, longest, at, x, level, length: longest && longest.t1 - longest.t0, kind: spoken.segs.find(s => s.w?.reaction)?.w.laughKind };
  };
  for (const [text, lang, kind, syllables] of [['Хаха!', 'uk', 'open', 2], ['Мухаха!', 'uk', 'deep', 3], ['Мухахаха!', 'ru', 'deep', 4], ['Хехехе.', 'uk', 'chuckle', 3], ['Хехехе.', 'ru', 'chuckle', 3],
    ['Хіхіхі!', 'uk', 'giggle', 3], ['Ахах!', 'uk', 'open', 2], ['Hehehe.', 'en', 'chuckle', 3], ['Muhahaha!', 'en', 'deep', 4], ['Хахахахахаха!', 'uk', 'maniacal', 6]]) {
    const laugh = say(text, lang);
    assert.equal(laugh.kind, kind, text);
    assert.equal(laugh.vowels.length, syllables, text);
  }
  // A laugh is short bursts of voice on a stream of breath: slower than speech, sinking, and never quite even.
  for (const [text, lang, breathIn] of [['Хахаха!', 'uk', 0], ['Хахахахаха!', 'ru', 1], ['Hahahaha!', 'en', 1], ['Хо-хо-хо!', 'uk', 0]]) {
    const { spoken, vowels, at, x, level } = say(text, lang, true), breaths = spoken.segs.filter(s => s.laugh?.breath);
    assert.equal(breaths.filter(s => s.laugh.breath === 'in').length, breathIn, text);
    const beats = vowels.slice(1).map((v, i) => v.t0 - vowels[i].t0), rate = beats.length / beats.reduce((a, b) => a + b, 0);
    assert.ok(rate > 3 && rate < 5.8 && (beats.length < 3 || Math.max(...beats) - Math.min(...beats) > 0.008), `${text} ${rate.toFixed(1)} bursts a second`);
    assert.ok(at(vowels.at(-1).t0 + 0.03) < at(vowels[1].t0 + 0.03) - 1.5, `${text} comes down`);
    const voice = level(vowels[1].t0, vowels[1].t1), puff = spoken.segs[spoken.segs.indexOf(vowels[1]) + 1], air = level(puff.t0 + 0.02, puff.t1 - 0.02);
    assert.ok(voice - air > 6 && voice - air < 24, `${text} breath ${(voice - air).toFixed(1)} dB under the voice`);
  }
  // Two exclamation marks: the sentence is shouted, and only that sentence.
  const voiceOf = (line, from = 0, to = Infinity) => {
    const own = line.vowels.slice(from, to), mean = f => own.reduce((sum, v) => sum + f(v), 0) / own.length;
    return { height: mean(v => line.at((v.t0 + v.t1) / 2)), loud: mean(v => line.level(v.t0 + 0.01, v.t1 - 0.01)), peak: line.x.reduce((top, v) => Math.max(top, Math.abs(v)), 0) };
  };
  for (const [text, lang] of [['Гей, ходи сюди', 'uk'], ['Стій', 'uk'], ['Get out of my garden', 'en'], ['Помогите', 'ru']]) {
    const calm = voiceOf(say(`${text}!`, lang, true)), loud = voiceOf(say(`${text}!!`, lang, true));
    assert.ok(loud.height - calm.height > 2.5 && loud.loud - calm.loud > 2.5 && loud.peak < 0.9, `${text}!! ${(loud.height - calm.height).toFixed(1)} st ${(loud.loud - calm.loud).toFixed(1)} dB`);
  }
  assert.deepEqual(say('Добрий день. Гей, вовки!! Тікай звідси.').vowels.map(v => Boolean(v.shouted)), [false, false, false, true, true, true, false, false, false, false]);
  assert.ok(say('Тссс!!').spoken.segs.every(s => !s.shouted), 'nobody shouts a shh');
  assert.equal(say('Муха сіла на хату.').kind, undefined);
  for (const text of ['Ого!', 'Агов!', 'Ура!', 'Ауу!']) { // The voice leaps up on the last vowel.
    const { vowels, at } = say(text), last = vowels.at(-1);
    assert.ok(at((last.t0 + last.t1) / 2) - at(last.t0 + 0.01) > 3, text);
  }
  for (const [call, longer, lang] of [['Аууу!', 'Аууууууу!'], ['Привііііт!', 'Привіііііііііт!'], ['Heeey!', 'Heeeeeeeey!', 'en']]) assert.ok(say(longer, lang).length > say(call, lang).length * 1.15, longer);
  for (const [drawn, plain] of [['Heeey!', 'Hey!'], ['Sooooo.', 'So.'], ['Hellooo!', 'Hello!']]) {
    assert.deepEqual(say(drawn, 'en').spoken.segs.filter(s => s.type === 'ph').map(s => s.spoken), say(plain, 'en').spoken.segs.filter(s => s.type === 'ph').map(s => s.spoken), drawn);
  }
  const usual = say('Ааа!', 'uk', true), scream = say('Ааааа!', 'uk', true), middle = ({ longest: v }) => v.t0 + (v.t1 - v.t0) * 0.45;
  assert.ok(scream.at(middle(scream)) - usual.at(middle(usual)) > 4);
  const held = (line, a, b) => line.level(line.longest.t0 + line.length * a, line.longest.t0 + line.length * b);
  assert.ok(held(scream, 0.3, 0.6) - held(usual, 0.3, 0.6) > 4);
  assert.ok(held(scream, 0.3, 0.6) - held(scream, 0.7, 0.8) < 8, 'a scream is held');
  for (const text of ['Ммм...', 'Хм...', 'Бррр!', 'Тссс!']) { // Without a vowel there is nothing to compare the loudness with.
    const { spoken, level, x } = say(text, 'uk', true), core = spoken.segs.find(s => s.isReactionCore), loud = level(core.t0 + 0.04, core.t1 - 0.04);
    assert.ok(loud > -33 && loud < -15 && x.every(v => Math.abs(v) < 0.8), `${text} ${loud.toFixed(1)} dB`);
  }
});

test('the simulated voice stresses a marked word, hesitates, smiles and whispers', async () => {
  const load = path => server.ssrLoadModule(path);
  const { planUtterance } = await load('/src/audio/voices/physical/articulatory/planner.ts');
  const { airwayPerson } = await load('/src/audio/voices/AirwayVoices.ts');
  const { characterVoice } = await load('/src/audio/voices/CharacterVoice.ts');
  const { translate } = await load('/src/audio/voices/physical/airway/languages.mjs');
  const { lively } = await load('/src/audio/voices/physical/airway/lively.mjs');
  const { speakAirway } = await load('/src/audio/voices/physical/airway/voice.mjs'), { OUT_RATE: RATE } = await load('/src/audio/voices/physical/airway/dsp.mjs');
  const say = (text, lang = 'uk', intent = 'auto', who = 2) => {
    const { character: v, tuning } = airwayPerson(characterVoice(who), {}), basePitch = 278 * 2 ** (v.pitch / 12), timbre = 1.24 * v.resonance;
    const plan = planUtterance(text, { basePitch, timbre, speed: v.pace, expressiveness: 1.35 * v.expression, robotMode: false, chipmunkMode: true, oqBase: v.oqBase, breathiness: v.breathiness, nasalBias: 0 }, { lang, intent });
    const take = { plan, timbre, basePitch, oqBase: v.oqBase, bass: 0 }, spoken = lively(translate(take), tuning.speech).plan, x = speakAirway(take, tuning).samples;
    const pitch = s => { let sum = 0, n = 0; for (let k = Math.round(s.t0 * spoken.cr); k < s.t1 * spoken.cr; k++, n++) sum += 12 * Math.log2(spoken.curves.f0[k] / basePitch); return sum / n; };
    const level = (a, b) => { let sum = 1e-12; for (let i = Math.round(a * RATE); i < b * RATE; i++) sum += x[i] ** 2; return 10 * Math.log10(sum / ((b - a) * RATE)); };
    const loud = s => level(s.t0 + (s.t1 - s.t0) * 0.25, s.t1 - (s.t1 - s.t0) * 0.25);
    // How periodic the middle of a sound is: near 1 with voice, low for air alone.
    const voiced = s => {
      const c = Math.round((s.t0 + s.t1) / 2 * RATE), n = Math.round(0.015 * RATE);
      let best = 0;
      for (let lag = Math.round(RATE / 800); lag < RATE / 80; lag++) { let uv = 0, uu = 0, vv = 0; for (let i = c - n; i < c; i++) { uv += x[i] * x[i + lag]; uu += x[i] ** 2; vv += x[i + lag] ** 2; } best = Math.max(best, uv / Math.sqrt(uu * vv + 1e-12)); }
      return best;
    };
    const vowels = spoken.segs.filter(s => s.isVowel), plain = vowels.filter(s => !s.marked && !s.filler && !s.whispered), median = list => list.map(loud).sort((a, b) => a - b)[list.length >> 1];
    return { spoken, x, vowels, plain, pitch, loud, level, voiced, median };
  };
  // *word*: higher and stronger than the same word unmarked, and what follows it stays low.
  for (const [marked, plainText, lang] of [['Я *сам* приніс тобі ці яблука.', 'Я сам приніс тобі ці яблука.', 'uk'], ['*Я* це зробив, а не він.', 'Я це зробив, а не він.', 'uk'],
    ['I did it *myself*, you know.', 'I did it myself, you know.', 'en'], ['Это **моя** корова.', 'Это моя корова.', 'ru']]) {
    const a = say(marked, lang), b = say(plainText, lang), word = a.vowels.find(s => s.marked), same = b.vowels[a.vowels.indexOf(word)];
    assert.ok(word, marked);
    // It stands out above the other accents of its phrase far more than it did.
    const others = (line, v) => Math.max(...line.vowels.filter(s => s !== v && s.isStressed && !line.spoken.segs.slice(Math.min(line.spoken.segs.indexOf(s), line.spoken.segs.indexOf(v)), Math.max(line.spoken.segs.indexOf(s), line.spoken.segs.indexOf(v))).some(n => n.type === 'pause')).map(line.pitch));
    const rest = [others(a, word), others(b, same)], gain = rest.every(Number.isFinite) ? a.pitch(word) - rest[0] - (b.pitch(same) - rest[1]) : a.pitch(word) - b.pitch(same);
    assert.ok(a.pitch(word) > b.pitch(same) - 0.5 && gain > (rest.every(Number.isFinite) ? 2 : 1), `${marked} ${(a.pitch(word) - b.pitch(same)).toFixed(1)} st, ${gain.toFixed(1)} st above the rest`);
    // Louder against the rest of the line. Where it was the loudest already, the limit for peaks holds it.
    const stands = (line, v) => line.loud(v) - line.median(line.vowels.filter(s => s !== v));
    assert.ok(stands(a, word) - stands(b, same) > 1.5 && a.loud(word) >= b.loud(same), `${marked} ${(stands(a, word) - stands(b, same)).toFixed(1)} dB`);
    const after = a.vowels.filter(s => s.afterMark && s.isStressed);
    for (const s of after) assert.ok(a.pitch(s) < a.pitch(word) - 3, `${marked}: after the marked word`);
  }
  // е-е… and ну… are long, low and level.
  for (const [text, lang] of [['Е-е… я не знаю.', 'uk'], ['Ну… може завтра.', 'uk'], ['Uh… I don\'t know.', 'en'], ['Um, maybe tomorrow.', 'en'], ['Э-э… не знаю.', 'ru']]) {
    const line = say(text, lang), filler = line.vowels.find(s => s.filler);
    assert.ok(filler && filler.t1 - filler.t0 > 0.3, text);
    const start = line.pitch({ t0: filler.t0, t1: filler.t0 + 0.1 }), end = line.pitch({ t0: filler.t1 - 0.1, t1: filler.t1 });
    assert.ok(start < 0 && start - end > 0 && start - end < 2.5, `${text}: ${start.toFixed(1)} to ${end.toFixed(1)} st`);
  }
  assert.ok(!say('Ну, добре.').vowels.some(s => s.filler), 'ну before a comma is a word');
  // Joy spreads the lips and brightens the voice, sadness darkens it.
  // Only the vowels count, heard below 12 kHz: the breath of a sad voice hisses higher, which is no brightness of the voice.
  const centroid = ({ x, vowels }) => {
    let low = 0, high = 0;
    for (const s of vowels) for (let i = Math.round(s.t0 * RATE) + 2; i < s.t1 * RATE; i += 2) { const v = x[i] + x[i + 1], d = v - x[i - 2] - x[i - 1]; high += d * d; low += v * v; }
    return high / low;
  };
  for (const who of [2, 1]) {
    const text = 'Дякую за яблуко, воно дуже смачне.', joy = centroid(say(text, 'uk', 'joyful', who)), calm = centroid(say(text, 'uk', 'auto', who)), sad = centroid(say(text, 'uk', 'sad', who));
    assert.ok(joy > calm && calm > sad, `voice ${who}: ${joy.toFixed(3)} ${calm.toFixed(3)} ${sad.toFixed(3)}`);
  }
  // ~words~ and a whispered line have no voice and stay well under it.
  const mixed = say('Привіт. ~Тихо, вони сплять.~ Ходімо.'), quiet = mixed.vowels.filter(s => s.whispered);
  assert.equal(quiet.length, 5);
  for (const s of quiet) assert.ok(mixed.voiced(s) < 0.5, 'whispered vowels have no voice');
  for (const s of mixed.plain) assert.ok(mixed.voiced(s) > 0.8, 'the rest is voiced');
  const under = mixed.median(mixed.plain) - mixed.median(quiet);
  assert.ok(under > 5 && under < 14, `whisper ${under.toFixed(1)} dB under the voice`);
  const whisper = say('Тихо, вони вже сплять.', 'uk', 'whisper');
  assert.ok(whisper.vowels.every(s => whisper.voiced(s) < 0.5) && whisper.x.every(v => Math.abs(v) < 0.5), 'a whispered line');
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

test('all 30 workers keep individual chipmunk voices across turns and respond to traits', async () => {
  const { DialogueProsody } = await server.ssrLoadModule('/src/audio/voices/DialogueProsody.ts');
  const speech = new DialogueProsody();
  const profiles = new Set();
  const registers = { masculine: [], feminine: [] };
  const { ukNameGender } = await server.ssrLoadModule('/src/npc/dialogue/UkrainianMorphology.ts');
  for (let speaker = 1; speaker <= 30; speaker++) {
    const voice = new CognitiveCore(speaker - 1).speechProfile;
    const act = { speaker, voice, conversation: speaker, id: 1, replyTo: 0, intent: Intent.Greeting, style: 'warm' };
    const first = speech.prepare(act, 'Привіт!');
    const next = speech.prepare({ ...act, id: 2, intent: Intent.Doubt }, 'Справді?');
    assert.deepEqual(first.character, next.character);
    const gender = ukNameGender(t(`worker.name${speaker - 1}`, undefined, 'uk'));
    registers[gender].push(first.character);
    assert.ok(Math.abs(first.character.pitch) < 5.1);
    assert.ok(Math.abs(first.character.resonance - 1) < 0.131);
    profiles.add(JSON.stringify(first.character));
    const other = speech.prepare({ ...act, voice: { ...voice, humor: 1 - voice.humor } }, 'Привіт!');
    assert.notEqual(first.character.resonance, other.character.resonance);
  }
  assert.equal(profiles.size, 30);
  assert.equal(registers.masculine.length, 15);
  assert.equal(registers.feminine.length, 15);
  for (const low of registers.masculine) for (const high of registers.feminine) {
    assert.ok(high.pitch - low.pitch > 2);
    assert.ok(high.resonance - low.resonance > 0.04);
  }
});

test('editor voice adjustments apply to one worker and reset to their own automatic profile', async () => {
  const { characterVoice, setVoiceSettings, voiceDefaults } = await server.ssrLoadModule('/src/audio/voices/CharacterVoice.ts');
  const { DialogueProsody } = await server.ssrLoadModule('/src/audio/voices/DialogueProsody.ts');
  const speech = new DialogueProsody();
  const act = { speaker: 1, conversation: 1, id: 1, replyTo: 0, intent: Intent.Greeting, style: 'warm' };
  const before = characterVoice(1), other = characterVoice(2);
  try {
    setVoiceSettings(1, { profile: 'feminine', pitch: 1, resonance: 2, pace: 5, softness: 10, expression: 20 });
    const edited = speech.prepare(act, 'Привіт!').character;
    assert.deepEqual(edited, characterVoice(1));
    assert.ok(edited.pitch > before.pitch + 6 && edited.resonance > before.resonance);
    assert.ok(edited.pace > before.pace && edited.oqBase > before.oqBase);
    assert.equal(edited.expression, 1.2);
    assert.deepEqual(characterVoice(2), other);
  } finally { setVoiceSettings(1, voiceDefaults); }
  assert.deepEqual(characterVoice(1), before);
});

test('all registered dialogue intents produce finite bilingual speech curves', async () => {
  const { DialogueProsody } = await server.ssrLoadModule('/src/audio/voices/DialogueProsody.ts');
  const { planUtterance } = await server.ssrLoadModule('/src/audio/voices/physical/articulatory/planner.ts');
  const speech = new DialogueProsody();
  const intents = Object.values(Intent).filter((value) => typeof value === 'number');
  assert.equal(intents.length, 96);
  for (const intent of intents) {
    const act = { version: 1, conversation: 1, id: 1, replyTo: 0, speaker: 1, listener: 2,
      intent, topic: Topic.Work, style: 'warm', evidence: { actor: 3, detail: 1, minute: 0, source: 1, confidence: 255 } };
    for (const lang of ['uk', 'en']) {
      const label = `${Intent[intent]} ${lang}`;
      const text = dialogueText(act, lang, () => undefined);
      assert.ok(text.trim(), label);
      const d = speech.prepare(act, text);
      const plan = planUtterance(lang === 'uk' ? ukSpeechText(text) : text, {
        basePitch: 278, timbre: 1.24, speed: d.speed, expressiveness: 1.35,
        robotMode: false, chipmunkMode: true, oqBase: 0.58, breathiness: 1, nasalBias: 0,
      }, { lang, dialogue: d, intent: d.intent, intonation: d.intonation });
      assert.ok(plan.total > 0 && plan.curves.f0.every(x => x >= 50 && x <= 600), label);
      assert.ok(plan.curves.av.every(x => x >= 0 && x <= 1.5) && plan.curves.av.some(x => x > 0), label);
    }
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

for (const [id, notes, seconds] of [
  ['uk_lion', [64.76, 66.76, 67.76, 59.76], 61.08],
  ['uk_lonely', [64, 71, 68, 69, 71, 63, 71, 68, 69, 71, 61, 69], 6 * 240 / 56 + 2 * 240 / 54 + 3 * 240 / 58 + 240 / 53 + 240 / 48],
  ['uk_korobeiniki', [64, 59, 60, 62, 60, 59], 35.747408],
  ['uk_happy', [71, 68, 66, 68, 62, 63, 66], 24 * 240 / 138],
  ['uk_hampster', [68, 67, 68, 64, 64, 61, 61, 57, 59], 64.5 * 60 / 136],
  ['uk_axel', [59, 62, 59, 59, 64, 59, 57], 15 * 240 / 138],
  ['uk_blue', [64, 65, 57, 62, 65, 67], 69 * 60 / 128],
  ['uk_dragostea', [67, 66, 67], 16 * 240 / 130],
  ['uk_ieva', [62, 62, 62, 64, 65, 62, 62, 65], 16 * 240 / 134],
]) test(id + ' keeps three sung parts and captions in sync', async () => {
  const { danceTrio } = await server.ssrLoadModule('/src/audio/voices/physical/DanceTrios.ts');
  const { planUtterance } = await server.ssrLoadModule('/src/audio/voices/physical/articulatory/planner.ts');
  const { song, backing, lines } = danceTrio(id);
  assert.deepEqual(song.notes.flatMap(n => n.midi ?? []).slice(0, notes.length), notes);
  assert.equal(lines.length, song.text.split('\n').length);
  for (const part of [song, ...backing]) {
    const plan = planUtterance(part.text, { basePitch: 278, timbre: 1.24, speed: 1, expressiveness: 1.35,
      robotMode: false, chipmunkMode: true, oqBase: 0.58, breathiness: 1, nasalBias: 0 }, { lang: 'uk', song: part });
    assert.ok(Math.abs(plan.segs.at(-1).t1 - plan.segs[0].t0 - seconds) < 0.001);
    assert.ok(plan.curves.f0.every(Number.isFinite));
  }
});

test('recognition phrases retain the pickup, syncopation and swung eighths', async () => {
  const { danceTrio } = await server.ssrLoadModule('/src/audio/voices/physical/DanceTrios.ts');
  for (const [id, bpm, starts] of [

    ['uk_happy', 138, [0, 2, 3, 4, 4.635, 5, 6, 6.635, 7, 7.635, 8, 8.635, 9]],
    ['uk_hampster', 136, [0, 0.25, 0.5, 1, 1.5, 2, 2.25, 2.5, 3, 4, 4.25, 4.5]],
  ]) {
    const { song } = danceTrio(id);
    let beat = 0;
    const actual = [];
    for (const note of song.notes) {
      if (note.midi !== undefined) actual.push(Number(beat.toFixed(3)));
      beat += note.duration * bpm / 60;
    }
    assert.deepEqual(actual.slice(0, starts.length), starts, id);
  }
});
test('minor-key Lion opens on one continuous call and brings in the chant after the reprise', async () => {
  const { lionTrio, shapeLionCall } = await server.ssrLoadModule('/src/audio/voices/physical/LionTrio.ts');
  const { planUtterance } = await server.ssrLoadModule('/src/audio/voices/physical/articulatory/planner.ts');
  const { song, backing } = lionTrio();
  const plan = planUtterance(song.text, { basePitch: 278, timbre: 1.24, speed: 1, expressiveness: 1.35,
    robotMode: false, chipmunkMode: true, oqBase: 0.58, breathiness: 1, nasalBias: 0 }, { lang: 'uk', song });
  shapeLionCall(plan);
  const start = plan.segs[0].t0;
  assert.ok(plan.segs.find(s => s.isVowel).dur > 3.6);
  for (const [seconds, hz] of [[0.4, 350], [0.7, 389], [1.1, 407], [1.5, 389], [2.2, 457], [3.6, 343], [6.2, 256]]) {
    const pitch = plan.curves.f0[Math.round((start + seconds) * plan.cr)];
    assert.ok(Math.abs(pitch - hz) < 7, seconds + 's: ' + pitch);
  }
  const chant = song.notes.slice(16, 21);
  assert.ok(Math.abs(song.notes.slice(0, 16).reduce((t, n) => t + n.duration, 0) - 15.55) < 0.001);
  assert.deepEqual(chant.map(n => Math.round(1000 * n.duration)), [93, 224, 157, 225, 191]);
  const calls = song.notes.slice(16, 96);
  assert.ok(Math.abs(calls.reduce((sum, n) => sum + n.duration, 0) - 14.08) < 0.001);
  const syllables = plan.segs.filter(s => s.t0 >= start + 15.549 && s.t0 < start + 16.27);
  assert.equal(syllables.filter(s => s.key === 'м').length, 1);
  const tracks = [song, ...backing].map((part, i) => {
    let t = [0, 0.009, 0.017][i];
    return part.notes.map(note => {
      const at = t;
      t += note.duration;
      if (i && note.midi !== undefined && at > 15.55 && at < 29.63)
        assert.match(part.text.slice(note.from, note.to), /^[оеаі]$/i);
      return { at, end: t, midi: note.midi };
    });
  });
  for (let i = 0; i < calls.length; i += 10) {
    const time = tracks[0][16 + i].at + 0.22;
    const pitches = tracks.map(track => track.find(n => n.at <= time && time < n.end)?.midi);
    assert.ok(pitches.every(Number.isFinite));
    assert.equal(new Set(pitches).size, 3);
  }
});

test('translated lyrics retain the score and sing one vowel per note', async () => {
  const { localizedArrangement } = await server.ssrLoadModule('/src/audio/voices/physical/renderStudioVoice.ts');
  const { planUtterance } = await server.ssrLoadModule('/src/audio/voices/physical/articulatory/planner.ts');
  for (const id of ['uk_tin', 'uk_kyshenia', 'ru_ulybka', 'ru_vagon']) {
    const score = lang => localizedArrangement(id, lang);
    const notes = song => song.notes.map(n => [n.midi, n.duration]);
    const texts = new Set();
    for (const lang of ['uk', 'en', 'ru']) {
      const a = score(lang);
      assert.equal(a.lang, lang);
      texts.add(a.song.text);
      assert.deepEqual(notes(a.song), notes(score('uk').song));
      const plan = planUtterance(a.song.text, { basePitch: 278, timbre: 1.24, speed: 1, expressiveness: 1.35,
        robotMode: false, chipmunkMode: true, oqBase: 0.58, breathiness: 1, nasalBias: 0 }, { lang, song: a.song });
      assert.equal(plan.segs.filter(s => s.isVowel).length, a.song.notes.filter(n => n.midi !== undefined).length, id + lang);
    }
    assert.equal(texts.size, 3);
  }
  assert.match(localizedArrangement('uk_lion', 'en').lines.join(' '), /A-wim-ma-we/);
});

test('the quarrel song gives each singer words, a turn and subtitles in every language', async () => {
  const load = path => server.ssrLoadModule(path);
  const { localizedArrangement } = await load('/src/audio/voices/physical/renderStudioVoice.ts');
  const { groupLyricCues } = await load('/src/audio/voices/physical/airwaySong.ts');
  const { prepareSongPlan } = await load('/src/audio/voices/physical/SongPlanner.ts');
  const { scores, pool } = JSON.parse(readFileSync('src/audio/voices/npcSongScores.json', 'utf8'));
  const seconds = song => song.notes.reduce((sum, n) => sum + n.duration, 0);
  const turns = [];
  for (const lang of ['uk', 'en', 'ru']) {
    const { song, lines, backing, backingLines } = localizedArrangement('uk_pidmanula', lang);
    const baked = scores.uk_pidmanula[lang];
    assert.deepEqual([pool[baked.song], pool[baked.lines], pool[baked.backing], pool[baked.backingLines]],
      JSON.parse(JSON.stringify([song, lines, backing, backingLines])), 'run tools/bake-song-scores.mjs');
    const songs = [song, ...backing], { lead, parts } = prepareSongPlan({ song, lang, backing });
    [lead, ...parts].forEach((plan, i) => {
      assert.ok(Math.abs(seconds(songs[i]) - seconds(song)) < 0.001);
      assert.deepEqual(plan.segs.filter(s => s.isVowel).map(s => s.songMidi), songs[i].notes.flatMap(n => n.midi ?? []), lang + i);
      assert.ok(plan.segs.filter(s => s.isVowel).every(s => s.dur >= 0.17), lang + i);
      assert.ok(plan.curves.f0.every(Number.isFinite));
    });
    const cues = groupLyricCues(songs, [lines, ...backingLines], 0);
    cues.forEach((cue, i) => {
      assert.ok(cue.text && cue.end - cue.start > 0.4, cue.text);
      assert.ok(cue.end <= (cues[i + 1]?.start ?? seconds(song)) + 1e-6, cue.text);
    });
    turns.push(cues.map(cue => cue.singer ?? 0).join(''));
  }
  // He complains, she answers, he comes back, then the quarrel line by line.
  assert.deepEqual(turns, Array(3).fill('00000000' + '1' + '0000' + '1111' + '0' + '0000' + '0100' + '00'));
});

test('the simulated voice sings every part in tune, clearly and without thumps', async () => {
  const load = path => server.ssrLoadModule(path);
  const { prepareSongPlan } = await load('/src/audio/voices/physical/SongPlanner.ts');
  const { airwaySinger } = await load('/src/audio/voices/AirwayVoices.ts');
  const { characterVoice } = await load('/src/audio/voices/CharacterVoice.ts');
  const { lively } = await load('/src/audio/voices/physical/airway/lively.mjs');
  const { speakAirway } = await load('/src/audio/voices/physical/airway/voice.mjs'), { OUT_RATE: RATE } = await load('/src/audio/voices/physical/airway/dsp.mjs');
  const { scores, pool } = JSON.parse(readFileSync('src/audio/voices/npcSongScores.json', 'utf8'));
  const boy = airwaySinger(characterVoice(1), {}), girl = airwaySinger(characterVoice(2), {});
  assert.ok(girl.character.pitch > boy.character.pitch + 6);
  const take = (plan, { character: c }) => ({ plan, timbre: 1.24 * c.resonance, basePitch: 278 * 2 ** (c.pitch / 12), oqBase: c.oqBase, bass: 0 });

  for (const id of ['uk_axel', 'uk_ieva', 'uk_tin', 'uk_pidmanula']) {
    const { song, lang, backing } = scores[id].uk, { lead, parts } = prepareSongPlan({ song: pool[song], lang, backing: backing === undefined ? undefined : pool[backing] });
    for (const plan of [lead, ...(parts ?? [])]) {
      const { curves, cr } = lively(take(plan, girl), girl.tuning.speech).plan;
      for (const s of plan.segs) if (s.isVowel) {
        const sung = curves.f0[Math.round((s.t0 + (s.t1 - s.t0) * 0.6) * cr)], cents = 1200 * Math.log2(sung / (440 * 2 ** ((s.songMidi - 69) / 12)));
        assert.ok(Math.abs(cents) < 45, `${id}: ${s.key} at ${s.t0.toFixed(2)} s is ${cents.toFixed(0)} cents off`);
      }
    }
  }

  // Clipped notes before a rest, voiced stops on deep notes and hissing sounds.
  const bass = prepareSongPlan({ song: pool[scores.uk_happy.uk.song], lang: 'uk', backing: pool[scores.uk_happy.uk.backing] }).parts[1];
  const { samples, segs } = speakAirway(take(bass, boy), boy.tuning), rate = RATE;
  const level = (a, b) => { let sum = 1e-12; const i = Math.round(a * rate), j = Math.round(b * rate); for (let n = i; n < j; n++) sum += samples[n] ** 2; return 10 * Math.log10(sum / (j - i)); };
  const body = s => level(s.t0 + (s.t1 - s.t0) * 0.35, s.t0 + (s.t1 - s.t0) * 0.75);
  const vowels = segs.filter(s => s.isVowel).map(body), usual = vowels.toSorted((a, b) => a - b)[vowels.length >> 1];
  assert.ok(Math.min(...vowels) > usual - 8, 'a sung syllable is lost');
  // Whistled notes have no voice. Their silence must not be raised until the sounds beside it overload.
  const whistled = prepareSongPlan({ song: pool[scores.uk_happy.uk.song], lang: 'uk' }).lead;
  for (const s of whistled.segs) if (s.key === 'у') whistled.curves.av.fill(0, Math.ceil(s.t0 * whistled.cr), Math.ceil(s.t1 * whistled.cr));
  const quiet = speakAirway(take(whistled, boy), boy.tuning).samples;
  for (let n = RATE / 24000; n < quiet.length; n++) assert.ok(Math.abs(quiet[n] - quiet[n - RATE / 24000]) < 0.45, `a crack at ${(n / rate).toFixed(3)} s`);
  segs.forEach((s, i) => {
    if (s.key !== 'д' || !segs[i + 1]?.isVowel) return;
    const over = Math.max(level(s.t0 + 0.004, s.t1 - 0.004), level(s.t1 - 0.005, s.t1 + 0.015)) - body(segs[i + 1]);
    assert.ok(over < 5, `д at ${s.t0.toFixed(2)} s thumps ${over.toFixed(1)} dB above its vowel`);
  });
});
