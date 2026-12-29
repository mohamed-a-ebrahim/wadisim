// Tests of modules/query on made-up grids and layers, in Node (ADR-011, ADR-012).

import { describe, expect, it } from 'vitest';
import { createGridField, createGridSpec } from '../../kernel/frame/index';
import { createLayer, createStore } from '../../kernel/store/index';
import type { LayerInput, StoreView } from '../../kernel/store/index';
import { barrierBed } from './bed';
import { compareTables } from './compare';
import { buildLink, lineCells } from './link';
import type { SolidsOfView } from './link';
import { ARRIVAL_MARK_M, arrivalIsMarked, canonicalJson, readResults, runIdentity, sha256Hex, staleReasons } from './results';
import type { ReachedFields, RunRecord } from './results';

// A grid of 12 x 8 cells of 1 m; row 0 is the north row.
const GRID = createGridSpec({ westE: 0, northN: 8, cellSize: 1, nx: 12, ny: 8 });

/** A closed ring of the box from (e1, n1) to (e2, n2). */
const box = (e1: number, n1: number, e2: number, n2: number): Float64Array => Float64Array.of(e1, n1, e2, n1, e2, n2, e1, n2, e1, n1);

function buildingsInput(): LayerInput {
  // A and B share a wall at E = 4; C is enclosed by D's ring of blocks; T is too small to hold a cell centre.
  const rings = [box(1, 5, 4, 7), box(4, 5, 6, 7), box(9, 2, 10, 3), box(8, 1, 11, 4), box(1.1, 1.1, 1.4, 1.4)];
  return {
    name: 'houses',
    ids: ['A', 'B', 'C', 'D', 'T'],
    columns: [],
    geometry: {
      kind: 'polygon',
      coords: Float64Array.from(rings.flatMap((ring) => Array.from(ring))),
      partOffsets: Uint32Array.from([0, 5, 10, 15, 20, 25]),
      featureOffsets: Uint32Array.of(0, 1, 2, 3, 4, 5),
    },
  };
}

function streetsInput(): LayerInput {
  // S1 runs east along N = 4.0, a cell edge: it belongs to the row whose north edge that is (row 4).
  // S2 runs north through A's cells and off the grid. S3 lies wholly in D.
  return {
    name: 'streets',
    ids: ['S1', 'S2', 'S3'],
    columns: [],
    geometry: {
      kind: 'lines',
      coords: Float64Array.of(0.5, 4, 6.5, 4, 2.5, 4.5, 2.5, 10, 8.5, 1.5, 10.5, 1.5),
      partOffsets: Uint32Array.of(0, 2, 4, 6),
      featureOffsets: Uint32Array.of(0, 1, 2, 3),
    },
  };
}

/** D blocks its own cells and C's: C is inside D, so C is held where D is. */
const solidsOf = (view: StoreView): SolidsOfView => {
  const layer = view.layer('houses');
  const drawn: { rings: Float64Array[]; feature: number }[] = [];
  for (let feature = 0; feature < layer.count; feature += 1) {
    if (!layer.present(feature)) continue;
    const geometry = layer.geometryAt(feature);
    drawn.push({ rings: [geometry.part(0)], feature });
  }
  return { featureLayer: 'houses', drawn };
};

/** The blocked cells of the drawn footprints, written out cell by cell: the test's own reading of the rule. */
function blockedOf(view: StoreView): Uint8Array {
  const blocked = new Uint8Array(GRID.nx * GRID.ny);
  const layer = view.layer('houses');
  const boxes: Record<string, [number, number, number, number]> = { A: [1, 5, 4, 7], B: [4, 5, 6, 7], C: [9, 2, 10, 3], D: [8, 1, 11, 4] };
  for (const [id, [e1, n1, e2, n2]] of Object.entries(boxes)) {
    if (!layer.present(layer.indexOf(id))) continue;
    for (let r = 0; r < GRID.ny; r += 1) {
      for (let c = 0; c < GRID.nx; c += 1) {
        const e = c + 0.5;
        const n = 8 - r - 0.5;
        if (e >= e1 && e < e2 && n >= n1 && n < n2) blocked[r * GRID.nx + c] = 1;
      }
    }
  }
  return blocked;
}

const cell = (row: number, col: number): number => row * GRID.nx + col;

function store() {
  return createStore([createLayer(buildingsInput()), createLayer(streetsInput())]);
}

describe('the link from cells to features (ADR-011, section 2)', () => {
  const view = store().view();
  const link = buildLink({ view, packageGrid: GRID, factor: 1, blocked: blockedOf(view), solids: [solidsOf(view)] });
  const houses = link.layers.find((layer) => layer.layer === 'houses');
  const streets = link.layers.find((layer) => layer.layer === 'streets');
  const cellsOf = (layer: typeof houses, feature: number): number[] => Array.from(layer?.cells.subarray(layer.start[feature], layer.start[feature + 1]) ?? []);

  it('reads a building in the open cells that share a face with its blocked cells, a shared cell in both rings', () => {
    expect(houses?.status).toEqual(['read', 'read', 'enclosed', 'read', 'read in its outline']);
    // A blocks rows 1 and 2, columns 1 to 3; B the same rows, columns 4 and 5.
    const a = cellsOf(houses, 0);
    const b = cellsOf(houses, 1);
    expect(a).toContain(cell(0, 1));
    expect(a).toContain(cell(1, 0));
    expect(a).not.toContain(cell(0, 0)); // a corner, not a face
    expect(a).toHaveLength(3 + 3 + 2 + 0);
    // Cells above the shared wall's ends: column 3 and 4 of rows 0 and 3 are each next to one of them only.
    expect(b).toContain(cell(0, 4));
    expect(a).not.toContain(cell(0, 4));
    expect(b).toHaveLength(2 + 2 + 2);
    expect(houses?.blockedCells && Array.from(houses.blockedCells)).toEqual([6, 4, 1, 9, 0]);
  });

  it('gives an enclosed building no cell, and reads a building that blocks none along its outline', () => {
    expect(cellsOf(houses, 2)).toEqual([]);
    // T's outline lies inside cell (6, 1).
    expect(cellsOf(houses, 4)).toEqual([cell(6, 1)]);
  });

  it('reads a line in the cells it passes through, an edge piece in the cell whose north edge it is', () => {
    expect(streets?.status).toEqual(['read', 'read', 'under solids']);
    const s1 = cellsOf(streets, 0);
    expect(s1).toEqual([4, 5, 6, 7, 8, 9, 10].map((c) => cell(4, c - 4)).slice(0, 7));
    const lengths = Array.from(streets?.lengths?.subarray(streets.start[0], streets.start[1]) ?? []);
    expect(lengths.reduce((x, y) => x + y, 0)).toBeCloseTo(6, 12);
    // S2: in rows 3 to 0 of column 2, but rows 1 and 2 are A's; 2 m off the grid.
    expect(streets?.underSolids?.[1]).toBeCloseTo(2, 12);
    expect(streets?.outside?.[1]).toBeCloseTo(2, 12);
    expect(cellsOf(streets, 1)).toEqual([cell(0, 2), cell(3, 2)]);
    expect(link.linesAt(cell(3, 2)).map((ref) => ref.id)).toEqual(['S2']);
  });

  it('refuses blocked cells that are not those of the footprints given', () => {
    const wrong = blockedOf(view);
    wrong[cell(7, 11)] = 1;
    expect(() => buildLink({ view, packageGrid: GRID, factor: 1, blocked: wrong, solids: [solidsOf(view)] })).toThrow(/not those of the footprints/);
  });

  it('on a grid twice as coarse, holds a blocked cell for every building of its fine cells', () => {
    // The coarse cell (2, 4) holds fine cells of C and D; it is blocked when the flood's rule says so: here, given.
    const coarse = new Uint8Array(6 * 4);
    coarse[2 * 6 + 4] = 1;
    coarse[0 * 6 + 1] = 1;
    const linked = buildLink({ view, packageGrid: GRID, factor: 2, blocked: coarse, solids: [solidsOf(view)] });
    const layer = linked.layers.find((candidate) => candidate.layer === 'houses');
    expect(Array.from(layer?.blockedCells ?? [])).toEqual([1, 0, 1, 1, 0]);
    expect(layer?.status).toEqual(['read', 'read in its outline', 'read', 'read', 'read in its outline']);
    expect(linked.grid.cellSize).toBe(2);
  });
});

describe('the results of a run (ADR-011, sections 3 and 5)', () => {
  const view = store().view();
  const link = buildLink({ view, packageGrid: GRID, factor: 1, blocked: blockedOf(view), solids: [solidsOf(view)] });
  const largest = new Float32Array(96);
  const arrival = new Float32Array(96).fill(-1);
  largest[cell(0, 1)] = 0.4;
  arrival[cell(0, 1)] = 30;
  largest[cell(3, 2)] = 0.25;
  arrival[cell(3, 2)] = 12;
  largest[cell(1, 0)] = 0.05;
  largest[cell(4, 1)] = 1.2;
  arrival[cell(4, 1)] = 50;
  const fields: ReachedFields = { arrivalDepth: 0.1, largest: createGridField(GRID, largest), arrival: createGridField(GRID, arrival) };
  const description = { solver: 'reference' as const, package: { siteId: 'made-up', inputsSha256: 'p' }, inputsSha256: 'i', scenario: null, grid: GRID, stabiliserDepth: 10, depthCap: 10, arrivalDepth: 0.1 };
  const run: RunRecord = { ...description, runId: 'run-1', identity: 'x', stamp: { runId: 'run-1', steps: 100, time: 70.7 } };
  const table = readResults(link, fields, run, { underWaterDepth: 0.3 });
  const byId = new Map(table.features.map((result) => [result.id, result]));

  it('takes the largest depth and the earliest arrival over a feature\'s cells, and counts them', () => {
    const a = byId.get('A');
    expect(a?.largestDepth).toBeCloseTo(0.4, 6);
    // Cell (3, 2) is south of A's blocked cells, so in its ring too: the earliest is 12 s, from 2 cells.
    expect(a?.arrival).toBe(12);
    expect(a?.cellsReached).toBe(2);
    expect(a?.cells).toBe(8);
    expect(byId.get('C')).toEqual({ layer: 'houses', id: 'C', status: 'enclosed', largestDepth: null, arrival: null, arrivalMarked: false, cells: 0, cellsReached: 0 });
    expect(byId.get('B')?.largestDepth).toBe(0);
    expect(byId.get('B')?.arrival).toBeNull();
  });

  it('marks an arrival when the largest depth is within 1 cm of the arrival depth, on either side (D-078)', () => {
    expect(byId.get('A')?.arrivalMarked).toBe(false); // 0.4 m
    expect(arrivalIsMarked(0.105, 0.1)).toBe(true);
    expect(arrivalIsMarked(0.095, 0.1)).toBe(true); // "not reached", just under
    expect(arrivalIsMarked(0.08, 0.1)).toBe(false);
    expect(arrivalIsMarked(0.111, 0.1)).toBe(false);
    expect(arrivalIsMarked(null, 0.1)).toBe(false);
    expect(ARRIVAL_MARK_M).toBe(0.01);
  });

  it("gives a line's lengths, and its length under water at the question's depth", () => {
    const s1 = byId.get('S1');
    expect(s1?.length?.read).toBeCloseTo(6, 12);
    expect(s1?.length?.underWater).toBeCloseTo(1, 12); // cell (4, 1) only
    const s2 = byId.get('S2');
    expect(s2?.arrival).toBe(12);
    expect(s2?.length?.underWater).toBe(0); // 0.25 m is under 0.3 m
    expect(byId.get('S3')?.status).toBe('under solids');
    expect(byId.get('S3')?.largestDepth).toBeNull();
  });

  it('says it is stale when the run, the scenario version or the package is another', () => {
    expect(staleReasons(table, { runId: 'run-1', scenarioVersion: null, packageInputsSha256: 'p' })).toEqual([]);
    expect(staleReasons(table, { runId: 'run-2', scenarioVersion: null, packageInputsSha256: 'p' })).toHaveLength(1);
    expect(staleReasons(table, { runId: 'run-1', scenarioVersion: 1, packageInputsSha256: 'q' })).toHaveLength(2);
  });

  it('refuses fields of another grid, or of another arrival depth', () => {
    const other = createGridSpec({ westE: 0, northN: 8, cellSize: 1, nx: 8, ny: 12 });
    expect(() => readResults(link, { ...fields, largest: createGridField(other, largest) }, run, { underWaterDepth: 0.3 })).toThrow(/not on the grid/);
    expect(() => readResults(link, { ...fields, arrivalDepth: 0.2 }, run, { underWaterDepth: 0.3 })).toThrow(/arrival depth/);
  });

  it('gives a run the same identity for the same description, in any order of its keys', async () => {
    const one = await runIdentity(description);
    const two = await runIdentity({ ...description, grid: { ny: 8, nx: 12, cellSize: 1, northN: 8, westE: 0 } });
    expect(one).toBe(two);
    expect(one).toMatch(/^[0-9a-f]{64}$/);
    expect(await runIdentity({ ...description, depthCap: 12 })).not.toBe(one);
    expect(canonicalJson({ b: 1, a: [{ d: 2, c: 3 }] })).toBe('{"a":[{"c":3,"d":2}],"b":1}');
    // The SHA-256 of "abc", from FIPS 180-2.
    expect(await sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});

describe('a scenario: a barrier and a removal (ADR-012)', () => {
  const barriers: LayerInput = {
    name: 'walls',
    ids: ['W1'],
    columns: [{ kind: 'number', name: 'above', values: Float64Array.of(1.5) }],
    geometry: { kind: 'lines', coords: Float64Array.of(0.5, 0.5, 0.5, 3.5), partOffsets: Uint32Array.of(0, 2), featureOffsets: Uint32Array.of(0, 1) },
  };

  it('raises the bed of the cells a barrier passes through, and leaves a blocked cell as it is', () => {
    const s = store();
    s.transaction('wall', [{ kind: 'addLayer', layer: barriers }]);
    const view = s.view('wall');
    const bed = createGridField(GRID, new Float32Array(96).fill(10));
    const blocked = new Uint8Array(96);
    blocked[cell(6, 0)] = 1;
    const raised = barrierBed(bed, blocked, view, [{ layer: 'walls', height: 'above' }]);
    // Column 0, rows 4 to 7; row 6 is blocked.
    expect(raised.barriers[0]?.cells).toEqual([cell(4, 0), cell(5, 0), cell(6, 0), cell(7, 0)]);
    expect(raised.raisedCells).toBe(3);
    expect(raised.bed.values[cell(4, 0)]).toBe(11.5);
    expect(raised.bed.values[cell(6, 0)]).toBe(10);
    expect(raised.bed.values[cell(4, 1)]).toBe(10);
    expect(bed.values[cell(4, 0)]).toBe(10); // the base's bed is not changed
    expect(() => barrierBed(bed, blocked, view, [{ layer: 'streets', height: 'above' }])).toThrow(/no column "above"/);
  });

  it('compares two runs feature by feature, and refuses runs that differ in more than the scenario', () => {
    const s = store();
    s.transaction('wall', [{ kind: 'addLayer', layer: barriers }, { kind: 'removeFeatures', layer: 'houses', ids: ['B'] }]);
    const base = s.view();
    const scenario = s.view('wall');
    const linkA = buildLink({ view: base, packageGrid: GRID, factor: 1, blocked: blockedOf(base), solids: [solidsOf(base)] });
    const linkB = buildLink({ view: scenario, packageGrid: GRID, factor: 1, blocked: blockedOf(scenario), solids: [solidsOf(scenario)] });
    const field = (value: number, time: number): ReachedFields => ({
      arrivalDepth: 0.1,
      largest: createGridField(GRID, new Float32Array(96).fill(value)),
      arrival: createGridField(GRID, new Float32Array(96).fill(time)),
    });
    const record = (scenarioOf: { id: string; version: number } | null, runId: string): RunRecord => ({
      solver: 'reference', package: { siteId: 'made-up', inputsSha256: 'p' }, inputsSha256: 'i', scenario: scenarioOf, grid: GRID,
      stabiliserDepth: 10, depthCap: 10, arrivalDepth: 0.1, runId, identity: runId, stamp: { runId, steps: 10, time: 7 },
    });
    const a = readResults(linkA, field(0.5, 20), record(null, 'a'), { underWaterDepth: 0.3 });
    const b = readResults(linkB, field(0.52, -1), record({ id: 'wall', version: 1 }, 'b'), { underWaterDepth: 0.3 });
    const comparison = compareTables(a, b);
    expect(comparison.onlyA.map((r) => r.id)).toEqual(['B']);
    expect(comparison.onlyB.map((r) => r.id)).toEqual(['W1']);
    const s1 = comparison.both.find((entry) => entry.id === 'S1');
    expect(s1?.reached).toBe('a only');
    expect(s1?.largestDepthChange).toBeCloseTo(0.02, 6);
    expect(s1?.overNoise).toBe(false);
    const later = { ...b, run: { ...b.run, stamp: { ...b.run.stamp, time: 8 } } };
    expect(() => compareTables(a, later)).toThrow(/the time they were read at/);
    expect(() => compareTables(a, { ...b, run: { ...b.run, depthCap: 12 } })).toThrow(/depth cap/);
    // A removed building is not read in its view.
    expect(b.features.some((result) => result.id === 'B')).toBe(false);
  });

  it('finds the cells of a line that runs through a cell corner without a piece of zero length', () => {
    const into = new Map<number, number>();
    const { inside, outside } = lineCells(GRID, Float64Array.of(0.5, 7.5, 2.5, 5.5), into);
    expect(inside).toBeCloseTo(Math.hypot(2, 2), 12);
    expect(outside).toBe(0);
    expect([...into.keys()].sort((x, y) => x - y)).toEqual([cell(0, 0), cell(1, 1), cell(2, 2)]);
  });
});
