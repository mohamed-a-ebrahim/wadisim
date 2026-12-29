// Experiment 025, in Node: the domain's flood on the flood's Float64 reference,
// and the link of modules/query, on the same grid as the page (the package's
// 1 m terrain, the flood's grid 5 times coarser, every building part with a
// top above its base blocking cells, as the page's solidsOf).
//
// Why: on the hidden page the GPU flood stopped at its guard (its deepest cell
// 134 m at step 1,024, over the run's cap of 10 m). This run says whether the
// lab's own reference does the same on the same inputs, apart from Giro3D and
// any GPU, and where. It also gives the link's statuses and the blocked cells
// in Node, to set beside the page's (task D).
//
// Options, environment variables starting DATUM_025_:
//   DATUM_025_UNTIL=...   simulated seconds (default 400)
//   DATUM_025_LIMIT=...   the run's own time limit, minutes (default 10)
//   DATUM_025_FACTOR=...  the flood's grid, N times the package's (default 5)
//   DATUM_025_RUN=...     the run file, from the repo root (default experiments/025-extent/runs/paiporta-domain-ravine-3200.json)
//   DATUM_025_NAME=...    results/node-NAME.json (default reference)
//   DATUM_025_STEPS=...   stop at this step count instead of at a time (to set the page's run beside it)
//   DATUM_025_TABLE=1     also keep the query's table on the reference's fields in .scratch/025/table-NAME.json
// From the repo root:
//   npx vitest run --config experiments/025-extent/vitest.node.config.ts

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { it } from 'vitest';
import { madeBy, requirePinnedNode } from '../../../bench/provenance.mjs';
import { blockMean } from '../../../kernel/frame/index';
import { numberColumn, polygonsOf } from '../../../kernel/store/index';
import { blockedCells, coarsenBlocked, createReferenceFlood } from '../../../modules/flood/index';
import type { FloodInputs } from '../../../modules/flood/index';
import { parseManifest, parseSitePackage } from '../../../modules/io-site/index';
import { buildLink, readResults } from '../../../modules/query/index';
import type { SolidsOfView } from '../../../modules/query/index';

const REPO = resolve(import.meta.dirname, '..', '..', '..');
const KNOWN = ['UNTIL', 'LIMIT', 'FACTOR', 'RUN', 'NAME', 'STEPS', 'TABLE'];
for (const key of Object.keys(process.env)) {
  if (key.startsWith('DATUM_025_') && !KNOWN.includes(key.slice('DATUM_025_'.length))) throw new Error(`experiment 025: unknown option ${key}; the options are ${KNOWN.map((k) => `DATUM_025_${k}`).join(', ')}`);
}
requirePinnedNode();
const until = Number(process.env.DATUM_025_UNTIL ?? '400');
const limitMinutes = Number(process.env.DATUM_025_LIMIT ?? '10');
const factor = Number(process.env.DATUM_025_FACTOR ?? '5');
const runPath = process.env.DATUM_025_RUN ?? 'experiments/025-extent/runs/paiporta-domain-ravine-3200.json';
const name = process.env.DATUM_025_NAME ?? 'reference';
const stopSteps = process.env.DATUM_025_STEPS === undefined ? null : Number(process.env.DATUM_025_STEPS);
const keepTable = process.env.DATUM_025_TABLE === '1';
const options = { until, limitMinutes, factor, runPath, name, stopSteps, keepTable };
console.log(`experiment 025 reference: ${JSON.stringify(options)}`);
console.log(`time limit: ${limitMinutes} minutes, held by the run`);

const sha = (bytes: ArrayBufferView): string => createHash('sha256').update(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)).digest('hex');

it('the domain on the reference, and its link', async () => {
  const run = JSON.parse(readFileSync(resolve(REPO, runPath), 'utf8'));
  const root = resolve(REPO, 'data', 'processed', run.siteId);
  const bytes = (file: string): ArrayBuffer => {
    const buffer = readFileSync(resolve(root, file));
    return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
  };
  const loadStart = Date.now();
  const manifestText = readFileSync(resolve(root, 'site.json'), 'utf8');
  const manifest = parseManifest(manifestText);
  const site = parseSitePackage({
    manifest: manifestText,
    layers: Object.fromEntries(manifest.layers.map((layer) => [layer.file, readFileSync(resolve(root, layer.file), 'utf8')])),
    terrain: bytes(manifest.terrain.file),
    terrainMask: bytes(manifest.terrain.maskFile),
  });
  const loadSeconds = (Date.now() - loadStart) / 1000;

  // The page's solids: every part with a top above its base and a building.
  const parts = site.store.layer('building_parts');
  const base = numberColumn(parts, 'hBase').values;
  const top = numberColumn(parts, 'hTop').values;
  const building = numberColumn(parts, 'building').values;
  const drawn: { rings: Float64Array[]; feature: number }[] = [];
  for (let part = 0; part < parts.count; part += 1) {
    const feature = building[part] as number;
    if (!((top[part] as number) > (base[part] as number)) || !Number.isInteger(feature) || feature < 0) continue;
    for (const rings of polygonsOf(parts.geometryAt(part))) drawn.push({ rings, feature });
  }
  const solids: SolidsOfView[] = [{ featureLayer: 'buildings', drawn }];
  const grid = site.terrain.heights.grid;
  const bed = blockMean(site.terrain.heights, factor);
  const fine = blockedCells(grid, drawn.map((entry) => entry.rings));
  const { blocked } = coarsenBlocked(grid, fine, factor);
  const linkStart = Date.now();
  const link = buildLink({ view: site.store.view(), packageGrid: grid, factor, blocked, solids });
  const linkSeconds = (Date.now() - linkStart) / 1000;
  const statuses: Record<string, Record<string, number>> = {};
  for (const layer of link.layers) {
    const counts: Record<string, number> = {};
    for (const value of layer.status) counts[value ?? 'not in the view'] = (counts[value ?? 'not in the view'] ?? 0) + 1;
    statuses[layer.layer] = counts;
  }
  console.log(`  loaded in ${loadSeconds} s; link in ${linkSeconds} s: ${JSON.stringify(statuses)}`);

  // The run: the page's inputs (flood.ts inputsOfRun).
  const whole = { from: -Number.MAX_VALUE, to: Number.MAX_VALUE };
  const inputs: FloodInputs = {
    arrivalDepth: 0.1,
    boundaries: [
      ...(['north', 'east', 'south', 'west'] as const).map((edge) => ({ edge, ...whole, kind: 'outflow' as const })),
      { edge: run.inflow.edge, from: run.inflow.from, to: run.inflow.to, kind: 'inflow', discharge: { times: [0, run.inflow.rampSeconds], values: [0, run.inflow.discharge] } },
    ],
    rain: null,
    manning: run.manning,
    depthCap: run.depthCap,
    stabiliserDepth: run.stabiliserDepth,
  };
  const sim = createReferenceFlood({ bed, blocked }, inputs);
  const { nx, cellSize, westE, northN } = bed.grid;
  const where = (i: number, j: number) => ({ col: i - 1, row: j - 1, e: westE + (i - 1 + 0.5) * cellSize, n: northN - (j - 1 + 0.5) * cellSize, bed: bed.values[(j - 1) * nx + (i - 1)] });
  const trace: unknown[] = [];
  const started = Date.now();
  let stoppedAtLimit = false;
  const firstStep = sim.nextStep;
  const more = (): boolean => (stopSteps === null ? sim.stamp.time < until : sim.stamp.steps < stopSteps);
  while (more() && sim.stopped === null) {
    sim.advance(stopSteps === null ? Math.min(25, Math.ceil((until - sim.stamp.time) / sim.nextStep)) : Math.min(25, stopSteps - sim.stamp.steps));
    const deepest = sim.counters.maxDepth;
    trace.push({ steps: sim.stamp.steps, time: sim.stamp.time, deepest: deepest.value, at: where(deepest.i, deepest.j), volumes: sim.volumes() });
    if (sim.stamp.steps % 100 === 0) console.log(`  ${sim.stamp.steps} steps, ${sim.stamp.time.toFixed(1)} s: deepest ${deepest.value.toFixed(2)} m at ${JSON.stringify(where(deepest.i, deepest.j))}; ${((Date.now() - started) / 1000).toFixed(0)} s`);
    if ((Date.now() - started) / 60_000 > limitMinutes) {
      stoppedAtLimit = true;
      break;
    }
  }
  const last = sim.counters.maxDepth;
  console.log(`  end: ${sim.stamp.steps} steps, ${sim.stamp.time.toFixed(1)} s; stopped ${JSON.stringify(sim.stopped)}; deepest ${last.value} at ${JSON.stringify(where(last.i, last.j))}`);
  let tableKept: string | null = null;
  if (keepTable) {
    const reached = (await sim.read('reached')).value;
    const table = readResults(link, reached, {
      solver: 'reference', package: { siteId: run.siteId, inputsSha256: '' }, inputsSha256: '', scenario: null,
      grid: link.grid, stabiliserDepth: inputs.stabiliserDepth, depthCap: inputs.depthCap, arrivalDepth: 0.1, runId: sim.stamp.runId, identity: '', stamp: sim.stamp,
    }, { underWaterDepth: 0.3 });
    mkdirSync(resolve(REPO, '.scratch/025'), { recursive: true });
    tableKept = `.scratch/025/table-${name}.json`;
    writeFileSync(resolve(REPO, tableKept), JSON.stringify(table));
  }
  const out = {
    tableKept,
    what: 'experiment 025: the domain on the flood Float64 reference, and its link, in Node',
    madeBy: madeBy(options),
    options,
    loadSeconds,
    linkSeconds,
    grid: bed.grid,
    blockedCells: blocked.reduce((sum, value) => sum + value, 0),
    blockedSha256: sha(blocked),
    statuses,
    firstStep,
    stopped: sim.stopped,
    stoppedAtLimit,
    end: { ...sim.stamp, deepest: last.value, at: where(last.i, last.j), volumes: sim.volumes() },
    trace: trace.filter((_, k) => k % 4 === 0 || k === trace.length - 1),
    wallSeconds: (Date.now() - started) / 1000,
  };
  mkdirSync(resolve(REPO, 'experiments/025-extent/results'), { recursive: true });
  writeFileSync(resolve(REPO, 'experiments/025-extent/results', `node-${name}.json`), `${JSON.stringify(out, null, 1)}\n`);
});
