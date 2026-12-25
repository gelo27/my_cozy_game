export const EPISODE_LIMIT = 1024;
export const EPISODE_BYTES = 32;
export const FACT_LIMIT = 256;
export const FACT_BYTES = 16;

export type Point = Readonly<{ x: number; y: number; z: number }>;

export enum EventKind {
  Outcome = 1,
  Conversation,
  Report,
}

export const WORK_EVENTS = ['water', 'harvest', 'plant', 'chop', 'mine'] as const;

export interface SemanticEvent {
  kind: EventKind;
  action: number;
  actor: number;
  location: Point;
  reward: number;
  detail?: number;
  source?: number;
  evidenceMinute?: number;
  confidence?: number;
  /** Target identity is private to the acting NPC. */
  target?: number;
}

export interface MemorySave {
  episodes: string;
  facts: string;
}

const encode = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const decode = (data: string) => Uint8Array.from(atob(data), (c) => c.charCodeAt(0));

function isPacked(value: unknown, count: number, stride: number): value is string {
  if (typeof value !== 'string' || value.length > Math.ceil(count * stride / 3) * 4 ||
      value.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) return false;
  const bytes = value.length * 3 / 4 - (value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0);
  return bytes <= count * stride && bytes % stride === 0;
}

export function isMemorySave(value: unknown): value is MemorySave {
  return !!value && typeof value === 'object' && 'episodes' in value && 'facts' in value &&
    isPacked(value.episodes, EPISODE_LIMIT, EPISODE_BYTES) && isPacked(value.facts, FACT_LIMIT, FACT_BYTES);
}

/** Fixed-size, little-endian records. Episodic memory overwrites the oldest record. */
export class CognitiveMemory {
  private readonly episodes = new Uint8Array(EPISODE_LIMIT * EPISODE_BYTES);
  private readonly facts = new Uint8Array(FACT_LIMIT * FACT_BYTES);
  private readonly episodeView = new DataView(this.episodes.buffer);
  private readonly factView = new DataView(this.facts.buffer);
  private episodeHead = 0;
  private episodeCount = 0;
  private factCount = 0;
  private factHead = 0;

  public get counts() {
    return { episodes: this.episodeCount, facts: this.factCount, bytes: this.episodes.byteLength + this.facts.byteLength };
  }

  public record(event: SemanticEvent, minute: number, witnessed: boolean): void {
    const offset = this.episodeHead * EPISODE_BYTES;
    const v = this.episodeView;
    v.setUint16(offset, event.kind, true);
    v.setUint8(offset + 2, event.action);
    v.setUint8(offset + 3, witnessed ? 1 : 0);
    v.setUint32(offset + 4, event.actor, true);
    v.setUint32(offset + 8, witnessed ? 0 : event.target ?? 0, true);
    v.setUint32(offset + 12, minute, true);
    if (event.kind === EventKind.Report) v.setUint32(offset + 16, event.evidenceMinute ?? 0, true);
    else v.setInt32(offset + 16, Math.round(event.location.x * 10), true);
    v.setInt32(offset + 20, Math.round(event.location.z * 10), true);
    v.setInt16(offset + 24, Math.round(event.location.y * 10), true);
    if (event.kind === EventKind.Report) v.setUint8(offset + 26, event.confidence ?? 0);
    else v.setInt8(offset + 26, witnessed ? 0 : Math.round(event.reward * 100));
    v.setUint8(offset + 27, event.detail ?? 0);
    v.setUint32(offset + 28, event.source ?? 0, true);
    this.episodeHead = (this.episodeHead + 1) % EPISODE_LIMIT;
    this.episodeCount = Math.min(this.episodeCount + 1, EPISODE_LIMIT);

    // An observation supports a fact about what the actor has done, without their private reward or target.
    if ((event.kind === EventKind.Outcome && event.reward > 0) || event.kind === EventKind.Conversation ||
        event.kind === EventKind.Report) {
      this.updateFact(event.kind, event.action, event.detail ?? 0, event.actor, minute);
    }
  }

  private updateFact(kind: EventKind, action: number, detail: number, actor: number, minute: number): void {
    const v = this.factView;
    for (let i = 0; i < this.factCount; i++) {
      const offset = i * FACT_BYTES;
      if (v.getUint16(offset, true) !== kind || v.getUint8(offset + 2) !== action || v.getUint8(offset + 3) !== detail ||
          v.getUint32(offset + 4, true) !== actor) continue;
      v.setUint32(offset + 8, minute, true);
      v.setUint32(offset + 12, Math.min(0xffffffff, v.getUint32(offset + 12, true) + 1), true);
      return;
    }
    const offset = this.factHead * FACT_BYTES;
    v.setUint16(offset, kind, true);
    v.setUint8(offset + 2, action);
    v.setUint8(offset + 3, detail);
    v.setUint32(offset + 4, actor, true);
    v.setUint32(offset + 8, minute, true);
    v.setUint32(offset + 12, 1, true);
    this.factHead = (this.factHead + 1) % FACT_LIMIT;
    this.factCount = Math.min(this.factCount + 1, FACT_LIMIT);
  }

  public recent(limit = 8) {
    return Array.from({ length: Math.min(limit, this.episodeCount) }, (_, i) => {
      const offset = ((this.episodeHead - 1 - i + EPISODE_LIMIT) % EPISODE_LIMIT) * EPISODE_BYTES;
      const v = this.episodeView;
      const kind = v.getUint16(offset, true);
      return {
        kind, action: v.getUint8(offset + 2), witnessed: !!v.getUint8(offset + 3),
        actor: v.getUint32(offset + 4, true), target: v.getUint32(offset + 8, true),
        minute: v.getUint32(offset + 12, true),
        reward: kind === EventKind.Report ? 0 : v.getInt8(offset + 26) / 100,
        confidence: kind === EventKind.Report ? v.getUint8(offset + 26) : 255,
        detail: v.getUint8(offset + 27),
        source: v.getUint32(offset + 28, true),
        evidenceMinute: kind === EventKind.Report ? v.getUint32(offset + 16, true) : v.getUint32(offset + 12, true),
        x: kind === EventKind.Report ? 0 : v.getInt32(offset + 16, true) / 10, z: v.getInt32(offset + 20, true) / 10,
        y: v.getInt16(offset + 24, true) / 10,
      };
    });
  }

  public knownFacts() {
    const v = this.factView;
    return Array.from({ length: this.factCount }, (_, i) => {
      const offset = i * FACT_BYTES;
      return {
        kind: v.getUint16(offset, true), action: v.getUint8(offset + 2), actor: v.getUint32(offset + 4, true),
        detail: v.getUint8(offset + 3),
        minute: v.getUint32(offset + 8, true), times: v.getUint32(offset + 12, true),
      };
    });
  }

  /** How often `actor` is remembered finishing each kind of job (WORK_EVENTS order). */
  public jobsDoneBy(actor: number, workAction: number): number[] {
    const done = WORK_EVENTS.map(() => 0);
    for (const fact of this.knownFacts()) {
      if (fact.kind === EventKind.Outcome && fact.action === workAction && fact.actor === actor &&
          fact.detail >= 1 && fact.detail <= done.length) {
        done[fact.detail - 1] = Math.min(fact.times, 1_000_000);
      }
    }
    return done;
  }

  public serialize(): MemorySave {
    const oldest = (this.episodeHead - this.episodeCount + EPISODE_LIMIT) % EPISODE_LIMIT;
    const episodes = new Uint8Array(this.episodeCount * EPISODE_BYTES);
    const tail = this.episodes.subarray(oldest * EPISODE_BYTES, (oldest + this.episodeCount) * EPISODE_BYTES);
    episodes.set(tail);
    episodes.set(this.episodes.subarray(0, episodes.length - tail.length), tail.length);
    const facts = new Uint8Array(this.factCount * FACT_BYTES);
    const factTail = this.facts.subarray(this.factCount === FACT_LIMIT ? this.factHead * FACT_BYTES : 0, facts.length);
    facts.set(factTail);
    facts.set(this.facts.subarray(0, facts.length - factTail.length), factTail.length);
    return { episodes: encode(episodes), facts: encode(facts) };
  }

  public restore(save: MemorySave): void {
    const episodes = decode(save.episodes);
    const facts = decode(save.facts);
    this.episodes.fill(0);
    this.facts.fill(0);
    this.episodes.set(episodes);
    this.facts.set(facts);
    this.episodeCount = episodes.length / EPISODE_BYTES;
    this.episodeHead = this.episodeCount % EPISODE_LIMIT;
    this.factCount = facts.length / FACT_BYTES;
    this.factHead = this.factCount % FACT_LIMIT;
  }
}
