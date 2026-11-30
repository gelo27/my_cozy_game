import { FormantSpeechSynthesizer } from './npc-formant-voice.mjs';

export const SAMPLE_RATE = 24_000;

function seededRandom(seed) {
    return () => {
        seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
        return seed / 4294967296;
    };
}

function coefficients(type, frequency, q, gain) {
    const angle = 2 * Math.PI * frequency / SAMPLE_RATE;
    const cos = Math.cos(angle);
    const alpha = Math.sin(angle) / (2 * q);
    if (type === 'peak') {
        const a = 10 ** (gain / 40);
        const scale = 1 / (1 + alpha / a);
        return [(1 + alpha * a) * scale, -2 * cos * scale, (1 - alpha * a) * scale, -2 * cos * scale, (1 - alpha / a) * scale];
    }
    const scale = 1 / (1 + alpha);
    const a1 = -2 * cos * scale;
    const a2 = (1 - alpha) * scale;
    if (type === 'band') return [alpha * scale, 0, -alpha * scale, a1, a2];
    const b0 = (type === 'high' ? 1 + cos : 1 - cos) * 0.5 * scale;
    return [b0, b0 * (type === 'high' ? -2 : 2), b0, a1, a2];
}

function filter(input, type, frequency, q = 0.707, gain = 0) {
    const output = new Float32Array(input.length);
    const at = (value, i) => typeof value === 'number' ? value : value[i];
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < input.length; i++) {
        const [b0, b1, b2, a1, a2] = coefficients(type, at(frequency, i), at(q, i), at(gain, i));
        const x = input[i];
        const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
        output[i] = y;
        x2 = x1; x1 = x;
        y2 = y1; y1 = y;
    }
    return output;
}

function render(voice, text, chipmunk) {
    const plan = voice.planUtterance(text);
    const lastPhone = plan.segs.slice().reverse().find(segment => segment.type === 'ph');
    if (!lastPhone) throw new Error(`No phonemes for ${text}`);
    const { voice: glottal, env: flow } = voice.buildSource(plan, SAMPLE_RATE);
    const length = Math.ceil((lastPhone.t1 + 0.095) * SAMPLE_RATE);
    const position = plan.cr / SAMPLE_RATE;
    const curve = key => Float32Array.from({ length }, (_, i) => {
        const index = i * position;
        const left = Math.min(Math.floor(index), plan.N - 2);
        const values = plan.curves[key];
        return values[left] + (values[left + 1] - values[left]) * (index - left);
    });

    const noise = Float32Array.from({ length }, () => voice.random() * 2 - 1);
    const aspiration = filter(noise, 'band', 1800, 0.6);
    const av = curve('av'), ah = curve('ah'), af = curve('af');
    let oral = Float32Array.from({ length }, (_, i) => glottal[i] * av[i] * voice.VOICE_LEVEL + aspiration[i] * ah[i] * voice.ASP_LEVEL);
    oral = filter(oral, 'low', curve('tilt'));
    const bandwidths = [160, 200, 260, 330];
    const gains = [18, 17, 13, 9];
    for (let i = 0; i < bandwidths.length; i++) {
        const frequency = curve(`f${i + 1}`);
        oral = filter(oral, 'peak', frequency, frequency.map(value => Math.max(1.5, value / bandwidths[i])), gains[i]);
    }
    oral = filter(oral, 'peak', 4600 * voice.timbre, 10, 6);
    oral = filter(oral, 'peak', curve('nzF'), 3, curve('nzG'));

    const primary = filter(noise, 'band', curve('nf'), curve('nq'));
    const secondary = filter(noise, 'band', curve('n2f'), 1.4);
    const n2g = curve('n2g');
    const fricative = filter(primary.map((value, i) => value + secondary[i] * n2g[i]), 'peak', curve('zf'), 2.5, -15);
    let mix = oral.map((value, i) => value + fricative[i] * af[i] * voice.FRIC_LEVEL * flow[i]);
    mix = filter(mix, 'high', 75);
    mix = filter(mix, 'peak', 3000, 0.9, chipmunk ? 1.5 : 2.5);
    mix = filter(mix, 'low', chipmunk ? 7900 : 9000);

    const active = mix.slice(0.035 * SAMPLE_RATE, lastPhone.t1 * SAMPLE_RATE);
    const rms = Math.sqrt(active.reduce((sum, value) => sum + value * value, 0) / active.length);
    if (!Number.isFinite(rms) || rms < 0.008) throw new Error(`Invalid synthesized audio for ${text}: ${rms}`);
    const level = Math.min(2, 0.16 / rms);
    const fade = Math.round(0.012 * SAMPLE_RATE);
    return Float32Array.from(mix, (value, i) => {
        const envelope = Math.min(1, i / fade, (mix.length - 1 - i) / fade);
        return Math.tanh(value * level * 1.5) / 1.5 * envelope;
    });
}

export function renderNpcLine(text, language, style, phraseIndex) {
    const voice = new FormantSpeechSynthesizer();
    const chipmunk = style === 'chipmunk';
    voice.basePitch = chipmunk ? 235 : language === 'en' ? 157 : 154;
    voice.rdBase = chipmunk ? 1.43 : 1.28;
    voice.timbre = chipmunk ? 1.12 : 1.035;
    voice.speed = chipmunk ? 1.025 : 1.05;
    voice.expressiveness = chipmunk ? 1.10 : 0.82;
    voice.random = seededRandom((language === 'uk' ? 8125 : 5494) + phraseIndex * 169);
    return render(voice, text, chipmunk);
}
