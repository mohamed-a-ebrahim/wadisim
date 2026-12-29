// The link from the cells of a simulation grid to features (ADR-011, section
// 2, Accepted): which cells a building and a line are read in. Built once for a
// view, a grid, the drawn solids and the blocked cells the flood ran with, as
// plain arrays. Nothing here names a layer or a column: the buildings are the
// features of what the app says are solids, the lines every `lines` layer of
// the view.
//
// - Which cells a building blocks: the kernel's rule (`polygonCells`, ADR-011
//   option B), the flood's own, with the building in place of a 1. A cell two
//   buildings' footprints hold is both buildings'. On a grid `factor` times
//   coarser, a cell the flood blocked is held by every building that holds one
//   of its fine cells. No building is preferred over another (hard rule 8).
// - A building is read in the open cells that share a face with one of its
//   blocked cells (4 neighbours); a cell next to two buildings is in both. With
//   blocked cells and no such open cell it is "enclosed" and has no reading. A
//   building that blocks no cell is read in the open cells its own outline
//   passes through, "read in its outline"; with none, "no cell".
// - A line is read in every open cell it passes through, with its length in
//   each. A piece on a cell edge goes to the cell whose west or north edge it
//   is (a cell owns those edges, ADR-001). Its length in blocked cells is
//   "under solids" and its length off the grid "outside"; a line with no length
//   read has the status of the larger of those, or "no cell".

import { polygonCells } from '../../kernel/frame/index';
import type { GridSpec } from '../../kernel/frame/index';
import type { FeatureRef } from '../../kernel/repr/index';
import type { FeatureId, ScenarioId, StoreView, ViewLayer } from '../../kernel/store/index';

/** What a feature's link says before any field is read. */
export type LinkStatus = 'read' | 'read in its outline' | 'enclosed' | 'under solids' | 'outside the grid' | 'no cell';

/** The drawn solids of one declaration, as the app has them from the solids module. */
export interface SolidsOfView {
  /** The layer whose features the solids belong to (ADR-008): the buildings. */
  readonly featureLayer: string;
  /** One entry per polygon of a drawn solid present in the view, with its feature's index. */
  readonly drawn: readonly { readonly rings: readonly Float64Array[]; readonly feature: number }[];
}

export interface LinkInputs {
  readonly view: StoreView;
  /** The grid the footprints are taken on, the package's: the flood's blocked cells are found there. */
  readonly packageGrid: GridSpec;
  /** The simulation grid is the package grid this many times coarser (1: the same). */
  readonly factor: number;
  /** The blocked cells the flood ran with, one per cell of the simulation grid. */
  readonly blocked: Uint8Array;
  readonly solids: readonly SolidsOfView[];
}

/** The cells of every feature of one layer. Indices are the layer's own. */
export interface LayerLink {
  readonly layer: string;
  readonly kind: 'solids' | 'lines';
  /** Per feature, plus the total at the end: where its cells start in `cells`. */
  readonly start: Uint32Array;
  readonly cells: Uint32Array;
  /** Per entry of `cells`, the metres of line in it. Lines only. */
  readonly lengths: Float64Array | null;
  /** Per feature: its status, or null for a feature the view removed. */
  readonly status: readonly (LinkStatus | null)[];
  /** Per line feature: metres in blocked cells, and off the grid. Lines only. */
  readonly underSolids: Float64Array | null;
  readonly outside: Float64Array | null;
  /** Per building: how many of the grid's cells it blocks. Buildings only. */
  readonly blockedCells: Uint32Array | null;
}

export interface Link {
  /** The simulation grid. */
  readonly grid: GridSpec;
  readonly scenario: ScenarioId | null;
  readonly version: number;
  readonly layers: readonly LayerLink[];
  /** The line features read in a cell of the simulation grid. */
  linesAt(cell: number): FeatureRef[];
  /** The identity of feature `index` of a layer of the link. */
  layerIdAt(layer: string, index: number): FeatureId;
  /** Milliseconds the build took. */
  readonly buildMs: number;
}

// --- cells held by footprints -----------------------------------------------------

/** The features that hold each cell: `first` is -1 or one of them, `more` the others. */
interface Labels {
  readonly first: Int32Array;
  readonly more: Map<number, number[]>;
}

function addLabel(labels: Labels, cell: number, label: number): void {
  const held = labels.first[cell] as number;
  if (held === -1) {
    labels.first[cell] = label;
    return;
  }
  if (held === label) return;
  const more = labels.more.get(cell);
  if (more === undefined) labels.more.set(cell, [label]);
  else if (!more.includes(label)) more.push(label);
}

function labelsAt(labels: Labels, cell: number, out: number[]): number[] {
  out.length = 0;
  const first = labels.first[cell] as number;
  if (first < 0) return out;
  out.push(first);
  const more = labels.more.get(cell);
  if (more !== undefined) out.push(...more);
  return out;
}

// --- the cells a line passes through ---------------------------------------------

/**
 * The cells a polyline passes through, with its length in each, added into
 * `into` (cell -> metres). Returns the length inside the grid and outside it.
 * A segment is cut where it crosses a line between cells, and each piece goes
 * to the cell that holds its middle: a piece lying on a cell edge goes to the
 * cell whose west or north edge it is.
 */
export function lineCells(grid: GridSpec, coords: Float64Array, into: Map<number, number>): { inside: number; outside: number } {
  const { nx, ny, cellSize, westE, northN } = grid;
  let inside = 0;
  let outside = 0;
  const ts: number[] = [];
  for (let p = 0; p + 3 < coords.length; p += 2) {
    const x1 = ((coords[p] as number) - westE) / cellSize;
    const y1 = (northN - (coords[p + 1] as number)) / cellSize;
    const x2 = ((coords[p + 2] as number) - westE) / cellSize;
    const y2 = (northN - (coords[p + 3] as number)) / cellSize;
    const length = Math.hypot(x2 - x1, y2 - y1) * cellSize;
    if (length === 0) continue;
    ts.length = 0;
    ts.push(0, 1);
    if (x2 !== x1) {
      for (let k = Math.ceil(Math.min(x1, x2)); k <= Math.floor(Math.max(x1, x2)); k += 1) {
        const t = (k - x1) / (x2 - x1);
        if (t > 0 && t < 1) ts.push(t);
      }
    }
    if (y2 !== y1) {
      for (let k = Math.ceil(Math.min(y1, y2)); k <= Math.floor(Math.max(y1, y2)); k += 1) {
        const t = (k - y1) / (y2 - y1);
        if (t > 0 && t < 1) ts.push(t);
      }
    }
    ts.sort((a, b) => a - b);
    for (let k = 0; k + 1 < ts.length; k += 1) {
      const ta = ts[k] as number;
      const tb = ts[k + 1] as number;
      if (tb <= ta) continue;
      const tm = 0.5 * (ta + tb);
      const col = Math.floor(x1 + tm * (x2 - x1));
      const row = Math.floor(y1 + tm * (y2 - y1));
      const piece = (tb - ta) * length;
      if (col < 0 || col >= nx || row < 0 || row >= ny) {
        outside += piece;
        continue;
      }
      const cell = row * nx + col;
      into.set(cell, (into.get(cell) ?? 0) + piece);
      inside += piece;
    }
  }
  return { inside, outside };
}

/** Every layer of the view whose geometry is `lines`. An empty layer has no kind to tell, and no feature. */
export function lineLayersOf(view: StoreView): ViewLayer[] {
  return view.layerNames.map((name) => view.layer(name)).filter((layer) => layer.count > 0 && layer.geometryAt(0).kind === 'lines');
}

// --- the link ------------------------------------------------------------------

function coarseOf(fine: GridSpec, factor: number): GridSpec {
  if (!Number.isInteger(factor) || factor < 1 || fine.nx % factor !== 0 || fine.ny % factor !== 0) {
    throw new Error(`query: the factor ${String(factor)} does not divide a grid of ${fine.nx} x ${fine.ny} cells`);
  }
  return { westE: fine.westE, northN: fine.northN, cellSize: fine.cellSize * factor, nx: fine.nx / factor, ny: fine.ny / factor };
}

/** Builds a layer's link from (feature, cell[, length]) pairs, grouped by feature in a counting sort. */
function grouped(count: number, pairFeature: readonly number[], pairCell: readonly number[], pairLength: readonly number[] | null): { start: Uint32Array; cells: Uint32Array; lengths: Float64Array | null } {
  const start = new Uint32Array(count + 1);
  for (const feature of pairFeature) start[feature + 1] = (start[feature + 1] as number) + 1;
  for (let f = 0; f < count; f += 1) start[f + 1] = (start[f + 1] as number) + (start[f] as number);
  const fill = start.slice(0, count);
  const cells = new Uint32Array(pairCell.length);
  const lengths = pairLength === null ? null : new Float64Array(pairCell.length);
  for (let k = 0; k < pairFeature.length; k += 1) {
    const feature = pairFeature[k] as number;
    const at = fill[feature] as number;
    cells[at] = pairCell[k] as number;
    if (lengths !== null) lengths[at] = pairLength?.[k] as number;
    fill[feature] = at + 1;
  }
  return { start, cells, lengths };
}

/** The link of a view to a simulation grid. Throws when the blocked cells do not fit the footprints given. */
export function buildLink(inputs: LinkInputs): Link {
  const started = performance.now();
  const { view, packageGrid, factor, blocked, solids } = inputs;
  const grid = coarseOf(packageGrid, factor);
  const { nx, ny } = grid;
  if (blocked.length !== nx * ny) throw new Error(`query: ${blocked.length} blocked values for a simulation grid of ${nx * ny} cells`);

  // One label per building, over every solids declaration: the feature layers in order.
  const featureLayers: ViewLayer[] = [];
  const offsetOf = new Map<string, number>();
  let labelCount = 0;
  for (const declaration of solids) {
    if (offsetOf.has(declaration.featureLayer)) continue;
    const layer = view.layer(declaration.featureLayer);
    offsetOf.set(layer.name, labelCount);
    featureLayers.push(layer);
    labelCount += layer.count;
  }

  // Labels on the package grid, by the kernel's rule.
  const fine: Labels = { first: new Int32Array(packageGrid.nx * packageGrid.ny).fill(-1), more: new Map() };
  for (const declaration of solids) {
    const offset = offsetOf.get(declaration.featureLayer) as number;
    for (const { rings, feature } of declaration.drawn) {
      const label = offset + feature;
      polygonCells(packageGrid, rings, (cell) => addLabel(fine, cell, label));
    }
  }
  // On the simulation grid: the cells the flood blocked, each held by every building of its fine cells.
  let labels: Labels;
  const of: number[] = [];
  if (factor === 1) {
    labels = fine;
    for (let k = 0; k < blocked.length; k += 1) {
      if ((blocked[k] === 1) !== ((fine.first[k] as number) >= 0)) {
        throw new Error(`query: cell ${k} is ${blocked[k] === 1 ? 'blocked with no footprint in it' : 'in a footprint and not blocked'}; the blocked cells given are not those of the footprints given`);
      }
    }
  } else {
    labels = { first: new Int32Array(nx * ny).fill(-1), more: new Map() };
    for (let r = 0; r < ny; r += 1) {
      for (let c = 0; c < nx; c += 1) {
        const cell = r * nx + c;
        if (blocked[cell] !== 1) continue;
        for (let dr = 0; dr < factor; dr += 1) {
          const base = (r * factor + dr) * packageGrid.nx + c * factor;
          for (let dc = 0; dc < factor; dc += 1) for (const label of labelsAt(fine, base + dc, of)) addLabel(labels, cell, label);
        }
        if ((labels.first[cell] as number) < 0) throw new Error(`query: cell ${cell} is blocked and holds no footprint; the blocked cells given are not those of the footprints given`);
      }
    }
  }

  // Rings: open cells that share a face with a blocked cell, for every building of that cell.
  const blockedPer = new Uint32Array(labelCount);
  for (let cell = 0; cell < nx * ny; cell += 1) for (const label of labelsAt(labels, cell, of)) blockedPer[label] = (blockedPer[label] as number) + 1;
  const ringFeature: number[] = [];
  const ringCell: number[] = [];
  const near: number[] = [];
  const steps: readonly (readonly [number, number])[] = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  for (let r = 0; r < ny; r += 1) {
    for (let c = 0; c < nx; c += 1) {
      const cell = r * nx + c;
      if (blocked[cell] === 1) continue;
      near.length = 0;
      for (const [dr, dc] of steps) {
        const rr = r + dr;
        const cc = c + dc;
        if (rr < 0 || rr >= ny || cc < 0 || cc >= nx) continue;
        const other = rr * nx + cc;
        if (blocked[other] !== 1) continue;
        for (const label of labelsAt(labels, other, of)) if (!near.includes(label)) near.push(label);
      }
      for (const label of near) {
        ringFeature.push(label);
        ringCell.push(cell);
      }
    }
  }

  const layers: LayerLink[] = [];
  const cellsOfLine = new Map<number, number>();
  /** The open cells a set of polylines passes through, with lengths; and the lengths blocked and off the grid. */
  const throughCells = (parts: readonly Float64Array[]): { cells: number[]; lengths: number[]; underSolids: number; outside: number } => {
    cellsOfLine.clear();
    let outside = 0;
    for (const part of parts) outside += lineCells(grid, part, cellsOfLine).outside;
    const cells: number[] = [];
    const lengths: number[] = [];
    let underSolids = 0;
    for (const [cell, length] of [...cellsOfLine.entries()].sort((a, b) => a[0] - b[0])) {
      if (blocked[cell] === 1) underSolids += length;
      else {
        cells.push(cell);
        lengths.push(length);
      }
    }
    return { cells, lengths, underSolids, outside };
  };
  const partsOf = (layer: ViewLayer, index: number): Float64Array[] => {
    const geometry = layer.geometryAt(index);
    return Array.from({ length: geometry.partCount }, (_, part) => geometry.part(part));
  };

  // Buildings.
  for (const layer of featureLayers) {
    const offset = offsetOf.get(layer.name) as number;
    const pairFeature: number[] = [];
    const pairCell: number[] = [];
    const status: (LinkStatus | null)[] = new Array<LinkStatus | null>(layer.count).fill(null);
    const own = new Uint32Array(layer.count);
    for (let k = 0; k < ringFeature.length; k += 1) {
      const label = ringFeature[k] as number;
      if (label < offset || label >= offset + layer.count) continue;
      pairFeature.push(label - offset);
      pairCell.push(ringCell[k] as number);
    }
    const ringCount = new Uint32Array(layer.count);
    for (const feature of pairFeature) ringCount[feature] = (ringCount[feature] as number) + 1;
    for (let feature = 0; feature < layer.count; feature += 1) {
      own[feature] = blockedPer[offset + feature] as number;
      if (!layer.present(feature)) continue;
      if ((own[feature] as number) > 0) {
        status[feature] = (ringCount[feature] as number) > 0 ? 'read' : 'enclosed';
        continue;
      }
      // It blocks no cell: read along its own outline, in the open cells.
      const along = throughCells(partsOf(layer, feature));
      for (const cell of along.cells) {
        pairFeature.push(feature);
        pairCell.push(cell);
      }
      status[feature] = along.cells.length > 0 ? 'read in its outline' : 'no cell';
    }
    // A removed building's cells are not read: it is not in the view.
    const keptFeature: number[] = [];
    const keptCell: number[] = [];
    for (let k = 0; k < pairFeature.length; k += 1) {
      if (status[pairFeature[k] as number] === null) continue;
      keptFeature.push(pairFeature[k] as number);
      keptCell.push(pairCell[k] as number);
    }
    const { start, cells } = grouped(layer.count, keptFeature, keptCell, null);
    layers.push({ layer: layer.name, kind: 'solids', start, cells, lengths: null, status, underSolids: null, outside: null, blockedCells: own });
  }

  // Lines.
  const linesAtCell = new Map<number, FeatureRef[]>();
  for (const layer of lineLayersOf(view)) {
    const pairFeature: number[] = [];
    const pairCell: number[] = [];
    const pairLength: number[] = [];
    const status: (LinkStatus | null)[] = new Array<LinkStatus | null>(layer.count).fill(null);
    const underSolids = new Float64Array(layer.count);
    const outside = new Float64Array(layer.count);
    for (let feature = 0; feature < layer.count; feature += 1) {
      if (!layer.present(feature)) continue;
      const along = throughCells(partsOf(layer, feature));
      underSolids[feature] = along.underSolids;
      outside[feature] = along.outside;
      const read = along.lengths.reduce((sum, length) => sum + length, 0);
      status[feature] = read > 0 ? 'read' : along.underSolids > 0 ? 'under solids' : along.outside > 0 ? 'outside the grid' : 'no cell';
      const ref: FeatureRef = { layer: layer.name, id: layer.idAt(feature) };
      along.cells.forEach((cell, k) => {
        pairFeature.push(feature);
        pairCell.push(cell);
        pairLength.push(along.lengths[k] as number);
        const here = linesAtCell.get(cell);
        if (here === undefined) linesAtCell.set(cell, [ref]);
        else here.push(ref);
      });
    }
    const { start, cells, lengths } = grouped(layer.count, pairFeature, pairCell, pairLength);
    layers.push({ layer: layer.name, kind: 'lines', start, cells, lengths, status, underSolids, outside, blockedCells: null });
  }

  return {
    grid,
    scenario: view.scenario,
    version: view.version,
    layers,
    linesAt: (cell: number) => [...(linesAtCell.get(cell) ?? [])],
    layerIdAt: (layer: string, index: number) => view.layer(layer).idAt(index),
    buildMs: performance.now() - started,
  };
}
