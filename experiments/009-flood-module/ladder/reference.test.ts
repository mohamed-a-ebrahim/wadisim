// Experiment 009, task E: rungs 1 to 3 on the Float64 reference, in Node, and
// the reference's side of rung 4. Not part of `npm run test`. From the repo root:
//   npx vitest run --config experiments/009-flood-module/vitest.ladder.config.ts
// It takes no options. It writes results/ladder-reference.json, or into the
// folder DATUM_RESULTS_DIR names. A rung that
// misses its tolerance is written as failed; nothing here is tuned.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { madeBy, requirePinnedNode } from '../../../bench/provenance.mjs';
import { createReferenceFlood } from '../../../modules/flood/index';
import { CHANNEL, TOLERANCES, channel, closedBasin, lakeAtRest, smallInflow } from './cases';
import { channelRun, closedBasinRun } from './rungs';

requirePinnedNode();
const LIMIT_MINUTES = 10;
// DATUM_RESULTS_DIR=DIR writes the results elsewhere, as experiment 004's measurement does.
const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(process.env.DATUM_RESULTS_DIR ?? resolve(HERE, '..', 'results'), 'ladder-reference.json');
console.log(`ladder, reference: no options; rungs 1 to 3 and the reference of rung 4; time limit ${LIMIT_MINUTES} minutes for each rung; writes ${OUT}`);

const results: Record<string, unknown> = {
  what: 'experiment 009, task E: rungs 1 to 3 on the Float64 reference of modules/flood, in Node; tolerances fixed by direction on 2026-11-14',
  tolerances: TOLERANCES,
  // What made the run (D-058).
  madeBy: madeBy({ resultsDir: process.env.DATUM_RESULTS_DIR ?? null }),
};
const write = (): void => {
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, `${JSON.stringify(results, null, 1)}\n`);
};

describe('the ladder on the reference', () => {
  it('rung 1: a lake at rest', () => {
    const flood = createReferenceFlood(lakeAtRest().domain, lakeAtRest().inputs);
    const start = Float64Array.from(flood.state.h);
    const rows = [];
    let taken = 0;
    for (const steps of TOLERANCES.rung1.steps) {
      flood.advance(steps - taken);
      taken = steps;
      const { h, qx, qy } = flood.state;
      let largestQ = 0;
      let depthChange = 0;
      for (let k = 0; k < h.length; k += 1) {
        largestQ = Math.max(largestQ, Math.abs(qx[k] as number), Math.abs(qy[k] as number));
        depthChange = Math.max(depthChange, Math.abs((h[k] as number) - (start[k] as number)));
      }
      rows.push({ steps, largestQ, depthChange });
    }
    const tolerance = TOLERANCES.rung1.reference;
    const passed = rows.every((row) => row.largestQ <= tolerance.largestQ && row.depthChange <= tolerance.depthChange);
    results.rung1 = { case: lakeAtRest().name, rows, tolerance, passed };
    write();
    console.log(`rung 1: ${JSON.stringify(rows)} ${passed ? 'passed' : 'FAILED'}`);
  });

  it('rung 2: mass in a closed basin with rain', async () => {
    const basin = closedBasin();
    const flood = createReferenceFlood(basin.domain, basin.inputs);
    const result = await closedBasinRun(flood);
    const tolerance = TOLERANCES.rung2.reference;
    const passed = result.relativeError <= tolerance;
    results.rung2 = { case: basin.name, ...result, largestDepth: flood.counters.maxDepth.value, stopped: flood.stopped, tolerance, passed };
    write();
    console.log(`rung 2: relative error ${result.relativeError}, clamp ${result.clamped} m3 of ${result.rainReleased} m3 ${passed ? 'passed' : 'FAILED'}`);
  });

  for (const direction of ['south', 'east'] as const) {
    it(`rung 3: uniform flow, flowing ${direction}`, async () => {
      const run = channel(direction);
      const flood = createReferenceFlood(run.domain, run.inputs);
      const started = Date.now();
      const result = await channelRun(flood, direction);
      const tolerance = TOLERANCES.rung3.reference;
      const passed = result.steady && result.relativeError <= tolerance;
      const volumes = flood.volumes();
      results[`rung3-${direction}`] = { case: run.name, channel: CHANNEL, ...result, volumes, stopped: flood.stopped, wallSeconds: (Date.now() - started) / 1000, tolerance, passed };
      write();
      console.log(`rung 3 ${direction}: steady ${result.steady} at ${result.simulatedSeconds.toFixed(0)} s, relative error ${result.relativeError}, reach ${result.reachDepth.join(' to ')} m against ${result.normalDepth} m ${passed ? 'passed' : 'FAILED'}`);
    });
  }

  it('rung 4: the reference of the small inflow case, for the record', async () => {
    const run = smallInflow();
    const flood = createReferenceFlood(run.domain, run.inputs);
    const rows = [];
    let taken = 0;
    for (const steps of [500, 5000]) {
      flood.advance(steps - taken);
      taken = steps;
      rows.push({ steps, volumes: flood.volumes(), largestDepth: flood.counters.maxDepth.value });
    }
    results.rung4Reference = { case: run.name, rows, stopped: flood.stopped };
    write();
    expect(flood.stopped).toBeNull();
  });
});
