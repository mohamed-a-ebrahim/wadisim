// Water as a representation (kernel/repr, ADR-010 part 4): one surface on the
// grid of a field, raised by the field's value and coloured by it, drawn from
// the field's texture with no readback. On a flood the field is the depth.
//
// This module knows no simulation. It is handed a field texture (the type the
// render host declares), the bed heights of the field's grid, the depth under
// which water is not drawn and, when there is one, the flow over the grid (the
// host's FaceFlowTexture; ADR-013). It writes no shader: the look is the
// host's, and it gets the bed and the flow, so that the look of level 4 can
// take the slope of the water level and the direction of the flow.
//
// The mesh may be coarser than the field (ADR-013; W2 of D-074 and D-075): a
// vertex at the centre of every `meshStep`-th cell each way, with the last row
// and column, each standing on its own cell's bed and reading its own cell's
// depth. It is not a mean of cells. What it does to the water's edge, with a
// step of 2 (reasoned in experiment 018, page/water-w2.ts): the edge is drawn
// on a 2 m lattice and moves by up to about a cell; a wet spot of one cell off
// the lattice is not drawn; between two vertices the surface is a plane
// through two levels 2 m apart. It changes what is drawn, never the field.
//
// Water has no identity: `pick` returns null, so a click on water goes through
// to the terrain or the solid under it. It is not in the store, and `build`
// does not read it.

import { cellCentreE, cellCentreN, gridToLocalArray, toLocalArray } from '../../kernel/frame/index';
import type { GridField, SpatialFrame } from '../../kernel/frame/index';
import type { PickHit, PickRay, Representation } from '../../kernel/repr/index';
import type { ChangeSet, StoreView } from '../../kernel/store/index';
import type { FaceFlowTexture, FieldTexture, Look, MeshHandle, SceneHost } from '../render-three/index';

export interface WaterOptions {
  /** The depth, as a texture on the simulation grid. */
  readonly depth: FieldTexture;
  /** The bed the water stands on: one height per cell of the depth's grid, on the frame's heights. */
  readonly bed: GridField<Float32Array>;
  /** Water shallower than this is not drawn, in metres. */
  readonly minimumDepth: number;
  /** The colour of the shallowest water drawn, as an sRGB number. */
  readonly shallowColor: number;
  /** The colour of water `deepAt` metres deep and deeper. */
  readonly deepColor: number;
  readonly deepAt: number;
  /** The flow over the depth's grid, for the look of level 4 (ADR-013). */
  readonly flow?: FaceFlowTexture;
  /** A vertex at every this many cells each way, with the last row and column. 1 by default; 2 is W2. */
  readonly meshStep?: number;
}

export interface WaterStats {
  readonly vertices: number;
  readonly triangles: number;
  readonly buildMs: number;
}

export interface Water extends Representation {
  /** Available after `build`. */
  readonly stats: WaterStats | null;
  /** Leaves the water out of the frame, or puts it back. */
  setVisible(on: boolean): void;
  readonly visible: boolean;
}

/** Every `step`-th index from 0, and the last one: 0, step, ..., and n - 1. */
export function latticeIndices(n: number, step: number): number[] {
  if (!Number.isInteger(step) || step < 1) throw new Error(`water: a mesh step is a whole number of cells, 1 or more, got ${step}`);
  const out: number[] = [];
  for (let k = 0; k < n; k += step) out.push(k);
  if (out[out.length - 1] !== n - 1) out.push(n - 1);
  return out;
}

/**
 * The mesh of a water surface: a vertex at the centre of every `step`-th cell
 * each way, with the last row and column, at its own cell's bed; with step 1,
 * every cell. Each vertex carries its cell's index.
 */
export function buildWaterMesh(
  frame: SpatialFrame,
  bed: GridField<Float32Array>,
  step = 1,
): { positions: Float32Array; indices: Uint32Array; cellIndex: Uint32Array } {
  const { grid } = bed;
  const { nx, ny } = grid;
  if (nx < 2 || ny < 2) throw new Error('water: the grid needs at least 2 x 2 cells');
  const cols = latticeIndices(nx, step);
  const rows = latticeIndices(ny, step);
  const w = cols.length;
  const count = w * rows.length;
  const positions = new Float32Array(3 * count);
  const cellIndex = new Uint32Array(count);
  if (step === 1) {
    gridToLocalArray(frame, grid, bed.values, positions);
    for (let k = 0; k < cellIndex.length; k += 1) cellIndex[k] = k;
  } else {
    const en = new Float64Array(2 * count);
    const h = new Float64Array(count);
    let v = 0;
    for (const r of rows) {
      for (const c of cols) {
        const k = r * nx + c;
        en[2 * v] = cellCentreE(grid, c);
        en[2 * v + 1] = cellCentreN(grid, r);
        h[v] = bed.values[k] as number;
        cellIndex[v] = k;
        v += 1;
      }
    }
    toLocalArray(frame, en, h, positions);
  }
  // Two triangles per quad between four vertices. The surface is drawn from
  // both sides, so which way a triangle winds does not matter.
  const indices = new Uint32Array(6 * (w - 1) * (rows.length - 1));
  let o = 0;
  for (let r = 0; r < rows.length - 1; r += 1) {
    for (let c = 0; c < w - 1; c += 1) {
      const a = r * w + c;
      indices[o] = a;
      indices[o + 1] = a + w;
      indices[o + 2] = a + 1;
      indices[o + 3] = a + 1;
      indices[o + 4] = a + w;
      indices[o + 5] = a + w + 1;
      o += 6;
    }
  }
  return { positions, indices, cellIndex };
}

export function createWater(host: SceneHost, options: WaterOptions): Water {
  let look: Look | null = null;
  let handle: MeshHandle | null = null;
  let stats: WaterStats | null = null;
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

    async build(_view: StoreView, frame: SpatialFrame): Promise<void> {
      if (built) throw new Error('water: a representation is built once');
      built = true;
      const started = performance.now();
      const { grid } = options.depth;
      const bedGrid = options.bed.grid;
      if (bedGrid.nx !== grid.nx || bedGrid.ny !== grid.ny || bedGrid.cellSize !== grid.cellSize || bedGrid.westE !== grid.westE || bedGrid.northN !== grid.northN) {
        throw new Error('water: the bed must lie on the grid of the depth');
      }
      const mesh = buildWaterMesh(frame, options.bed, options.meshStep ?? 1);
      const surface = host.createFieldLook({
        field: options.depth,
        minimum: options.minimumDepth,
        lowColor: options.shallowColor,
        highColor: options.deepColor,
        highAt: options.deepAt,
        bed: options.bed,
        ...(options.flow ? { flow: options.flow } : {}),
      });
      look = surface;
      handle = host.addMesh({ positions: mesh.positions, indices: mesh.indices, look: surface, cellIndex: mesh.cellIndex });
      handle.setVisible(visible);
      stats = { vertices: handle.vertices, triangles: handle.triangles, buildMs: performance.now() - started };
    },

    pick(_ray: PickRay): PickHit | null {
      return null;
    },

    apply(_changes: ChangeSet): void {
      // Not in the store: no change of a scenario touches it.
    },

    dispose(): void {
      handle?.dispose();
      look?.dispose();
      handle = null;
      look = null;
    },
  };
}
