import { reportAirwayPace, type AirwayTuning } from '../AirwayTuning';
import { VoiceStream } from '../VoiceStream';
import type { UtterancePlan } from './articulatory/planner';
import type { Segment } from './phonetics/ukrainian';
import { OUT_RATE } from './airway/dsp.mjs';

export interface AirwayTake { plan: UtterancePlan; timbre: number; basePitch: number; oqBase: number; bass: number }
export interface AirwayRequest { id: number; take?: AirwayTake; tuning?: AirwayTuning; cancel?: boolean }
export interface AirwayReply { id: number; segs?: Segment[]; length?: number; part?: Float32Array<ArrayBuffer>; done?: boolean; spent?: number; error?: string }
export interface AirwaySound { segs: Segment[]; stream: VoiceStream }

const RATE = OUT_RATE, PATIENCE = 12000;
// Pieces arrive a syllable at a time. The sound in hand has to last until the next one is worked out.
const PIECE = 0.35, MARGIN = 1.4;
// Seconds of work per second of speech, learned from the lines before. The first guess is a slow device.
let usualPace = 0.5;

interface Job { lane: number; part?(samples: Float32Array<ArrayBuffer>): void; segs?: Segment[]; stream?: VoiceStream; begin(sound?: AirwaySound): void; fail(error: Error): void; timeout: number }
// Speech uses the first worker, which is already warm when somebody starts to sing. Every further singer
// gets one of their own, so a trio is ready as soon as a solo.
const workers: (Worker | undefined)[] = [];
let lastId = 0;
const jobs = new Map<number, Job>();

function close(id: number, error?: Error) {
  const job = jobs.get(id);
  if (!job) return;
  jobs.delete(id);
  clearTimeout(job.timeout);
  job.stream?.end(!error);
  if (job.part && !error) job.begin();
  else if (error || !job.stream) job.fail(error ?? new Error('The voice worker returned no sound'));
  else job.begin({ segs: job.segs!, stream: job.stream });
}

function dropWorker(lane: number) {
  workers[lane]?.terminate();
  workers[lane] = undefined;
  for (const [id, job] of [...jobs]) if (job.lane === lane) close(id, new Error('The voice worker stopped'));
}

const wait = (lane: number) => window.setTimeout(() => dropWorker(lane), PATIENCE);

function request(lane: number, message: AirwayRequest) {
  let worker = workers[lane];
  if (!worker) {
    worker = workers[lane] = new Worker(new URL('./airwayVoice.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = receive;
    worker.onerror = worker.onmessageerror = () => dropWorker(lane);
  }
  worker.postMessage(message);
}

function receive({ data }: MessageEvent<AirwayReply>) {
  const job = jobs.get(data.id);
  if (!job) return;
  clearTimeout(job.timeout);
  job.timeout = wait(job.lane);
  if (data.done && job.stream) {
    const pace = data.spent! / 1000 / job.stream.buffer.duration;
    usualPace += (pace - usualPace) * 0.5;
    reportAirwayPace(pace);
  }
  if (data.error || data.done) close(data.id, data.error ? new Error(data.error) : undefined);
  else if (data.segs) {
    job.segs = data.segs;
    if (!job.part) job.stream = new VoiceStream(data.length!, RATE);
  } else if (data.part) {
    if (job.part) { job.part(data.part); return; }
    const { stream } = job;
    stream!.add(data.part);
    // A device slower than speech itself collects a longer start, so that the line never breaks off.
    const made = stream!.ready / RATE, left = stream!.buffer.duration - made, pace = MARGIN * usualPace;
    if (made >= Math.max(0.04, PIECE * pace) + Math.max(0, left * (pace - 1))) job.begin({ segs: job.segs!, stream: stream! });
  }
}

/** Resolves as soon as the line can be played without a break. The rest of it keeps arriving in the stream. */
export function speakInWorker(take: AirwayTake, tuning: AirwayTuning): Promise<AirwaySound> {
  const id = ++lastId;
  return new Promise<AirwaySound>((begin, fail) => {
    jobs.set(id, { lane: 0, begin: sound => begin(sound!), fail, timeout: wait(0) });
    try { request(0, { id, take, tuning }); } catch (error) { close(id, error as Error); }
  });
}

/** Sings one part of a song on its own worker and hands over every piece as it comes. Resolves with the last one. */
export function singInWorker(singer: number, take: AirwayTake, tuning: AirwayTuning, part: (samples: Float32Array) => void, signal?: AbortSignal): Promise<void> {
  const id = ++lastId, lane = singer;
  return new Promise<void>((resolve, reject) => {
    const cancel = () => {
      if (!jobs.has(id)) return;
      workers[lane]?.postMessage({ id, cancel: true } satisfies AirwayRequest);
      close(id, new DOMException('Song cancelled', 'AbortError'));
    };
    const settled = (finish: () => void) => { signal?.removeEventListener('abort', cancel); finish(); };
    jobs.set(id, { lane, part, begin: () => settled(resolve), fail: error => settled(() => reject(error)), timeout: wait(lane) });
    signal?.addEventListener('abort', cancel, { once: true });
    try { request(lane, { id, take, tuning }); } catch (error) { close(id, error as Error); }
  });
}
