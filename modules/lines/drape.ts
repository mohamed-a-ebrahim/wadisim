// The geometry of draped lines (ADR-013, ruling 4 of the brief of step 5
// session 1): a `lines` layer as ribbons of a width lying on a ground field.
//
// Every line is cut into pieces no longer than a step (the ground's cell size
// by default), so that it follows the ground between its own points. At every
// point the ribbon has a left and a right vertex, half the width either side
// of the line, each at the ground's height under it, bilinear between the
// field's cell centres and lifted a little. Where the line bends, the two
// sides are mitred, held to twice the half-width. Every vertex carries its
// feature's index, so a pick returns the feature by identity. Plain arrays in
// scene coordinates through the frame: no renderer here.

import { toLocalArray } from '../../kernel/frame/index';
import type { GridField, SpatialFrame } from '../../kernel/frame/index';
import type { Layer } from '../../kernel/store/index';

export interface DrapeOptions {
  /** Metres across. */
  readonly width: number;
  /** Metres above the ground. */
  readonly lift: number;
  /** The longest piece of a line between two of its points, in metres; the ground's cell size by default. */
  readonly step?: number;
}

export interface RibbonGeometry {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly indices: Uint32Array;
  readonly featureIndex: Uint32Array;
  /** Features with no piece of length above 0: not drawn. */
  readonly skipped: readonly number[];
}

/**
 * The ground's height at a point: bilinear between the centres of the four
 * cells round it. A point beyond the outer cell centres takes the edge's value.
 */
export function groundBilinear(ground: GridField<Float32Array>, e: number, n: number): number {
  const { westE, northN, cellSize, nx, ny } = ground.grid;
  const fx = Math.min(nx - 1, Math.max(0, (e - westE) / cellSize - 0.5));
  const fy = Math.min(ny - 1, Math.max(0, (northN - n) / cellSize - 0.5));
  const c0 = Math.min(nx - 2, Math.floor(fx));
  const r0 = Math.min(ny - 2, Math.floor(fy));
  if (nx < 2 || ny < 2) return ground.values[0] as number;
  const tx = fx - c0;
  const ty = fy - r0;
  const v = ground.values;
  const at = (r: number, c: number): number => v[r * nx + c] as number;
  const top = at(r0, c0) * (1 - tx) + at(r0, c0 + 1) * tx;
  const bottom = at(r0 + 1, c0) * (1 - tx) + at(r0 + 1, c0 + 1) * tx;
  return top * (1 - ty) + bottom * ty;
}

/** A polyline's points cut into pieces no longer than `step`, the original points kept. */
export function densify(coords: ArrayLike<number>, step: number): number[] {
  const out: number[] = [];
  for (let p = 0; p + 1 < coords.length; p += 2) {
    const e1 = coords[p] as number;
    const n1 = coords[p + 1] as number;
    if (out.length === 0) out.push(e1, n1);
    if (p + 3 >= coords.length) break;
    const e2 = coords[p + 2] as number;
    const n2 = coords[p + 3] as number;
    const length = Math.hypot(e2 - e1, n2 - n1);
    if (!(length > 0)) continue;
    const pieces = Math.max(1, Math.ceil(length / step));
    for (let k = 1; k <= pieces; k += 1) out.push(e1 + ((e2 - e1) * k) / pieces, n1 + ((n2 - n1) * k) / pieces);
  }
  return out;
}

/** The ribbons of a lines layer, in scene coordinates through the frame. */
export function buildRibbons(frame: SpatialFrame, layer: Layer, ground: GridField<Float32Array>, options: DrapeOptions): RibbonGeometry {
  if (!(options.width > 0)) throw new Error('lines: a ribbon needs a width above 0');
  const step = options.step ?? ground.grid.cellSize;
  if (!(step > 0)) throw new Error('lines: the step must be above 0');
  const half = options.width / 2;
  const en: number[] = [];
  const h: number[] = [];
  const indices: number[] = [];
  const featureIndex: number[] = [];
  const skipped: number[] = [];
  for (let feature = 0; feature < layer.count; feature += 1) {
    const geometry = layer.geometryAt(feature);
    let pieces = 0;
    for (let part = 0; part < geometry.partCount; part += 1) {
      const points = densify(geometry.part(part), step);
      const count = points.length / 2;
      if (count < 2) continue;
      // The unit direction of each piece.
      const dirs: [number, number][] = [];
      for (let k = 0; k + 1 < count; k += 1) {
        const de = (points[2 * k + 2] as number) - (points[2 * k] as number);
        const dn = (points[2 * k + 3] as number) - (points[2 * k + 1] as number);
        const length = Math.hypot(de, dn);
        dirs.push([de / length, dn / length]);
      }
      const first = en.length / 2;
      for (let k = 0; k < count; k += 1) {
        const before = dirs[Math.max(0, k - 1)] as [number, number];
        const after = dirs[Math.min(dirs.length - 1, k)] as [number, number];
        // The left of each piece, a quarter turn anticlockwise; at a bend, their mean, mitred.
        let le = -(before[1] + after[1]);
        let ln = before[0] + after[0];
        const length = Math.hypot(le, ln);
        if (length < 1e-9) {
          le = -after[1];
          ln = after[0];
        } else {
          le /= length;
          ln /= length;
        }
        const cos = le * -after[1] + ln * after[0];
        const reach = half / Math.max(0.5, cos);
        const e = points[2 * k] as number;
        const n = points[2 * k + 1] as number;
        for (const side of [1, -1]) {
          const pe = e + side * le * reach;
          const pn = n + side * ln * reach;
          en.push(pe, pn);
          h.push(groundBilinear(ground, pe, pn) + options.lift);
          featureIndex.push(feature);
        }
      }
      for (let k = 0; k + 1 < count; k += 1) {
        const left = first + 2 * k;
        const right = left + 1;
        // Anticlockwise seen from above: left, right, next right; left, next right, next left.
        indices.push(left, right, right + 2, left, right + 2, left + 2);
        pieces += 1;
      }
    }
    if (pieces === 0) skipped.push(feature);
  }
  const vertices = h.length;
  const positions = new Float32Array(3 * vertices);
  toLocalArray(frame, Float64Array.from(en), Float64Array.from(h), positions);
  // Every vertex's normal is the frame's up, in the scene.
  const { e, n, h: h0 } = frame.origin;
  const a = frame.toLocal(e, n, h0);
  const b = frame.toLocal(e, n, h0 + 1);
  const up = [b.x - a.x, b.y - a.y, b.z - a.z] as const;
  const normals = new Float32Array(3 * vertices);
  for (let v = 0; v < vertices; v += 1) normals.set(up, 3 * v);
  return { positions, normals, indices: Uint32Array.from(indices), featureIndex: Uint32Array.from(featureIndex), skipped };
}
