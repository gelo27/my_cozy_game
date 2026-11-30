import { renderNpcLine, SAMPLE_RATE } from './render-npc-line.mjs';

self.onmessage = ({ data: { id, text, language, style, phraseIndex } }) => {
  try {
    const { buffer } = renderNpcLine(text, language, style, phraseIndex);
    self.postMessage({ id, pcm: buffer, sampleRate: SAMPLE_RATE }, { transfer: [buffer] });
  } catch {
    self.postMessage({ id });
  }
};
