// Experiment 014, task E: tests 2, 4 and 5 of the benchmark on the GPU solver,
// on a hidden page, one backend a block, against the reference's results by the
// tolerances of the brief of step 3 session 5. Also task B's test of a source
// inside the grid on the GPU.
//
// The page must be running:
//   npx vite experiments/014-benchmark --port 5194 --strictPort
// and a session started: node bench/session.mjs start NAME.
//
// From the repo root:
//   node experiments/014-benchmark/gpu.mjs --backend webgpu
// Options:
//   --backend NAME    webgpu or webgl2 (required: one backend a block)
//   --only LIST       which parts, of: source, test2, test4, test5 (default: all)
//   --limit MINUTES   the block's limit (default and most: 10)
//   --name NAME       the results file is gpu-BACKEND-NAME.json (default: run)
//   --results DIR     the folder the reference's results are read from and this block's are written
//                     to (default: this experiment's; experiment 016's second run of rung 5 names its own)
//
// The reference's results are read from results/reference-testN-theta900-dD.json;
// the page reads the depth at the steps of the reference's samples. No test is
// shortened to fit a block: a block that reaches its limit writes what it has.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startBrowser, waitFor } from '../../bench/browser.mjs';
import { BLOCK_LIMIT_MINUTES, startBlock } from '../../bench/limits.mjs';
import { readOptions } from '../../bench/options.mjs';
import { madeBy, requirePinnedNode } from '../../bench/provenance.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PAGE = 'http://localhost:5194/';
const PARTS = ['source', 'test2', 'test4', 'test5'];
// The reference run each test is held against: theta0 = 0.9 at the test's D.
const REFERENCE = { test2: 'reference-test2-theta900-d1.json', test4: 'reference-test4-theta900-d1.json', test5: 'reference-test5-theta900-d10.json' };
// The brief's tolerances: depths, and first water within one output interval.
const TOLERANCE = { test2: { depthM: 0.005, intervalSeconds: 300 }, test4: { depthM: 0.005, intervalSeconds: 60 }, test5: { depthM: 0.02, intervalSeconds: 100 } };
const TEST2_VOLUME = 1e-3;
const WET_M = 0.01;

requirePinnedNode();
const options = readOptions(process.argv.slice(2), {
  script: 'node experiments/014-benchmark/gpu.mjs',
  limitMinutes: (values) => Number(values.limit),
  options: {
    backend: { value: 'NAME', default: '', help: 'webgpu or webgl2: one backend a block' },
    only: { value: 'LIST', default: PARTS.join(','), help: `which parts, of ${PARTS.join(', ')}` },
    limit: { value: 'MINUTES', default: String(BLOCK_LIMIT_MINUTES), help: 'the block\'s limit' },
    name: { value: 'NAME', default: 'run', help: 'the results file is gpu-BACKEND-NAME.json' },
    results: { value: 'DIR', default: 'experiments/014-benchmark/results', help: 'the folder the reference\'s results are read from and this block\'s are written to, from the repo root' },
  },
});
const backend = options.backend;
if (backend !== 'webgpu' && backend !== 'webgl2') {
  console.log(`--backend is webgpu or webgl2, got "${backend}"`);
  process.exit(2);
}
const parts = options.only.split(',');
for (const part of parts) {
  if (!PARTS.includes(part)) {
    console.log(`unknown part "${part}": one of ${PARTS.join(', ')}`);
    process.exit(2);
  }
}

const firstWater = (times, depths) => {
  for (let k = 0; k < depths.length; k += 1) if (depths[k] >= WET_M) return times[k];
  return null;
};
const peak = (values) => values.reduce((most, value) => Math.max(most, value), 0);

/** A backend's series against the reference's, point by point, by the tolerances. */
function compare(part, page, reference) {
  const tolerance = TOLERANCE[part];
  const rows = reference.points.map((point, p) => {
    const here = page.series.depthM[p];
    const there = reference.series.depthM[p];
    const hereTimes = page.series.times;
    const thereTimes = reference.series.times;
    const complete = here.length === there.length;
    let largestAtAnySample = 0;
    for (let k = 0; k < Math.min(here.length, there.length); k += 1) largestAtAnySample = Math.max(largestAtAnySample, Math.abs(here[k] - there[k]));
    const a = firstWater(hereTimes, here);
    const b = firstWater(thereTimes, there);
    const peakDifference = peak(here) - peak(there);
    const endDifference = (here.at(-1) ?? 0) - (there.at(-1) ?? 0);
    const firstDifference = a === null || b === null ? null : a - b;
    return {
      id: point.id,
      complete,
      peakDepthM: { backend: peak(here), reference: peak(there), difference: peakDifference, passed: complete && Math.abs(peakDifference) <= tolerance.depthM },
      depthAtTheEndM: { backend: here.at(-1) ?? null, reference: there.at(-1) ?? null, difference: endDifference, passed: complete && Math.abs(endDifference) <= tolerance.depthM },
      firstWaterSeconds: { backend: a, reference: b, difference: firstDifference, passed: a === null || b === null ? a === b : Math.abs(firstDifference) <= tolerance.intervalSeconds },
      largestDifferenceAtAnySampleM: largestAtAnySample,
    };
  });
  const out = { tolerance, points: rows, passed: rows.every((row) => row.peakDepthM.passed && row.depthAtTheEndM.passed && row.firstWaterSeconds.passed) };
  if (part === 'test2') {
    const inflow = reference.volumes.inflowByTheTableM3;
    const relative = Math.abs(page.volumes.stored - inflow) / inflow;
    out.volume = { storedM3: page.volumes.stored, inflowByTheTableM3: inflow, relative, tolerance: TEST2_VOLUME, passed: relative <= TEST2_VOLUME };
    out.passed = out.passed && out.volume.passed;
  }
  return out;
}

const RESULTS = resolve(HERE, '..', '..', options.results);
const out = resolve(RESULTS, `gpu-${backend}-${options.name}.json`);
const output = {
  what: 'experiment 014, task E: tests 2, 4 and 5 of the benchmark on the GPU solver of modules/flood, hidden page, against the reference; and task B\'s source inside the grid on the GPU',
  startedAt: new Date().toISOString(),
  madeBy: madeBy(options),
  options,
  backend,
  stoppedAtLimit: false,
  parts: {},
};
const write = () => {
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(output)}\n`);
};

let browser = null;
const block = startBlock({
  name: `benchmark on ${backend} (${options.name})`,
  kind: 'hidden',
  limitMinutes: Number(options.limit),
  list: parts.map((part) => `${backend}: ${part}`),
  onLimit: async () => {
    output.stoppedAtLimit = true;
    write();
    if (browser !== null) await browser.close();
  },
});

try {
  browser = await startBrowser({ kind: 'testing', port: 9340, profile: 'chrome-profile-benchmark', hidden: true });
  output.browser = browser.browser;
  output.madeBy.browser = browser.browser;
  await browser.navigate('about:blank');
  await browser.navigate(`${PAGE}?backend=${backend}`);
  await waitFor('the benchmark page', async () => {
    const state = await browser.evaluate('window.benchmarkError ? "error: " + window.benchmarkError : Boolean(window.benchmark)');
    if (typeof state === 'string') throw new Error(state);
    return state === true ? true : null;
  }, 30000);
  output.host = await browser.evaluate('window.benchmark.info()');
  output.pageHidden = await browser.evaluate('document.visibilityState');
  console.log(`${backend}: ${output.host.backend} backend, ${output.host.gpu}; page ${output.pageHidden}`);
  if (output.host.backend !== backend) throw new Error(`asked for ${backend}, the page runs ${output.host.backend}`);
  for (const part of parts) {
    const started = Date.now();
    let result;
    try {
      if (part === 'source') {
        result = await browser.evaluate('window.benchmark.source()');
      } else {
        const reference = JSON.parse(readFileSync(resolve(RESULTS, REFERENCE[part]), 'utf8'));
        const test = Number(part.slice(4));
        const page = await browser.evaluate(`window.benchmark.run(${test}, ${reference.numbers.stabiliserDepthM}, ${JSON.stringify(reference.series.steps)})`);
        result = { run: page, against: REFERENCE[part], referenceMadeBy: { node: reference.madeBy.node, commit: reference.madeBy.commit }, comparison: compare(part, page, reference) };
      }
    } catch (error) {
      result = { error: String(error?.message ?? error) };
    }
    result.wallSecondsOfCall = (Date.now() - started) / 1000;
    output.parts[part] = result;
    const verdict = result.error ? `ERROR ${result.error.slice(0, 300)}` : result.comparison === undefined ? 'done' : result.comparison.passed ? 'within the tolerances' : 'OUTSIDE A TOLERANCE';
    console.log(`  ${backend} ${part}: ${verdict} (${result.wallSecondsOfCall.toFixed(1)} s, ${Math.round(block.leftMs() / 1000)} s left in the block)`);
    write();
  }
  output.elapsedSeconds = block.elapsedMs() / 1000;
  write();
  console.log(`written to ${out}; ${output.elapsedSeconds.toFixed(0)} s of hidden page`);
} finally {
  if (browser !== null) await browser.close();
  block.close();
}
