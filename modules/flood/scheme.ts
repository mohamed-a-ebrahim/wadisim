// The flood's scheme: its numbers, its inputs and the layout that the Float64
// reference (reference.ts) and the GPU solver (gpu.ts) share. ADR-004, Accepted
// (D-048), without the quantum of depth.
//
// The scheme is the local inertial approximation of the shallow water equations
// (Bates et al. 2010) in the stabilised form of de Almeida et al. 2012:
//
//   eta = h + z
//   h_f = max(eta_1, eta_2) - max(z_1, z_2)              cells 1 and 2 in the positive direction
//   q*  = theta q + (1 - theta)/2 (q_before + q_after)
//   theta = 1 - (1 - theta_0) sqrt(D / cap)             D: the depth the run gives (amendment 2)
//   q'  = ( q* - g h_f dt (eta_2 - eta_1)/dx ) / ( 1 + g dt n^2 |Q| / h_f^(7/3) )
//   |Q| = sqrt( q^2 + p^2 )                              p: the mean of the other component's old
//                                                        discharge on the four faces round this one
//                                                        (amendment 4; Courty et al. 2017, eq. 6 and 7)
//   |q'| <= h_donor dx/dt                                the donor limit
//   h'  = max( h + dt/dx (q_west - q_east + q_north - q_south) + source , 0 )
//
// A free outflow face moves a share of the way to critical flow each step, a
// fifth when the cap is D and the same rate per second otherwise:
//   q_out' = q_out + r ( h sqrt(g h) - q_out ),  from 0 to the donor limit
//   r = 1 - (1 - 0.2)^sqrt(D / cap)
//
// The layout. The grid of nx by ny cells gets a ring of one cell around it:
// W = nx + 2 by H = ny + 2. Grid cell (row r, column c) is ring cell
// (i = c + 1, j = r + 1); index = j * W + i. Rows run south and columns east
// (architecture 3.1). Discharge is stored per cell for two of its faces:
//   qx(i, j)  through the west face of cell (i, j), positive eastward
//   qy(i, j)  through the north face of cell (i, j), positive southward
// A face between a ring cell and a grid cell is an edge face. What leaves
// through it is added to the ring cell, which is how the volume that left is
// counted.
//
// Nothing here names a site, and nothing needs an absolute height: the bed is
// taken relative to its own lowest cell.

import { cellAt, cellCentreE, cellCentreN } from '../../kernel/frame/index';
import type { GridField, GridSpec } from '../../kernel/frame/index';

export const GRAVITY = 9.81;
/**
 * The weighting of the stabilised form (Fassoni-Andrade et al. 2018, equation
 * 11; experiment 008) in a run whose depth cap is its stabiliser depth. At a
 * higher cap the weighting follows `stabiliserFor` (ADR-004 amendment 2).
 */
export const THETA_0 = 0.9;
/** The time step is this share of the time a gravity wave takes to cross a cell at the depth cap. */
export const ALPHA = 0.7;
/** A face with this much flow depth or less carries nothing. */
export const DRY_DEPTH_M = 1e-3;
/** The share of the way to critical flow a free outflow face moves in one step, in a run whose depth cap is its stabiliser depth. */
export const EDGE_RELAX_0 = 0.2;
/** The depth cap is at most this many times the stabiliser depth, so theta stays from THETA_0 to 1 - (1 - THETA_0)/2. */
export const MAX_CAP_OVER_DEPTH = 4;
/** A blocked cell's bed is the highest bed of the grid plus this. */
export const BLOCKED_ABOVE_M = 100;
/** The outflow sums are read and restarted, and the guard looks, every this many steps. */
export const INTERVAL_STEPS = 1024;
/** The guard takes the largest depth of blocks of this many cells a side. */
export const GUARD_BLOCK = 8;
/** The most inflow segments and sources inside the grid one run may have, together. */
export const MAX_INFLOWS = 4;

/** A value over simulated time: straight lines between the points, constant before the first and after the last. */
export interface Table {
  /** Simulated seconds, increasing. */
  readonly times: readonly number[];
  readonly values: readonly number[];
}

/** A table with one value at all times. */
export function constantTable(value: number): Table {
  return { times: [0], values: [value] };
}

export function requireTable(table: Table, what: string): void {
  if (table.times.length < 1 || table.times.length !== table.values.length) {
    throw new Error(`flood: ${what} needs as many times as values, and at least one`);
  }
  for (let k = 0; k < table.times.length; k += 1) {
    const t = table.times[k] as number;
    const v = table.values[k] as number;
    if (!Number.isFinite(t) || !Number.isFinite(v)) throw new Error(`flood: ${what} holds a number that is not finite`);
    if (v < 0) throw new Error(`flood: ${what} holds a negative value, ${v}`);
    if (k > 0 && !(t > (table.times[k - 1] as number))) throw new Error(`flood: the times of ${what} must increase`);
  }
}

export function tableAt(table: Table, time: number): number {
  const { times, values } = table;
  const last = times.length - 1;
  if (time <= (times[0] as number)) return values[0] as number;
  if (time >= (times[last] as number)) return values[last] as number;
  let k = 1;
  while ((times[k] as number) < time) k += 1;
  const t0 = times[k - 1] as number;
  const t1 = times[k] as number;
  const share = (time - t0) / (t1 - t0);
  return (values[k - 1] as number) + share * ((values[k] as number) - (values[k - 1] as number));
}

export type Edge = 'north' | 'east' | 'south' | 'west';

/**
 * A stretch of one edge of the grid and what its faces do (architecture 7.2).
 * The stretch is given along the edge in frame coordinates: E for the north and
 * south edges, N for the east and west edges. A cell belongs to it when its
 * centre lies in the stretch. An edge no segment covers is closed. Where two
 * segments cover the same cell, the later one in the list holds.
 */
export type BoundarySegment =
  | { readonly edge: Edge; readonly from: number; readonly to: number; readonly kind: 'closed' }
  | { readonly edge: Edge; readonly from: number; readonly to: number; readonly kind: 'outflow' }
  | {
      readonly edge: Edge;
      readonly from: number;
      readonly to: number;
      readonly kind: 'inflow';
      /** Cubic metres per second over simulated time, spread evenly over the segment's unblocked cells. */
      readonly discharge: Table;
    };

/**
 * A source inside the grid (ADR-004 amendment 3): water that enters at cells
 * that need not be on an edge. Each point names the cell that holds it. A point
 * outside the grid, on a blocked cell, in a cell another point of the run
 * names, or in a cell an edge inflow feeds, is refused.
 */
export interface GridSource {
  /** Points in frame coordinates. */
  readonly at: readonly { readonly e: number; readonly n: number }[];
  /** Cubic metres per second over simulated time, spread evenly over the source's cells. */
  readonly discharge: Table;
}

export interface FloodInputs {
  readonly boundaries: readonly BoundarySegment[];
  /** Sources inside the grid. Absent: none. */
  readonly sources?: readonly GridSource[];
  /** Rain over the whole grid, in metres per second over simulated time. Null: none. */
  readonly rain: Table | null;
  /** Manning's n, one number for the whole grid. */
  readonly manning: number;
  /** The depth the time step is computed for, in metres. A run that passes it is stopped. */
  readonly depthCap: number;
  /**
   * D, the depth the stabiliser is referred to, in metres: what the run expects
   * (ADR-004 amendment 2). The depth cap is at least D and at most
   * MAX_CAP_OVER_DEPTH times D. It is part of a run's identity: two runs are
   * compared only at one D. With the cap equal to D the scheme's own numbers
   * hold, THETA_0 and EDGE_RELAX_0.
   */
  readonly stabiliserDepth: number;
  /**
   * The arrival depth, in metres (ADR-011, ruling 2: 0.10 m in step 4): with it
   * the flood keeps the largest depth of every cell and the time its depth first
   * reached this, after every step, and gives them as the reading `reached`.
   * On the GPU that is a fourth pass a step. Absent: nothing is kept, and a run
   * is what it was before step 4, to the bit. It is part of a run's identity.
   */
  readonly arrivalDepth?: number;
}

/** What a flood is created on. */
export interface FloodDomain {
  /** Bed height per cell of the simulation grid. Only differences of heights are used. */
  readonly bed: GridField<Float32Array>;
  /** 1 where the cell is blocked: one value per cell of the same grid. */
  readonly blocked: Uint8Array;
  /** A still water level to start from, on the bed's heights: depth = max(level - bed, 0). Absent: dry. */
  readonly initialLevel?: number;
}

/** The fixed time step: alpha dx / sqrt(g * depth cap). */
export function timeStepFor(cellSize: number, depthCap: number): number {
  return (ALPHA * cellSize) / Math.sqrt(GRAVITY * depthCap);
}

/** The two numbers of a run that follow its time step (ADR-004 amendment 2). */
export interface Stabiliser {
  /** The weight of a face's own discharge in the stabilised form. */
  readonly theta: number;
  /** The share of the way to critical flow a free outflow face moves in one step. */
  readonly edgeRelax: number;
}

/**
 * Theta and the edge relaxation of a run, computed once from its stabiliser
 * depth D and its depth cap. The mixing a face gets and the rate at which an
 * edge face relaxes are held per simulated second as the time step shrinks
 * with a higher cap:
 *
 *   s         = sqrt(D / cap) = dt / dt_at_D
 *   theta     = 1 - (1 - theta_0) s
 *   edgeRelax = 1 - (1 - EDGE_RELAX_0)^s
 *
 * With the cap equal to D, s is exactly 1 and the scheme's own numbers are
 * returned as they are, not recomputed: a run is then equal to the last bit to
 * the same run before the amendment (1 - (1 - 0.2) is not 0.2 in Float64).
 */
export function stabiliserFor(stabiliserDepth: number, depthCap: number, theta0: number = THETA_0): Stabiliser {
  const share = Math.sqrt(stabiliserDepth / depthCap);
  if (share === 1) return { theta: theta0, edgeRelax: EDGE_RELAX_0 };
  return { theta: 1 - (1 - theta0) * share, edgeRelax: 1 - Math.pow(1 - EDGE_RELAX_0, share) };
}

/**
 * The unit a source of depth is released in: one unit in the last place of
 * Float32 at the depth cap. Whole units add to a depth under the cap with no
 * rounding, except in the one step in which the depth passes a power of two.
 */
export function sourceUnit(depthCap: number): number {
  return 2 ** (Math.floor(Math.log2(depthCap)) - 23);
}

/** Adds a source up in Float64 and releases the whole units that are full. */
export interface SourceRelease {
  /** Adds `amount` metres and returns what is released in this step: whole units. */
  take(amount: number): number;
  /** Everything released so far, in metres. */
  readonly released: number;
  reset(): void;
}

export function createSourceRelease(unit: number): SourceRelease {
  let pending = 0;
  let released = 0;
  return {
    take(amount: number): number {
      pending += amount;
      const out = Math.floor(pending / unit) * unit;
      pending -= out;
      released += out;
      return out;
    },
    get released() {
      return released;
    },
    reset(): void {
      pending = 0;
      released = 0;
    },
  };
}

export function requireInputs(inputs: FloodInputs): void {
  if (!Number.isFinite(inputs.manning) || !(inputs.manning > 0)) {
    throw new Error(`flood: Manning's n must be a positive number, got ${String(inputs.manning)}`);
  }
  if (!Number.isFinite(inputs.depthCap) || !(inputs.depthCap > DRY_DEPTH_M)) {
    throw new Error(`flood: the depth cap must be a positive number of metres, got ${String(inputs.depthCap)}`);
  }
  const depth = inputs.stabiliserDepth;
  if (!Number.isFinite(depth) || !(depth > DRY_DEPTH_M)) {
    throw new Error(`flood: the stabiliser depth must be a positive number of metres, got ${String(depth)}`);
  }
  if (inputs.depthCap < depth || inputs.depthCap > MAX_CAP_OVER_DEPTH * depth) {
    throw new Error(
      `flood: the depth cap must be from the stabiliser depth to ${MAX_CAP_OVER_DEPTH} times it: a cap of ${inputs.depthCap} m with a stabiliser depth of ${depth} m is refused`,
    );
  }
  if (inputs.arrivalDepth !== undefined && !(Number.isFinite(inputs.arrivalDepth) && inputs.arrivalDepth > DRY_DEPTH_M)) {
    throw new Error(`flood: the arrival depth must be a number of metres above the dry depth of ${DRY_DEPTH_M} m, got ${String(inputs.arrivalDepth)}`);
  }
  if (inputs.rain !== null) requireTable(inputs.rain, 'the rain');
  for (const segment of inputs.boundaries) {
    if (!Number.isFinite(segment.from) || !Number.isFinite(segment.to)) {
      throw new Error('flood: a boundary segment needs two finite ends');
    }
    if (segment.kind === 'inflow') requireTable(segment.discharge, 'an inflow');
  }
  for (const source of inputs.sources ?? []) {
    requireTable(source.discharge, 'a source');
    if (source.at.length < 1) throw new Error('flood: a source needs at least one point');
  }
}

/** The static part of a run on the ring grid: what both solvers are built from. */
export interface Layout {
  readonly grid: GridSpec;
  readonly W: number;
  readonly H: number;
  /**
   * Bed with the ring (0 there), relative to the lowest cell, blocked cells
   * raised. The values are Float32 numbers, so both solvers see the same bed.
   */
  readonly bed: Float32Array;
  /** Initial depth with the ring, in Float64. */
  readonly depth: Float64Array;
  /**
   * One number per ring cell. On a ring cell: 1 when the edge face beside it is
   * a free outflow, 0 when it is closed. On a grid cell: the number of the
   * inflow segment or of the source that feeds it, from 1, or 0.
   */
  readonly codes: Uint8Array;
  /** The inflow segments, then the sources inside the grid, in the order of their numbers. */
  readonly inflows: readonly { readonly discharge: Table; readonly cells: number }[];
  /** The bed height that the relative bed is 0 at. */
  readonly bedOffset: number;
}

const EDGE_KIND = { closed: 0, outflow: 1, inflow: 2 } as const;

/** Builds the layout. Throws when the domain and the inputs do not fit together. */
export function createLayout(domain: FloodDomain, inputs: FloodInputs): Layout {
  requireInputs(inputs);
  const grid = domain.bed.grid;
  const { nx, ny } = grid;
  const source = domain.bed.values;
  if (source.length !== nx * ny || domain.blocked.length !== nx * ny) {
    throw new Error('flood: the bed and the blocked cells must hold one value per cell of the grid');
  }
  const W = nx + 2;
  const H = ny + 2;

  // The bed relative to its lowest cell, the subtraction done in Float64.
  let lowest = Number.POSITIVE_INFINITY;
  let highest = Number.NEGATIVE_INFINITY;
  let open = 0;
  for (let k = 0; k < source.length; k += 1) {
    const z = source[k] as number;
    if (!Number.isFinite(z)) throw new Error('flood: the bed holds a height that is not finite');
    if (z < lowest) lowest = z;
    if (z > highest) highest = z;
    if (domain.blocked[k] !== 1) open += 1;
  }
  if (open === 0) throw new Error('flood: every cell of the grid is blocked');
  const blockedBed = highest - lowest + BLOCKED_ABOVE_M;
  const level = domain.initialLevel === undefined ? null : domain.initialLevel - lowest;

  const bed = new Float32Array(W * H);
  const depth = new Float64Array(W * H);
  for (let r = 0; r < ny; r += 1) {
    for (let c = 0; c < nx; c += 1) {
      const k = (r + 1) * W + (c + 1);
      if (domain.blocked[r * nx + c] === 1) {
        bed[k] = blockedBed;
      } else {
        bed[k] = (source[r * nx + c] as number) - lowest;
        if (level !== null) depth[k] = Math.max(level - (bed[k] as number), 0);
      }
    }
  }

  // What each edge face does, and which segment it belongs to. Later segments
  // replace earlier ones.
  const edges: Record<Edge, { kind: Uint8Array; segment: Int32Array }> = {
    north: { kind: new Uint8Array(nx), segment: new Int32Array(nx).fill(-1) },
    south: { kind: new Uint8Array(nx), segment: new Int32Array(nx).fill(-1) },
    west: { kind: new Uint8Array(ny), segment: new Int32Array(ny).fill(-1) },
    east: { kind: new Uint8Array(ny), segment: new Int32Array(ny).fill(-1) },
  };
  inputs.boundaries.forEach((segment, index) => {
    const low = Math.min(segment.from, segment.to);
    const high = Math.max(segment.from, segment.to);
    const along = segment.edge === 'north' || segment.edge === 'south';
    const count = along ? nx : ny;
    const target = edges[segment.edge];
    for (let a = 0; a < count; a += 1) {
      const centre = along ? cellCentreE(grid, a) : cellCentreN(grid, a);
      if (centre < low || centre > high) continue;
      target.kind[a] = EDGE_KIND[segment.kind];
      target.segment[a] = index;
    }
  });

  // The grid cell and the ring cell of position `a` on an edge.
  const cellsOf = (edge: Edge, a: number): { cell: number; ring: number; blocked: boolean } => {
    const r = edge === 'north' ? 0 : edge === 'south' ? ny - 1 : a;
    const c = edge === 'west' ? 0 : edge === 'east' ? nx - 1 : a;
    const cell = (r + 1) * W + (c + 1);
    const ring = edge === 'north' ? cell - W : edge === 'south' ? cell + W : edge === 'west' ? cell - 1 : cell + 1;
    return { cell, ring, blocked: domain.blocked[r * nx + c] === 1 };
  };

  const codes = new Uint8Array(W * H);
  // The inflow segments that feed at least one cell, numbered from 1 in list order.
  const numberOf = new Map<number, number>();
  const cellCounts: number[] = [];
  for (const edge of ['north', 'east', 'south', 'west'] as const) {
    const { kind, segment } = edges[edge];
    for (let a = 0; a < kind.length; a += 1) {
      const { cell, ring, blocked } = cellsOf(edge, a);
      if (kind[a] === EDGE_KIND.outflow) codes[ring] = 1;
      if (kind[a] !== EDGE_KIND.inflow || blocked) continue;
      const index = segment[a] as number;
      let number = numberOf.get(index);
      if (number === undefined) {
        number = numberOf.size + 1;
        numberOf.set(index, number);
        cellCounts.push(0);
      }
      if (codes[cell] !== 0 && codes[cell] !== number) {
        throw new Error('flood: a corner cell is fed by two inflow segments');
      }
      if (codes[cell] === 0) {
        codes[cell] = number;
        cellCounts[number - 1] = (cellCounts[number - 1] as number) + 1;
      }
    }
  }
  const inflows: { discharge: Table; cells: number }[] = [];
  inputs.boundaries.forEach((segment, index) => {
    if (segment.kind !== 'inflow') return;
    const number = numberOf.get(index);
    if (number === undefined) {
      throw new Error(`flood: inflow segment ${index} on the ${segment.edge} edge covers no cell that is not blocked`);
    }
    inflows[number - 1] = { discharge: segment.discharge, cells: cellCounts[number - 1] as number };
  });
  // The sources inside the grid take the next numbers (ADR-004 amendment 3).
  (inputs.sources ?? []).forEach((source, index) => {
    const number = inflows.length + 1;
    for (const point of source.at) {
      const where = cellAt(grid, point.e, point.n);
      if (where === null) throw new Error(`flood: source ${index} has a point outside the grid, at E ${point.e}, N ${point.n}`);
      if (domain.blocked[where.row * nx + where.col] === 1) {
        throw new Error(`flood: source ${index} has a point on a blocked cell, row ${where.row}, column ${where.col}`);
      }
      const cell = (where.row + 1) * W + (where.col + 1);
      if (codes[cell] !== 0) {
        throw new Error(`flood: the cell at row ${where.row}, column ${where.col} is fed twice: by source ${index} and by another point, source or inflow segment`);
      }
      codes[cell] = number;
    }
    inflows.push({ discharge: source.discharge, cells: source.at.length });
  });
  if (inflows.length > MAX_INFLOWS) {
    throw new Error(`flood: ${inflows.length} inflow segments and sources, and a run may have ${MAX_INFLOWS} in all`);
  }

  return { grid, W, H, bed, depth, codes, inflows, bedOffset: lowest };
}

/** The four terms of the volume balance, in cubic metres. */
export interface FloodVolumes {
  /** What came in through inflow segments and sources inside the grid: the units released, summed in Float64. */
  readonly inflow: number;
  /** What came in as rain. */
  readonly rain: number;
  /** Water on the grid's cells. */
  readonly stored: number;
  /** What left through free outflow faces. */
  readonly out: number;
  /** What the clamp at zero depth made. Counted by the reference; null on the GPU, which cannot count it. */
  readonly clamped: number | null;
  /** stored + out - inflow - rain: 0 when nothing is made or lost. On the GPU the clamp's volume is in it. */
  readonly balance: number;
}

/** The discharge of every face, on the ring grid: index = j * width + i. */
export interface FloodDischarge {
  readonly width: number;
  readonly height: number;
  /** Through the west face of each ring cell, positive eastward, in square metres per second. */
  readonly qx: Float32Array;
  /** Through the north face of each ring cell, positive southward. */
  readonly qy: Float32Array;
}

/**
 * What a run kept of every cell, after every step (ADR-011, section 1). On the
 * GPU in Float32; the reference keeps Float64 and gives them as Float32.
 */
export interface FloodReached {
  /** The arrival depth of the run, in metres. */
  readonly arrivalDepth: number;
  /** The largest depth of each cell after any step since the accumulation began, in metres. */
  readonly largest: GridField<Float32Array>;
  /** The simulated time, after a step, at which the cell's depth first was the arrival depth or more; -1: not reached. */
  readonly arrival: GridField<Float32Array>;
}

/** What a flood can be asked for (ADR-004, section 10). */
export interface FloodReadings {
  /** Water depth per cell of the simulation grid, in metres. */
  readonly depth: GridField<Float32Array>;
  readonly discharge: FloodDischarge;
  readonly volumes: FloodVolumes;
  /** The guard's number: the largest depth on the grid, in metres. */
  readonly deepest: number;
  /** The largest depth and the arrival time of every cell. Refused by a run with no arrival depth. */
  readonly reached: FloodReached;
}

/** Why a run was stopped: its depth passed the cap its time step was computed for. */
export interface FloodStop {
  readonly runId: string;
  /** The step at which the depth was found over the cap. */
  readonly steps: number;
  readonly time: number;
  readonly depth: number;
  readonly depthCap: number;
}
