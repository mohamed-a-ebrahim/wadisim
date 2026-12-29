// The mesh of a height grid, in chunks (docs/ARCHITECTURE.md section 8.3). Pure
// functions, tested in Node: no renderer here.
//
// Vertices sit at the cell centres of the grid, so a grid of nx x ny cells has
// nx x ny vertices and (nx - 1) x (ny - 1) quads. A chunk is a rectangle of
// vertices. Neighbouring chunks both hold the vertices on their common edge, with
// identical positions and normals, so there are no cracks and no seams in the
// lighting.
//
// Scene positions come from the kernel's grid bulk function. This file never
// subtracts an origin or flips an axis; the directions it needs (up) come from the
// frame.

import { gridToLocalArray } from '../../kernel/frame/index';
import type { GridSpec, GridWindow, SpatialFrame } from '../../kernel/frame/index';

/**
 * Splits the vertices of a grid into chunks of at most `maxQuads` quads per side.
 * Each window is a rectangle of vertices; neighbours share one row or column.
 */
export function chunkWindows(grid: GridSpec, maxQuads: number): GridWindow[] {
  if (!Number.isInteger(maxQuads) || maxQuads < 1) {
    throw new Error(`terrain mesh: maxQuads must be a positive integer, got ${maxQuads}`);
  }
  const split = (vertices: number): [number, number][] => {
    const quads = vertices - 1;
    if (quads < 1) return [];
    const pieces = Math.ceil(quads / maxQuads);
    const ranges: [number, number][] = [];
    for (let i = 0; i < pieces; i += 1) {
      const first = Math.floor((i * quads) / pieces);
      const end = Math.floor(((i + 1) * quads) / pieces);
      ranges.push([first, end - first + 1]); // first vertex, number of vertices
    }
    return ranges;
  };
  const windows: GridWindow[] = [];
  for (const [row0, rows] of split(grid.ny)) {
    for (const [col0, cols] of split(grid.nx)) windows.push({ row0, col0, rows, cols });
  }
  return windows;
}

export interface TerrainChunk {
  readonly window: GridWindow;
  /** x, y, z per vertex, row by row of the window. */
  readonly positions: Float32Array;
  /** Unit normals per vertex, pointing up. */
  readonly normals: Float32Array;
  /** Two triangles per quad, facing up. */
  readonly indices: Uint32Array;
}

/** The scene direction of "up" for a frame, as a unit vector. */
export function upDirection(frame: SpatialFrame): [number, number, number] {
  const { e, n, h } = frame.origin;
  const a = frame.toLocal(e, n, h);
  const b = frame.toLocal(e, n, h + 1);
  const x = b.x - a.x;
  const y = b.y - a.y;
  const z = b.z - a.z;
  const length = Math.hypot(x, y, z);
  return [x / length, y / length, z / length];
}

/**
 * Builds one chunk: positions through the kernel's grid bulk function, normals from
 * the positions of the neighbouring vertices of the whole grid (so both chunks at
 * a common edge get the same normal), and indices.
 */
export function buildChunk(
  frame: SpatialFrame,
  grid: GridSpec,
  heights: Float32Array | Float64Array,
  window: GridWindow,
): TerrainChunk {
  const { row0, col0, rows, cols } = window;
  if (rows < 2 || cols < 2) throw new Error('terrain mesh: a chunk needs at least 2 x 2 vertices');

  // The window grown by one vertex on every side, where the grid has one.
  const extRow0 = Math.max(0, row0 - 1);
  const extCol0 = Math.max(0, col0 - 1);
  const extRows = Math.min(grid.ny, row0 + rows + 1) - extRow0;
  const extCols = Math.min(grid.nx, col0 + cols + 1) - extCol0;
  const ext = new Float32Array(3 * extRows * extCols);
  gridToLocalArray(frame, grid, heights, ext, { row0: extRow0, col0: extCol0, rows: extRows, cols: extCols });

  const positions = new Float32Array(3 * rows * cols);
  const normals = new Float32Array(3 * rows * cols);
  const [upX, upY, upZ] = upDirection(frame);
  const at = (r: number, c: number): number => 3 * ((r - extRow0) * extCols + (c - extCol0));
  const lastRow = grid.ny - 1;
  const lastCol = grid.nx - 1;

  let o = 0;
  for (let r = row0; r < row0 + rows; r += 1) {
    for (let c = col0; c < col0 + cols; c += 1, o += 3) {
      const here = at(r, c);
      positions[o] = ext[here] as number;
      positions[o + 1] = ext[here + 1] as number;
      positions[o + 2] = ext[here + 2] as number;

      // Differences across the two neighbours, one-sided at the edge of the grid.
      const west = at(r, c > 0 ? c - 1 : c);
      const east = at(r, c < lastCol ? c + 1 : c);
      const north = at(r > 0 ? r - 1 : r, c);
      const south = at(r < lastRow ? r + 1 : r, c);
      const ax = (ext[east] as number) - (ext[west] as number);
      const ay = (ext[east + 1] as number) - (ext[west + 1] as number);
      const az = (ext[east + 2] as number) - (ext[west + 2] as number);
      const bx = (ext[south] as number) - (ext[north] as number);
      const by = (ext[south + 1] as number) - (ext[north + 1] as number);
      const bz = (ext[south + 2] as number) - (ext[north + 2] as number);
      let nx = ay * bz - az * by;
      let ny = az * bx - ax * bz;
      let nz = ax * by - ay * bx;
      if (nx * upX + ny * upY + nz * upZ < 0) {
        nx = -nx;
        ny = -ny;
        nz = -nz;
      }
      const length = Math.hypot(nx, ny, nz);
      if (length > 0) {
        normals[o] = nx / length;
        normals[o + 1] = ny / length;
        normals[o + 2] = nz / length;
      } else {
        normals[o] = upX;
        normals[o + 1] = upY;
        normals[o + 2] = upZ;
      }
    }
  }

  // Which winding faces up is read from the first quad, not assumed.
  const p = (vertex: number, k: number): number => positions[3 * vertex + k] as number;
  const faceUp = (a: number, b: number, c: number): boolean => {
    const ux = p(b, 0) - p(a, 0);
    const uy = p(b, 1) - p(a, 1);
    const uz = p(b, 2) - p(a, 2);
    const vx = p(c, 0) - p(a, 0);
    const vy = p(c, 1) - p(a, 1);
    const vz = p(c, 2) - p(a, 2);
    return (uy * vz - uz * vy) * upX + (uz * vx - ux * vz) * upY + (ux * vy - uy * vx) * upZ > 0;
  };
  const rowFirst = faceUp(0, cols, cols + 1); // a, the vertex below it, the one diagonally across

  const indices = new Uint32Array(6 * (rows - 1) * (cols - 1));
  let i = 0;
  for (let r = 0; r < rows - 1; r += 1) {
    for (let c = 0; c < cols - 1; c += 1, i += 6) {
      const a = r * cols + c;
      const b = a + 1;
      const d = a + cols;
      const e = d + 1;
      if (rowFirst) {
        indices[i] = a;
        indices[i + 1] = d;
        indices[i + 2] = e;
        indices[i + 3] = a;
        indices[i + 4] = e;
        indices[i + 5] = b;
      } else {
        indices[i] = a;
        indices[i + 1] = e;
        indices[i + 2] = d;
        indices[i + 3] = a;
        indices[i + 4] = b;
        indices[i + 5] = e;
      }
    }
  }
  return { window, positions, normals, indices };
}

/**
 * A colour per vertex of a chunk from the class shares of its cells: the mix of
 * the class colours by share. `shares` is the output of `blockClassShares` for the
 * same grid, and `classColors` holds linear r, g, b per class.
 */
export function chunkClassColors(
  grid: GridSpec,
  shares: Float32Array,
  classColors: readonly (readonly [number, number, number])[],
  window: GridWindow,
): Float32Array {
  const classCount = classColors.length;
  if (shares.length !== grid.nx * grid.ny * classCount) {
    throw new Error('terrain mesh: the class shares do not match the grid and the number of class colours');
  }
  const colors = new Float32Array(3 * window.rows * window.cols);
  let o = 0;
  for (let r = window.row0; r < window.row0 + window.rows; r += 1) {
    for (let c = window.col0; c < window.col0 + window.cols; c += 1, o += 3) {
      const at = (r * grid.nx + c) * classCount;
      let red = 0;
      let green = 0;
      let blue = 0;
      for (let k = 0; k < classCount; k += 1) {
        const share = shares[at + k] as number;
        const color = classColors[k] as readonly [number, number, number];
        red += share * color[0];
        green += share * color[1];
        blue += share * color[2];
      }
      colors[o] = red;
      colors[o + 1] = green;
      colors[o + 2] = blue;
    }
  }
  return colors;
}
