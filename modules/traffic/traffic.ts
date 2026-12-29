// The traffic: vehicles on the road network, a simulation of bodies behind the
// simulation contract of kernel/sim (ADR-014, part 2). Thin on purpose: each
// vehicle makes one trip by the quickest way at the roads' speeds; no
// following, queues, signals, lanes or one-way streets. A vehicle on a road
// that closes, or with no way left, stands and is counted.
//
// It imports the kernel only. It never reads a clock: whoever drives it says
// how many steps it takes. Arithmetic is Float64 in one fixed order, so the
// same network, population and inputs give the same run, to the bit.

import { requireStepCount } from '../../kernel/sim/index';
import type { Reading, RunStamp, Simulation, StepReport } from '../../kernel/sim/index';
import { buildGraph, edgeOfStep, isForward, placeOnEdge, quickestWay } from './graph';
import type { Graph, TrafficNetwork } from './graph';

/** A step is a quarter of a second: a fraction exact in binary, so the run's time is exact. */
export const TRAFFIC_STEP_SECONDS = 0.25;

/** What the traffic is made from besides its network: who drives, from a seed. */
export interface TrafficPopulation {
  /** How many vehicles; each makes one trip. */
  readonly vehicles: number;
  /** An unsigned 32-bit integer. */
  readonly seed: number;
  /** Departures are drawn in [0, departureWindow) seconds. */
  readonly departureWindow: number;
}

/** A road closed to vehicles from a simulated time on. */
export interface RoadClosure {
  readonly road: string;
  /** Simulated seconds. */
  readonly at: number;
}

export interface TrafficInputs {
  /** A table over simulated time: each road closed from its time on. The earliest entry of a road counts. */
  readonly closures: readonly RoadClosure[];
}

/** The state of a vehicle. Arrived and both kinds of standing are final. */
export const VEHICLE_STATE = { waiting: 0, moving: 1, arrived: 2, standingClosed: 3, standingNoWay: 4 } as const;
export type VehicleState = (typeof VEHICLE_STATE)[keyof typeof VEHICLE_STATE];

export interface TrafficCounts {
  readonly vehicles: number;
  readonly waiting: number;
  readonly moving: number;
  readonly arrived: number;
  /** Standing where the road it was on closed. */
  readonly standingClosed: number;
  /** Standing with no way left to its destination. */
  readonly standingNoWay: number;
  /** Roads that carry vehicles. */
  readonly vehicleRoads: number;
  /** Of those, the ones closed now. */
  readonly closedRoads: number;
  /** Closure entries that named a road the network does not have. */
  readonly unknownClosures: number;
}

export interface VehiclePlaces {
  /** VEHICLE_STATE of every vehicle. */
  readonly state: Uint8Array;
  /** Frame coordinates; a waiting vehicle is at its origin. */
  readonly e: Float64Array;
  readonly n: Float64Array;
  /** The heading, a unit vector in E and N; 0, 0 where it has none. */
  readonly headingE: Float64Array;
  readonly headingN: Float64Array;
}

export interface RoadTraffic {
  /** Every road of the network, in the order it first occurs in the edges. */
  readonly roads: readonly string[];
  /** 1 where the road carries vehicles. */
  readonly carries: Uint8Array;
  /** When it closed, in simulated seconds; NaN: not closed. */
  readonly closedAt: Float64Array;
  /** Vehicles that drove onto it, each counted once. */
  readonly vehiclesOn: Uint32Array;
  /** Vehicles standing on it because it closed under them. */
  readonly standing: Uint32Array;
}

export interface TripRecord {
  readonly vehicle: number;
  readonly origin: number;
  readonly destination: number;
  readonly departure: number;
  /** Simulated seconds; null: not arrived. */
  readonly arrival: number | null;
  readonly state: VehicleState;
  /** The edges driven, in order: [step, entered at], where step is edge × 2 plus 1 when driven from its `to` node. */
  readonly driven: readonly (readonly [number, number])[];
  /** How many times it planned its way. */
  readonly plans: number;
  /** For a standing vehicle: when it stood. */
  readonly stoodAt: number | null;
}

export interface TrafficReadings {
  readonly counts: TrafficCounts;
  readonly vehicles: VehiclePlaces;
  readonly roads: RoadTraffic;
  readonly trips: readonly TripRecord[];
}

export interface Traffic extends Simulation<TrafficInputs, TrafficReadings> {
  readonly stamp: RunStamp;
  readonly population: TrafficPopulation;
  readonly inputs: TrafficInputs;
  /** The network as the traffic uses it. */
  readonly graph: Graph;
  /** The counts now, without a reading: for a screen that shows them every frame. */
  counts(): TrafficCounts;
  /** The places now, in arrays the traffic keeps writing: for a drawing that copies them before the next step. */
  placesNow(): VehiclePlaces;
  /** The roads now, as the `roads` reading gives them: for a panel that shows one at once. */
  roadsNow(): RoadTraffic;
}

/** mulberry32: a 32-bit generator. Numbers in [0, 1). */
export function generator(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createTraffic(network: TrafficNetwork, population: TrafficPopulation, inputs: TrafficInputs, options: { readonly name?: string } = {}): Traffic {
  const name = options.name ?? 'traffic';
  if (!Number.isInteger(population.vehicles) || population.vehicles < 0) throw new Error('traffic: vehicles must be a whole number, zero or more');
  if (!Number.isInteger(population.seed) || population.seed < 0 || population.seed > 0xffffffff) throw new Error('traffic: the seed is an unsigned 32-bit integer');
  if (!(population.departureWindow >= 0) || !Number.isFinite(population.departureWindow)) throw new Error('traffic: the departure window is a finite number of seconds, zero or more');
  const graph = buildGraph(network);
  const count = population.vehicles;
  const dt = TRAFFIC_STEP_SECONDS;

  // The trips, from the seed: an origin among the nodes of parts of two nodes or more, a destination in its part, a departure.
  const candidates: number[] = [];
  for (let v = 0; v < graph.nodeCount; v += 1) {
    const part = graph.part[v] as number;
    if (part >= 0 && (graph.partSize[part] as number) >= 2) candidates.push(v);
  }
  const membersOf = new Map<number, number[]>();
  for (const v of candidates) {
    const part = graph.part[v] as number;
    const list = membersOf.get(part) ?? [];
    list.push(v);
    membersOf.set(part, list);
  }
  const origin = new Int32Array(count);
  const destination = new Int32Array(count);
  const departure = new Float64Array(count);
  {
    const random = generator(population.seed);
    for (let k = 0; k < count; k += 1) {
      if (candidates.length === 0) throw new Error('traffic: the network has no two nodes joined by a road that carries vehicles');
      const from = candidates[Math.floor(random() * candidates.length)] as number;
      const members = membersOf.get(graph.part[from] as number) as number[];
      // Another node of its part: drawn among the others.
      let pick = Math.floor(random() * (members.length - 1));
      if (pick >= members.indexOf(from)) pick += 1;
      origin[k] = from;
      destination[k] = members[pick] as number;
      departure[k] = random() * population.departureWindow;
    }
  }

  // The state of the run.
  let current = inputs;
  let run = 0;
  let steps = 0;
  const closedAt = new Float64Array(graph.roads.length);
  let unknownClosures = 0;
  const applyClosures = (): void => {
    closedAt.fill(Number.POSITIVE_INFINITY);
    unknownClosures = 0;
    for (const closure of current.closures) {
      if (!Number.isFinite(closure.at)) throw new Error(`traffic: the closure of road ${closure.road} has no finite time`);
      const road = graph.roadIndex.get(closure.road);
      if (road === undefined) {
        unknownClosures += 1;
        continue;
      }
      if (closure.at < (closedAt[road] as number)) closedAt[road] = closure.at;
    }
  };
  const state = new Uint8Array(count);
  const way: number[][] = [];
  const wayAt = new Int32Array(count);
  const enteredAt = new Float64Array(count);
  const distance = new Float64Array(count);
  const arrivedAt = new Float64Array(count);
  const stoodAt = new Float64Array(count);
  const plans = new Uint32Array(count);
  const driven: [number, number][][] = [];
  const roadsOf: Set<number>[] = [];
  const vehiclesOn = new Uint32Array(graph.roads.length);
  const standing = new Uint32Array(graph.roads.length);
  const e = new Float64Array(count);
  const n = new Float64Array(count);
  const headingE = new Float64Array(count);
  const headingN = new Float64Array(count);
  const place = { e: 0, n: 0, he: 0, hn: 0 };

  const atNode = (k: number, node: number): void => {
    e[k] = graph.nodes[node * 2] as number;
    n[k] = graph.nodes[node * 2 + 1] as number;
  };
  const begin = (): void => {
    steps = 0;
    state.fill(VEHICLE_STATE.waiting);
    wayAt.fill(0);
    enteredAt.fill(0);
    distance.fill(0);
    arrivedAt.fill(Number.NaN);
    stoodAt.fill(Number.NaN);
    plans.fill(0);
    vehiclesOn.fill(0);
    standing.fill(0);
    headingE.fill(0);
    headingN.fill(0);
    way.length = 0;
    driven.length = 0;
    roadsOf.length = 0;
    for (let k = 0; k < count; k += 1) {
      way.push([]);
      driven.push([]);
      roadsOf.push(new Set());
      atNode(k, origin[k] as number);
    }
    applyClosures();
  };
  begin();

  const openAt = (time: number) => (road: number): boolean => (closedAt[road] as number) > time;
  const enter = (k: number, step: number, time: number): void => {
    enteredAt[k] = time;
    (driven[k] as [number, number][]).push([step, time]);
    const road = graph.roadOf[edgeOfStep(step)] as number;
    const seen = roadsOf[k] as Set<number>;
    if (!seen.has(road)) {
      seen.add(road);
      vehiclesOn[road] = (vehiclesOn[road] as number) + 1;
    }
  };
  const endNode = (step: number): number => {
    const edge = edgeOfStep(step);
    return isForward(step) ? (graph.to[edge] as number) : (graph.from[edge] as number);
  };

  /** One vehicle from the time `start` to `end`: departures, edges, nodes and closures at their own times. */
  const drive = (k: number, start: number, end: number): void => {
    for (;;) {
      const now = state[k] as VehicleState;
      if (now === VEHICLE_STATE.waiting) {
        const time = departure[k] as number;
        if (time > end) return;
        const planned = quickestWay(graph, origin[k] as number, destination[k] as number, openAt(time));
        plans[k] = (plans[k] as number) + 1;
        if (planned === null || planned.length === 0) {
          state[k] = VEHICLE_STATE.standingNoWay;
          stoodAt[k] = time;
          return;
        }
        way[k] = planned;
        wayAt[k] = 0;
        state[k] = VEHICLE_STATE.moving;
        enter(k, planned[0] as number, time);
        continue;
      }
      if (now !== VEHICLE_STATE.moving) return;
      const route = way[k] as number[];
      const step = route[wayAt[k] as number] as number;
      const edge = edgeOfStep(step);
      const road = graph.roadOf[edge] as number;
      const leave = (enteredAt[k] as number) + (graph.time[edge] as number);
      const closes = closedAt[road] as number;
      if (closes < leave && closes <= end) {
        // The road closes under it: it stands there, then; a closure given in its past is learnt now.
        const when = Math.max(closes, start);
        state[k] = VEHICLE_STATE.standingClosed;
        stoodAt[k] = when;
        distance[k] = (when - (enteredAt[k] as number)) * (graph.speed[edge] as number);
        standing[road] = (standing[road] as number) + 1;
        return;
      }
      if (leave > end) return;
      const node = endNode(step);
      wayAt[k] = (wayAt[k] as number) + 1;
      if ((wayAt[k] as number) >= route.length) {
        state[k] = VEHICLE_STATE.arrived;
        arrivedAt[k] = leave;
        atNode(k, node);
        headingE[k] = 0;
        headingN[k] = 0;
        return;
      }
      let next = route[wayAt[k] as number] as number;
      if ((closedAt[graph.roadOf[edgeOfStep(next)] as number] as number) <= leave) {
        // Its next road has closed: it plans again from this node.
        const planned = quickestWay(graph, node, destination[k] as number, openAt(leave));
        plans[k] = (plans[k] as number) + 1;
        if (planned === null || planned.length === 0) {
          state[k] = VEHICLE_STATE.standingNoWay;
          stoodAt[k] = leave;
          atNode(k, node);
          headingE[k] = 0;
          headingN[k] = 0;
          return;
        }
        way[k] = planned;
        wayAt[k] = 0;
        next = planned[0] as number;
      }
      enter(k, next, leave);
    }
  };

  /** Where every moving or road-closed vehicle is at `time`. */
  const placeAll = (time: number): void => {
    for (let k = 0; k < count; k += 1) {
      const now = state[k] as VehicleState;
      if (now === VEHICLE_STATE.moving) {
        const step = (way[k] as number[])[wayAt[k] as number] as number;
        distance[k] = (time - (enteredAt[k] as number)) * (graph.speed[edgeOfStep(step)] as number);
      } else if (now !== VEHICLE_STATE.standingClosed) {
        continue;
      }
      const step = (way[k] as number[])[wayAt[k] as number] as number;
      placeOnEdge(graph, step, distance[k] as number, place);
      e[k] = place.e;
      n[k] = place.n;
      headingE[k] = place.he;
      headingN[k] = place.hn;
    }
  };

  const stamp = (): RunStamp => ({ runId: `${name}-${run}`, steps, time: steps * dt });
  const counts = (): TrafficCounts => {
    const tally = [0, 0, 0, 0, 0];
    for (let k = 0; k < count; k += 1) tally[state[k] as number] = (tally[state[k] as number] as number) + 1;
    const time = steps * dt;
    let vehicleRoads = 0;
    let closedRoads = 0;
    for (let road = 0; road < graph.roads.length; road += 1) {
      if (graph.carries[road] !== 1) continue;
      vehicleRoads += 1;
      if ((closedAt[road] as number) <= time) closedRoads += 1;
    }
    return {
      vehicles: count,
      waiting: tally[0] as number,
      moving: tally[1] as number,
      arrived: tally[2] as number,
      standingClosed: tally[3] as number,
      standingNoWay: tally[4] as number,
      vehicleRoads,
      closedRoads,
      unknownClosures,
    };
  };
  const places = (): VehiclePlaces => ({ state, e, n, headingE, headingN });
  const copyPlaces = (): VehiclePlaces => ({ state: state.slice(), e: e.slice(), n: n.slice(), headingE: headingE.slice(), headingN: headingN.slice() });
  const roadTraffic = (): RoadTraffic => {
    const time = steps * dt;
    const closed = new Float64Array(graph.roads.length);
    for (let road = 0; road < closed.length; road += 1) closed[road] = (closedAt[road] as number) <= time ? (closedAt[road] as number) : Number.NaN;
    return { roads: graph.roads, carries: graph.carries.slice(), closedAt: closed, vehiclesOn: vehiclesOn.slice(), standing: standing.slice() };
  };
  const trips = (): TripRecord[] => {
    const out: TripRecord[] = [];
    for (let k = 0; k < count; k += 1) {
      out.push({
        vehicle: k,
        origin: origin[k] as number,
        destination: destination[k] as number,
        departure: departure[k] as number,
        arrival: Number.isNaN(arrivedAt[k] as number) ? null : (arrivedAt[k] as number),
        state: state[k] as VehicleState,
        driven: (driven[k] as [number, number][]).map(([step, at]) => [step, at] as const),
        plans: plans[k] as number,
        stoodAt: Number.isNaN(stoodAt[k] as number) ? null : (stoodAt[k] as number),
      });
    }
    return out;
  };

  return {
    get runId() {
      return `${name}-${run}`;
    },
    get nextStep() {
      return dt;
    },
    get stamp() {
      return stamp();
    },
    population,
    get inputs() {
      return current;
    },
    graph,
    counts,
    placesNow: places,
    roadsNow: roadTraffic,

    setInputs(next: TrafficInputs): void {
      current = next;
      // The state is kept: the new closures hold from the next step on (ADR-010).
      applyClosures();
      run += 1;
    },

    advance(wanted: number): StepReport {
      requireStepCount(wanted);
      const before = steps * dt;
      for (let s = 0; s < wanted; s += 1) {
        const start = steps * dt;
        const end = (steps + 1) * dt;
        for (let k = 0; k < population.vehicles; k += 1) drive(k, start, end);
        steps += 1;
      }
      if (wanted > 0) placeAll(steps * dt);
      return { ...stamp(), stepsTaken: wanted, advanced: steps * dt - before };
    },

    read<K extends keyof TrafficReadings>(what: K): Promise<Reading<TrafficReadings[K]>> {
      const value =
        what === 'counts' ? counts() : what === 'vehicles' ? copyPlaces() : what === 'roads' ? roadTraffic() : what === 'trips' ? trips() : null;
      if (value === null) return Promise.reject(new Error(`traffic: no reading named ${String(what)}`));
      return Promise.resolve({ stamp: stamp(), value: value as TrafficReadings[K] });
    },

    reset(): void {
      begin();
      run += 1;
    },

    dispose(): void {
      way.length = 0;
      driven.length = 0;
      roadsOf.length = 0;
    },
  };
}
