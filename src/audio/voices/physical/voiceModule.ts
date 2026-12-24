import simd from './airway/native/voice-simd.wasm?url';
import plain from './airway/native/voice-plain.wasm?url';
import { hasSimd, useVoiceModule } from './airway/native/engine.mjs';

/** Speech never waits longer than this for the faster engine. Lines before it arrives are spoken by the JavaScript one. */
const PATIENCE = 1500;

async function load(): Promise<void> {
  const response = await fetch(hasSimd() ? simd : plain);
  if (!response.ok) throw new Error(`The voice module answered ${response.status}`);
  // Not every host serves .wasm with the type that streaming compilation asks for.
  useVoiceModule(await WebAssembly.compile(await response.arrayBuffer()));
}

/** Settles once the voice may start, whether or not this browser got its WebAssembly. */
export const voiceModule: Promise<unknown> = Promise.race([
  load().catch(error => console.warn('The voice runs without WebAssembly', error)),
  new Promise(resolve => setTimeout(resolve, PATIENCE)),
]);
