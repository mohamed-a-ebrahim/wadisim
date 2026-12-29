// The raster convention of docs/ARCHITECTURE.md section 3.1, as pure functions.
//
// One convention for every raster of a site package and every simulation grid:
// - A grid is defined by the outer edge of its north-west corner (westE, northN),
//   cellSize, nx and ny.
// - Row 0 is the northernmost row; rows increase southward. Column 0 is the
//   westernmost column; columns increase eastward. Storage is row-major.
// - A value belongs to the whole cell. Cell (r, c) covers E from westE + c * cellSize
//   to westE + (c + 1) * cellSize, and N from northN - (r + 1) * cellSize to
//   northN - r * cellSize.
//
// A cell owns its west and north edges and not its east and south edges, so every
// point belongs to at most one cell, and a point on the east or south edge of the
// grid is outside it.
//
// All coordinates here are frame coordinates in Float64. How a grid lands in the
// scene is in ADR-001: columns along +X, rows along +Z.

import type { FrameBbox } from './frame';

export interface GridSpec {
  readonly westE: number; // outer edge of the north-west corner,
  readonly northN: number; // frame coordinates
  readonly cellSize: number;
  readonly nx: number;
  readonly ny: number;
}

/** The typed arrays a grid field may hold. */
export type GridValues = Float32Array | Uint8Array;

/**
 * A grid with one value per cell, row-major: the value of cell (r, c) is
 * `values[r * nx + c]`. Terrain heights, the terrain mask and simulation fields
 * all have this shape.
 */
export interface GridField<A extends GridValues = GridValues> {
  readonly grid: GridSpec;
  readonly values: A;
}

/** Builds a grid description. Throws an error naming the field when it is not usable. */
export function createGridSpec(spec: GridSpec): GridSpec {
  for (const field of ['westE', 'northN', 'cellSize'] as const) {
    if (typeof spec[field] !== 'number' || !Number.isFinite(spec[field])) {
      throw new Error(`grid: ${field} must be a finite number, got ${String(spec[field])}`);
    }
  }
  if (!(spec.cellSize > 0)) throw new Error(`grid: cellSize must be positive, got ${spec.cellSize}`);
  for (const field of ['nx', 'ny'] as const) {
    if (!Number.isInteger(spec[field]) || spec[field] < 1) {
      throw new Error(`grid: ${field} must be a positive integer, got ${String(spec[field])}`);
    }
  }
  return Object.freeze({
    westE: spec.westE,
    northN: spec.northN,
    cellSize: spec.cellSize,
    nx: spec.nx,
    ny: spec.ny,
  });
}

/** Builds a field. Throws when the array does not hold exactly one value per cell. */
export function createGridField<A extends GridValues>(grid: GridSpec, values: A): GridField<A> {
  if (values.length !== grid.nx * grid.ny) {
    throw new Error(
      `grid field: ${values.length} values for a grid of ${grid.nx} x ${grid.ny} = ` +
        `${grid.nx * grid.ny} cells`,
    );
  }
  return Object.freeze({ grid, values });
}

/** Number of cells. */
export function cellCount(grid: GridSpec): number {
  return grid.nx * grid.ny;
}

/** The outer extent of the grid. */
export function gridBounds(grid: GridSpec): FrameBbox {
  return {
    minE: grid.westE,
    minN: grid.northN - grid.ny * grid.cellSize,
    maxE: grid.westE + grid.nx * grid.cellSize,
    maxN: grid.northN,
  };
}

function requireCell(grid: GridSpec, row: number, col: number): void {
  if (!Number.isInteger(row) || row < 0 || row >= grid.ny) {
    throw new RangeError(`grid: row ${row} is outside 0 to ${grid.ny - 1}`);
  }
  if (!Number.isInteger(col) || col < 0 || col >= grid.nx) {
    throw new RangeError(`grid: column ${col} is outside 0 to ${grid.nx - 1}`);
  }
}

/** Position of cell (row, col) in row-major storage. */
export function cellIndex(grid: GridSpec, row: number, col: number): number {
  requireCell(grid, row, col);
  return row * grid.nx + col;
}

/** E of the centre of column `col`. Not range-checked, for use in loops. */
export function cellCentreE(grid: GridSpec, col: number): number {
  return grid.westE + (col + 0.5) * grid.cellSize;
}

/** N of the centre of row `row`. Not range-checked, for use in loops. */
export function cellCentreN(grid: GridSpec, row: number): number {
  return grid.northN - (row + 0.5) * grid.cellSize;
}

/** The centre of cell (row, col). */
export function cellCentre(grid: GridSpec, row: number, col: number): { e: number; n: number } {
  requireCell(grid, row, col);
  return { e: cellCentreE(grid, col), n: cellCentreN(grid, row) };
}

/** The extent of cell (row, col). The cell owns its west and north edges. */
export function cellBounds(grid: GridSpec, row: number, col: number): FrameBbox {
  requireCell(grid, row, col);
  return {
    minE: grid.westE + col * grid.cellSize,
    minN: grid.northN - (row + 1) * grid.cellSize,
    maxE: grid.westE + (col + 1) * grid.cellSize,
    maxN: grid.northN - row * grid.cellSize,
  };
}

/** The column containing E, or -1 when E is outside the grid. */
export function columnAt(grid: GridSpec, e: number): number {
  const col = Math.floor((e - grid.westE) / grid.cellSize);
  return col >= 0 && col < grid.nx ? col : -1;
}

/** The row containing N, or -1 when N is outside the grid. */
export function rowAt(grid: GridSpec, n: number): number {
  const row = Math.floor((grid.northN - n) / grid.cellSize);
  return row >= 0 && row < grid.ny ? row : -1;
}

/** The cell containing the point, or null when the point is outside the grid. */
export function cellAt(grid: GridSpec, e: number, n: number): { row: number; col: number } | null {
  const col = columnAt(grid, e);
  const row = rowAt(grid, n);
  return col < 0 || row < 0 ? null : { row, col };
}

/** Row-major position of the cell containing the point, or -1 when it is outside. */
export function cellIndexAt(grid: GridSpec, e: number, n: number): number {
  const col = columnAt(grid, e);
  const row = rowAt(grid, n);
  return col < 0 || row < 0 ? -1 : row * grid.nx + col;
}

/** Whether the point is inside the grid. The east and south edges are outside. */
export function isInsideGrid(grid: GridSpec, e: number, n: number): boolean {
  return columnAt(grid, e) >= 0 && rowAt(grid, n) >= 0;
}

/**
 * Visits every cell of the grid whose centre lies inside a polygon (ADR-011,
 * section 4, option B): the rule of where a footprint stands on a grid, which
 * the flood's blocked cells and the query's link from cells to features both
 * use, so that the two agree to the cell.
 *
 * `rings` is one polygon: its outer ring first, then its holes, each E and N
 * interleaved in frame coordinates; a ring may repeat its first point at the
 * end. A centre inside a hole is outside. A centre exactly on an edge counts as
 * the scan decides: the edge's lower end is in and its upper end is out, as
 * usual. `visit` gets the row-major index of each cell; a cell may be visited
 * more than once when the rings cross themselves.
 *
 * The scan is the one `modules/flood/blocked.ts` used since step 3, moved here
 * line for line (the flood's mask is checked unchanged to the last cell on both
 * sites, experiment 019).
 */
export function polygonCells(grid: GridSpec, rings: readonly Float64Array[], visit: (cell: number) => void): void {
  const { nx, ny } = grid;
  let minN = Number.POSITIVE_INFINITY;
  let maxN = Number.NEGATIVE_INFINITY;
  for (const ring of rings) {
    for (let p = 1; p < ring.length; p += 2) {
      const n = ring[p] as number;
      if (n < minN) minN = n;
      if (n > maxN) maxN = n;
    }
  }
  if (!(maxN >= minN)) return;
  const crossings: number[] = [];
  // Rows whose centre lies between the polygon's lowest and highest N.
  const firstRow = Math.max(0, Math.ceil((grid.northN - maxN) / grid.cellSize - 0.5));
  const lastRow = Math.min(ny - 1, Math.floor((grid.northN - minN) / grid.cellSize - 0.5));
  for (let row = firstRow; row <= lastRow; row += 1) {
    const n = cellCentreN(grid, row);
    crossings.length = 0;
    for (const ring of rings) {
      const points = ring.length / 2;
      for (let a = 0; a < points; a += 1) {
        const b = (a + 1) % points;
        const n1 = ring[2 * a + 1] as number;
        const n2 = ring[2 * b + 1] as number;
        // The edge crosses the line when one end is at or below it and the other above.
        if (n1 <= n === n2 <= n) continue;
        const e1 = ring[2 * a] as number;
        const e2 = ring[2 * b] as number;
        crossings.push(e1 + ((n - n1) / (n2 - n1)) * (e2 - e1));
      }
    }
    crossings.sort((x, y) => x - y);
    for (let k = 0; k + 1 < crossings.length; k += 2) {
      const from = crossings[k] as number;
      const to = crossings[k + 1] as number;
      // Columns whose centre lies from `from` up to, and not on, `to`.
      const firstCol = Math.max(0, Math.ceil((from - grid.westE) / grid.cellSize - 0.5));
      const lastCol = Math.min(nx - 1, Math.ceil((to - grid.westE) / grid.cellSize - 0.5) - 1);
      for (let col = firstCol; col <= lastCol; col += 1) {
        if (cellCentreE(grid, col) >= from && cellCentreE(grid, col) < to) visit(row * nx + col);
      }
    }
  }
}

function requireFactor(grid: GridSpec, factor: number): void {
  if (!Number.isInteger(factor) || factor < 1) {
    throw new Error(`grid: the factor must be a positive integer, got ${factor}`);
  }
  if (grid.nx % factor !== 0 || grid.ny % factor !== 0) {
    throw new Error(`grid: the factor ${factor} does not divide a grid of ${grid.nx} x ${grid.ny} cells`);
  }
}

/**
 * The grid that is `factor` times coarser: the same corner, cells `factor`
 * times larger (ADR-001 amendment 2). The factor is a whole number that divides
 * both dimensions.
 */
export function coarseGrid(grid: GridSpec, factor: number): GridSpec {
  requireFactor(grid, factor);
  return createGridSpec({
    westE: grid.westE,
    northN: grid.northN,
    cellSize: grid.cellSize * factor,
    nx: grid.nx / factor,
    ny: grid.ny / factor,
  });
}

/**
 * The block mean of a field (ADR-001 amendment 2). Each coarse cell is the mean
 * of its factor x factor fine cells, summed in Float64 and stored as Float32,
 * so "a value belongs to the whole cell" stays true on the coarse grid. With a
 * factor of 1 the values are the same numbers in a new array.
 */
export function blockMean(field: GridField<Float32Array>, factor: number): GridField<Float32Array> {
  const coarse = coarseGrid(field.grid, factor);
  const { nx } = field.grid;
  const source = field.values;
  const values = new Float32Array(coarse.nx * coarse.ny);
  const cells = factor * factor;
  for (let r = 0; r < coarse.ny; r += 1) {
    for (let c = 0; c < coarse.nx; c += 1) {
      let sum = 0;
      for (let dr = 0; dr < factor; dr += 1) {
        const base = (r * factor + dr) * nx + c * factor;
        for (let dc = 0; dc < factor; dc += 1) sum += source[base + dc] as number;
      }
      values[r * coarse.nx + c] = sum / cells;
    }
  }
  return createGridField(coarse, values);
}
