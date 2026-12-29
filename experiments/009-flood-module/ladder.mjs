// Experiment 009, task E: runs rungs 1 to 4 of the verification ladder on the
// GPU solver, on a hidden page, on both backends, and writes what the page
// returns. Correctness needs no visible page (hard rule 16): the
// browser's window is minimised and the owner's screen is not taken. It still
// uses the owner's GPU, so a run is one hidden block of bench/limits.mjs: at
// most 10 minutes, and counted in the session's 30.
//
// The page must be running:
//   npx vite experiments/009-flood-module --port 5189 --strictPort
// and a session started: node bench/session.mjs start NAME.
//
// From the repo root:
//   node experiments/009-flood-module/ladder.mjs
// Options:
//   --backends webgpu,webgl2   which backends (default: both)
//   --only LIST                which parts, of: rung1, rung2, rung3-south, rung3-east, rung4,
//                              basin, parts, cost, cost-flowing (default: all but the two costs)
//   --cost-cells N             with a cost: the side of the made-up grid (default 1000)
//   --limit MINUTES            the block's limit (default and most: 10)
//   --name NAME                the results file is ladder-gpu-NAME.json (default: run)
//   --results DIR              the folder of the results, from the repo root
//                              (default: experiments/009-flood-module/results)
//
// Nothing is judged here beyond what the page compared with the tolerances
// direction fixed. A rung that fails is written as failed.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startBrowser, waitFor } from '../../bench/browser.mjs';
import { BLOCK_LIMIT_MINUTES, startBlock } from '../../bench/limits.mjs';
import { readOptions } from '../../bench/options.mjs';
import { madeBy, requirePinnedNode } from '../../bench/provenance.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PAGE = 'http://localhost:5189/';
const PARTS = ['rung1', 'rung2', 'rung3-south', 'rung3-east', 'rung4', 'basin', 'parts', 'cost', 'cost-flowing'];
const NOT_BY_DEFAULT = ['cost', 'cost-flowing'];

requirePinnedNode();
const options = readOptions(process.argv.slice(2), {
  script: 'node experiments/009-flood-module/ladder.mjs',
  limitMinutes: (values) => Number(values.limit),
  options: {
    backends: { value: 'LIST', default: 'webgpu,webgl2', help: 'which backends' },
    only: { value: 'LIST', default: PARTS.filter((part) => !NOT_BY_DEFAULT.includes(part)).join(','), help: `which parts, of ${PARTS.join(', ')}` },
    'cost-cells': { value: 'N', default: '1000', help: 'with cost: the side of the made-up grid' },
    limit: { value: 'MINUTES', default: String(BLOCK_LIMIT_MINUTES), help: 'the block\'s limit' },
    name: { value: 'NAME', default: 'run', help: 'the results file is ladder-gpu-NAME.json' },
    results: { value: 'DIR', default: 'experiments/009-flood-module/results', help: 'the folder of the results, from the repo root' },
  },
});
const backends = options.backends.split(',');
const parts = options.only.split(',');
for (const backend of backends) {
  if (backend !== 'webgpu' && backend !== 'webgl2') {
    console.log(`unknown backend "${backend}": webgpu or webgl2`);
    process.exit(2);
  }
}
for (const part of parts) {
  if (!PARTS.includes(part)) {
    console.log(`unknown part "${part}": one of ${PARTS.join(', ')}`);
    process.exit(2);
  }
}
const costCells = Number(options['cost-cells']);

const CALLS = {
  rung1: 'rung1()',
  rung2: 'rung2()',
  'rung3-south': 'rung3("south")',
  'rung3-east': 'rung3("east")',
  rung4: 'rung4()',
  basin: 'basinAgainstReference()',
  parts: 'parts()',
  cost: `cost(${costCells}, 4)`,
  'cost-flowing': `cost(${costCells}, 4, true)`,
};

const out = resolve(HERE, '..', '..', options.results, `ladder-gpu-${options.name}.json`);
const output = {
  what: 'experiment 009, task E: rungs 1 to 4 on the GPU solver of modules/flood, hidden page; tolerances fixed by direction on 2026-11-14',
  startedAt: new Date().toISOString(),
  // What made the run (D-058); the browser is added when it has started.
  madeBy: madeBy(options),
  options,
  stoppedAtLimit: false,
  backends: {},
};
const write = () => {
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(output, null, 1)}\n`);
};

let browser = null;
const block = startBlock({
  name: `ladder (${options.name})`,
  kind: 'hidden',
  limitMinutes: Number(options.limit),
  list: backends.flatMap((backend) => parts.map((part) => `${backend}: ${part}`)),
  onLimit: async () => {
    output.stoppedAtLimit = true;
    write();
    if (browser !== null) await browser.close();
  },
});

try {
  browser = await startBrowser({ kind: 'testing', port: 9339, profile: 'chrome-profile-ladder', hidden: true });
  output.browser = browser.browser;
  output.madeBy.browser = browser.browser;
  for (const backend of backends) {
    const result = { complete: false };
    output.backends[backend] = result;
    await browser.navigate('about:blank');
    await browser.navigate(`${PAGE}?backend=${backend}`);
    await waitFor('the ladder page', async () => {
      const state = await browser.evaluate('window.ladderError ? "error: " + window.ladderError : Boolean(window.ladder)');
      if (typeof state === 'string') throw new Error(state);
      return state === true ? true : null;
    }, 30000);
    result.host = await browser.evaluate('window.ladder.info()');
    result.pageHidden = await browser.evaluate('document.visibilityState');
    console.log(`${backend}: ${result.host.backend} backend, ${result.host.gpu}; page ${result.pageHidden}`);
    if (result.host.backend !== backend) throw new Error(`asked for ${backend}, the page runs ${result.host.backend}`);
    for (const part of parts) {
      const started = Date.now();
      try {
        result[part] = await browser.evaluate(`window.ladder.${CALLS[part]}`);
      } catch (error) {
        result[part] = { error: String(error?.message ?? error) };
      }
      const value = result[part];
      result[part].wallSecondsOfCall = (Date.now() - started) / 1000;
      const verdict = value.error ? `ERROR ${value.error.slice(0, 300)}` : value.passed === undefined ? 'done' : value.passed ? 'passed' : 'FAILED';
      console.log(`  ${backend} ${part}: ${verdict} (${result[part].wallSecondsOfCall.toFixed(1)} s, ${Math.round(block.leftMs() / 1000)} s left in the block)`);
      write();
    }
    result.complete = true;
  }

  // Rung 4 between the backends, when both ran: the same case at the same steps.
  const a = output.backends.webgpu?.rung4?.depths;
  const b = output.backends.webgl2?.rung4?.depths;
  if (a && b) {
    output.betweenBackends = Object.keys(a).map((steps) => {
      let largest = 0;
      let sum = 0;
      let storedA = 0;
      let storedB = 0;
      for (let k = 0; k < a[steps].length; k += 1) {
        const difference = Math.abs(a[steps][k] - b[steps][k]);
        largest = Math.max(largest, difference);
        sum += difference;
        storedA += a[steps][k];
        storedB += b[steps][k];
      }
      return { steps: Number(steps), largest, meanAll: sum / a[steps].length, stored: Math.abs(storedB - storedA) / storedA };
    });
  }
  // The depth fields are long; what is kept of them is the comparison.
  for (const backend of Object.values(output.backends)) if (backend.rung4?.depths) delete backend.rung4.depths;
  output.elapsedSeconds = block.elapsedMs() / 1000;
  write();
  console.log(`written to ${out}; ${output.elapsedSeconds.toFixed(0)} s of hidden page`);
} finally {
  if (browser !== null) await browser.close();
  block.close();
}
