import * as THREE from 'three';
import { characterVoice } from '../audio/voices/CharacterVoice';
import type { NpcSongId } from '../audio/voices/npcSongs';
import type { WorkerNPC } from './WorkerNPC';

/** One performance. The backing singers keep their voice indices even if one path is blocked. */
export class SongGroup {
  private singers: WorkerNPC[] = [];
  private arrived?: (voices: (WorkerNPC | null)[]) => void;
  private remaining = 5;

  constructor(private lead: WorkerNPC, private song: NpcSongId) {
    lead.singing = song;
  }

  /** Known as soon as they set off, before anyone has arrived. */
  get backing(): readonly WorkerNPC[] { return this.singers; }

  gather(crew: WorkerNPC[], player: THREE.Vector3): Promise<(WorkerNPC | null)[]> {
    const origin = this.lead.getFeet();
    const back = origin.clone().sub(player).setY(0);
    if (!back.lengthSq()) back.set(0, 0, 1);
    back.normalize();
    const side = new THREE.Vector3(-back.z, 0, back.x);
    const row = origin.clone().addScaledVector(back, 1.15);
    const spots = [-1, 1].map(sign => row.clone().addScaledVector(side, sign * 1.15));
    const around = crew.filter(w => w !== this.lead && w.canJoinSong)
      .map(w => ({ w, feet: w.getFeet() }))
      .filter(({ feet }) => feet.distanceToSquared(origin) <= 22 ** 2 && Math.abs(feet.y - origin.y) < 3)
      .sort((a, b) => a.feet.distanceToSquared(origin) - b.feet.distanceToSquared(origin));
    // This song is a duet, and the second voice is the girl who answers.
    const duet = this.song === 'uk_pidmanula', girl = duet
      ? around.find(({ w }) => characterVoice(w.slot + 1).gender === 'feminine') : undefined;
    const nearby = (girl ? [girl, ...around.filter(other => other !== girl)] : around).slice(0, duet ? 1 : 2);
    if (!nearby.length) return Promise.resolve([]);
    // Assign left/right in approach order to avoid crossing paths.
    nearby.sort((a, b) => a.feet.dot(side) - b.feet.dot(side));
    if (nearby.length === 1 && nearby[0].feet.dot(side) > row.dot(side)) spots.reverse();
    this.singers = nearby.map(({ w }, i) => {
      this.remaining = Math.max(this.remaining, nearby[i].feet.distanceTo(spots[i]) / 4.5 + 1.5);
      w.joinSong(this.song, spots[i], origin, back);
      return w;
    });
    return new Promise(resolve => { this.arrived = resolve; });
  }

  update(dt: number): void {
    if (!this.arrived) return;
    this.remaining -= dt;
    if (this.remaining > 0 && !this.singers.every(w => w.inSongPosition)) return;
    const voices = this.singers.map(w => {
      if (w.inSongPosition) return w;
      w.leaveSong();
      return null;
    });
    this.singers = voices.filter(w => w !== null);
    this.arrived(voices);
    this.arrived = undefined;
  }

  stop(): void {
    this.arrived?.([]);
    this.arrived = undefined;
    this.lead.leaveSong();
    for (const w of this.singers) w.leaveSong();
    this.singers = [];
  }
}
