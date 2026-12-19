import { prepareSongPlan, type PreparedSongPlan, type SongPlanRequest } from './SongPlanner';

let worker: Worker | undefined;
let unavailable = false;
const cancelled = () => new DOMException('Song preparation cancelled', 'AbortError');

export async function planSongInWorker(request: SongPlanRequest, signal?: AbortSignal): Promise<PreparedSongPlan> {
  if (signal?.aborted) throw cancelled();
  if (!unavailable) {
    try {
      worker ??= new Worker(new URL('./songPlanner.worker.ts', import.meta.url), { type: 'module' });
      const current = worker;
      return await new Promise<PreparedSongPlan>((resolve, reject) => {
        const finish = () => {
          clearTimeout(timeout);
          current.removeEventListener('message', message);
          current.removeEventListener('error', failed);
          current.removeEventListener('messageerror', failed);
          signal?.removeEventListener('abort', abort);
        };
        const failed = () => { finish(); reject(new Error('Song worker did not return a score')); };
        const abort = () => {
          finish();
          current.terminate();
          if (worker === current) worker = undefined;
          reject(cancelled());
        };
        const message = (e: MessageEvent<{ result?: PreparedSongPlan; error?: string }>) => {
          finish();
          if (e.data.result) resolve(e.data.result);
          else reject(new Error(e.data.error ?? 'Empty song plan'));
        };
        const timeout = setTimeout(failed, 12000);
        current.addEventListener('message', message);
        current.addEventListener('error', failed);
        current.addEventListener('messageerror', failed);
        signal?.addEventListener('abort', abort, { once: true });
        try { current.postMessage(request); } catch { failed(); }
      });
    } catch (error) {
      if (signal?.aborted) throw error;
      unavailable = true;
      worker?.terminate();
      worker = undefined;
    }
  }
  await new Promise<void>(r => setTimeout(r, 0));
  if (signal?.aborted) throw cancelled();
  return prepareSongPlan(request);
}
