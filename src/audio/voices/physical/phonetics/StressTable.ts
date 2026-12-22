/**
 * Word stress packed by tools/ukrainian-stress/build.py and tools/russian-stress/build.py.
 * A key is a reversed word ending; "^" marks the start of the word, so a whole word can be a key.
 * A letter after "^" separates special cases of a word, such as its genitive singular.
 */
export class StressTable {
  private count = 0;
  private codes = new Map<string, number>();
  private starts = new Uint32Array(0);
  private keys = new Uint8Array(0);
  private values = new Uint8Array(0);

  get loaded(): boolean { return this.count > 0; }

  install(raw: Uint8Array): void {
    const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    const n = view.getUint32(0, true), letters = view.getUint32(4, true);
    const alphabet = new Map<string, number>();
    for (let i = 0; i < letters; i++) alphabet.set(String.fromCharCode(view.getUint16(8 + i * 2, true)), i);
    const shared = 8 + letters * 2, added = shared + n, values = added + n;
    [this.starts, this.keys] = unpackKeys(raw.subarray(shared, added), raw.subarray(added, values), raw.subarray(values + n));
    this.codes = alphabet;
    this.values = raw.slice(values, values + n);
    this.count = n;
  }

  /** The value of the longest known ending, or -1. */
  ending(word: string): number {
    if (!this.count) return -1;
    const key = this.encode(word, '^');
    for (let length = key.length; length >= 0; length--) {
      const at = findKey(this.starts, this.keys, key, length);
      if (at >= 0) return this.values[at];
    }
    return -1;
  }

  /** The value stored for this very word and mark, or -1. */
  exact(word: string, mark: string): number {
    const key = this.encode(word, '^' + mark), at = findKey(this.starts, this.keys, key, key.length);
    return at < 0 ? -1 : this.values[at];
  }

  private encode(word: string, tail: string): number[] {
    return Array.from(Array.from(word).reverse().join('') + tail, c => this.codes.get(c) ?? 255);
  }
}

/** Restores sorted keys that were stored without the part shared with the key before. */
export function unpackKeys(shared: Uint8Array, added: Uint8Array, rest: Uint8Array): [starts: Uint32Array<ArrayBuffer>, text: Uint8Array<ArrayBuffer>] {
  const n = shared.length, offsets = new Uint32Array(n + 1);
  for (let i = 0; i < n; i++) offsets[i + 1] = offsets[i] + shared[i] + added[i];
  const text = new Uint8Array(offsets[n]);
  for (let i = 0, from = 0, at = 0, previous = 0; i < n; i++) {
    const start = at, end = offsets[i + 1];
    for (const stop = at + shared[i]; at < stop;) text[at++] = text[previous++];
    while (at < end) text[at++] = rest[from++];
    previous = start;
  }
  return [offsets, text];
}

export function findKey(starts: Uint32Array, keys: Uint8Array, key: ArrayLike<number>, length: number): number {
  let low = 0, high = starts.length - 2;
  while (low <= high) {
    const middle = (low + high) >> 1, at = starts[middle], size = starts[middle + 1] - at;
    let order = 0;
    for (let i = 0; i < length && i < size && !order; i++) order = keys[at + i] - key[i];
    order ||= size - length;
    if (!order) return middle;
    if (order < 0) low = middle + 1;
    else high = middle - 1;
  }
  return -1;
}
