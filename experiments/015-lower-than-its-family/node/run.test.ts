// Experiment 015, task B: one run of test 4 or test 5 of the benchmark on the
// experiment's own copy of the reference's step (lib/switched.ts), in Node.
// A run is a diagnostic: it judges nothing.
//
// It runs under the test runner because the engine's modules are written to be
// bundled. Its options are environment variables, all starting DATUM_015_; one
// it does not know stops it before anything runs, and its first lines say what
// it runs with and its time limit.
//
//   DATUM_015_TEST=...      4 or 5                                              (required)
//   DATUM_015_LIMIT=...     the run's own time limit, minutes, 30 at most       (required)
//   DATUM_015_NAME=...      results/run-NAME.json                               (required)
//   DATUM_015_SWITCHES=...  JSON over the engine's switches of lib/switched.ts  (default {}: the engine)
//   DATUM_015_EDGES=...     closed or free: test 4's north, east and south edges (default closed, as the test says)
//   DATUM_015_BED=...       lab, zenodo or zenodo-walled: test 5's bed          (default lab; zenodo: Zenodo's where experiment 014
//                           recovered it and the lab's elsewhere; zenodo-walled: the same, and every cell the published
//                           acc run never wetted is closed, since its bed there is not known)
//   DATUM_015_SOURCE=...   lab or zenodo: test 5's source cells                (default lab: the nine cells of the line;
//                           zenodo: the four cells first wet in the published acc run, rows 214 to 217, columns 5 to 8)
//   DATUM_015_EQUAL=1       run the engine's reference beside it, step for step, and compare the
//                           state to the last bit at every sample and at the end. The reference is the engine's as it is
//                           built now: since ADR-004 amendment 4 that is the switches' defaults with friction planar
//
// What it keeps: the series at the output points (the point's own cell; in test
// 4 also the four cells round the point and the cell the published program
// samples), the volumes, the steps taken; and in .scratch/015/, not committed,
// the depth of every cell at test 4's hours and test 5's largest and last depth.
//
// From the repo root, for example:
//   DATUM_015_TEST=4 DATUM_015_LIMIT=10 DATUM_015_NAME=t4-engine npx vitest run --config experiments/015-lower-than-its-family/vitest.run.config.ts

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { it } from 'vitest';
import { madeBy, requirePinnedNode } from '../../../bench/provenance.mjs';
import { createReferenceFlood } from '../../../modules/flood/index';
import type { BoundarySegment } from '../../../modules/flood/index';
import { FIRST_DEPTH, buildCase, tableIntegral } from '../../014-benchmark/lib/case';
import type { CaseSpec } from '../../014-benchmark/lib/case';
import { WET_M, createSampleClock, firstWater, peakOf } from '../../014-benchmark/lib/series';
import { ENGINE, createSwitchedFlood } from '../lib/switched';
import type { Switches } from '../lib/switched';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..', '..');
const DATA = resolve(REPO, 'data', 'processed', 'benchmark-ea2d');
const KEEP = resolve(REPO, '.scratch', '015');
const KNOWN = ['TEST', 'LIMIT', 'NAME', 'SWITCHES', 'EDGES', 'BED', 'SOURCE', 'EQUAL'];

requirePinnedNode();
const refuse = (message: string): never => {
  console.log(`experiment 015 run: ${message}`);
  console.log(`  the options are ${KNOWN.map((name) => `DATUM_015_${name}`).join(', ')}`);
  process.exit(2);
};
for (const key of Object.keys(process.env)) {
  if (key.startsWith('DATUM_015_') && !KNOWN.includes(key.slice('DATUM_015_'.length))) refuse(`unknown option ${key}`);
}
const env = (name: string): string | null => process.env[`DATUM_015_${name}`] ?? null;
const need = (name: string): string => env(name) ?? refuse(`option DATUM_015_${name} is required`);
const test = Number(need('TEST'));
if (![4, 5].includes(test)) refuse('DATUM_015_TEST is 4 or 5');
const limitMinutes = Number(need('LIMIT'));
if (!(limitMinutes > 0 && limitMinutes <= 30)) refuse('DATUM_015_LIMIT is a number of minutes over 0, 30 at most');
const name = need('NAME');
if (!/^[a-z0-9-]+$/.test(name)) refuse('DATUM_015_NAME is small letters, digits and hyphens');
const given = JSON.parse(env('SWITCHES') ?? '{}') as Partial<Switches>;
for (const key of Object.keys(given)) {
  if (!(key in ENGINE)) refuse(`unknown switch "${key}"; the switches are ${Object.keys(ENGINE).join(', ')}`);
}
const switches: Switches = { ...ENGINE, ...given };
const edges = env('EDGES') ?? 'closed';
if (edges !== 'closed' && edges !== 'free') refuse('DATUM_015_EDGES is closed or free');
if (edges === 'free' && test !== 4) refuse('DATUM_015_EDGES=free is for test 4');
const bedKind = env('BED') ?? 'lab';
if (bedKind !== 'lab' && bedKind !== 'zenodo' && bedKind !== 'zenodo-walled') refuse('DATUM_015_BED is lab, zenodo or zenodo-walled');
if (bedKind !== 'lab' && test !== 5) refuse('DATUM_015_BED=zenodo is for test 5');
const sourceKind = env('SOURCE') ?? 'lab';
if (sourceKind !== 'lab' && sourceKind !== 'zenodo') refuse('DATUM_015_SOURCE is lab or zenodo');
if (sourceKind === 'zenodo' && test !== 5) refuse('DATUM_015_SOURCE=zenodo is for test 5');
const equal = env('EQUAL') === '1';
const changed = Object.keys(ENGINE).filter((key) => switches[key as keyof Switches] !== ENGINE[key as keyof Switches]);
// Before ADR-004 amendment 4 was built the engine's reference was every switch
// at its default; since then it is the default with the planar friction.
if (equal && (edges !== 'closed' || bedKind !== 'lab' || sourceKind !== 'lab')) refuse('DATUM_015_EQUAL=1 is for closed edges, the lab\'s bed and its source cells');

const read = JSON.parse(readFileSync(resolve(DATA, `test${test}.json`), 'utf8')) as CaseSpec & { bedFile: string; blockedFile?: string };
// The cells the published acc run's water entered at, by its first-wet times
// (ea5.inittm: the four cells wet at its first printed time, 306 s).
const ZENODO_SOURCE = [
  { row: 214, col: 5 },
  { row: 215, col: 6 },
  { row: 216, col: 7 },
  { row: 217, col: 8 },
];
const spec: typeof read =
  sourceKind === 'zenodo' && read.inflow.kind === 'source'
    ? { ...read, inflow: { ...read.inflow, cells: ZENODO_SOURCE.map((cell) => ({ ...cell, e: read.grid.westE + (cell.col + 0.5) * read.grid.cellSize, n: read.grid.northN - (cell.row + 0.5) * read.grid.cellSize })) } }
    : read;
const depth = FIRST_DEPTH[test] as number;
const floats = (file: string): Float32Array => {
  const bytes = readFileSync(resolve(DATA, file));
  return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
};

const options = {
  name,
  test,
  switches,
  switchesNotTheEngines: changed,
  edges,
  bed: bedKind,
  source: sourceKind,
  stabiliserDepthM: depth,
  depthCapM: depth,
  manning: spec.manning,
  untilSeconds: spec.untilSeconds,
  sampleSeconds: spec.sampleSeconds,
  comparedWithTheReferenceToTheLastBit: equal,
  judges: 'nothing: a diagnostic',
};
console.log(`experiment 015 run: ${JSON.stringify(options)}`);
console.log(`time limit: ${limitMinutes} minutes, held by the script`);
const provenance = madeBy(options);
console.log(`made by Node ${provenance.node} at ${provenance.nodePath}; commit ${provenance.commit}${provenance.treeClean ? ', clean' : `, ${provenance.changedCount} changed paths`}`);

const sha = (values: Float64Array): string => createHash('sha256').update(new Uint8Array(values.buffer, values.byteOffset, values.byteLength)).digest('hex');

it(`experiment 015, test ${test}: ${name}`, () => {
  const bed = floats(bedKind === 'lab' ? spec.bedFile : 'test5-zenodo-bed.f32');
  const blocked = spec.blockedFile === undefined ? null : new Uint8Array(readFileSync(resolve(DATA, spec.blockedFile)));
  let walled = 0;
  if (bedKind === 'zenodo-walled' && blocked !== null) {
    const known = new Uint8Array(readFileSync(resolve(DATA, 'test5-zenodo-known.u8')));
    for (let n = 0; n < blocked.length; n += 1) {
      if (known[n] !== 1 && blocked[n] !== 1) {
        blocked[n] = 1;
        walled += 1;
      }
    }
    console.log(`  ${name}: ${walled} open cells the published acc run never wetted are closed`);
  }
  const built = buildCase(spec, bed, blocked, depth);
  const { nx, ny, cellSize, westE, northN } = spec.grid;
  const boundaries: BoundarySegment[] = [...built.inputs.boundaries];
  if (edges === 'free') {
    // The published runs' edges (ea4.bci): free on the whole of the north, east and south sides.
    boundaries.push({ edge: 'north', from: westE, to: westE + nx * cellSize, kind: 'outflow' });
    boundaries.push({ edge: 'south', from: westE, to: westE + nx * cellSize, kind: 'outflow' });
    boundaries.push({ edge: 'east', from: northN - ny * cellSize, to: northN, kind: 'outflow' });
  }
  const inputs = { ...built.inputs, boundaries };
  const flood = createSwitchedFlood(built.domain, inputs, switches);
  const reference = equal ? createReferenceFlood(built.domain, inputs) : null;
  const W = nx + 2;
  const until = spec.untilSeconds;
  const k = (row: number, col: number): number => (row + 1) * W + (col + 1);
  // Test 4's points lie on the corner of four cells. The lab gives a point the
  // cell to its south-east; the published program samples the one to its
  // north-east (input.cpp, lines 72 and 73: a row counted from the south by floor).
  const points = spec.points.map((point) => ({
    id: point.id,
    row: point.row,
    col: point.col,
    own: k(point.row, point.col),
    four: test === 4 ? [k(point.row - 1, point.col - 1), k(point.row - 1, point.col), k(point.row, point.col - 1), k(point.row, point.col)] : [],
    publishedCell: test === 4 ? k(point.row - 1, point.col) : k(point.row, point.col),
    bedM: bed[point.row * nx + point.col] as number,
  }));
  console.log(`  ${name}: ${nx} x ${ny} cells of ${cellSize} m; first step ${flood.nextStep} s; theta ${flood.numbers.theta}; edge relaxation ${flood.numbers.edgeRelax}`);

  const due = createSampleClock(spec.sampleSeconds);
  const times: number[] = [];
  const own: number[][] = points.map(() => []);
  const four: number[][] = points.map(() => []);
  const publishedCell: number[][] = points.map(() => []);
  const stepAtSample: number[] = [];
  const gridTimes = test === 4 ? [3600, 7200, 10800, 14400] : [];
  const atHours: Record<string, unknown>[] = [];
  const largest = new Float64Array(W * (ny + 2));
  let largestAnywhere = { value: 0, row: -1, col: -1, time: 0 };
  let donor = 0;
  let scaled = 0;
  let clamps = 0;
  let comparisons = 0;
  let firstDifference: Record<string, unknown> | null = null;
  const sameBits = (a: Float64Array, b: Float64Array): number => {
    for (let n = 0; n < a.length; n += 1) if (!Object.is(a[n], b[n])) return n;
    return -1;
  };
  const compare = (): void => {
    if (reference === null || firstDifference !== null) return;
    comparisons += 1;
    const mine = flood.state;
    const theirs = reference.state;
    for (const what of ['h', 'qx', 'qy'] as const) {
      const at = sameBits(mine[what], theirs[what]);
      if (at >= 0) {
        firstDifference = { what, index: at, step: flood.steps, here: mine[what][at], reference: theirs[what][at] };
        return;
      }
    }
    if (flood.time !== reference.stamp.time) firstDifference = { what: 'time', step: flood.steps, here: flood.time, reference: reference.stamp.time };
  };

  mkdirSync(KEEP, { recursive: true });
  const keep = (file: string, values: Float64Array): void => writeFileSync(resolve(KEEP, file), new Uint8Array(values.buffer, values.byteOffset, values.byteLength));
  const gridOf = (source: Float64Array): Float64Array => {
    const out = new Float64Array(nx * ny);
    for (let r = 0; r < ny; r += 1) for (let c = 0; c < nx; c += 1) out[r * nx + c] = source[k(r, c)] as number;
    return out;
  };

  const startedAt = Date.now();
  const limitMs = limitMinutes * 60_000;
  let stoppedAtLimit = false;
  let nextProgress = until / 10;
  const { h } = flood.state;
  while (flood.time < until && flood.stopped === null) {
    if ((flood.steps & 255) === 0 && Date.now() - startedAt > limitMs) {
      stoppedAtLimit = true;
      break;
    }
    flood.step();
    if (reference !== null) reference.advance(1);
    const time = flood.time;
    donor += flood.counters.donorHits;
    scaled += flood.counters.cellsScaled;
    clamps += flood.counters.clamps;
    for (let n = 0; n < h.length; n += 1) if ((h[n] as number) > (largest[n] as number)) largest[n] = h[n] as number;
    const deepest = flood.counters.maxDepth;
    if (deepest.value > largestAnywhere.value) largestAnywhere = { value: deepest.value, row: deepest.j - 1, col: deepest.i - 1, time };
    if (due(time) >= 0) {
      times.push(time);
      stepAtSample.push(flood.steps);
      for (let p = 0; p < points.length; p += 1) {
        const point = points[p] as (typeof points)[number];
        (own[p] as number[]).push(h[point.own] as number);
        if (test === 4) {
          (four[p] as number[]).push(point.four.reduce((sum, cell) => sum + (h[cell] as number), 0) / 4);
          (publishedCell[p] as number[]).push(h[point.publishedCell] as number);
        }
      }
      compare();
    }
    if (gridTimes.length > 0 && time >= (gridTimes[0] as number)) {
      const at = gridTimes.shift() as number;
      const hours = at / 3600;
      const grid = gridOf(h);
      keep(`${name}-depth-${hours}h.f64`, grid);
      let wet = 0;
      let onAnEdge = 0;
      for (let r = 0; r < ny; r += 1) {
        for (let c = 0; c < nx; c += 1) {
          const d = grid[r * nx + c] as number;
          if (d >= WET_M) {
            wet += 1;
            if (r === 0 || r === ny - 1 || c === nx - 1) onAnEdge += 1;
          }
        }
      }
      const volumes = flood.volumes();
      atHours.push({ hours, time, steps: flood.steps, cellsWith1cm: wet, edgeCellsWith1cm: onAnEdge, storedM3: volumes.stored, outM3: volumes.out, inflowM3: volumes.inflow, sha256: sha(grid) });
    }
    if (time >= nextProgress) {
      console.log(`  ${name}: ${time.toFixed(0)} of ${until} simulated seconds after ${((Date.now() - startedAt) / 1000).toFixed(0)} s of wall time; ${flood.steps} steps; deepest so far ${largestAnywhere.value.toFixed(3)} m`);
      nextProgress += until / 10;
    }
  }
  compare();
  const wallSeconds = (Date.now() - startedAt) / 1000;
  const reachedTheEnd = flood.time >= until && flood.stopped === null;
  const volumes = flood.volumes();
  const finite = flood.stopped === null || Number.isFinite(flood.stopped.depth);
  if (test === 5) {
    keep(`${name}-largest-depth.f64`, gridOf(largest));
    keep(`${name}-depth-at-the-end.f64`, gridOf(h));
  }

  const sampleAt = (seconds: number): number => times.findIndex((time) => time >= seconds);
  const results = points.map((point, p) => {
    const series = own[p] as number[];
    const peak = peakOf(times, series);
    const end = series.at(-1) ?? 0;
    const at3h = test === 4 ? sampleAt(10800) : -1;
    return {
      id: point.id,
      row: point.row,
      col: point.col,
      bedM: point.bedM,
      peakDepthM: peak.value,
      peakAtSeconds: peak.time,
      peakLevelM: point.bedM + peak.value,
      firstWaterSeconds: firstWater(times, series),
      depthAtTheEndM: end,
      levelAtTheEndM: point.bedM + end,
      ...(test === 4
        ? {
            depthAt3hM: at3h >= 0 ? (series[at3h] as number) : null,
            fourCells: { peakDepthM: peakOf(times, four[p] as number[]).value, depthAt3hM: at3h >= 0 ? ((four[p] as number[])[at3h] as number) : null, firstWaterSeconds: firstWater(times, four[p] as number[]) },
            publishedCell: { peakDepthM: peakOf(times, publishedCell[p] as number[]).value, depthAt3hM: at3h >= 0 ? ((publishedCell[p] as number[])[at3h] as number) : null, firstWaterSeconds: firstWater(times, publishedCell[p] as number[]) },
          }
        : {}),
    };
  });

  let wetAtTheEnd = 0;
  let everWet = 0;
  for (let r = 0; r < ny; r += 1) {
    for (let c = 0; c < nx; c += 1) {
      if ((h[k(r, c)] as number) >= WET_M) wetAtTheEnd += 1;
      if ((largest[k(r, c)] as number) >= WET_M) everWet += 1;
    }
  }
  const state = flood.state;
  const output = {
    what: `experiment 015, task B: test ${test} of the Environment Agency's benchmark on the experiment's copy of the reference's step, in Node. A diagnostic: it judges nothing`,
    madeBy: provenance,
    options,
    grid: spec.grid,
    numbers: flood.numbers,
    steps: flood.steps,
    reachedSeconds: flood.time,
    reachedTheEnd,
    finite,
    stoppedByTheGuard: flood.stopped,
    limitMinutes,
    stoppedAtLimit,
    wallSeconds,
    volumes: { ...volumes, inflowByTheTableM3: tableIntegral(spec.inflow.discharge, Math.min(flood.time, until)) },
    largestDepthAnywhere: largestAnywhere,
    cellsWith1cmAtTheEnd: wetAtTheEnd,
    cellsThatReached1cm: everWet,
    limits: { facesTheDonorLimitCut: donor, cellsWhoseOutgoingFacesWereScaled: scaled, clampsAtZero: clamps },
    atHours,
    points: results,
    endState: { sha256: { h: sha(state.h), qx: sha(state.qx), qy: sha(state.qy) } },
    againstTheReference:
      reference === null
        ? null
        : {
            comparedAt: `every sample and the end: ${comparisons} comparisons of the depth and both discharges of every ring cell, and of the clock`,
            equalToTheLastBit: firstDifference === null,
            firstDifference,
            referenceEndState: { sha256: { h: sha(reference.state.h), qx: sha(reference.state.qx), qy: sha(reference.state.qy) } },
            referenceSteps: reference.stamp.steps,
          },
    series: { times, steps: stepAtSample, depthM: own, ...(test === 4 ? { fourCellsDepthM: four, publishedCellDepthM: publishedCell } : {}) },
  };
  const out = resolve(HERE, '..', 'results', `run-${name}.json`);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(output)}\n`);
  console.log(`  ${name}: reached ${flood.time.toFixed(1)} s in ${flood.steps} steps and ${wallSeconds.toFixed(0)} s; steps from ${flood.numbers.smallestStepS} to ${flood.numbers.largestStepS} s; ${flood.stopped === null ? 'not stopped by the guard' : `STOPPED BY THE GUARD at ${flood.stopped.time.toFixed(1)} s with ${flood.stopped.depth} m${finite ? '' : ' (NOT FINITE)'}`}; largest depth ${largestAnywhere.value.toFixed(4)} m`);
  for (const result of results) console.log(`     point ${result.id}: peak ${result.peakDepthM.toFixed(4)} m, first water ${String(result.firstWaterSeconds)} s, end ${result.depthAtTheEndM.toFixed(4)} m`);
  if (reference !== null) console.log(`  ${name}: against the engine's reference: ${firstDifference === null ? `EQUAL TO THE LAST BIT at ${comparisons} comparisons` : `DIFFERENT: ${JSON.stringify(firstDifference)}`}`);
  if (stoppedAtLimit) {
    console.log(`  ${name}: STOPPED AT ITS LIMIT of ${limitMinutes} minutes`);
    process.exit(3);
  }
});
