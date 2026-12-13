import { Vector3 } from 'three';
import type { WorkerNPC } from '../WorkerNPC';

const MAX_RECORDS = 24;
const MAX_ID = Number.MAX_SAFE_INTEGER - 1;
const MINUTES_PER_DAY = 1440;
const REST_AT = 10 * 60;
const REST_WINDOW = 3 * 60;
type State = 'pending' | 'running' | 'fulfilled' | 'expired' | 'cancelled';
type Location = [number, number, number];
interface Participant {
  slot: number;
  position: Location;
  cast?: Location;
}
export interface RestAgreement {
  id: number;
  due: number;
  deadline: number;
  participants: Participant[];
  state: State;
  completed: number[];
}
export interface AgreementSave {
  version: 1;
  nextId: number;
  records: RestAgreement[];
}

const integer = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;

function isLocation(value: unknown): value is Location {
  return Array.isArray(value) && value.length === 3 &&
    value.every((coordinate) => typeof coordinate === 'number' && Number.isFinite(coordinate) && Math.abs(coordinate) <= 3000);
}

function isAgreement(value: unknown): value is RestAgreement {
  if (!value || typeof value !== 'object') return false;
  const a = value as Partial<RestAgreement>;
  if (!integer(a.id, 1, MAX_ID) || !integer(a.due, 0, MAX_ID - REST_WINDOW) || a.deadline !== a.due + REST_WINDOW ||
      !Array.isArray(a.participants) || a.participants.length < 2 || a.participants.length > 3 ||
      !a.participants.every((p) => p && integer(p.slot, 0, 29) && isLocation(p.position) &&
        (p.cast === undefined || isLocation(p.cast) && Math.hypot(p.cast[0] - p.position[0], p.cast[2] - p.position[2]) <= 9)) ||
      a.participants.some((p) => (p.cast === undefined) !== (a.participants![0].cast === undefined)) ||
      !Array.isArray(a.completed) || a.completed.length > a.participants.length ||
      !a.completed.every((slot) => a.participants!.some((p) => p.slot === slot)) ||
      new Set(a.completed).size !== a.completed.length ||
      new Set(a.participants.map((p) => p.slot)).size !== a.participants.length) return false;
  if (a.state === 'pending') return a.completed.length === 0;
  if (a.state === 'running') return a.completed.length < a.participants.length;
  if (a.state === 'fulfilled') return a.completed.length === a.participants.length;
  return a.state === 'expired' || a.state === 'cancelled';
}

export function isAgreementSave(value: unknown): value is AgreementSave {
  if (!value || typeof value !== 'object') return false;
  const save = value as Partial<AgreementSave>;
  if (save.version !== 1 || !integer(save.nextId, 1, MAX_ID) || !Array.isArray(save.records) ||
      save.records.length > MAX_RECORDS || !save.records.every(isAgreement) ||
      !save.records.every(({ id }) => id < save.nextId!) ||
      new Set(save.records.map(({ id }) => id)).size !== save.records.length) return false;
  const busySlots = new Set<number>();
  for (const record of save.records) {
    if (!isOpen(record)) continue;
    for (const { slot } of record.participants) {
      if (busySlots.has(slot)) return false;
      busySlots.add(slot);
    }
  }
  return true;
}

const isOpen = (record: RestAgreement): boolean => record.state === 'pending' || record.state === 'running';

export function gameMinute(day: number, hour: number): number {
  return Math.floor(day * MINUTES_PER_DAY + hour * 60 + 1e-6);
}

export function tomorrowRest(day: number): number {
  return gameMinute(day + 1, REST_AT / 60);
}

const copy = (record: RestAgreement): RestAgreement => ({
  ...record,
  participants: record.participants.map(({ slot, position, cast }) => ({ slot, position: [...position], cast: cast && [...cast] })),
  completed: [...record.completed],
});

/** The world owns one commitment record per group, independent of ephemeral dialogue sessions. */
export class AgreementBook {
  public fishing: {
    waterAt: (point: Vector3) => number | undefined;
    catchAt: (point: Vector3, seed: number) => string | undefined;
  } | null = null;
  private nextId = 1;
  private records: RestAgreement[] = [];

  public get entries(): readonly RestAgreement[] {
    return this.records;
  }

  public pendingFor(slot: number): RestAgreement | undefined {
    return this.records.find((record) => isOpen(record) && record.participants.some((p) => p.slot === slot));
  }

  public schedule(workers: readonly WorkerNPC[], due: number, now: number, casts?: readonly Vector3[]): boolean {
    if (!integer(due, Math.floor(now) + 1, MAX_ID - REST_WINDOW) || this.nextId === MAX_ID ||
        workers.length < 2 || workers.length > 3 || new Set(workers.map((w) => w.slot)).size !== workers.length ||
        workers.some((w) => this.pendingFor(w.slot))) return false;
    if (casts && (!this.fishing || casts.length !== workers.length)) return false;
    const participants: Participant[] = workers.map((w, index) => ({
      slot: w.slot, position: w.getFeet().toArray(), cast: casts?.[index].toArray(),
    }));
    if (participants.some(({ position, cast }) => cast && (!isLocation(cast) ||
        Math.hypot(cast[0] - position[0], cast[2] - position[2]) > 9))) return false;
    if (!participants.every(({ slot, position }) => integer(slot, 0, 29) && isLocation(position))) return false;
    if (this.records.length >= MAX_RECORDS) {
      const closed = this.records.findIndex((record) => !isOpen(record));
      if (closed === -1) return false;
      this.records.splice(closed, 1);
    }
    this.records.push({ id: this.nextId++, due, deadline: due + REST_WINDOW, participants, completed: [], state: 'pending' });
    return true;
  }

  public workerRemoved(worker: WorkerNPC, workers: readonly WorkerNPC[]): void {
    for (const record of this.records) {
      if (isOpen(record) && record.participants.some((p) => p.slot === worker.slot)) this.close(record, workers, 'cancelled');
    }
  }

  public advance(now: number, workers: readonly WorkerNPC[]): void {
    if (!this.records.some(isOpen)) return;
    const bySlot = new Map(workers.map((worker) => [worker.slot, worker]));
    for (const record of this.records) {
      if (!isOpen(record)) continue;
      const participants = record.participants.map(({ slot }) => bySlot.get(slot));
      if (participants.some((worker) => !worker)) {
        this.close(record, workers, 'cancelled');
        continue;
      }
      if (now >= record.deadline) {
        if (participants.some((worker) => worker?.activeMeeting === record.id)) continue;
        this.close(record, workers, 'expired');
        continue;
      }
      if (now < record.due) {
        for (const worker of participants) worker?.cancelRestMeeting(record.id);
        continue;
      }
      const waiting = record.participants.filter(({ slot }) => !record.completed.includes(slot));
      const casts = waiting.map(({ cast }) => {
        if (!cast) return undefined;
        const target = new Vector3(...cast);
        const level = this.fishing?.waterAt(target);
        if (level === undefined) return undefined;
        target.y = level;
        return target;
      });
      if (waiting[0].cast && casts.some((cast) => !cast)) {
        this.close(record, workers, 'cancelled');
        continue;
      }
      if (waiting.some(({ slot }) => bySlot.get(slot)!.activeMeeting === record.id)) continue;
      for (const p of waiting) bySlot.get(p.slot)!.goToRestMeeting(record.id, new Vector3(...p.position));
      if (!waiting.every(({ slot }) => bySlot.get(slot)!.readyForRestMeeting(record.id))) continue;
      const attending = waiting.map(({ slot }) => bySlot.get(slot)!);
      if (!attending.every((worker) => attending.every((other) => worker === other ||
        worker.getFeet().distanceToSquared(other.getFeet()) <= 4 ** 2 && worker.canWitness(other.getFeet())))) continue;
      if (casts.some((cast, index) => cast && !attending[index].canCastAt(cast))) {
        this.close(record, workers, 'cancelled');
        continue;
      }
      record.state = 'running';
      for (const [index, { slot }] of waiting.entries()) {
        const cast = casts[index];
        if (cast) attending[index].startFishingTrip(record.id, cast);
        else {
          const partner = record.participants.find((p) => p.slot !== slot)!;
          attending[index].takeDialogueBreak(partner.slot + 1, record.id);
        }
      }
    }
  }

  public complete(id: number, worker: WorkerNPC, workers: readonly WorkerNPC[]): void {
    const record = this.records.find((a) => a.id === id);
    if (record?.state !== 'running' || !record.participants.some(({ slot }) => slot === worker.slot) ||
        record.completed.includes(worker.slot)) return;
    const cast = record.participants.find(({ slot }) => slot === worker.slot)?.cast;
    if (cast) {
      const fish = this.fishing?.catchAt(new Vector3(...cast), Math.imul(record.id, 31) + worker.slot);
      if (fish) worker.receiveCatch(fish);
    }
    record.completed.push(worker.slot);
    if (record.completed.length === record.participants.length) {
      record.state = 'fulfilled';
      for (const member of workers) {
        if (!record.completed.includes(member.slot)) continue;
        for (const slot of record.completed) if (slot !== member.slot) member.adjustTrust(slot, 4);
      }
    }
  }

  private close(record: RestAgreement, workers: readonly WorkerNPC[], state: 'cancelled' | 'expired'): void {
    // Only a worker who actually waited at the meeting can observe a no-show.
    if (state === 'expired' && record.state === 'pending') {
      const present = workers.filter((member) => record.participants.some((p) => p.slot === member.slot) &&
        member.readyForRestMeeting(record.id));
      for (const member of present) {
        for (const { slot } of record.participants) {
          if (!present.some((other) => other.slot === slot)) member.adjustTrust(slot, -5);
        }
      }
    }
    record.state = state;
    for (const worker of workers) worker.cancelMeeting(record.id);
  }

  public serialize(): AgreementSave | undefined {
    return this.records.length ? { version: 1, nextId: this.nextId, records: this.records.map(copy) } : undefined;
  }

  public restore(saved?: AgreementSave): void {
    this.nextId = saved?.nextId ?? 1;
    this.records = saved?.records.map(copy) ?? [];
  }
}
