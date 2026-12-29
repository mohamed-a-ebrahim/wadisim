// Experiment 009, task E: what each rung measures, written once for any flood
// that is a `Simulation`: the Float64 reference in Node and the GPU solver in
// the page. Only the contract's readings are used here.

import type { Simulation } from '../../../kernel/sim/index';
import type { FloodInputs, FloodReadings } from '../../../modules/flood/index';
import { AFTER_RAIN_SECONDS, CHANNEL, RAIN_SECONDS, normalDepth } from './cases';

export type Flood = Simulation<FloodInputs, FloodReadings>;

/** The largest |q| over every face, in square metres per second. */
export async function largestDischarge(flood: Flood): Promise<number> {
  const { qx, qy } = (await flood.read('discharge')).value;
  let largest = 0;
  for (let k = 0; k < qx.length; k += 1) largest = Math.max(largest, Math.abs(qx[k] as number), Math.abs(qy[k] as number));
  return largest;
}

/** The largest difference between two depth fields, in metres. */
export function largestDifference(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let largest = 0;
  for (let k = 0; k < a.length; k += 1) largest = Math.max(largest, Math.abs((a[k] as number) - (b[k] as number)));
  return largest;
}

/** Rung 1 through the readings, as the GPU is measured: Float32 values. */
export async function lakeThroughReadings(flood: Flood, stepsAt: readonly number[]): Promise<{ steps: number; largestQ: number; depthChange: number }[]> {
  const start = (await flood.read('depth')).value.values;
  const rows = [];
  let taken = 0;
  for (const steps of stepsAt) {
    flood.advance(steps - taken);
    taken = steps;
    const depth = (await flood.read('depth')).value.values;
    rows.push({ steps, largestQ: await largestDischarge(flood), depthChange: largestDifference(depth, start) });
  }
  return rows;
}

export interface BasinResult {
  readonly steps: number;
  readonly simulatedSeconds: number;
  /** Cubic metres. */
  readonly rainReleased: number;
  readonly stored: number;
  readonly out: number;
  /** Null where the solver cannot count it. */
  readonly clamped: number | null;
  /** |stored - rain released| / rain released. */
  readonly relativeError: number;
}

/** Rung 2: rain for an hour, ten minutes without, and what is left of it. */
export async function closedBasinRun(flood: Flood): Promise<BasinResult> {
  const steps = Math.ceil((RAIN_SECONDS + AFTER_RAIN_SECONDS) / flood.nextStep);
  // In pieces, so that a GPU's queue is not handed fifty thousand steps at once.
  let left = steps;
  while (left > 0) {
    const batch = Math.min(left, 2000);
    flood.advance(batch);
    left -= batch;
    await flood.read('deepest');
  }
  const reading = await flood.read('volumes');
  const { rain, stored, out, clamped } = reading.value;
  return {
    steps: reading.stamp.steps,
    simulatedSeconds: reading.stamp.time,
    rainReleased: rain,
    stored,
    out,
    clamped,
    relativeError: Math.abs(stored - rain) / rain,
  };
}

/** One unit in the last place of a Float32 of this size, in the same unit as the value. */
export function float32Unit(value: number): number {
  const size = Math.abs(Math.fround(value));
  if (size === 0) return 2 ** -149;
  return 2 ** (Math.floor(Math.log2(size)) - 23);
}

/** The cell whose depth moved most, counted in units in the last place of Float32 at its water level. */
export interface GrainCell {
  /** The change of depth over the window divided by one unit at the cell's water level. */
  readonly units: number;
  /** The change of depth over the window, metres. */
  readonly change: number;
  /** Cells from the inflow, and across the channel. */
  readonly along: number;
  readonly across: number;
  readonly depth: number;
  /** The bed as the solver holds it: above the lowest cell of the grid, in Float32. */
  readonly bed: number;
  readonly waterLevel: number;
  readonly unitAtDepth: number;
  readonly unitAtBed: number;
  readonly unitAtWaterLevel: number;
}

export interface GrainReading {
  /** The window ends here. */
  readonly steps: number;
  readonly simulatedSeconds: number;
  readonly windowSeconds: number;
  /** Over the cells compared with Manning, 100 to 500 m from the inflow: the verdict's cells. */
  readonly reach: GrainCell;
  /** Over every cell of the channel, beside it. */
  readonly channel: GrainCell;
  /** The plain reading: the largest change of depth of any cell over the window, metres. */
  readonly largestChange: number;
}

export interface GrainResult {
  readonly readings: GrainReading[];
  readonly limitUnits: number;
  /** Every compared cell is within the limit at both windows. */
  readonly within: boolean;
  /** The second window's largest number is not above the first's. */
  readonly noGrowth: boolean;
  readonly passed: boolean;
}

export interface ChannelResult {
  /** By the case's own test: no cell changes by more than 10^-6 m in 100 s. */
  readonly steady: boolean;
  /** When that test was first met, or null. */
  readonly steadyAtSeconds: number | null;
  readonly steps: number;
  readonly simulatedSeconds: number;
  /** The largest change of depth of a cell over the last 100 simulated seconds. */
  readonly lastChange: number;
  readonly normalDepth: number;
  /** Largest |h - h_n| / h_n over the reach, when the depth was first steady, or at the bound. */
  readonly relativeError: number;
  /** The smallest and the largest depth over the reach. */
  readonly reachDepth: readonly [number, number];
  /** The depth along the middle of the channel every 100 m, from the inflow. */
  readonly profile: number[];
  /** With `grainBed`: the movement counted in units in the last place of Float32. */
  readonly grain: GrainResult | null;
}

/**
 * Rung 3: run until the depth is steady, then compare the reach with Manning.
 *
 * With `grainBed` (the case's bed, as given to the solver) the run goes on to
 * the bound whether steady or not, and the movement of the depth is counted in
 * units in the last place of Float32 at the two windows of `CHANNEL.grainSeconds`.
 * The comparison with Manning is still of the moment the depth was first
 * steady, or of the bound.
 */
export async function channelRun(flood: Flood, direction: 'south' | 'east', grainBed: Float32Array | null = null): Promise<ChannelResult> {
  const { length, width, reach, steadyChange, steadySeconds, giveUpSeconds, grainSeconds, grainUnits } = CHANNEL;
  const perCheck = Math.ceil(steadySeconds / flood.nextStep);
  const south = direction === 'south';
  const nx = south ? width : length;
  const at = (along: number, across: number): number => (south ? along * nx + across : across * nx + along);
  const inReach = (along: number): boolean => along + 0.5 >= reach[0] && along + 0.5 <= reach[1];

  // The bed as the solver holds it: relative to its lowest cell, subtracted in Float64, then Float32.
  let lowest = Number.POSITIVE_INFINITY;
  if (grainBed !== null) for (const value of grainBed) lowest = Math.min(lowest, value);
  const grainOf = (now: Float32Array, before: Float32Array, stamp: { steps: number; time: number }): GrainReading => {
    const bed = grainBed as Float32Array;
    const none: GrainCell = { units: -1, change: 0, along: -1, across: -1, depth: 0, bed: 0, waterLevel: 0, unitAtDepth: 0, unitAtBed: 0, unitAtWaterLevel: 0 };
    let inReachWorst = none;
    let anywhereWorst = none;
    let largestChange = 0;
    for (let along = 0; along < length; along += 1) {
      for (let across = 0; across < width; across += 1) {
        const k = at(along, across);
        const depth = now[k] as number;
        const change = Math.abs(depth - (before[k] as number));
        largestChange = Math.max(largestChange, change);
        const z = Math.fround((bed[k] as number) - lowest);
        const level = Math.fround(depth + z);
        const unit = float32Unit(level);
        const units = change / unit;
        if (units > anywhereWorst.units || (inReach(along) && units > inReachWorst.units)) {
          const cell: GrainCell = { units, change, along, across, depth, bed: z, waterLevel: level, unitAtDepth: float32Unit(depth), unitAtBed: float32Unit(z), unitAtWaterLevel: unit };
          if (units > anywhereWorst.units) anywhereWorst = cell;
          if (inReach(along) && units > inReachWorst.units) inReachWorst = cell;
        }
      }
    }
    return { steps: stamp.steps, simulatedSeconds: stamp.time, windowSeconds: perCheck * flood.nextStep, reach: inReachWorst, channel: anywhereWorst, largestChange };
  };

  let previous: Float32Array | null = null;
  let lastChange = Number.POSITIVE_INFINITY;
  let stamp = { steps: 0, time: 0 };
  let depth = new Float32Array(0);
  // The depth the reach is compared at: of the first steady moment, or of the bound.
  let compared: Float32Array | null = null;
  let steadyAt: number | null = null;
  const readings: GrainReading[] = [];
  while (stamp.time < giveUpSeconds) {
    flood.advance(perCheck);
    const reading = await flood.read('depth');
    depth = reading.value.values;
    stamp = reading.stamp;
    if (previous !== null) {
      lastChange = largestDifference(depth, previous);
      if (lastChange < steadyChange && steadyAt === null) {
        steadyAt = stamp.time;
        compared = depth;
        if (grainBed === null) break;
      }
      const due = grainSeconds[readings.length];
      if (grainBed !== null && due !== undefined && stamp.time >= due) readings.push(grainOf(depth, previous, stamp));
    }
    previous = depth;
  }
  const comparedDepth = compared ?? depth;
  const hn = normalDepth();
  let worst = 0;
  let low = Number.POSITIVE_INFINITY;
  let high = 0;
  for (let along = 0; along < length; along += 1) {
    if (!inReach(along)) continue;
    for (let across = 0; across < width; across += 1) {
      const h = comparedDepth[at(along, across)] as number;
      worst = Math.max(worst, Math.abs(h - hn) / hn);
      low = Math.min(low, h);
      high = Math.max(high, h);
    }
  }
  const profile: number[] = [];
  for (let along = 0; along < length; along += 100) profile.push(comparedDepth[at(along, Math.floor(width / 2))] as number);
  profile.push(comparedDepth[at(length - 1, Math.floor(width / 2))] as number);
  let grain: GrainResult | null = null;
  if (grainBed !== null) {
    const complete = readings.length === grainSeconds.length;
    const within = complete && readings.every((entry) => entry.reach.units <= grainUnits);
    const noGrowth = complete && (readings[1] as GrainReading).reach.units <= (readings[0] as GrainReading).reach.units;
    grain = { readings, limitUnits: grainUnits, within, noGrowth, passed: within && noGrowth };
  }
  return {
    steady: steadyAt !== null,
    steadyAtSeconds: steadyAt,
    steps: stamp.steps,
    simulatedSeconds: stamp.time,
    lastChange,
    normalDepth: hn,
    relativeError: worst,
    reachDepth: [low, high],
    profile,
    grain,
  };
}

export interface Comparison {
  readonly steps: number;
  /** Largest difference of depth in a cell, metres. */
  readonly largest: number;
  /** Mean difference over the cells that are wet (1 mm or more) in either field. */
  readonly meanWet: number;
  /** Mean difference over every cell. */
  readonly meanAll: number;
  readonly wetCells: number;
  /** |stored - stored of the other| / stored of the other. */
  readonly stored: number;
  readonly storedHere: number;
  readonly storedThere: number;
}

/** Rung 4: two depth fields of the same step, cell by cell. `there` is what `here` is measured against. */
export function compareDepths(steps: number, here: ArrayLike<number>, there: ArrayLike<number>, cellArea: number): Comparison {
  let largest = 0;
  let sumWet = 0;
  let sumAll = 0;
  let wet = 0;
  let storedHere = 0;
  let storedThere = 0;
  for (let k = 0; k < here.length; k += 1) {
    const a = here[k] as number;
    const b = there[k] as number;
    const difference = Math.abs(a - b);
    largest = Math.max(largest, difference);
    sumAll += difference;
    if (a >= 1e-3 || b >= 1e-3) {
      wet += 1;
      sumWet += difference;
    }
    storedHere += a;
    storedThere += b;
  }
  storedHere *= cellArea;
  storedThere *= cellArea;
  return {
    steps,
    largest,
    meanWet: wet === 0 ? 0 : sumWet / wet,
    meanAll: sumAll / here.length,
    wetCells: wet,
    stored: Math.abs(storedHere - storedThere) / storedThere,
    storedHere,
    storedThere,
  };
}
