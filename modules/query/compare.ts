// Two runs compared feature by feature (ADR-012, section 3, Accepted): the same
// run with and without a scenario. The comparison is refused unless the two
// records differ in the scenario alone and were read at the same simulated
// time. A difference of largest depth under 5 cm is reported and is not read
// as the scenario's effect: a small change moves a wetting front, and a front
// moves cells far from the change (experiment 017, task A.2).

import type { FeatureId } from '../../kernel/store/index';
import type { FeatureResult, ResultTable, RunRecord } from './results';

/** Under this, a change of largest depth is not read as the scenario's effect (ADR-012, section 3). */
export const COMPARISON_NOISE_M = 0.05;

export interface FeatureComparison {
  readonly layer: string;
  readonly id: FeatureId;
  readonly a: FeatureResult;
  readonly b: FeatureResult;
  /** b less a, in metres or seconds; null when either has no value. */
  readonly largestDepthChange: number | null;
  readonly arrivalChange: number | null;
  readonly underWaterChange: number | null;
  /** By the arrival depth: reached in both runs, in one, or in neither. */
  readonly reached: 'both' | 'a only' | 'b only' | 'neither';
  /** Whether the change of largest depth is over the noise of 5 cm. */
  readonly overNoise: boolean;
}

export interface Comparison {
  readonly a: RunRecord;
  readonly b: RunRecord;
  readonly noiseM: number;
  /** Every feature in both views, in a's order. */
  readonly both: readonly FeatureComparison[];
  /** Features in one view only: a scenario's removed features, its added layers. */
  readonly onlyA: readonly FeatureResult[];
  readonly onlyB: readonly FeatureResult[];
}

/** What, besides the scenario and the session's name, two records differ in. */
export function recordsDiffer(a: RunRecord, b: RunRecord): string[] {
  const differ: string[] = [];
  const same = (x: unknown, y: unknown): boolean => JSON.stringify(x) === JSON.stringify(y);
  if (a.solver !== b.solver) differ.push('solver');
  if (!same(a.package, b.package)) differ.push('package');
  if (a.inputsSha256 !== b.inputsSha256) differ.push('inputs');
  if (!same(a.grid, b.grid)) differ.push('grid');
  if (a.stabiliserDepth !== b.stabiliserDepth) differ.push('stabiliser depth');
  if (a.depthCap !== b.depthCap) differ.push('depth cap');
  if (a.arrivalDepth !== b.arrivalDepth) differ.push('arrival depth');
  if (a.stamp.time !== b.stamp.time || a.stamp.steps !== b.stamp.steps) differ.push('the time they were read at');
  return differ;
}

const change = (x: number | null, y: number | null): number | null => (x === null || y === null ? null : y - x);

/** Compares run b (with the scenario) against run a (without it). Throws when the runs differ in more than the scenario. */
export function compareTables(a: ResultTable, b: ResultTable): Comparison {
  const differ = recordsDiffer(a.run, b.run);
  if (differ.length > 0) throw new Error(`query: the two runs are not compared: they differ in ${differ.join(', ')}, and may differ in the scenario alone`);
  if (a.question.underWaterDepth !== b.question.underWaterDepth) throw new Error('query: the two tables answer questions of different depths');
  const key = (result: FeatureResult): string => `${result.layer}\u0000${result.id}`;
  const inB = new Map(b.features.map((result) => [key(result), result]));
  const both: FeatureComparison[] = [];
  const onlyA: FeatureResult[] = [];
  for (const ra of a.features) {
    const rb = inB.get(key(ra));
    if (rb === undefined) {
      onlyA.push(ra);
      continue;
    }
    inB.delete(key(ra));
    const largestDepthChange = change(ra.largestDepth, rb.largestDepth);
    const reachedA = ra.arrival !== null;
    const reachedB = rb.arrival !== null;
    both.push({
      layer: ra.layer,
      id: ra.id,
      a: ra,
      b: rb,
      largestDepthChange,
      arrivalChange: change(ra.arrival, rb.arrival),
      underWaterChange: change(ra.length?.underWater ?? null, rb.length?.underWater ?? null),
      reached: reachedA && reachedB ? 'both' : reachedA ? 'a only' : reachedB ? 'b only' : 'neither',
      overNoise: largestDepthChange !== null && Math.abs(largestDepthChange) > COMPARISON_NOISE_M,
    });
  }
  return { a: a.run, b: b.run, noiseM: COMPARISON_NOISE_M, both, onlyA, onlyB: [...inB.values()] };
}
