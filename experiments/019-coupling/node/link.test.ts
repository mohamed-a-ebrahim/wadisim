// Experiment 019, in Node: (1) the flood's blocked cells are unchanged to the
// last cell by the move of their scan into kernel/frame (ADR-011 option B,
// ruling 4), on both sites, at the package's grid and twice as coarse; (2) the
// query's link builds on both sites, at both grids, on the base and on the
// second site's scenario, with what it counts and how long it takes (median of
// three); (3) the barrier's cells on the second site.
//
// Options are environment variables starting DATUM_019_; one it does not know
// stops it before anything runs:
//   DATUM_019_LIMIT=...     minutes; the script stops between cases past it (default 10)
//   DATUM_019_RESULTS=...   the folder of node-link.json, from the repo root (default this experiment's results/)
//
//   npx vitest run --config experiments/019-coupling/vitest.node.config.ts experiments/019-coupling/node/link.test.ts

import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { madeBy, requirePinnedNode } from '../../../bench/provenance.mjs';
import { cellCentreE, cellCentreN } from '../../../kernel/frame/index';
import type { GridSpec } from '../../../kernel/frame/index';
import { blockedCells, coarsenBlocked } from '../../../modules/flood/index';
import type { PolygonRings } from '../../../modules/flood/index';
import { buildLink } from '../../../modules/query/index';
import { loadCouplingSite } from './site';

const REPO = resolve(import.meta.dirname, '..', '..', '..');
const KNOWN = ['LIMIT', 'RESULTS'];
for (const key of Object.keys(process.env)) {
  if (key.startsWith('DATUM_019_') && !KNOWN.includes(key.slice('DATUM_019_'.length))) throw new Error(`experiment 019: unknown option ${key}; the options are ${KNOWN.map((k) => `DATUM_019_${k}`).join(', ')}`);
}
requirePinnedNode();
const limitMinutes = Number(process.env.DATUM_019_LIMIT ?? '10');
const resultsDir = resolve(REPO, process.env.DATUM_019_RESULTS ?? 'experiments/019-coupling/results');
const SCENARIO = 'data/scenarios/paiporta-pilot/street-barrier.json';
const CASES = [
  { siteId: 'valkenburg-pilot', scenario: null, factors: [1, 2] },
  { siteId: 'paiporta-pilot', scenario: SCENARIO, factors: [1, 2] },
] as const;
const options = { cases: CASES, repeats: 3, resultsDir };
console.log(`experiment 019 link: ${JSON.stringify(options)}`);
console.log(`time limit: ${limitMinutes} minutes, held by the script between cases`);

// The scan of modules/flood/blocked.ts as it was before this session (commit f71e9b8), copied as it was.
function blockedCellsBefore(grid: GridSpec, polygons: Iterable<PolygonRings>): Uint8Array {
  const { nx, ny } = grid;
  const blocked = new Uint8Array(nx * ny);
  const crossings: number[] = [];
  for (const rings of polygons) {
    let minN = Number.POSITIVE_INFINITY;
    let maxN = Number.NEGATIVE_INFINITY;
    for (const ring of rings) {
      for (let p = 1; p < ring.length; p += 2) {
        const n = ring[p] as number;
        if (n < minN) minN = n;
        if (n > maxN) maxN = n;
      }
    }
    if (!(maxN >= minN)) continue;
    // Rows whose centre lies between the polygon's lowest and highest N.
    const firstRow = Math.max(0, Math.ceil((grid.northN - maxN) / grid.cellSize - 0.5));
    const lastRow = Math.min(ny - 1, Math.floor((grid.northN - minN) / grid.cellSize - 0.5));
    for (let row = firstRow; row <= lastRow; row += 1) {
      const n = cellCentreN(grid, row);
      crossings.length = 0;
      for (const ring of rings) {
        const points = ring.length / 2;
        for (let a = 0; a < points; a += 1) {
          const b = (a + 1) % points;
          const n1 = ring[2 * a + 1] as number;
          const n2 = ring[2 * b + 1] as number;
          // The edge crosses the line when one end is at or below it and the other above.
          if (n1 <= n === n2 <= n) continue;
          const e1 = ring[2 * a] as number;
          const e2 = ring[2 * b] as number;
          crossings.push(e1 + ((n - n1) / (n2 - n1)) * (e2 - e1));
        }
      }
      crossings.sort((x, y) => x - y);
      for (let k = 0; k + 1 < crossings.length; k += 2) {
        const from = crossings[k] as number;
        const to = crossings[k + 1] as number;
        // Columns whose centre lies from `from` up to, and not on, `to`.
        const firstCol = Math.max(0, Math.ceil((from - grid.westE) / grid.cellSize - 0.5));
        const lastCol = Math.min(nx - 1, Math.ceil((to - grid.westE) / grid.cellSize - 0.5) - 1);
        for (let col = firstCol; col <= lastCol; col += 1) {
          if (cellCentreE(grid, col) >= from && cellCentreE(grid, col) < to) blocked[row * nx + col] = 1;
        }
      }
    }
  }
  return blocked;
}

const median = (values: number[]): number => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] as number;

it('the blocked cells unchanged, and the link on both sites', async () => {
  const started = Date.now();
  const output: Record<string, unknown> = { what: 'experiment 019: the blocked cells before and after the move of their scan; the link on both sites', options, madeBy: madeBy(options), sites: [] };
  for (const { siteId, scenario, factors } of CASES) {
    if ((Date.now() - started) / 60_000 > limitMinutes) {
      output['stoppedAtLimit'] = true;
      break;
    }
    const loaded = await loadCouplingSite(REPO, siteId, scenario);
    const fine = loaded.site.terrain.heights.grid;
    const base = loaded.site.store.view();
    const views = loaded.scenario === null ? [base] : [base, loaded.scenario.view];
    const entry: Record<string, unknown> = { siteId, packageCellSize: fine.cellSize, views: [] };
    (output['sites'] as unknown[]).push(entry);

    // (1) The blocked cells before and after, on the base's drawn footprints.
    const footprints: PolygonRings[] = loaded.solidsOf(base).solids.flatMap((s) => s.drawn.map((d) => d.rings));
    const before = blockedCellsBefore(fine, footprints);
    const after = blockedCells(fine, footprints);
    let differ = 0;
    let blockedCount = 0;
    for (let k = 0; k < before.length; k += 1) {
      if (before[k] !== after[k]) differ += 1;
      blockedCount += after[k] as number;
    }
    const coarseBefore = coarsenBlocked(fine, before, 2).blocked;
    const coarseAfter = coarsenBlocked(fine, after, 2).blocked;
    let coarseDiffer = 0;
    for (let k = 0; k < coarseBefore.length; k += 1) if (coarseBefore[k] !== coarseAfter[k]) coarseDiffer += 1;
    entry['blockedCells'] = { cells: before.length, blocked: blockedCount, differ, coarseCells: coarseBefore.length, coarseDiffer };
    console.log(`${siteId}: blocked ${blockedCount} of ${before.length} cells; ${differ} differ before and after (${coarseDiffer} at twice the cell size)`);
    expect(differ).toBe(0);
    expect(coarseDiffer).toBe(0);

    // (2) The link, per view and factor.
    for (const view of views) {
      for (const factor of factors) {
        const domain = loaded.domainOf(view, factor);
        const ms: number[] = [];
        let link = null as ReturnType<typeof buildLink> | null;
        for (let k = 0; k < 3; k += 1) {
          link = buildLink({ view, packageGrid: fine, factor, blocked: domain.blocked, solids: domain.solids });
          ms.push(link.buildMs);
        }
        const built = link as ReturnType<typeof buildLink>;
        const layers = built.layers.map((layer) => {
          const statuses: Record<string, number> = {};
          for (const status of layer.status) if (status !== null) statuses[status] = (statuses[status] ?? 0) + 1;
          const shared = new Map<number, number>();
          for (const cell of layer.cells) shared.set(cell, (shared.get(cell) ?? 0) + 1);
          let sharedCells = 0;
          for (const n of shared.values()) if (n > 1) sharedCells += 1;
          const lengths = layer.lengths === null ? null : {
            readM: layer.lengths.reduce((s, x) => s + x, 0),
            underSolidsM: layer.underSolids?.reduce((s, x) => s + x, 0) ?? 0,
            outsideM: layer.outside?.reduce((s, x) => s + x, 0) ?? 0,
          };
          return { layer: layer.layer, kind: layer.kind, features: layer.status.length, statuses, entries: layer.cells.length, distinctCells: shared.size, cellsInTwoOrMore: sharedCells, ...(lengths === null ? {} : { lengths }) };
        });
        (entry['views'] as unknown[]).push({ scenario: view.scenario, version: view.version, factor, cellSize: built.grid.cellSize, raisedCells: domain.raisedCells, buildMs: ms, medianBuildMs: median(ms), layers });
        console.log(`  ${view.scenario ?? 'base'} at ${built.grid.cellSize} m: link ${median(ms).toFixed(0)} ms; ${layers.map((l) => `${l.layer} ${JSON.stringify(l.statuses)}`).join('; ')}${domain.raisedCells > 0 ? `; ${domain.raisedCells} cells raised` : ''}`);
      }
    }
  }
  mkdirSync(resultsDir, { recursive: true });
  writeFileSync(resolve(resultsDir, 'node-link.json'), `${JSON.stringify(output, null, 1)}\n`);
});

// Unused helpers of the copy above: imported so that the copy compiles as it was.
void cellCentreE;
void cellCentreN;
export type { GridSpec };
