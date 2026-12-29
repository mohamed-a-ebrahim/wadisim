// Tests of modules/traffic on a made-up network, in Node (ADR-014, part 2).
// The checks on the two real packages are experiment 021's
// (experiments/021-traffic/node/).

import { describe, expect, it } from 'vitest';
import { VEHICLE_STATE, buildGraph, createTraffic, edgeOfStep, quickestWay } from './index';
import type { RoadClosure, Traffic, TrafficNetwork } from './index';

/**
 * A grid of 4 by 4 nodes 100 m apart. Rows are roads "row0" to "row3" and
 * columns "col0" to "col3", each a chain of three edges. Row 1 is fast (50
 * km/h), the others 30; column 3 carries no vehicles.
 */
function grid(): TrafficNetwork {
  const nodes: number[] = [];
  for (let r = 0; r < 4; r += 1) for (let c = 0; c < 4; c += 1) nodes.push(c * 100, -r * 100);
  const edges: TrafficNetwork['edges'][number][] = [];
  const at = (r: number, c: number): number => r * 4 + c;
  const edge = (road: string, a: number, b: number, speed: number | null) => ({
    road,
    from: a,
    to: b,
    length: 100,
    speed,
    points: new Float64Array([nodes[a * 2] as number, nodes[a * 2 + 1] as number, nodes[b * 2] as number, nodes[b * 2 + 1] as number]),
  });
  for (let r = 0; r < 4; r += 1) for (let c = 0; c < 3; c += 1) edges.push(edge(`row${r}`, at(r, c), at(r, c + 1), r === 1 ? 50 : 30));
  for (let c = 0; c < 4; c += 1) for (let r = 0; r < 3; r += 1) edges.push(edge(`col${c}`, at(r, c), at(r + 1, c), c === 3 ? null : 30));
  return { nodes: new Float64Array(nodes), edges };
}

const POPULATION = { vehicles: 60, seed: 7, departureWindow: 120 };

function runTo(traffic: Traffic, seconds: number, perAdvance = 1): void {
  while (traffic.stamp.time < seconds) traffic.advance(perAdvance);
}

async function snapshot(traffic: Traffic): Promise<string> {
  const places = (await traffic.read('vehicles')).value;
  const trips = (await traffic.read('trips')).value;
  const bits = (values: Float64Array): string => Array.from(new Uint32Array(values.buffer.slice(0))).join(',');
  return JSON.stringify({ state: Array.from(places.state), e: bits(places.e), n: bits(places.n), he: bits(places.headingE), hn: bits(places.headingN), trips });
}

describe('the network as the traffic uses it', () => {
  it('has its roads, its vehicle edges and one connected part', () => {
    const graph = buildGraph(grid());
    expect(graph.roads).toHaveLength(8);
    expect(Array.from(graph.carries)).toEqual([1, 1, 1, 1, 1, 1, 1, 0]);
    expect(graph.partSize).toEqual([16 - 0]);
    expect(graph.time[0]).toBeCloseTo(100 / (30 / 3.6), 12);
  });

  it('finds the quickest way: along the fast row, not the shortest', () => {
    const graph = buildGraph(grid());
    // From the top left to the second row's right end: down one, then the fast row (3 × 7.2 s + 12 s)
    // rather than along the top row and down (3 × 12 s + 12 s); column 3 carries nothing, so the top row cannot go down at the end.
    const way = quickestWay(graph, 0, 7, () => true) as number[];
    const roads = way.map((step) => graph.roads[graph.roadOf[edgeOfStep(step)] as number]);
    expect(roads).toEqual(['col0', 'row1', 'row1', 'row1']);
    // With row 1 closed there is no way to node 7 but along row 1: column 3 carries no vehicles.
    expect(quickestWay(graph, 0, 7, (road) => graph.roads[road] !== 'row1')).toBeNull();
  });
});

describe('the traffic through the simulation contract', () => {
  it('gives the same run, to the bit, from the same network, population and inputs', async () => {
    const a = createTraffic(grid(), POPULATION, { closures: [] });
    const b = createTraffic(grid(), POPULATION, { closures: [] });
    runTo(a, 300);
    runTo(b, 300);
    expect(await snapshot(a)).toBe(await snapshot(b));
    const other = createTraffic(grid(), { ...POPULATION, seed: 8 }, { closures: [] });
    runTo(other, 300);
    expect(await snapshot(other)).not.toBe(await snapshot(a));
  });

  it('does not depend on how many steps each call takes', async () => {
    const one = createTraffic(grid(), POPULATION, { closures: [{ road: 'row1', at: 40 }] });
    const many = createTraffic(grid(), POPULATION, { closures: [{ road: 'row1', at: 40 }] });
    runTo(one, 300, 1);
    runTo(many, 300, 37);
    // Both stop past 300 s; take them to the same step.
    while (one.stamp.steps < many.stamp.steps) one.advance(1);
    expect(one.stamp.steps).toBe(many.stamp.steps);
    expect(await snapshot(one)).toBe(await snapshot(many));
  });

  it('keeps every vehicle in exactly one state, and none is lost', () => {
    const traffic = createTraffic(grid(), POPULATION, { closures: [{ road: 'row1', at: 40 }] });
    const previous = new Uint8Array(POPULATION.vehicles);
    const final = new Set<number>([VEHICLE_STATE.arrived, VEHICLE_STATE.standingClosed, VEHICLE_STATE.standingNoWay]);
    for (let step = 0; step < 1200; step += 1) {
      traffic.advance(1);
      const counts = traffic.counts();
      expect(counts.waiting + counts.moving + counts.arrived + counts.standingClosed + counts.standingNoWay).toBe(POPULATION.vehicles);
      const state = traffic.placesNow().state;
      for (let k = 0; k < state.length; k += 1) {
        const before = previous[k] as number;
        const now = state[k] as number;
        if (final.has(before)) expect(now).toBe(before);
        if (before === VEHICLE_STATE.moving) expect(now).not.toBe(VEHICLE_STATE.waiting);
      }
      previous.set(state);
    }
    const counts = traffic.counts();
    expect(counts.waiting + counts.moving).toBe(0);
  });

  it('closes a road at its time: no vehicle enters it after, and one on it stands', async () => {
    const at = 40;
    const traffic = createTraffic(grid(), POPULATION, { closures: [{ road: 'row1', at }] });
    runTo(traffic, 400);
    const graph = traffic.graph;
    const trips = (await traffic.read('trips')).value;
    let before = 0;
    for (const trip of trips) {
      for (const [step, entered] of trip.driven) {
        if (graph.roads[graph.roadOf[edgeOfStep(step)] as number] !== 'row1') continue;
        expect(entered).toBeLessThan(at);
        before += 1;
      }
      if (trip.state === VEHICLE_STATE.standingClosed) {
        const [step] = trip.driven[trip.driven.length - 1] as readonly [number, number];
        expect(graph.roads[graph.roadOf[edgeOfStep(step)] as number]).toBe('row1');
        expect(trip.stoodAt).toBe(at);
      }
    }
    expect(before).toBeGreaterThan(0);
    const roads = (await traffic.read('roads')).value;
    expect(roads.closedAt[roads.roads.indexOf('row1')]).toBe(at);
    expect(traffic.counts().closedRoads).toBe(1);
  });

  it('gives the same run with a table that grows in its future as with the whole table at the start', async () => {
    const closures: RoadClosure[] = [
      { road: 'row1', at: 33.3 },
      { road: 'col1', at: 71.9 },
      { road: 'row2', at: 150.05 },
    ];
    const whole = createTraffic(grid(), POPULATION, { closures });
    runTo(whole, 400);
    // The app's rule: the traffic never passes the time of the newest results read, so every entry it adds is in the traffic's future.
    const growing = createTraffic(grid(), POPULATION, { closures: [] });
    const runIds = new Set<string>([growing.runId]);
    for (let read = 20; read <= 400; read += 20) {
      growing.setInputs({ closures: closures.filter((closure) => closure.at <= read) });
      runIds.add(growing.runId);
      while (growing.stamp.time + growing.nextStep <= read) growing.advance(1);
    }
    while (growing.stamp.steps < whole.stamp.steps) growing.advance(1);
    expect(await snapshot(growing)).toBe(await snapshot(whole));
    // What the contract says of it: every growth is a new run identity.
    expect(runIds.size).toBe(21);
  });

  it('stamps its readings and starts again on reset', async () => {
    const traffic = createTraffic(grid(), POPULATION, { closures: [] });
    traffic.advance(8);
    const reading = await traffic.read('counts');
    expect(reading.stamp).toEqual({ runId: 'traffic-0', steps: 8, time: 2 });
    traffic.reset();
    expect(traffic.runId).toBe('traffic-1');
    expect(traffic.counts().waiting).toBe(POPULATION.vehicles);
    expect(() => traffic.advance(1.5)).toThrow();
  });
});
