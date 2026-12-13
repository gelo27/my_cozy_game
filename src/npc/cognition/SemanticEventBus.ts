import type { Point, SemanticEvent } from './CognitiveMemory';

export const PERCEPTION_RADIUS = 8;
export const EVENT_BUDGET = 4;
export const DELIVERY_BUDGET = 16;
const QUEUE_LIMIT = 16;

export interface EventObserver {
  readonly slot: number;
  canWitness(location: Point): boolean;
  observeEvent(event: SemanticEvent): void;
}

/** Capture witnesses at emission. Deferred delivery cannot reveal an event to an NPC who moved nearby later. */
export class SemanticEventBus {
  private readonly pending: { event: SemanticEvent; recipients: EventObserver[]; next: number }[] = [];
  private remaining = EVENT_BUDGET;
  private dropped = 0;

  public beginFrame(): void {
    this.remaining = EVENT_BUDGET;
  }

  public emit(source: EventObserver, event: SemanticEvent, observers: readonly EventObserver[]): void {
    if (this.remaining <= 0 || this.pending.length >= QUEUE_LIMIT) {
      this.dropped++;
      return;
    }
    this.remaining--;
    const recipients = observers.filter((observer) => observer !== source && observer.canWitness(event.location));
    if (recipients.length === 0) return;
    this.pending.push({
      event: { ...event, location: { ...event.location }, target: undefined, reward: Math.sign(event.reward) },
      recipients, next: 0,
    });
  }

  public flush(active: readonly EventObserver[]): number {
    let delivered = 0;
    let budget = DELIVERY_BUDGET;
    while (budget > 0 && this.pending.length > 0) {
      const batch = this.pending[0];
      const observer = batch.recipients[batch.next++];
      budget--;
      if (active.includes(observer)) {
        observer.observeEvent(batch.event);
        delivered++;
      }
      if (batch.next === batch.recipients.length) this.pending.shift();
    }
    return delivered;
  }

  public get stats() {
    return { queued: this.pending.length, dropped: this.dropped };
  }

  public clear(): void {
    this.pending.length = 0;
    this.dropped = 0;
    this.beginFrame();
  }
}

export function withinPerception(observer: Point, location: Point): boolean {
  const dy = observer.y - location.y;
  return Math.abs(dy) < 1.5 &&
    (observer.x - location.x) ** 2 + dy ** 2 + (observer.z - location.z) ** 2 <= PERCEPTION_RADIUS ** 2;
}
