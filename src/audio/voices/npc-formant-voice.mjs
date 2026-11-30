// Formant synthesis and prosody adapted from the supplied web_audio_api_v4.html.
// Shared by the offline sprite baker and the worker for custom stress.
import { ENGLISH_WORDS, englishPhonemes } from './npc-english-phonemes.mjs';
import { stressVowels } from './npc-stress.mjs';

// ---------- Допоміжна доріжка параметра: якорні точки → плавна крива ----------
class Track {
    constructor(def = 0) { this.p = []; this.def = def; }
    add(t, v) { this.p.push([t, v]); return this; }
    sample(N, cr) {
        const out = new Float32Array(N);
        if (!this.p.length) { out.fill(this.def); return out; }
        const q = this.p.map((a, i) => [a[0], a[1], i]).sort((a, b) => a[0] - b[0] || a[2] - b[2]);
        let j = 0;
        for (let i = 0; i < N; i++) {
            const t = i / cr;
            while (j < q.length - 1 && q[j + 1][0] <= t) j++;
            if (t <= q[0][0]) { out[i] = q[0][1]; continue; }
            if (j >= q.length - 1) { out[i] = q[q.length - 1][1]; continue; }
            const t0 = q[j][0], t1 = q[j + 1][0];
            const s = t1 > t0 ? (t - t0) / (t1 - t0) : 1;
            const e = s * s * (3 - 2 * s);               // smoothstep: без зламів у контурі
            out[i] = q[j][1] + (q[j + 1][1] - q[j][1]) * e;
        }
        return out;
    }
}

// ---------- Словники ----------
const VOWELS = 'аоуеиіяюєї';
const APOSTROPHES = ["'", '’', 'ʼ', '`'];
const DIGIT_WORDS = ['нуль', 'один', 'два', 'три', 'чотири', "п'ять", 'шість', 'сім', 'вісім', "дев'ять"];

// Односкладові службові слова — зливаються з сусіднім словом і не несуть наголосу
const FUNC_WORDS = new Set(['і', 'й', 'в', 'у', 'на', 'з', 'із', 'зі', 'до', 'та', 'що', 'не', 'ні', 'я', 'ти',
    'ми', 'ви', 'це', 'як', 'від', 'по', 'за', 'при', 'про', 'для', 'чи', 'бо', 'ж', 'б', 'би', 'ще', 'а', 'о', 'к', 'без', 'над', 'під', 'між']);

// Питальні слова: фраза з ними закінчується спадом, а не підйомом
const WH_WORDS = new Set(['де', 'куди', 'звідки', 'коли', 'чому', 'хто', 'що', 'який', 'яка', 'яке', 'які', 'скільки', 'як', 'навіщо', 'звідки']);

// Індекс наголошеної голосної (0 — перша). Редагуйте/доповнюйте під свої тексти.
const STRESS_DICT = {
    'привіт': 1, 'сьогодні': 1, 'чудовий': 1, 'чудово': 1, 'усі': 1, 'всі': 0, 'модулі': 0, 'мовлення': 0,
    'синтезатор': 2, 'працює': 2, 'система': 1, 'стабільно': 1, 'активовано': 1, 'дякую': 0, 'будь': 0,
    'ласка': 0, 'добрий': 0, 'добре': 0, 'справи': 0, 'твої': 1, 'мене': 1, 'тебе': 1, 'тобі': 1, 'мені': 1,
    'слова': 1, 'мова': 0, 'україна': 2, 'українською': 2, 'розумію': 2, 'багато': 1, 'завжди': 0, 'вмію': 0,
    'чітко': 0, 'вимовляти': 2, 'слово': 0, 'слів': 0, 'чуєш': 0, 'зараз': 0, 'питання': 1, 'інтонація': 2,
    'базі': 1, 'сімя': 1, 'один': 1, 'веб': 0, 'аудіо': 1, 'день': 0, 'роботу': 1, 'готовий': 1, 'фразу': 0
};

const SOFT_BLOCK = new Set(['ж', 'ш', 'ч', 'щ', 'й']);          // ці приголосні не пом'якшуються
const DEAFEN = { 'б': 'п', 'д': 'т', 'г': 'х', 'ґ': 'к', 'ж': 'ш', 'з': 'с' };
const VOICEN = { 'п': 'б', 'т': 'д', 'х': 'г', 'к': 'ґ', 'ш': 'ж', 'с': 'з' };
const VOICED_OBS = new Set(['б', 'д', 'г', 'ґ', 'ж', 'з']);
const VOICELESS_OBS = new Set(['п', 'т', 'к', 'х', 'с', 'ш', 'ф', 'ц', 'ч']);

const UkText = (() => {
    const U_M = ['', 'одИн', 'два', 'трИ', 'чотИри', "п'Ять", 'шІсть', 'сІм', 'вІсім', "дЕв'ять"];
    const U_F = ['', 'однА', 'дві', ...U_M.slice(3)], U_N = ['', 'однЕ', 'дві', ...U_M.slice(3)];
    const TEENS = ['дЕсять', 'одинАдцять', 'дванАдцять', 'тринАдцять', 'чотирнАдцять', "п'ятнАдцять", 'шістнАдцять', 'сімнАдцять', 'вісімнАдцять', "дев'ятнАдцять"];
    const TENS = ['', '', 'двАдцять', 'трИдцять', 'сОрок', "п'ятдесЯт", 'шістдесЯт', 'сімдесЯт', 'вісімдесЯт', "дев'янОсто"];
    const HUND = ['', 'сто', 'двІсті', 'трИста', 'чотИриста', "п'ятсОт", 'шістсОт', 'сімсОт', 'вісімсОт', "дев'ятсОт"];
    const TH = ['тИсяча', 'тИсячі', 'тИсяч'], MI = ['мільйОн', 'мільйонИ', 'мільйонІв'], MD = ['мільЯрд', 'мільярдИ', 'мільярдІв'];
    const form = (n, f) => { const a = n % 100, b = n % 10; return (a >= 11 && a <= 14) ? f[2] : b === 1 ? f[0] : (b >= 2 && b <= 4) ? f[1] : f[2]; };
    const below1000 = (n, g) => {
        const U = [U_M, U_F, U_N][g], w = [], h = Math.floor(n / 100), r = n % 100;
        if (h) w.push(HUND[h]);
        if (r >= 20) { w.push(TENS[Math.floor(r / 10)]); if (r % 10) w.push(U[r % 10]); }
        else if (r >= 10) w.push(TEENS[r - 10]); else if (r) w.push(U[r]);
        return w;
    };
    const cardinal = (n, g = 0) => {
        if (n === 0) return ['нУль'];
        const w = [];
        for (const [v, nm, gg] of [[Math.floor(n / 1e9) % 1000, MD, 0], [Math.floor(n / 1e6) % 1000, MI, 0], [Math.floor(n / 1e3) % 1000, TH, 1], [n % 1000, null, g]]) {
            if (!v) continue;
            if (nm === TH && v === 1) { w.push(TH[0]); continue; }
            w.push(...below1000(v, gg)); if (nm) w.push(form(v, nm));
        }
        return w;
    };
    const OG = ['', 'пЕршого', 'дрУгого', 'трЕтього', 'четвЕртого', "п'Ятого", 'шОстого', 'сьОмого', 'вОсьмого', "дев'Ятого", 'десЯтого', 'одинАдцятого', 'дванАдцятого', 'тринАдцятого', 'чотирнАдцятого', "п'ятнАдцятого", 'шістнАдцятого', 'сімнАдцятого', 'вісімнАдцятого', "дев'ятнАдцятого"];
    const OGT = ['', '', 'двадцЯтого', 'тридцЯтого', 'сороковОго', "п'ятдесЯтого", 'шістдесЯтого', 'сімдесЯтого', 'вісімдесЯтого', "дев'яностОго"];
    const ordinal = (n, loc) => {      // родовий/місцевий відмінок («2026 р.» → «дві тисячі двадцять шостого/шостому»)
        const r = n % 100;
        if (!r) return n === 2000 ? ['двохтИсячного'] : cardinal(n);
        const w = n - r ? cardinal(n - r) : [];
        if (r < 20) w.push(OG[r]); else if (r % 10) w.push(TENS[Math.floor(r / 10)], OG[r % 10]); else w.push(OGT[r / 10]);
        if (loc) w[w.length - 1] = w[w.length - 1].replace(/ого$/, 'ому');
        return w;
    };
    // одиниці: [форми (1 / 2-4 / 5+), рід числівника]
    const UNITS = {
        'грн': [['грИвня', 'грИвні', 'грИвень'], 1], 'коп': [['копІйка', 'копІйки', 'копІйок'], 1],
        'км': [['кіломЕтр', 'кіломЕтри', 'кіломЕтрів'], 0], 'кг': [['кілогрАм', 'кілогрАми', 'кілогрАмів'], 0],
        'см': [['сантимЕтр', 'сантимЕтри', 'сантимЕтрів'], 0], 'мм': [['мілімЕтр', 'мілімЕтри', 'мілімЕтрів'], 0],
        'м': [['мЕтр', 'мЕтри', 'мЕтрів'], 0], '%': [['відсОток', 'відсОтки', 'відсОтків'], 0],
        'тис': [TH, 1], 'млн': [MI, 0], 'млрд': [MD, 0]
    };
    const UNIT_RE = /^\s*(грн|коп|км|кг|см|мм|м|%|тис|млн|млрд|р|року|році)(\.?)(?![\p{L}'’ʼ])/u;
    const ABBR = [[/^т\.\s?д\./i, 'так дАлі'], [/^т\.\s?п\./i, 'томУ подІбне'], [/^напр\./i, 'наприклАд'], [/^див\./i, 'дивІться'],
        [/^вул\./i, 'вУлиця'], [/^просп\./i, 'проспЕкт'], [/^проф\./i, 'професОр'], [/^др\./i, 'дОктор'], [/^№/, 'нОмер']];
    const LOC_PREP = new Set(['в', 'у', 'на', 'при', 'по']);

    const normalize = (raw) => {
        const ch = Array.from(raw), out = [], map = [];
        const emit = (s, i) => { for (const c of Array.from(s)) { out.push(c); map.push(i); } };
        const isD = (c) => c !== undefined && /\d/.test(c);
        let i = 0;
        while (i < ch.length) {
            const c = ch[i], prevL = i > 0 && /[\p{L}\d]/u.test(ch[i - 1]);
            if (isD(c) && !prevL) {
                let e = i; while (isD(ch[e])) e++;
                const ip = ch.slice(i, e).join(''); let j = e, frac = '';
                if ((ch[j] === ',' || ch[j] === '.') && isD(ch[j + 1])) { let k = j + 1; while (isD(ch[k])) k++; frac = ch.slice(j + 1, k).join(''); j = k; }
                let words, m = UNIT_RE.exec(ch.slice(j).join(''));
                const pw = ((out.join('').match(/(\p{L}+)\s*$/u)) || [])[1];
                if (ip.length > 12) { words = Array.from(ip).map(d => cardinal(+d)[0]); m = null; }
                else {
                    const n = +ip; let u = m && m[1];
                    if (u === 'р' || u === 'року' || u === 'році') {
                        const loc = u === 'році' || (u === 'р' && LOC_PREP.has((pw || '').toLowerCase()));
                        words = [...ordinal(n, loc), loc ? 'рОці' : 'рОку'];
                    } else {
                        words = cardinal(n, u && UNITS[u] ? UNITS[u][1] : 0);
                        if (frac) { words.push('кОма'); for (const z of frac.match(/^0*/)[0]) words.push('нУль'); if (+frac) words.push(...cardinal(+frac)); }
                        if (u && UNITS[u]) words.push(form(frac ? 5 : n, UNITS[u][0]));
                    }
                }
                let used = m ? m[0].length : 0;
                if (m && m[2] && !/^\s+\p{Ll}/u.test(ch.slice(j + used).join(''))) used--;   // крапку в кінці речення лишаємо
                emit(words.join(' '), i); i = j + used; continue;
            }
            if (!prevL && /\p{L}|№/u.test(c)) {
                const rest = ch.slice(i, i + 12).join(''); let hit = null;
                for (const [re, rep] of ABBR) { const mm = re.exec(rest); if (mm) { hit = [mm[0].length, rep]; break; } }
                if (hit) { emit(hit[1], i); i += hit[0]; continue; }
            }
            emit(c, i); i++;
        }
        return { text: out.join(''), map };
    };

    // ---- Словник наголосів: FIXED — парадигма з незмінним наголосом на основі (відмінкові закінчення додаються правилом),
    // EXACT — окремі форми для рухомого наголосу. Велика літера = наголошена голосна. Розширюйте під свої тексти.
    const FIXED = `привІт сьогОдні чудОвий систЕма стабІльно мОдуль мовлЕння синтезАтор працювАти багАто зАвжди дОбрий прекрАсний красИвий
        цікАвий важлИвий можлИвий зрозумІлий украЇнський украЇна слОво мОва робОта прогрАма комп'Ютер інтернЕт телефОн інформАція вІдповідь
        питАння розумІти говорИти вимовлЯти дУмати знАти хотІти мОжна трЕба щаслИвий гАрний нОвий вЕликий вУлиця мІсто краЇна
        вІтер зИма лІто вЕсна осІнь мУзика кнИга шкОла рОзум пОгода дОгода гОлос звУк мІкрофон синтЕз`;
    const EXACT_SRC = `рукА рУку рУки водА вОду вОди землЯ зЕмлю головА гОлову сестрА сестрИ людИна лЮди лЮдей дІти дітЕй рІк рОку рОці рОки рокІв
        мовлення мовлЕння ласкА лАска дЯкую багАто дЕнь дня днЯ нІч ночІ вікнО вікнА`;
    const EXACT = {}, STEM = {}, VOW = 'аоуеиіяюєї', vc = (s) => Array.from(s).filter(c => VOW.includes(c)).length;
    const load = (src, fixed) => {
        for (const tok of src.split(/\s+/).filter(Boolean)) {
            const t = tok.replace(/['’ʼ]/g, ''); let idx = -1, k = 0;
            for (const c of t) if (VOW.includes(c.toLowerCase())) { if (c !== c.toLowerCase()) { idx = k; break; } k++; }
            if (idx < 0) continue;
            const lo = t.toLowerCase(); EXACT[lo] = idx;
            if (fixed) { const m = lo.replace(/(ий|ій|а|я|о|е|є|и|і|ь|й)$/, ''); if (vc(m) > idx) STEM[m] = idx; }
        }
    };
    load(FIXED, true); load(EXACT_SRC, false);
    const ENDS = ['ами', 'ями', 'ові', 'еві', 'ому', 'ого', 'ими', 'іми', 'ою', 'ею', 'єю', 'ої', 'ій', 'ий', 'их', 'им', 'ім', 'ах', 'ях', 'ів', 'їв', 'ам', 'ям', 'ом', 'ем', 'ують', 'ємо', 'ите', 'ете', 'ять', 'уть', 'ати', 'ити', 'ти', 'ть', 'а', 'я', 'у', 'ю', 'е', 'є', 'и', 'і', 'ї', 'о', 'ь', 'й'];
    const lookupStress = (w) => {
        if (EXACT[w] !== undefined) return EXACT[w];
        for (const e of ENDS) if (w.length > e.length && w.endsWith(e)) { const st = w.slice(0, -e.length); if (STEM[st] !== undefined) return STEM[st]; }
        return undefined;
    };
    const CONJ = new Set(['але', 'однак', 'проте', 'зате', 'бо', 'якщо', 'хоча', 'щоб', 'поки', 'оскільки', 'адже', 'тобто', 'отже']);
    const WEAK = new Set(['і', 'й', 'та', 'або', 'чи', 'а']);
    return { normalize, lookupStress, CONJ, WEAK, cardinal };
})();

// ======================= ДЖЕРЕЛО: модель LF з параметром Rd =======================
// Rd (Fant) → Rap, Rkp, Rgp → Tp, Te, Ta; α знаходиться з умови нульової площі, ε — із Ta. Повертає один період (похідна потоку), Ee = −1.
function lfPulse(Rd, M) {
    const Rap = (-1 + 4.8 * Rd) / 100, Rkp = (22.4 + 11.8 * Rd) / 100;
    const Rgp = Rkp / (4 * (0.11 * Rd / (0.5 + 1.2 * Rkp) - Rap));
    const Tp = 1 / (2 * Rgp), Te = Math.min(0.93, Tp * (1 + Rkp)), D = 1 - Te, Ta = Math.min(Rap, 0.8 * D), w = Math.PI / Tp;
    let lo = 1e-4, hi = 100 / Ta;
    for (let k = 0; k < 80; k++) { const m = (lo + hi) / 2; if (1 - Math.exp(-m * D) - m * Ta > 0) lo = m; else hi = m; }
    const eps = (lo + hi) / 2, s = Math.sin(w * Te);
    const area = (al) => {
        const I1 = (-1 / (Math.exp(al * Te) * s)) * (Math.exp(al * Te) * (al * s - w * Math.cos(w * Te)) + w) / (al * al + w * w);
        return I1 - ((1 - Math.exp(-eps * D)) / eps - D * Math.exp(-eps * D)) / (eps * Ta);
    };
    let al = 3, fPrev = area(-20);
    for (let x = -18; x <= 300; x += 2) {
        const fx = area(x);
        if (fPrev * fx <= 0) { let l = x - 2, h = x; for (let k = 0; k < 60; k++) { const m = (l + h) / 2; if (area(l) * area(m) <= 0) h = m; else l = m; } al = (l + h) / 2; break; }
        fPrev = fx;
    }
    const E0 = -1 / (Math.exp(al * Te) * s), out = new Float32Array(M);
    let pk = 0;
    for (let i = 0; i < M; i++) {
        const t = i / M;
        out[i] = t <= Te ? E0 * Math.exp(al * t) * Math.sin(w * t) : -(Math.exp(-eps * (t - Te)) - Math.exp(-eps * D)) / (eps * Ta);
        pk = Math.max(pk, Math.abs(out[i]));
    }
    for (let i = 0; i < M; i++) out[i] /= (pk || 1);
    return out;
}
// Банк із 13 імпульсів Rd = 0.4 … 2.8; однакова RMS, трохи тихіше для придихових
function buildLFBank() {
    const tabs = []; for (let r = 0; r < 13; r++) tabs.push(lfPulse(0.4 + 0.2 * r, 1024));
    const rms = (a) => Math.sqrt(a.reduce((s, v) => s + v * v, 0) / a.length), ref = rms(tabs[3]);
    tabs.forEach((t, r) => { const g = (ref / rms(t)) * (1.2 - 0.2 * (0.4 + 0.2 * r)); for (let i = 0; i < t.length; i++) t[i] *= g; });
    tabs.flow = tabs.map(t => {      // потік = інтеграл похідної; 0…1 — «щілина відкрита»
const f = new Float32Array(t.length); let a = 0, mn = 0, mx = -1e9;
for (let i = 0; i < t.length; i++) { a += t[i]; f[i] = a; mn = Math.min(mn, a); mx = Math.max(mx, a); }
for (let i = 0; i < t.length; i++) f[i] = (f[i] - mn) / ((mx - mn) || 1);
return f;
    });
    return tabs;
}

// ======================= v4: ДАНІ АРТИКУЛЯЦІЇ =======================
// Місце творення кожного приголосного → рівняння локусів (F2/F3 на початку переходу = k·F(голосної) + c).
// Коефіцієнти — з опублікованих регресій (Sussman та ін.), підігнані під українські голосні таблиці; це НЕ виміри з вашого запису.
// Своїми вимірами (Praat) перекривайте окремі пари в PAIR: PAIR['та'] = [F2, F3].
const PLACE_OF = { 'п': 'lab', 'б': 'lab', 'м': 'lab', 'ф': 'lab', 'в': 'lab', 'т': 'alv', 'д': 'alv', 'н': 'alv', 'с': 'alv', 'з': 'alv', 'л': 'alv', 'ц': 'alv', 'р': 'alv',
    'ш': 'pal', 'ж': 'pal', 'ч': 'pal', 'к': 'vel', 'ґ': 'vel', 'х': 'vel', 'г': 'vel', 'й': 'j' };
const LOCUS = {
    lab: { k2: 0.75, c2: 250, k3: 0.70, c3: 750 },
    alv: { k2: 0.50, c2: 950, k3: 0.60, c3: 1100 },
    pal: { k2: 0.45, c2: 1050, k3: 0.50, c3: 1150 },
    j:   { k2: 0.35, c2: 1500, k3: 0.80, c3: 500 },
    vel: { front: { k2: 0.80, c2: 450, k3: 0.85, c3: 350 }, back: { k2: 0.55, c2: 800, k3: 0.80, c3: 450 } }   // два локуси: перед передніми / задніми
};
const PAIR = {};
// Шум: полюс 1 (nf, nq), полюс 2 (n2f, n2g — відносний рівень), нуль (zf), VOT (с), тривалість вибуху (bd, с). velar: центр шуму слідує за F2/F3 голосної.
const ART = {
    'с': { nf: 6400, nq: 2.2, n2f: 8200, n2g: 0.45, zf: 2600 }, 'з': { nf: 5800, nq: 2.0, n2f: 7800, n2g: 0.4, zf: 2400 },
    'ш': { nf: 2900, nq: 1.6, n2f: 5200, n2g: 0.5, zf: 1700 }, 'ж': { nf: 2700, nq: 1.5, n2f: 5000, n2g: 0.5, zf: 1600 },
    'ф': { nf: 4200, nq: 0.6, n2f: 8000, n2g: 0.5 }, 'х': { velar: 1, nq: 1.3 }, 'г': { nf: 1500, nq: 0.8, n2f: 3500, n2g: 0.3 },
    'п': { nf: 1300, nq: 0.7, n2f: 3600, n2g: 0.35, vot: 0.022, bd: 0.006 }, 'б': { nf: 1200, nq: 0.7, n2f: 3200, n2g: 0.3, vot: 0.008, bd: 0.005 },
    'т': { nf: 3800, nq: 1.0, n2f: 6600, n2g: 0.6, zf: 1800, vot: 0.026, bd: 0.008 }, 'д': { nf: 3200, nq: 1.1, n2f: 5800, n2g: 0.5, zf: 1800, vot: 0.009, bd: 0.007 },
    'к': { velar: 1, vot: 0.036, bd: 0.014 }, 'ґ': { velar: 1, vot: 0.010, bd: 0.011 },
    'ц': { nf: 6000, nq: 2.0, n2f: 8000, n2g: 0.4, zf: 2600 }, 'ч': { nf: 3300, nq: 1.6, n2f: 5400, n2g: 0.5, zf: 1700 }
};

export class FormantSpeechSynthesizer {
    constructor() {

        // Базові параметри голосу (керуються повзунками)
        this.random = Math.random;
        this.basePitch = 125;      // Гц
        this.speed = 1.0;          // множник швидкості
        this.timbre = 1.0;         // зсув формант (довжина голосового тракту)
        this.expressiveness = 1.0; // сила інтонаційних перепадів (0..1.8)
        this.robotMode = false;    // монотонний диктор

        this.CR = 500;             // частота керуючих кривих, Гц (крок 2 мс)

        // Рівні (калібрувались по рендеру)
        this.VOICE_LEVEL = 0.20;
        this.ASP_LEVEL = 0.30;
        this.FRIC_LEVEL = 0.27;
        this.rdBase = 1.0;         // v3: напруженість голосу Rd (0.5 крик … 2.7 шепіт)
        this.lf = null;

        /**
         * Таблиця фонем.  c — клас: V голосна, N носова, L апроксимант, T дрижачий (р),
         * F щілинна, P проривна, A африката.
         * f1..f4 — цілі формант (Гц), av — гучність голосу, af — гучність фрикативного шуму,
         * ah — придих, nf/nq — центр і добротність шумового фільтра, vb — "голосова смуга"
         * під час змички дзвінких, nz — частота носового антирезонансу, dur — базова тривалість (с).
         */
        this.phonemes = {
            // ГОЛОСНІ
            'а': { c: 'V', f1: 760, f2: 1250, f3: 2550, f4: 3500, dur: 0.115 },
            'о': { c: 'V', f1: 500, f2: 880,  f3: 2450, f4: 3400, dur: 0.115 },
            'у': { c: 'V', f1: 320, f2: 700,  f3: 2300, f4: 3300, dur: 0.115 },
            'е': { c: 'V', f1: 540, f2: 1850, f3: 2550, f4: 3550, dur: 0.110 },
            'и': { c: 'V', f1: 390, f2: 1700, f3: 2500, f4: 3500, dur: 0.105 },
            'і': { c: 'V', f1: 280, f2: 2250, f3: 3050, f4: 3750, dur: 0.110 },

            // СОНОРНІ
            'м': { c: 'N', f1: 250, f2: 1000, f3: 2200, f4: 3200, av: 0.12, nz: 1000, dur: 0.085 },
            'н': { c: 'N', f1: 260, f2: 1500, f3: 2450, f4: 3400, av: 0.125, nz: 1650, dur: 0.080 },
            'л': { c: 'L', f1: 360, f2: 1100, f3: 2500, f4: 3450, av: 0.28, dur: 0.075 },
            'р': { c: 'T', f1: 420, f2: 1350, f3: 2150, f4: 3250, av: 0.40, ah: 0.04, dur: 0.075 },
            'й': { c: 'L', f1: 275, f2: 2220, f3: 2950, f4: 3650, av: 0.20, dur: 0.065 },
            'в': { c: 'L', f1: 315, f2: 850,  f3: 2200, f4: 3200, av: 0.29, af: 0.05, nf: 3500, nq: 0.8, dur: 0.075 },

            // ЩІЛИННІ
            'з': { c: 'F', f1: 280, f2: 1550, f3: 2500, f4: 3500, av: 0.17, af: 0.21, nf: 5600, nq: 2.0, dur: 0.085 },
            'ж': { c: 'F', f1: 320, f2: 1650, f3: 2400, f4: 3400, av: 0.22, af: 0.36, nf: 2700, nq: 1.6, dur: 0.090 },
            'г': { c: 'F', f1: 450, f2: 1100, f3: 2300, f4: 3300, av: 0.22, ah: 0.12, af: 0.04, nf: 1500, nq: 0.8, dur: 0.075 },
            'с': { c: 'F', f1: 300, f2: 1600, f3: 2600, f4: 3600, av: 0, af: 0.55, nf: 6400, nq: 1.8, dur: 0.095 },
            'ш': { c: 'F', f1: 320, f2: 1700, f3: 2450, f4: 3450, av: 0, af: 0.58, nf: 2900, nq: 1.6, dur: 0.095 },
            'ф': { c: 'F', f1: 300, f2: 1000, f3: 2300, f4: 3300, av: 0, af: 0.26, nf: 4200, nq: 0.6, dur: 0.085 },
            'х': { c: 'F', f1: 450, f2: 1100, f3: 2300, f4: 3300, av: 0, af: 0.20, ah: 0.12, nf: 1700, nq: 0.9, dur: 0.085 },

            // ВИБУХОВІ
            'б': { c: 'P', f1: 240, f2: 850,  f3: 2200, f4: 3200, av: 0, vb: 0.06, af: 0.10, nf: 1200, nq: 0.7, dur: 0.070 },
            'д': { c: 'P', f1: 260, f2: 1650, f3: 2550, f4: 3500, av: 0, vb: 0.06, af: 0.13, nf: 3200, nq: 1.1, dur: 0.070 },
            'ґ': { c: 'P', f1: 280, f2: 1250, f3: 2200, f4: 3200, av: 0, vb: 0.06, af: 0.10, nf: 1800, nq: 1.1, dur: 0.070 },
            'п': { c: 'P', f1: 300, f2: 900,  f3: 2200, f4: 3200, av: 0, af: 0.28, ah: 0.20, nf: 1300, nq: 0.7, dur: 0.075 },
            'т': { c: 'P', f1: 300, f2: 1700, f3: 2600, f4: 3600, av: 0, af: 0.32, ah: 0.18, nf: 3600, nq: 1.0, dur: 0.075 },
            'к': { c: 'P', f1: 320, f2: 1350, f3: 2250, f4: 3250, av: 0, af: 0.30, ah: 0.22, nf: 1900, nq: 1.0, dur: 0.080 },

            // АФРИКАТИ
            'ц': { c: 'A', f1: 300, f2: 1650, f3: 2600, f4: 3600, av: 0, af: 0.55, nf: 6000, nq: 1.8, dur: 0.100 },
            'ч': { c: 'A', f1: 320, f2: 1750, f3: 2500, f4: 3500, av: 0, af: 0.55, nf: 3200, nq: 1.6, dur: 0.100 }
        };
        Object.assign(this.phonemes, englishPhonemes(this.phonemes));
    }
    // ======================= ТЕКСТ → СЕГМЕНТИ =======================

    rnd(i) { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }

    mkPh(key, src, extra = {}) {
        const base = this.phonemes[key];
        const o = { ...base, type: 'ph', key, char: key, srcIdx: src, dur0: base.dur, isVowel: base.c === 'V', soft: false, durMul: 1, li: -1, ...extra };
        delete o.dur;
        return o;
    }

    englishWord(token) {
        const text = token.letters.join('').toLowerCase();
        const entry = ENGLISH_WORDS[text];
        if (!entry) throw new Error(`No English pronunciation for "${text}"`);
        const [pronunciation, weak = false] = entry;
        const keys = pronunciation.split(' ');
        const nSyll = keys.filter(key => this.phonemes[key.replace('*', '')].c === 'V').length;
        const marked = stressVowels(text, 'en').indexOf(token.mark);
        const isFunc = weak && marked < 0;
        const w = { text, isFunc, nSyll };
        let syllable = 0;
        return keys.map((key, i) => {
            const phone = this.mkPh(key.replace('*', ''), token.src[0], {
                w, wordInitial: i === 0, wordFinal: i === keys.length - 1,
            });
            if (phone.isVowel) {
                phone.sylIdx = syllable++;
                phone.isStressed = marked >= 0
                    ? phone.sylIdx === Math.min(marked, nSyll - 1)
                    : key.endsWith('*') && !isFunc;
            }
            return phone;
        });
    }

    // Слово (набір літер) → список фонем з наголосом, пом'якшенням та асиміляцією
    wordToSegments(tk) {
        let orig = tk.letters.slice();
        let letters = orig.map(c => Array.from(c.toLowerCase())[0] || c);
        let src = tk.src.slice();
        let mark = tk.mark;

        if (letters.some(c => /[a-z]/.test(c))) return this.englishWord(tk);
        if (mark < 0) {
            // Наголос великою літерою всередині слова: мовлЕння
            const hasLower = orig.some(c => c !== c.toUpperCase());
            if (hasLower) {
                for (let i = 1; i < orig.length; i++) {
                    if (VOWELS.includes(letters[i]) && orig[i] !== orig[i].toLowerCase()) { mark = i; break; }
                }
            }
        }

        const out = [];
        let aposPending = false;
        for (let i = 0; i < letters.length; i++) {
            const ch = letters[i], s = src[i];
            if (APOSTROPHES.includes(ch)) { aposPending = true; continue; }
            if (ch === 'ь') {
                const prev = out[out.length - 1];
                if (prev && !prev.isVowel) { prev.soft = true; prev.durMul *= 1.08; }
                continue;
            }
            if (ch === 'щ') {
                out.push(this.mkPh('ш', s, { dur0: 0.075, li: i }), this.mkPh('ч', s, { dur0: 0.085, li: i }));
                aposPending = false; continue;
            }
            if ('яюєї'.includes(ch)) {
                const map = { 'я': 'а', 'ю': 'у', 'є': 'е', 'ї': 'і' };
                const prev = out[out.length - 1];
                const afterCons = ch !== 'ї' && prev && !prev.isVowel && prev.key !== 'й' && !SOFT_BLOCK.has(prev.key) && !aposPending;
                if (afterCons) prev.soft = true;                       // тя → [т'а], без окремого "й"
                else out.push(this.mkPh('й', s, { dur0: 0.058, li: i }));
                out.push(this.mkPh(map[ch], s, { char: ch, li: i }));
                aposPending = false; continue;
            }
            if (this.phonemes[ch]) {
                out.push(this.mkPh(ch, s, { li: i }));
                aposPending = false;
            }
        }
        if (!out.length) return out;

        // М'якість перед "і"
        for (let k = 0; k < out.length - 1; k++) {
            const a = out[k], b = out[k + 1];
            if (!a.isVowel && !SOFT_BLOCK.has(a.key) && b.isVowel && b.key === 'і') a.soft = true;
        }
        // Асиміляція за дзвінкістю всередині слова
        for (let k = out.length - 2; k >= 0; k--) {
            const a = out[k], b = out[k + 1];
            let nk = null;
            if (DEAFEN[a.key] && VOICELESS_OBS.has(b.key)) nk = DEAFEN[a.key];
            else if (VOICEN[a.key] && VOICED_OBS.has(b.key)) nk = VOICEN[a.key];
            if (nk) out[k] = this.mkPh(nk, a.srcIdx, { soft: a.soft, durMul: a.durMul, li: a.li });
        }

        // Наголос
        const text = letters.filter(c => !APOSTROPHES.includes(c)).join('');
        const vIdx = [];
        out.forEach((p, k) => { if (p.isVowel) vIdx.push(k); });
        const n = vIdx.length;
        const isFunc = (mark < 0 && n <= 1 && FUNC_WORDS.has(text)) || n === 0;
        let stressK = -1;
        if (n > 0) {
            if (mark >= 0) {
                const k = vIdx.findIndex(idx => out[idx].li === mark);
                stressK = k >= 0 ? k : -1;
            }
            if (stressK < 0) {
                const ds = UkText.lookupStress(text);
                if (ds !== undefined) stressK = Math.min(n - 1, ds);
                else if (STRESS_DICT[text] !== undefined) stressK = Math.min(n - 1, STRESS_DICT[text]);
                else if (n >= 3 && /(ц|с|з)ія$/.test(text)) stressK = n - 3;
                else if (isFunc) stressK = -1;
                else if (n >= 2 && /(ать|ять)$/.test(text)) stressK = n - 1;   // лежáть, говорáть
                else stressK = n <= 2 ? 0 : n - 2;                  // евристика: перший (2 скл.) або передостанній
            }
        }
        const w = { text, isFunc, nSyll: n };
        out.forEach(p => { p.w = w; });
        vIdx.forEach((idx, k) => { out[idx].isStressed = (k === stressK); out[idx].sylIdx = k; });
        out[0].wordInitial = true;
        out[out.length - 1].wordFinal = true;
        return out;
    }

    // Текст → послідовність сегментів: фонеми, "стики" слів, паузи
    textToSegments(rawText) {
        const NT = UkText.normalize(rawText);
        const raw = Array.from(NT.text);
        const isLetter = (c) => /\p{L}/u.test(c);
        const isApos = (c) => APOSTROPHES.includes(c);
        const tokens = [];
        let cur = null;
        const flush = () => { if (cur) { tokens.push(cur); cur = null; } };

        for (let k = 0; k < raw.length; k++) {
            const ch = raw[k];
            if (isLetter(ch)) {
                if (!cur) cur = { type: 'word', letters: [], src: [], mark: -1 };
                cur.letters.push(ch); cur.src.push(k);
            } else if (isApos(ch) && cur && k + 1 < raw.length && isLetter(raw[k + 1])) {
                cur.letters.push("'"); cur.src.push(k);
            } else if (ch === '\u0301') {                     // знак наголосу після голосної
                if (cur && cur.letters.length) cur.mark = cur.letters.length - 1;
            } else if (/\d/.test(ch)) {
                flush();
                const w = Array.from(DIGIT_WORDS[+ch]);
                tokens.push({ type: 'word', letters: w, src: w.map(() => k), mark: -1 });
            } else if (ch === '-' || ch === '–' || ch === '—') {
                const joiner = cur && raw[k + 1] && isLetter(raw[k + 1]) && raw[k - 1] && isLetter(raw[k - 1]);
                flush();
                if (!joiner) tokens.push({ type: 'punct', ch: ',', src: k });
            } else if (/\s/.test(ch)) {
                flush();
                if (ch === '\n') tokens.push({ type: 'punct', ch: '.', src: k });
            } else if ('.,!?;:…'.includes(ch)) {
                flush(); tokens.push({ type: 'punct', ch, src: k });
            } else flush();
        }
        flush();

        const segs = [];
        let pending = null, prevWasWord = false, prevFunc = false, wc = 0;
        const flushPunct = () => {
            if (!pending) return;
            const s = pending.chars;
            let kind = 'comma';
            if (s.includes('?')) kind = 'question';
            else if (s.includes('!')) kind = 'excl';
            else if (s.includes('…') || (s.match(/\./g) || []).length >= 3) kind = 'ellipsis';
            else if (s.includes('.')) kind = 'period';
            if (segs.length && segs[segs.length - 1].type !== 'pause') {
                wc = 0;
                segs.push({ type: 'pause', kind, char: s[0], srcIdx: pending.src });
            }
            pending = null;
        };

        for (const tk of tokens) {
            if (tk.type === 'word') {
                const phs = this.wordToSegments(tk);
                if (!phs.length) continue;
                // розбиття на синтагми за сполучниками, навіть без ком
                const wt = phs[0].w.text, ti = tokens.indexOf(tk), n1 = tokens[ti + 1], n2 = tokens[ti + 2];
                const brk = !pending && prevWasWord && n1 && n1.type === 'word' && n2 && n2.type === 'word'
                    && ((UkText.CONJ.has(wt) && wc >= 3) || (UkText.WEAK.has(wt) && wc >= 6));
                flushPunct();
                if (brk) { segs.push({ type: 'pause', kind: 'minor', implicit: true, char: ' ', srcIdx: phs[0].srcIdx }); wc = 0; }
                else if (prevWasWord) segs.push({ type: 'gap', char: ' ', srcIdx: phs[0].srcIdx, func: prevFunc });
                wc++;
                segs.push(...phs);
                prevWasWord = true; prevFunc = phs[0].w.isFunc;
            } else {
                if (!pending) pending = { chars: '', src: tk.src };
                pending.chars += tk.ch;
                prevWasWord = false;
            }
        }
        flushPunct();
        if (segs.length && segs[segs.length - 1].type !== 'pause') {
            segs.push({ type: 'pause', kind: 'period', implicit: true, char: '.', srcIdx: raw.length - 1 });
        }
        // Якщо у фразі лише службові слова ("Ні!", "Так?") — останнє слово стає наголошеним
        let start = 0;
        for (let i = 0; i < segs.length; i++) {
            if (segs[i].type !== 'pause') continue;
            const chunk = segs.slice(start, i).filter(s => s.type === 'ph');
            if (chunk.length && chunk.every(s => s.w.isFunc)) {
                const w = chunk[chunk.length - 1].w;
                w.isFunc = false;
                const vs = chunk.filter(s => s.w === w && s.isVowel);
                if (vs.length && !vs.some(s => s.isStressed)) vs[vs.length - 1].isStressed = true;
            }
            start = i + 1;
        }
        segs.forEach(s => { if (s.srcIdx !== undefined) { const m = NT.map[Math.min(s.srcIdx, NT.map.length - 1)]; if (m !== undefined) s.srcIdx = m; } });
        return segs;
    }

    // ======================= ПЛАНУВАННЯ: тривалості, просодика, криві =======================

    // Згладжений випадковий сигнал із заданим СКВ (мікро-флуктуації голосу)
    smoothNoise(N, cr, cutoff, sigma) {
        const out = new Float32Array(N);
        const a = 1 - Math.exp(-2 * Math.PI * cutoff / cr);
        let y = 0, s2 = 0;
        for (let i = 0; i < N; i++) { y += ((this.random() * 2 - 1) - y) * a; out[i] = y; s2 += y * y; }
        const rms = Math.sqrt(s2 / N) || 1;
        for (let i = 0; i < N; i++) out[i] *= sigma / rms;
        return out;
    }

    // Цільові форманти сегмента з урахуванням редукції, м'якості та сусідньої голосної
    formantTargets(segs, i) {
        const s = segs[i];
        let f1 = s.f1, f2 = s.f2, f3 = s.f3, f4 = s.f4;
        if (s.isVowel) {
            if (!this.robotMode) {                              // ненаголошені голосні централізуються
                const r = s.isStressed ? 0 : (s.w.isFunc ? 0.22 : 0.10);
                f1 += (520 - f1) * r; f2 += (1500 - f2) * r; f3 += (2550 - f3) * r;
            }
        } else {
            if (s.soft && !SOFT_BLOCK.has(s.key)) {
                f2 = Math.min(2400, f2 * 1.22); f3 = Math.min(3100, f3 * 1.08); f1 *= 0.95;
            }
            [f2, f3] = this.locus(segs, i, f2, f3);
        }
        return [f1, f2, f3, f4];
    }

    // ======================= v3: ТРИВАЛОСТІ ЗА ПРАВИЛАМИ KLATT =======================
    // dur = MINDUR + (INHDUR − MINDUR)·PRCNT; PRCNT — добуток контекстних правил, темп стискає переважно «пружну» частину.
    klattDuration(segs, i, rate, robot) {
        const s = segs[i], pv = segs[i - 1], nx = segs[i + 1];
        const MINR = { V: 0.45, N: 0.6, L: 0.6, T: 0.6, F: 0.55, P: 0.65, A: 0.65 };
        const inh = s.dur0 * s.durMul * (s.isVowel ? 1.3 : 1.1), mn = inh * MINR[s.c];
        const ph = (x) => x && x.type === 'ph';
        let p = 1;
        if (s.isVowel) {
            if (s.isFinalVowel) p *= (s.phraseKind === 'comma' || s.phraseKind === 'minor') ? 1.4 : 1.7;   // кінцеве подовження
            else p *= 0.8;                                                                                 // скорочення не в кінці синтагми
            p *= s.isStressed ? 1.1 : (s.w.isFunc ? 0.6 : 0.78);                                           // ненаголошені коротші
            if ((s.sylIdx || 0) < s.w.nSyll - 1) p *= 0.9;                                                 // не в кінці слова
            if (s.w.nSyll >= 3) p *= 0.88;                                                                 // полісилабічне скорочення
            if (ph(nx) && !nx.isVowel) p *= VOICELESS_OBS.has(nx.key) ? 0.82 : 1;                          // перед глухим коротша
        } else {
            if ((ph(pv) && !pv.isVowel) || (ph(nx) && !nx.isVowel)) p *= 0.8;                             // кластер приголосних
            else if (s.wordInitial) p *= 1.05;
            if (s.isTail) p *= 1.25;
            if (s.w.isFunc) p *= 0.85;
        }
        let d = mn * (0.6 + 0.4 * rate) + (inh - mn) * p * rate;
        if (!robot) d *= 1 + (this.rnd(i) - 0.5) * 0.1;
        return Math.max(0.03, d);
    }

    // ======================= v3: ПРОСОДИКА — модель Fujisaki + ToBI-подібні мітки =======================
    // ln F0 = ln Fb + ΣAp·Gp(t−T0) + ΣAa·[Ga(t−T1) − Ga(t−T2)].  Мітки → команди:
    //  H* / L+H* / !H* (акценти) → акцентні команди;  L-L% (крапка), H-H% («?»), L-H% («,»/мін. пауза) → гранична команда на фінальній голосній.
    prosody(phrases, segs, ex, N, cr, robot) {
        const K = 12 / Math.LN2, PC = [], AC = [];
        const Gp = (t) => t <= 0 ? 0 : 9 * t * Math.exp(-3 * t);                                   // α = 3 с⁻¹
        const Ga = (t) => t <= 0 ? 0 : Math.min(0.9, 1 - (1 + 20 * t) * Math.exp(-20 * t));       // β = 20 с⁻¹, θ = 0.9
        const BT = { period: -0.10, question: 0.42, excl: -0.06, comma: 0.09, minor: 0.06, ellipsis: -0.05 };
        let prevKind = 'period';
        phrases.forEach((ph, pi) => {
            const strong = pi === 0 || (prevKind !== 'comma' && prevKind !== 'minor');
            PC.push([ph.t0 - 0.06, (strong ? 0.20 : 0.10) * ex]); prevKind = ph.kind;
            const words = []; ph.segs.forEach(s => { if (s.type === 'ph' && !words.includes(s.w)) words.push(s.w); });
            let nuc = null; for (let k = words.length - 1; k >= 0; k--) if (!words[k].isFunc) { nuc = words[k]; break; }
            if (!nuc) nuc = words[words.length - 1];
            const yn = ph.kind === 'question' && !ph.wh;
            const vows = ph.segs.filter(s => s.type === 'ph' && s.isVowel), fv = vows[vows.length - 1];
            for (const s of vows) {
                if (!s.isStressed) continue;
                const isN = s.w === nuc;
                const a = isN ? (yn ? 0.20 : ph.kind === 'excl' ? 0.24 : 0.16) : (s.w.isFunc ? 0.03 : 0.09);
                s.tobi = isN ? (yn ? 'L+H*' : 'H*') : '!H*';
                AC.push([s.t0 - (yn && isN ? 0.08 : 0.03), s.t1 + 0.04, a * ex]);
            }
            if (fv) AC.push([fv.t0 + 0.2 * fv.dur, fv.t1 + 0.12, (ph.kind === 'question' && ph.wh ? -0.07 : BT[ph.kind]) * ex]);
        });
        const out = new Float32Array(N);
        if (ex > 0) for (let i = 0; i < N; i++) {
            const t = i / cr; let l = 0;
            for (const [T0, A] of PC) if (t > T0) l += A * Gp(t - T0);
            for (const [T1, T2, A] of AC) if (t > T1) l += A * (Ga(t - T1) - Ga(t - T2));
            out[i] = Math.max(-9, Math.min(9, l * K - 1.0 * ex));
        }
        if (robot) return out;
        // внутрішня висота голосних: високі і/у/и трохи вищі за а
        const IF0 = { 'а': -0.4, 'о': -0.1, 'е': 0, 'и': 0.5, 'у': 0.8, 'і': 0.9, iy: 0.9, ih: 0.5, uw: 0.8, ae: -0.4, aa: -0.4 }, it = new Track(0);
        segs.forEach(s => { if (s.type === 'ph' && s.isVowel) { const v = IF0[s.key] || 0; it.add(s.t0 + 0.01, v); it.add(s.t1 - 0.01, v); } });
        const iv = it.sample(N, cr); for (let i = 0; i < N; i++) out[i] += iv[i];
        // мікропросодика: після глухого обструента F0 підскакує і спадає за ~35 мс, після дзвінкого — трохи просідає
        segs.forEach((s, k) => {
            const p = segs[k - 1];
            if (s.type !== 'ph' || !p || p.type !== 'ph' || p.isVowel || !(s.isVowel || s.c === 'N' || s.c === 'L')) return;
            const A = VOICELESS_OBS.has(p.key) || p.voicing === 'unvoiced' ? 1.6 : (VOICED_OBS.has(p.key) || p.voicing === 'voiced' ? -0.7 : 0); if (!A) return;
            const i1 = Math.min(N, Math.floor((s.t0 + 0.14) * cr));
            for (let i = Math.floor(s.t0 * cr); i < i1; i++) out[i] += A * Math.exp(-(i / cr - s.t0) / 0.035);
        });
        return out;
    }

    // ======================= v3: ГОЛОСОВЕ ДЖЕРЕЛО =======================
    // Період за періодом: імпульс LF для поточного Rd, jitter у тривалості кожного періоду, shimmer в амплітуді кожного періоду.
    buildSource(plan, sr) {
        if (!this.lf) this.lf = buildLFBank();
        const c = plan.curves, cr = plan.cr, robot = this.robotMode;
        const len = Math.ceil(((plan.N - 1) / cr + 0.1) * sr);
        const d = new Float32Array(len);
        const e = new Float32Array(len);
        const gauss = () => { let s = 0; for (let k = 0; k < 4; k++) s += this.random(); return (s - 2) * 1.73; };
        let pos = 0, jPrev = 0, carry = 0;
        while (pos < len - 2) {
            const ci = Math.min(plan.N - 1, Math.round(pos / sr * cr)), rd = c.rd[ci], bre = Math.max(0, rd - 1);
            const jit = robot ? 0 : jPrev * 0.3 + gauss() * 0.0045 * (0.8 + 0.4 * bre); jPrev = jit;
            const amp = robot ? 1 : 1 + gauss() * (0.025 + 0.02 * bre);
            const nf = sr / c.f0[ci] * (1 + jit) + carry, n = Math.max(8, Math.round(nf)); carry = nf - n;
            const x = (Math.min(2.8, Math.max(0.4, rd)) - 0.4) / 0.2, i0 = Math.min(11, Math.floor(x)), w = x - i0;
            const A = this.lf[i0], B = this.lf[i0 + 1], M = A.length;
            const FA = this.lf.flow[i0], FB = this.lf.flow[i0 + 1], dep = Math.min(0.9, c.av[ci] * 4.5), mc = 1 - dep + dep * 0.45;   // глибина модуляції ∝ вокалізація
            for (let j = 0; j < n && pos + j < len; j++) {
                const ph = j / n * M, k = Math.floor(ph), fr = ph - k, k2 = (k + 1) % M;
                const va = A[k] + (A[k2] - A[k]) * fr, vb = B[k] + (B[k2] - B[k]) * fr;
                d[pos + j] = (va + (vb - va) * w) * amp;
                const fa = FA[k] + (FA[k2] - FA[k]) * fr, fb = FB[k] + (FB[k2] - FB[k]) * fr;
                e[pos + j] = (1 - dep + dep * (fa + (fb - fa) * w)) / mc;
            }
            pos += n;
        }
        return { voice: d, env: e };
    }

    // v4: локус із таблиці. Для «голосна–приголосна–голосна» — зважене середнє CV (65%) і VC (35%).
    locus(segs, i, f2, f3) {
        const s = segs[i], pl = PLACE_OF[s.key], L = LOCUS[pl];
        if (!L) return [f2, f3];
        const V = (x) => (x && x.type === 'ph' && x.isVowel) ? x : null, a = V(segs[i + 1]), b = V(segs[i - 1]);
        if (!a && !b) return [f2, f3];
        const eq = (v) => {
            const o = PAIR[s.key + v.key]; if (o) return o;
            const l = pl === 'vel' ? (v.f2 > 1600 ? L.front : L.back) : L;
            return [l.k2 * v.f2 + l.c2, l.k3 * v.f3 + l.c3];
        };
        let r;
        if (a && b) { const x = eq(a), y = eq(b); r = [x[0] * 0.65 + y[0] * 0.35, x[1] * 0.65 + y[1] * 0.35]; } else r = eq(a || b);
        if (s.soft && pl !== 'j') r[0] = r[0] * 0.55 + 2200 * 0.45;     // пом'якшені → F2 тягнеться до [і]-подібного
        return r;
    }

    planUtterance(text) {
        const robot = this.robotMode;
        const ex = robot ? 0 : this.expressiveness;
        const rate = 1 / this.speed;
        const tm = this.timbre;
        const cr = this.CR;
        const segs = this.textToSegments(text);
        const N0 = segs.length;
        if (!N0) return { segs, empty: true };

        // --- 1. Фразова структура: тип завершальної паузи, фінальна голосна, "хвіст" ---
        let kindAhead = 'period', found = false;
        for (let i = N0 - 1; i >= 0; i--) {
            const s = segs[i];
            if (s.type === 'pause') { kindAhead = s.kind; found = false; continue; }
            s.phraseKind = kindAhead;
            if (s.type === 'ph') {
                if (!found) { if (s.isVowel) { s.isFinalVowel = true; found = true; } else s.isTail = true; }
            }
        }

        // --- 2. Тривалості ---
        const PAUSE = { comma: 0.22, period: 0.42, question: 0.45, excl: 0.45, ellipsis: 0.60, minor: 0.09 };
        segs.forEach((s, i) => {
            if (s.type === 'pause') {
                s.dur = (s.implicit ? 0.10 : PAUSE[s.kind]) * Math.pow(rate, 0.75);
            } else if (s.type === 'gap') {
                s.dur = (s.func ? 0.010 : 0.030) * rate;          // слова не розділені "порожніми" паузами
            } else {
                s.dur = this.klattDuration(segs, i, rate, robot);
            }
        });

        const LEAD = 0.04;
        let t = LEAD;
        segs.forEach(s => { s.t0 = t; t += s.dur; s.t1 = t; });
        const speechEnd = t, total = t + 0.12;
        const N = Math.ceil(total * cr) + 2;

        // --- 3. Фрази ---
        const phrases = [];
        let curP = null;
        segs.forEach(s => {
            if (s.type === 'pause') { if (curP) { curP.pause = s; phrases.push(curP); curP = null; } }
            else { if (!curP) curP = { segs: [], pause: null }; curP.segs.push(s); }
        });
        if (curP) phrases.push(curP);
        phrases.forEach(ph => {
            const a = ph.segs[0], b = ph.segs[ph.segs.length - 1];
            ph.t0 = a.t0; ph.t1 = b.t1;
            ph.kind = ph.pause ? ph.pause.kind : 'period';
            const first = ph.segs.find(s => s.type === 'ph');
            ph.wh = !!(first && WH_WORDS.has(first.w.text));
            const span = Math.max(0.05, ph.t1 - ph.t0);
            ph.segs.forEach(s => { s.phrase = ph; s.p = Math.min(1, Math.max(0, ((s.t0 + s.t1) / 2 - ph.t0) / span)); });
        });

        // --- 4. Рівні гучності сегментів ---
        segs.forEach(s => {
            if (s.type !== 'ph') return;
            let lvl = s.isVowel ? (s.isStressed ? 1.0 : (s.w.isFunc ? 0.72 : 0.84)) : (s.av || 0);
            s.level = lvl * (1 - 0.10 * s.p * ex);               // загальний спад до кінця фрази
        });

        const f0stArr = this.prosody(phrases, segs, ex, N, cr, robot);

        // --- 6. Переходи між сегментами (центровані на межі) ---
        const kindOf = (s) => s.type === 'pause' ? 'X' : s.type === 'gap' ? 'G'
            : (s.isVowel ? 'V' : ((s.c === 'F' || s.c === 'P' || s.c === 'A') ? 'O' : 'S'));
        const trF = new Float32Array(N0 + 1), trA = new Float32Array(N0 + 1);
        for (let i = 1; i < N0; i++) {
            const a = segs[i - 1], b = segs[i], ka = kindOf(a), kb = kindOf(b);
            let f = 0.045 * Math.pow(rate, 0.5), am = 0.036;
            if (ka === 'X' || kb === 'X') { f = 0.030; am = 0.028; }
            else if (ka === 'G' || kb === 'G') { f = 0.012; am = 0.014; }
            else if (ka === 'V' && kb === 'V') { f = 0.060; am = 0.045; }
            else if (ka === 'O' || kb === 'O') { am = 0.018; }       // обструенти: швидкі амплітудні переходи
            const lim = 0.8 * Math.min(a.dur, b.dur);
            trF[i] = Math.min(f, lim); trA[i] = Math.min(am, lim);
        }
        const edge = (tr, i) => { const s = segs[i]; let a = s.t0 + tr[i] / 2, b = s.t1 - tr[i + 1] / 2; if (b < a) a = b = (a + b) / 2; return [a, b]; };

        // --- 7. Доріжки параметрів ---
        const rdB = robot ? 0.8 : this.rdBase;
        const T = {
            f1: new Track(500), f2: new Track(1500), f3: new Track(2500), f4: new Track(3500),
            av: new Track(0), ah: new Track(0), af: new Track(0), nf: new Track(3000), nq: new Track(1),
            tilt: new Track(3500), nzF: new Track(1200), nzG: new Track(0), rd: new Track(rdB), n2f: new Track(9000), n2g: new Track(0), zf: new Track(9500)
        };
        ['av', 'ah', 'af', 'nzG'].forEach(k => T[k].add(0, 0));
        const FRIC = 1;   // масштаб шуму застосовується у scheduleGraph (FRIC_LEVEL)

        for (let i = 0; i < N0; i++) {
            const s = segs[i];
            const [aA, bA] = edge(trA, i), [aF, bF] = edge(trF, i);
            const both = (tr, a, b, v) => { T[tr].add(a, v); T[tr].add(b, v); };

            if (s.type === 'pause') { both('av', aA, bA, 0); both('af', aA, bA, 0); both('ah', aA, bA, 0); continue; }
            if (s.type === 'gap') {
                const p = segs[i - 1], n = segs[i + 1];
                T.av.add((s.t0 + s.t1) / 2, Math.min(p.level || 0, n.level || 0) * 0.72);   // легкий "провал" на стику слів
                continue;
            }

            // форманти
            const f = this.formantTargets(segs, i);
            for (let formant = 0; formant < f.length; formant++) {
                const track = T['f' + (formant + 1)];
                track.add(aF, f[formant] * tm);
                if (s.end && formant < s.end.length) track.add(aF + (bF - aF) * 0.34, f[formant] * tm);
                track.add(bF, (s.end?.[formant] ?? f[formant]) * tm);
            }
            // шумовий фільтр
            {
                const art = ART[s.key] || {}, nxs = segs[i + 1], nxv = (nxs && nxs.type === 'ph' && nxs.isVowel) ? nxs : null;
                const ts = 0.55 + 0.45 * tm, sf = s.soft ? 1.15 : 1;
                let nf = art.nf || s.nf || 2500, nq = art.nq || s.nq || 1, n2f = art.n2f || 9000, n2g = art.n2g || 0;
                if (art.velar && nxv) { nf = Math.max(900, Math.min(3600, nxv.f2 * 0.95)); n2f = nxv.f3 * 0.98; n2g = 0.5; nq = art.nq || 2.2; }   // компактний спектр за F2/F3 голосної
                both('nf', aF, bF, nf * ts * sf); both('nq', aF, bF, nq);
                both('n2f', aF, bF, Math.min(9000, n2f * ts * sf)); both('n2g', aF, bF, n2g);
                both('zf', aF, bF, art.zf ? art.zf * ts * sf : 9500);
            }
            // спектральний нахил: гучніше/наголошено → яскравіше
            const tl = (s.isVowel ? (s.isStressed ? 4300 : 3500) : 3800) * (robot ? 1.3 : 1) * (0.7 + 0.3 * tm);
            both('tilt', aA, bA, tl);
            // носовий антирезонанс
            both('nzF', aF, bF, (s.nz || 1200) * tm); both('nzG', aA, bA, s.nz ? -16 : 0);

            const lvl = s.level, dur = s.dur;
            {   // Rd: наголос → напружено; кінець фрази → придихово; дзвінкі приголосні розслабленіші
                let rd = rdB + (robot ? 0 : (s.isVowel ? (s.isStressed ? -0.12 : 0.06) : 0.25) - (s.phrase && s.phrase.kind === 'excl' ? 0.3 * ex : 0));
                if (s.isFinalVowel && !robot) {
                    T.rd.add(aA, rd); T.rd.add(s.t0 + 0.4 * dur, rd);
                    T.rd.add(s.t1, rd + ((s.phraseKind === 'period' || s.phraseKind === 'ellipsis') ? 0.7 : 0.25));
                } else both('rd', aA, bA, rd);
            }
            const A_ = (s.af || 0) * FRIC;
            switch (s.c) {
                case 'V': {
                    const endBreath = !robot && s.isFinalVowel && (s.phraseKind === 'period' || s.phraseKind === 'ellipsis');
                    T.av.add(aA, lvl);
                    if (endBreath) T.av.add(s.t0 + 0.55 * dur, lvl);
                    T.av.add(bA, endBreath ? lvl * 0.7 : lvl);       // фінальна голосна "згасає"
                    both('af', aA, bA, 0);
                    both('ah', aA, bA, endBreath ? 0.10 : 0);
                    break;
                }
                case 'N': case 'L': {
                    both('av', aA, bA, lvl); both('af', aA, bA, A_); both('ah', aA, bA, s.ah || 0);
                    break;
                }
                case 'T': {                                          // р: 1–2 удари язика
                    const taps = dur >= 0.085 ? 2 : 1;
                    T.av.add(aA, lvl);
                    for (let k = 0; k < taps; k++) {
                        const c = s.t0 + dur * (k + 0.5) / taps;
                        T.av.add(c - 0.007, lvl); T.av.add(c, lvl * 0.3); T.av.add(c + 0.007, lvl);
                    }
                    T.av.add(bA, lvl);
                    both('af', aA, bA, 0); both('ah', aA, bA, s.ah || 0);
                    break;
                }
                case 'F': {
                    both('av', aA, bA, lvl);
                    T.af.add(s.t0, 0); T.af.add(s.t0 + 0.014, A_); T.af.add(s.t1 - 0.016, A_); T.af.add(s.t1, 0);
                    both('ah', aA, bA, s.ah || 0);
                    break;
                }
                case 'P': {
                    const art = ART[s.key] || {}, vot = (art.vot || 0.02) * Math.pow(rate, 0.5), bd = art.bd || 0.008;
                    const tc = Math.max(s.t0 + 0.4 * dur, s.t1 - vot), vb = s.vb || 0, asp = s.ah || 0;   // вибух за VOT до початку голосної
                    T.av.add(aA, vb); T.av.add(tc - 0.003, vb); T.av.add(bA, vb * 0.8);                  // для дзвінких — голосова смуга в змичці
                    T.af.add(aA, 0); T.af.add(tc - 0.0015, 0);
                    T.af.add(tc + 0.002, A_ * 1.4); T.af.add(tc + bd, A_ * 0.4);
                    T.af.add(bA, A_ * (vb ? 0.05 : 0.15)); T.af.add(s.t1 + 0.004, 0);
                    T.ah.add(aA, 0); T.ah.add(tc + 0.002, 0); T.ah.add(tc + bd + 0.004, asp); T.ah.add(s.t1, asp * 0.9); T.ah.add(s.t1 + 0.014, 0);
                    break;
                }
                case 'A': {                                          // африкати: змичка + тертя
                    const tc = s.t0 + 0.4 * dur;
                    both('av', aA, bA, 0);
                    T.af.add(aA, 0); T.af.add(tc - 0.001, 0); T.af.add(tc + 0.004, A_ * 1.1);
                    T.af.add(bA, A_ * 0.85); T.af.add(s.t1, 0);
                    both('ah', aA, bA, 0);
                    break;
                }
            }
        }

        // --- 8. Вибірка кривих ---
        const f0st = f0stArr;
        const z = new Float32Array(N);
        const drift = robot ? z : this.smoothNoise(N, cr, 2.5, 0.35 * (0.4 + 0.6 * Math.min(ex, 1.5)));
        const jit = z;   // jitter/shimmer тепер у джерелі, на кожен період
        const shim = z;
        const clamp = (arr, lo, hi, def) => { for (let i = 0; i < arr.length; i++) { const v = arr[i]; arr[i] = Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def; } return arr; };

        const curves = {};
        curves.f0 = new Float32Array(N);
        for (let i = 0; i < N; i++) curves.f0[i] = this.basePitch * Math.pow(2, (f0st[i] + drift[i] + jit[i]) / 12);
        clamp(curves.f0, 50, 600, this.basePitch);
        ['f1', 'f2', 'f3', 'f4'].forEach(k => { curves[k] = clamp(T[k].sample(N, cr), 150, 6500, 1000); });
        curves.av = T.av.sample(N, cr);
        for (let i = 0; i < N; i++) curves.av[i] *= 1 + shim[i];
        clamp(curves.av, 0, 1.5, 0);
        curves.ah = clamp(T.ah.sample(N, cr), 0, 1.5, 0);
        curves.af = clamp(T.af.sample(N, cr), 0, 2, 0);
        curves.nf = clamp(T.nf.sample(N, cr), 300, 9000, 3000);
        curves.nq = clamp(T.nq.sample(N, cr), 0.3, 12, 1);
        curves.tilt = clamp(T.tilt.sample(N, cr), 1500, 9000, 3500);
        curves.nzF = clamp(T.nzF.sample(N, cr), 300, 4000, 1200);
        curves.nzG = clamp(T.nzG.sample(N, cr), -30, 0, 0);
        curves.n2f = clamp(T.n2f.sample(N, cr), 300, 9500, 9000);
        curves.n2g = clamp(T.n2g.sample(N, cr), 0, 2, 0);
        curves.zf = clamp(T.zf.sample(N, cr), 300, 9500, 9500);
        curves.rd = clamp(T.rd.sample(N, cr), 0.4, 2.8, 1);
        // придих росте з Rd; при Rd > 2.3 голос переходить у шепіт (гасне вокалізація, шум збуджує тракт)
        for (let i = 0; i < N; i++) {
            const r = curves.rd[i], wh = Math.min(1, Math.max(0, (r - 2.3) / 0.4)), v = curves.av[i];
            curves.ah[i] = Math.min(1.5, curves.ah[i] + (0.05 * Math.min(1.5, Math.max(0, r - 1)) + 0.45 * wh) * Math.min(1, v));
            curves.av[i] = v * (1 - wh);
        }

        return { segs, cr, N, curves, speechEnd, total };
    }
}
