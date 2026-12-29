// The viewer's traffic (step 6 session 1; ADR-014): vehicles of modules/traffic
// on the site's road network, drawn by modules/lines' bodies on the roads as
// they are draped, on one clock with the flood, and fed the flood's results as
// data: a road closes, whole, at its arrival time in the results the app has
// read (ADR-014, part 4). The app composes the two simulations; neither knows
// the other.
//
// The clock. With a flood, the traffic follows the flood's simulated time
// every frame, never past the time of the newest results read (once a second
// while the flood runs, as step 4 reads them), by no more than a quarter more
// than the flood advanced that frame: so the vehicles move smoothly, about one
// reading behind the water. A paused flood pauses it, a reset resets it, and
// the flood's pace is its pace. With no flood the traffic has a pacer of its
// own, at a pace a person sets (pace.ts; the session before F2).
//
// With a scenario each run of the flood gets its own traffic, from the same
// population, fed by its own results; the one whose water is shown is drawn.
//
// URL parameters, for drivers; a person needs none:
//   traffic=off        no traffic
//   vehicles=N         how many vehicles (default below)
//   seed=N             the seed of their trips (default below)
//   trafficpace=RATIO  with no flood: simulated seconds per second (default below)
//
// Nothing of a site is written here: the network, its roads and their speeds
// come from the package (hard rule 14).

import type { FeatureRef } from '../../../kernel/repr/index';
import { createPacer } from '../../../kernel/sim/index';
import type { Pace, Pacer } from '../../../kernel/sim/index';
import type { SiteNetwork } from '../../../modules/io-site/index';
import { createBodies } from '../../../modules/lines/index';
import type { Bodies } from '../../../modules/lines/index';
import type { ResultTable } from '../../../modules/query/index';
import { TRAFFIC_STEP_SECONDS, VEHICLE_STATE, createTraffic } from '../../../modules/traffic/index';
import type { RoadClosure, Traffic, TrafficCounts } from '../../../modules/traffic/index';
import type { Scene } from './composition';
import { LINE_LIFT_M } from './composition';
import type { Coupling } from './coupling';
import type { FloodControl, FloodRun } from './flood';

// The app's defaults and drawing choices, not values of a site.
const DEFAULT_VEHICLES = 3000;
const DEFAULT_SEED = 1;
/** Departures are spread over the first 50 minutes: about the length of a run file's flood. */
const DEFAULT_DEPARTURE_WINDOW_S = 3000;
/** With no flood: five times real time, so that a vehicle is seen to drive. */
const DEFAULT_OWN_PACE = 5;
/** With no flood: the most steps of the traffic a frame may take. */
export const OWN_MAX_STEPS_PER_FRAME = 40;
/** A body a little larger than a car, so that it reads from the first view. */
const BODY = { length: 6, width: 2.6, height: 2 };
const MOVING_COLOR = 0xf2c14e;
const STANDING_COLOR = 0xd9342b;
/** How much faster than the flood the traffic may catch up in a frame. */
const CATCH_UP = 1.25;

export interface TrafficRequest {
  readonly vehicles: number;
  readonly seed: number;
  readonly departureWindow: number;
  readonly ownPace: number;
}

/** Reads the traffic's parameters from the URL. Null when the URL turns it off. */
export function trafficRequestFrom(params: URLSearchParams): TrafficRequest | null {
  if (params.get('traffic') === 'off') return null;
  const whole = (name: string, fallback: number): number => {
    const text = params.get(name);
    const value = text === null ? fallback : Number(text);
    if (!Number.isInteger(value) || value < 0) throw new Error(`traffic: ${name} must be a whole number, zero or more, got "${text}"`);
    return value;
  };
  const paceText = params.get('trafficpace');
  const ownPace = paceText === null ? DEFAULT_OWN_PACE : Number(paceText);
  if (!(ownPace >= 0)) throw new Error(`traffic: trafficpace must be a number, zero or more, got "${paceText}"`);
  return { vehicles: whole('vehicles', DEFAULT_VEHICLES), seed: whole('seed', DEFAULT_SEED), departureWindow: DEFAULT_DEPARTURE_WINDOW_S, ownPace };
}

/** One traffic: of a run of the flood, or of its own clock. */
export interface TrafficRun {
  readonly name: FloodRun['name'] | 'own';
  readonly traffic: Traffic;
  /** The simulated time up to which its closures are known: that of the newest results read. */
  covered: number;
  /** The results table its closures came from last. */
  table: ResultTable | null;
}

/** What a road went through in one traffic run, for the panel. */
export interface RoadTrafficView {
  readonly carries: boolean;
  /** Simulated seconds; null: not closed. */
  readonly closedAt: number | null;
  readonly vehiclesOn: number;
  readonly standing: number;
}

export interface TrafficControl {
  readonly runs: readonly TrafficRun[];
  /** The lines layer the network is of. */
  readonly layer: string;
  /** True when the traffic follows a flood's clock; false when it has its own. */
  readonly onFloodClock: boolean;
  readonly bodies: Bodies;
  readonly shownRun: TrafficRun['name'];
  showRun(name: FloodRun['name']): void;
  /** Its own clock, with no flood. */
  start(): void;
  pause(): void;
  readonly running: boolean;
  reset(): void;
  /** Its own clock's pace, with no flood; with a flood the flood's pace is the clock's. */
  setPace(pace: Pace): void;
  /** Its own clock's pace. */
  readonly pace: Pace;
  /** Its own clock: simulated seconds a second over about the last second of frames, null when it is not running. */
  ratio(): number | null;
  /** The shown run's counts now and its time. */
  shown(): { readonly counts: TrafficCounts; readonly time: number; readonly name: TrafficRun['name'] };
  /** A road of the network's layer in each run, or null for a feature of another layer. */
  roadOf(feature: FeatureRef): readonly RoadTrafficView[] | null;
  /**
   * For a driving script: the closures of the newest results, then every run
   * taken to the flood's time or the results' time, whichever is earlier, at
   * once, and the bodies placed.
   */
  follow(): void;
  dispose(): void;
}

/** The closures a table of results gives: every road of the layer the water reached, at its arrival. */
export function closuresOf(table: ResultTable, layer: string): RoadClosure[] {
  const closures: RoadClosure[] = [];
  for (const result of table.features) if (result.layer === layer && result.arrival !== null) closures.push({ road: result.id, at: result.arrival });
  return closures;
}

export async function composeTraffic(scene: Scene, network: SiteNetwork, flood: FloodControl | null, coupling: Coupling | null, request: TrafficRequest): Promise<TrafficControl> {
  const { host, site } = scene;
  const ground = scene.terrain.renderField;
  if (ground === null) throw new Error('traffic: the terrain has no render field to place the vehicles on');
  const population = { vehicles: request.vehicles, seed: request.seed, departureWindow: request.departureWindow };
  const names: TrafficRun['name'][] = flood === null ? ['own'] : flood.runs.map((run) => run.name);
  const runs: TrafficRun[] = names.map((name) => ({ name, traffic: createTraffic(network, population, { closures: [] }, { name: `traffic-${name}` }), covered: 0, table: null }));
  const bodies = createBodies(host, { ground, count: request.vehicles, ...BODY, lift: LINE_LIFT_M, colors: [MOVING_COLOR, STANDING_COLOR] });
  await bodies.build(site.store, site.frame);
  host.addRepresentation(bodies);
  const kinds = new Int8Array(request.vehicles);
  let shown: TrafficRun = runs.find((run) => run.name === (flood?.shownRun ?? 'own')) ?? (runs[0] as TrafficRun);
  let drawnAt = -1;
  let drawnRun: TrafficRun | null = null;
  let ownRunning = false;
  let ownPace: Pace = { kind: 'ratio', simulatedPerSecond: request.ownPace, maxStepsPerFrame: OWN_MAX_STEPS_PER_FRAME };
  let ownPacer: Pacer = createPacer(ownPace);
  // Its own clock's last second or so of frames: when each was, and the shown run's time then.
  const recent: { ms: number; time: number }[] = [];
  let previousMs: number | null = null;
  let floodTimeBefore = 0;
  let disposed = false;

  const draw = (): void => {
    const traffic = shown.traffic;
    if (drawnRun === shown && drawnAt === traffic.stamp.steps) return;
    const places = traffic.placesNow();
    for (let k = 0; k < kinds.length; k += 1) {
      const state = places.state[k] as number;
      kinds[k] = state === VEHICLE_STATE.moving ? 0 : state === VEHICLE_STATE.standingClosed || state === VEHICLE_STATE.standingNoWay ? 1 : -1;
    }
    bodies.place(places.e, places.n, places.headingE, places.headingN, kinds);
    drawnRun = shown;
    drawnAt = traffic.stamp.steps;
  };

  /** The closures of each run's newest results, when they are of the run going on now. */
  const feed = (): void => {
    if (coupling === null) return;
    for (const run of runs) {
      const results = coupling.runs.find((entry) => entry.run.name === run.name);
      const table = results?.table ?? null;
      if (results === undefined || table === null || table === run.table) continue;
      if (coupling.staleOf(results).length > 0) continue;
      run.table = table;
      const closures = closuresOf(table, network.layer);
      if (closures.length !== run.traffic.inputs.closures.length) run.traffic.setInputs({ closures });
      run.covered = table.run.stamp.time;
    }
  };

  const resetAll = (): void => {
    for (const run of runs) {
      run.traffic.setInputs({ closures: [] });
      run.traffic.reset();
      run.covered = 0;
      // The table of before the reset is stale; the next read gives the new run's.
      run.table = coupling?.runs.find((entry) => entry.run.name === run.name)?.table ?? null;
    }
    ownPacer.reset();
    drawnAt = -1;
  };

  /** Steps that take a traffic toward a time, never past it, at most `cap`. */
  const stepsToward = (traffic: Traffic, target: number, cap: number): number => {
    const wanted = Math.floor((target - traffic.stamp.time) / TRAFFIC_STEP_SECONDS + 1e-9);
    return Math.max(0, Math.min(wanted, cap));
  };

  const stopListening = host.beforeFrame((timeMs) => {
    if (disposed) return;
    const frameSeconds = previousMs === null ? 0 : (timeMs - previousMs) / 1000;
    previousMs = timeMs;
    if (flood === null) {
      if (ownRunning) {
        const run = runs[0] as TrafficRun;
        run.traffic.advance(ownPacer.stepsFor(Math.min(frameSeconds, 0.25), TRAFFIC_STEP_SECONDS));
        recent.push({ ms: timeMs, time: run.traffic.stamp.time });
        while (recent.length > 2 && timeMs - (recent[0] as { ms: number }).ms > 1000) recent.shift();
      } else {
        recent.length = 0;
      }
    } else {
      const state = flood.state();
      if (state.time < floodTimeBefore) resetAll();
      const advanced = Math.max(0, state.time - floodTimeBefore);
      floodTimeBefore = state.time;
      feed();
      const cap = state.running ? Math.ceil((CATCH_UP * advanced) / TRAFFIC_STEP_SECONDS) + 1 : 0;
      for (const run of runs) {
        const target = coupling === null ? state.time : Math.min(state.time, run.covered);
        const steps = stepsToward(run.traffic, target, cap);
        if (steps > 0) run.traffic.advance(steps);
      }
    }
    draw();
  });

  return {
    runs,
    layer: network.layer,
    onFloodClock: flood !== null,
    bodies,
    get shownRun() {
      return shown.name;
    },
    showRun(name: FloodRun['name']): void {
      const found = runs.find((run) => run.name === name);
      if (found === undefined) return;
      shown = found;
      draw();
    },
    start(): void {
      if (flood !== null) return;
      ownPacer.reset();
      ownRunning = true;
    },
    pause(): void {
      ownRunning = false;
    },
    get running() {
      return flood === null ? ownRunning : flood.state().running;
    },
    reset(): void {
      resetAll();
      recent.length = 0;
      draw();
    },
    setPace(pace: Pace): void {
      if (flood !== null) return;
      ownPace = pace;
      ownPacer = createPacer(pace);
      recent.length = 0;
    },
    get pace() {
      return ownPace;
    },
    ratio(): number | null {
      const first = recent[0];
      const last = recent[recent.length - 1];
      if (first === undefined || last === undefined || last.ms <= first.ms) return null;
      return (last.time - first.time) / ((last.ms - first.ms) / 1000);
    },
    shown() {
      return { counts: shown.traffic.counts(), time: shown.traffic.stamp.time, name: shown.name };
    },
    roadOf(feature: FeatureRef): readonly RoadTrafficView[] | null {
      if (feature.layer !== network.layer) return null;
      return runs.map((run) => {
        const road = run.traffic.graph.roadIndex.get(feature.id);
        if (road === undefined) return { carries: false, closedAt: null, vehiclesOn: 0, standing: 0 };
        const roads = run.traffic.roadsNow();
        const closedAt = roads.closedAt[road] as number;
        return { carries: roads.carries[road] === 1, closedAt: Number.isNaN(closedAt) ? null : closedAt, vehiclesOn: roads.vehiclesOn[road] as number, standing: roads.standing[road] as number };
      });
    },
    follow(): void {
      if (flood === null) {
        // Its own clock: nothing to follow; what it is now is drawn.
        draw();
        return;
      }
      const state = flood.state();
      if (state.time < floodTimeBefore) resetAll();
      floodTimeBefore = state.time;
      feed();
      for (const run of runs) {
        const target = coupling === null ? state.time : Math.min(state.time, run.covered);
        const steps = stepsToward(run.traffic, target, Number.MAX_SAFE_INTEGER);
        if (steps > 0) run.traffic.advance(steps);
      }
      draw();
    },
    dispose(): void {
      disposed = true;
      stopListening();
      host.removeRepresentation(bodies);
      bodies.dispose();
      for (const run of runs) run.traffic.dispose();
    },
  };
}
