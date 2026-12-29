// Experiment 019, in Node: one run of the flood's Float64 reference on the
// second site's domain as the viewer makes it, base or scenario, with the
// arrival depth: its two fields, kept for the comparison with the GPU's that
// stands beside the gate (ADR-011, section 7), and its table by the query.
//
// Options are environment variables starting DATUM_019_; one it does not know
// stops it before anything runs. It prints them and its limit first, and a
// progress line every 100 simulated seconds.
//   DATUM_019_RUN=base|scenario   which view (required)
//   DATUM_019_UNTIL=...           simulated seconds (default 3000)
//   DATUM_019_LIMIT=...           minutes; the run stops there and writes what it has (default 30)
//   DATUM_019_FACTOR=...          the simulation grid, this many times the package's cell (default 1)
//   DATUM_019_KEEP=...            the folder of the fields, from the repo root (default .scratch/019)
//   DATUM_019_RESULTS=...         the folder of the result file (default this experiment's results/)
//
//   DATUM_019_RUN=base npx vitest run --config experiments/019-coupling/vitest.node.config.ts experiments/019-coupling/node/reference.test.ts

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { it } from 'vitest';
import { madeBy, requirePinnedNode } from '../../../bench/provenance.mjs';
import { createReferenceFlood } from '../../../modules/flood/index';
import type { FloodInputs } from '../../../modules/flood/index';
import { buildLink, readResults } from '../../../modules/query/index';
import { loadCouplingSite } from './site';

const REPO = resolve(import.meta.dirname, '..', '..', '..');
const KNOWN = ['RUN', 'UNTIL', 'LIMIT', 'FACTOR', 'KEEP', 'RESULTS'];
for (const key of Object.keys(process.env)) {
  if (key.startsWith('DATUM_019_') && !KNOWN.includes(key.slice('DATUM_019_'.length))) throw new Error(`experiment 019: unknown option ${key}; the options are ${KNOWN.map((k) => `DATUM_019_${k}`).join(', ')}`);
}
requirePinnedNode();
const which = process.env.DATUM_019_RUN;
if (which !== 'base' && which !== 'scenario') throw new Error('experiment 019: DATUM_019_RUN is base or scenario');
const until = Number(process.env.DATUM_019_UNTIL ?? '3000');
const limitMinutes = Number(process.env.DATUM_019_LIMIT ?? '30');
const factor = Number(process.env.DATUM_019_FACTOR ?? '1');
const keep = resolve(REPO, process.env.DATUM_019_KEEP ?? '.scratch/019');
const resultsDir = resolve(REPO, process.env.DATUM_019_RESULTS ?? 'experiments/019-coupling/results');
const RUN_FILE = 'experiments/017-coupling-design/runs/paiporta-pilot-bed-inflow.json';
const SCENARIO = 'data/scenarios/paiporta-pilot/street-barrier.json';
const ARRIVAL_DEPTH_M = 0.1;
const UNDER_WATER_M = 0.3;
const name = `reference-${which}-f${factor}`;
const options = { run: which, until, limitMinutes, factor, runFile: RUN_FILE, scenario: SCENARIO, arrivalDepth: ARRIVAL_DEPTH_M, underWaterDepth: UNDER_WATER_M, keep, resultsDir, name };
console.log(`experiment 019 reference: ${JSON.stringify(options)}`);
console.log(`time limit: ${limitMinutes} minutes, held by the run`);

it(`the reference, ${which}`, async () => {
  const run = JSON.parse(readFileSync(resolve(REPO, RUN_FILE), 'utf8'));
  const loaded = await loadCouplingSite(REPO, run.siteId, SCENARIO);
  const view = which === 'base' ? loaded.site.store.view() : (loaded.scenario?.view ?? loaded.site.store.view());
  const domain = loaded.domainOf(view, factor);
  const whole = { from: -Number.MAX_VALUE, to: Number.MAX_VALUE };
  // The viewer's inputs for this run file: every edge a free outflow, then the inflow as a ramp (apps/viewer/src/flood.ts).
  const inputs: FloodInputs = {
    arrivalDepth: ARRIVAL_DEPTH_M,
    boundaries: [
      ...(['north', 'east', 'south', 'west'] as const).map((edge) => ({ edge, ...whole, kind: 'outflow' as const })),
      { edge: run.inflow.edge, from: run.inflow.from, to: run.inflow.to, kind: 'inflow', discharge: { times: [0, run.inflow.rampSeconds], values: [0, run.inflow.discharge] } },
    ],
    rain: null,
    manning: run.manning,
    depthCap: run.depthCap,
    stabiliserDepth: run.stabiliserDepth,
  };
  const sim = createReferenceFlood({ bed: domain.bed, blocked: domain.blocked }, inputs);
  const started = Date.now();
  let next = 100;
  let stoppedAtLimit = false;
  // The first step at or past `until`, as the page's driver takes it (window.datumCoupling.runTo).
  while (sim.stamp.time < until && sim.stopped === null) {
    sim.advance(Math.min(100, Math.ceil((until - sim.stamp.time) / sim.nextStep)));
    if (sim.stamp.time >= next) {
      console.log(`  ${name}: ${sim.stamp.time.toFixed(0)} s simulated, ${sim.stamp.steps} steps, ${((Date.now() - started) / 60_000).toFixed(1)} minutes`);
      next += 100;
    }
    if ((Date.now() - started) / 60_000 > limitMinutes) {
      stoppedAtLimit = true;
      break;
    }
  }
  const reached = (await sim.read('reached')).value;
  mkdirSync(keep, { recursive: true });
  const sha = (values: Float32Array) => createHash('sha256').update(new Uint8Array(values.buffer, values.byteOffset, values.byteLength)).digest('hex');
  writeFileSync(resolve(keep, `${name}-largest.f32`), reached.largest.values);
  writeFileSync(resolve(keep, `${name}-arrival.f32`), reached.arrival.values);
  // The query on the reference's own fields.
  const link = buildLink({ view, packageGrid: loaded.site.terrain.heights.grid, factor, blocked: domain.blocked, solids: domain.solids });
  const stamp = sim.stamp;
  const table = readResults(link, reached, {
    solver: 'reference', package: { siteId: run.siteId, inputsSha256: '' }, inputsSha256: '', scenario: view.scenario === null ? null : { id: view.scenario, version: view.version },
    grid: link.grid, stabiliserDepth: inputs.stabiliserDepth, depthCap: inputs.depthCap, arrivalDepth: ARRIVAL_DEPTH_M, runId: stamp.runId, identity: '', stamp,
  }, { underWaterDepth: UNDER_WATER_M });
  writeFileSync(resolve(keep, `${name}-table.json`), JSON.stringify(table));
  let reachedCells = 0;
  for (const t of reached.arrival.values) if (t >= 0) reachedCells += 1;
  let largestDepth = 0;
  for (const d of reached.largest.values) if (d > largestDepth) largestDepth = d;
  const output = {
    what: 'experiment 019: the flood\'s reference on the second site, with the arrival depth, for the comparison beside the gate',
    options, madeBy: madeBy(options), stamp, stopped: sim.stopped, stoppedAtLimit, wallMinutes: (Date.now() - started) / 60_000,
    blockedCells: domain.blocked.reduce((s, v) => s + v, 0), raisedCells: domain.raisedCells,
    cellsThatReachedTheArrivalDepth: reachedCells, largestDepthM: largestDepth,
    kept: { largest: `${name}-largest.f32`, arrival: `${name}-arrival.f32`, table: `${name}-table.json` },
    sha256: { largest: sha(reached.largest.values), arrival: sha(reached.arrival.values) },
  };
  mkdirSync(resultsDir, { recursive: true });
  writeFileSync(resolve(resultsDir, `${name}.json`), `${JSON.stringify(output, null, 1)}\n`);
  console.log(`  ${name}: done at ${stamp.time.toFixed(1)} s; ${reachedCells} cells reached ${ARRIVAL_DEPTH_M} m`);
});
