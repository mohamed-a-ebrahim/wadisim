// Experiment 016: one test of the benchmark on the flood's Float64 reference
// with ADR-004 amendment 4 built, in Node: the second run of rung 5. It is
// experiment 014's runner with the yardstick as it stands for this run: D-061
// from experiment 014's expected.json, and for test 5 D-063's water levels and
// D-064's ruling on a point that is dry in all, from this experiment's
// expected.json, which was committed before the run.
//
// It runs under the test runner because the engine's modules are written to be
// bundled. Its options are environment variables, all starting DATUM_016_; one
// it does not know stops it before anything runs, and its first lines say what
// it runs with and its time limit.
//
//   DATUM_016_TEST=...    2, 4 or 5                                         (required)
//   DATUM_016_LIMIT=...   the run's own time limit, minutes, 30 at most     (required)
//   DATUM_016_THETA0=...  the stabiliser's weight at the stabiliser depth   (default 0.9; 0.95 is the reading of sensitivity)
//   DATUM_016_D=...       D, the stabiliser depth and the cap, metres       (default: the depth rule's first D of the test)
//   DATUM_016_NAME=...    results/reference-NAME.json                       (default testN-thetaXXX-dD)
//
// A run the guard stops is written as stopped; it is run again by hand at the
// next D, and both are reported.
//
// From the repo root, for example:
//   DATUM_016_TEST=4 DATUM_016_LIMIT=10 npx vitest run --config experiments/016-amended-friction/vitest.run.config.ts

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { it } from 'vitest';
import { madeBy, requirePinnedNode } from '../../../bench/provenance.mjs';
import { createReferenceFlood, timeStepFor } from '../../../modules/flood/index';
import { DEPTH_LADDER, FIRST_DEPTH, buildCase, nextDepth, tableIntegral } from '../../014-benchmark/lib/case';
import type { CaseSpec } from '../../014-benchmark/lib/case';
import { allPassed, atLeast, inRange, judgePoints2, judgePoints45, reported } from '../../014-benchmark/lib/judge';
import type { PointResult, Verdict } from '../../014-benchmark/lib/judge';
import { WET_M, createSampleClock, firstWater, frontShape, peakOf, speedAt } from '../../014-benchmark/lib/series';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..', '..');
const DATA = resolve(REPO, 'data', 'processed', 'benchmark-ea2d');
const KNOWN = ['TEST', 'LIMIT', 'THETA0', 'D', 'NAME'];

requirePinnedNode();
const refuse = (message: string): never => {
  console.log(`experiment 016 run: ${message}`);
  console.log(`  the options are ${KNOWN.map((name) => `DATUM_016_${name}`).join(', ')}`);
  process.exit(2);
};
for (const key of Object.keys(process.env)) {
  if (key.startsWith('DATUM_016_') && !KNOWN.includes(key.slice('DATUM_016_'.length))) refuse(`unknown option ${key}`);
}
const env = (name: string): string | null => process.env[`DATUM_016_${name}`] ?? null;
const need = (name: string): string => env(name) ?? refuse(`option DATUM_016_${name} is required`);
const test = Number(need('TEST'));
if (![2, 4, 5].includes(test)) refuse('DATUM_016_TEST is 2, 4 or 5');
const limitMinutes = Number(need('LIMIT'));
if (!(limitMinutes > 0 && limitMinutes <= 30)) refuse('DATUM_016_LIMIT is a number of minutes over 0, 30 at most');
const theta0 = env('THETA0') === null ? 0.9 : Number(env('THETA0'));
if (!(theta0 > 0 && theta0 <= 1)) refuse('DATUM_016_THETA0 is a number over 0, up to 1');
const depth = env('D') === null ? (FIRST_DEPTH[test] as number) : Number(env('D'));
if (!(DEPTH_LADDER as readonly number[]).includes(depth)) refuse(`DATUM_016_D is one of ${DEPTH_LADDER.join(', ')}`);
const bedKind = 'lab';
const name = env('NAME') ?? `test${test}-theta${String(Math.round(theta0 * 1000)).padStart(3, '0')}-d${depth}`;

const spec = JSON.parse(readFileSync(resolve(DATA, `test${test}.json`), 'utf8')) as CaseSpec & { bedFile: string; blockedFile?: string; choices: Record<string, string> };
// D-061's values, as experiment 014 was judged by them; and this run's for test 5.
const expected = JSON.parse(readFileSync(resolve(HERE, '..', '..', '014-benchmark', 'expected.json'), 'utf8'));
const expected5 = JSON.parse(readFileSync(resolve(HERE, '..', 'expected.json'), 'utf8'));
const DRY_UNDER_M = expected5.ruling3.dryUnderM as number;
const floats = (file: string): Float32Array => {
  const bytes = readFileSync(resolve(DATA, file));
  return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
};
const bytesOf = (file: string): Uint8Array => new Uint8Array(readFileSync(resolve(DATA, file)));

// Judged: the yardstick's settings and the engine's own bed. Anything else is a reading beside it.
const judged = theta0 === 0.9;
const options = {
  name,
  test,
  theta0,
  stabiliserDepthM: depth,
  depthCapM: depth,
  bed: bedKind,
  manning: spec.manning,
  untilSeconds: spec.untilSeconds,
  sampleSeconds: spec.sampleSeconds,
  judgedByTheYardstick: judged,
  choices: spec.choices,
};
console.log(`experiment 016 run: ${JSON.stringify({ ...options, choices: undefined })}`);
console.log(`time limit: ${limitMinutes} minutes, held by the script`);
const provenance = madeBy(options);
console.log(`made by Node ${provenance.node} at ${provenance.nodePath}; commit ${provenance.commit}${provenance.treeClean ? ', clean' : `, ${provenance.changedCount} changed paths`}`);

it(`test ${test} on the reference: ${name}`, () => {
  const bed = floats(spec.bedFile);
  const blocked = spec.blockedFile === undefined ? null : bytesOf(spec.blockedFile);
  const { domain, inputs } = buildCase(spec, bed, blocked, depth);
  const flood = createReferenceFlood(domain, inputs, { theta0 });
  const { nx, ny, cellSize } = spec.grid;
  const W = nx + 2;
  const dt = flood.nextStep;
  const until = spec.untilSeconds;
  const points = spec.points.map((point) => ({ ...point, k: (point.row + 1) * W + (point.col + 1), bedHere: bed[point.row * nx + point.col] as number }));
  console.log(`  ${name}: ${nx} x ${ny} cells of ${cellSize} m; time step ${dt} s (${timeStepFor(cellSize, depth)}); about ${Math.ceil(until / dt)} steps to ${until} s; theta ${flood.numbers.theta}, edge relaxation ${flood.numbers.edgeRelax}`);

  const due = createSampleClock(spec.sampleSeconds);
  const times: number[] = [];
  const stepsAt: number[] = [];
  const depths: number[][] = points.map(() => []);
  const speeds: number[][] = points.map(() => []);
  const everyStepPeak = points.map(() => 0);
  const everyStepPeakSpeed = points.map(() => 0);
  const largest = new Float64Array((nx + 2) * (ny + 2));
  let largestAnywhere = { value: 0, row: -1, col: -1, time: 0 };
  // Test 4: the front's shape at its hours, against the full solver's wet cells.
  const gridTimes = [...(spec.gridSeconds ?? [])];
  const shapes: Record<string, unknown>[] = [];
  let donor = 0;
  let scaled = 0;

  const startedAt = Date.now();
  const limitMs = limitMinutes * 60_000;
  let stoppedAtLimit = false;
  let nextProgress = until / 10;
  const { h } = flood.state;
  while (flood.stamp.time < until && flood.stopped === null) {
    if ((flood.stamp.steps & 255) === 0 && Date.now() - startedAt > limitMs) {
      stoppedAtLimit = true;
      break;
    }
    flood.advance(1);
    const time = flood.stamp.time;
    donor += flood.counters.donorHits;
    scaled += flood.counters.cellsScaled;
    const { qx, qy } = flood.state;
    for (let p = 0; p < points.length; p += 1) {
      const point = points[p] as (typeof points)[number];
      const here = h[point.k] as number;
      if (here > (everyStepPeak[p] as number)) everyStepPeak[p] = here;
      const speed = speedAt(h, qx, qy, W, point.col + 1, point.row + 1);
      if (speed > (everyStepPeakSpeed[p] as number)) everyStepPeakSpeed[p] = speed;
    }
    for (let k = 0; k < h.length; k += 1) if ((h[k] as number) > (largest[k] as number)) largest[k] = h[k] as number;
    const deepest = flood.counters.maxDepth;
    if (deepest.value > largestAnywhere.value) largestAnywhere = { value: deepest.value, row: deepest.j - 1, col: deepest.i - 1, time };
    if (due(time) >= 0) {
      times.push(time);
      stepsAt.push(flood.stamp.steps);
      for (let p = 0; p < points.length; p += 1) {
        const point = points[p] as (typeof points)[number];
        (depths[p] as number[]).push(h[point.k] as number);
        (speeds[p] as number[]).push(speedAt(h, qx, qy, W, point.col + 1, point.row + 1));
      }
    }
    if (gridTimes.length > 0 && time >= (gridTimes[0] as number)) {
      const at = gridTimes.shift() as number;
      const hours = at / 3600;
      const grid = new Float64Array(nx * ny);
      let onAnEdge = 0;
      for (let r = 0; r < ny; r += 1) {
        for (let c = 0; c < nx; c += 1) {
          const d = h[(r + 1) * W + (c + 1)] as number;
          grid[r * nx + c] = d;
          if ((r === 0 || r === ny - 1 || c === nx - 1) && d >= WET_M) onAnEdge += 1;
        }
      }
      shapes.push({ hours, time, steps: flood.stamp.steps, ...frontShape(grid, bytesOf(`test4-fv1-wet-${hours}h.u8`)), edgeCellsWith1cm: onAnEdge });
    }
    if (time >= nextProgress) {
      console.log(`  ${name}: ${time.toFixed(0)} of ${until} simulated seconds after ${((Date.now() - startedAt) / 1000).toFixed(0)} s of wall time; deepest so far ${largestAnywhere.value.toFixed(3)} m`);
      nextProgress += until / 10;
    }
  }
  const wallSeconds = (Date.now() - startedAt) / 1000;
  const reachedTheEnd = flood.stamp.time >= until && flood.stopped === null;
  const volumes = flood.volumes();

  const results: (PointResult & Record<string, unknown>)[] = points.map((point, p) => {
    const series = depths[p] as number[];
    const peak = peakOf(times, series);
    const peakSpeed = peakOf(times, speeds[p] as number[]);
    const end = series.length > 0 ? (series[series.length - 1] as number) : 0;
    return {
      id: point.id,
      row: point.row,
      col: point.col,
      bedM: point.bedHere,
      peakDepthM: peak.value,
      peakAtSeconds: peak.time,
      peakDepthOverEveryStepM: everyStepPeak[p] as number,
      firstWaterSeconds: firstWater(times, series),
      depthAtTheEndM: end,
      levelAtTheEndM: point.bedHere + end,
      peakSpeedMS: peakSpeed.value,
      peakSpeedAtSeconds: peakSpeed.time,
      peakSpeedOverEveryStepMS: everyStepPeakSpeed[p] as number,
      speedAtTheEndMS: (speeds[p] as number[]).at(-1) ?? 0,
    };
  });

  // The yardstick. A run that is not the judged one is laid beside the same ranges and judges nothing.
  const verdicts: Verdict[] = [];
  if (test === 4) {
    verdicts.push(...judgePoints45(results, expected.test4.points));
    for (const shape of shapes) {
      const want = expected.test4.frontShape.atHours.find((row: { hours: number }) => row.hours === shape.hours);
      const verdict = atLeast(`front's shape, F against fv1 at ${shape.hours} h`, null, shape.F as number, want.theLabPassesAtOrOver);
      verdicts.push(want.judged ? verdict : { ...verdict, passed: null, note: 'water has reached an edge in Zenodo\'s `acc` grid at this hour: reported, not judged' });
    }
  } else if (test === 5) {
    // D-063: the peak and the end as water levels, the engine's depth plus the
    // engine's bed. D-064, ruling 3: a point dry in all passes its end as that.
    for (const want of expected5.test5.points as { id: number; peakLevelPassesInM: [number, number]; firstWaterPassesInSeconds: [number, number]; levelAtTheEndPassesInM: [number, number]; bothPublishedRunsEndUnder1cm: boolean }[]) {
      const got = results.find((result) => result.id === want.id);
      if (got === undefined) throw new Error(`experiment 016: no result at point ${want.id}`);
      verdicts.push(inRange('peak level, m', want.id, (got.bedM as number) + got.peakDepthM, want.peakLevelPassesInM));
      verdicts.push(inRange('first water, s', want.id, got.firstWaterSeconds, want.firstWaterPassesInSeconds));
      if (want.bothPublishedRunsEndUnder1cm && got.depthAtTheEndM < DRY_UNDER_M) {
        verdicts.push({ quantity: 'the end: dry in all', point: want.id, passed: true, value: got.depthAtTheEndM, passesIn: true, outsideBy: 0, note: 'under 1 cm in the engine and in both published runs: not judged by a level (D-064)' });
      } else {
        verdicts.push(inRange('level at the end, m', want.id, got.levelAtTheEndM, want.levelAtTheEndPassesInM));
      }
      verdicts.push(reported('peak depth, m', want.id, got.peakDepthM, 'reported beside, not judged (D-063)'));
      verdicts.push(reported('depth at the end, m', want.id, got.depthAtTheEndM, 'reported beside, not judged (D-063)'));
    }
    verdicts.push({ quantity: 'the run reaches 30 h, finite and under its cap', point: null, passed: reachedTheEnd, value: reachedTheEnd, passesIn: true, outsideBy: null });
  } else {
    const inflow = tableIntegral(spec.inflow.discharge, until);
    const relative = Math.abs(volumes.stored - inflow) / inflow;
    verdicts.push({ quantity: 'volume at the end against the inflow\'s volume, relative', point: null, passed: relative <= expected.test2.volumeTolerance, value: relative, passesIn: [0, expected.test2.volumeTolerance], outsideBy: Math.max(0, relative - expected.test2.volumeTolerance) });
    verdicts.push(...judgePoints2(results, expected.test2.points, WET_M));
  }
  for (const result of results) verdicts.push(reported('peak speed of the sampled series, m/s', result.id, result.peakSpeedMS as number, 'reported, not judged'));
  verdicts.push(reported('largest depth anywhere over the run, m', null, largestAnywhere.value, 'reported, not judged'));
  const complete = reachedTheEnd && !stoppedAtLimit;
  const failed = verdicts.filter((verdict) => verdict.passed === false);

  let wetAtTheEnd = 0;
  let everWet = 0;
  for (let r = 0; r < ny; r += 1) {
    for (let c = 0; c < nx; c += 1) {
      const k = (r + 1) * W + (c + 1);
      if ((h[k] as number) >= WET_M) wetAtTheEnd += 1;
      if ((largest[k] as number) >= WET_M) everWet += 1;
    }
  }
  const output = {
    what: `experiment 016: test ${test} of the Environment Agency's benchmark on the Float64 reference of modules/flood with ADR-004 amendment 4, in Node; the second run of rung 5`,
    madeBy: provenance,
    options,
    grid: spec.grid,
    numbers: { ...flood.numbers, timeStepS: dt, depthCapM: depth, stabiliserDepthM: depth },
    steps: flood.stamp.steps,
    reachedSeconds: flood.stamp.time,
    reachedTheEnd,
    stoppedByTheGuard: flood.stopped,
    nextDepthIfStoppedM: flood.stopped === null ? null : nextDepth(depth),
    limitMinutes,
    stoppedAtLimit,
    wallSeconds,
    volumes: { ...volumes, inflowByTheTableM3: tableIntegral(spec.inflow.discharge, Math.min(flood.stamp.time, until)) },
    largestDepthAnywhere: largestAnywhere,
    cellsWith1cmAtTheEnd: wetAtTheEnd,
    cellsThatReached1cm: everWet,
    limits: { facesTheDonorLimitCut: donor, cellsWhoseOutgoingFacesWereScaled: scaled },
    points: results,
    frontShape: shapes,
    verdict: {
      judgedByTheYardstick: judged,
      complete,
      passed: complete ? allPassed(verdicts) : false,
      failedQuantities: failed.length,
      verdicts,
    },
    series: { times, steps: stepsAt, depthM: depths, speedMS: speeds },
  };
  const out = resolve(HERE, '..', 'results', `reference-${name}.json`);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(output)}\n`);
  console.log(`  ${name}: reached ${flood.stamp.time.toFixed(1)} s in ${wallSeconds.toFixed(0)} s; ${flood.stopped === null ? 'not stopped by the guard' : `STOPPED BY THE GUARD at ${flood.stopped.time.toFixed(1)} s with ${flood.stopped.depth} m`}; largest depth ${largestAnywhere.value.toFixed(3)} m`);
  console.log(`  ${name}: ${judged ? 'judged' : 'beside the yardstick, judging nothing'}: ${failed.length} of ${verdicts.filter((verdict) => verdict.passed !== null).length} quantities outside their range`);
  for (const verdict of failed) console.log(`     outside: ${verdict.quantity}${verdict.point === null ? '' : `, point ${verdict.point}`}: ${JSON.stringify(verdict.value)} against ${JSON.stringify(verdict.passesIn)}`);
  if (stoppedAtLimit) {
    console.log(`  ${name}: STOPPED AT ITS LIMIT of ${limitMinutes} minutes`);
    process.exit(3);
  }
});
