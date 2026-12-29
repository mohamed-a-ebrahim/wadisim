// The geometry of solids: for each solid (a building part, on the first site),
// walls and a roof from its footprint rings (holes included), from its base
// height to its top height (docs/ARCHITECTURE.md sections 3.3 and 8.1;
// docs/adr/008-site-package-version-1.md). Pure functions, tested in Node without
// a renderer.
//
// Nothing here names a layer or a column: the layer and the column names are
// arguments. Scene positions come from the kernel's `toLocalArray`; this file
// never subtracts an origin or flips an axis.
//
// There is no floor. Every vertex carries the index of the feature its solid
// belongs to: the row of the relation's target when the solids have one (the
// building of a solid), or the solid's own row. Picking and state are per feature.

import { toLocalArray } from '../../kernel/frame/index';
import type { SpatialFrame } from '../../kernel/frame/index';
import { numberColumn } from '../../kernel/store/index';
import type { Geometry, Layer } from '../../kernel/store/index';
import { triangulatePolygon } from './triangulate';
import type { Triangulation } from './triangulate';

/** The names of the columns of the solids layer that the geometry reads. */
export interface SolidColumns {
  /** Height of the base of the solid, on the frame's vertical datum. */
  readonly base: string;
  /** Height of the top of the solid. */
  readonly top: string;
  /**
   * The number column with the row of the solid's feature in the feature layer:
   * the column of a relation. Absent: the solid is its own feature.
   */
  readonly feature?: string;
}

export interface SolidsGeometry {
  /** Scene coordinates, x y z per vertex. */
  readonly positions: Float32Array;
  readonly indices: Uint32Array;
  /** Per vertex: the index of the feature the vertex belongs to. */
  readonly featureIndex: Uint32Array;
  /** Per vertex: the solid it belongs to (row in the solids layer). */
  readonly vertexSolid: Uint32Array;
  /** Per vertex: which distinct point of the solid's footprint it stands on. */
  readonly vertexPoint: Uint32Array;
  /** Per vertex: 0 at the base height, 1 at the top height. */
  readonly vertexLevel: Uint8Array;
  /** Per solid, plus the total at the end: where its vertices start. */
  readonly solidVertexStart: Uint32Array;
  /** Per solid, plus the total at the end: where its indices start. The roof comes first. */
  readonly solidIndexStart: Uint32Array;
  /** Per solid: how many of its indices are roof triangles. */
  readonly solidRoofIndexCount: Uint32Array;
  /**
   * Solids left out, for any reason: a base or a top is missing, the top is not
   * above the base (a top equal to the base is a valid solid with nothing to
   * draw), the feature is missing, or the solid failed the area check.
   */
  readonly skippedSolids: readonly number[];
  /**
   * The solids among `skippedSolids` that were left out because they failed the
   * area check: the area of the roof triangles differs from the area of the
   * footprint by more than `ROOF_AREA_TOLERANCE_M2`. The triangulation does not
   * promise a correct result on an invalid footprint, so such a solid is not drawn.
   */
  readonly areaCheckFailures: readonly number[];
  /**
   * The largest difference, over the solids that are drawn, between the area of a
   * solid's roof triangles and the area of its footprint, in square metres. Next to
   * 0, and never over `ROOF_AREA_TOLERANCE_M2`.
   */
  readonly largestRoofAreaError: number;
}

/**
 * The area check: the largest difference between the area of a solid's roof
 * triangles and the area of its footprint, in square metres, for the solid to be
 * drawn. A tolerance of the arithmetic, not a value of a site.
 */
export const ROOF_AREA_TOLERANCE_M2 = 1e-6;

/** The rings of a store geometry, as the triangulation takes them. */
export function ringsOf(geometry: Geometry): Float64Array[] {
  const rings: Float64Array[] = [];
  for (let i = 0; i < geometry.partCount; i += 1) rings.push(geometry.part(i));
  return rings;
}

/** Whether the frame's mapping keeps the turning direction (it is a rotation, not a mirror). */
export function keepsOrientation(frame: SpatialFrame): boolean {
  const { e, n, h } = frame.origin;
  const o = frame.toLocal(e, n, h);
  const de = frame.toLocal(e + 1, n, h);
  const dn = frame.toLocal(e, n + 1, h);
  const dh = frame.toLocal(e, n, h + 1);
  const a = [de.x - o.x, de.y - o.y, de.z - o.z] as const;
  const b = [dn.x - o.x, dn.y - o.y, dn.z - o.z] as const;
  const c = [dh.x - o.x, dh.y - o.y, dh.z - o.z] as const;
  const determinant =
    a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
  return determinant > 0;
}

interface SolidPlan {
  readonly solid: number;
  readonly triangulation: Triangulation;
  /** Wall edges as pairs of point indices, each walked with the solid on its left. */
  readonly edges: number[];
  readonly base: number;
  readonly top: number;
  readonly featureRow: number;
}

/**
 * Builds the merged geometry of every solid of the layer.
 *
 * Per solid: a roof at the top height, triangulated from the footprint, and one
 * quad per footprint edge from the base to the top. Walls have their own vertices,
 * so wall and roof normals are not blended.
 */
export function buildSolidsGeometry(frame: SpatialFrame, solids: Layer, columns: SolidColumns): SolidsGeometry {
  const base = numberColumn(solids, columns.base).values;
  const top = numberColumn(solids, columns.top).values;
  // Without a relation every solid is its own feature.
  const feature = columns.feature === undefined ? null : numberColumn(solids, columns.feature).values;

  // First pass: triangulate, and count.
  const plans: SolidPlan[] = [];
  const skippedSolids: number[] = [];
  const areaCheckFailures: number[] = [];
  let vertexTotal = 0;
  let indexTotal = 0;
  let largestRoofAreaError = 0;
  for (let solid = 0; solid < solids.count; solid += 1) {
    const hBase = base[solid] as number;
    const hTop = top[solid] as number;
    const featureRow = feature === null ? solid : (feature[solid] as number);
    if (!(hTop > hBase) || !Number.isInteger(featureRow) || featureRow < 0) {
      skippedSolids.push(solid);
      continue;
    }
    const triangulation = triangulatePolygon(ringsOf(solids.geometryAt(solid)));
    // A NaN fails too: the comparison is written so that only a small number passes.
    if (!(triangulation.areaError <= ROOF_AREA_TOLERANCE_M2)) {
      skippedSolids.push(solid);
      areaCheckFailures.push(solid);
      continue;
    }
    largestRoofAreaError = Math.max(largestRoofAreaError, triangulation.areaError);
    const { points, ringStarts, ringTurns } = triangulation;
    const edges: number[] = [];
    for (let r = 0; r < ringTurns.length; r += 1) {
      const first = ringStarts[r] as number;
      const count = (ringStarts[r + 1] as number) - first;
      // The solid is on the left of an outer ring walked counter-clockwise, and of
      // a hole walked clockwise.
      const forward = (r === 0) === ((ringTurns[r] as number) > 0);
      for (let i = 0; i < count; i += 1) {
        const a = first + i;
        const b = first + ((i + 1) % count);
        if (points[2 * a] === points[2 * b] && points[2 * a + 1] === points[2 * b + 1]) continue;
        if (forward) edges.push(a, b);
        else edges.push(b, a);
      }
    }
    plans.push({ solid, triangulation, edges, base: hBase, top: hTop, featureRow });
    vertexTotal += points.length / 2 + 2 * edges.length;
    indexTotal += triangulation.triangles.length + 3 * edges.length;
  }

  const positions = new Float32Array(3 * vertexTotal);
  const indices = new Uint32Array(indexTotal);
  const featureIndex = new Uint32Array(vertexTotal);
  const vertexSolid = new Uint32Array(vertexTotal);
  const vertexPoint = new Uint32Array(vertexTotal);
  const vertexLevel = new Uint8Array(vertexTotal);
  const solidVertexStart = new Uint32Array(solids.count + 1);
  const solidIndexStart = new Uint32Array(solids.count + 1);
  const solidRoofIndexCount = new Uint32Array(solids.count);

  // A triangle that is counter-clockwise in (E, N) faces up after the mapping when
  // the mapping keeps orientation. That is read from the frame, not assumed.
  const keeps = keepsOrientation(frame);

  let vertex = 0;
  let index = 0;
  let planAt = 0;
  for (let solid = 0; solid < solids.count; solid += 1) {
    solidVertexStart[solid] = vertex;
    solidIndexStart[solid] = index;
    const plan = plans[planAt];
    if (plan === undefined || plan.solid !== solid) continue;
    planAt += 1;
    const { triangulation, edges } = plan;
    const { points, triangles } = triangulation;
    const pointCount = points.length / 2;

    // Roof: one vertex per distinct footprint point, at the top height.
    toLocalArray(frame, points, plan.top, positions, 3 * vertex);
    for (let i = 0; i < pointCount; i += 1) {
      vertexPoint[vertex + i] = i;
      vertexLevel[vertex + i] = 1;
    }
    for (let i = 0; i < triangles.length; i += 3) {
      const a = vertex + (triangles[i] as number);
      const b = vertex + (triangles[i + 1] as number);
      const c = vertex + (triangles[i + 2] as number);
      indices[index] = a;
      indices[index + 1] = keeps ? b : c;
      indices[index + 2] = keeps ? c : b;
      index += 3;
    }
    solidRoofIndexCount[solid] = triangles.length;
    const roofStart = vertex;
    vertex += pointCount;

    // Walls: four vertices per edge, base a, base b, top b, top a.
    const edgeCount = edges.length / 2;
    const en = new Float64Array(8 * edgeCount);
    const heights = new Float64Array(4 * edgeCount);
    for (let k = 0; k < edgeCount; k += 1) {
      const a = edges[2 * k] as number;
      const b = edges[2 * k + 1] as number;
      const ae = points[2 * a] as number;
      const an = points[2 * a + 1] as number;
      const be = points[2 * b] as number;
      const bn = points[2 * b + 1] as number;
      en.set([ae, an, be, bn, be, bn, ae, an], 8 * k);
      heights.set([plan.base, plan.base, plan.top, plan.top], 4 * k);
      const v = vertex + 4 * k;
      vertexPoint[v] = a;
      vertexPoint[v + 1] = b;
      vertexPoint[v + 2] = b;
      vertexPoint[v + 3] = a;
      vertexLevel[v + 2] = 1;
      vertexLevel[v + 3] = 1;
      // Seen from outside with up at the top, base a, base b, top b runs
      // counter-clockwise when the solid is on the left of a to b.
      const second = keeps ? v + 1 : v + 2;
      const third = keeps ? v + 2 : v + 1;
      indices[index] = v;
      indices[index + 1] = second;
      indices[index + 2] = third;
      indices[index + 3] = v;
      indices[index + 4] = keeps ? v + 2 : v + 3;
      indices[index + 5] = keeps ? v + 3 : v + 2;
      index += 6;
    }
    toLocalArray(frame, en, heights, positions, 3 * vertex);
    vertex += 4 * edgeCount;

    for (let v = roofStart; v < vertex; v += 1) {
      featureIndex[v] = plan.featureRow;
      vertexSolid[v] = solid;
    }
  }
  solidVertexStart[solids.count] = vertex;
  solidIndexStart[solids.count] = index;

  return {
    positions,
    indices,
    featureIndex,
    vertexSolid,
    vertexPoint,
    vertexLevel,
    solidVertexStart,
    solidIndexStart,
    solidRoofIndexCount,
    skippedSolids,
    areaCheckFailures,
    largestRoofAreaError,
  };
}

/**
 * A point inside the footprint: the centroid of the largest triangle of its
 * triangulation. Returns null for a footprint with no area.
 */
export function interiorPoint(geometry: Geometry): { e: number; n: number } | null {
  const { points, triangles } = triangulatePolygon(ringsOf(geometry));
  let best = -1;
  let bestArea = 0;
  for (let i = 0; i < triangles.length; i += 3) {
    const a = triangles[i] as number;
    const b = triangles[i + 1] as number;
    const c = triangles[i + 2] as number;
    const area = Math.abs(
      ((points[2 * b] as number) - (points[2 * a] as number)) * ((points[2 * c + 1] as number) - (points[2 * a + 1] as number)) -
        ((points[2 * b + 1] as number) - (points[2 * a + 1] as number)) * ((points[2 * c] as number) - (points[2 * a] as number)),
    );
    if (area > bestArea) {
      bestArea = area;
      best = i;
    }
  }
  if (best < 0) return null;
  const a = triangles[best] as number;
  const b = triangles[best + 1] as number;
  const c = triangles[best + 2] as number;
  return {
    e: ((points[2 * a] as number) + (points[2 * b] as number) + (points[2 * c] as number)) / 3,
    n: ((points[2 * a + 1] as number) + (points[2 * b + 1] as number) + (points[2 * c + 1] as number)) / 3,
  };
}
