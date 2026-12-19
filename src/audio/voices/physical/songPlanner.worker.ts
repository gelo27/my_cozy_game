import { prepareSongPlan, type SongPlanRequest } from './SongPlanner';

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<SongPlanRequest>) => void) | null;
  postMessage(value: unknown, transfer?: Transferable[]): void;
};
scope.onmessage = ({ data }) => {
  try {
    const result = prepareSongPlan(data);
    const buffers = new Set<ArrayBuffer>();
    const seen = new Set<object>();
    const take = (value: unknown): void => {
      if (!value || typeof value !== 'object' || seen.has(value)) return;
      seen.add(value);
      if (ArrayBuffer.isView(value)) {
        if (value.buffer instanceof ArrayBuffer) buffers.add(value.buffer);
      } else if (value instanceof ArrayBuffer) buffers.add(value);
      else Object.values(value).forEach(take);
    };
    take(result);
    scope.postMessage({ result }, [...buffers]);
  } catch (error) {
    scope.postMessage({ error: String(error) });
  }
};
