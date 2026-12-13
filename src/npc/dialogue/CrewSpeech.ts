const MAX_WAITING = 3;
const MAX_WAIT_SECONDS = 10;
const CREW_PAUSE_SECONDS = 2.5;

export type CrewPlaybackState = 'active' | 'finished' | 'interrupted';

/** One audible conversation per listener. Simulation produces acts independently of playback. */
export class CrewSpeech<T> {
  private time = 0;
  private nextStart = 0;
  private crew: number | null = null;
  private readonly waiting: { line: T; expires: number }[] = [];

  public get reserved(): boolean {
    return this.crew !== null || this.time < this.nextStart;
  }

  public offer(crew: number, line: T, opening: boolean, canStart: boolean): void {
    if (this.crew === null) {
      if (!opening || !canStart || this.time < this.nextStart) return;
      this.crew = crew;
    }
    if (this.crew !== crew || this.waiting.length >= MAX_WAITING) return;
    this.waiting.push({ line, expires: this.time + MAX_WAIT_SECONDS });
  }

  public update(dt: number, ready: boolean, status: (crew: number) => CrewPlaybackState, play: (line: T) => boolean): void {
    this.time += dt;
    if (this.crew === null) return;
    const state = status(this.crew);
    if (state === 'interrupted') this.waiting.length = 0;
    while (this.waiting.length && this.waiting[0].expires <= this.time) this.waiting.shift();
    if (!ready) return;
    while (this.waiting.length) {
      if (play(this.waiting.shift()!.line)) return;
    }
    if (state !== 'active') this.clear();
  }

  public clear(): void {
    if (this.crew !== null) this.nextStart = this.time + CREW_PAUSE_SECONDS;
    this.crew = null;
    this.waiting.length = 0;
  }
}
