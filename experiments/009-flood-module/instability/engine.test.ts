// Experiment 009, task D: the engine's reference solver (modules/flood) against
// the tool of task B (scheme64.ts, which gives experiment 008's numbers value
// for value) with the accepted edge rule, on experiment 008's small inflow case.
//
// The two are not the same arithmetic, by decision: the engine takes the bed
// relative to its lowest cell and releases the inflow in whole units Float32 can
// add (ADR-004, ruling 2), and the tool does neither. So the comparison is of
// closeness, not of equality: a slip in carrying the scheme over would show as
// centimetres, not as micrometres.
//
// SKIPPED since step 4 session 1 (ruling 5 on experiment 016): a test that
// fails by design is not kept failing. Since ADR-004 amendment 4 (commit
// 0b8b372) the engine's friction term takes the discharge in two dimensions and
// the tool's does not, so the two differ by 4.6 cm after 3,000 steps where this
// asks for 0.01 mm. The last commit at which it passed is a04d816, on Node
// 24.18.0 (run again there in experiment 017). It is kept as a record of its
// time, not as a check of the engine.
//
//   npx vitest run --config experiments/009-flood-module/vitest.instability.config.ts

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createGridField, createGridSpec } from '../../../kernel/frame/index';
import { constantTable, createReferenceFlood } from '../../../modules/flood/index';
import { smallInflowCase } from '../../008-flood-feasibility/src/cases';
import { EXPERIMENT_008, createSolver } from './scheme64';

describe('the engine reference against the tool, small inflow case, relaxed edge 0.2', () => {
  it.skip('stays within a hundredth of a millimetre over 3000 steps (skipped: fails by design since ADR-004 amendment 4, 0b8b372; last passed at a04d816)', () => {
    const input = smallInflowCase();
    const inflow = input.inflow as { col0: number; col1: number; discharge: number };
    const tool = createSolver(
      { nx: input.nx, ny: input.ny, cellSize: input.cellSize, bed: input.bed, blocked: input.blocked, inflowCol0: inflow.col0, inflowCol1: inflow.col1, initialLevel: null },
      // The engine scales a cell's outgoing faces together since ADR-004 amendment 1: the tool's `cellLimit`.
      { ...EXPERIMENT_008, edgeRule: 'critical-relaxed', edgeRelax: 0.2, cellLimit: true },
    );
    const grid = createGridSpec({ westE: 0, northN: input.ny, cellSize: input.cellSize, nx: input.nx, ny: input.ny });
    const all = { from: 0, to: input.nx };
    const engine = createReferenceFlood(
      { bed: createGridField(grid, input.bed), blocked: input.blocked },
      {
        manning: 0.035,
        depthCap: 10,
        stabiliserDepth: 10,
        rain: null,
        boundaries: [
          { edge: 'north', ...all, kind: 'outflow' },
          { edge: 'east', ...all, kind: 'outflow' },
          { edge: 'south', ...all, kind: 'outflow' },
          { edge: 'west', ...all, kind: 'outflow' },
          { edge: 'north', from: inflow.col0, to: inflow.col1 + 1, kind: 'inflow', discharge: constantTable(inflow.discharge) },
        ],
      },
    );
    expect(engine.nextStep).toBe(tool.dt);
    const rows = [];
    for (const steps of [500, 3000]) {
      while (tool.steps < steps) tool.step(inflow.discharge);
      engine.advance(steps - engine.stamp.steps);
      const { W, H, h } = engine.state;
      let largest = 0;
      let largestRing = 0;
      for (let j = 0; j < H; j += 1) {
        for (let i = 0; i < W; i += 1) {
          const k = j * W + i;
          const difference = Math.abs((h[k] as number) - (tool.h[k] as number));
          if (i === 0 || j === 0 || i === W - 1 || j === H - 1) largestRing = Math.max(largestRing, difference);
          else largest = Math.max(largest, difference);
        }
      }
      rows.push({ steps, largestDepthDifferenceM: largest, largestRingDifferenceM: largestRing, engineVolumes: engine.volumes(), toolVolumeInM3: tool.volumeIn });
    }
    // DATUM_RESULTS_DIR=DIR writes the result elsewhere, so that a later session does not write over this experiment's record.
    const out = resolve(process.env.DATUM_RESULTS_DIR ?? resolve(dirname(fileURLToPath(import.meta.url)), '..', 'results'), 'engine-against-tool.json');
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, `${JSON.stringify({ what: 'experiment 009, task D: the engine reference of modules/flood against scheme64.ts with the relaxed edge, small inflow case of experiment 008', rows }, null, 1)}\n`);
    for (const row of rows) expect(row.largestDepthDifferenceM).toBeLessThan(1e-5);
  });
});
