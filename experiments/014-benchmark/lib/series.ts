// Experiment 014: the series of a run at its output points, and what is read
// from a series. Stated before any run (task C.2):
//
//   - A series is sampled at the first step whose time is at or after each
//     multiple of the test's interval, as LISFLOOD-FP's is in the Zenodo record
//     (its samples of test 4 are at 601.373 s, 660.348 s and so on). A sample
//     carries its own time.
//   - First water at a point is the time of its first sample with a depth of
//     1 cm or more. Null when there is none.
//   - The peak depth of a point is the largest depth of its sampled series.
//     The largest depth over every step is kept beside it and judges nothing.
//   - The speed of a cell is made from its four faces: the mean of the
//     discharge through its west and east faces and the mean through its north
//     and south faces, each divided by the cell's depth; the speed is the
//     length of that vector. Zero where the depth is 1 mm or less. Speeds are
//     reported and not judged.

/** Depths of 1 cm or more count as wet (D-061). */
export const WET_M = 0.01;
/** The engine's dry threshold: under it a cell has no speed. */
const NO_SPEED_UNDER_M = 1e-3;

/** The number of the sample a time belongs to: the count of whole intervals in it. */
export function sampleNumber(time: number, interval: number): number {
  return Math.floor(time / interval);
}

/**
 * Decides, step by step, when a sample is due: at the first step at or after
 * each multiple of the interval, from the first multiple on. Returns the
 * multiple's number when the step is a sample, or -1.
 */
export function createSampleClock(interval: number): (time: number) => number {
  let next = 1;
  return (time: number): number => {
    if (time < next * interval) return -1;
    const number = sampleNumber(time, interval);
    next = number + 1;
    return number;
  };
}

/** The speed of ring cell (i, j) from its four faces and its depth, in metres per second. */
export function speedAt(h: ArrayLike<number>, qx: ArrayLike<number>, qy: ArrayLike<number>, W: number, i: number, j: number): number {
  const k = j * W + i;
  const depth = h[k] as number;
  if (!(depth > NO_SPEED_UNDER_M)) return 0;
  const u = (0.5 * ((qx[k] as number) + (qx[k + 1] as number))) / depth;
  const v = (0.5 * ((qy[k] as number) + (qy[k + W] as number))) / depth;
  return Math.hypot(u, v);
}

/** The time of the first sample with 1 cm or more; null when there is none. */
export function firstWater(times: readonly number[], depths: readonly number[]): number | null {
  for (let k = 0; k < depths.length; k += 1) if ((depths[k] as number) >= WET_M) return times[k] as number;
  return null;
}

/** The largest value of a series and the time of its sample. */
export function peakOf(times: readonly number[], values: readonly number[]): { value: number; time: number | null } {
  let value = 0;
  let time: number | null = null;
  for (let k = 0; k < values.length; k += 1) {
    if ((values[k] as number) > value) {
      value = values[k] as number;
      time = times[k] as number;
    }
  }
  return { value, time };
}

/**
 * The front's shape (D-061): the area wet in both over the area wet in either,
 * with wet at 1 cm or more. `other` holds 1 where the other solver is wet.
 */
export function frontShape(depth: ArrayLike<number>, other: ArrayLike<number>): { both: number; either: number; wetHere: number; wetThere: number; F: number } {
  if (depth.length !== other.length) throw new Error('experiment 014: two grids of different sizes');
  let both = 0;
  let either = 0;
  let wetHere = 0;
  let wetThere = 0;
  for (let k = 0; k < depth.length; k += 1) {
    const here = (depth[k] as number) >= WET_M;
    const there = other[k] === 1;
    if (here) wetHere += 1;
    if (there) wetThere += 1;
    if (here && there) both += 1;
    if (here || there) either += 1;
  }
  return { both, either, wetHere, wetThere, F: either === 0 ? 1 : both / either };
}
