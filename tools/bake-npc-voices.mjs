// node tools/bake-npc-voices.mjs <output-directory> [modern|chipmunk]
// Review the generated files before replacing the two game sprites and timings.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderNpcLine, SAMPLE_RATE } from '../src/audio/voices/render-npc-line.mjs';
import { stripStress, ukrainianLines } from '../src/audio/voices/npc-stress.mjs';

const phrases = JSON.parse(readFileSync(new URL('../src/audio/voices/phrases.json', import.meta.url), 'utf8'));

function bake(output, style) {
    mkdirSync(output, { recursive: true });
    const timings = {};
    const prefix = style === 'chipmunk' ? 'chipmunk-' : '';
    for (const language of ['en', 'uk']) {
        const pcm = [];
        const gap = Buffer.alloc(0.09 * SAMPLE_RATE * 2);
        let sampleOffset = 0;
        timings[language] = {};
        for (const [index, [id, text]] of Object.entries(phrases).entries()) {
            const line = language === 'uk' ? ukrainianLines[id] ?? text.uk : text.en;
            if (stripStress(line) !== text[language]) throw new Error(`NPC line ${language}/${id} differs from its subtitle`);
            const samples = renderNpcLine(line, language, style, index);
            timings[language][id] = [sampleOffset / SAMPLE_RATE, samples.length / SAMPLE_RATE];
            const bytes = Buffer.alloc(samples.length * 2);
            samples.forEach((sample, i) => bytes.writeInt16LE(Math.round(sample * 32767), i * 2));
            pcm.push(bytes, gap);
            sampleOffset += samples.length + gap.length / 2;
        }
        const encoder = fileURLToPath(new URL('./encode-npc-voice-mp3.py', import.meta.url));
        const result = spawnSync(process.env.PYTHON ?? 'python', [encoder, join(output, `${prefix}${language}.mp3`)], {
            input: Buffer.concat(pcm), stdio: ['pipe', 'inherit', 'inherit'],
        });
        if (result.error) throw result.error;
        if (result.status !== 0) throw new Error(`MP3 encoding failed for ${language}`);
    }
    writeFileSync(join(output, prefix + 'timings.json'), JSON.stringify(timings, null, 2) + '\n');
}

if (!process.argv[2]) throw new Error('Provide the output directory for the synthesized voice sprites.');
const style = process.argv[3] ?? 'modern';
if (style !== 'modern' && style !== 'chipmunk') throw new Error('Unknown NPC voice style');
bake(process.argv[2], style);
