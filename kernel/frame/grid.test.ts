// Tests of the raster convention (docs/ARCHITECTURE.md section 3.1) and of how a
// grid lands in the scene (ADR-001, section 2).

import { describe, expect, it } from 'vitest';
import {
  blockMean,
  cellAt,
  cellBounds,
  cellCentre,
  cellCentreE,
  cellCentreN,
  cellCount,
  cellIndex,
  cellIndexAt,
  coarseGrid,
  columnAt,
  createFrame,
  createGridField,
  createGridSpec,
  gridBounds,
  gridToLocalArray,
  isInsideGrid,
  polygonCells,
  rowAt,
  toLocalArray,
} from './index';

// The terrain grid of the pilot site.
const PILOT = createGridSpec({ westE: 185800, northN: 320000, cellSize: 0.5, nx: 2000, ny: 2000 });

function sequence(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

describe('createGridSpec', () => {
  it('rejects a description it cannot use, naming the field', () => {
    const good = { westE: 0, northN: 0, cellSize: 1, nx: 2, ny: 2 };
    expect(() => createGridSpec({ ...good, westE: Number.NaN })).toThrow(/westE/);
    expect(() => createGridSpec({ ...good, cellSize: 0 })).toThrow(/cellSize/);
    expect(() => createGridSpec({ ...good, cellSize: -1 })).toThrow(/cellSize/);
    expect(() => createGridSpec({ ...good, nx: 0 })).toThrow(/nx/);
    expect(() => createGridSpec({ ...good, ny: 2.5 })).toThrow(/ny/);
  });

  it('is frozen', () => {
    expect(Object.isFrozen(PILOT)).toBe(true);
  });
});

describe('the grid as a whole', () => {
  it('covers exactly the pilot box', () => {
    expect(gridBounds(PILOT)).toEqual({ minE: 185800, minN: 319000, maxE: 186800, maxN: 320000 });
    expect(cellCount(PILOT)).toBe(4_000_000);
  });

  it('stores row-major', () => {
    expect(cellIndex(PILOT, 0, 0)).toBe(0);
    expect(cellIndex(PILOT, 0, 1999)).toBe(1999);
    expect(cellIndex(PILOT, 1, 0)).toBe(2000);
    expect(cellIndex(PILOT, 1999, 1999)).toBe(3_999_999);
  });

  it('refuses a cell that does not exist', () => {
    expect(() => cellIndex(PILOT, 2000, 0)).toThrow(RangeError);
    expect(() => cellCentre(PILOT, 0, -1)).toThrow(RangeError);
    expect(() => cellBounds(PILOT, 0.5, 0)).toThrow(RangeError);
  });
});

describe('cell (0, 0) is the north-west cell', () => {
  it('has the north-west corner of the grid as its outer corner', () => {
    expect(cellBounds(PILOT, 0, 0)).toEqual({
      minE: 185800,
      minN: 319999.5,
      maxE: 185800.5,
      maxN: 320000,
    });
  });

  it('has its centre half a cell inside', () => {
    expect(cellCentre(PILOT, 0, 0)).toEqual({ e: 185800.25, n: 319999.75 });
  });

  it('rows increase southward and columns increase eastward', () => {
    expect(cellCentre(PILOT, 1, 0).n).toBeLessThan(cellCentre(PILOT, 0, 0).n);
    expect(cellCentre(PILOT, 0, 1).e).toBeGreaterThan(cellCentre(PILOT, 0, 0).e);
    expect(cellCentre(PILOT, 1999, 1999)).toEqual({ e: 186799.75, n: 319000.25 });
  });
});

describe('cell centre and containing cell agree', () => {
  function agrees(row: number, col: number): boolean {
    const centre = cellCentre(PILOT, row, col);
    const found = cellAt(PILOT, centre.e, centre.n);
    return (
      found !== null &&
      found.row === row &&
      found.col === col &&
      cellIndexAt(PILOT, centre.e, centre.n) === cellIndex(PILOT, row, col) &&
      isInsideGrid(PILOT, centre.e, centre.n)
    );
  }

  it('for every corner cell', () => {
    for (const [row, col] of [
      [0, 0],
      [0, 1999],
      [1999, 0],
      [1999, 1999],
    ] as const) {
      expect(agrees(row, col)).toBe(true);
    }
  });

  it('for every cell on the two diagonals and a sample of 20,000 others', () => {
    let disagreements = 0;
    for (let i = 0; i < 2000; i += 1) {
      if (!agrees(i, i)) disagreements += 1;
      if (!agrees(i, 1999 - i)) disagreements += 1;
    }
    const next = sequence(3);
    for (let i = 0; i < 20000; i += 1) {
      if (!agrees(Math.floor(2000 * next()), Math.floor(2000 * next()))) disagreements += 1;
    }
    expect(disagreements).toBe(0);
  });

  it('for every cell of a grid whose cell size is not a binary fraction', () => {
    const grid = createGridSpec({ westE: 1000.1, northN: 2000.7, cellSize: 0.3, nx: 37, ny: 23 });
    let disagreements = 0;
    for (let row = 0; row < grid.ny; row += 1) {
      for (let col = 0; col < grid.nx; col += 1) {
        const found = cellAt(grid, cellCentreE(grid, col), cellCentreN(grid, row));
        if (found === null || found.row !== row || found.col !== col) disagreements += 1;
      }
    }
    expect(disagreements).toBe(0);
  });
});

describe('edges: a cell owns its west and north edges', () => {
  it('a point on the east edge of the box is outside the grid', () => {
    expect(isInsideGrid(PILOT, 186800, 319500)).toBe(false);
    expect(columnAt(PILOT, 186800)).toBe(-1);
    expect(cellAt(PILOT, 186800, 319500)).toBeNull();
    expect(cellIndexAt(PILOT, 186800, 319500)).toBe(-1);
  });

  it('a point on the south edge of the box is outside the grid', () => {
    expect(isInsideGrid(PILOT, 186300, 319000)).toBe(false);
    expect(rowAt(PILOT, 319000)).toBe(-1);
    expect(cellAt(PILOT, 186300, 319000)).toBeNull();
  });

  it('the south-east corner is outside, the north-west corner is in cell (0, 0)', () => {
    expect(isInsideGrid(PILOT, 186800, 319000)).toBe(false);
    expect(cellAt(PILOT, 185800, 320000)).toEqual({ row: 0, col: 0 });
  });

  it('points on the west and north edges are inside', () => {
    expect(cellAt(PILOT, 185800, 319500.1)).toEqual({ row: 999, col: 0 });
    expect(cellAt(PILOT, 186300.1, 320000)).toEqual({ row: 0, col: 1000 });
  });

  it('points beyond any edge are outside', () => {
    expect(isInsideGrid(PILOT, 185799.999, 319500)).toBe(false);
    expect(isInsideGrid(PILOT, 186300, 320000.001)).toBe(false);
    expect(isInsideGrid(PILOT, 186800.001, 319500)).toBe(false);
    expect(isInsideGrid(PILOT, 186300, 318999.999)).toBe(false);
  });

  it('a point on an edge shared by two cells belongs to the eastern or southern one', () => {
    const bounds = cellBounds(PILOT, 10, 20);
    expect(cellAt(PILOT, bounds.maxE, bounds.maxN)).toEqual({ row: 10, col: 21 });
    expect(cellAt(PILOT, bounds.minE, bounds.minN)).toEqual({ row: 11, col: 20 });
    expect(cellAt(PILOT, bounds.minE, bounds.maxN)).toEqual({ row: 10, col: 20 });
  });

  it('just inside the last cell is still the last cell', () => {
    expect(cellAt(PILOT, 186799.999, 319000.001)).toEqual({ row: 1999, col: 1999 });
  });
});

describe('a grid in the scene (ADR-001): columns along +X, rows along +Z', () => {
  const frame = createFrame({
    horizontalCrs: 'EPSG:28992',
    verticalDatum: 'EPSG:5709',
    origin: { e: 186300, n: 319500, h: 0 },
    bbox: { minE: 185800, minN: 319000, maxE: 186800, maxN: 320000 },
  });
  const scene = (row: number, col: number) => {
    const centre = cellCentre(PILOT, row, col);
    return frame.toLocal(centre.e, centre.n, 0);
  };

  it('puts cell (0, 0) at the smallest x and the smallest z', () => {
    expect(scene(0, 0)).toEqual({ x: -499.75, y: 0, z: -499.75 });
    expect(scene(1999, 1999)).toEqual({ x: 499.75, y: 0, z: 499.75 });
  });

  it('one column east is one cell along +X; one row south is one cell along +Z', () => {
    expect(scene(0, 1).x - scene(0, 0).x).toBe(0.5);
    expect(scene(0, 1).z).toBe(scene(0, 0).z);
    expect(scene(1, 0).z - scene(0, 0).z).toBe(0.5);
    expect(scene(1, 0).x).toBe(scene(0, 0).x);
  });
});

describe('createGridField', () => {
  const grid = createGridSpec({ westE: 0, northN: 4, cellSize: 1, nx: 4, ny: 4 });

  it('holds one value per cell, without copying the array', () => {
    const values = new Float32Array(16);
    const field = createGridField(grid, values);
    expect(field.grid).toBe(grid);
    expect(field.values).toBe(values);
    expect(createGridField(grid, new Uint8Array(16)).values).toBeInstanceOf(Uint8Array);
  });

  it('refuses an array of the wrong length', () => {
    expect(() => createGridField(grid, new Float32Array(15))).toThrow(/15 values.*16 cells/);
  });
});

describe('gridToLocalArray: the cell centres of a grid, in bulk (ADR-001 amendment 1)', () => {
  // A grid whose cell size is not a binary fraction, off-centre from the origin.
  const grid = createGridSpec({ westE: 499871.3, northN: 4000212.9, cellSize: 0.3, nx: 37, ny: 23 });
  const frame = createFrame({
    horizontalCrs: 'EPSG:32633',
    verticalDatum: null,
    origin: { e: 499880, n: 4000205, h: 12.5 },
    bbox: { minE: 499000, minN: 3999000, maxE: 501000, maxN: 4001000 },
  });
  const random = sequence(7);
  const heights = Float32Array.from({ length: grid.nx * grid.ny }, () => 40 + 30 * random());

  /** The same cells through toLocalArray, from an array of cell centres. */
  function reference(row0: number, col0: number, rows: number, cols: number): Float32Array {
    const en = new Float64Array(2 * rows * cols);
    const h = new Float64Array(rows * cols);
    let i = 0;
    for (let r = row0; r < row0 + rows; r += 1) {
      for (let c = col0; c < col0 + cols; c += 1, i += 1) {
        en[2 * i] = cellCentreE(grid, c);
        en[2 * i + 1] = cellCentreN(grid, r);
        h[i] = heights[r * grid.nx + c] as number;
      }
    }
    const out = new Float32Array(3 * rows * cols);
    toLocalArray(frame, en, h, out);
    return out;
  }

  it('gives exactly what toLocalArray gives on the cell centres, for the whole grid', () => {
    const out = new Float32Array(3 * grid.nx * grid.ny);
    expect(gridToLocalArray(frame, grid, heights, out)).toBe(grid.nx * grid.ny);
    expect(out).toEqual(reference(0, 0, grid.ny, grid.nx));
  });

  it('gives exactly what toLocalArray gives for a window, row by row of the window', () => {
    const window = { row0: 5, col0: 11, rows: 9, cols: 14 };
    const out = new Float32Array(3 * window.rows * window.cols);
    expect(gridToLocalArray(frame, grid, heights, out, window)).toBe(window.rows * window.cols);
    expect(out).toEqual(reference(window.row0, window.col0, window.rows, window.cols));
  });

  it('a window and the whole grid agree on the cells they share', () => {
    const whole = new Float32Array(3 * grid.nx * grid.ny);
    gridToLocalArray(frame, grid, heights, whole);
    const window = { row0: 22, col0: 30, rows: 1, cols: 7 }; // the last row, up to the last column
    const out = new Float32Array(3 * window.cols);
    gridToLocalArray(frame, grid, heights, out, window);
    const start = 3 * (window.row0 * grid.nx + window.col0);
    expect(out).toEqual(whole.subarray(start, start + 3 * window.cols));
  });

  it('takes Float64 heights too, and writes from an offset without touching what is before it', () => {
    const out = new Float32Array(3 + 3 * 4).fill(-1);
    const window = { row0: 0, col0: 0, rows: 2, cols: 2 };
    gridToLocalArray(frame, grid, Float64Array.from(heights), out, window, 3);
    expect(Array.from(out.subarray(0, 3))).toEqual([-1, -1, -1]);
    expect(out.subarray(3)).toEqual(reference(0, 0, 2, 2));
  });

  it('lands columns along +x and rows along +z, with no flip (ADR-001)', () => {
    const out = new Float32Array(3 * grid.nx * grid.ny);
    gridToLocalArray(frame, grid, heights, out);
    const at = (r: number, c: number, k: number): number => out[3 * (r * grid.nx + c) + k] as number;
    expect(at(0, 1, 0)).toBeGreaterThan(at(0, 0, 0));
    expect(at(1, 0, 2)).toBeGreaterThan(at(0, 0, 2));
    expect(at(0, 1, 2)).toBe(at(0, 0, 2));
    expect(at(1, 0, 0)).toBe(at(0, 0, 0));
  });

  it('refuses inputs that do not fit, saying what is wrong', () => {
    const out = new Float32Array(3 * grid.nx * grid.ny);
    expect(() => gridToLocalArray(frame, grid, new Float32Array(5), out)).toThrow(/5 heights/);
    expect(() => gridToLocalArray(frame, grid, heights, out, { row0: 20, col0: 0, rows: 4, cols: 1 })).toThrow(/does not fit/);
    expect(() => gridToLocalArray(frame, grid, heights, out, { row0: 0, col0: 30, rows: 1, cols: 8 })).toThrow(/does not fit/);
    expect(() => gridToLocalArray(frame, grid, heights, out, { row0: -1, col0: 0, rows: 1, cols: 1 })).toThrow(/row0/);
    expect(() => gridToLocalArray(frame, grid, heights, new Float32Array(10))).toThrow(/out needs/);
    expect(() => gridToLocalArray(frame, grid, heights, out, undefined, 1.5)).toThrow(/outOffset/);
  });

  it('on the pilot grid it agrees with toLocalArray for a chunk at the south-east corner', () => {
    const pilotFrame = createFrame({
      horizontalCrs: 'EPSG:28992',
      verticalDatum: 'EPSG:5709',
      origin: { e: 186300, n: 319500, h: 0 },
      bbox: { minE: 185800, minN: 319000, maxE: 186800, maxN: 320000 },
    });
    const pilotHeights = new Float32Array(PILOT.nx * PILOT.ny);
    const next = sequence(11);
    for (let i = 0; i < pilotHeights.length; i += 1001) pilotHeights[i] = 60 + 90 * next();
    const window = { row0: 1990, col0: 1985, rows: 10, cols: 15 };
    const out = new Float32Array(3 * window.rows * window.cols);
    gridToLocalArray(pilotFrame, PILOT, pilotHeights, out, window);
    const en = new Float64Array(2 * window.rows * window.cols);
    const h = new Float32Array(window.rows * window.cols);
    let i = 0;
    for (let r = window.row0; r < window.row0 + window.rows; r += 1) {
      for (let c = window.col0; c < window.col0 + window.cols; c += 1, i += 1) {
        en[2 * i] = cellCentreE(PILOT, c);
        en[2 * i + 1] = cellCentreN(PILOT, r);
        h[i] = pilotHeights[r * PILOT.nx + c] as number;
      }
    }
    const expected = new Float32Array(out.length);
    toLocalArray(pilotFrame, en, h, expected);
    expect(out).toEqual(expected);
    // The last cell is the south-east cell, centred at (+499.75, +499.75).
    expect(out[out.length - 3]).toBe(499.75);
    expect(out[out.length - 1]).toBe(499.75);
  });
});

// The coarse grid and the block mean (ADR-001 amendment 2). Moved here from the
// terrain module with the functions, when the flood's bed became their second user.
describe('coarseGrid', () => {
  const grid = createGridSpec({ westE: 500000, northN: 4000020, cellSize: 0.5, nx: 80, ny: 40 });

  it('keeps the corner and the extent, with larger cells', () => {
    expect(coarseGrid(grid, 4)).toEqual({ westE: 500000, northN: 4000020, cellSize: 2, nx: 20, ny: 10 });
    expect(coarseGrid(grid, 1)).toEqual(grid);
    const coarse = coarseGrid(grid, 8);
    expect(coarse.nx * coarse.cellSize).toBe(grid.nx * grid.cellSize);
    expect(coarse.ny * coarse.cellSize).toBe(grid.ny * grid.cellSize);
  });

  it('refuses a factor that does not divide the grid, or is not a positive integer', () => {
    expect(() => coarseGrid(grid, 3)).toThrow(/does not divide/);
    expect(() => coarseGrid(grid, 16)).toThrow(/does not divide/); // divides 80, not 40
    expect(() => coarseGrid(grid, 0)).toThrow(/positive integer/);
    expect(() => coarseGrid(grid, 2.5)).toThrow(/positive integer/);
  });
});

describe('blockMean', () => {
  const grid = createGridSpec({ westE: 0, northN: 4, cellSize: 1, nx: 6, ny: 4 });
  // Row 0 is the northernmost row.
  const values = Float32Array.from([
    1, 3, 10, 20, 0, 0,
    5, 7, 30, 40, 0, 4,
    2, 2, 2, 2, 9, 9,
    2, 2, 2, 6, 9, 9,
  ]);
  const field = createGridField(grid, values);

  it('gives the mean of each block, on the coarse grid', () => {
    const coarse = blockMean(field, 2);
    expect(coarse.grid).toEqual({ westE: 0, northN: 4, cellSize: 2, nx: 3, ny: 2 });
    expect(Array.from(coarse.values)).toEqual([4, 25, 1, 2, 3, 9]);
  });

  it('with a factor of 1 gives the same values in a new array', () => {
    const same = blockMean(field, 1);
    expect(same.values).toEqual(values);
    expect(same.values).not.toBe(values);
  });

  it('agrees with a mean computed another way on random data, and keeps the overall mean', () => {
    const big = createGridSpec({ westE: 0, northN: 0, cellSize: 0.5, nx: 48, ny: 32 });
    const random = sequence(3);
    const data = Float32Array.from({ length: big.nx * big.ny }, () => 60 + 90 * random());
    for (const factor of [2, 4, 8, 16]) {
      const coarse = blockMean(createGridField(big, data), factor);
      let worst = 0;
      for (let r = 0; r < coarse.grid.ny; r += 1) {
        for (let c = 0; c < coarse.grid.nx; c += 1) {
          const block: number[] = [];
          for (let i = 0; i < data.length; i += 1) {
            const row = Math.floor(i / big.nx);
            const col = i % big.nx;
            if (Math.floor(row / factor) === r && Math.floor(col / factor) === c) block.push(data[i] as number);
          }
          const mean = block.reduce((sum, v) => sum + v, 0) / block.length;
          worst = Math.max(worst, Math.abs(mean - (coarse.values[r * coarse.grid.nx + c] as number)));
        }
      }
      expect(worst).toBeLessThan(1e-5); // the Float32 rounding of a value near 100
      const meanOf = (a: Float32Array): number => a.reduce((sum, v) => sum + v, 0) / a.length;
      expect(meanOf(coarse.values)).toBeCloseTo(meanOf(data), 4);
    }
  });

  it('refuses a factor that does not divide the grid', () => {
    expect(() => blockMean(field, 4)).toThrow(/does not divide/);
  });
});

describe('polygonCells (ADR-011, option B)', () => {
  const grid = createGridSpec({ westE: 1000, northN: 2000, cellSize: 1, nx: 40, ny: 30 });
  const ring = (points: readonly (readonly [number, number])[]): Float64Array => {
    const out = new Float64Array(2 * (points.length + 1));
    points.forEach(([e, n], k) => {
      out[2 * k] = e;
      out[2 * k + 1] = n;
    });
    out[2 * points.length] = points[0]?.[0] as number;
    out[2 * points.length + 1] = points[0]?.[1] as number;
    return out;
  };
  // Even-odd test of one point against every ring: the plain definition.
  const inside = (rings: readonly Float64Array[], e: number, n: number): boolean => {
    let odd = false;
    for (const r of rings) {
      const points = r.length / 2;
      for (let a = 0; a < points; a += 1) {
        const b = (a + 1) % points;
        const n1 = r[2 * a + 1] as number;
        const n2 = r[2 * b + 1] as number;
        if (n1 <= n === n2 <= n) continue;
        const x = (r[2 * a] as number) + ((n - n1) / (n2 - n1)) * ((r[2 * b] as number) - (r[2 * a] as number));
        if (e < x) odd = !odd;
      }
    }
    return odd;
  };
  const cellsOf = (rings: readonly Float64Array[]): number[] => {
    const seen = new Set<number>();
    polygonCells(grid, rings, (cell) => seen.add(cell));
    return [...seen].sort((a, b) => a - b);
  };
  const bruteForce = (rings: readonly Float64Array[]): number[] => {
    const out: number[] = [];
    for (let r = 0; r < grid.ny; r += 1) for (let c = 0; c < grid.nx; c += 1) if (inside(rings, cellCentreE(grid, c), cellCentreN(grid, r))) out.push(r * grid.nx + c);
    return out;
  };

  it('visits the cells whose centre is inside, and none inside a hole', () => {
    const outer = ring([[1003.2, 1995.1], [1030.7, 1993.4], [1028.1, 1975.2], [1004.9, 1978.8]]);
    const hole = ring([[1010.1, 1990.2], [1015.3, 1990.6], [1014.8, 1985.1], [1010.6, 1985.4]]);
    const got = cellsOf([outer, hole]);
    expect(got).toEqual(bruteForce([outer, hole]));
    expect(got.length).toBeGreaterThan(300);
    expect(got).not.toContain(rowAt(grid, 1988.5) * grid.nx + columnAt(grid, 1012.5));
  });

  it('agrees with the plain test on made-up polygons, some across the grid edge', () => {
    const next = sequence(7);
    for (let k = 0; k < 40; k += 1) {
      const ce = 990 + 60 * next();
      const cn = 1965 + 45 * next();
      const points: [number, number][] = [];
      const corners = 3 + Math.floor(6 * next());
      for (let p = 0; p < corners; p += 1) {
        const angle = (2 * Math.PI * p) / corners;
        const radius = 1 + 12 * next();
        points.push([ce + radius * Math.cos(angle), cn + radius * Math.sin(angle)]);
      }
      const rings = [ring(points)];
      expect(cellsOf(rings)).toEqual(bruteForce(rings));
    }
  });

  it('takes a centre on an edge as the scan decides, and visits nothing for a polygon too small to hold a centre', () => {
    // The west edge runs through the centres of column 2: they are in; the east edge through those of column 5: out.
    const square = ring([[1002.5, 1990], [1005.5, 1990], [1005.5, 1980], [1002.5, 1980]]);
    const cols = new Set(cellsOf([square]).map((cell) => cell % grid.nx));
    expect([...cols].sort()).toEqual([2, 3, 4]);
    expect(cellsOf([ring([[1002.6, 1990.6], [1002.9, 1990.6], [1002.9, 1990.9]])])).toEqual([]);
  });
});
