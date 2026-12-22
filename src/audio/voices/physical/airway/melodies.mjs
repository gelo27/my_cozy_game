// Sentence tunes of English and Russian: semitones around the middle of the voice at the beginning,
// centre and end of a vowel. "asking" is a question that names what it asks for (what, где) or ends a choice.

// English after the ToBI descriptions: H* L-L% statements, L* H-H% yes-no questions, a fall-rise before a comma.
const en = {
  statement: { start: [0.4, 0.6, 0.8], first: [2, 3.4, 2.8], accent: [1, 1.7, 1.1], valley: [0.3, 0, -0.3],
    nucleus: [0.6, 0.8, -1.6], nucleusLast: [0.8, -0.2, -4.4], after: [-3, -4.2, -4.8], afterLast: [-4.2, -5.4, -6.4] },
  exclaim: { start: [0.6, 0.9, 1.2], first: [2.8, 4.4, 3.6], accent: [1.6, 2.4, 1.7], valley: [0.8, 0.5, 0.1],
    nucleus: [2, 2.8, -0.4], nucleusLast: [2.4, 1.6, -4], after: [-2.6, -4, -4.8], afterLast: [-3.8, -5.2, -6.4] },
  asking: { start: [1.8, 2, 2.4], first: [2.8, 4.2, 3.2], accent: [1, 1.5, 0.9], valley: [0.6, 0.2, -0.2],
    nucleus: [1, 1.4, -1.2], nucleusLast: [1.4, 0.4, -3.6], after: [-2.6, -3.8, -4.4], afterLast: [-3.8, -4.8, -5.6] },
  question: { start: [0.8, 0.8, 0.8], first: [0.8, 1.4, 1], accent: [0.3, 0.6, 0.2], valley: [0.2, -0.1, -0.5],
    nucleus: [-1.4, -1.2, 0.8], nucleusLast: [-1.4, 0.6, 5], after: [1.8, 2.7, 3.3], afterLast: [3.2, 4.6, 6.4] },
  comma: { start: [0.6, 0.8, 1], first: [1.8, 3, 2.6], accent: [1.2, 1.8, 1.3], valley: [0.8, 0.5, 0.2],
    nucleus: [1.8, 2.4, 0.6], nucleusLast: [2.2, 1.2, 1.9], after: [-0.4, -0.8, -0.6], afterLast: [-0.8, -0.4, 0.8] },
};

// Russian after Bryzgunova: ИК-1 statements, ИК-2 questions with a question word, ИК-3 yes-no questions,
// whose whole meaning is the sharp rise on one stressed vowel, a smaller rise before a comma, ИК-5 exclamations.
const ru = {
  statement: { start: [0.2, 0.4, 0.7], first: [1.8, 3, 2.6], accent: [0.9, 1.5, 1], valley: [0.3, 0, -0.4],
    nucleus: [0.8, -0.6, -3], nucleusLast: [0.6, -1.2, -4.8], after: [-3.8, -4.6, -5.2], afterLast: [-4.6, -5.6, -6.4] },
  exclaim: { start: [0.6, 1, 1.6], first: [2.8, 4.6, 4.2], accent: [2, 2.8, 2.3], valley: [1.6, 1.4, 1],
    nucleus: [2.6, 2.6, -0.8], nucleusLast: [2.8, 1.4, -3.8], after: [-2.8, -4, -4.8], afterLast: [-4, -5.2, -6.2] },
  asking: { start: [1.4, 1.8, 2.4], first: [3, 4.4, 3.4], accent: [0.8, 1.3, 0.8], valley: [0.4, 0, -0.4],
    nucleus: [1.8, 1.6, -1.2], nucleusLast: [1.8, 0.4, -3.6], after: [-2.8, -3.8, -4.4], afterLast: [-3.8, -4.8, -5.6] },
  question: { start: [0.2, 0.2, 0.2], first: [0.8, 1.3, 0.9], accent: [0.2, 0.5, 0.2], valley: [0, -0.3, -0.6],
    nucleus: [0.4, 3.8, 6.2], nucleusLast: [0, 3.2, 5.2], after: [-0.4, -2.2, -3], afterLast: [-2.6, -3.8, -4.4] },
  comma: { start: [0.3, 0.5, 0.7], first: [1.6, 2.6, 2.2], accent: [0.9, 1.4, 1], valley: [0.4, 0.1, -0.2],
    nucleus: [0.6, 2.6, 3.6], nucleusLast: [0.6, 2, 3.2], after: [1.4, 0.4, -0.2], afterLast: [0.2, -0.6, -1] },
};

// Where the planner puts the centre of the same syllables on average, over eighty captured phrases of each language.
const planned = {
  en: {
    statement: { start: 1.5, first: 3.7, accent: 0.2, valley: -0.1, nucleus: 7.3, nucleusLast: 5.1, after: -4.4, afterLast: -8.8 },
    exclaim: { start: 2.7, first: 1.8, accent: -2, valley: -0.9, nucleus: 9.3, nucleusLast: 4.7, afterLast: -5.6 },
    asking: { start: 2.3, first: 3.7, accent: 1.8, valley: 1.5, nucleus: 7.7, after: -3.7, afterLast: -7.2 },
    question: { start: 1.3, first: 2.5, accent: 0.1, valley: -1.1, nucleus: -2.8, nucleusLast: 0.7, after: 4.8, afterLast: 8.9 },
    comma: { start: -0.9, first: 2, accent: -0.3, valley: -0.2, nucleus: 3.8, nucleusLast: 4.2, afterLast: 3.4 },
  },
  ru: {
    statement: { start: 2.7, first: 3.7, accent: 0.9, valley: -0.5, nucleus: 5, nucleusLast: 0.7, after: -8.3, afterLast: -13.7 },
    exclaim: { start: 1.1, first: 2.3, valley: 1.1, nucleus: 8.4, nucleusLast: 6.4, after: -6, afterLast: -6.9 },
    asking: { start: 0.9, first: 4.1, accent: 1.5, valley: 0.9, nucleus: 7, nucleusLast: 1.5, afterLast: -10 },
    question: { start: 2.9, first: 3.4, accent: 0.9, valley: 0.5, nucleus: 8.7, nucleusLast: 13.2, after: -2.6, afterLast: -5.8 },
    comma: { start: -0.4, first: 1.1, accent: -1.9, valley: -2.3, nucleus: 4, nucleusLast: 2.4, after: 1.9, afterLast: 4.3 },
  },
};

// The tables hold an even reading. These two young voices speak livelier than that.
const wider = table => Object.fromEntries(Object.entries(table).map(([kind, roles]) =>
  [kind, Object.fromEntries(Object.entries(roles).map(([role, bend]) => [role, bend.map(v => v * 1.3)]))]));

export const melodies = { en: { live: wider(en), planned: planned.en }, ru: { live: wider(ru), planned: planned.ru } };
