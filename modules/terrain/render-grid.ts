// The render grid of a terrain: a coarser grid that is the block mean of the
// package grid by an integer factor (docs/ARCHITECTURE.md section 8.3). Pure
// functions, tested in Node.
//
// The coarse grid and the block mean themselves are the kernel's
// (kernel/frame, ADR-001 amendment 2): the flood's bed uses them too. What is
// here is the terrain's own: the shares of a mask's classes, and the rule for
// the render factor.

import { coarseGrid } from '../../kernel/frame/index';
import type { GridField, GridSpec } from '../../kernel/frame/index';

/**
 * For a field of small class numbers (a mask), the share of each class in every
 * coarse cell: `classCount` numbers per coarse cell, row-major, each from 0 to 1.
 * A class number at or above `classCount` is an error.
 */
export function blockClassShares(field: GridField<Uint8Array>, factor: number, classCount: number): Float32Array {
  const coarse = coarseGrid(field.grid, factor);
  if (!Number.isInteger(classCount) || classCount < 1) {
    throw new Error(`render grid: classCount must be a positive integer, got ${classCount}`);
  }
  const { nx } = field.grid;
  const source = field.values;
  const shares = new Float32Array(coarse.nx * coarse.ny * classCount);
  const counts = new Uint32Array(classCount);
  const cells = factor * factor;
  for (let r = 0; r < coarse.ny; r += 1) {
    for (let c = 0; c < coarse.nx; c += 1) {
      counts.fill(0);
      for (let dr = 0; dr < factor; dr += 1) {
        const base = (r * factor + dr) * nx + c * factor;
        for (let dc = 0; dc < factor; dc += 1) {
          const value = source[base + dc] as number;
          if (value >= classCount) {
            throw new Error(`render grid: class ${value} in a field that should hold classes 0 to ${classCount - 1}`);
          }
          counts[value] = (counts[value] as number) + 1;
        }
      }
      const at = (r * coarse.nx + c) * classCount;
      for (let k = 0; k < classCount; k += 1) shares[at + k] = (counts[k] as number) / cells;
    }
  }
  return shares;
}

/** The two numbers of the render-factor rule. They are choices about drawing, not values of a site. */
export interface RenderBudget {
  /** The render cell is at least this large, in metres. */
  readonly targetCellSize: number;
  /** The terrain has at most this many triangles. */
  readonly maxTriangles: number;
}

export interface RenderFactorChoice {
  readonly factor: number;
  /** Size of a render cell at that factor, in metres. */
  readonly cellSize: number;
  /** Triangles of the terrain at that factor: two per quad between cell centres. */
  readonly triangles: number;
  /** False when no common divisor of the grid's dimensions meets both conditions. */
  readonly withinBudget: boolean;
}

/** Triangles of a terrain drawn at a factor: vertices sit at the centres of the render cells. */
export function terrainTriangles(grid: GridSpec, factor: number): number {
  return 2 * Math.max(0, grid.nx / factor - 1) * Math.max(0, grid.ny / factor - 1);
}

/**
 * The render factor of a terrain, for any site (docs/adr/008-site-package-version-1.md,
 * part 2): the smallest common divisor of nx and ny whose render cell is at
 * least the target size and whose terrain fits the triangle budget. Both
 * conditions get easier as the factor grows, so the first that meets them is the
 * answer.
 *
 * A grid whose dimensions share no divisor that meets both is not handled: the
 * largest common divisor is returned, with `withinBudget` false.
 */
export function renderFactorFor(grid: GridSpec, budget: RenderBudget): RenderFactorChoice {
  if (!(budget.targetCellSize > 0) || !(budget.maxTriangles > 0)) {
    throw new Error('render grid: the target cell size and the triangle budget must be positive');
  }
  const choice = (factor: number, withinBudget: boolean): RenderFactorChoice => ({
    factor,
    cellSize: grid.cellSize * factor,
    triangles: terrainTriangles(grid, factor),
    withinBudget,
  });
  const smaller = Math.min(grid.nx, grid.ny);
  let largest = 1;
  for (let factor = 1; factor <= smaller; factor += 1) {
    if (grid.nx % factor !== 0 || grid.ny % factor !== 0) continue;
    largest = factor;
    // A tolerance of one part in a million keeps 0.1 m x 10 from missing 1 m.
    const cellLargeEnough = grid.cellSize * factor >= budget.targetCellSize * (1 - 1e-9);
    if (cellLargeEnough && terrainTriangles(grid, factor) <= budget.maxTriangles) return choice(factor, true);
  }
  return choice(largest, false);
}
