import type { AirwayReply, AirwayRequest } from './AirwayVoiceClient';
import { openAirway } from './airway/voice.mjs';
import { useVoiceModule, usesVoiceModule } from './airway/native/engine.mjs';
import { voiceModule } from './voiceModule';

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<AirwayRequest>) => void) | null;
  postMessage(value: AirwayReply, transfer?: Transferable[]): void;
};
interface Line { id: number; sung: boolean; samples: Float32Array; sent: number; spent: number; pieces: Iterator<number> }
const lines: Line[] = [];
const turn = new MessageChannel();

// Lines take turns, piece by piece, and speech goes before a song, which has sound in hand. A new one starts at once even if an earlier one is still being worked out.
scope.onmessage = async ({ data: { id, take, tuning, cancel } }) => {
  await voiceModule; // Messages keep their order: each one waits for the same promise.
  if (cancel) {
    const i = lines.findIndex(line => line.id === id);
    if (i >= 0) lines.splice(i, 1);
    return;
  }
  try {
    const started = performance.now();
    const { pieces, samples, segs, length } = openAirway(take!, tuning);
    scope.postMessage({ id, segs, length });
    lines.push({ id, sung: take!.plan.isSong, samples, sent: 0, spent: performance.now() - started, pieces: pieces() });
    if (lines.length === 1) turn.port2.postMessage(0);
  } catch (error) {
    scope.postMessage({ id, error: String(error) });
  }
};
turn.port1.onmessage = () => {
  const spoken = lines.findIndex(line => !line.sung), [line] = lines.splice(Math.max(0, spoken), 1);
  if (!line) return;
  const { id } = line, started = performance.now();
  try {
    const { done, value } = line.pieces.next();
    line.spent += performance.now() - started;
    if (done) scope.postMessage({ id, done: true, spent: line.spent });
    else {
      const part = line.samples.slice(line.sent, value) as Float32Array<ArrayBuffer>;
      scope.postMessage({ id, part }, [part.buffer]);
      line.sent = value;
      lines.push(line);
    }
  } catch (error) {
    // Whatever went wrong inside the module, the next lines are safer without it.
    if (usesVoiceModule()) useVoiceModule();
    scope.postMessage({ id, error: String(error) });
  }
  if (lines.length) turn.port2.postMessage(0);
};
