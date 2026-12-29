// The check of bench/browser.mjs's closing (D-073, D-075): the pinned browser is
// started and closed twice in a row on one port and one profile folder, as the
// driver's child, and then the same started through `open`. After each close,
// and apart from what close() says of itself, no process may name the profile
// folder and nothing may answer on the port; each second start must answer.
// It is the fault that cost experiment 018's first visible session a fourth
// block: a browser started at once after another, on the same port and
// profile, did not answer.
//
// It needs no page of the lab: the browser shows about:blank. Its window is
// minimised at once, and it runs as one hidden block of bench/limits.mjs, so a
// session must be started (node bench/session.mjs start NAME). The child's
// window may show for a moment before it is minimised.
//
// From the repo root:
//   node bench/browser-check.mjs [--port P] [--profile NAME] [--results FILE]
// Exit code 0 when every step holds, 1 when one does not.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CLOSE_WAIT_MS, portAnswers, processesOfProfile, startBrowser } from './browser.mjs';
import { startBlock } from './limits.mjs';
import { readOptions } from './options.mjs';
import { madeBy, requirePinnedNode } from './provenance.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const LIMIT_MINUTES = 2;

requirePinnedNode();
const options = readOptions(process.argv.slice(2), {
  script: 'node bench/browser-check.mjs',
  limitMinutes: LIMIT_MINUTES,
  options: {
    port: { value: 'P', default: '9349', help: 'the DevTools port both starts use' },
    profile: { value: 'NAME', default: 'browser-check-profile', help: 'the profile folder in .scratch/ both starts use' },
    results: { value: 'FILE', help: 'write the results as JSON to FILE, from the repo root' },
  },
});
const port = Number(options.port);
const profile = resolve(REPO, '.scratch', options.profile);
const ways = [
  { name: 'as the driver child', child: true },
  { name: 'through open', child: false },
];

const output = {
  what: "bench/browser.mjs: the pinned browser started and closed twice in a row on one port and one profile folder, each way of starting it",
  startedAt: new Date().toISOString(),
  madeBy: madeBy(options),
  options,
  closeWaitMs: CLOSE_WAIT_MS,
  steps: [],
  holds: false,
};
const write = () => {
  if (!options.results) return;
  const file = resolve(REPO, options.results);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(output, null, 1)}\n`);
};

let browser = null;
const block = startBlock({
  name: 'bench/browser-check.mjs',
  kind: 'hidden',
  limitMinutes: LIMIT_MINUTES,
  list: ways.flatMap((way) => [1, 2].map((k) => `about:blank, hidden, port ${port}, ${way.name}: start ${k}, then close`)),
  onLimit: async () => {
    output.error = 'stopped at the limit';
    write();
    if (browser !== null) await browser.close();
  },
});

let failures = 0;
try {
  for (const way of ways) {
    for (const k of [1, 2]) {
      const step = { way: way.name, start: k };
      const started = Date.now();
      try {
        browser = await startBrowser({ kind: 'testing', port, profile: options.profile, hidden: true, child: way.child, windowSize: [800, 600] });
        step.startMs = Date.now() - started;
        step.launchedAs = browser.launchedAs;
        step.browser = browser.browser;
        step.answers = (await browser.evaluate('1 + 1')) === 2;
        step.visibility = await browser.evaluate('document.visibilityState');
        const closing = Date.now();
        step.close = await browser.close();
        browser = null;
        step.closeMs = Date.now() - closing;
        // Apart from what close() says of itself.
        step.afterClose = { processes: processesOfProfile(profile), portAnswers: await portAnswers(port) };
        step.holds = step.answers && step.launchedAs === (way.child ? 'child' : 'open') && step.close.signals.length === 0 && step.afterClose.processes.length === 0 && !step.afterClose.portAnswers;
      } catch (error) {
        step.error = String(error?.message ?? error);
        step.holds = false;
      }
      if (!step.holds) failures += 1;
      output.steps.push(step);
      write();
      console.log(
        `  ${way.name}, start ${k}: ${step.holds ? 'holds' : 'DOES NOT HOLD'}` +
          (step.error ? `: ${step.error}` : `; started in ${step.startMs} ms, closed in ${step.closeMs} ms (went by itself: ${step.close.wentItself}; signals: ${step.close.signals.join(', ') || 'none'}); after: ${step.afterClose.processes.length} process(es), port ${step.afterClose.portAnswers ? 'answers' : 'free'}`),
      );
    }
  }
  output.holds = failures === 0;
  console.log(output.holds ? 'the check holds' : `the check does not hold: ${failures} step(s)`);
} catch (error) {
  output.error = String(error?.stack ?? error);
  console.log(`STOPPED: ${output.error}`);
} finally {
  if (browser !== null) await browser.close();
  output.elapsedSeconds = block.elapsedMs() / 1000;
  write();
  block.close();
  if (!output.holds) process.exitCode = 1;
}
