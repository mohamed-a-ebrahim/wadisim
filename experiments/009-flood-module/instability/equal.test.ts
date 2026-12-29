// Experiment 009, task B.1: scheme64.ts is experiment 008's Float64 reference.
// With every switch at its default it must give the same state, value for
// value, on experiment 008's two small cases, in both forms.
//
// The clamp's volume is compared to a relative 1e-14, not value for value
// (direction's ruling 1 on experiment 017, D-068). It is a total of the same
// clamped depths summed in two orders: experiment 008 keeps one running sum
// over the run and multiplies it by the area when asked; the tool sums each
// step's clamped depths and adds that sum times the area to its total. The
// two round differently, by two units in the last place in the small inflow
// case, plain form (shown to the bit by experiment 017,
// node/clamp-order.test.ts). The depth and both discharges stay value for
// value.
//
//   npx vitest run --config experiments/009-flood-module/vitest.instability.config.ts

import { describe, expect, it } from 'vitest';
import { lakeAtRestCase, smallInflowCase } from '../../008-flood-feasibility/src/cases';
import { createReference } from '../../008-flood-feasibility/src/reference';
import type { SimCase } from '../../008-flood-feasibility/src/scheme';
import { EXPERIMENT_008, createSolver } from './scheme64';
import type { Case } from './scheme64';

const asCase = (input: SimCase): Case => ({
  nx: input.nx,
  ny: input.ny,
  cellSize: input.cellSize,
  bed: input.bed,
  blocked: input.blocked,
  inflowCol0: input.inflow?.col0 ?? -1,
  inflowCol1: input.inflow?.col1 ?? -1,
  initialLevel: input.initialLevel,
});

/** The relative difference of two sums of the same numbers in another order. */
const CLAMP_RELATIVE = 1e-14;

/** The number of values that differ, with -0 and 0 taken as equal. */
const different = (a: Float64Array, b: Float64Array): number => {
  let count = 0;
  for (let k = 0; k < a.length; k += 1) if (a[k] !== b[k]) count += 1;
  return count;
};

for (const stabilised of [true, false]) {
  for (const input of [lakeAtRestCase(), smallInflowCase()]) {
    describe(`${input.name}, ${stabilised ? 'stabilised' : 'plain'}`, () => {
      it('gives the numbers of experiment 008, value for value, over 3000 steps', () => {
        const reference = createReference(input, { stabilised });
        const solver = createSolver(asCase(input), { ...EXPERIMENT_008, stabilised });
        const discharge = input.inflow?.discharge ?? 0;
        for (let block = 0; block < 6; block += 1) {
          reference.step(500);
          for (let s = 0; s < 500; s += 1) solver.step(discharge);
          expect(different(reference.depth, solver.h)).toBe(0);
          expect(different(reference.qx(), solver.qx)).toBe(0);
          expect(different(reference.qy(), solver.qy)).toBe(0);
        }
        expect(solver.dt).toBe(reference.dt);
        const scale = Math.max(Math.abs(solver.clampedVolume), Math.abs(reference.clampedVolume));
        expect(Math.abs(solver.clampedVolume - reference.clampedVolume)).toBeLessThanOrEqual(CLAMP_RELATIVE * scale);
      });
    });
  }
}
