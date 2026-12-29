// Walls: a `lines` layer drawn as thin solids standing on the ground, each line
// a wall of the height its feature gives above the ground (ADR-012, section 4:
// a scenario's barriers, drawn plainly as "thin solids of the barrier's
// height"; how they look is step 5's). A pick returns the line's feature.
//
// The ground under a point is the height of the cell of the given field that
// holds it; a point outside the field takes the nearest cell. With no width a
// wall is every segment as a vertical quad, drawn on both faces so that it is
// seen and picked from either side. With a width (ADR-013) every segment is a
// box of that thickness along the line, standing on the ground and reaching a
// foot under it, so that it does not float where the ground falls away: its
// two sides, its top and its two ends, each wound outward. Nothing here names
// a layer or a column: the app gives them, from what a scenario declares.

import { createGridSpec, toLocalArray } from '../../kernel/frame/index';
import type { GridField, SpatialFrame } from '../../kernel/frame/index';
import type { FeatureRef, PickHit, PickRay, Representation } from '../../kernel/repr/index';
import { numberColumn } from '../../kernel/store/index';
import type { ChangeSet, Layer, StoreView } from '../../kernel/store/index';
import type { FeatureState, Look, MeshHandle, SceneHost } from '../render-three/index';

export interface WallsOptions {
  /** The `lines` layer whose features are the walls. */
  readonly layer: string;
  /** Its number column: the wall's height above the ground, in metres. */
  readonly height: string;
  /** The ground the walls stand on: heights on the frame's vertical datum, one per cell. */
  readonly ground: GridField<Float32Array>;
  readonly color: number;
  readonly selectedColor: number;
  /** The wall's thickness in metres; 0, the default, is a wall of no thickness. */
  readonly width?: number;
  /** With a width, how far the wall reaches under the ground, in metres (default 0.5). */
  readonly foot?: number;
}

export interface WallsGeometry {
  /** Scene coordinates, x y z per vertex. */
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly indices: Uint32Array;
  /** Per vertex, the index of its feature. */
  readonly featureIndex: Uint32Array;
  /** Features with a height that is missing, not a number above 0, or no segment of length above 0: not drawn. */
  readonly skipped: readonly number[];
}

/** The height of the ground's cell that holds the point, or of the nearest cell. */
export function groundAt(ground: GridField<Float32Array>, e: number, n: number): number {
  const { grid } = ground;
  const col = Math.min(grid.nx - 1, Math.max(0, Math.floor((e - grid.westE) / grid.cellSize)));
  const row = Math.min(grid.ny - 1, Math.max(0, Math.floor((grid.northN - n) / grid.cellSize)));
  return ground.values[row * grid.nx + col] as number;
}

/** A direction of the frame (east, north, up) as a unit vector in the scene, through the frame. */
function sceneDirection(frame: SpatialFrame, de: number, dn: number, dh: number): [number, number, number] {
  const { e, n, h } = frame.origin;
  const a = frame.toLocal(e, n, h);
  const b = frame.toLocal(e + de, n + dn, h + dh);
  const length = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
  return [(b.x - a.x) / length, (b.y - a.y) / length, (b.z - a.z) / length];
}

/** Builds the walls of a lines layer with a thickness: a box along every segment. */
function buildThickWalls(frame: SpatialFrame, layer: Layer, heights: Float64Array, ground: GridField<Float32Array>, width: number, foot: number): WallsGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const featureIndex: number[] = [];
  const skipped: number[] = [];
  const en = new Float64Array(16);
  const h = new Float64Array(8);
  const xyz = new Float32Array(24);
  const half = width / 2;
  for (let feature = 0; feature < layer.count; feature += 1) {
    const height = heights[feature] as number;
    if (!(height > 0) || !Number.isFinite(height)) {
      skipped.push(feature);
      continue;
    }
    const geometry = layer.geometryAt(feature);
    let segments = 0;
    for (let part = 0; part < geometry.partCount; part += 1) {
      const coords = geometry.part(part);
      for (let p = 0; p + 3 < coords.length; p += 2) {
        const e1 = coords[p] as number;
        const n1 = coords[p + 1] as number;
        const e2 = coords[p + 2] as number;
        const n2 = coords[p + 3] as number;
        const length = Math.hypot(e2 - e1, n2 - n1);
        if (!(length > 0)) continue;
        segments += 1;
        const g1 = groundAt(ground, e1, n1);
        const g2 = groundAt(ground, e2, n2);
        // Along the segment, d; to its left, l (d turned a quarter anticlockwise).
        const de = (e2 - e1) / length;
        const dn = (n2 - n1) / length;
        const le = -dn * half;
        const ln = de * half;
        // Corners 0 L1, 1 R1, 2 R2, 3 L2 at the foot, then 4 to 7 the same at the top.
        const corners: [number, number][] = [
          [e1 + le, n1 + ln],
          [e1 - le, n1 - ln],
          [e2 - le, n2 - ln],
          [e2 + le, n2 + ln],
        ];
        const bases = [g1, g1, g2, g2];
        for (let k = 0; k < 8; k += 1) {
          const corner = corners[k % 4] as [number, number];
          en[2 * k] = corner[0];
          en[2 * k + 1] = corner[1];
          h[k] = k < 4 ? (bases[k] as number) - foot : (bases[k - 4] as number) + height;
        }
        toLocalArray(frame, en, h, xyz);
        const left = sceneDirection(frame, -dn, de, 0);
        const right = sceneDirection(frame, dn, -de, 0);
        const forward = sceneDirection(frame, de, dn, 0);
        const back = sceneDirection(frame, -de, -dn, 0);
        const upward = sceneDirection(frame, 0, 0, 1);
        // Each face as four corners, anticlockwise seen from outside.
        const faces: [number[], [number, number, number]][] = [
          [[3, 0, 4, 7], left],
          [[1, 2, 6, 5], right],
          [[4, 5, 6, 7], upward],
          [[0, 1, 5, 4], back],
          [[2, 3, 7, 6], forward],
        ];
        for (const [quad, normal] of faces) {
          const first = positions.length / 3;
          for (const k of quad) {
            positions.push(xyz[3 * k] as number, xyz[3 * k + 1] as number, xyz[3 * k + 2] as number);
            normals.push(normal[0], normal[1], normal[2]);
            featureIndex.push(feature);
          }
          indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
        }
      }
    }
    if (segments === 0) skipped.push(feature);
  }
  return {
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    indices: Uint32Array.from(indices),
    featureIndex: Uint32Array.from(featureIndex),
    skipped,
  };
}

/** Builds the walls of a lines layer, in scene coordinates through the frame. With a width, boxes. */
export function buildWallsGeometry(
  frame: SpatialFrame,
  layer: Layer,
  heightColumn: string,
  ground: GridField<Float32Array>,
  thickness: { readonly width: number; readonly foot: number } = { width: 0, foot: 0 },
): WallsGeometry {
  createGridSpec(ground.grid);
  if (thickness.width > 0) return buildThickWalls(frame, layer, numberColumn(layer, heightColumn).values, ground, thickness.width, thickness.foot);
  const heights = numberColumn(layer, heightColumn).values;
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const featureIndex: number[] = [];
  const skipped: number[] = [];
  const en = new Float64Array(8);
  const h = new Float64Array(4);
  const xyz = new Float32Array(12);
  for (let feature = 0; feature < layer.count; feature += 1) {
    const height = heights[feature] as number;
    if (!(height > 0) || !Number.isFinite(height)) {
      skipped.push(feature);
      continue;
    }
    const geometry = layer.geometryAt(feature);
    let segments = 0;
    for (let part = 0; part < geometry.partCount; part += 1) {
      const coords = geometry.part(part);
      for (let p = 0; p + 3 < coords.length; p += 2) {
        const e1 = coords[p] as number;
        const n1 = coords[p + 1] as number;
        const e2 = coords[p + 2] as number;
        const n2 = coords[p + 3] as number;
        const length = Math.hypot(e2 - e1, n2 - n1);
        if (!(length > 0)) continue;
        segments += 1;
        const g1 = groundAt(ground, e1, n1);
        const g2 = groundAt(ground, e2, n2);
        // Bottom 1, bottom 2, top 2, top 1.
        en.set([e1, n1, e2, n2, e2, n2, e1, n1]);
        h.set([g1, g2, g2 + height, g1 + height]);
        toLocalArray(frame, en, h, xyz);
        // The wall's normal in the scene: east is +x, north is -z (ADR-001).
        const nx = (n2 - n1) / length;
        const nz = (e2 - e1) / length;
        for (const side of [1, -1]) {
          const first = positions.length / 3;
          for (let k = 0; k < 4; k += 1) {
            positions.push(xyz[3 * k] as number, xyz[3 * k + 1] as number, xyz[3 * k + 2] as number);
            normals.push(side * nx, 0, side * nz);
            featureIndex.push(feature);
          }
          if (side === 1) indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
          else indices.push(first, first + 2, first + 1, first, first + 3, first + 2);
        }
      }
    }
    if (segments === 0) skipped.push(feature);
  }
  return {
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    indices: Uint32Array.from(indices),
    featureIndex: Uint32Array.from(featureIndex),
    skipped,
  };
}

export interface Walls extends Representation {
  /** Available after `build`: walls drawn, features left out, triangles. */
  readonly stats: { readonly walls: number; readonly skipped: number; readonly triangles: number } | null;
  select(feature: FeatureRef | null): void;
  readonly selected: FeatureRef | null;
  /** Leaves the walls out of the frame and of picks, or puts them back. */
  setVisible(on: boolean): void;
  readonly visible: boolean;
}

export function createWalls(host: SceneHost, options: WallsOptions): Walls {
  let layer: Layer | null = null;
  let geometry: WallsGeometry | null = null;
  let handle: MeshHandle | null = null;
  let look: Look | null = null;
  let state: FeatureState | null = null;
  let selected: FeatureRef | null = null;
  let stats: Walls['stats'] = null;
  let built = false;
  let visible = true;
  return {
    get stats() {
      return stats;
    },
    get visible() {
      return visible;
    },
    setVisible(on: boolean): void {
      visible = on;
      handle?.setVisible(on);
    },
    get selected() {
      return selected;
    },
    async build(view: StoreView, frame: SpatialFrame): Promise<void> {
      if (built) throw new Error('walls: a representation is built once');
      built = true;
      const walls = view.layer(options.layer);
      if (walls.count > 0 && walls.geometryAt(0).kind !== 'lines') throw new Error(`walls: layer "${options.layer}" is not a lines layer`);
      const width = options.width ?? 0;
      const made = buildWallsGeometry(frame, walls, options.height, options.ground, { width, foot: width > 0 ? (options.foot ?? 0.5) : 0 });
      const featureState = host.createFeatureState(walls.count, options.color);
      for (let feature = 0; feature < walls.count; feature += 1) if (!walls.present(feature)) featureState.setHidden(feature, true);
      const surface = host.createFeatureStateLook(featureState);
      if (made.indices.length > 0) {
        handle = host.addMesh({ positions: made.positions, normals: made.normals, indices: made.indices, look: surface, featureIndex: made.featureIndex });
        handle.setVisible(visible);
      }
      layer = walls;
      geometry = made;
      look = surface;
      state = featureState;
      stats = { walls: walls.count - made.skipped.length, skipped: made.skipped.length, triangles: made.indices.length / 3 };
    },
    pick(ray: PickRay): PickHit | null {
      if (handle === null || geometry === null || layer === null || state === null) return null;
      const featureIndex = geometry.featureIndex;
      const shown = state;
      const hit = handle.raycast(ray, (vertex) => !shown.isHidden(featureIndex[vertex] as number));
      if (hit === null) return null;
      return { distance: hit.distance, position: hit.position, feature: { layer: layer.name, id: layer.idAt(featureIndex[hit.vertices[0]] as number) } };
    },
    select(feature: FeatureRef | null): void {
      if (state === null || layer === null) return;
      if (selected !== null) state.setColor(layer.indexOf(selected.id), options.color);
      selected = null;
      if (feature === null || feature.layer !== layer.name) return;
      const index = layer.indexOf(feature.id);
      if (index < 0) return;
      state.setColor(index, options.selectedColor);
      selected = { layer: layer.name, id: feature.id };
    },
    apply(changes: ChangeSet): void {
      // A scenario's walls are its own layer, which no later change of step 4 can touch.
      if (layer === null) throw new Error('walls: apply comes after build');
      for (const touched of changes.touched) {
        if (touched.layer === layer.name && touched.kind === 'removeFeatures') throw new Error('walls: features of an added layer are not removed in step 4');
      }
    },
    dispose(): void {
      handle?.dispose();
      look?.dispose();
      handle = null;
      look = null;
      geometry = null;
      state = null;
    },
  };
}
