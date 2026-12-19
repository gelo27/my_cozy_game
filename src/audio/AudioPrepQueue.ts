type Priority = 'song' | 'background';
interface Work {
  start(): Promise<void>;
  priority: Priority;
  queued: number;
}

const pending: Work[] = [];
let active = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let busyUntil = 0;
const abortError = () => new DOMException('Audio preparation cancelled', 'AbortError');

export function noteAudioPrepPressure(frameWorkMs: number, buildingCave: boolean): void {
  if (frameWorkMs > 11 || buildingCave) busyUntil = performance.now() + 125;
}

function wake(delay = 0): void {
  if (active) return;
  if (timer !== undefined) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = undefined;
    const i = pending.findIndex(w => w.priority === 'song');
    const w = pending[i < 0 ? 0 : i];
    if (!w) return;
    const now = performance.now();
    if (i < 0 && now < busyUntil && now - w.queued < 650) {
      wake(Math.min(busyUntil - now, 650 - (now - w.queued)));
      return;
    }
    pending.splice(i < 0 ? 0 : i, 1);
    active = true;
    void w.start().finally(() => { active = false; wake(); });
  }, delay);
}

export function queueAudioPrep<T>(priority: Priority, run: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  if (signal?.aborted) return Promise.reject(abortError());
  return new Promise<T>((resolve, reject) => {
    const cancel = () => {
      const i = pending.indexOf(work);
      if (i >= 0) pending.splice(i, 1);
      reject(abortError());
    };
    const work: Work = { priority, queued: performance.now(),
      async start() {
        signal?.removeEventListener('abort', cancel);
        try {
          if (signal?.aborted) throw abortError();
          resolve(await run());
        } catch (error) { reject(error); }
      },
    };
    signal?.addEventListener('abort', cancel, { once: true });
    pending.push(work);
    wake();
  });
}
