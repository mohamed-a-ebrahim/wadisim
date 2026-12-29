// Experiment 014: a test of the benchmark as a domain and inputs of the flood
// module, built from what prepare.py wrote. A benchmark reaches the engine as
// the ladder's cases do: from an experiment, with no site package (D-061).
//
// Shared by Node (node/run.test.ts) and the page (page.ts): nothing here reads
// a file.

import { createGridField, createGridSpec } from '../../../kernel/frame/index';
import type { BoundarySegment, FloodDomain, FloodInputs, GridSource, Table } from '../../../modules/flood/index';

export interface CasePoint {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly row: number;
  readonly col: number;
  /** The bed of the point's cell, in metres. */
  readonly bed: number;
}

export interface CaseSpec {
  readonly test: number;
  readonly grid: { readonly westE: number; readonly northN: number; readonly cellSize: number; readonly nx: number; readonly ny: number };
  readonly manning: number;
  readonly untilSeconds: number;
  /** The series is sampled at the first step at or after each multiple of this. */
  readonly sampleSeconds: number;
  /** Test 4: the times at which the front's shape is taken. */
  readonly gridSeconds?: readonly number[];
  readonly inflow:
    | { readonly kind: 'edge'; readonly edge: 'north' | 'east' | 'south' | 'west'; readonly from: number; readonly to: number; readonly discharge: Table; readonly volumeM3: number }
    | { readonly kind: 'source'; readonly cells: readonly { readonly row: number; readonly col: number; readonly e: number; readonly n: number }[]; readonly discharge: Table; readonly volumeM3: number };
  readonly points: readonly CasePoint[];
}

/** The depths a run may be referred to (the depth rule of experiment 012, accepted in D-061). */
export const DEPTH_LADDER = [1, 2, 5, 10, 20] as const;

/**
 * D of each test by the depth rule: the smallest of the ladder that is at
 * least 1.25 times the largest depth known before the lab runs the test.
 * Test 2: none known, so 1 m. Test 4: 0.54 m (Zenodo, `acc`). Test 5: 6.14 m.
 */
export const FIRST_DEPTH: Readonly<Record<number, number>> = { 2: 1, 4: 1, 5: 10 };

/** The next D after a run the guard stopped; null when the ladder has no more. */
export function nextDepth(depth: number): number | null {
  const k = DEPTH_LADDER.indexOf(depth as (typeof DEPTH_LADDER)[number]);
  return k < 0 || k === DEPTH_LADDER.length - 1 ? null : (DEPTH_LADDER[k + 1] as number);
}

/** The domain and the inputs of a test. The cap is D, so theta is theta_0 (the yardstick's settings). */
export function buildCase(spec: CaseSpec, bed: Float32Array, blocked: Uint8Array | null, depth: number): { domain: FloodDomain; inputs: FloodInputs } {
  const grid = createGridSpec(spec.grid);
  const cells = grid.nx * grid.ny;
  if (bed.length !== cells) throw new Error(`experiment 014: the bed holds ${bed.length} values, the grid has ${cells} cells`);
  if (blocked !== null && blocked.length !== cells) throw new Error('experiment 014: the blocked cells do not fit the grid');
  const boundaries: BoundarySegment[] = [];
  const sources: GridSource[] = [];
  if (spec.inflow.kind === 'edge') {
    boundaries.push({ edge: spec.inflow.edge, from: spec.inflow.from, to: spec.inflow.to, kind: 'inflow', discharge: spec.inflow.discharge });
  } else {
    sources.push({ at: spec.inflow.cells.map((cell) => ({ e: cell.e, n: cell.n })), discharge: spec.inflow.discharge });
  }
  return {
    domain: { bed: createGridField(grid, bed), blocked: blocked ?? new Uint8Array(cells) },
    // Every edge is closed: an edge no segment covers is.
    inputs: { boundaries, sources, rain: null, manning: spec.manning, depthCap: depth, stabiliserDepth: depth },
  };
}

/** The integral of a table from its first time to `until`, exactly, for a table of straight lines. */
export function tableIntegral(table: Table, until: number): number {
  let sum = 0;
  for (let k = 0; k + 1 < table.times.length; k += 1) {
    const t0 = table.times[k] as number;
    const t1 = Math.min(table.times[k + 1] as number, until);
    if (t1 <= t0) break;
    const v0 = table.values[k] as number;
    const v1 = (table.values[k] as number) + (((table.values[k + 1] as number) - v0) * (t1 - t0)) / ((table.times[k + 1] as number) - t0);
    sum += 0.5 * (v0 + v1) * (t1 - t0);
  }
  const last = table.times.length - 1;
  if (until > (table.times[last] as number)) sum += (table.values[last] as number) * (until - (table.times[last] as number));
  return sum;
}
