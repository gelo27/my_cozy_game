import type { IntentKey } from './physical/phonetics/ukrainian';
import { readTextMarks } from './physical/phonetics/textMarks';

// Words that say outright how the speaker feels. A line that holds one is said with that feeling, whatever
// its dialogue intent, since the words and the voice must not disagree.
const cues: [IntentKey, RegExp][] = [
  // Words with an everyday meaning as well («досить добре», «хватит ли», "enough seed") count only in their angry turn.
  ['scared', /(?:^|[^\p{L}])(?:бою(?:ся|сь)|страшно|рятуйте|лишенько|жах|спасите|ужас|(?:i'?m|i am) (?:so )?(?:scared|afraid|frightened)|terrified)(?!\p{L})/u],
  ['angry', /(?:^|[^\p{L}])(?:досить\s*!|(?:вже|з мене) досить|досить вже|відчепис[ья]|набридло|дратує|як ти смієш|геть звідси|злюся|хватит\s*!|(?:с меня|уже) хватит|хватит уже|отстань|надоело|бесит|как ты смеешь|убирайся|злюсь|(?:that'?s )?enough\s*!|enough (?:already|of this)|how dare|leave me alone|get out|(?:i'?m|i am) (?:so )?angry|so annoying)(?!\p{L})/u],
];

// Laughter written into a line («Ха-ха, ну ти й жартівник!») carries over into the words around it.
// Tears are named, never guessed: «плачу» is also "I pay".
const laugh = /(?:^|[^\p{L}])(?:(?:[хx][аaеeіiиh][-‑ ]?){2,}[хx]?|(?:hah?|heh|hih)(?:[-‑ ]?ha|[-‑ ]?he|[-‑ ]?hi)+)(?!\p{L})/giu;
const tears = /(?:^|[^\p{L}])(?:крізь сльози|плачучи|ридаю|ридає|схлип\p{L}*|сквозь сл[её]зы|рыдаю|всхлип\p{L}*|(?:i'?m|i am) crying|sobs?|sobbing)(?!\p{L})/u;

/** The feeling the words of a line name, if they name one. */
export function feltIn(text: string): IntentKey | undefined {
  // A face the writer drew («:)», «:(», «:D») is the plainest sign of all.
  const face = readTextMarks(text).mood;
  if (face) return face;
  const plain = text.toLowerCase().replace(/[’`]/g, "'").replace(/\u0301/g, '');
  if (tears.test(plain)) return 'crying';
  if (plain.search(laugh) >= 0 && /\p{L}{2,}/u.test(plain.replace(laugh, ' '))) return 'laughing'; // search ignores lastIndex.
  return cues.find(([, re]) => re.test(plain))?.[0];
}
