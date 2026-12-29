// Experiment 009, task E: the cases of rungs 1 to 4 of the verification ladder
// (architecture 7.3) and their tolerances, as direction fixed them on
// 2026-11-14 (ADR-004, "Tolerances for rungs 1 to 4"), before any rung was run.
//
// Made by formulas, so Node and the page build the same arrays. The beds stand
// at made-up heights around 50 m, so that the flood's own subtraction of the
// lowest bed is exercised.

import { createGridField, createGridSpec } from '../../../kernel/frame/index';
import { constantTable } from '../../../modules/flood/index';
import type { FloodDomain, FloodInputs } from '../../../modules/flood/index';

/** Fixed by direction. Not to be changed here: a rung that misses one is reported as failed. */
export const TOLERANCES = {
  rung1: {
    steps: [1000, 10000],
    reference: { largestQ: 1e-10, depthChange: 1e-10 },
    gpu: { largestQ: 1e-4, depthChange: 1e-5 },
  },
  rung2: { reference: 1e-4, gpu: 1e-3 },
  rung3: { reference: 1e-3, gpu: 1e-3 },
  rung4: {
    after500: { largest: 1e-3, mean: 1e-5, stored: 1e-4 },
    after5000: { largest: 5e-3, stored: 1e-3 },
  },
} as const;

export interface LadderCase {
  readonly name: string;
  readonly domain: FloodDomain;
  readonly inputs: FloodInputs;
}

const N = 64;
const BASE_M = 50;
const MANNING = 0.035;
// The cap is the stabiliser depth in every case, so the scheme's own numbers hold (ADR-004 amendment 2).
const DEPTH_CAP_M = 10;
const closed: FloodInputs = { boundaries: [], rain: null, manning: MANNING, depthCap: DEPTH_CAP_M, stabiliserDepth: DEPTH_CAP_M };

/** The uneven bed of experiment 008's small cases: smooth bumps with a few sharp steps, falling to the south and east. */
function unevenBed(fallSouth: number, fallEast: number): Float32Array {
  const bed = new Float32Array(N * N);
  for (let r = 0; r < N; r += 1) {
    for (let c = 0; c < N; c += 1) {
      const bumps = 0.6 * Math.sin(c * 0.37) * Math.cos(r * 0.23) + 0.35 * Math.sin((c + 2 * r) * 0.11);
      const steps = ((c * 7 + r * 13) % 11) * 0.02;
      const valley = 0.0025 * (c - 31.5) * (c - 31.5);
      bed[r * N + c] = BASE_M + 3 + bumps + steps + valley + fallSouth * (N - 1 - r) + fallEast * (N - 1 - c);
    }
  }
  return bed;
}

/** Two blocks of blocked cells, one of them touching the east edge, as in experiment 008. */
function blocks(): Uint8Array {
  const blocked = new Uint8Array(N * N);
  for (let r = 20; r < 28; r += 1) for (let c = 26; c < 32; c += 1) blocked[r * N + c] = 1;
  for (let r = 40; r < 46; r += 1) for (let c = 58; c < N; c += 1) blocked[r * N + c] = 1;
  return blocked;
}

const squareGrid = createGridSpec({ westE: 0, northN: N, cellSize: 1, nx: N, ny: N });

/**
 * Rung 1. A still level over an uneven bed with islands above the level and
 * blocked cells; every edge closed.
 */
export function lakeAtRest(): LadderCase {
  return {
    name: 'rung 1: lake at rest, 64 x 64',
    domain: { bed: createGridField(squareGrid, unevenBed(0, 0)), blocked: blocks(), initialLevel: BASE_M + 3.6 },
    inputs: closed,
  };
}

export const RAIN_MM_PER_HOUR = 50;
export const RAIN_SECONDS = 3600;
export const AFTER_RAIN_SECONDS = 600;

/**
 * Rung 2. The same grid with slopes and a hollow, every edge closed, dry at the
 * start: rain for one hour, then ten minutes with none.
 */
export function closedBasin(): LadderCase {
  const bed = unevenBed(0.03, 0.12);
  for (let r = 0; r < N; r += 1) {
    for (let c = 0; c < N; c += 1) {
      const distance2 = (r - 18) * (r - 18) + (c - 14) * (c - 14);
      bed[r * N + c] = (bed[r * N + c] as number) - 0.8 * Math.exp(-distance2 / 30);
    }
  }
  const rate = RAIN_MM_PER_HOUR / 1000 / 3600;
  return {
    name: 'rung 2: closed basin with rain, 64 x 64',
    domain: { bed: createGridField(squareGrid, bed), blocked: blocks() },
    // The rain ends within a thousandth of a second.
    inputs: { ...closed, rain: { times: [0, RAIN_SECONDS, RAIN_SECONDS + 0.001], values: [rate, rate, 0] } },
  };
}

export const CHANNEL = {
  length: 2000,
  width: 10,
  slope: 0.002,
  /** Cubic metres per second per metre of width. */
  unitDischarge: 1.2778,
  manning: MANNING,
  /** The reach the depth is compared over, in metres from the inflow. */
  reach: [100, 500],
  /** The depth is steady when no cell changes by more than this over `steadySeconds`. */
  steadyChange: 1e-6,
  steadySeconds: 100,
  /** The run is given up at this many simulated seconds, steady or not. */
  giveUpSeconds: 20000,
  /**
   * Rung 3 on the GPU (direction's ruling 2 of step 3 session 3, fixed on
   * 2026-11-14 before the run): the change of a cell's depth over
   * `steadySeconds`, divided by one unit in the last place of Float32 at that
   * cell's water level, is taken at the two windows that end at these simulated
   * seconds. It passes at `grainUnits` or less in every compared cell, with no
   * growth from the first window to the second.
   */
  grainSeconds: [10000, 20000],
  grainUnits: 4,
} as const;

/** The depth of uniform flow for the channel's discharge, from Manning's formula for a wide channel. */
export function normalDepth(): number {
  return ((CHANNEL.unitDischarge * CHANNEL.manning) / Math.sqrt(CHANNEL.slope)) ** (3 / 5);
}

/**
 * Rung 3. A sloped channel with closed sides, a steady inflow at its top and a
 * free outflow at its bottom, dry at the start. Once flowing south, once east.
 */
export function channel(direction: 'south' | 'east'): LadderCase {
  const { length, width, slope, unitDischarge } = CHANNEL;
  const south = direction === 'south';
  const nx = south ? width : length;
  const ny = south ? length : width;
  const grid = createGridSpec({ westE: 0, northN: ny, cellSize: 1, nx, ny });
  const bed = new Float32Array(nx * ny);
  for (let r = 0; r < ny; r += 1) {
    for (let c = 0; c < nx; c += 1) {
      const along = south ? r : c;
      bed[r * nx + c] = BASE_M + slope * (length - 1 - along);
    }
  }
  const discharge = constantTable(unitDischarge * width);
  // The stretch across the channel covers every cell of the edge.
  const across = { from: 0, to: width };
  return {
    name: `rung 3: uniform flow, ${length} x ${width}, flowing ${direction}`,
    domain: { bed: createGridField(grid, bed), blocked: new Uint8Array(nx * ny) },
    inputs: {
      ...closed,
      boundaries: south
        ? [
            { edge: 'north', ...across, kind: 'inflow', discharge },
            { edge: 'south', ...across, kind: 'outflow' },
          ]
        : [
            { edge: 'west', ...across, kind: 'inflow', discharge },
            { edge: 'east', ...across, kind: 'outflow' },
          ],
    },
  };
}

/**
 * Rung 4. The small inflow case of experiment 008: 8 cubic metres per second
 * into columns 44 to 51 of the north row of a bed that falls south and east,
 * dry at the start. Every edge is a free outflow, as it was there, and the
 * inflow cells' own edge faces are closed.
 */
export function smallInflow(): LadderCase {
  const all = { from: 0, to: N };
  return {
    name: 'rung 4: small inflow, 64 x 64',
    domain: { bed: createGridField(squareGrid, unevenBed(0.03, 0.12)), blocked: blocks() },
    inputs: {
      ...closed,
      boundaries: [
        { edge: 'north', ...all, kind: 'outflow' },
        { edge: 'east', ...all, kind: 'outflow' },
        { edge: 'south', ...all, kind: 'outflow' },
        { edge: 'west', ...all, kind: 'outflow' },
        { edge: 'north', from: 44, to: 52, kind: 'inflow', discharge: constantTable(8) },
      ],
    },
  };
}
