// What the adapter draws of a site, decided from the store and the package's
// declarations alone: the drawn solids and the barriers' walls. Plain functions
// on the kernel, tested in Node; nothing here knows Giro3D (ADR-015).
//
// Nothing names a layer, a column or a value of a site: the app gives the
// declarations, from what the package and a scenario declare (hard rule 14).

import { cellCentreE, cellCentreN } from '../../kernel/frame/index';
import type { GridField, GridSpec } from '../../kernel/frame/index';
import { numberColumn, polygonsOf } from '../../kernel/store/index';
import type { FeatureId, StoreView } from '../../kernel/store/index';

/** A solids declaration (ADR-008), with the layer its solids belong to. The package's own satisfies it once the app adds `featureLayer`. */
export interface SolidsDeclaration {
  /** The polygon layer whose features are the solids. */
  readonly layer: string;
  /** Its number columns: the base and the top of a solid, on the frame's vertical datum. */
  readonly base: string;
  readonly top: string;
  /** The relation column whose value is the row of the solid's feature. Absent: the solid is its own feature. */
  readonly feature?: string;
  /** The layer a pick on these solids refers to: the relation's target, or the solids layer itself. */
  readonly featureLayer: string;
}

/** One polygon of a drawn solid: its rings in frame coordinates, its feature's row and the solid's row. */
export interface DrawnSolid {
  readonly rings: Float64Array[];
  readonly feature: number;
  readonly solid: number;
}

/** The drawn solids of one declaration. It has the shape the query's link and the flood's blocked cells take. */
export interface SolidsOfView {
  readonly featureLayer: string;
  readonly drawn: readonly DrawnSolid[];
}

/**
 * The solids drawn in a view: those with a base and a top, a top above the
 * base, a feature that resolves, and both the solid and its feature present
 * in the view. What is drawn is what blocks the flood (architecture 7.2), so
 * the app gives these to the flood and to the query as they are.
 *
 * The frozen `solids` module also leaves out a solid whose roof fails its
 * triangulation's area check; the engine triangulates for itself, so that
 * check is not the adapter's (experiment 026 counts what it leaves out).
 */
export function drawnSolids(view: StoreView, declarations: readonly SolidsDeclaration[]): SolidsOfView[] {
  return declarations.map((declaration) => {
    const solids = view.layer(declaration.layer);
    const features = view.layer(declaration.featureLayer);
    const base = numberColumn(solids, declaration.base).values;
    const top = numberColumn(solids, declaration.top).values;
    const featureOf = declaration.feature === undefined ? null : numberColumn(solids, declaration.feature).values;
    const drawn: DrawnSolid[] = [];
    for (let solid = 0; solid < solids.count; solid += 1) {
      const b = base[solid] as number;
      const t = top[solid] as number;
      if (!(t > b)) continue; // NaN, a flat solid and an inverted one are not drawn
      const feature = featureOf === null ? solid : (featureOf[solid] as number);
      if (!Number.isInteger(feature) || feature < 0 || feature >= features.count) continue;
      if (!solids.present(solid) || !features.present(feature)) continue;
      for (const rings of polygonsOf(solids.geometryAt(solid))) drawn.push({ rings, feature, solid });
    }
    return { featureLayer: declaration.featureLayer, drawn };
  });
}

/** A scenario's barriers: a lines layer and its number column of a height above the ground (ADR-012). */
export interface WallsDeclaration {
  readonly layer: string;
  readonly height: string;
}

/** Walls as plain arrays, at an origin of their own (ADR-015, section 5). */
export interface WallsGeometry {
  /** Float64 frame coordinates of the origin the positions are offsets from. */
  readonly origin: { readonly e: number; readonly n: number; readonly h: number };
  /** x east, y north, z up, from the origin, per vertex. */
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly indices: Uint32Array;
  /** Per triangle-vertex range: the feature each wall is. */
  readonly walls: readonly { readonly id: FeatureId; readonly firstIndex: number; readonly indexCount: number }[];
  /** Features not drawn: a height missing or not above 0, or no segment of length above 0. */
  readonly skipped: readonly FeatureId[];
}

/** The height of the ground's cell that holds the point, or of the nearest cell (the frozen walls' rule). */
export function groundAt(ground: GridField<Float32Array>, e: number, n: number): number {
  const { grid } = ground;
  const col = Math.min(grid.nx - 1, Math.max(0, Math.floor((e - grid.westE) / grid.cellSize)));
  const row = Math.min(grid.ny - 1, Math.max(0, Math.floor((grid.northN - n) / grid.cellSize)));
  return ground.values[row * grid.nx + col] as number;
}

/**
 * Every segment of every present line as a box of `width` along it, standing
 * on the ground under its two ends and reaching `foot` under it, up to the
 * line's height above the ground: the frozen walls' thick form (ADR-013),
 * built in the engine's axes.
 */
export function wallsGeometry(view: StoreView, declaration: WallsDeclaration, ground: GridField<Float32Array>, width: number, foot: number): WallsGeometry {
  const layer = view.layer(declaration.layer);
  const heights = numberColumn(layer, declaration.height).values;
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const walls: { id: FeatureId; firstIndex: number; indexCount: number }[] = [];
  const skipped: FeatureId[] = [];
  let origin: { e: number; n: number; h: number } | null = null;
  const half = width / 2;
  for (let feature = 0; feature < layer.count; feature += 1) {
    if (!layer.present(feature)) continue;
    const id = layer.idAt(feature);
    const height = heights[feature] as number;
    if (!(height > 0)) {
      skipped.push(id);
      continue;
    }
    const firstIndex = indices.length;
    const geometry = layer.geometryAt(feature);
    for (let part = 0; part < geometry.partCount; part += 1) {
      const coords = geometry.part(part);
      for (let k = 0; k + 3 < coords.length; k += 2) {
        const e1 = coords[k] as number;
        const n1 = coords[k + 1] as number;
        const e2 = coords[k + 2] as number;
        const n2 = coords[k + 3] as number;
        const length = Math.hypot(e2 - e1, n2 - n1);
        if (!(length > 0)) continue;
        const g1 = groundAt(ground, e1, n1);
        const g2 = groundAt(ground, e2, n2);
        origin ??= { e: e1, n: n1, h: g1 };
        // Unit along the segment, and to its left.
        const ue = (e2 - e1) / length;
        const un = (n2 - n1) / length;
        const le = -un * half;
        const ln = ue * half;
        const corner = (e: number, n: number, h: number): [number, number, number] => [e - origin!.e, n - origin!.n, h - origin!.h];
        // 0 L1, 1 R1, 2 R2, 3 L2 at the foot; 4 to 7 the same at the top.
        const base = [g1, g1, g2, g2];
        const plan: [number, number][] = [
          [e1 + le, n1 + ln],
          [e1 - le, n1 - ln],
          [e2 - le, n2 - ln],
          [e2 + le, n2 + ln],
        ];
        const at = (k8: number) => {
          const [e, n] = plan[k8 % 4] as [number, number];
          const g = base[k8 % 4] as number;
          return corner(e, n, k8 < 4 ? g - foot : g + height);
        };
        // Faces wound outward: left side, right side, top, start end, finish end.
        const faces: [number[], [number, number, number]][] = [
          [[0, 3, 7, 4], [-un, ue, 0]],
          [[1, 5, 6, 2], [un, -ue, 0]],
          [[4, 7, 6, 5], [0, 0, 1]],
          [[0, 4, 5, 1], [-ue, -un, 0]],
          [[3, 2, 6, 7], [ue, un, 0]],
        ];
        for (const [quad, normal] of faces) {
          const start = positions.length / 3;
          for (const k8 of quad) {
            positions.push(...at(k8));
            normals.push(...normal);
          }
          indices.push(start, start + 1, start + 2, start, start + 2, start + 3);
        }
      }
    }
    const indexCount = indices.length - firstIndex;
    if (indexCount === 0) skipped.push(id);
    else walls.push({ id, firstIndex, indexCount });
  }
  return {
    origin: origin ?? { e: 0, n: 0, h: 0 },
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    indices: new Uint32Array(indices),
    walls,
    skipped,
  };
}

/**
 * The water's mesh: one vertex at the centre of every cell of the simulation
 * grid, on its own cell's bed, at the grid's north-west corner as origin
 * (x east, y north, z up). The cell centres come from the kernel's grid
 * functions in Float64; only the offset is stored in Float32.
 */
export function waterGeometry(bed: GridField<Float32Array>): { origin: { e: number; n: number }; positions: Float32Array; cellIndex: Uint32Array; indices: Uint32Array } {
  const grid: GridSpec = bed.grid;
  const { nx, ny } = grid;
  const origin = { e: grid.westE, n: grid.northN };
  const positions = new Float32Array(nx * ny * 3);
  const cellIndex = new Uint32Array(nx * ny);
  for (let row = 0; row < ny; row += 1) {
    const n = cellCentreN(grid, row) - origin.n;
    for (let col = 0; col < nx; col += 1) {
      const k = row * nx + col;
      positions[3 * k] = cellCentreE(grid, col) - origin.e;
      positions[3 * k + 1] = n;
      positions[3 * k + 2] = bed.values[k] as number;
      cellIndex[k] = k;
    }
  }
  const indices = new Uint32Array((nx - 1) * (ny - 1) * 6);
  let m = 0;
  for (let row = 0; row < ny - 1; row += 1) {
    for (let col = 0; col < nx - 1; col += 1) {
      const a = row * nx + col;
      indices.set([a, a + nx, a + 1, a + 1, a + nx, a + nx + 1], m);
      m += 6;
    }
  }
  return { origin, positions, cellIndex, indices };
}
