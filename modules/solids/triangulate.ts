// Triangulation of a polygon with holes. A pure function, tested in Node.
//
// The triangles come from `earcut` (docs: node_modules/earcut/README.md of the
// pinned version, "API": `earcut(vertices[, holes, dimensions = 2])`). Until step
// 2b session 2 this file held the lab's own ear clipping, which joined each hole to
// the outer ring by a bridge. On the second site it failed on 9 of 342 footprints
// with holes, all of them valid polygons, and by direction's ruling it was replaced
// and not patched (experiments/007-second-site/REPORT.md).
//
// Input rings are closed (the first point is repeated at the end), the outer ring
// first and then the holes, as the store hands them out. Ring direction is not
// assumed: it is measured and reported, and earcut handles either direction.
//
// earcut does not promise a correct result on every input. So every triangulation
// carries its own check: `areaError`, the difference between the area of the
// triangles and the area of the polygon.

import earcut from 'earcut';

export interface Triangulation {
  /**
   * x, y of every distinct ring point: the outer ring first, then each hole, in
   * the order of the input and without the closing points.
   */
  readonly points: Float64Array;
  /** Where each ring starts in `points`, counted in points, plus the total at the end. */
  readonly ringStarts: Uint32Array;
  /** For each ring: +1 when its points run counter-clockwise in (x, y), -1 when clockwise. */
  readonly ringTurns: Int8Array;
  /** Triples of indices into `points`. Every triangle is counter-clockwise in (x, y). */
  readonly triangles: Uint32Array;
  /**
   * The area of the triangles minus the area of the polygon (the outer ring less
   * its holes), as an absolute value in the units of the input squared. Next to 0
   * for a valid polygon; anything else means the triangles do not cover it.
   */
  readonly areaError: number;
}

/** Twice the signed area of triangle a, b, c: positive when counter-clockwise. */
function cross(points: Float64Array, a: number, b: number, c: number): number {
  const ax = points[2 * a] as number;
  const ay = points[2 * a + 1] as number;
  return (
    ((points[2 * b] as number) - ax) * ((points[2 * c + 1] as number) - ay) -
    ((points[2 * b + 1] as number) - ay) * ((points[2 * c] as number) - ax)
  );
}

/**
 * Twice the signed area of the ring of points first to end - 1. Coordinates are
 * taken relative to the ring's first point, so large coordinates cost no precision.
 */
function ringArea(points: Float64Array, first: number, end: number): number {
  let sum = 0;
  for (let i = first + 1; i < end - 1; i += 1) sum += cross(points, first, i, i + 1);
  return sum;
}

/**
 * Triangulates a polygon given as closed rings of interleaved x, y: the outer ring
 * first, then the holes.
 */
export function triangulatePolygon(rings: readonly Float64Array[]): Triangulation {
  if (rings.length < 1) throw new Error('triangulate: a polygon needs at least one ring');

  // Copy the distinct points of every ring, dropping the closing point.
  const counts = rings.map((ring) => {
    if (ring.length % 2 !== 0) throw new Error('triangulate: a ring holds x, y pairs');
    const n = ring.length / 2;
    const closed = n >= 2 && ring[0] === ring[2 * n - 2] && ring[1] === ring[2 * n - 1];
    return closed ? n - 1 : n;
  });
  const total = counts.reduce((sum, n) => sum + n, 0);
  const points = new Float64Array(2 * total);
  const ringStarts = new Uint32Array(rings.length + 1);
  const ringTurns = new Int8Array(rings.length);
  const areas = new Float64Array(rings.length); // twice the signed area of each ring
  let offset = 0;
  rings.forEach((ring, r) => {
    ringStarts[r] = offset;
    points.set(ring.subarray(0, 2 * (counts[r] as number)), 2 * offset);
    offset += counts[r] as number;
    areas[r] = ringArea(points, ringStarts[r] as number, offset);
    ringTurns[r] = (areas[r] as number) > 0 ? 1 : (areas[r] as number) < 0 ? -1 : 0;
  });
  ringStarts[rings.length] = offset;

  // An outer ring with no area has nothing to triangulate.
  if (ringTurns[0] === 0) {
    return { points, ringStarts, ringTurns, triangles: new Uint32Array(0), areaError: 0 };
  }

  // What earcut is given: the outer ring, then every hole that has an area, as one
  // flat list with the index at which each hole starts. A hole without area is left
  // out (earcut would read a single point as something else). Coordinates are taken
  // relative to the polygon's first point, so large coordinates cost no precision;
  // `original` leads from earcut's indices back to `points`.
  const originX = points[0] as number;
  const originY = points[1] as number;
  const flat: number[] = [];
  const original: number[] = [];
  const holeStarts: number[] = [];
  let expected = Math.abs(areas[0] as number);
  for (let r = 0; r < rings.length; r += 1) {
    if (r > 0) {
      if (ringTurns[r] === 0) continue;
      holeStarts.push(original.length);
      expected -= Math.abs(areas[r] as number);
    }
    for (let i = ringStarts[r] as number; i < (ringStarts[r + 1] as number); i += 1) {
      flat.push((points[2 * i] as number) - originX, (points[2 * i + 1] as number) - originY);
      original.push(i);
    }
  }
  const cut = earcut(flat, holeStarts, 2);

  // Counter-clockwise in (x, y), whatever earcut gives; a triangle without area is
  // left out. The area of what is kept is the check.
  const triangles: number[] = [];
  let covered = 0;
  for (let i = 0; i + 2 < cut.length; i += 3) {
    const a = original[cut[i] as number] as number;
    const b = original[cut[i + 1] as number] as number;
    const c = original[cut[i + 2] as number] as number;
    const turn = cross(points, a, b, c);
    if (turn === 0) continue;
    if (turn > 0) triangles.push(a, b, c);
    else triangles.push(a, c, b);
    covered += Math.abs(turn);
  }
  return { points, ringStarts, ringTurns, triangles: Uint32Array.from(triangles), areaError: Math.abs(covered - expected) / 2 };
}

/** The summed area of the triangles of a triangulation, in the units of the input squared. */
export function triangulationArea(triangulation: Triangulation): number {
  const { points, triangles } = triangulation;
  let sum = 0;
  for (let i = 0; i < triangles.length; i += 3) {
    sum += Math.abs(cross(points, triangles[i] as number, triangles[i + 1] as number, triangles[i + 2] as number));
  }
  return sum / 2;
}

/**
 * The area of a polygon from its rings: the outer ring minus the holes. Computed
 * relative to each ring's first point, so large coordinates cost no precision.
 */
export function polygonArea(rings: readonly Float64Array[]): number {
  let area = 0;
  rings.forEach((ring, r) => {
    let sum = 0;
    const n = ring.length / 2;
    for (let i = 1; i < n - 1; i += 1) sum += cross(ring, 0, i, i + 1);
    area += r === 0 ? Math.abs(sum) / 2 : -Math.abs(sum) / 2;
  });
  return area;
}
