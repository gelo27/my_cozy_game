"""Builds src/audio/voices/physical/phonetics/ukrainian-stress.bin.

    python -I -X utf8 tools/ukrainian-stress/build.py ukrainian_word_stress-2.1.0-py3-none-any.whl

The wheel comes from https://pypi.org/project/ukrainian-word-stress/ (MIT). Only its
data file is read, no code from it runs. Every word form is turned into the shortest
word ending that still predicts its stress, so the table is small, stays exact for the
dictionary and also gives a good guess for words that the dictionary lacks.
"""
import collections, gzip, itertools, pathlib, struct, sys, zipfile

VOWELS = set('аоуеиіяюєї')
OUT = pathlib.Path(__file__).resolve().parents[2] / 'src/audio/voices/physical/phonetics/ukrainian-stress.bin'


class Reader:
    """Minimal reader for the MARISA trie format."""
    def __init__(self, data):
        assert data[:15] == b'We love Marisa.'
        self.d, self.p = data, 16

    def num(self, fmt):
        v = struct.unpack_from(fmt, self.d, self.p)[0]
        self.p += struct.calcsize(fmt)
        return v

    def vec(self):
        n = self.num('<Q')
        b = self.d[self.p:self.p + n]
        self.p += n + (8 - n % 8) % 8
        return b

    def bits(self):
        b = self.vec()
        n, ones = self.num('<I'), self.num('<I')
        for _ in range(3): self.vec()
        s = bin(int.from_bytes(b, 'little'))[2:].zfill(len(b) * 8)[::-1][:n] if b else ''
        assert s.count('1') == ones
        return s.encode().translate(bytes.maketrans(b'01', b'\0\1'))

    def flat(self):
        b = self.vec()
        w, _, n = self.num('<I'), self.num('<I'), self.num('<Q')
        mask = (1 << w) - 1
        return [(int.from_bytes(b[i * w >> 3:(i * w >> 3) + 9], 'little') >> (i * w & 7)) & mask for i in range(n)]


class Trie:
    def __init__(self, r):
        louds, self.term, link = r.bits(), r.bits(), r.bits()
        self.bases, extras, self.tail, self.tail_end = r.vec(), r.flat(), r.vec(), r.bits()
        self.next = Trie(r) if any(link) and not self.tail else None
        r.vec(); r.num('<I'); r.num('<I')
        self.link, k = [-1] * len(link), 0
        for i, on in enumerate(link):
            if on:
                self.link[i] = self.bases[i] | (extras[k] if k < len(extras) else 0) << 8
                k += 1
        self.parent, node, child = [0] * len(link), -1, 0
        for bit in louds:
            if not bit: node += 1
            else:
                if node >= 0: self.parent[child] = node
                child += 1
        self.memo = {}

    def edge(self, i):
        at = self.link[i]
        if at < 0: return self.bases[i:i + 1]
        if self.next: return self.next.climb(at)
        end = self.tail_end.index(1, at) + 1 if self.tail_end else self.tail.index(0, at)
        return self.tail[at:end]

    def climb(self, i):
        if i not in self.memo:
            out, j = b'', i
            while j: out, j = out + self.edge(j), self.parent[j]
            self.memo[i] = out
        return self.memo[i]

    def entries(self):
        full = [b''] * len(self.parent)
        for i in range(len(full)):
            if i: full[i] = full[self.parent[i]] + self.edge(i)
            if self.term[i]:
                key, value = full[i].split(b'\xff', 1)
                yield key.decode(), value


SG, PL, NOM, GEN, DAT, ACC, INS, LOC, VOC = 0x11, 0x12, 0x20, 0x21, 0x22, 0x23, 0x24, 0x25, 0x26
NOUN, VERB, ADJ, PROPN = (0x61, 0x6a), 0x67, 0x62, 0x68


def weight(word, tags):
    """How likely this reading is when the context says nothing."""
    if not tags: return 10  # pronouns carry no tags
    if any(t in tags for t in (0x63, 0x64, 0x65, 0x66, 0x69, 0x6b, 0x6c)): return 10
    if PROPN in tags: return 1
    # An imperative such as гори́ is rarer than the noun го́ри; other verb forms are common.
    if VERB in tags: return 5.5 if SG in tags and word[-1] in 'иій' else 7.5
    if ADJ in tags: return 6.9 if NOM in tags or ACC in tags else 4.5
    if VOC in tags: return .5
    if NOM in tags or ACC in tags and word[-1] in 'ую': return 7 if SG in tags else 6
    if ACC in tags: return 6
    return 5 if GEN in tags else 4


def suffix_rules(words):
    rows = sorted((w[::-1] + '^', v) for w, v in words.items())
    rules = []

    def build(lo, hi, d):
        first = rows[lo][0]
        if all(rows[i][1] == rows[lo][1] for i in range(lo + 1, hi)): return {rows[lo][1]}, first[:d], ()
        kids, i = [], lo
        while i < hi:
            j = i + 1
            while j < hi and rows[j][0][d] == rows[i][0][d]: j += 1
            kids.append(build(i, j, d + 1))
            i = j
        if len(kids) == 1: return kids[0][0], first[:d], kids[0][2]
        votes = collections.Counter(v for k in kids for v in k[0])
        top = max(votes.values())
        return {v for v in votes if votes[v] == top}, first[:d], kids

    def emit(node, current):
        if current not in node[0]:
            current = min(node[0])
            rules.append((node[1], current))
        for kid in node[2]: emit(kid, current)

    emit(build(0, len(rows), 0), -1)
    return rules


def guess(rules, word):
    key = word[::-1] + '^'
    for n in range(len(key), -1, -1):
        if key[:n] in rules: return rules[key[:n]]


def pack(rules, out):
    """Writes the table that phonetics/StressTable.ts reads."""
    alphabet = sorted({c for key, _ in rules for c in key})
    code = {c: i for i, c in enumerate(alphabet)}
    shared, added, stress, text, previous = bytearray(), bytearray(), bytearray(), bytearray(), ''
    for key, v in rules:
        n = 0
        while n < min(len(key), len(previous)) and key[n] == previous[n]: n += 1
        shared.append(n); added.append(len(key) - n); stress.append(v)
        text += bytes(code[c] for c in key[n:])
        previous = key
    raw = struct.pack('<II', len(rules), len(alphabet)) + ''.join(alphabet).encode('utf-16-le') + shared + added + stress + text
    packed = gzip.compress(raw, 9, mtime=0)
    out.write_bytes(packed)
    return packed


def load(path):
    data = zipfile.ZipFile(path).read('ukrainian_word_stress/data/stress.trie')
    entries = list(Trie(Reader(data)).entries())
    plain, choices = {}, {}
    # An ordinary word wins over a name with the same spelling.
    for word, value in sorted(entries, key=lambda e: e[0] != e[0].lower()):
        key = word.lower().replace("'", '')
        vowels = [i for i, c in enumerate(word.lower()) if c in VOWELS]
        if '-' in key or len(vowels) < 2 or key in plain or key in choices: continue
        readings = []
        for part in value.split(b'\xff') if b'\xff' in value else [value]:
            at, _, tags = part.partition(b'\xfe')
            # Where two stresses are allowed, or a compound has a second one, keep the last.
            if at and at[-1] - 1 in vowels: readings.append((len(vowels) - 1 - vowels.index(at[-1] - 1), tags))
        if not readings: continue
        if len({v for v, _ in readings}) == 1: plain[key] = readings[0][0]
        else: choices[key] = readings
    return plain, choices


def main(path):
    plain, choices = load(path)
    known = dict(suffix_rules(plain))
    extra, words = [], dict(plain)
    for word, readings in choices.items():
        score = collections.defaultdict(float)
        for v, tags in readings: score[v] = max(score[v], weight(word, tags))
        likely = guess(known, word)
        words[word] = max(score, key=lambda v: (score[v], v == likely, -v))
        # до руки́ against ру́ки ("s", genitive), на мосту́ against мо́сту ("l", locative).
        for case, mark in (GEN, 's'), (LOC, 'l'):
            found = {v for v, t in readings if any(n in t for n in NOUN) and SG in t and case in t}
            if word == 'душі': found = {0}
            if word in ('полі', 'селі'): continue  # на по́лі, not the rare pole or sel
            if len(found) == 1 and words[word] not in found: extra.append((word[::-1] + '^' + mark, found.pop()))
    rules = sorted(suffix_rules(words) + extra)
    packed = pack(rules, OUT)
    print(f'{len(words)} words, {len(choices)} with several stresses, {len(extra)} case forms, {len(rules)} rules, {len(packed)} bytes')
    if '--check' not in sys.argv: return
    # Hold out whole families of words to see how well unknown ones are guessed.
    family = lambda w: sum(map(ord, w[:4])) % 20 == 0
    trained = dict(suffix_rules({w: v for w, v in plain.items() if not family(w)}))
    held = [(w, v) for w, v in plain.items() if family(w)]
    print(f'unseen word families guessed: {sum(guess(trained, w) == v for w, v in held) / len(held):.1%} of {len(held)}')


if __name__ == '__main__': main(sys.argv[1])
