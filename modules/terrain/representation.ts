// The terrain as a representation (kernel/repr, ADR-007): a height grid drawn as
// chunks of one lit surface, at a render resolution that may be coarser than the
// package grid. A pick on it returns a position and no feature.
//
// The terrain is not in the store (architecture 5.4). Its two fields are given
// when the representation is created, and `build` does not read the store.

import { blockMean, cellIndexAt, gridBounds } from '../../kernel/frame/index';
import type { GridField, GridSpec, SpatialFrame } from '../../kernel/frame/index';
import type { PickHit, PickRay, Representation } from '../../kernel/repr/index';
import type { ChangeSet, StoreView } from '../../kernel/store/index';
import { linearColor } from '../render-three/index';
import type { Look, MeshHandle, SceneHost, SurfaceImage } from '../render-three/index';
import { buildChunk, chunkClassColors, chunkWindows } from './mesh';
import { blockClassShares } from './render-grid';

export interface TerrainOptions {
  /** Terrain heights on the frame's vertical datum, one per cell. */
  readonly heights: GridField<Float32Array>;
  /** One small class number per cell of the same grid. */
  readonly mask: GridField<Uint8Array>;
  /** The render grid is the block mean of the package grid by this factor. */
  readonly factor: number;
  /** The surface colour, as an sRGB number. */
  readonly color: number;
  /** One colour per mask class, in class order, for the mask view. */
  readonly maskClassColors: readonly number[];
  /** Largest number of quads along one side of a chunk. */
  readonly chunkQuads: number;
  /**
   * An image laid on the surface over its box, such as an aerial photograph
   * (ADR-013): drawn by the host's lit look from level 1, and switched with
   * `setImageShown`. Not in the package: the app gives it.
   */
  readonly image?: SurfaceImage;
}

export interface TerrainStats {
  readonly factor: number;
  readonly renderGrid: GridSpec;
  readonly chunks: number;
  readonly vertices: number;
  readonly triangles: number;
  /** Wall time of `build`, pauses between chunks included. */
  readonly buildMs: number;
  /** Time spent working, without the pauses. */
  readonly workMs: number;
  /** The longest stretch of work without a pause: the longest main-thread block. */
  readonly longestBlockMs: number;
  readonly minHeight: number;
  readonly maxHeight: number;
}

/** A box in frame coordinates. */
export interface WorldBounds {
  readonly minE: number;
  readonly minN: number;
  readonly maxE: number;
  readonly maxN: number;
  readonly minH: number;
  readonly maxH: number;
}

export interface Terrain extends Representation {
  /** Available after `build`. */
  readonly stats: TerrainStats | null;
  /** The render grid's heights, after `build`. */
  readonly renderField: GridField<Float32Array> | null;
  /** Colours the surface by mask class, or by its plain colour. */
  setMaskView(on: boolean): void;
  /** Whether the image given with the options is drawn. Refused without one. */
  setImageShown(on: boolean): void;
  readonly hasImage: boolean;
  /** The mask class of the package cell that contains the point, or null outside the grid. */
  maskClassAt(e: number, n: number): number | null;
  /** The extent of the terrain, after `build`. */
  bounds(): WorldBounds | null;
}

/** Lets the browser handle input and draw between two pieces of work. */
function pause(): Promise<void> {
  const scheduler = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
  if (scheduler?.yield) return scheduler.yield();
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export function createTerrain(host: SceneHost, options: TerrainOptions): Terrain {
  let look: Look | null = null;
  let handles: MeshHandle[] = [];
  let stats: TerrainStats | null = null;
  let renderField: GridField<Float32Array> | null = null;
  let built = false;

  return {
    get stats() {
      return stats;
    },
    get renderField() {
      return renderField;
    },

    async build(_view: StoreView, frame: SpatialFrame): Promise<void> {
      if (built) throw new Error('terrain: a representation is built once');
      built = true;
      const started = performance.now();
      let workMs = 0;
      let longestBlockMs = 0;
      const block = <T>(work: () => T): T => {
        const t0 = performance.now();
        const result = work();
        const elapsed = performance.now() - t0;
        workMs += elapsed;
        longestBlockMs = Math.max(longestBlockMs, elapsed);
        return result;
      };

      const field = block(() => blockMean(options.heights, options.factor));
      renderField = field;
      await pause();
      const classColors = options.maskClassColors.map((color) => linearColor(color));
      const shares = block(() => blockClassShares(options.mask, options.factor, classColors.length));
      await pause();
      const range = block(() => {
        let low = Number.POSITIVE_INFINITY;
        let high = Number.NEGATIVE_INFINITY;
        for (const value of field.values) {
          if (value < low) low = value;
          if (value > high) high = value;
        }
        return [low, high] as const;
      });

      const surface = host.createLitLook({ color: options.color, reviewColors: true, ...(options.image ? { image: options.image } : {}) });
      look = surface;
      const windows = chunkWindows(field.grid, options.chunkQuads);
      let vertices = 0;
      let triangles = 0;
      for (const window of windows) {
        await pause();
        block(() => {
          const chunk = buildChunk(frame, field.grid, field.values, window);
          const handle = host.addMesh({
            positions: chunk.positions,
            normals: chunk.normals,
            indices: chunk.indices,
            look: surface,
            reviewColors: chunkClassColors(field.grid, shares, classColors, window),
          });
          handles.push(handle);
          vertices += handle.vertices;
          triangles += handle.triangles;
        });
      }
      stats = {
        factor: options.factor,
        renderGrid: field.grid,
        chunks: windows.length,
        vertices,
        triangles,
        buildMs: performance.now() - started,
        workMs,
        longestBlockMs,
        minHeight: range[0],
        maxHeight: range[1],
      };
    },

    pick(ray: PickRay): PickHit | null {
      let nearest: PickHit | null = null;
      for (const handle of handles) {
        const hit = handle.raycast(ray);
        if (hit !== null && (nearest === null || hit.distance < nearest.distance)) {
          nearest = { distance: hit.distance, position: hit.position, feature: null };
        }
      }
      return nearest;
    },

    setMaskView(on: boolean): void {
      look?.setReviewMix(on ? 1 : 0);
    },

    get hasImage() {
      return options.image !== undefined;
    },

    setImageShown(on: boolean): void {
      if (options.image === undefined) throw new Error('terrain: no image was given');
      look?.setImageShown(on);
    },

    maskClassAt(e: number, n: number): number | null {
      const index = cellIndexAt(options.mask.grid, e, n);
      return index < 0 ? null : (options.mask.values[index] as number);
    },

    bounds(): WorldBounds | null {
      if (stats === null) return null;
      return { ...gridBounds(options.heights.grid), minH: stats.minHeight, maxH: stats.maxHeight };
    },

    apply(_changes: ChangeSet): void {
      // Not in the store: no change of a scenario touches it.
    },

    dispose(): void {
      for (const handle of handles) handle.dispose();
      handles = [];
      look?.dispose();
      look = null;
    },
  };
}
