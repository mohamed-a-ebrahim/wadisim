// A scenario's barriers on a simulation grid (ADR-012, section 1, Accepted): a
// barrier is a line with a height above the ground, and every cell its line
// passes through has its bed raised by that height, on the simulation grid,
// after the block mean of the bed. A blocked cell stays as it is. The cells are
// found by the rule the query reads a road with (`lineCells`), so that a road
// and a barrier on one line take the same cells. The flood is given the new bed
// as a new domain; it does not know a barrier.
//
// Declared limits: the barrier takes whole cells; its crest follows the ground;
// it has no width or strength; it does not fail. Where two barriers cross a
// cell, the cell is raised by the higher of the two, not by both.

import type { GridField } from '../../kernel/frame/index';
import { numberColumn } from '../../kernel/store/index';
import type { FeatureId, StoreView } from '../../kernel/store/index';
import { lineCells } from './link';

/** Which layer of a scenario holds barriers, and which number column gives their height above the ground, in metres. */
export interface BarrierDeclaration {
  readonly layer: string;
  readonly height: string;
}

export interface BarrierBed {
  /** The bed with the barriers' cells raised. */
  readonly bed: GridField<Float32Array>;
  /** Per barrier: its cells on the grid, and its length off the grid. */
  readonly barriers: readonly { readonly layer: string; readonly id: FeatureId; readonly height: number; readonly cells: readonly number[]; readonly outside: number }[];
  /** Cells raised, blocked cells not counted. */
  readonly raisedCells: number;
}

/** The bed of a scenario's run: the base's bed, with every barrier of the view's declared layers. */
export function barrierBed(bed: GridField<Float32Array>, blocked: Uint8Array, view: StoreView, declarations: readonly BarrierDeclaration[]): BarrierBed {
  const { grid } = bed;
  if (blocked.length !== grid.nx * grid.ny) throw new Error('query: one blocked value per cell of the bed is needed');
  const raise = new Float64Array(grid.nx * grid.ny);
  const barriers: { layer: string; id: FeatureId; height: number; cells: number[]; outside: number }[] = [];
  const into = new Map<number, number>();
  for (const declaration of declarations) {
    const layer = view.layer(declaration.layer);
    if (layer.count > 0 && layer.geometryAt(0).kind !== 'lines') throw new Error(`query: the barrier layer "${layer.name}" is not a lines layer`);
    const heights = numberColumn(layer, declaration.height).values;
    for (let feature = 0; feature < layer.count; feature += 1) {
      if (!layer.present(feature)) continue;
      const height = heights[feature] as number;
      if (!(Number.isFinite(height) && height > 0)) {
        throw new Error(`query: barrier "${layer.idAt(feature)}" of layer "${layer.name}" has a height of ${String(height)}; a barrier's height above the ground is a number of metres above 0`);
      }
      into.clear();
      let outside = 0;
      const geometry = layer.geometryAt(feature);
      for (let part = 0; part < geometry.partCount; part += 1) outside += lineCells(grid, geometry.part(part), into).outside;
      const cells = [...into.keys()].sort((x, y) => x - y);
      for (const cell of cells) if (height > (raise[cell] as number)) raise[cell] = height;
      barriers.push({ layer: layer.name, id: layer.idAt(feature), height, cells, outside });
    }
  }
  const values = Float32Array.from(bed.values);
  let raisedCells = 0;
  for (let cell = 0; cell < values.length; cell += 1) {
    if (!((raise[cell] as number) > 0) || blocked[cell] === 1) continue;
    values[cell] = (bed.values[cell] as number) + (raise[cell] as number);
    raisedCells += 1;
  }
  return { bed: { grid, values }, barriers, raisedCells };
}
