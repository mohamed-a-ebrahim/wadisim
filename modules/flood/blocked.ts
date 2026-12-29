// Which cells of a grid a set of polygons blocks (architecture 7.2, ADR-004):
// a cell is blocked when its centre lies inside a polygon (the kernel's rule,
// `polygonCells` in kernel/frame, since step 4 session 2). The polygons are the
// footprints of the solids that are drawn; which those are is the app's to say.
// Pure functions, tested in Node.

import { createGridSpec, polygonCells } from '../../kernel/frame/index';
import type { GridSpec } from '../../kernel/frame/index';

/**
 * One polygon: its outer ring first, then its holes. A ring is E and N
 * interleaved, in frame coordinates, and may repeat its first point at the end.
 */
export type PolygonRings = readonly Float64Array[];

/**
 * 1 for every cell whose centre is inside one of the polygons, else 0. A centre
 * inside a hole is outside. The rule is the kernel's (`polygonCells`, ADR-011
 * option B), which the query's link from cells to features uses too.
 */
export function blockedCells(grid: GridSpec, polygons: Iterable<PolygonRings>): Uint8Array {
  const blocked = new Uint8Array(grid.nx * grid.ny);
  const mark = (cell: number): void => {
    blocked[cell] = 1;
  };
  for (const rings of polygons) polygonCells(grid, rings, mark);
  return blocked;
}

/**
 * Blocked cells on a grid `factor` times coarser: a coarse cell is blocked when
 * at least half of its cells are (ADR-004, section 8).
 */
export function coarsenBlocked(grid: GridSpec, blocked: Uint8Array, factor: number): { grid: GridSpec; blocked: Uint8Array } {
  if (!Number.isInteger(factor) || factor < 1 || grid.nx % factor !== 0 || grid.ny % factor !== 0) {
    throw new Error(`flood: the factor ${String(factor)} does not divide a grid of ${grid.nx} x ${grid.ny} cells`);
  }
  if (blocked.length !== grid.nx * grid.ny) throw new Error('flood: one blocked value per cell is needed');
  const coarse = createGridSpec({
    westE: grid.westE,
    northN: grid.northN,
    cellSize: grid.cellSize * factor,
    nx: grid.nx / factor,
    ny: grid.ny / factor,
  });
  const out = new Uint8Array(coarse.nx * coarse.ny);
  for (let r = 0; r < coarse.ny; r += 1) {
    for (let c = 0; c < coarse.nx; c += 1) {
      let count = 0;
      for (let dr = 0; dr < factor; dr += 1) {
        const base = (r * factor + dr) * grid.nx + c * factor;
        for (let dc = 0; dc < factor; dc += 1) count += blocked[base + dc] === 1 ? 1 : 0;
      }
      if (2 * count >= factor * factor) out[r * coarse.nx + c] = 1;
    }
  }
  return { grid: coarse, blocked: out };
}
