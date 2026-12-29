// Experiment 019: the slice of step 4 session 2 in the viewer, on a hidden
// page, one backend a block (hard rule 16: the window is minimised,
// the owner's screen is not taken; each block at most 10 minutes, counted in the
// session's 30 hidden minutes). Numbers of time are indicative: a hidden page is
// slower than a visible one and gives no frame times (D-077).
//
// Blocks:
//   slice   the second site with the bed-following run and the scenario of one
//           barrier: both runs to the run file's full extent; their tables and
//           the fields the query read, written for the independent calculation
//           (check.py); the comparison; the slice's clicks: a building, the
//           barrier, a road from the list and at its cell, and a reset that makes
//           the results stale.
//   cost    the fourth pass's cost: the same run with it and without it
//           (arrival=off), no scenario, steps timed in rounds of 1,024 after a
//           warm-up, with the host's loop stopped (no frame is drawn); and the
//           cost of a read of the results.
//
// The viewer's dev server must be running (npm run dev) and a session started
// (node bench/session.mjs start NAME). From the repo root:
//   node experiments/019-coupling/measure.mjs slice --backend webgpu
// Options:
//   --backend NAME     webgpu or webgl2 (required)
//   --factor N         the simulation grid (default: 1 on webgpu, 2 on webgl2, ADR-011 section 7)
//   --limit MINUTES    the block's limit (default and most: 10)
//   --name NAME        the results file is <block>-<backend>-NAME.json (default: run)
//   --results DIR      the folder of the results, from the repo root (default: experiments/019-coupling/results)
//   --keep DIR         the folder of the fields and tables, from the repo root (default: .scratch/019)

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startBrowser, waitFor } from '../../bench/browser.mjs';
import { BLOCK_LIMIT_MINUTES, startBlock } from '../../bench/limits.mjs';
import { readOptions } from '../../bench/options.mjs';
import { madeBy, requirePinnedNode } from '../../bench/provenance.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..');
const PAGE = 'http://localhost:5180/';
const CANVAS = { width: 1280, height: 720 };
const RUN_FILE = 'experiments/017-coupling-design/runs/paiporta-pilot-bed-inflow.json';
const SCENARIO_FILE = 'street-barrier.json';
const ARRIVAL_DEPTH_M = 0.1;
const UNDER_WATER_M = 0.3;
const COST = { warmUpSeconds: 300, rounds: 5, stepsARound: 1024, reads: 5 };
const BLOCKS = ['slice', 'cost'];

requirePinnedNode();
const options = readOptions(process.argv.slice(2), {
  script: 'node experiments/019-coupling/measure.mjs',
  limitMinutes: (values) => Number(values.limit),
  positional: { name: 'block', choices: BLOCKS },
  options: {
    backend: { value: 'NAME', default: '', help: 'webgpu or webgl2 (required)' },
    factor: { value: 'N', default: '', help: 'the simulation grid (default: 1 on webgpu, 2 on webgl2)' },
    limit: { value: 'MINUTES', default: String(BLOCK_LIMIT_MINUTES), help: "the block's limit" },
    name: { value: 'NAME', default: 'run', help: 'the results file is <block>-<backend>-NAME.json' },
    results: { value: 'DIR', default: 'experiments/019-coupling/results', help: 'the folder of the results, from the repo root' },
    keep: { value: 'DIR', default: '.scratch/019', help: 'the folder of the fields and tables, from the repo root' },
  },
});
const { block: blockName, backend } = options;
if (backend !== 'webgpu' && backend !== 'webgl2') {
  console.log(`--backend is webgpu or webgl2, got "${backend}"`);
  process.exit(2);
}
const factor = Number(options.factor === '' ? (backend === 'webgpu' ? 1 : 2) : options.factor);
const run = JSON.parse(readFileSync(resolve(REPO, RUN_FILE), 'utf8'));
const scenarioFile = JSON.parse(readFileSync(resolve(REPO, 'data', 'scenarios', run.siteId, SCENARIO_FILE), 'utf8'));
const keep = resolve(REPO, options.keep);
const out = resolve(REPO, options.results, `${blockName}-${backend}-${options.name}.json`);
const output = {
  what: `experiment 019: block "${blockName}" on ${backend}, hidden page; times indicative`,
  startedAt: new Date().toISOString(),
  madeBy: madeBy(options),
  options,
  run,
  runFile: RUN_FILE,
  scenarioFile: SCENARIO_FILE,
  factor,
  arrivalDepth: ARRIVAL_DEPTH_M,
  underWaterDepth: UNDER_WATER_M,
  stoppedAtLimit: false,
};
const write = () => {
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(output, null, 1)}\n`);
};

function pageUrl({ arrival, scenario, simFactor }) {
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
    simfactor: String(simFactor),
    arrival: arrival === null ? 'off' : String(arrival),
    underwater: String(UNDER_WATER_M),
    // The scene of step 4 session 2: the plain look, no lines draped (ADR-013
    // made both the viewer's default in step 5). The panel's words changed
    // there too, so the clicks' word checks of this driver are of its commit.
    look: 'L0',
    lines: 'off',
  });
  if (scenario !== null) query.set('scenario', scenario);
  if (backend === 'webgl2') query.set('backend', 'webgl2');
  return `${PAGE}?${query}`;
}

let browser = null;
const plan = blockName === 'slice'
  ? [`${run.siteId}, ${backend}, ${factor * 1} x the package cell: base and scenario "${scenarioFile.scenario}" to ${run.fullExtentSimulatedSeconds} s; tables, fields, comparison, clicks`]
  : [`${run.siteId}, ${backend}, factor ${factor}: the steps with and without the fourth pass, ${COST.rounds} rounds of ${COST.stepsARound} after ${COST.warmUpSeconds} s; ${COST.reads} reads`];
const block = startBlock({
  name: `019 ${blockName} ${backend} (${options.name})`,
  kind: 'hidden',
  limitMinutes: Number(options.limit),
  list: plan,
  onLimit: async () => {
    output.stoppedAtLimit = true;
    write();
    if (browser !== null) await browser.close();
  },
});

async function open(url, ready) {
  await browser.navigate('about:blank');
  await browser.navigate(url);
  await waitFor('the viewer', async () => {
    const state = await browser.evaluate(`window.datumSelfTestError ? "error: " + window.datumSelfTestError : Boolean(${ready})`);
    if (typeof state === 'string') throw new Error(state);
    return state === true ? true : null;
  }, 90000);
}

const decode = (text) => Buffer.from(text, 'base64');

async function slice() {
  const started = Date.now();
  await open(pageUrl({ arrival: ARRIVAL_DEPTH_M, scenario: SCENARIO_FILE, simFactor: factor }), 'window.datumCoupling');
  output.loadSeconds = (Date.now() - started) / 1000;
  output.pageHidden = await browser.evaluate('document.visibilityState');
  output.described = await browser.evaluate('window.datumCoupling.describe()');
  if (output.described.backend !== backend) throw new Error(`asked for ${backend}, the page runs ${output.described.backend}`);
  console.log(`  loaded in ${output.loadSeconds.toFixed(1)} s, page ${output.pageHidden}: ${output.described.runs.map((r) => `${r.name} link ${r.linkMs.toFixed(0)} ms, ${r.raisedCells} raised`).join('; ')}`);
  write();

  output.ranTo = await browser.evaluate(`window.datumCoupling.runTo(${run.fullExtentSimulatedSeconds})`);
  console.log(`  both runs to ${output.ranTo.time.toFixed(1)} s in ${output.ranTo.steps} steps, ${output.ranTo.wallSeconds.toFixed(1)} s`);
  output.read = await browser.evaluate('window.datumCoupling.read()');
  console.log(`  read in ${output.read.readMs.toFixed(1)} ms: ${output.read.runs.map((r) => `${r.name} ${r.features} features ${JSON.stringify(r.statuses)}`).join('; ')}`);
  output.comparison = await browser.evaluate('window.datumCoupling.comparison()');
  write();

  // The tables and the fields the query read, for check.py.
  mkdirSync(keep, { recursive: true });
  output.kept = [];
  for (const [index, runOf] of output.described.runs.entries()) {
    const prefix = `gpu-${backend}-f${factor}-${runOf.name}`;
    const table = await browser.evaluate(`window.datumCoupling.table(${index})`);
    const fields = await browser.evaluate(`window.datumCoupling.fields(${index})`);
    writeFileSync(resolve(keep, `${prefix}-table.json`), JSON.stringify(table));
    writeFileSync(resolve(keep, `${prefix}-largest.f32`), decode(fields.largest));
    writeFileSync(resolve(keep, `${prefix}-arrival.f32`), decode(fields.arrival));
    writeFileSync(resolve(keep, `${prefix}-blocked.u8`), decode(fields.blocked));
    const meta = { run: runOf.name, scenario: runOf.scenario, stamp: fields.stamp, grid: fields.grid, arrivalDepth: fields.arrivalDepth, underWaterDepth: UNDER_WATER_M, drawn: fields.drawn, timeStep: runOf.timeStep };
    writeFileSync(resolve(keep, `${prefix}-meta.json`), JSON.stringify(meta));
    output.kept.push({ prefix, stamp: fields.stamp, features: table.features.length });
  }
  console.log(`  kept ${output.kept.map((k) => k.prefix).join(', ')} in ${options.keep}`);
  write();

  // The slice's clicks: what a person does, through the scene's own picks.
  const clicks = {};
  const want = (panel, words) => words.filter((word) => !panel.includes(word));
  const buildingsLayer = output.described.runs[0].linkLayers.find((layer) => layer.kind === 'solids').layer;
  const changed = (output.comparison?.largestChanges ?? []).find((entry) => entry.layer === buildingsLayer);
  const tableA = JSON.parse(readFileSync(resolve(keep, `gpu-${backend}-f${factor}-base-table.json`), 'utf8'));
  const wet = tableA.features.find((result) => result.layer === buildingsLayer && result.status === 'read' && result.largestDepth > 0.3);
  const buildingId = changed?.id ?? wet?.id;
  const building = await browser.evaluate(`window.datumCoupling.pickBuilding(${JSON.stringify(buildingId)})`);
  clicks.building = { id: buildingId, picked: building.feature, missing: want(building.panel, ['base run', `scenario ${scenarioFile.scenario}`, 'largest depth', 'arrival', 'change, scenario less base', 'run identity']), panel: building.panel };
  const [[e1, n1], [e2, n2]] = scenarioFile.layers[0].features[0].geometry[0];
  // A wall has no thickness: it is clicked from the street 10 m south of its middle, 3 m above the ground, at half its height.
  const middle = [(e1 + e2) / 2, (n1 + n2) / 2];
  const halfHeight = scenarioFile.layers[0].features[0].values.heightAboveGround / 2;
  const barrier = await browser.evaluate(`window.datumCoupling.pickFrom(${middle[0]}, ${middle[1]}, ${halfHeight}, ${middle[0]}, ${middle[1] - 10}, 3)`);
  clicks.barrier = { picked: barrier.feature, missing: want(barrier.panel, ['not in this run', `scenario ${scenarioFile.scenario}`, 'largest depth', 'heightAboveGround']), panel: barrier.panel };
  const list = await browser.evaluate('window.datumCoupling.linesUnderWater()');
  const fromList = await browser.evaluate('window.datumCoupling.clickPanelRow(0)');
  const roadId = fromList.split('\n')[0]?.trim();
  clicks.roadFromList = { list: list.split('\n').slice(0, 6), id: roadId, missing: want(fromList, ['base run', 'length read', `under ${UNDER_WATER_M} m of water`, 'change, scenario less base']), panel: fromList };
  // The same road at a cell it is read in: the middle of one of its segments, through the terrain's pick.
  const roads = JSON.parse(readFileSync(resolve(REPO, 'data', 'processed', run.siteId, 'roads.json'), 'utf8'));
  const road = roads.features.find((feature) => feature.id === roadId);
  clicks.roadAtCell = { tries: [] };
  for (const line of road?.geometry ?? []) {
    for (let k = 0; k + 1 < line.length && clicks.roadAtCell.tries.length < 8; k += 1) {
      const e = (line[k][0] + line[k + 1][0]) / 2;
      const n = (line[k][1] + line[k + 1][1]) / 2;
      const at = await browser.evaluate(`window.datumCoupling.pickPoint(${e}, ${n}, 1000)`);
      const found = at.feature === null && at.panel.includes(`read here\t${roadId}`);
      clicks.roadAtCell.tries.push({ e, n, picked: at.feature, found });
      if (found) {
        clicks.roadAtCell.panel = at.panel;
        break;
      }
    }
    if (clicks.roadAtCell.panel) break;
  }
  // A reset makes a new run: the tables read before are stale until read again.
  await browser.evaluate('window.datumFlood.reset()');
  const afterReset = await browser.evaluate(`window.datumCoupling.pickBuilding(${JSON.stringify(buildingId)})`);
  clicks.staleAfterReset = { stale: afterReset.panel.includes('STALE'), lines: afterReset.panel.split('\n').filter((line) => line.includes('STALE')) };
  output.clicks = clicks;
  output.sliceWorks = {
    building: clicks.building.picked?.id === buildingId && clicks.building.missing.length === 0,
    barrier: clicks.barrier.picked?.id === scenarioFile.layers[0].features[0].id && clicks.barrier.missing.length === 0,
    roadFromList: typeof roadId === 'string' && roadId.length > 0 && clicks.roadFromList.missing.length === 0,
    roadAtCell: Boolean(clicks.roadAtCell.panel),
    staleAfterReset: clicks.staleAfterReset.stale,
  };
  console.log(`  the slice: ${JSON.stringify(output.sliceWorks)}`);
  write();
}

async function cost() {
  output.cases = [];
  for (const arrival of [null, ARRIVAL_DEPTH_M]) {
    const entry = { fourthPass: arrival !== null };
    output.cases.push(entry);
    await open(pageUrl({ arrival, scenario: null, simFactor: factor }), 'window.datumFlood');
    // The host's loop is stopped: on the hidden page a frame request is a 2 ms
    // timer, and the scene drawn between the steps and their readbacks was most
    // of what a first run of this block timed on WebGL 2 (results/cost-*-loop-on.json).
    await browser.evaluate('window.datumFlood.loop(false)');
    entry.hostLoop = 'stopped';
    entry.pageHidden = await browser.evaluate('document.visibilityState');
    entry.state = await browser.evaluate('window.datumFlood.state()');
    const warm = Date.now();
    await browser.evaluate(`(async () => { const f = window.datumFlood; while (f.state().time < ${COST.warmUpSeconds}) { f.advance(1024); await f.finish(); } return f.state().time; })()`);
    entry.warmUpWallSeconds = (Date.now() - warm) / 1000;
    entry.msPerStep = [];
    for (let round = 0; round < COST.rounds; round += 1) {
      entry.msPerStep.push(await browser.evaluate(`(async () => { const f = window.datumFlood; await f.finish(); const t0 = performance.now(); f.advance(${COST.stepsARound}); await f.finish(); return (performance.now() - t0) / ${COST.stepsARound}; })()`));
    }
    entry.medianMsPerStep = [...entry.msPerStep].sort((a, b) => a - b)[Math.floor(COST.rounds / 2)];
    if (arrival !== null) {
      entry.readMs = [];
      for (let k = 0; k < COST.reads; k += 1) entry.readMs.push((await browser.evaluate('window.datumCoupling.read()')).readMs);
      entry.medianReadMs = [...entry.readMs].sort((a, b) => a - b)[Math.floor(COST.reads / 2)];
    }
    entry.memoryBytes = (await browser.evaluate('window.datumFlood.state()')).memoryBytes;
    console.log(`  fourth pass ${entry.fourthPass ? 'on ' : 'off'}: ${entry.medianMsPerStep.toFixed(3)} ms a step (median of ${COST.rounds}), ${(entry.memoryBytes / 1e6).toFixed(1)} MB${entry.medianReadMs === undefined ? '' : `; a read of the results ${entry.medianReadMs.toFixed(1)} ms`}`);
    write();
  }
  const [off, on] = output.cases;
  output.fourthPassAdds = { msPerStep: on.medianMsPerStep - off.medianMsPerStep, share: on.medianMsPerStep / off.medianMsPerStep - 1, memoryBytes: on.memoryBytes - off.memoryBytes };
  console.log(`  the fourth pass adds ${output.fourthPassAdds.msPerStep.toFixed(3)} ms a step, ${(100 * output.fourthPassAdds.share).toFixed(0)} %`);
}

try {
  browser = await startBrowser({ kind: 'testing', port: 9349, profile: 'chrome-profile-019', hidden: true, windowSize: [CANVAS.width + 40, CANVAS.height + 140] });
  output.browser = browser.browser;
  output.madeBy.browser = browser.browser;
  // A hidden page gets no animation frames, and the WebGL 2 backend of Three.js
  // waits for a readback in one (experiment 009): on the hidden page a frame
  // request is a timer. The viewer itself is not changed.
  await browser.send('Page.addScriptToEvaluateOnNewDocument', {
    source: 'window.requestAnimationFrame = (callback) => window.setTimeout(() => callback(performance.now()), 2);',
  });
  console.log(`019 ${blockName} on ${backend}, factor ${factor}`);
  if (blockName === 'slice') await slice();
  else await cost();
  output.elapsedSeconds = block.elapsedMs() / 1000;
  write();
  console.log(`written to ${out}; ${output.elapsedSeconds.toFixed(0)} s of hidden page`);
} catch (error) {
  output.error = String(error?.stack ?? error);
  write();
  console.log(`ERROR: ${output.error.slice(0, 600)}`);
  process.exitCode = 1;
} finally {
  if (browser !== null) await browser.close();
  block.close();
}
