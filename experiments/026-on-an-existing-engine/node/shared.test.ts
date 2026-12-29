// Experiment 026, in Node: D-088's measure. "99 % read" says that a building's
// value exists, not whose it is: a building is read in the open cells beside
// its walls (ADR-011), and at 5 m such a cell is often its neighbour's too. Of
// the domain's buildings at 5 m and the pilot's at 2 m (and, beside them, the
// pilot's at 1 m, the WebGPU line), how many have read cells that another
// building also reads.
//
// The link is the query's own, made as the viewer on the engine makes it: the
// drawn solids of modules/giro3d, the flood's blocked cells, `buildLink`. For
// the pilot at 2 m, experiment 019's kept largest-depth field (.scratch/019/,
// equal to this session's run to the bit) also says how many buildings take
// their largest depth from a cell another building reads.
//
// And one check of a default of this session: how many solids the frozen
// `solids` module's area check would leave out, which the adapter does not.
//
// Writes experiments/026-on-an-existing-engine/results/node-shared.json.
//   npx vitest run --config experiments/026-on-an-existing-engine/vitest.node.config.ts

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { it } from 'vitest';
import { madeBy, requirePinnedNode } from '../../../bench/provenance.mjs';
import { blockedCells, coarsenBlocked } from '../../../modules/flood/index';
import { drawnSolids } from '../../../modules/giro3d/site';
import type { SolidsDeclaration } from '../../../modules/giro3d/site';
import { parseManifest, parseSitePackage } from '../../../modules/io-site/index';
import type { Site } from '../../../modules/io-site/index';
import { buildLink } from '../../../modules/query/index';
import { buildSolidsGeometry } from '../../../modules/solids/geometry';

const REPO = resolve(import.meta.dirname, '..', '..', '..');
const CASES = [
  { site: 'paiporta-domain', factor: 5 },
  { site: 'paiporta-pilot', factor: 2, kept019: 'gpu-webgl2-f2-base' },
  { site: 'paiporta-pilot', factor: 1 },
];

function load(siteId: string): Site {
  const root = resolve(REPO, 'data', 'processed', siteId);
  const bytes = (file: string): ArrayBuffer => {
    const buffer = readFileSync(resolve(root, file));
    return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
  };
  const manifestText = readFileSync(resolve(root, 'site.json'), 'utf8');
  const manifest = parseManifest(manifestText);
  return parseSitePackage({
    manifest: manifestText,
    layers: Object.fromEntries(manifest.layers.map((layer) => [layer.file, readFileSync(resolve(root, layer.file), 'utf8')])),
    terrain: bytes(manifest.terrain.file),
    terrainMask: bytes(manifest.terrain.maskFile),
  });
}

/** The package's solids declarations as the viewer on the engine gives them to the adapter. */
function declarationsOf(site: Site): SolidsDeclaration[] {
  return site.manifest.solids.map((declared) => {
    const layer = site.manifest.layers.find((candidate) => candidate.name === declared.layer);
    const to = (layer?.relations ?? []).find((relation) => relation.name === declared.feature)?.to ?? declared.layer;
    return { layer: declared.layer, base: declared.base, top: declared.top, ...(declared.feature === undefined ? {} : { feature: declared.feature }), featureLayer: to };
  });
}

it("D-088's measure: buildings whose read cells another building reads too", () => {
  requirePinnedNode();
  const results: Record<string, unknown>[] = [];
  const sites = new Map<string, Site>();
  for (const entry of CASES) {
    const site = sites.get(entry.site) ?? load(entry.site);
    sites.set(entry.site, site);
    const declarations = declarationsOf(site);
    const solids = drawnSolids(site.store, declarations);
    const fine = blockedCells(site.terrain.heights.grid, solids.flatMap((s) => s.drawn.map((d) => d.rings)));
    const { blocked } = coarsenBlocked(site.terrain.heights.grid, fine, entry.factor);
    const link = buildLink({ view: site.store, packageGrid: site.terrain.heights.grid, factor: entry.factor, blocked, solids });
    const cellCount = link.grid.nx * link.grid.ny;
    const record: Record<string, unknown> = { site: entry.site, factor: entry.factor, cellSize: link.grid.cellSize, cells: cellCount };
    for (const layer of link.layers.filter((candidate) => candidate.kind === 'solids')) {
      // How many buildings read each cell, over the buildings "read" (in the open cells beside their walls).
      const readers = new Uint16Array(cellCount);
      const features = layer.status.length;
      const isRead = (k: number): boolean => layer.status[k] === 'read';
      for (let k = 0; k < features; k += 1) {
        if (!isRead(k)) continue;
        for (let c = layer.start[k] as number; c < (layer.start[k + 1] as number); c += 1) readers[layer.cells[c] as number] += 1;
      }
      let read = 0;
      let anyShared = 0;
      let allShared = 0;
      let halfOrMoreShared = 0;
      let sumShare = 0;
      const statuses: Record<string, number> = {};
      for (let k = 0; k < features; k += 1) {
        const status = layer.status[k] ?? 'not in the view';
        statuses[status] = (statuses[status] ?? 0) + 1;
        if (!isRead(k)) continue;
        read += 1;
        const from = layer.start[k] as number;
        const to = layer.start[k + 1] as number;
        let shared = 0;
        for (let c = from; c < to; c += 1) if ((readers[layer.cells[c] as number] as number) > 1) shared += 1;
        const share = shared / (to - from);
        sumShare += share;
        if (shared > 0) anyShared += 1;
        if (shared === to - from) allShared += 1;
        if (share >= 0.5) halfOrMoreShared += 1;
      }
      let readCells = 0;
      let sharedCells = 0;
      let mostReaders = 0;
      for (const count of readers) {
        if (count > 0) readCells += 1;
        if (count > 1) sharedCells += 1;
        if (count > mostReaders) mostReaders = count;
      }
      const pct = (n: number): number => Math.round((10000 * n) / read) / 100;
      const out: Record<string, unknown> = {
        layer: layer.layer,
        features,
        statuses,
        read,
        withASharedCell: { count: anyShared, percentOfRead: pct(anyShared) },
        withHalfOrMoreCellsShared: { count: halfOrMoreShared, percentOfRead: pct(halfOrMoreShared) },
        withEveryCellShared: { count: allShared, percentOfRead: pct(allShared) },
        meanShareOfCellsShared: Math.round((10000 * sumShare) / read) / 10000,
        readCells,
        cellsReadByTwoOrMore: sharedCells,
        mostBuildingsReadingOneCell: mostReaders,
      };
      // Whose value: the cell a building's largest depth comes from, in experiment 019's kept run.
      const keptPath = entry.kept019 === undefined ? null : resolve(REPO, '.scratch/019', `${entry.kept019}-largest.f32`);
      if (keptPath !== null && existsSync(keptPath)) {
        const buffer = readFileSync(keptPath);
        const largest = new Float32Array(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength));
        let wet = 0;
        let fromShared = 0;
        let onlyFromShared = 0;
        for (let k = 0; k < features; k += 1) {
          if (!isRead(k)) continue;
          let best = -Infinity;
          for (let c = layer.start[k] as number; c < (layer.start[k + 1] as number); c += 1) best = Math.max(best, largest[layer.cells[c] as number] as number);
          if (!(best >= 0.001)) continue;
          wet += 1;
          let atShared = false;
          let atOwn = false;
          for (let c = layer.start[k] as number; c < (layer.start[k + 1] as number); c += 1) {
            const cell = layer.cells[c] as number;
            if (largest[cell] !== best) continue;
            if ((readers[cell] as number) > 1) atShared = true;
            else atOwn = true;
          }
          if (atShared) fromShared += 1;
          if (atShared && !atOwn) onlyFromShared += 1;
        }
        out.largestDepthIn019 = {
          run: entry.kept019,
          buildingsWet: wet,
          largestAtACellAnotherBuildingReads: { count: fromShared, percentOfWet: Math.round((10000 * fromShared) / wet) / 100 },
          largestOnlyAtSuchCells: { count: onlyFromShared, percentOfWet: Math.round((10000 * onlyFromShared) / wet) / 100 },
        };
      }
      record[layer.layer] = out;
      console.log(`${entry.site} at ${link.grid.cellSize} m: ${JSON.stringify(out)}`);
    }
    results.push(record);
  }
  // The frozen solids module's area check (architecture 8.1), which the adapter does not make.
  const areaCheck: Record<string, unknown> = {};
  for (const [siteId, site] of sites) {
    for (const declared of declarationsOf(site)) {
      const geometry = buildSolidsGeometry(site.frame, site.store.layer(declared.layer), { base: declared.base, top: declared.top, ...(declared.feature === undefined ? {} : { feature: declared.feature }) });
      areaCheck[`${siteId}/${declared.layer}`] = { skipped: geometry.skippedSolids.length, failedTheAreaCheck: geometry.areaCheckFailures.length, drawnByTheAdapter: drawnSolids(site.store, [declared]).flatMap((s) => s.drawn.map((d) => d.solid)).filter((v, i, a) => a.indexOf(v) === i).length };
    }
  }
  console.log(`area check: ${JSON.stringify(areaCheck)}`);
  const out = resolve(REPO, 'experiments/026-on-an-existing-engine/results/node-shared.json');
  mkdirSync(resolve(out, '..'), { recursive: true });
  writeFileSync(out, `${JSON.stringify({ what: "experiment 026, D-088's measure in Node", madeBy: madeBy({}), results, areaCheck }, null, 1)}\n`);
});
