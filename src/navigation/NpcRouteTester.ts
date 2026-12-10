import * as THREE from 'three';
import { NPCAgent, NPC_WALK, type DoorControl } from '../npc/NPCAgent';
import { NpcTraffic } from '../npc/NpcTraffic';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { GridNavigator, RouteInspection } from './GridNavigator';
import type { RoadGraph } from './RoadGraph';

const WORKER_NODES = 1000;
const WORKER_SAMPLES = 60;
const COUNTS = [1, 10, 30];
type Mode = 'roads' | 'grid';

interface Sample {
  ms: number;
  samples: number;
  outcome: RouteInspection['outcome'];
  source: RouteInspection['source'];
}

export interface RouteBenchmarkResult {
  count: number;
  mode: Mode;
  cold: Sample;
  warmP95: number;
  warmAverageSamples: number;
  warmPartial: number;
  warmUnreachable: number;
  warmRoads: number;
}

class TestAgent extends NPCAgent {
  protected planNodes = WORKER_NODES;
  protected planSamples = WORKER_SAMPLES;
  public onPlan?: (start: THREE.Vector3, result: RouteInspection) => void;

  constructor(physics: PhysicsWorld, scene: THREE.Scene, nav: GridNavigator, start: THREE.Vector3, doors: DoorControl) {
    super(physics, scene, nav, start, 'Route test', doors, 0xffc275, 'route', new NpcTraffic());
  }

  public walk(dt: number, goal: THREE.Vector3): void {
    // Only the test walker runs in the editor. A distant observer lets it operate doors normally.
    this.drive(dt, goal, NPC_WALK, goal);
  }

  protected planRoute(start: THREE.Vector3, goal: THREE.Vector3) {
    const result = this.nav.inspectPath(start, goal, this.planNodes, this.planSamples);
    this.onPlan?.(start, result);
    return result.path;
  }

  public stop(hide: boolean): void {
    this.closeOpenedDoors();
    this.clearPath();
    this.speed = 0;
    this.model.group.visible = !hide;
  }
}

interface Benchmark {
  index: number;
  revision: string;
  navigator: GridNavigator | null;
  samples: Sample[];
}

/** Editor-only walker, route overlay and scheduled A/B planning workload. */
export class NpcRouteTester {
  public picking: 'start' | 'goal' | null = null;
  public status: 'idle' | 'queued' | 'walking' | 'arrived' | 'stalled' | 'invalid' | 'changed' = 'idle';
  public start: THREE.Vector3 | null = null;
  public goal: THREE.Vector3 | null = null;
  public result: RouteInspection | null = null;
  public readonly benchmarkResults: RouteBenchmarkResult[] = [];
  private benchmark: Benchmark | null = null;
  private agent: TestAgent | null = null;
  private timeLeft = 0;
  private stalledFor = 0;
  private readonly feet = new THREE.Vector3();
  private readonly nextFeet = new THREE.Vector3();
  private readonly listeners = new Set<() => void>();
  private readonly overlay = new THREE.Group();
  private readonly route = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xff6395, depthTest: false, toneMapped: false }));
  private readonly roads = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xffdf50, depthTest: false, toneMapped: false }));
  private readonly markers = [0x58ec99, 0xff8a62].map((color) => new THREE.Mesh(
    new THREE.RingGeometry(0.42, 0.6, 24).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color, depthTest: false, toneMapped: false, side: THREE.DoubleSide }),
  ));

  constructor(private readonly scene: THREE.Scene, private readonly physics: PhysicsWorld,
    private readonly nav: GridNavigator, private readonly graph: RoadGraph,
    private readonly doors: DoorControl, private readonly revision: () => string) {
    this.overlay.add(this.route, this.roads, ...this.markers);
    this.overlay.visible = false;
    this.route.renderOrder = 998;
    this.roads.renderOrder = 999;
    for (const marker of this.markers) {
      marker.visible = false;
      marker.renderOrder = 1000;
    }
    scene.add(this.overlay);
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private changed(): void { for (const listener of this.listeners) listener(); }
  public get benchmarking(): boolean { return !!this.benchmark; }

  public arm(): void {
    this.clear();
    this.overlay.visible = true;
    this.picking = 'start';
    this.changed();
  }

  public pick(point: THREE.Vector3): void {
    if (this.picking === 'start') {
      this.start = point.clone();
      this.showMarker(0, point);
      this.picking = 'goal';
    } else if (this.picking === 'goal') {
      this.goal = point.clone();
      this.showMarker(1, point);
      this.picking = null;
      this.run();
      return;
    }
    this.changed();
  }

  public run(): void {
    if (!this.start || !this.goal) return;
    this.stop();
    this.clearTrace();
    this.status = 'queued';
    this.changed();
  }

  public compare(): void {
    if (!this.start || !this.goal) return;
    this.stop();
    this.benchmarkResults.length = 0;
    this.benchmark = { index: 0, revision: this.revision(), navigator: null, samples: [] };
    this.changed();
  }

  public stop(): void {
    this.benchmark = null;
    this.picking = null;
    this.agent?.stop(true);
    this.status = 'idle';
    this.changed();
  }

  public clear(): void {
    this.stop();
    this.start = this.goal = null;
    this.benchmarkResults.length = 0;
    this.overlay.visible = false;
    for (const marker of this.markers) marker.visible = false;
    this.clearTrace();
    this.changed();
  }

  public update(dt: number): void {
    if (this.benchmark) {
      if (this.revision() !== this.benchmark.revision) {
        this.benchmark = null;
        this.status = 'changed';
        this.changed();
      } else if (!this.graph.pending) this.updateBenchmark(this.benchmark);
      return;
    }
    if (this.status === 'queued' && !this.graph.pending) this.startWalker();
    if (this.status !== 'walking' || !this.agent || !this.goal) return;
    const distance = this.agent.getFeet(this.feet).distanceTo(this.goal);
    if (distance <= 0.6) this.finish('arrived');
    else if (this.stalledFor >= 6 || this.timeLeft <= 0) this.finish('stalled');
    else {
      this.timeLeft -= dt;
      this.agent.walk(dt, this.goal);
      this.stalledFor = this.agent.getFeet(this.nextFeet).distanceToSquared(this.feet) > 1e-5 ? 0 : this.stalledFor + dt;
    }
  }

  private startWalker(): void {
    const start = this.start!, goal = this.goal!;
    const snap = (p: THREE.Vector3) => this.nav.snap(p.x, p.z, p.y) ?? this.nav.nearestWalkable(p, 2);
    const a = snap(start), b = snap(goal);
    if (!a || !b) { this.finish('invalid'); return; }
    start.set(a.x, a.y, a.z);
    goal.set(b.x, b.y, b.z);
    this.showMarker(0, start);
    this.showMarker(1, goal);
    this.agent ??= new TestAgent(this.physics, this.scene, this.nav, start, this.doors);
    this.agent.onPlan = (from, result) => this.showPlan(from, result);
    this.agent.setEditorPosition(start);
    this.agent.model.group.visible = true;
    this.timeLeft = 25 + start.distanceTo(goal) * 3 / NPC_WALK;
    this.stalledFor = 0;
    this.status = 'walking';
    this.changed();
  }

  private finish(status: 'arrived' | 'stalled' | 'invalid'): void {
    this.agent?.stop(status === 'invalid');
    this.status = status;
    this.changed();
  }

  private updateBenchmark(run: Benchmark): void {
    const count = COUNTS[Math.floor(run.index / 2)];
    const mode = run.index % 2 === 0 ? 'roads' : 'grid';
    run.navigator ??= this.nav.forkForTest(mode === 'roads');
    const { ms, samples, outcome, source } = run.navigator.inspectPath(this.start!, this.goal!, WORKER_NODES, WORKER_SAMPLES);
    run.samples.push({ ms, samples, outcome, source });
    // Each batch starts cold. Its second round repeats the same number of requests on the shared cache.
    if (run.samples.length < count * 2) return;
    const warm = run.samples.slice(count);
    const sorted = warm.map((sample) => sample.ms).sort((a, b) => a - b);
    this.benchmarkResults.push({ count, mode, cold: run.samples[0],
      warmP95: sorted[Math.ceil(count * 0.95) - 1],
      warmAverageSamples: warm.reduce((sum, sample) => sum + sample.samples, 0) / count,
      warmPartial: warm.filter((sample) => sample.outcome === 'partial').length,
      warmUnreachable: warm.filter((sample) => sample.outcome === 'unreachable').length,
      warmRoads: warm.filter((sample) => sample.source === 'roads').length,
    });
    run.index++;
    run.navigator = null;
    run.samples = [];
    if (run.index === COUNTS.length * 2) this.benchmark = null;
    this.changed();
  }

  private showMarker(index: number, position: THREE.Vector3): void {
    this.markers[index].position.copy(position);
    this.markers[index].position.y += 0.16;
    this.markers[index].visible = true;
  }

  private showPlan(from: THREE.Vector3, result: RouteInspection): void {
    this.result = result;
    this.draw(this.route, [from, ...result.path], 0.25);
    const points: THREE.Vector3[] = [];
    for (const leg of result.roadLegs) {
      let previous = leg.from;
      for (const point of leg.path) {
        points.push(previous, point);
        previous = point;
      }
    }
    this.draw(this.roads, points, 0.36);
    this.changed();
  }

  private draw(line: THREE.Line, points: THREE.Vector3[], offset: number): void {
    line.geometry.dispose();
    line.geometry = new THREE.BufferGeometry().setFromPoints(points.map((p) => new THREE.Vector3(p.x, p.y + offset, p.z)));
  }

  private clearTrace(): void {
    this.result = null;
    this.draw(this.route, [], 0);
    this.draw(this.roads, [], 0);
  }

  public dispose(): void {
    this.clear();
    this.agent?.model.group.removeFromParent();
    this.overlay.removeFromParent();
    for (const object of [this.route, this.roads, ...this.markers]) {
      object.geometry.dispose();
      object.material.dispose();
    }
  }
}
