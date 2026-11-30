// Pronunciation dictionary for the fixed English NPC lines.
export const ENGLISH_WORDS = {
    good: ['ґ uh* д'],
    morning: ['м ao* er н ih ng'],
    hello: ['hh ax л ow*'],
    there: ['dh eh* er'],
    hi: ['hh ay*'],
    evening: ['iy* vv н ih ng'],
    all: ['ao* л'],
    done: ['д ah* н'],
    we: ['ww iy', true],
    go: ['ґ ow*'],
    "that's": ['dh ae* т с'],
    you: ['й uw', true],
    got: ['ґ aa* т'],
    it: ['ih т', true],
    right: ['er ay* т'],
    behind: ['б ih hh ay* н д'],
    "i'll": ['ay* л', true],
    wait: ['ww ey* т'],
    here: ['hh ih* er'],
    thank: ['th ae* ng к'],
};

export function englishPhonemes(ukrainian) {
    const vowel = (f1, f2, f3, dur = 0.105, end = undefined) => ({ c: 'V', f1, f2, f3, f4: 3500, dur, end });
    return {
        aa: vowel(720, 1160, 2400),
        ae: vowel(690, 1730, 2500),
        ah: vowel(620, 1350, 2450),
        ao: vowel(505, 865, 2440),
        ax: vowel(450, 1480, 2480, 0.075),
        eh: vowel(555, 1820, 2520),
        ih: vowel(405, 1970, 2750, 0.090),
        iy: vowel(310, 2270, 2970),
        uh: vowel(430, 1110, 2310, 0.090),
        uw: vowel(315, 790, 2240),
        ay: vowel(715, 1350, 2540, 0.145, [325, 2140, 2860]),
        ey: vowel(465, 1920, 2570, 0.136, [300, 2210, 2890]),
        ow: vowel(480, 970, 2410, 0.138, [320, 760, 2210]),
        er: { ...ukrainian['л'], f1: 390, f2: 1280, f3: 1740, av: 0.45 },
        ww: { ...ukrainian['й'], f1: 290, f2: 750, f3: 2250, av: 0.34 },
        ng: { ...ukrainian['н'], f2: 1700, f3: 2120, nz: 1900 },
        vv: { ...ukrainian['ф'], av: 0.27, af: 0.15, voicing: 'voiced' },
        hh: { ...ukrainian['х'], f2: 1480, nf: 1850, af: 0.14, ah: 0.23, voicing: 'unvoiced' },
        th: { ...ukrainian['ф'], nf: 4000, nq: 0.55, af: 0.33, voicing: 'unvoiced' },
        dh: { ...ukrainian['з'], nf: 3700, nq: 0.65, af: 0.18, av: 0.31, voicing: 'voiced' },
    };
}
