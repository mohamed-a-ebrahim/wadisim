// Tests of the terrain's pure functions: the render grid and the chunk meshes.
// They run in Node, without a renderer.

import { describe, expect, it } from 'vitest';
import { cellCentreE, cellCentreN, coarseGrid, createFrame, createGridField, createGridSpec } from '../../kernel/frame/index';
import type { GridSpec, SpatialFrame } from '../../kernel/frame/index';
import { buildChunk, chunkClassColors, chunkWindows, upDirection } from './mesh';
import { blockClassShares, renderFactorFor } from './render-grid';

function sequence(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

const frame: SpatialFrame = createFrame({
  horizontalCrs: 'EPSG:32633',
  verticalDatum: 'EPSG:5773',
  origin: { e: 500020, n: 4000010, h: 100 },
  bbox: { minE: 500000, minN: 4000000, maxE: 500040, maxN: 4000020 },
});

describe('renderFactorFor', () => {
  // The two numbers of ADR-008, part 2.
  const budget = { targetCellSize: 1, maxTriangles: 2_500_000 };
  const grid = (cellSize: number, nx: number, ny = nx) => createGridSpec({ westE: 0, northN: 0, cellSize, nx, ny });

  it('gives factor 2 for a 0.5 m grid of 2000 cells a side: 1 m cells, 1,996,002 triangles', () => {
    expect(renderFactorFor(grid(0.5, 2000), budget)).toEqual({ factor: 2, cellSize: 1, triangles: 1_996_002, withinBudget: true });
  });

  it('gives factor 1 for grids that are already at the target or coarser', () => {
    expect(renderFactorFor(grid(1, 1000), budget)).toEqual({ factor: 1, cellSize: 1, triangles: 1_996_002, withinBudget: true });
    expect(renderFactorFor(grid(5, 200), budget)).toEqual({ factor: 1, cellSize: 5, triangles: 79_202, withinBudget: true });
  });

  it('lets the triangle budget push the factor past the target cell size', () => {
    // 2 x 2 km at 0.5 m: factor 2 would be 7,992,002 triangles.
    expect(renderFactorFor(grid(0.5, 4000), budget)).toEqual({ factor: 4, cellSize: 2, triangles: 1_996_002, withinBudget: true });
    // 1.1 km at 0.5 m fits at factor 2 with the budget of 2,500,000.
    expect(renderFactorFor(grid(0.5, 2200), budget).factor).toBe(2);
    expect(renderFactorFor(grid(0.5, 2200), { ...budget, maxTriangles: 2_000_000 }).factor).toBe(4);
  });

  it('only takes a factor that divides both dimensions', () => {
    // 2000 x 1500 at 0.25 m: 1 m needs factor 4, which divides both.
    expect(renderFactorFor(grid(0.25, 2000, 1500), budget).factor).toBe(4);
    // 1000 x 750 at 0.4 m: factor 3 does not divide 1000, so the next common divisor, 5.
    expect(renderFactorFor(grid(0.4, 1000, 750), budget)).toEqual({ factor: 5, cellSize: 2, triangles: 2 * 199 * 149, withinBudget: true });
  });

  it('is exact where a decimal cell size times the factor should equal the target', () => {
    expect(renderFactorFor(grid(0.1, 1000), budget).factor).toBe(10);
  });

  it('says so when no common divisor meets both conditions, and gives the largest', () => {
    // 1999 and 2001 share only 1; 0.5 m cells are under the target.
    expect(renderFactorFor(grid(0.5, 1999, 2001), budget)).toEqual({
      factor: 1, cellSize: 0.5, triangles: 2 * 1998 * 2000, withinBudget: false,
    });
  });

  it('the factor it gives is one coarseGrid accepts', () => {
    for (const g of [grid(0.5, 2000), grid(1, 1000), grid(0.25, 2000, 1500), grid(0.4, 1000, 750)]) {
      expect(() => coarseGrid(g, renderFactorFor(g, budget).factor)).not.toThrow();
    }
  });

  it('refuses a budget that is not positive', () => {
    expect(() => renderFactorFor(grid(1, 10), { targetCellSize: 0, maxTriangles: 10 })).toThrow();
  });
});

describe('blockClassShares', () => {
  const grid = createGridSpec({ westE: 0, northN: 2, cellSize: 1, nx: 4, ny: 2 });
  const mask = createGridField(grid, Uint8Array.from([0, 0, 1, 2, 0, 0, 2, 2]));

  it('gives the share of each class per coarse cell', () => {
    expect(Array.from(blockClassShares(mask, 2, 3))).toEqual([1, 0, 0, 0, 0.25, 0.75]);
    expect(Array.from(blockClassShares(mask, 1, 3)).slice(0, 9)).toEqual([1, 0, 0, 1, 0, 0, 0, 1, 0]);
  });

  it('refuses a class it was not told about', () => {
    expect(() => blockClassShares(mask, 2, 2)).toThrow(/class 2/);
  });
});

describe('chunkWindows', () => {
  const grid = (nx: number, ny: number): GridSpec => createGridSpec({ westE: 0, northN: 0, cellSize: 1, nx, ny });

  it('covers every quad exactly once, and neighbours share one row or column of vertices', () => {
    for (const [nx, ny, maxQuads] of [
      [10, 7, 4],
      [2000, 2000, 125],
      [250, 250, 125],
      [5, 5, 100],
      [2, 2, 1],
      [9, 3, 2],
    ] as const) {
      const windows = chunkWindows(grid(nx, ny), maxQuads);
      const seen = new Uint8Array((nx - 1) * (ny - 1));
      for (const w of windows) {
        expect(w.rows - 1).toBeLessThanOrEqual(maxQuads);
        expect(w.cols - 1).toBeLessThanOrEqual(maxQuads);
        expect(w.rows).toBeGreaterThanOrEqual(2);
        expect(w.cols).toBeGreaterThanOrEqual(2);
        for (let r = w.row0; r < w.row0 + w.rows - 1; r += 1) {
          for (let c = w.col0; c < w.col0 + w.cols - 1; c += 1) {
            const index = r * (nx - 1) + c;
            seen[index] = (seen[index] as number) + 1;
          }
        }
      }
      expect(seen.every((count) => count === 1)).toBe(true);
    }
  });

  it('gives the expected number of chunks', () => {
    expect(chunkWindows(grid(2000, 2000), 125)).toHaveLength(256);
    expect(chunkWindows(grid(1000, 1000), 125)).toHaveLength(64);
    expect(chunkWindows(grid(500, 500), 125)).toHaveLength(16);
    expect(chunkWindows(grid(250, 250), 125)).toHaveLength(4);
    expect(chunkWindows(grid(1, 5), 4)).toHaveLength(0); // one column of cells has no surface
  });
});

describe('buildChunk', () => {
  const grid = createGridSpec({ westE: 500000, northN: 4000020, cellSize: 2, nx: 20, ny: 10 });
  const random = sequence(5);
  const heights = Float32Array.from({ length: grid.nx * grid.ny }, () => 140 + 12 * random());
  const windows = chunkWindows(grid, 6);
  const chunks = windows.map((window) => buildChunk(frame, grid, heights, window));
  const up = upDirection(frame);

  it('puts a vertex at every cell centre of its window, at the cell height', () => {
    for (const chunk of chunks) {
      const { row0, col0, rows, cols } = chunk.window;
      expect(chunk.positions.length).toBe(3 * rows * cols);
      for (let r = 0; r < rows; r += 1) {
        for (let c = 0; c < cols; c += 1) {
          const at = 3 * (r * cols + c);
          const world = frame.toWorld(
            chunk.positions[at] as number,
            chunk.positions[at + 1] as number,
            chunk.positions[at + 2] as number,
          );
          expect(world.e).toBeCloseTo(cellCentreE(grid, col0 + c), 4);
          expect(world.n).toBeCloseTo(cellCentreN(grid, row0 + r), 4);
          expect(world.h).toBeCloseTo(heights[(row0 + r) * grid.nx + col0 + c] as number, 4);
        }
      }
    }
  });

  it('gives neighbouring chunks identical positions and normals on their common edge: no cracks, no seams', () => {
    const byCell = new Map<number, { position: number[]; normal: number[] }>();
    let shared = 0;
    for (const chunk of chunks) {
      const { row0, col0, rows, cols } = chunk.window;
      for (let r = 0; r < rows; r += 1) {
        for (let c = 0; c < cols; c += 1) {
          const at = 3 * (r * cols + c);
          const key = (row0 + r) * grid.nx + col0 + c;
          const position = Array.from(chunk.positions.subarray(at, at + 3));
          const normal = Array.from(chunk.normals.subarray(at, at + 3));
          const earlier = byCell.get(key);
          if (earlier) {
            shared += 1;
            expect(position).toEqual(earlier.position);
            expect(normal).toEqual(earlier.normal);
          } else {
            byCell.set(key, { position, normal });
          }
        }
      }
    }
    expect(byCell.size).toBe(grid.nx * grid.ny); // every vertex of the grid is in some chunk
    expect(shared).toBeGreaterThan(0);
  });

  it('has two triangles per quad, all facing up', () => {
    for (const chunk of chunks) {
      const { rows, cols } = chunk.window;
      expect(chunk.indices.length).toBe(6 * (rows - 1) * (cols - 1));
      const p = (v: number): [number, number, number] => [
        chunk.positions[3 * v] as number,
        chunk.positions[3 * v + 1] as number,
        chunk.positions[3 * v + 2] as number,
      ];
      for (let i = 0; i < chunk.indices.length; i += 3) {
        const a = p(chunk.indices[i] as number);
        const b = p(chunk.indices[i + 1] as number);
        const c = p(chunk.indices[i + 2] as number);
        const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as const;
        const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]] as const;
        const normal = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]] as const;
        expect(normal[0] * up[0] + normal[1] * up[1] + normal[2] * up[2]).toBeGreaterThan(0);
      }
    }
  });

  it('gives unit normals that point up', () => {
    for (const chunk of chunks) {
      for (let i = 0; i < chunk.normals.length; i += 3) {
        const n = [chunk.normals[i] as number, chunk.normals[i + 1] as number, chunk.normals[i + 2] as number] as const;
        expect(Math.hypot(n[0], n[1], n[2])).toBeCloseTo(1, 5);
        expect(n[0] * up[0] + n[1] * up[1] + n[2] * up[2]).toBeGreaterThan(0);
      }
    }
  });

  it('gives the exact normal of a plane, edges of the grid included', () => {
    // Height rises 0.5 m per metre east and falls 0.25 m per metre north.
    const plane = Float64Array.from({ length: grid.nx * grid.ny }, (_, i) => {
      const e = cellCentreE(grid, i % grid.nx);
      const n = cellCentreN(grid, Math.floor(i / grid.nx));
      return 150 + 0.5 * (e - 500020) - 0.25 * (n - 4000010);
    });
    // The surface is h = a*E + b*N + c, so its normal in (E, N, H) is (-a, -b, 1).
    const a = frame.toLocal(0, 0, 0);
    const b = frame.toLocal(-0.5, 0.25, 1);
    const expected = [b.x - a.x, b.y - a.y, b.z - a.z];
    const length = Math.hypot(expected[0] as number, expected[1] as number, expected[2] as number);
    for (const window of chunkWindows(grid, 7)) {
      const chunk = buildChunk(frame, grid, plane, window);
      for (let i = 0; i < chunk.normals.length; i += 3) {
        for (let k = 0; k < 3; k += 1) {
          expect(chunk.normals[i + k] as number).toBeCloseTo((expected[k] as number) / length, 4);
        }
      }
    }
  });
});

describe('chunkClassColors', () => {
  it('mixes the class colours by share, per vertex', () => {
    const grid = createGridSpec({ westE: 0, northN: 2, cellSize: 1, nx: 2, ny: 2 });
    const shares = Float32Array.from([1, 0, 0, 0, 1, 0, 0, 0, 1, 0.5, 0.5, 0]);
    const colors = chunkClassColors(
      grid,
      shares,
      [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ],
      { row0: 0, col0: 0, rows: 2, cols: 2 },
    );
    expect(Array.from(colors)).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1, 0.5, 0.5, 0]);
  });
});
