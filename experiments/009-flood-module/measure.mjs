// Experiment 009, task F: the engine's flood in the viewer, on a site, driven
// through the viewer's own controls (window.datumFlood, with ?selftest=1).
//
// One call is one block of bench/limits.mjs (hard rule 16). The blocks
// are a fixed list; nothing is searched for.
//
//   rehearse       HIDDEN. No frames: the steps are taken by hand. Both cases
//                  below to full extent, then the volumes and the wet cells.
//                  It shows that the run of the visible blocks works before the
//                  owner's screen is asked for. Limit 4 minutes.
//   speed-webgpu   VISIBLE, block 1 of the brief: WebGPU backend, the package's
//                  cells, 15 steps a frame.
//   speed-webgl2   VISIBLE, block 2: WebGL 2 backend, cells twice the
//                  package's, 3 steps a frame.
//                  Each: warm-up to full extent at whatever speed it goes,
//                  pause, three minutes of rest with nothing drawn, five
//                  seconds of frames without steps (the display interval), then
//                  one run of three minutes. Limit 8 minutes.
//   shots          VISIBLE, block 3: screenshots at four simulated moments on
//                  both backends. Limit 4 minutes.
//
// A visible block starts only after the owner said go, with the
// screen unlocked. If the page turns out hidden, the block stops and says so.
//
// The viewer's dev server must be running (npm run dev) and a session started
// (node bench/session.mjs start NAME). From the repo root:
//   node experiments/009-flood-module/measure.mjs <block> --run experiments/009-flood-module/runs/<site-id>.json
// Options:
//   --run FILE        the site's run: where the inflow enters and how much (required)
//   --limit MINUTES   the block's limit, 10 at most (default: the block's own)
//   --name NAME       the results file is measure-<block>-NAME.json (default: run)
//   --results DIR     the folder of the results, from the repo root
//                     (default: experiments/009-flood-module/results)
//   --shots-folder NAME  screenshots go to .scratch/qa/NAME/ (default: flood-<site-id>)

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sleep, startBrowser, waitFor } from '../../bench/browser.mjs';
import { judgeRun, median } from '../../bench/clean-run.mjs';
import { startBlock } from '../../bench/limits.mjs';
import { readOptions } from '../../bench/options.mjs';
import { madeBy, requirePinnedNode } from '../../bench/provenance.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..');
const PAGE = 'http://localhost:5180/';
const CANVAS = { width: 1280, height: 720 };

// The fixed list. Counts and lines are those of the brief and of ruling 6.
const CASES = {
  webgpu: { backend: 'webgpu', simFactor: 1, stepsPerFrame: 15, line: 60, yardstick: 63.5 },
  webgl2: { backend: 'webgl2', simFactor: 2, stepsPerFrame: 3, line: 20, yardstick: 25.4 },
};
const BLOCKS = {
  rehearse: { kind: 'hidden', limit: 4, cases: ['webgpu', 'webgl2'] },
  'speed-webgpu': { kind: 'visible', limit: 8, cases: ['webgpu'] },
  'speed-webgl2': { kind: 'visible', limit: 8, cases: ['webgl2'] },
  shots: { kind: 'visible', limit: 4, cases: ['webgpu', 'webgl2'] },
};
const REST_SECONDS = 180;
const RUN_SECONDS = 180;
const BASELINE_SECONDS = 5;
// The warm-up: this many steps in every frame until the full extent is reached,
// and at most this long.
const WARM_UP_STEPS_PER_FRAME = 120;
const WARM_UP_AT_MOST_SECONDS = 75;
// Simulated moments of the screenshots.
const SHOT_MOMENTS = [60, 300, 1200, 3000];

requirePinnedNode();
const options = readOptions(process.argv.slice(2), {
  script: 'node experiments/009-flood-module/measure.mjs',
  limitMinutes: (values) => Number(values.limit ?? BLOCKS[values.block].limit),
  positional: { name: 'block', choices: Object.keys(BLOCKS) },
  options: {
    run: { value: 'FILE', required: true, help: "the site's run: where the inflow enters and how much" },
    limit: { value: 'MINUTES', help: "the block's limit, 10 at most (default: the block's own)" },
    name: { value: 'NAME', default: 'run', help: 'the results file is measure-<block>-NAME.json' },
    results: { value: 'DIR', default: 'experiments/009-flood-module/results', help: 'the folder of the results, from the repo root' },
    'shots-folder': { value: 'NAME', help: 'screenshots go to .scratch/qa/NAME/ (flood-<site-id> when not given)' },
  },
});
const blockName = options.block;
const plan = BLOCKS[blockName];
const limitMinutes = Number(options.limit ?? plan.limit);
const run = JSON.parse(readFileSync(resolve(REPO, options.run), 'utf8'));
const visible = plan.kind === 'visible';

const out = resolve(REPO, options.results, `measure-${blockName}-${options.name}.json`);
const output = {
  what: `experiment 009, task F: block "${blockName}" (${plan.kind} page)`,
  startedAt: new Date().toISOString(),
  // What made the run (D-058); the browser is added when it has started.
  madeBy: madeBy(options),
  options,
  run,
  canvas: CANVAS,
  rule: { restSeconds: REST_SECONDS, runSeconds: RUN_SECONDS, baselineSeconds: BASELINE_SECONDS, warmUpStepsPerFrame: WARM_UP_STEPS_PER_FRAME, warmUpAtMostSeconds: WARM_UP_AT_MOST_SECONDS },
  stoppedAtLimit: false,
  pageWasHidden: false,
  cases: [],
};
const write = () => {
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(output, null, 1)}\n`);
};

function pageUrl(which, stepsPerFrame) {
  const { inflow } = run;
  const query = new URLSearchParams({
    site: run.siteId,
    selftest: '1',
    width: String(CANVAS.width),
    height: String(CANVAS.height),
    inflow: [inflow.edge, inflow.from, inflow.to, inflow.discharge, inflow.rampSeconds].join(','),
    outflow: run.outflow,
    cap: String(run.depthCap),
    stabiliserdepth: String(run.stabiliserDepth),
    manning: String(run.manning),
    simfactor: String(which.simFactor),
    steps: String(stepsPerFrame),
    // The lines of D-044 are measured without the fourth pass: the viewer keeps
    // results by default since step 4, and this driver says so itself (D-078).
    arrival: 'off',
    // And of the scene they were measured with: the plain look, no lines draped
    // (ADR-013 made the look of form R with W2 and the lines the viewer's default).
    look: 'L0',
    lines: 'off',
  });
  if (which.backend === 'webgl2') query.set('backend', 'webgl2');
  return `${PAGE}?${query}`;
}

let browser = null;
const block = startBlock({
  name: `flood ${blockName} (${options.name})`,
  kind: plan.kind,
  limitMinutes,
  list: plan.cases.map((name) => `${run.siteId}, ${name}: ${blockName}`),
  onLimit: async () => {
    output.stoppedAtLimit = true;
    write();
    if (browser !== null) await browser.close();
  },
});

/** Rule 15: a visible block whose page is hidden stops at once. */
async function requireVisible(evaluate, when) {
  if (!visible) return;
  const state = await evaluate('document.visibilityState');
  if (state === 'visible') return;
  output.pageWasHidden = true;
  write();
  throw new Error(`the page is ${state} ${when}: the block stops here. Unlock the screen and bring the browser's window to the front; the block is not run again without asking`);
}

async function open(which, stepsPerFrame) {
  await browser.navigate('about:blank');
  await browser.navigate(pageUrl(which, stepsPerFrame));
  await waitFor('the viewer with its flood', async () => {
    const state = await browser.evaluate('window.datumSelfTestError ? "error: " + window.datumSelfTestError : Boolean(window.datumFlood)');
    if (typeof state === 'string') throw new Error(state);
    return state === true ? true : null;
  }, 60000);
  const state = await browser.evaluate('window.datumFlood.state()');
  return state;
}

const flood = (call) => browser.evaluate(`window.datumFlood.${call}`);

try {
  browser = await startBrowser({ kind: 'testing', port: 9340, profile: 'chrome-profile-flood', hidden: !visible, windowSize: [CANVAS.width + 40, CANVAS.height + 140] });
  output.browser = browser.browser;
  output.madeBy.browser = browser.browser;
  if (!visible) {
    // A hidden page gets no animation frames, and the WebGL 2 backend of
    // Three.js waits for a readback in one (WebGLUtils.js, `_clientWaitAsync`):
    // a read there would never return. On the hidden page only, a frame request
    // is a timer. The viewer itself is not changed.
    await browser.send('Page.addScriptToEvaluateOnNewDocument', {
      source: 'window.requestAnimationFrame = (callback) => window.setTimeout(() => callback(performance.now()), 2);',
    });
  }

  for (const caseName of plan.cases) {
    const which = CASES[caseName];
    const result = { case: caseName, ...which, complete: false };
    output.cases.push(result);
    const first = await open(which, which.stepsPerFrame);
    result.atLoad = first;
    result.host = await browser.evaluate('window.datumSelfTest.describe ? window.datumSelfTest.describe() : null').catch(() => null);
    console.log(`${caseName}: ${first.cells} cells of ${first.cellSize} m, ${first.blockedCells} blocked, time step ${first.timeStep.toFixed(7)} s, ${(first.memoryBytes / 1e6).toFixed(1)} MB`);
    await requireVisible(browser.evaluate, 'after loading');

    if (blockName === 'rehearse') {
      // No frames on a hidden page: the steps are taken by hand, in batches.
      const started = Date.now();
      let time = 0;
      while (time < run.fullExtentSimulatedSeconds) {
        time = await flood('advance(2000)');
        await flood('finish()');
        if ((await flood('state()')).stopped !== null) break;
      }
      result.wallSecondsToFullExtent = (Date.now() - started) / 1000;
      // Frames drawn by hand and waited for on the GPU: a rough cost of a frame
      // with the water at full extent, without and with the case's steps. Not
      // a frame time of a display.
      result.handDrawnFrameMs = { withoutSteps: await flood('drawFrames(60, 0)'), withSteps: await flood(`drawFrames(60, ${which.stepsPerFrame})`), withWarmUpSteps: await flood(`drawFrames(20, ${WARM_UP_STEPS_PER_FRAME})`) };
      // The viewer's own loop, on the hidden page's timer in place of a display:
      // frames as fast as they come, with the case's steps in each, for five
      // seconds, then everything waited for on the GPU. Milliseconds a frame,
      // without a display's cap: a rough sign of the room there is, and not a
      // frame time.
      result.loopOnTimer = {};
      for (const [label, steps] of [['withoutSteps', 0], ['withSteps', which.stepsPerFrame]]) {
        await flood(`setPace(${JSON.stringify({ kind: 'steps', perFrame: steps })})`);
        const loopStarted = Date.now();
        await flood('startRecording()');
        await flood('start()');
        await flood('loop(true)');
        await sleep(5000);
        await flood('loop(false)');
        await flood('pause()');
        const recorded = await flood('stopRecording()');
        await flood('finish()');
        const frames = recorded.intervalsMs.length + 1;
        result.loopOnTimer[label] = { frames, steps: recorded.steps, msPerFrame: (Date.now() - loopStarted) / frames, medianIntervalMs: median(recorded.intervalsMs) };
      }
      result.state = await flood('state()');
      result.depth = await flood('depthSummary()');
      result.volumes = await flood('read("volumes")');
      result.deepest = await flood('read("deepest")');
      const v = result.volumes.value;
      console.log(
        `  to ${result.state.time.toFixed(0)} s simulated in ${result.wallSecondsToFullExtent.toFixed(1)} s (${result.state.steps} steps); ` +
          `${result.state.stopped ? `STOPPED: depth ${result.state.stopped.depth}` : 'not stopped'}; largest depth ${result.depth.maxDepth.toFixed(2)} m, ${result.depth.wetCells} wet cells; ` +
          `hand-drawn frame ${result.handDrawnFrameMs.withoutSteps.toFixed(2)} ms, with ${which.stepsPerFrame} steps ${result.handDrawnFrameMs.withSteps.toFixed(2)} ms, with ${WARM_UP_STEPS_PER_FRAME} steps ${result.handDrawnFrameMs.withWarmUpSteps.toFixed(1)} ms; ` +
          `loop on a timer ${result.loopOnTimer.withoutSteps.msPerFrame.toFixed(2)} ms a frame, with ${which.stepsPerFrame} steps ${result.loopOnTimer.withSteps.msPerFrame.toFixed(2)} ms; ` +
          `in ${v.inflow.toFixed(0)} m3, stored ${v.stored.toFixed(0)}, out ${v.out.toFixed(0)}, balance ${v.balance.toFixed(1)} m3 (${((100 * v.balance) / v.inflow).toFixed(4)} %)`,
      );
    } else if (blockName === 'shots') {
      const folder = resolve(REPO, '.scratch', 'qa', options['shots-folder'] ?? `flood-${run.siteId}`);
      mkdirSync(folder, { recursive: true });
      result.shots = [];
      await flood(`setPace(${JSON.stringify({ kind: 'steps', perFrame: WARM_UP_STEPS_PER_FRAME })})`);
      for (const moment of SHOT_MOMENTS) {
        await flood('start()');
        await waitFor(`${moment} simulated seconds`, async () => {
          const state = await flood('state()');
          return state.time >= moment || state.stopped !== null ? true : null;
        }, WARM_UP_AT_MOST_SECONDS * 1000, 100);
        await flood('pause()');
        await flood('finish()');
        await sleep(300);
        await requireVisible(browser.evaluate, `at ${moment} simulated seconds`);
        const state = await flood('state()');
        const file = resolve(folder, `${caseName}-t${moment}.png`);
        writeFileSync(file, await browser.screenshot());
        result.shots.push({ moment, simulatedSeconds: state.time, stopped: state.stopped, file: file.slice(REPO.length + 1) });
        console.log(`  ${caseName} at ${state.time.toFixed(0)} s: ${file.slice(REPO.length + 1)}`);
        write();
      }
    } else {
      // 1. Warm-up to full extent, at whatever speed it goes.
      const warmStarted = Date.now();
      await flood(`setPace(${JSON.stringify({ kind: 'steps', perFrame: WARM_UP_STEPS_PER_FRAME })})`);
      await flood('start()');
      let state = await flood('state()');
      while (state.time < run.fullExtentSimulatedSeconds && state.stopped === null && Date.now() - warmStarted < WARM_UP_AT_MOST_SECONDS * 1000) {
        await sleep(500);
        state = await flood('state()');
      }
      await flood('pause()');
      await flood('finish()');
      result.warmUp = { wallSeconds: (Date.now() - warmStarted) / 1000, simulatedSeconds: state.time, steps: state.steps, reachedFullExtent: state.time >= run.fullExtentSimulatedSeconds, stopped: state.stopped };
      result.afterWarmUp = await flood('depthSummary()');
      console.log(`  warm-up: ${state.time.toFixed(0)} simulated seconds in ${result.warmUp.wallSeconds.toFixed(1)} s; largest depth ${result.afterWarmUp.maxDepth.toFixed(2)} m, ${result.afterWarmUp.wetCells} wet cells${state.stopped ? '; STOPPED by the guard' : ''}`);
      write();
      await requireVisible(browser.evaluate, 'after the warm-up');

      // 2. Three minutes of rest: nothing is drawn and nothing is computed.
      await flood('loop(false)');
      console.log(`  resting ${REST_SECONDS} s`);
      const restStarted = Date.now();
      while (Date.now() - restStarted < REST_SECONDS * 1000) {
        await sleep(Math.min(15000, REST_SECONDS * 1000 - (Date.now() - restStarted)));
        await requireVisible(browser.evaluate, 'during the rest');
      }
      await flood('loop(true)');

      // 3. A few seconds of frames without steps: the display interval.
      await flood(`setPace(${JSON.stringify({ kind: 'steps', perFrame: which.stepsPerFrame })})`);
      await sleep(500);
      await flood('startRecording()');
      await sleep(BASELINE_SECONDS * 1000);
      const baseline = await flood('stopRecording()');
      const displayIntervalMs = median(baseline.intervalsMs);
      result.baseline = { frames: baseline.intervalsMs.length, displayIntervalMs, judged: judgeRun(baseline.intervalsMs, displayIntervalMs) };
      await requireVisible(browser.evaluate, 'before the run');

      // 4. One run of three minutes.
      console.log(`  display interval ${displayIntervalMs.toFixed(3)} ms; running ${RUN_SECONDS} s at ${which.stepsPerFrame} steps a frame`);
      await flood('startRecording()');
      await flood('start()');
      await sleep(RUN_SECONDS * 1000);
      await flood('pause()');
      const recording = await flood('stopRecording()');
      await requireVisible(browser.evaluate, 'after the run');
      const judged = judgeRun(recording.intervalsMs, displayIntervalMs);
      const ratio = recording.simulatedSeconds / (recording.wallMs / 1000);
      result.run = {
        wallSeconds: recording.wallMs / 1000,
        steps: recording.steps,
        simulatedSeconds: recording.simulatedSeconds,
        // Simulated time advanced over wall-clock time, measured.
        ratio,
        stepsPerFrameMeasured: recording.steps / recording.intervalsMs.length,
        judged,
        holdsLine: judged.clean && ratio >= which.line,
        intervalsMs: recording.intervalsMs.map((value) => Math.round(value * 1000) / 1000),
      };
      result.after = { state: await flood('state()'), depth: await flood('depthSummary()'), volumes: await flood('read("volumes")') };
      console.log(
        `  ${caseName}: ${ratio.toFixed(2)} times real time over ${result.run.wallSeconds.toFixed(1)} s; median ${judged.medianMs.toFixed(3)} ms, ` +
          `${judged.longFrames} long frames of ${judged.longFramesAllowed} allowed, worst ${judged.worstMs.toFixed(1)} ms: ${judged.clean ? 'CLEAN' : 'NOT CLEAN'}; ` +
          `line ${which.line}: ${result.run.holdsLine ? 'held' : 'NOT held'}${result.after.state.stopped ? '; STOPPED by the guard' : ''}`,
      );
    }
    result.complete = true;
    write();
  }
  output.elapsedSeconds = block.elapsedMs() / 1000;
  write();
  console.log(`written to ${out.slice(REPO.length + 1)}; ${output.elapsedSeconds.toFixed(0)} s of ${plan.kind} page`);
} catch (error) {
  output.error = String(error?.message ?? error);
  write();
  console.log(`STOPPED: ${output.error}`);
  process.exitCode = 1;
} finally {
  if (browser !== null) await browser.close();
  block.close();
}
