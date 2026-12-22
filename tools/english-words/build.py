"""Builds src/audio/voices/physical/phonetics/english-words.bin.

    python -I -X utf8 tools/english-words/build.py cmudict.dict

The CMU Pronouncing Dictionary comes from https://github.com/cmusphinx/cmudict (BSD, see LICENSE here).
Forms such as "planted" that english.ts derives from "plant" on its own are left out.
"""
import gzip, pathlib, re, struct, sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
OUT = ROOT / 'src/audio/voices/physical/phonetics/english-words.bin'
VOWELS = 'iy ih eh ae aa ao ah uh uw er axr ax ey ay oy aw ow'.split()
SOUNDS = VOWELS + ['*' + v for v in VOWELS] + 'm n ng l r w y f v th dh s z sh zh ch jh hh p b t d k g'.split()
VOICELESS, HISSING = {'p', 't', 'k', 'f', 'th', 's', 'sh', 'ch'}, {'s', 'z', 'sh', 'zh', 'ch', 'jh'}


def sound(p):
    name, stress = re.fullmatch(r'([A-Z]+)(\d?)', p).groups()
    name = name.lower()
    if stress == '0': name = {'ah': 'ax', 'er': 'axr'}.get(name, name)
    return ('*' if stress == '1' else '') + name


def derive(word, words):
    """The same steps as lookupWithMorphology in english.ts."""
    def stems(stem): return [stem, stem + 'e', stem[:-1] if len(stem) > 2 and stem[-1] == stem[-2] else '']
    def first(options): return next((words[o] for o in options if o in words), None)
    if len(word) > 2 and word.endswith("'s"):
        base = first([word[:-2]])
        if base: return base + (['ih', 'z'] if base[-1] in HISSING else ['s'] if base[-1] in VOICELESS else ['z'])
    if len(word) > 4 and word.endswith('ing'):
        base = first(stems(word[:-3]))
        if base: return base + ['ih', 'ng']
    if len(word) > 3 and word.endswith('ed'):
        base = first(stems(word[:-2]))
        if base: return base + (['ih', 'd'] if base[-1] in 'td' else ['t'] if base[-1] in VOICELESS else ['d'])
    if len(word) > 2 and word.endswith('s') and not word.endswith('ss'):
        options = [word[:-2], word[:-1]] if word.endswith('es') else [word[:-1]]
        if word.endswith('ies') and len(word) > 4: options.insert(0, word[:-3] + 'y')
        base = first(options)
        if base: return base + (['ih', 'z'] if base[-1] in HISSING else ['s'] if base[-1] in VOICELESS else ['z'])
    if len(word) > 4 and word.endswith('ly'):
        base = first([word[:-2]])
        if base: return base + ['l', 'iy']
    if len(word) > 4 and word.endswith('er'):
        base = first(stems(word[:-2]))
        if base: return base + ['axr']


words = {}
for line in open(sys.argv[1], encoding='utf8'):
    word, *sounds = line.split('#')[0].split()
    if re.fullmatch(r"[a-z][a-z']*", word) and word not in words: words[word] = [sound(p) for p in sounds]
alike = lambda a: [{'ih': 'ax'}.get(s, s) for s in a]
kept = {}
# Short words first: every stem is decided before the forms made from it.
for word in sorted(words, key=lambda w: (len(w), w)):
    guess = derive(word, words)
    if not guess or alike(guess) != alike(words[word]): kept[word] = words[word]
# A form may lean on a stem that was itself left out. Keep whatever does not come back exactly.
def restore(word, depth=0):
    if word in kept: return kept[word]
    class View(dict):
        def __contains__(self, w): return w != word and w in kept
        def __getitem__(self, w): return kept[w]
    return derive(word, View())
for word in sorted(words, key=lambda w: (len(w), w)):
    back = restore(word)
    if not back or alike(back) != alike(words[word]): kept[word] = words[word]

rows, shared, added, counts, text, sounds, previous = sorted(kept.items()), bytearray(), bytearray(), bytearray(), bytearray(), bytearray(), ''
for word, phones in rows:
    n = 0
    while n < min(len(word), len(previous)) and word[n] == previous[n]: n += 1
    shared.append(n); added.append(len(word) - n); counts.append(len(phones))
    text += word[n:].encode(); sounds += bytes(SOUNDS.index(p) for p in phones)
    previous = word
names = ' '.join(SOUNDS).encode()
packed = gzip.compress(struct.pack('<III', len(rows), len(names), len(text)) + names + shared + added + counts + text + sounds, 9, mtime=0)
OUT.write_bytes(packed)
print(f'{len(words)} words, {len(rows)} stored, {len(packed)} bytes')
