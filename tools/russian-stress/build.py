"""Builds src/audio/voices/physical/phonetics/russian-stress.bin.

    python -I -X utf8 tools/russian-stress/build.py <folder with nouns.csv, adjectives.csv, verbs.csv, others.csv>

The tables come from https://github.com/Badestrand/russian-dictionary (OpenRussian.org, CC BY-SA 4.0).
A value is the stressed vowel counted from the end, plus 16 where that vowel is ё written as е.
"^s" holds the genitive singular where it differs (у руки́), "^y" one-syllable words with ё (лёд).
"""
import collections, csv, importlib.util, math, pathlib, re, sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('shared', ROOT / 'tools/ukrainian-stress/build.py')
shared = importlib.util.module_from_spec(spec); spec.loader.exec_module(shared)
OUT = ROOT / 'src/audio/voices/physical/phonetics/russian-stress.bin'
VOWELS = set('аоуэыияюеё')
YO = 16
# How likely a reading is when the context says nothing.
WEIGHT = dict(others=9, infinitive=8, sg_nom=7.2, pl_nom=6.2, sg_acc=6, pl_acc=5.4, sg_gen=5.2, presfut=7, past=7, imperative=5.4, decl=6.9, short=4.6, comparative=6)


def readings(folder):
    for kind in ('others', 'nouns', 'adjectives', 'verbs'):
        with open(pathlib.Path(folder) / f'{kind}.csv', encoding='utf8', newline='') as f:
            for rank, row in enumerate(csv.DictReader(f, delimiter='\t', quoting=csv.QUOTE_NONE)):
                for column, text in row.items():
                    if not column or not text or column in ('bare', 'translations_en', 'translations_de', 'gender', 'partner', 'animate', 'indeclinable', 'sg_only', 'pl_only', 'aspect'): continue
                    # The base form repeats a better described column.
                    if column == 'accented' and kind in ('nouns', 'adjectives') and (row.get('sg_nom') or row.get('decl_m_nom')): continue
                    tag = kind if kind == 'others' else 'infinitive' if kind == 'verbs' and column == 'accented' else column
                    weight = WEIGHT.get(tag) or WEIGHT.get(tag.split('_')[0], 4.5)
                    for form in re.split(r'[,;/]\s*', text):
                        form = form.strip().lower()
                        if re.fullmatch(r"[а-яё']+", form): yield form, column, weight - 0.9 * math.log10(rank + 30)


def main(folder):
    found, genitive = collections.defaultdict(lambda: collections.defaultdict(lambda: -99.0)), collections.defaultdict(set)
    for form, column, weight in readings(folder):
        word, at = '', -1
        for c in form:
            if c == "'": at = len(word) - 1
            else: word += c
        vowels = [i for i, c in enumerate(word) if c in VOWELS]
        if 'ё' in word and (at < 0 or word[at] != 'ё'): at = word.index('ё')
        if not vowels or at not in vowels:
            if len(vowels) != 1: continue
            at = vowels[0]
        value = len(vowels) - 1 - vowels.index(at) + (YO if word[at] == 'ё' else 0)
        key = word.replace('ё', 'е')
        found[key][value] = max(found[key][value], weight)
        if column == 'sg_gen': genitive[key].add(value)
    many, single = {}, []
    for word, options in found.items():
        best = max(options, key=lambda v: (options[v], -v))
        if sum(c in VOWELS for c in word) > 1: many[word] = best
        elif best >= YO: single.append((word[::-1] + '^y', best))
    extra = [(w[::-1] + '^s', next(iter(v))) for w, v in genitive.items() if w in many and len(v) == 1 and many[w] not in v]
    rules = sorted(shared.suffix_rules(many) + single + extra)
    packed = shared.pack(rules, OUT)
    print(f'{len(many)} words, {sum(len(o) > 1 for o in found.values())} with several stresses, {len(extra)} genitives, {len(single)} short with ё, {len(rules)} rules, {len(packed)} bytes')


main(sys.argv[1])
