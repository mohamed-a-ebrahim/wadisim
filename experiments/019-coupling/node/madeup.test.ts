// Experiment 019, in Node: the first site's link and table on a made-up field
// (ADR-011, section 7: the first site has no run file, so its link is checked
// the same way on a field made up for it). It writes what check.py reads: the
// table, the two fields, the blocked cells and the drawn solids, at the
// package's grid and twice as coarse. The field is smooth and has dry cells,
// cells under the arrival depth and cells that reach it at different times.
//
// Options: DATUM_019_KEEP (default .scratch/019), DATUM_019_LIMIT (minutes, default 10).
//   npx vitest run --config experiments/019-coupling/vitest.node.config.ts experiments/019-coupling/node/madeup.test.ts

import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { it } from 'vitest';
import { requirePinnedNode } from '../../../bench/provenance.mjs';
import { cellCentreE, cellCentreN, createGridField } from '../../../kernel/frame/index';
import { buildLink, readResults } from '../../../modules/query/index';
import { loadCouplingSite } from './site';

const REPO = resolve(import.meta.dirname, '..', '..', '..');
const KNOWN = ['KEEP', 'LIMIT'];
for (const key of Object.keys(process.env)) {
  if (key.startsWith('DATUM_019_') && !KNOWN.includes(key.slice('DATUM_019_'.length))) throw new Error(`experiment 019: unknown option ${key}; the options are ${KNOWN.map((k) => `DATUM_019_${k}`).join(', ')}`);
}
requirePinnedNode();
const keep = resolve(REPO, process.env.DATUM_019_KEEP ?? '.scratch/019');
const SITE = 'valkenburg-pilot';
const ARRIVAL_DEPTH_M = 0.1;
const UNDER_WATER_M = 0.3;
// A made-up time step, for the tolerance of arrival only.
const TIME_STEP_S = 0.05;
console.log(`experiment 019 made-up field: ${JSON.stringify({ site: SITE, factors: [1, 2], arrivalDepth: ARRIVAL_DEPTH_M, underWaterDepth: UNDER_WATER_M, keep })}`);
console.log(`time limit: ${process.env.DATUM_019_LIMIT ?? '10'} minutes; it takes seconds`);

it('the first site on a made-up field', async () => {
  const loaded = await loadCouplingSite(REPO, SITE, null);
  const view = loaded.site.store.view();
  const fine = loaded.site.terrain.heights.grid;
  for (const factor of [1, 2]) {
    const domain = loaded.domainOf(view, factor);
    const link = buildLink({ view, packageGrid: fine, factor, blocked: domain.blocked, solids: domain.solids });
    const grid = link.grid;
    const largest = new Float32Array(grid.nx * grid.ny);
    const arrival = new Float32Array(grid.nx * grid.ny).fill(-1);
    for (let r = 0; r < grid.ny; r += 1) {
      for (let c = 0; c < grid.nx; c += 1) {
        const k = r * grid.nx + c;
        if (domain.blocked[k] === 1) continue;
        const e = cellCentreE(grid, c) - grid.westE;
        const n = cellCentreN(grid, r) - (grid.northN - grid.ny * grid.cellSize);
        const depth = Math.max(0, 0.6 * Math.sin(e / 37) * Math.cos(n / 23) + 0.25 * Math.sin((e + n) / 11));
        largest[k] = depth;
        if (depth >= ARRIVAL_DEPTH_M) arrival[k] = Math.round((3 * e + 2 * n + 50 * depth) / TIME_STEP_S) * TIME_STEP_S;
      }
    }
    const stamp = { runId: 'made-up', steps: 0, time: 0 };
    const table = readResults(link, { arrivalDepth: ARRIVAL_DEPTH_M, largest: createGridField(grid, largest), arrival: createGridField(grid, arrival) }, {
      solver: 'reference', package: { siteId: SITE, inputsSha256: '' }, inputsSha256: 'made-up field', scenario: null, grid, stabiliserDepth: 10, depthCap: 10,
      arrivalDepth: ARRIVAL_DEPTH_M, runId: 'made-up', identity: '', stamp,
    }, { underWaterDepth: UNDER_WATER_M });
    const prefix = `node-${SITE}-f${factor}-madeup`;
    const drawn = loaded.solidsOf(view);
    mkdirSync(keep, { recursive: true });
    writeFileSync(resolve(keep, `${prefix}-table.json`), JSON.stringify(table));
    writeFileSync(resolve(keep, `${prefix}-largest.f32`), largest);
    writeFileSync(resolve(keep, `${prefix}-arrival.f32`), arrival);
    writeFileSync(resolve(keep, `${prefix}-blocked.u8`), domain.blocked);
    writeFileSync(resolve(keep, `${prefix}-meta.json`), JSON.stringify({
      siteId: SITE, run: 'made-up', scenario: null, stamp, grid, arrivalDepth: ARRIVAL_DEPTH_M, underWaterDepth: UNDER_WATER_M, timeStep: TIME_STEP_S,
      drawn: loaded.site.manifest.solids.map((declared, k) => ({ solidsLayer: declared.layer, featureLayer: drawn.solids[k]?.featureLayer, drawnSolids: drawn.drawnIds[k] })),
    }));
    console.log(`  ${prefix}: ${table.features.length} features, link ${link.buildMs.toFixed(0)} ms`);
  }
});
