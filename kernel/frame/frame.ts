// Contract one: the spatial frame (docs/ARCHITECTURE.md section 4, ADR-001).
//
// The frame is the only place that knows how frame coordinates (E, N, H in the
// site's CRS and vertical datum, Float64) become scene coordinates (x, y, z around
// a local origin). No module and no app repeats this mapping:
//
//   scene.x =  E - origin.e        east  is +X
//   scene.y =  H - origin.h        up    is +Y
//   scene.z = -(N - origin.n)      north is -Z

import type { GridSpec } from './grid';

/** A point in scene coordinates, in metres, as Float64 numbers. */
export interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** A point in frame coordinates: E and N in the horizontal CRS, H on the vertical datum. */
export interface WorldPoint {
  readonly e: number;
  readonly n: number;
  readonly h: number;
}

export interface FrameOrigin {
  readonly e: number;
  readonly n: number;
  readonly h: number;
}

export interface FrameBbox {
  readonly minE: number;
  readonly minN: number;
  readonly maxE: number;
  readonly maxN: number;
}

/** The interface of architecture section 4.3, unchanged. */
export interface SpatialFrame {
  readonly horizontalCrs: string; // an identifier such as an EPSG code
  readonly verticalDatum: string | null; // null = unknown; allowed, and declared
  readonly origin: FrameOrigin; // Float64
  readonly bbox: FrameBbox;

  toLocal(e: number, n: number, h: number): Vec3; // Float64 in, local out
  toWorld(x: number, y: number, z: number): WorldPoint;
}

/**
 * What a frame is built from: the fields of the site manifest's `frame` object
 * that the frame needs. An object with more fields is accepted.
 */
export interface FrameSpec {
  readonly horizontalCrs: string;
  readonly verticalDatum: string | null;
  readonly origin: FrameOrigin;
  readonly bbox: FrameBbox;
}

function requireFinite(value: number, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`frame: ${field} must be a finite number, got ${String(value)}`);
  }
  return value;
}

/** Builds a frame. Throws an error naming the field when the description is not usable. */
export function createFrame(spec: FrameSpec): SpatialFrame {
  if (typeof spec.horizontalCrs !== 'string' || spec.horizontalCrs === '') {
    throw new Error('frame: horizontalCrs must be a non-empty string');
  }
  if (spec.verticalDatum !== null && (typeof spec.verticalDatum !== 'string' || spec.verticalDatum === '')) {
    throw new Error('frame: verticalDatum must be a non-empty string, or null when it is unknown');
  }
  const origin: FrameOrigin = Object.freeze({
    e: requireFinite(spec.origin.e, 'origin.e'),
    n: requireFinite(spec.origin.n, 'origin.n'),
    h: requireFinite(spec.origin.h, 'origin.h'),
  });
  const bbox: FrameBbox = Object.freeze({
    minE: requireFinite(spec.bbox.minE, 'bbox.minE'),
    minN: requireFinite(spec.bbox.minN, 'bbox.minN'),
    maxE: requireFinite(spec.bbox.maxE, 'bbox.maxE'),
    maxN: requireFinite(spec.bbox.maxN, 'bbox.maxN'),
  });
  if (!(bbox.minE < bbox.maxE)) throw new Error('frame: bbox.minE must be less than bbox.maxE');
  if (!(bbox.minN < bbox.maxN)) throw new Error('frame: bbox.minN must be less than bbox.maxN');

  const { e: originE, n: originN, h: originH } = origin;
  return Object.freeze({
    horizontalCrs: spec.horizontalCrs,
    verticalDatum: spec.verticalDatum,
    origin,
    bbox,
    toLocal(e: number, n: number, h: number): Vec3 {
      return { x: e - originE, y: h - originH, z: originN - n };
    },
    toWorld(x: number, y: number, z: number): WorldPoint {
      return { e: x + originE, n: originN - z, h: y + originH };
    },
  });
}

/**
 * Bulk conversion from frame coordinates to scene coordinates: Float64 in,
 * Float32 out. This is the one place where a coordinate becomes Float32 (ADR-001).
 *
 * @param en  Interleaved E, N pairs, the layout of the store's geometry.
 * @param h   The height: one number for every point, or one height per point.
 * @param out Receives x, y, z triples, starting at element `outOffset`.
 * @returns   The number of points written.
 *
 * The origin is subtracted in Float64; only the small local result is rounded to
 * Float32, by the assignment into `out`. Nothing is allocated.
 */
export function toLocalArray(
  frame: SpatialFrame,
  en: Float64Array,
  h: number | Float64Array | Float32Array,
  out: Float32Array,
  outOffset = 0,
): number {
  if (en.length % 2 !== 0) {
    throw new Error(`toLocalArray: en holds E, N pairs and must have an even length, got ${en.length}`);
  }
  const count = en.length / 2;
  if (!Number.isInteger(outOffset) || outOffset < 0) {
    throw new Error(`toLocalArray: outOffset must be a non-negative integer, got ${outOffset}`);
  }
  if (out.length < outOffset + 3 * count) {
    throw new Error(
      `toLocalArray: out needs ${outOffset + 3 * count} elements for ${count} points ` +
        `from offset ${outOffset}, and has ${out.length}`,
    );
  }
  const { e: originE, n: originN, h: originH } = frame.origin;
  if (typeof h === 'number') {
    const y = h - originH;
    for (let i = 0, o = outOffset; i < count; i += 1, o += 3) {
      out[o] = (en[2 * i] as number) - originE;
      out[o + 1] = y;
      out[o + 2] = originN - (en[2 * i + 1] as number);
    }
  } else {
    if (h.length !== count) {
      throw new Error(`toLocalArray: h has ${h.length} heights for ${count} points`);
    }
    for (let i = 0, o = outOffset; i < count; i += 1, o += 3) {
      out[o] = (en[2 * i] as number) - originE;
      out[o + 1] = (h[i] as number) - originH;
      out[o + 2] = originN - (en[2 * i + 1] as number);
    }
  }
  return count;
}

/** A rectangle of cells of a grid: `rows` by `cols` cells from cell (row0, col0). */
export interface GridWindow {
  readonly row0: number;
  readonly col0: number;
  readonly rows: number;
  readonly cols: number;
}

/**
 * Bulk conversion of a grid to scene coordinates (ADR-001, amendment 1): writes
 * the scene position of the centre of every cell of a window of the grid, with the
 * cell's own height. Float64 in, Float32 out, like `toLocalArray`, and with the
 * same result as `toLocalArray` on those cell centres. No array of cell centres is
 * built, and nothing is allocated.
 *
 * @param grid    The grid (docs/ARCHITECTURE.md section 3.1).
 * @param heights One height per cell of the whole grid, row-major.
 * @param out     Receives x, y, z triples, row by row of the window, from `outOffset`.
 * @param window  The cells to convert. The whole grid when it is left out.
 * @returns       The number of points written.
 */
export function gridToLocalArray(
  frame: SpatialFrame,
  grid: GridSpec,
  heights: Float32Array | Float64Array,
  out: Float32Array,
  window?: GridWindow,
  outOffset = 0,
): number {
  const { nx, ny, westE, northN, cellSize } = grid;
  if (heights.length !== nx * ny) {
    throw new Error(`gridToLocalArray: ${heights.length} heights for a grid of ${nx} x ${ny} = ${nx * ny} cells`);
  }
  const row0 = window?.row0 ?? 0;
  const col0 = window?.col0 ?? 0;
  const rows = window?.rows ?? ny;
  const cols = window?.cols ?? nx;
  for (const [name, value] of [
    ['row0', row0],
    ['col0', col0],
    ['rows', rows],
    ['cols', cols],
  ] as const) {
    if (!Number.isInteger(value) || value < 0) {
      throw new Error(`gridToLocalArray: window ${name} must be a non-negative integer, got ${value}`);
    }
  }
  if (row0 + rows > ny || col0 + cols > nx) {
    throw new Error(
      `gridToLocalArray: the window of ${rows} x ${cols} cells from (${row0}, ${col0}) ` +
        `does not fit a grid of ${ny} rows and ${nx} columns`,
    );
  }
  if (!Number.isInteger(outOffset) || outOffset < 0) {
    throw new Error(`gridToLocalArray: outOffset must be a non-negative integer, got ${outOffset}`);
  }
  const count = rows * cols;
  if (out.length < outOffset + 3 * count) {
    throw new Error(
      `gridToLocalArray: out needs ${outOffset + 3 * count} elements for ${count} cells ` +
        `from offset ${outOffset}, and has ${out.length}`,
    );
  }
  const { e: originE, n: originN, h: originH } = frame.origin;
  let o = outOffset;
  for (let r = row0; r < row0 + rows; r += 1) {
    // The cell centre is computed as the grid functions compute it, in Float64,
    // and the origin is subtracted before anything is rounded.
    const z = originN - (northN - (r + 0.5) * cellSize);
    const base = r * nx;
    for (let c = col0; c < col0 + cols; c += 1, o += 3) {
      out[o] = westE + (c + 0.5) * cellSize - originE;
      out[o + 1] = (heights[base + c] as number) - originH;
      out[o + 2] = z;
    }
  }
  return count;
}

/**
 * The guard for operations that rely on an absolute height (architecture 4.4).
 * Returns the vertical datum, or throws when the frame declares it unknown.
 * Nothing guesses a datum.
 *
 * @param operation What is asking, for the error message.
 */
export function requireVerticalDatum(frame: SpatialFrame, operation: string): string {
  if (frame.verticalDatum === null) {
    throw new Error(
      `${operation} needs the vertical datum, and this frame declares it unknown ` +
        '(verticalDatum is null). Refusing to guess.',
    );
  }
  return frame.verticalDatum;
}
