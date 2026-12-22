import { findKey, unpackKeys } from './StressTable';

// Pronunciations from the CMU dictionary, packed by tools/english-words/build.py.
let starts = new Uint32Array(0), letters = new Uint8Array(0);
let sounds: string[] = [];
let firsts = new Uint32Array(0), phones = new Uint8Array(0);

export function installEnglishWords(raw: Uint8Array): void {
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const n = view.getUint32(0, true), named = 12 + view.getUint32(4, true), size = view.getUint32(8, true);
  const added = named + n, counts = added + n, text = counts + n;
  sounds = new TextDecoder().decode(raw.subarray(12, named)).split(' ');
  firsts = new Uint32Array(n + 1);
  for (let i = 0; i < n; i++) firsts[i + 1] = firsts[i] + raw[counts + i];
  phones = raw.slice(text + size);
  [starts, letters] = unpackKeys(raw.subarray(named, added), raw.subarray(added, counts), raw.subarray(text, text + size));
}

/** Sounds of a word, the stressed vowel marked with "*", or nothing while the dictionary is not loaded. */
export function dictionarySounds(word: string): string[] | undefined {
  const at = findKey(starts, letters, Array.from(word, c => c.charCodeAt(0)), word.length);
  return at < 0 ? undefined : Array.from(phones.subarray(firsts[at], firsts[at + 1]), code => sounds[code]);
}
