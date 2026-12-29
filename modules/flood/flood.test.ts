import { describe, expect, it } from 'vitest';
import { createGridField, createGridSpec } from '../../kernel/frame/index';
import { blockedCells, coarsenBlocked } from './blocked';
import { createReferenceFlood } from './reference';
import { EDGE_RELAX_0, THETA_0, constantTable, createLayout, createSourceRelease, sourceUnit, stabiliserFor, tableAt, timeStepFor } from './scheme';
import type { FloodDomain, FloodInputs } from './scheme';

const grid = (nx: number, ny: number, cellSize = 1) => createGridSpec({ westE: 1000, northN: 5000, cellSize, nx, ny });

function domain(nx: number, ny: number, bedOf: (r: number, c: number) => number, blockedOf: (r: number, c: number) => boolean = () => false, initialLevel?: number): FloodDomain {
  const g = grid(nx, ny);
  const bed = new Float32Array(nx * ny);
  const blocked = new Uint8Array(nx * ny);
  for (let r = 0; r < ny; r += 1) {
    for (let c = 0; c < nx; c += 1) {
      bed[r * nx + c] = bedOf(r, c);
      blocked[r * nx + c] = blockedOf(r, c) ? 1 : 0;
    }
  }
  return { bed: createGridField(g, bed), blocked, ...(initialLevel === undefined ? {} : { initialLevel }) };
}

const closed: FloodInputs = { boundaries: [], rain: null, manning: 0.035, depthCap: 10, stabiliserDepth: 10 };

describe('tables', () => {
  it('reads straight lines between its points and is constant outside them', () => {
    const table = { times: [0, 120, 200], values: [0, 3200, 1600] };
    expect(tableAt(table, -5)).toBe(0);
    expect(tableAt(table, 60)).toBe(1600);
    expect(tableAt(table, 120)).toBe(3200);
    expect(tableAt(table, 160)).toBe(2400);
    expect(tableAt(table, 900)).toBe(1600);
    expect(tableAt(constantTable(7), 123)).toBe(7);
  });
});

describe('the release of a source', () => {
  it('uses the unit in the last place of Float32 at the depth cap', () => {
    expect(sourceUnit(10)).toBe(2 ** -20);
    expect(sourceUnit(15.9)).toBe(2 ** -20);
    expect(sourceUnit(16)).toBe(2 ** -19);
    expect(sourceUnit(4)).toBe(2 ** -21);
  });

  it('releases whole units and keeps the rest, so nothing is lost over many steps', () => {
    const unit = sourceUnit(10);
    const release = createSourceRelease(unit);
    const perStep = (1 / 1000 / 3600) * timeStepFor(1, 10); // 1 mm/h
    let zeroSteps = 0;
    const steps = 100000;
    for (let s = 0; s < steps; s += 1) {
      const out = release.take(perStep);
      expect(Number.isInteger(out / unit)).toBe(true);
      if (out === 0) zeroSteps += 1;
    }
    expect(zeroSteps).toBeGreaterThan(steps * 0.9);
    expect(Math.abs(release.released - perStep * steps)).toBeLessThan(unit);
  });

  it('adds to a Float32 depth under the cap without rounding, away from a power of two', () => {
    const unit = sourceUnit(10);
    for (const depth of [0, 0.0005, 0.3, 2.5, 6.1, 9.2]) {
      const before = Math.fround(depth);
      const after = Math.fround(before + 3 * unit);
      expect(after - before).toBe(3 * unit);
    }
  });
});

describe('the stabiliser referred to a depth (ADR-004 amendment 2)', () => {
  it('gives the scheme\'s own numbers, to the last bit, when the cap is the stabiliser depth', () => {
    for (const depth of [0.5, 1, 2, 5, 10, 20, 7.3]) {
      expect(stabiliserFor(depth, depth)).toEqual({ theta: THETA_0, edgeRelax: EDGE_RELAX_0 });
    }
    expect(stabiliserFor(1, 1, 0.95)).toEqual({ theta: 0.95, edgeRelax: EDGE_RELAX_0 });
  });

  it('follows the time step at a higher cap: the numbers of experiment 013', () => {
    // A 16 m and a 15 m cap referred to 10 m: 0.9209 and 0.1617, 0.9184 and 0.1665.
    expect(stabiliserFor(10, 16).theta).toBeCloseTo(0.9209, 4);
    expect(stabiliserFor(10, 16).edgeRelax).toBeCloseTo(0.1617, 4);
    expect(stabiliserFor(10, 15).theta).toBeCloseTo(0.9184, 4);
    expect(stabiliserFor(10, 15).edgeRelax).toBeCloseTo(0.1666, 4); // experiment 013 wrote it as 0.1665
    // At four times the depth the step is halved: theta 0.95, and two steps relax the edge as one did.
    const quarter = stabiliserFor(2, 8);
    expect(quarter.theta).toBeCloseTo(0.95, 12);
    expect((1 - quarter.edgeRelax) ** 2).toBeCloseTo(1 - EDGE_RELAX_0, 12);
    // The same at every cell size: the cell is not an argument.
    expect(stabiliserFor(1, 2)).toEqual(stabiliserFor(10, 20));
  });

  it('refuses a cap under the stabiliser depth or over four times it', () => {
    const d = domain(2, 2, () => 0);
    expect(() => createLayout(d, { ...closed, depthCap: 9.99, stabiliserDepth: 10 })).toThrow(/from the stabiliser depth to 4 times/);
    expect(() => createLayout(d, { ...closed, depthCap: 40.01, stabiliserDepth: 10 })).toThrow(/from the stabiliser depth to 4 times/);
    expect(() => createLayout(d, { ...closed, depthCap: 40, stabiliserDepth: 10 })).not.toThrow();
    expect(() => createLayout(d, { ...closed, stabiliserDepth: 0 })).toThrow(/stabiliser depth/);
    expect(() => createLayout(d, { ...closed, stabiliserDepth: Number.NaN })).toThrow(/stabiliser depth/);
  });

  it('moves a small flood less between two caps than a fixed theta does', () => {
    // Water runs from the west edge over an uneven bed to a free outflow in the
    // east. The same run at a cap of 1 m and of 4 m, which halves the time step:
    // once with the stabiliser depth kept at 1 m (the rule), once with the
    // stabiliser depth equal to each cap, which is theta = 0.9 and an edge
    // relaxation of 0.2 a step at both, as before the amendment.
    const nx = 48;
    const ny = 20;
    const bedOf = (r: number, c: number) => 4 - 0.03 * c + 0.12 * Math.sin(c * 0.7) * Math.cos(r * 0.9) + 0.004 * (r - 9.5) * (r - 9.5);
    const largestDepths = (depthCap: number, stabiliserDepth: number): Float64Array => {
      const d = domain(nx, ny, bedOf);
      const g = d.bed.grid;
      const sim = createReferenceFlood(d, {
        ...closed,
        depthCap,
        stabiliserDepth,
        boundaries: [
          { edge: 'west', from: g.northN - 14, to: g.northN - 6, kind: 'inflow', discharge: { times: [0, 20], values: [0, 6] } },
          { edge: 'east', from: g.northN - ny, to: g.northN, kind: 'outflow' },
        ],
      });
      const largest = new Float64Array(sim.state.h.length);
      while (sim.stamp.time < 240) {
        sim.advance(1);
        const h = sim.state.h;
        for (let k = 0; k < h.length; k += 1) if ((h[k] as number) > (largest[k] as number)) largest[k] = h[k] as number;
      }
      expect(sim.stopped).toBeNull();
      return largest;
    };
    const meanDifference = (a: Float64Array, b: Float64Array): number => {
      let sum = 0;
      for (let j = 1; j <= ny; j += 1) for (let i = 1; i <= nx; i += 1) sum += Math.abs((a[j * (nx + 2) + i] as number) - (b[j * (nx + 2) + i] as number));
      return sum / (nx * ny);
    };
    const base = largestDepths(1, 1);
    const withTheRule = meanDifference(largestDepths(4, 1), base);
    const thetaFixed = meanDifference(largestDepths(4, 4), base);
    console.log(`two caps, mean difference of the largest depth: ${withTheRule} m with the rule, ${thetaFixed} m with theta fixed`);
    expect(withTheRule).toBeGreaterThan(0);
    expect(withTheRule).toBeLessThan(thetaFixed);
  });
});

describe('the layout', () => {
  it('takes the bed relative to its lowest cell and raises blocked cells far above it', () => {
    const d = domain(4, 3, (r, c) => 100 + r + 0.5 * c, (r, c) => r === 1 && c === 1);
    const layout = createLayout(d, closed);
    expect(layout.W).toBe(6);
    expect(layout.H).toBe(5);
    expect(layout.bedOffset).toBe(100);
    expect(layout.bed[1 * 6 + 1]).toBe(0);
    expect(layout.bed[3 * 6 + 4]).toBe(3.5);
    // Highest bed 103.5: 3.5 above the lowest, plus 100.
    expect(layout.bed[2 * 6 + 2]).toBe(103.5);
    expect(layout.bed[0]).toBe(0);
  });

  it('starts from a still level, dry where the bed is above it and on blocked cells', () => {
    const d = domain(3, 1, (_r, c) => 10 + c, (_r, c) => c === 0, 11.25);
    const layout = createLayout(d, closed);
    expect(Array.from(layout.depth.slice(5 + 1, 5 + 4))).toEqual([0, 0.25, 0]);
  });

  it('closes every edge no segment covers, and lets a later segment replace an earlier one', () => {
    const d = domain(4, 3, () => 0);
    const g = d.bed.grid;
    const inputs: FloodInputs = {
      ...closed,
      boundaries: [
        { edge: 'east', from: g.northN - 3, to: g.northN, kind: 'outflow' },
        { edge: 'north', from: g.westE, to: g.westE + 4, kind: 'outflow' },
        { edge: 'north', from: g.westE + 1, to: g.westE + 3, kind: 'inflow', discharge: constantTable(6) },
      ],
    };
    const { codes, inflows, W } = createLayout(d, inputs);
    // North ring row: columns 0 and 3 stay open, 1 and 2 were replaced by the inflow.
    expect(Array.from(codes.slice(0, W))).toEqual([0, 1, 0, 0, 1, 0]);
    // First grid row: the two inflow cells carry segment number 1; its east ring cell is open.
    expect(Array.from(codes.slice(W, 2 * W))).toEqual([0, 0, 1, 1, 0, 1]);
    // South ring row and the west ring column: closed.
    expect(Array.from(codes.slice(4 * W, 5 * W))).toEqual([0, 0, 0, 0, 0, 0]);
    expect(codes[2 * W]).toBe(0);
    expect(inflows).toEqual([{ discharge: constantTable(6), cells: 2 }]);
  });

  it('feeds only the unblocked cells of an inflow segment, and refuses one with none', () => {
    const d = domain(4, 2, () => 0, (r, c) => r === 0 && c < 2);
    const g = d.bed.grid;
    const segment = (from: number, to: number) => ({ edge: 'north' as const, from, to, kind: 'inflow' as const, discharge: constantTable(1) });
    expect(createLayout(d, { ...closed, boundaries: [segment(g.westE, g.westE + 4)] }).inflows[0]?.cells).toBe(2);
    expect(() => createLayout(d, { ...closed, boundaries: [segment(g.westE, g.westE + 2)] })).toThrow(/no cell that is not blocked/);
  });

  it('refuses inputs that are not usable', () => {
    const d = domain(2, 2, () => 0);
    expect(() => createLayout(d, { ...closed, manning: 0 })).toThrow(/Manning/);
    expect(() => createLayout(d, { ...closed, depthCap: Number.NaN })).toThrow(/depth cap/);
    expect(() => createLayout(d, { ...closed, rain: { times: [0, 0], values: [1, 2] } })).toThrow(/increase/);
    expect(() => createLayout(domain(2, 2, () => 0, () => true), closed)).toThrow(/every cell/);
  });
});

describe('a source inside the grid (ADR-004 amendment 3)', () => {
  const at = (g: { westE: number; northN: number }, row: number, col: number) => ({ e: g.westE + col + 0.5, n: g.northN - row - 0.5 });

  it('gives its cells the next number after the edge inflows, and counts them', () => {
    const d = domain(6, 5, () => 0);
    const g = d.bed.grid;
    const { codes, inflows, W } = createLayout(d, {
      ...closed,
      boundaries: [{ edge: 'north', from: g.westE, to: g.westE + 2, kind: 'inflow', discharge: constantTable(1) }],
      sources: [{ at: [at(g, 2, 3), at(g, 3, 3), at(g, 3, 4)], discharge: constantTable(9) }],
    });
    expect(inflows).toEqual([
      { discharge: constantTable(1), cells: 2 },
      { discharge: constantTable(9), cells: 3 },
    ]);
    expect(codes[1 * W + 1]).toBe(1);
    expect(codes[3 * W + 4]).toBe(2);
    expect(codes[4 * W + 4]).toBe(2);
    expect(codes[4 * W + 5]).toBe(2);
    expect(Array.from(codes).filter((code) => code === 2).length).toBe(3);
  });

  it('brings in the integral of its table, and a closed basin stores all of it', () => {
    const d = domain(20, 16, (r, c) => 2 + 0.05 * Math.sin(r * 0.8) + 0.04 * Math.cos(c * 0.6), (r, c) => r === 3 && c === 15);
    const g = d.bed.grid;
    const sim = createReferenceFlood(d, {
      ...closed,
      // A rise over 40 s to 5 m3/s, held to 100 s, then a fall to nothing at 160 s.
      sources: [{ at: [at(g, 7, 9), at(g, 8, 9), at(g, 8, 10)], discharge: { times: [0, 40, 100, 160], values: [0, 5, 5, 0] } }],
    });
    const dt = sim.nextStep;
    const cellUnits = 3 * sourceUnit(10);
    // Part of the way: the integral of the table to that time, read at the middle of each step.
    sim.advance(Math.round(70 / dt));
    let expected = 0;
    for (let s = 0; s < sim.stamp.steps; s += 1) expected += tableAt({ times: [0, 40, 100, 160], values: [0, 5, 5, 0] }, (s + 0.5) * dt) * dt;
    expect(Math.abs(sim.volumes().inflow - expected)).toBeLessThan(cellUnits + 1e-9);
    // To the end: 100 + 300 + 150 = 550 m3, whatever the step.
    sim.advance(Math.ceil((200 - sim.stamp.time) / dt));
    const volumes = sim.volumes();
    expect(Math.abs(volumes.inflow - 550)).toBeLessThan(0.02);
    expect(volumes.out).toBe(0);
    expect(volumes.rain).toBe(0);
    expect(Math.abs(volumes.stored - volumes.inflow)).toBeLessThan(1e-9 * volumes.inflow + (volumes.clamped ?? 0));
    expect(sim.stopped).toBeNull();
    // The water is where the source is, and has spread from it.
    const depth = sim.state.h;
    expect(depth[(8 + 1) * 22 + (9 + 1)] as number).toBeGreaterThan(0);
  });

  it('refuses a source on a blocked cell, outside the grid, twice in a cell, or on an inflow cell', () => {
    const d = domain(6, 5, () => 0, (r, c) => r === 2 && c === 2);
    const g = d.bed.grid;
    const source = (...points: { e: number; n: number }[]) => ({ ...closed, sources: [{ at: points, discharge: constantTable(1) }] });
    expect(() => createLayout(d, source(at(g, 2, 2)))).toThrow(/on a blocked cell/);
    expect(() => createLayout(d, source(at(g, 1, 1), at(g, 2, 2)))).toThrow(/on a blocked cell/);
    expect(() => createLayout(d, source({ e: g.westE - 0.5, n: g.northN - 0.5 }))).toThrow(/outside the grid/);
    expect(() => createLayout(d, source(at(g, 1, 1), { e: g.westE + 1.9, n: g.northN - 1.1 }))).toThrow(/fed twice/);
    expect(() => createLayout(d, { ...closed, sources: [] })).not.toThrow();
    expect(() => createLayout(d, { ...closed, sources: [{ at: [], discharge: constantTable(1) }] })).toThrow(/at least one point/);
    expect(() =>
      createLayout(d, {
        ...source(at(g, 0, 0)),
        boundaries: [{ edge: 'north', from: g.westE, to: g.westE + 2, kind: 'inflow', discharge: constantTable(1) }],
      }),
    ).toThrow(/fed twice/);
    const five = [0, 1, 2, 3, 4].map((c) => ({ at: [at(g, 4, c)], discharge: constantTable(1) }));
    expect(() => createLayout(d, { ...closed, sources: five })).toThrow(/may have 4 in all/);
    expect(() => createLayout(d, { ...closed, sources: five.slice(0, 4) })).not.toThrow();
  });
});

describe('the friction with the discharge in two dimensions (ADR-004 amendment 4)', () => {
  it('spreads a source on a flat bed as far along the diagonals as along the axes', () => {
    // 81 x 81 cells of 1 m, flat, closed; a steady source in the middle cell.
    const n = 81;
    const mid = 40;
    const d = domain(n, n, () => 0);
    const g = d.bed.grid;
    const sim = createReferenceFlood(d, {
      boundaries: [],
      sources: [{ at: [{ e: g.westE + mid + 0.5, n: g.northN - mid - 0.5 }], discharge: constantTable(0.2) }],
      rain: null,
      manning: 0.05,
      depthCap: 1,
      stabiliserDepth: 1,
    });
    sim.advance(Math.round(120 / sim.nextStep));
    const W = n + 2;
    const depth = sim.state.h;
    const wet = (row: number, col: number): boolean => (depth[(row + 1) * W + (col + 1)] as number) >= 0.01;
    let alongAxis = 0;
    while (wet(mid, mid + alongAxis + 1)) alongAxis += 1;
    let alongDiagonal = 0;
    while (wet(mid + alongDiagonal + 1, mid + alongDiagonal + 1)) alongDiagonal += 1;
    // The front has left the source and has not reached an edge.
    expect(alongAxis).toBeGreaterThan(10);
    expect(alongAxis).toBeLessThan(mid - 2);
    // A circle, to a cell or so. With the face's own discharge in the friction
    // the diagonal reach was a tenth longer than the axis's (experiment 015).
    const ratio = (alongDiagonal * Math.SQRT2) / alongAxis;
    expect(ratio).toBeGreaterThan(0.93);
    expect(ratio).toBeLessThan(1.05);
    expect(sim.stopped).toBeNull();
  });

  it('leaves a flow along one axis of the grid as it was: the other component is zero', () => {
    // A channel one row wide between blocked rows: no discharge across it.
    const d = domain(40, 3, (_r, c) => 2 - 0.01 * c, (r) => r !== 1);
    const g = d.bed.grid;
    const sim = createReferenceFlood(d, {
      ...closed,
      boundaries: [
        { edge: 'west', from: g.northN - 3, to: g.northN, kind: 'inflow', discharge: constantTable(0.5) },
        { edge: 'east', from: g.northN - 3, to: g.northN, kind: 'outflow' },
      ],
    });
    sim.advance(3000);
    const { qy } = sim.state;
    expect(qy.every((value) => value === 0)).toBe(true);
    expect(sim.volumes().out).toBeGreaterThan(0);
  });
});

describe('blocked cells', () => {
  const square = (e0: number, n0: number, e1: number, n1: number) => new Float64Array([e0, n0, e1, n0, e1, n1, e0, n1, e0, n0]);

  it('blocks the cells whose centre is inside a polygon, and not those inside its hole', () => {
    const g = grid(6, 6);
    // Outer ring covers centres of columns 1 to 4 and rows 1 to 4; the hole frees the middle four.
    const outer = square(g.westE + 1, g.northN - 5, g.westE + 5, g.northN - 1);
    const hole = square(g.westE + 2, g.northN - 4, g.westE + 4, g.northN - 2);
    const blocked = blockedCells(g, [[outer, hole]]);
    const rows = [0, 1, 2, 3, 4, 5].map((r) => Array.from(blocked.slice(r * 6, r * 6 + 6)).join(''));
    expect(rows).toEqual(['000000', '011110', '010010', '010010', '011110', '000000']);
  });

  it('does not block a cell whose centre a polygon misses, however much of the cell it covers', () => {
    const g = grid(2, 1);
    expect(Array.from(blockedCells(g, [[square(g.westE, g.northN - 1, g.westE + 0.49, g.northN)]]))).toEqual([0, 0]);
    expect(Array.from(blockedCells(g, [[square(g.westE + 0.4, g.northN - 0.6, g.westE + 0.6, g.northN - 0.4)]]))).toEqual([1, 0]);
  });

  it('ignores what lies outside the grid', () => {
    const g = grid(3, 3);
    const blocked = blockedCells(g, [[square(g.westE - 10, g.northN - 1, g.westE + 1, g.northN + 10)], [square(g.westE + 50, g.northN, g.westE + 60, g.northN + 5)]]);
    expect(Array.from(blocked)).toEqual([1, 0, 0, 0, 0, 0, 0, 0, 0]);
  });

  it('blocks a coarse cell when at least half of its cells are blocked', () => {
    const g = grid(4, 2);
    const fine = Uint8Array.from([1, 1, 1, 0, 0, 0, 0, 0]);
    const coarse = coarsenBlocked(g, fine, 2);
    expect(coarse.grid.nx).toBe(2);
    expect(coarse.grid.cellSize).toBe(2);
    expect(Array.from(coarse.blocked)).toEqual([1, 0]);
    expect(() => coarsenBlocked(g, fine, 3)).toThrow(/does not divide/);
  });
});

describe('the reference solver', () => {
  it('keeps a lake at rest over an uneven bed with an island and a blocked cell', () => {
    const d = domain(12, 10, (r, c) => 20 + 0.3 * Math.sin(r * 1.3) + 0.2 * Math.cos(c * 0.9) + (r === 4 && c === 5 ? 3 : 0), (r, c) => r === 7 && c === 2, 21);
    const sim = createReferenceFlood(d, closed);
    const before = Float64Array.from(sim.state.h);
    sim.advance(200);
    let largestQ = 0;
    let largestChange = 0;
    for (let k = 0; k < before.length; k += 1) {
      largestQ = Math.max(largestQ, Math.abs(sim.state.qx[k] as number), Math.abs(sim.state.qy[k] as number));
      largestChange = Math.max(largestChange, Math.abs((sim.state.h[k] as number) - (before[k] as number)));
    }
    expect(largestQ).toBeLessThan(1e-12);
    expect(largestChange).toBeLessThan(1e-12);
  });

  it('keeps the rain it was given in a closed basin, less only what the clamp made', () => {
    const d = domain(16, 16, (r, c) => 5 + 0.05 * r + 0.02 * c - (r > 5 && r < 9 && c > 5 && c < 9 ? 0.5 : 0), (r, c) => r === 2 && c === 12);
    const sim = createReferenceFlood(d, { ...closed, rain: constantTable(50 / 1000 / 3600) });
    sim.advance(20000);
    const volumes = sim.volumes();
    expect(volumes.rain).toBeGreaterThan(0);
    expect(volumes.out).toBe(0);
    expect(volumes.inflow).toBe(0);
    expect(Math.abs(volumes.balance - (volumes.clamped ?? 0))).toBeLessThan(1e-9 * volumes.rain);
    // 50 mm/h on 256 square metres for 20,000 steps.
    const expected = (50 / 1000 / 3600) * sim.stamp.time * 256;
    expect(Math.abs(volumes.rain - expected)).toBeLessThan(256 * sourceUnit(10));
  });

  it('scales the outgoing faces of a cell together, so the clamp makes next to nothing in rain', () => {
    // Rain on a block of blocked cells runs off it as a thin film that leaves a
    // cell through two faces at once.
    const d = domain(
      24,
      24,
      (r, c) => 5 + 0.03 * (23 - r) + 0.12 * (23 - c),
      (r, c) => r >= 8 && r < 14 && c >= 9 && c < 15,
    );
    const sim = createReferenceFlood(d, { ...closed, rain: constantTable(50 / 1000 / 3600) });
    let scaled = 0;
    for (let k = 0; k < 20000; k += 1) {
      sim.advance(1);
      scaled += sim.counters.cellsScaled;
    }
    const volumes = sim.volumes();
    expect(scaled).toBeGreaterThan(0);
    // Without the scaling the clamp made about a thousandth of the rain on such a case.
    expect(volumes.clamped ?? 1).toBeLessThan(1e-12 * volumes.rain);
    expect(Math.abs(volumes.balance)).toBeLessThan(1e-9 * volumes.rain);
  });

  it('brings in what an inflow table says and lets it out through a free outflow', () => {
    const d = domain(30, 6, (_r, c) => 3 - 0.01 * c);
    const g = d.bed.grid;
    const sim = createReferenceFlood(d, {
      ...closed,
      boundaries: [
        { edge: 'west', from: g.northN - 6, to: g.northN, kind: 'inflow', discharge: { times: [0, 60], values: [0, 3] } },
        { edge: 'east', from: g.northN - 6, to: g.northN, kind: 'outflow' },
      ],
    });
    sim.advance(Math.ceil(600 / sim.nextStep));
    const volumes = sim.volumes();
    // 3 m3/s after a ramp of 60 s: 90 m3 in the ramp, then 3 m3/s.
    const expected = 90 + 3 * (sim.stamp.time - 60);
    expect(Math.abs(volumes.inflow - expected)).toBeLessThan(1e-3);
    expect(volumes.out).toBeGreaterThan(0.5 * volumes.inflow);
    expect(Math.abs(volumes.balance - (volumes.clamped ?? 0))).toBeLessThan(1e-9 * volumes.inflow);
  });

  it('stops a run that passes its depth cap, and takes no more steps', () => {
    const d = domain(6, 6, () => 0);
    const g = d.bed.grid;
    const sim = createReferenceFlood(d, {
      ...closed,
      depthCap: 0.5,
      stabiliserDepth: 0.5,
      boundaries: [{ edge: 'north', from: g.westE, to: g.westE + 6, kind: 'inflow', discharge: constantTable(20) }],
    });
    const report = sim.advance(100000);
    expect(sim.stopped).not.toBeNull();
    expect(report.stepsTaken).toBeLessThan(100000);
    expect(sim.stopped?.depth).toBeGreaterThan(0.5);
    expect(sim.stopped?.steps).toBe(report.steps);
    expect(sim.advance(10).stepsTaken).toBe(0);
    sim.reset();
    expect(sim.stopped).toBeNull();
    expect(sim.advance(1).stepsTaken).toBe(1);
  });

  it('gives a new run identity after reset and after new inputs, and stamps its readings', async () => {
    const d = domain(6, 6, () => 0, undefined, 0.2);
    const sim = createReferenceFlood(d, closed);
    const first = sim.runId;
    sim.advance(3);
    const reading = await sim.read('depth');
    expect(reading.stamp).toEqual({ runId: first, steps: 3, time: 3 * sim.nextStep });
    expect(reading.value.grid).toBe(d.bed.grid);
    expect(reading.value.values[0]).toBeCloseTo(0.2, 6);
    sim.setInputs({ ...closed, manning: 0.05 });
    const second = sim.runId;
    expect(second).not.toBe(first);
    expect(sim.stamp.steps).toBe(3);
    sim.reset();
    expect(sim.runId).not.toBe(second);
    expect(sim.stamp.steps).toBe(0);
    expect((await sim.read('deepest')).value).toBe(0);
  });

  it('gives the same result however the steps are split into calls', () => {
    const make = () => {
      const d = domain(20, 8, (r, c) => 2 - 0.02 * c + 0.1 * Math.sin(r));
      const g = d.bed.grid;
      return createReferenceFlood(d, {
        ...closed,
        rain: constantTable(1e-5),
        boundaries: [
          { edge: 'west', from: g.northN - 8, to: g.northN, kind: 'inflow', discharge: { times: [0, 30], values: [0, 4] } },
          { edge: 'east', from: g.northN - 8, to: g.northN, kind: 'outflow' },
        ],
      });
    };
    const a = make();
    const b = make();
    a.advance(900);
    for (let s = 0; s < 60; s += 1) b.advance(15);
    expect(Array.from(b.state.h)).toEqual(Array.from(a.state.h));
    expect(b.stamp.time).toBe(a.stamp.time);
  });
});

describe('the largest depth and the arrival of every cell (ADR-011, section 1)', () => {
  const wave = (arrivalDepth?: number) => {
    const d = domain(30, 6, (_r, c) => 3 - 0.01 * c);
    const g = d.bed.grid;
    return createReferenceFlood(d, {
      ...closed,
      boundaries: [
        { edge: 'west', from: g.northN - 6, to: g.northN, kind: 'inflow', discharge: { times: [0, 60], values: [0, 3] } },
        { edge: 'east', from: g.northN - 6, to: g.northN, kind: 'outflow' },
      ],
      ...(arrivalDepth === undefined ? {} : { arrivalDepth }),
    });
  };

  it('keeps, after every step, what a read of the depth after every step gives', async () => {
    const sim = wave(0.1);
    const largest = new Float64Array(180).fill(0);
    const arrival = new Float64Array(180).fill(-1);
    for (let s = 0; s < 3000; s += 1) {
      sim.advance(1);
      const depth = sim.state.h;
      for (let r = 0; r < 6; r += 1) {
        for (let c = 0; c < 30; c += 1) {
          const value = depth[(r + 1) * sim.state.W + (c + 1)] as number;
          const k = r * 30 + c;
          if (value > (largest[k] as number)) largest[k] = value;
          if ((arrival[k] as number) < 0 && value >= 0.1) arrival[k] = sim.stamp.time;
        }
      }
    }
    const reached = (await sim.read('reached')).value;
    expect(reached.arrivalDepth).toBe(0.1);
    expect(Array.from(reached.largest.values)).toEqual(Array.from(Float32Array.from(largest)));
    expect(Array.from(reached.arrival.values)).toEqual(Array.from(Float32Array.from(arrival)));
    // The wave went some way: some cells reached the arrival depth, and not at one time.
    const times = new Set(Array.from(reached.arrival.values).filter((t) => t >= 0));
    expect(times.size).toBeGreaterThan(10);
  });

  it('changes nothing of the run: the state is the same to the bit with and without it', () => {
    const a = wave(0.1);
    const b = wave();
    a.advance(2000);
    b.advance(2000);
    expect(Array.from(a.state.h)).toEqual(Array.from(b.state.h));
    expect(Array.from(a.state.qx)).toEqual(Array.from(b.state.qx));
  });

  it('starts again on reset, and is refused by a run with no arrival depth', async () => {
    const sim = wave(0.1);
    sim.advance(1500);
    sim.reset();
    sim.advance(1);
    const reached = (await sim.read('reached')).value;
    expect(Math.max(...reached.arrival.values)).toBeLessThan(sim.nextStep * 1.5);
    await expect(wave().read('reached')).rejects.toThrow(/no arrival depth/);
    expect(() => wave(0.0005)).toThrow(/arrival depth must be/);
  });
});
