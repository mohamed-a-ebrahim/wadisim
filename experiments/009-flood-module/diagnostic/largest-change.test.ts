// Experiment 009, task E, ruling 7 of 2026-11-14: one diagnostic, in Node, with
// no tuning. Where and when does the largest change of depth in one step happen
// in the 3,200 cubic metres per second run on the second site: which cells (at
// the inflow, on the front, at a step in the bed), and what did the donor limit
// allow there?
//
// The engine's own reference (modules/flood, Float64) on the engine's own
// domain: the package's terrain at its cell size, blocked cells from the
// footprints of the solids that are drawn, the run of runs/paiporta-pilot.json.
// A test may name a site (hard rule 14).
//
// It takes no options. From the repo root:
//   npx vitest run --config experiments/009-flood-module/vitest.diagnostic.config.ts
// It runs 300 simulated seconds, about 3 minutes, and stops itself after 10 with
// what it has. Writes results/diagnostic-largest-change.json.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { it } from 'vitest';
import { madeBy, requirePinnedNode } from '../../../bench/provenance.mjs';

requirePinnedNode();
import { cellCentreE } from '../../../kernel/frame/index';
import { polygonsOf } from '../../../kernel/store/index';
import { DRY_DEPTH_M, blockedCells, createReferenceFlood } from '../../../modules/flood/index';
import type { FloodInputs } from '../../../modules/flood/index';
import { parseManifest, parseSitePackage } from '../../../modules/io-site/index';
import { buildSolidsGeometry } from '../../../modules/solids/index';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..', '..');
const RUN = JSON.parse(readFileSync(resolve(HERE, '..', 'runs', 'paiporta-pilot.json'), 'utf8'));
const UNTIL_SECONDS = 300;
const WINDOW_SECONDS = 10;
const LIMIT_MINUTES = 10;
const OUT = resolve(HERE, '..', 'results', 'diagnostic-largest-change.json');

console.log(`diagnostic, largest change of depth in a step: no options; site ${RUN.siteId}, ${RUN.inflow.discharge} m3/s, ${UNTIL_SECONDS} simulated seconds, one record every ${WINDOW_SECONDS} s`);
console.log(`time limit: ${LIMIT_MINUTES} minutes, held by the script; writes ${OUT}`);

it('where the largest change of depth in one step happens', () => {
  const root = resolve(REPO, 'data', 'processed', RUN.siteId);
  const bytes = (file: string): ArrayBuffer => {
    const buffer = readFileSync(resolve(root, file));
    return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
  };
  const manifestText = readFileSync(resolve(root, 'site.json'), 'utf8');
  const manifest = parseManifest(manifestText);
  const site = parseSitePackage({
    manifest: manifestText,
    layers: Object.fromEntries(manifest.layers.map((layer) => [layer.file, readFileSync(resolve(root, layer.file), 'utf8')])),
    terrain: bytes(manifest.terrain.file),
    terrainMask: bytes(manifest.terrain.maskFile),
  });

  // Blocked cells as the viewer makes them: the footprints of the drawn solids.
  const footprints: Float64Array[][] = [];
  for (const declaration of site.manifest.solids) {
    const layer = site.store.layer(declaration.layer);
    const relation = (site.manifest.layers.find((candidate) => candidate.name === declaration.layer)?.relations ?? []).find((candidate) => candidate.name === declaration.feature);
    const geometry = buildSolidsGeometry(site.frame, layer, { base: declaration.base, top: declaration.top, ...(relation ? { feature: relation.name } : {}) });
    const skipped = new Set(geometry.skippedSolids);
    for (let solid = 0; solid < layer.count; solid += 1) {
      if (!skipped.has(solid)) for (const polygon of polygonsOf(layer.geometryAt(solid))) footprints.push(polygon);
    }
  }
  const bed = site.terrain.heights;
  const grid = bed.grid;
  const blocked = blockedCells(grid, footprints);

  const whole = { from: -Number.MAX_VALUE, to: Number.MAX_VALUE };
  const { inflow } = RUN;
  const inputs: FloodInputs = {
    boundaries: [
      ...(['north', 'east', 'south', 'west'] as const).map((edge) => ({ edge, ...whole, kind: 'outflow' as const })),
      { edge: inflow.edge, from: inflow.from, to: inflow.to, kind: 'inflow', discharge: { times: [0, inflow.rampSeconds], values: [0, inflow.discharge] } },
    ],
    rain: null,
    manning: RUN.manning,
    depthCap: RUN.depthCap,
    stabiliserDepth: RUN.stabiliserDepth,
  };
  const flood = createReferenceFlood({ bed, blocked }, inputs);
  const { W, H } = flood.state;
  const dt = flood.nextStep;
  const dx = grid.cellSize;
  const donorCap = dx / dt;
  const zBed = flood.state.bed;
  const hBefore = new Float64Array(W * H);
  // A ring index that is a blocked cell of the grid; the ring itself is not.
  const isBlocked = (k: number): boolean => {
    const i = k % W;
    const j = (k - i) / W;
    if (i === 0 || j === 0 || i === W - 1 || j === H - 1) return false;
    return blocked[(j - 1) * grid.nx + (i - 1)] === 1;
  };
  const isRing = (k: number): boolean => {
    const i = k % W;
    const j = (k - i) / W;
    return i === 0 || j === 0 || i === W - 1 || j === H - 1;
  };
  const isInflowColumn = (i: number): boolean => {
    const e = cellCentreE(grid, i - 1);
    return e >= inflow.from && e <= inflow.to;
  };

  // What is kept of a step: the cell that changed most, its neighbours, its faces.
  const describe = (): Record<string, unknown> => {
    const { h, qx, qy } = flood.state;
    const { value, i, j } = flood.counters.maxDepthChange;
    const k = j * W + i;
    const neighbours = { west: k - 1, east: k + 1, north: k - W, south: k + W };
    // The four faces of the cell, as what flows INTO it, and what the donor limit let that face carry.
    const faces = {
      west: { into: qx[k] as number, donor: (qx[k] as number) > 0 ? k - 1 : k },
      east: { into: -(qx[k + 1] as number), donor: (qx[k + 1] as number) > 0 ? k : k + 1 },
      north: { into: qy[k] as number, donor: (qy[k] as number) > 0 ? k - W : k },
      south: { into: -(qy[k + W] as number), donor: (qy[k + W] as number) > 0 ? k : k + W },
    };
    const faceRecords = Object.fromEntries(
      Object.entries(faces).map(([name, face]) => {
        const allowed = (hBefore[face.donor] as number) * donorCap;
        return [
          name,
          {
            dischargeIntoCellM2S: face.into,
            donorDepthBeforeM: hBefore[face.donor] as number,
            donorLimitM2S: allowed,
            // The face carried all its donor cell held.
            atDonorLimit: Math.abs(face.into) > 0 && Math.abs(Math.abs(face.into) - allowed) <= 1e-9 * allowed,
          },
        ];
      }),
    );
    const bedHere = zBed[k] as number;
    const neighbourRecords = Object.fromEntries(
      Object.entries(neighbours).map(([name, n]) => [
        name,
        isRing(n)
          ? { outsideTheGrid: true }
          : { blocked: isBlocked(n), bedM: zBed[n] as number, bedStepM: (zBed[n] as number) - bedHere, depthBeforeM: hBefore[n] as number, depthAfterM: h[n] as number },
      ]),
    );
    const before = hBefore[k] as number;
    const open = Object.values(neighbours).filter((n) => !isRing(n) && !isBlocked(n));
    const dryNeighbours = open.filter((n) => (hBefore[n] as number) <= DRY_DEPTH_M).length;
    const largestBedStep = Math.max(...open.map((n) => Math.abs((zBed[n] as number) - bedHere)), 0);
    return {
      step: flood.stamp.steps,
      timeS: flood.stamp.time,
      changeM: value,
      rose: (h[k] as number) > before,
      siteRow: j - 1,
      siteColumn: i - 1,
      bedM: bedHere,
      depthBeforeM: before,
      depthAfterM: h[k] as number,
      // The three places the ruling names.
      atTheInflow: j === 1 && isInflowColumn(i),
      rowsFromTheInflowEdge: j - 1,
      onTheFront: before <= DRY_DEPTH_M || dryNeighbours > 0,
      cellWasDry: before <= DRY_DEPTH_M,
      dryNeighbours,
      largestBedStepToANeighbourM: largestBedStep,
      blockedNeighbours: Object.values(neighbours).filter((n) => isBlocked(n)).length,
      neighbours: neighbourRecords,
      faces: faceRecords,
      donorHitsInTheStep: flood.counters.donorHits,
    };
  };

  const started = Date.now();
  const windows: Record<string, unknown>[] = [];
  let best: Record<string, unknown> | null = null;
  let bestValue = 0;
  let overall: Record<string, unknown> | null = null;
  let overallValue = 0;
  let windowEnd = WINDOW_SECONDS;
  const counts = { over0_5: 0, over1: 0, over2: 0, lastOver0_5S: 0 };
  let stoppedAtLimit = false;
  let nextProgress = 20;
  while (flood.stamp.time < UNTIL_SECONDS && flood.stopped === null) {
    if (Date.now() - started > LIMIT_MINUTES * 60_000) {
      stoppedAtLimit = true;
      break;
    }
    hBefore.set(flood.state.h);
    flood.advance(1);
    const change = flood.counters.maxDepthChange.value;
    if (change > 0.5) {
      counts.over0_5 += 1;
      counts.lastOver0_5S = flood.stamp.time;
    }
    if (change > 1) counts.over1 += 1;
    if (change > 2) counts.over2 += 1;
    if (change > bestValue) {
      bestValue = change;
      best = describe();
    }
    if (change > overallValue) {
      overallValue = change;
      overall = best;
    }
    if (flood.stamp.time >= windowEnd) {
      if (best !== null) windows.push(best);
      best = null;
      bestValue = 0;
      windowEnd += WINDOW_SECONDS;
    }
    if (flood.stamp.time >= nextProgress) {
      console.log(`  ${flood.stamp.time.toFixed(0)} of ${UNTIL_SECONDS} simulated seconds after ${((Date.now() - started) / 1000).toFixed(0)} s; largest change so far ${overallValue.toFixed(3)} m`);
      nextProgress += 20;
    }
  }

  const volumes = flood.volumes();
  const output = {
    // What made the run (D-058).
    madeBy: madeBy(null),
    what: 'experiment 009, ruling 7: the largest change of depth of a cell in one step, in the 3,200 m3/s run on the second site; the engine\'s Float64 reference; no tuning',
    run: RUN,
    grid: { nx: grid.nx, ny: grid.ny, cellSize: dx, blockedCells: blocked.reduce((sum, value) => sum + value, 0) },
    timeStepS: dt,
    donorLimitSpeedMS: donorCap,
    untilSeconds: UNTIL_SECONDS,
    reachedSeconds: flood.stamp.time,
    steps: flood.stamp.steps,
    stoppedAtLimit,
    stoppedByTheGuard: flood.stopped,
    wallSeconds: (Date.now() - started) / 1000,
    stepsWithAChangeOver: counts,
    volumes,
    largest: overall,
    // The largest of each window of ten simulated seconds.
    windows,
  };
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, `${JSON.stringify(output, null, 1)}\n`);
  console.log(`reached ${flood.stamp.time.toFixed(1)} s in ${output.wallSeconds.toFixed(0)} s${stoppedAtLimit ? ', STOPPED AT ITS LIMIT' : ''}; largest change ${overallValue.toFixed(3)} m`);
});
