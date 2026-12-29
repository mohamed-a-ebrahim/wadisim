// Experiment 014: the case's own code (the builder, the series, the judging)
// tested on made-up grids and made-up numbers. No benchmark case is built or
// run here (ruling 8 at the go-ahead).
//   npx vitest run --config experiments/014-benchmark/vitest.unit.config.ts

import { describe, expect, it } from 'vitest';
import { createReferenceFlood } from '../../../modules/flood/index';
import { DEPTH_LADDER, buildCase, nextDepth, tableIntegral } from './case';
import type { CaseSpec } from './case';
import { allPassed, atLeast, inRange, judgeBackendPoint, judgePoints2, judgePoints45 } from './judge';
import { WET_M, createSampleClock, firstWater, frontShape, peakOf, speedAt } from './series';

const madeUp = (inflow: CaseSpec['inflow']): CaseSpec => ({
  test: 0,
  grid: { westE: 100, northN: 260, cellSize: 20, nx: 6, ny: 8 },
  manning: 0.03,
  untilSeconds: 600,
  sampleSeconds: 60,
  inflow,
  points: [{ id: 1, x: 150, y: 150, row: 5, col: 2, bed: 0 }],
});

describe('a case', () => {
  it('turns an edge inflow into a boundary segment and leaves every edge closed', () => {
    const spec = madeUp({ kind: 'edge', edge: 'west', from: 220, to: 260, discharge: { times: [0, 60], values: [0, 4] }, volumeM3: 0 });
    const { domain, inputs } = buildCase(spec, new Float32Array(48), null, 2);
    expect(inputs.boundaries).toEqual([{ edge: 'west', from: 220, to: 260, kind: 'inflow', discharge: { times: [0, 60], values: [0, 4] } }]);
    expect(inputs.depthCap).toBe(2);
    expect(inputs.stabiliserDepth).toBe(2);
    expect(inputs.manning).toBe(0.03);
    expect(inputs.rain).toBeNull();
    expect(domain.bed.grid.nx).toBe(6);
    const flood = createReferenceFlood(domain, inputs);
    // The two cells of the west edge whose centres lie from 220 to 260 m: rows 0 and 1.
    flood.advance(Math.ceil(120 / flood.nextStep));
    const volumes = flood.volumes();
    expect(volumes.out).toBe(0);
    expect(Math.abs(volumes.inflow - tableIntegral(spec.inflow.discharge, flood.stamp.time))).toBeLessThan(0.05);
    expect(flood.numbers.theta).toBe(0.9);
  });

  it('turns a source into points at its cells, and refuses a blocked one', () => {
    const cells = [
      { row: 3, col: 2, e: 150, n: 190 },
      { row: 4, col: 3, e: 170, n: 170 },
    ];
    const spec = madeUp({ kind: 'source', cells, discharge: { times: [0], values: [3] }, volumeM3: 0 });
    const { domain, inputs } = buildCase(spec, new Float32Array(48), null, 1);
    expect(inputs.sources).toEqual([{ at: [{ e: 150, n: 190 }, { e: 170, n: 170 }], discharge: { times: [0], values: [3] } }]);
    const flood = createReferenceFlood(domain, inputs);
    flood.advance(10);
    const W = 8;
    expect(flood.state.h[(3 + 1) * W + (2 + 1)] as number).toBeGreaterThan(0);
    expect(flood.state.h[(4 + 1) * W + (3 + 1)] as number).toBeGreaterThan(0);
    const blocked = new Uint8Array(48);
    blocked[3 * 6 + 2] = 1;
    const refused = buildCase(spec, new Float32Array(48), blocked, 1);
    expect(() => createReferenceFlood(refused.domain, refused.inputs)).toThrow(/blocked cell/);
    expect(() => buildCase(spec, new Float32Array(47), null, 1)).toThrow(/values/);
  });

  it('integrates a table of straight lines, and knows the next depth', () => {
    const table = { times: [0, 300, 600, 5160, 5460, 172800], values: [0, 0, 20, 20, 0, 0] };
    expect(tableIntegral(table, 172800)).toBe(97200);
    expect(tableIntegral(table, 450)).toBe(0.5 * 10 * 150);
    expect(tableIntegral({ times: [0], values: [2] }, 30)).toBe(60);
    expect(DEPTH_LADDER.map((depth) => nextDepth(depth))).toEqual([2, 5, 10, 20, null]);
  });
});

describe('a series', () => {
  it('samples at the first step at or after each multiple of the interval', () => {
    const due = createSampleClock(60);
    const dt = 7;
    const sampled: [number, number][] = [];
    for (let step = 1; step * dt <= 200; step += 1) {
      const number = due(step * dt);
      if (number >= 0) sampled.push([number, step * dt]);
    }
    expect(sampled).toEqual([
      [1, 63],
      [2, 126],
      [3, 182],
    ]);
    // A step longer than the interval gives one sample, numbered by its time.
    const coarse = createSampleClock(10);
    expect([25, 50, 75].map((time) => coarse(time))).toEqual([2, 5, 7]);
    // A step that lands on a multiple is that multiple's sample.
    const exact = createSampleClock(60);
    expect([30, 60, 90, 120].map((time) => exact(time))).toEqual([-1, 1, -1, 2]);
  });

  it('reads first water at 1 cm and the peak with its time', () => {
    const times = [60, 120, 180, 240];
    expect(WET_M).toBe(0.01);
    expect(firstWater(times, [0, 0.0099, 0.01, 0.5])).toBe(180);
    expect(firstWater(times, [0, 0.001, 0.002, 0.009])).toBeNull();
    expect(peakOf(times, [0, 0.3, 0.7, 0.2])).toEqual({ value: 0.7, time: 180 });
    expect(peakOf(times, [0, 0, 0, 0])).toEqual({ value: 0, time: null });
  });

  it('makes a speed from the four faces of a cell', () => {
    // A 3 x 3 ring grid with one cell in the middle: i = 1, j = 1, W = 3.
    const h = new Float64Array(9);
    const qx = new Float64Array(9);
    const qy = new Float64Array(9);
    h[4] = 2;
    qx[4] = 3; // west face
    qx[5] = 5; // east face: mean 4, u = 2
    qy[4] = -1; // north face
    qy[7] = -2; // south face: mean -1.5, v = -0.75
    expect(speedAt(h, qx, qy, 3, 1, 1)).toBeCloseTo(Math.hypot(2, 0.75), 12);
    h[4] = 0.001;
    expect(speedAt(h, qx, qy, 3, 1, 1)).toBe(0);
  });

  it('measures the front\'s shape as the area wet in both over the area wet in either', () => {
    const depth = [0, 0.02, 0.5, 0.009, 0.01, 0];
    const other = Uint8Array.from([0, 1, 1, 1, 0, 0]);
    expect(frontShape(depth, other)).toEqual({ both: 2, either: 4, wetHere: 3, wetThere: 3, F: 0.5 });
    expect(frontShape([0, 0], Uint8Array.from([0, 0])).F).toBe(1);
    expect(() => frontShape([0], Uint8Array.from([0, 0]))).toThrow(/sizes/);
  });
});

describe('the yardstick', () => {
  it('passes a value on the edge of its range and says how far outside another lies', () => {
    expect(inRange('q', 1, 0.5, [0.5, 0.7]).passed).toBe(true);
    expect(inRange('q', 1, 0.7, [0.5, 0.7]).passed).toBe(true);
    const low = inRange('q', 1, 0.45, [0.5, 0.7]);
    expect(low.passed).toBe(false);
    expect(low.outsideBy).toBeCloseTo(0.05, 12);
    expect(inRange('q', 1, 0.75, [0.5, 0.7]).outsideBy).toBeCloseTo(0.05, 12);
    expect(inRange('q', 1, null, [0.5, 0.7]).passed).toBe(false);
    expect(atLeast('F', null, 0.83, 0.83).passed).toBe(true);
    expect(atLeast('F', null, 0.82, 0.83).outsideBy).toBeCloseTo(0.01, 12);
  });

  it('judges tests 4 and 5 point by point', () => {
    const expected = [
      { id: 1, peakDepthPassesInM: [0.3, 0.35] as const, firstWaterPassesInSeconds: [540, 660] as const },
      { id: 2, peakDepthPassesInM: [3.2, 3.8] as const, firstWaterPassesInSeconds: [2250, 2750] as const, depthAtTheEndPassesInM: [-0.2, 0.22] as const },
    ];
    const results = [
      { id: 2, peakDepthM: 3.9, firstWaterSeconds: 2300, depthAtTheEndM: 0.1, levelAtTheEndM: 0 },
      { id: 1, peakDepthM: 0.31, firstWaterSeconds: null, depthAtTheEndM: 0.1, levelAtTheEndM: 0 },
    ];
    const verdicts = judgePoints45(results, expected);
    expect(verdicts.map((verdict) => [verdict.point, verdict.quantity, verdict.passed])).toEqual([
      [1, 'peak depth, m', true],
      [1, 'first water, s', false],
      [2, 'peak depth, m', false],
      [2, 'first water, s', true],
      [2, 'depth at the end, m', true],
    ]);
    expect(allPassed(verdicts)).toBe(false);
    expect(() => judgePoints45([], expected)).toThrow(/no result/);
  });

  it('judges test 2: wet or dry where the packages agree, and the level only where the point ends wet', () => {
    const expected = [
      { id: 1, wetInTheFullPackages: true, levelPassesInM: [8.5, 8.6] as const },
      { id: 5, wetInTheFullPackages: true },
      { id: 9, wetInTheFullPackages: false },
      { id: 10, wetInTheFullPackages: null, levelPassesInM: [8.0, 8.1] as const },
      { id: 11, wetInTheFullPackages: true, levelPassesInM: [8.5, 8.6] as const },
    ];
    const point = (id: number, depth: number, level: number) => ({ id, peakDepthM: depth, firstWaterSeconds: null, depthAtTheEndM: depth, levelAtTheEndM: level });
    const verdicts = judgePoints2([point(1, 0.3, 8.61), point(5, 0.2, 8.2), point(9, 0.005, 7.7), point(10, 0.02, 8.05), point(11, 0, 8.37)], expected, 0.01);
    expect(verdicts.map((verdict) => [verdict.point, verdict.quantity, verdict.passed])).toEqual([
      [1, 'wet at the end', true],
      [1, 'level at the end, m', false],
      [5, 'wet at the end', true],
      [5, 'level at the end, m', null],
      [9, 'wet at the end', true],
      [10, 'wet at the end', null],
      [10, 'level at the end, m', true],
      [11, 'wet at the end', false],
    ]);
    expect(verdicts[1]?.outsideBy).toBeCloseTo(0.01, 12);
  });

  it('holds a backend to the reference by depth and by one output interval', () => {
    const reference = { peakDepthM: 0.3, depthAtTheEndM: 0.15, firstWaterSeconds: 600 };
    const tolerance = { depthM: 0.005, intervalSeconds: 60 };
    expect(judgeBackendPoint(1, { peakDepthM: 0.304, depthAtTheEndM: 0.146, firstWaterSeconds: 660 }, reference, tolerance).map((verdict) => verdict.passed)).toEqual([true, true, true]);
    expect(judgeBackendPoint(1, { peakDepthM: 0.306, depthAtTheEndM: 0.15, firstWaterSeconds: 721 }, reference, tolerance).map((verdict) => verdict.passed)).toEqual([false, true, false]);
    expect(judgeBackendPoint(1, { peakDepthM: 0.3, depthAtTheEndM: 0.15, firstWaterSeconds: null }, reference, tolerance)[2]?.passed).toBe(false);
    expect(judgeBackendPoint(1, { peakDepthM: 0, depthAtTheEndM: 0, firstWaterSeconds: null }, { peakDepthM: 0, depthAtTheEndM: 0, firstWaterSeconds: null }, tolerance)[2]?.passed).toBe(true);
  });
});
