// Experiment 009, task B.1: one run of the Float64 scheme on a site, with a trace
// of what the scheme does, to find where and why it goes unstable. Node only.
//
// Run from the repo root (Node strips the types itself):
//   node experiments/009-flood-module/instability/run.ts --q 3300 --until 6000 --name q3300
// Options:
//   --site ID            the site package in data/processed/ (default paiporta-pilot)
//   --factor N           the simulation cell as a multiple of the package's cell (default 1)
//   --q M3S              the inflow the ramp rises to
//   --ramp S             the ramp, simulated seconds (default 120, experiment 008's)
//   --until S            simulated seconds to run (default 6000)
//   --report S           one row every this many simulated seconds (default 10)
//   --options JSON       switches of scheme64.ts over experiment 008's, e.g. '{"froudeLimit":1}'
//   --name NAME          results/instability-NAME.json (default: q<discharge>)
//   --checkpoint S       keep the state every S simulated seconds in .scratch/009/ (default: none)
//   --from FILE          start from a kept state
//   --window I,J,R       with --dump-from: keep the cells within R of ring cell (I, J)
//   --dump-from S        simulated second from which the window is kept
//   --dump-every N       every N steps (default 1)
//   --dump-count N       this many times (default 60)
//   --after-failure S    simulated seconds to go on after the depth cap is passed (default 20)
//   --progress S         print a line every this many simulated seconds (default 100)
//   --limit MINUTES      the run's own time limit (default 10). At the limit it stops, writes
//                        what it has and exits with code 3. A run to 6,000 simulated seconds
//                        on a million cells takes 50 to 100 minutes: say so with --limit
//
// An option the script does not know is refused, and the first lines say what
// the run uses and its limit (direction's rule of 2026-11-14).
//
// "Failure" here: a depth over the cap the time step was computed from, or a
// value that is not finite. With the adaptive time step the cap only bounds the
// step from above, so passing it is recorded and is not a failure; a depth over
// ten caps is.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readOptions } from '../../../bench/options.mjs';
import { madeBy, requirePinnedNode } from '../../../bench/provenance.mjs';
import { EXPERIMENT_008, createSolver } from './scheme64.ts';
import type { Options } from './scheme64.ts';
import { siteCase } from './site-case.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..', '..');
requirePinnedNode();
const given = readOptions(process.argv.slice(2), {
  script: 'node experiments/009-flood-module/instability/run.ts',
  limitMinutes: (values: Record<string, string>) => Number(values.limit),
  options: {
    site: { value: 'ID', default: 'paiporta-pilot' },
    factor: { value: 'N', default: '1' },
    q: { value: 'M3S', default: '0' },
    ramp: { value: 'S', default: '120' },
    until: { value: 'S', default: '6000' },
    report: { value: 'S', default: '10' },
    options: { value: 'JSON', default: '{}' },
    name: { value: 'NAME' },
    checkpoint: { value: 'S', default: '0' },
    from: { value: 'FILE' },
    window: { value: 'I,J,R' },
    'dump-from': { value: 'S', default: 'Infinity' },
    'dump-every': { value: 'N', default: '1' },
    'dump-count': { value: 'N', default: '60' },
    'after-failure': { value: 'S', default: '20' },
    progress: { value: 'S', default: '100' },
    limit: { value: 'MINUTES', default: '10' },
  },
}) as Record<string, string | null>;
const option = (name: string): string | null => given[name] ?? null;
const siteId = option('site') as string;
const factor = Number(option('factor'));
const discharge = Number(option('q'));
const ramp = Number(option('ramp'));
const until = Number(option('until'));
const reportEvery = Number(option('report'));
const overrides = JSON.parse(option('options') as string) as Partial<Options>;
for (const key of Object.keys(overrides)) {
  if (!(key in EXPERIMENT_008)) {
    console.log(`unknown switch "${key}" in --options; the switches are ${Object.keys(EXPERIMENT_008).join(', ')}`);
    process.exit(2);
  }
}
const name = option('name') ?? `q${discharge}`;
const checkpointEvery = Number(option('checkpoint'));
const from = option('from');
const windowSpec = option('window');
const dumpFrom = Number(option('dump-from'));
const dumpEvery = Number(option('dump-every'));
const dumpCount = Number(option('dump-count'));
const afterFailure = Number(option('after-failure'));
const progressEvery = Number(option('progress'));
const limitMinutes = Number(option('limit'));
if (!(limitMinutes > 0)) {
  console.log('--limit must be a positive number of minutes');
  process.exit(2);
}

const options: Options = { ...EXPERIMENT_008, ...overrides };
console.log(`scheme switches in effect: ${JSON.stringify(options)}`);
const { input, bedOffset } = siteCase(siteId, factor);
const solver = createSolver(input, options);
const { W, H } = solver;
const SCRATCH = resolve(REPO, '.scratch', '009');

if (from !== null) {
  const meta = JSON.parse(readFileSync(`${from}.json`, 'utf8'));
  const bytes = readFileSync(`${from}.bin`);
  const all = new Float64Array(bytes.buffer, bytes.byteOffset, 3 * W * H);
  solver.h.set(all.subarray(0, W * H));
  solver.qx.set(all.subarray(W * H, 2 * W * H));
  solver.qy.set(all.subarray(2 * W * H));
  solver.steps = meta.steps;
  solver.time = meta.time;
  solver.volumeIn = meta.volumeIn;
  solver.clampedVolume = meta.clampedVolume;
}

const startedAt = Date.now();
const rows: Record<string, unknown>[] = [];
const dumps: Record<string, unknown>[] = [];
let firstOverCap: Record<string, unknown> | null = null;
let firstNotFinite: Record<string, unknown> | null = null;
let nextReport = solver.time;
let nextCheckpoint = checkpointEvery > 0 ? solver.time + checkpointEvery : Infinity;
let interval = { donorHits: 0, froudeHits: 0, cellLimitHits: 0, clamps: 0, maxChange: 0, changeI: -1, changeJ: -1, maxDepth: 0, depthI: -1, depthJ: -1 };
let stopAt = until;
let dumped = 0;

const window = windowSpec === null ? null : windowSpec.split(',').map(Number);
const dumpWindow = (): void => {
  if (window === null) return;
  const [ci, cj, r] = window as [number, number, number];
  const i0 = Math.max(0, ci - r);
  const i1 = Math.min(W - 1, ci + r);
  const j0 = Math.max(0, cj - r);
  const j1 = Math.min(H - 1, cj + r);
  const take = (field: Float64Array): number[][] => {
    const out: number[][] = [];
    for (let j = j0; j <= j1; j += 1) out.push(Array.from(field.subarray(j * W + i0, j * W + i1 + 1)));
    return out;
  };
  dumps.push({ step: solver.steps, time: solver.time, i0, j0, h: take(solver.h), qx: take(solver.qx), qy: take(solver.qy), ...(dumped === 0 ? { bed: take(solver.bed) } : {}) });
  dumped += 1;
};

const report = (): void => {
  const d = solver.diagnose();
  const balance = d.storedM3 + d.outM3 - solver.volumeIn - solver.clampedVolume;
  rows.push({
    time: solver.time,
    steps: solver.steps,
    dt: solver.dt,
    maxDepth: d.maxDepth,
    wetCells: d.wetCells,
    storedM3: d.storedM3,
    outM3: d.outM3,
    inM3: solver.volumeIn,
    clampedM3: solver.clampedVolume,
    // What is on the grid and in the ring, less what came in and what the clamp made.
    balanceM3: balance,
    maxSpeed: d.maxSpeed,
    maxFroude: d.maxFroude,
    maxCourant: d.maxCourant,
    supercriticalFaces: d.supercriticalFaces,
    sinceLastRow: interval,
    wallSeconds: (Date.now() - startedAt) / 1000,
  });
  interval = { donorHits: 0, froudeHits: 0, cellLimitHits: 0, clamps: 0, maxChange: 0, changeI: -1, changeJ: -1, maxDepth: 0, depthI: -1, depthJ: -1 };
};

const keep = (): void => {
  mkdirSync(SCRATCH, { recursive: true });
  const file = resolve(SCRATCH, `${name}-t${Math.round(solver.time)}`);
  const all = new Float64Array(3 * W * H);
  all.set(solver.h, 0);
  all.set(solver.qx, W * H);
  all.set(solver.qy, 2 * W * H);
  writeFileSync(`${file}.bin`, Buffer.from(all.buffer));
  writeFileSync(`${file}.json`, JSON.stringify({ steps: solver.steps, time: solver.time, volumeIn: solver.volumeIn, clampedVolume: solver.clampedVolume, discharge, options }));
};

let nextProgress = solver.time + progressEvery;
let stoppedAtLimit = false;
while (solver.time < stopAt) {
  if (Date.now() - startedAt > limitMinutes * 60_000) {
    stoppedAtLimit = true;
    break;
  }
  if (solver.time >= nextProgress) {
    console.log(`  ${name}: ${solver.time.toFixed(0)} of ${until} simulated seconds after ${((Date.now() - startedAt) / 1000).toFixed(0)} s; largest depth ${solver.counters.maxDepth.value.toFixed(2)} m`);
    nextProgress += progressEvery;
  }
  if (solver.time >= nextReport) {
    report();
    nextReport += reportEvery;
  }
  if (solver.time >= nextCheckpoint) {
    keep();
    nextCheckpoint += checkpointEvery;
  }
  if (solver.time >= dumpFrom && dumped < dumpCount && solver.steps % dumpEvery === 0) dumpWindow();
  const now = discharge * Math.min(1, (solver.time + 0.5 * solver.dt) / ramp);
  solver.step(now);
  const c = solver.counters;
  interval.donorHits += c.donorHits;
  interval.froudeHits += c.froudeHits;
  interval.cellLimitHits += c.cellLimitHits;
  interval.clamps += c.clamps;
  if (c.maxDepthChange.value > interval.maxChange) Object.assign(interval, { maxChange: c.maxDepthChange.value, changeI: c.maxDepthChange.i, changeJ: c.maxDepthChange.j });
  if (c.maxDepth.value > interval.maxDepth) Object.assign(interval, { maxDepth: c.maxDepth.value, depthI: c.maxDepth.i, depthJ: c.maxDepth.j });
  if (firstOverCap === null && c.maxDepth.value > options.depthCap) {
    firstOverCap = { time: solver.time, steps: solver.steps, depth: c.maxDepth.value, i: c.maxDepth.i, j: c.maxDepth.j };
    if (!options.adaptive) stopAt = Math.min(stopAt, solver.time + afterFailure);
    report();
  }
  if (!c.finite || !Number.isFinite(c.maxDepth.value) || c.maxDepth.value > 10 * options.depthCap) {
    firstNotFinite = { time: solver.time, steps: solver.steps, depth: c.maxDepth.value, i: c.maxDepth.i, j: c.maxDepth.j };
    break;
  }
}
report();

const last = rows[rows.length - 1] as Record<string, unknown>;
const output = {
  what: 'experiment 009, task B.1: the Float64 scheme on a site, traced',
  // What made the run (D-058).
  madeBy: madeBy(given),
  siteId,
  factor,
  grid: { nx: input.nx, ny: input.ny, cellSize: input.cellSize, W, H },
  bedOffsetM: bedOffset,
  inflowColumns: [input.inflowCol0, input.inflowCol1],
  dischargeM3S: discharge,
  rampSeconds: ramp,
  options,
  startedFrom: from,
  fixedTimeStep: (options.alpha * input.cellSize) / Math.sqrt(9.81 * options.depthCap),
  untilSeconds: until,
  limitMinutes,
  // True: the run stopped at its own time limit, before `untilSeconds`.
  stoppedAtLimit,
  reachedSeconds: solver.time,
  steps: solver.steps,
  firstOverCap,
  // Not finite, or over ten caps.
  firstNotFinite,
  failed: firstNotFinite !== null || (firstOverCap !== null && !options.adaptive),
  wallSeconds: (Date.now() - startedAt) / 1000,
  rows,
  dumps,
};
const out = resolve(HERE, '..', 'results', `instability-${name}.json`);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify(output)}\n`);
console.log(
  `${name}: q ${discharge}, reached ${solver.time.toFixed(1)} s in ${output.wallSeconds.toFixed(0)} s wall; ` +
    `${output.failed ? `FAILED: over the cap ${JSON.stringify(firstOverCap)}, not finite ${JSON.stringify(firstNotFinite)}` : 'no failure'}; ` +
    `largest depth at the end ${JSON.stringify(last.maxDepth)}` +
    (stoppedAtLimit ? `; STOPPED AT ITS LIMIT of ${limitMinutes} minutes, short of ${until} s` : ''),
);
if (stoppedAtLimit) process.exit(3);
