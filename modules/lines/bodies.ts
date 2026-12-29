// Bodies on the draped lines (ADR-014, part 3): a box for each body, lying on
// the ground under it by the drape's own rule (bilinear between the ground's
// cell centres, plus the lift), turned along its heading. The traffic's
// vehicles are drawn with it; it knows nothing of traffic, only places,
// headings and a kind per body.
//
// A representation (kernel/repr) that draws no feature of the store: like the
// water, it ignores the view. It is not picked (a click goes through it to
// the road), and a scenario does not touch it. A kind of -1 hides a body; a
// kind of 0 or more is drawn in that colour. The boxes receive shadows and
// cast none: a shadow of something that moves would ask for the shadow map
// every frame.

import type { GridField, SpatialFrame } from '../../kernel/frame/index';
import { toLocalArray } from '../../kernel/frame/index';
import type { PickHit, Representation } from '../../kernel/repr/index';
import type { FeatureState, Look, MeshHandle, SceneHost } from '../render-three/index';
import { groundBilinear } from './drape';

export interface BodiesOptions {
  /** The ground the lines are draped on: the same field, so that a body sits on its road as drawn. */
  readonly ground: GridField<Float32Array>;
  readonly count: number;
  /** Metres along the heading, across it, and up. */
  readonly length: number;
  readonly width: number;
  readonly height: number;
  /** Metres above the ground: the lines' lift. */
  readonly lift: number;
  /** The colour of each kind, by its number. */
  readonly colors: readonly number[];
}

export interface BodiesStats {
  readonly bodies: number;
  readonly vertices: number;
  readonly triangles: number;
}

export interface Bodies extends Representation {
  readonly stats: BodiesStats | null;
  /**
   * Places every body: frame E and N, a heading as a unit vector in E and N,
   * and a kind (-1 hidden). A hidden body is not moved.
   */
  place(e: Float64Array, n: Float64Array, headingE: Float64Array, headingN: Float64Array, kind: Int8Array): void;
  setVisible(on: boolean): void;
}

/** Five faces of a box, the bottom left out: corners in (along, left, up) as signs and 0 or 1 of the height, outward normal, counter-clockwise from outside. */
const FACES: readonly { readonly normal: readonly [number, number, number]; readonly corners: readonly (readonly [number, number, number])[] }[] = [
  { normal: [0, 0, 1], corners: [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]] },
  { normal: [1, 0, 0], corners: [[1, -1, 0], [1, 1, 0], [1, 1, 1], [1, -1, 1]] },
  { normal: [-1, 0, 0], corners: [[-1, 1, 0], [-1, -1, 0], [-1, -1, 1], [-1, 1, 1]] },
  { normal: [0, 1, 0], corners: [[1, 1, 0], [-1, 1, 0], [-1, 1, 1], [1, 1, 1]] },
  { normal: [0, -1, 0], corners: [[-1, -1, 0], [1, -1, 0], [1, -1, 1], [-1, -1, 1]] },
];
const VERTICES_PER_BODY = FACES.length * 4;

export function createBodies(host: SceneHost, options: BodiesOptions): Bodies {
  if (!(options.length > 0 && options.width > 0 && options.height > 0)) throw new Error('bodies: a body needs a length, a width and a height above 0');
  const count = options.count;
  let frame: SpatialFrame | null = null;
  let handle: MeshHandle | null = null;
  let look: Look | null = null;
  let state: FeatureState | null = null;
  let stats: BodiesStats | null = null;
  let visible = true;
  const positions = new Float32Array(count * VERTICES_PER_BODY * 3);
  const normals = new Float32Array(count * VERTICES_PER_BODY * 3);
  const enh = new Float64Array(VERTICES_PER_BODY * 2);
  const heights = new Float64Array(VERTICES_PER_BODY);
  const local = new Float32Array(VERTICES_PER_BODY * 3);
  const kinds = new Int8Array(count).fill(-1);
  // The scene's directions of the frame's east, north and up, from the frame's own conversion.
  let east: [number, number, number] = [1, 0, 0];
  let north: [number, number, number] = [0, 0, -1];
  let up: [number, number, number] = [0, 1, 0];

  return {
    get stats() {
      return stats;
    },

    async build(_view, builtFrame): Promise<void> {
      if (frame !== null) throw new Error('bodies: a representation is built once');
      frame = builtFrame;
      const { e, n, h } = builtFrame.origin;
      const o = builtFrame.toLocal(e, n, h);
      const towards = (de: number, dn: number, dh: number): [number, number, number] => {
        const p = builtFrame.toLocal(e + de, n + dn, h + dh);
        return [p.x - o.x, p.y - o.y, p.z - o.z];
      };
      east = towards(1, 0, 0);
      north = towards(0, 1, 0);
      up = towards(0, 0, 1);
      const indices = new Uint32Array(count * FACES.length * 6);
      const featureIndex = new Uint32Array(count * VERTICES_PER_BODY);
      for (let k = 0; k < count; k += 1) {
        for (let f = 0; f < FACES.length; f += 1) {
          const base = k * VERTICES_PER_BODY + f * 4;
          indices.set([base, base + 1, base + 2, base, base + 2, base + 3], (k * FACES.length + f) * 6);
        }
        featureIndex.fill(k, k * VERTICES_PER_BODY, (k + 1) * VERTICES_PER_BODY);
      }
      state = host.createFeatureState(count, options.colors[0] ?? 0xffffff);
      for (let k = 0; k < count; k += 1) state.setHidden(k, true);
      look = host.createFeatureStateLook(state);
      if (count > 0) {
        handle = host.addMesh({ positions, normals, indices, look, featureIndex, shadows: 'receive' });
        handle.setVisible(visible);
      }
      stats = { bodies: count, vertices: count * VERTICES_PER_BODY, triangles: count * FACES.length * 2 };
    },

    place(e: Float64Array, n: Float64Array, headingE: Float64Array, headingN: Float64Array, kind: Int8Array): void {
      if (frame === null || state === null || handle === null) return;
      const halfLength = options.length / 2;
      const halfWidth = options.width / 2;
      let moved = false;
      for (let k = 0; k < count; k += 1) {
        const now = kind[k] as number;
        if (now !== kinds[k]) {
          if (now < 0) state.setHidden(k, true);
          else {
            state.setColor(k, options.colors[now] ?? options.colors[0] ?? 0xffffff);
            state.setHidden(k, false);
          }
          kinds[k] = now;
        }
        if (now < 0) continue;
        moved = true;
        const ce = e[k] as number;
        const cn = n[k] as number;
        let fe = headingE[k] as number;
        let fn = headingN[k] as number;
        if (fe === 0 && fn === 0) fe = 1;
        // Left of the heading, so that (along, left, up) turns as (east, north, up) does.
        const le = -fn;
        const ln = fe;
        const ground = groundBilinear(options.ground, ce, cn) + options.lift;
        let v = 0;
        for (const face of FACES) {
          for (const [a, b, c] of face.corners) {
            enh[v * 2] = ce + a * halfLength * fe + b * halfWidth * le;
            enh[v * 2 + 1] = cn + a * halfLength * fn + b * halfWidth * ln;
            heights[v] = ground + c * options.height;
            v += 1;
          }
        }
        toLocalArray(frame, enh, heights, local);
        positions.set(local, k * VERTICES_PER_BODY * 3);
        v = 0;
        for (const face of FACES) {
          const [a, b, c] = face.normal;
          const de = a * fe + b * le;
          const dn = a * fn + b * ln;
          const nx = de * east[0] + dn * north[0] + c * up[0];
          const ny = de * east[1] + dn * north[1] + c * up[1];
          const nz = de * east[2] + dn * north[2] + c * up[2];
          for (let corner = 0; corner < 4; corner += 1) {
            const at = (k * VERTICES_PER_BODY + v) * 3;
            normals[at] = nx;
            normals[at + 1] = ny;
            normals[at + 2] = nz;
            v += 1;
          }
        }
      }
      if (moved) handle.setPositions(positions, normals);
    },

    setVisible(on: boolean): void {
      visible = on;
      handle?.setVisible(on);
    },

    pick(): PickHit | null {
      return null;
    },

    apply(): void {
      // A scenario changes features of the store; the bodies draw none.
    },

    dispose(): void {
      handle?.dispose();
      look?.dispose();
      handle = null;
      look = null;
      state = null;
    },
  };
}
