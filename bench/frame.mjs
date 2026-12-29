// The frame block of feasibility point F2 (the brief of the session before F2,
// task E): it takes a list of cases, runs them interleaved (A B A B), records
// the load average before every case, and stops the block at its time limit.
// It judges nothing. F2's cases and its yardstick are direction's, in F2's
// brief; this driver only runs what a cases file lists (bench/frame-cases.mjs
// says what one holds).
//
// How a case is measured, experiment 018's cap-off cases as experiments 020 and
// 021 took them: the viewer's own loop, frames left out, then the intervals
// between frames recorded. With the frame cap off (the default) the browser
// runs with --disable-frame-rate-limit --disable-gpu-vsync and a frame request
// is a 2 ms timer, so an interval is the frame's time. With the cap on, on a
// visible page, the display's own pace is kept. On a hidden page a frame
// request is always the timer, since a hidden page gets none.
//
// Before every run of a case: the load average (Node's os.loadavg(), on macOS
// the figures of `sysctl vm.loadavg`), and on a visible block whether the page
// is visible; a visible block whose page turns out hidden stops at once and
// writes what it has (hard rule 15). A case's flood is warmed to the file's
// simulated time in batches waited for on the GPU, its results read and its
// traffic brought to that time, as a person's page would be by then.
//
// A judged run (`--judged NAME`, feasibility point F2's block 2): one case of
// the file, judged by D-047 as experiment 018 made its judged runs. The case's
// page is opened and its flood warmed as above; the display interval is
// measured over 5 s in the plain look L0 with the flood held still (experiment
// 018's baseline), the case's look set again; the page rests three minutes with
// its loop stopped; then three minutes along experiment 018's orbit with the
// flood at the case's steps a frame: the camera at 0.62 of the box's diagonal
// from the box's middle (its height halfway between the terrain's lowest point
// and the highest top of a drawn solid, read from the package), 32 degrees up,
// its bearing turning from 200 degrees at one turn in the three minutes. Every
// interval is kept and judged by bench/clean-run.mjs against that display
// interval; the flood's time at the first and last frame gives the times real
// time. The load is read at the block's start, before the rest and before the
// run. On a visible page the cap is on; a hidden judged run is a rehearsal of
// the path and its length, judging nothing, with a shorter rest if asked.
//
// On a visible block the display is kept awake for the block (`caffeinate -d`,
// as experiment 018's visible blocks), so that the screen does not dim or lock
// in a rest. With `--start-under LOAD` the block starts only when the 1-minute
// load average is under LOAD, waiting `--wait` minutes at most (F2's yardstick);
// the wait is before the browser starts and is not page time. If the load does
// not come under it, the result says so and nothing runs.
//
// The viewer's dev server must be running (npm run dev) and a session started
// (node bench/session.mjs start NAME). From the repo root:
//   node bench/frame.mjs --cases experiments/022-water-and-clock/cases/rehearsal.json --results experiments/022-water-and-clock/results
//   node bench/frame.mjs --cases experiments/023-f2/cases/f2.json --results experiments/023-f2/results --judged p --visible --cap on
// Options:
//   --cases FILE       the cases file, from the repo root (required)
//   --results DIR      the folder of the result, from the repo root (required); the file is frame-NAME.json
//   --name NAME        (default: run)
//   --backend NAME     webgpu or webgl2 (default webgpu)
//   --cap off|on       the browser's frame cap (default off)
//   --visible          a visible block: the window in front, an unlocked screen,
//                      and only after the owner's go (hard rules 15 and 16); without
//                      it the block is hidden: the window is minimised
//   --limit MINUTES    the block's limit (default and most: 10)
//   --judged NAME      one judged run of that case (D-047), in place of the block of cases
//   --rest SECONDS     a judged run's rest (default 180; a visible judged run rests 180)
//   --start-under LOAD start only when the 1-minute load average is under LOAD
//   --wait MINUTES     how long to wait for it at most (default 5)

import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus, loadavg } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startBrowser, sleep, waitFor } from './browser.mjs';
import { judgeRun, median } from './clean-run.mjs';
import { isDrawn, readPackage } from './expected.mjs';
import { blockList, readCases, runOrder } from './frame-cases.mjs';
import { BLOCK_LIMIT_MINUTES, startBlock } from './limits.mjs';
import { readOptions } from './options.mjs';
import { madeBy, requirePinnedNode } from './provenance.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const UNCAPPED_FLAGS = ['--disable-frame-rate-limit', '--disable-gpu-vsync'];
/** Steps of the flood in a batch of the warm-up, each batch waited for on the GPU (experiment 020's runTo). */
const WARM_BATCH = 2000;
/** A judged run (D-047): three minutes of rest, then three minutes; the display interval over 5 s (experiment 018). */
const JUDGED = { restSeconds: 180, runSeconds: 180, baselineSeconds: 5, baselineLook: 'L0' };
/** Experiment 018's orbit (its page/settings.ts): one turn in the three minutes of a judged run. */
const ORBIT = { secondsPerTurn: 180, startAzimuthDeg: 200, elevationDeg: 32, distanceShare: 0.62 };

requirePinnedNode();
const options = readOptions(process.argv.slice(2), {
  script: 'node bench/frame.mjs',
  limitMinutes: (values) => Number(values.limit),
  options: {
    cases: { value: 'FILE', required: true, help: 'the cases file, from the repo root' },
    results: { value: 'DIR', required: true, help: 'the folder of the result, from the repo root' },
    name: { value: 'NAME', default: 'run', help: 'the result is frame-NAME.json' },
    backend: { value: 'NAME', default: 'webgpu', help: 'webgpu or webgl2' },
    cap: { value: 'ON_OR_OFF', default: 'off', help: "off: the browser's frame cap off and a 2 ms frame timer; on: the display's pace (a visible page)" },
    visible: { help: "a visible block: the window in front; only after the owner's go" },
    limit: { value: 'MINUTES', default: String(BLOCK_LIMIT_MINUTES), help: "the block's limit" },
    judged: { value: 'NAME', help: 'one judged run of that case (D-047), in place of the block of cases' },
    rest: { value: 'SECONDS', default: String(JUDGED.restSeconds), help: "a judged run's rest; a visible one rests 180" },
    'start-under': { value: 'LOAD', help: 'start only when the 1-minute load average is under LOAD' },
    wait: { value: 'MINUTES', default: '5', help: 'how long to wait for that at most' },
  },
});
const fail = (message) => {
  console.log(message);
  process.exit(2);
};
if (options.backend !== 'webgpu' && options.backend !== 'webgl2') fail(`--backend is webgpu or webgl2, got "${options.backend}"`);
if (options.cap !== 'off' && options.cap !== 'on') fail(`--cap is off or on, got "${options.cap}"`);
const visible = options.visible === true;
if (options.cap === 'on' && !visible) fail('--cap on needs a visible page: a hidden page has no display to keep the pace of');
const judgedName = options.judged ?? null;
const restSeconds = Number(options.rest);
if (!(restSeconds >= 0)) fail(`--rest is a number of seconds, got "${options.rest}"`);
if (judgedName !== null && visible && options.cap !== 'on') fail('a visible judged run keeps the display\'s pace: --cap on (D-047)');
if (judgedName !== null && visible && restSeconds !== JUDGED.restSeconds) fail(`a visible judged run rests ${JUDGED.restSeconds} s (D-047)`);
if (judgedName === null && options.rest !== String(JUDGED.restSeconds)) fail('--rest is for a judged run (--judged NAME)');
const startUnder = options['start-under'] === undefined || options['start-under'] === null ? null : Number(options['start-under']);
if (startUnder !== null && !(startUnder > 0)) fail(`--start-under is a load average above zero, got "${options['start-under']}"`);
const waitMinutes = Number(options.wait);
if (!(waitMinutes >= 0)) fail(`--wait is a number of minutes, got "${options.wait}"`);
let spec;
try {
  spec = readCases(JSON.parse(readFileSync(resolve(REPO, options.cases), 'utf8')));
} catch (error) {
  fail(`${options.cases}: ${error.message}`);
}

/** Whether the Mac's screen is locked (ioreg's CGSSessionScreenIsLocked); null when it cannot be told. */
function screenLocked() {
  try {
    const out = execFileSync('/usr/sbin/ioreg', ['-n', 'Root', '-d1', '-a'], { encoding: 'utf8' });
    const at = out.indexOf('<key>CGSSessionScreenIsLocked</key>');
    if (at < 0) return false;
    return out.slice(at, at + 80).includes('<true/>');
  } catch {
    return null;
  }
}
if (visible && screenLocked() !== false) fail('a visible block needs the screen unlocked and the owner\'s go (hard rules 15 and 16): the screen is locked, or its state cannot be read');

const judgedCase = judgedName === null ? null : spec.cases.find((entry) => entry.name === judgedName);
if (judgedName !== null && judgedCase === undefined) fail(`--judged ${judgedName}: the cases file has no such case; its cases are ${spec.cases.map((entry) => entry.name).join(', ')}`);
if (judgedCase && spec.shared !== null) fail('a judged run steps its flood, so its case is on a page of its own (a file with "shared": null)');
if (judgedCase && judgedCase.steps === 0) fail(`--judged ${judgedName}: a judged run steps its flood; this case holds it still`);

const out = resolve(REPO, options.results, `frame-${options.name}.json`);
const load = () => ({ loadAverage1m5m15m: loadavg(), logicalCpus: cpus().length, at: new Date().toISOString() });
const order = judgedCase ? [] : runOrder(spec.cases, spec.rounds);
const output = {
  what: judgedCase
    ? `bench/frame.mjs: a judged run of case "${judgedCase.name}" (D-047) of ${spec.what}. ${visible ? 'A visible page; judged by bench/clean-run.mjs' : 'A hidden page: a rehearsal of the path and its length, judging nothing'}`
    : `bench/frame.mjs: ${spec.what}. Judges nothing; ${visible ? 'a visible page' : 'a hidden page, so its times are indicative'}`,
  startedAt: new Date().toISOString(),
  madeBy: madeBy(options),
  options,
  cases: spec,
  method: judgedCase
    ? `the case's page opened and its flood warmed to ${spec.warmUpSeconds} simulated seconds; the display interval: the median interval over ${JUDGED.baselineSeconds} s of the viewer's own loop in ${JUDGED.baselineLook} with the flood held still, at the orbit's start; the case's look set again; ${restSeconds} s of rest with the loop stopped; then ${JUDGED.runSeconds} s of the viewer's own loop along experiment 018's orbit (${JSON.stringify(ORBIT)}, the distance a share of the box's diagonal) with the flood at ${judgedCase.steps} steps a frame, every interval kept; ` +
      (options.cap === 'on' ? "the display's own pace (the cap on)" : visible ? "the browser's frame cap off" : 'a hidden page: a frame request is a 2 ms timer') +
      '; judged by bench/clean-run.mjs; the load average at the start, before the rest and before the run'
    : `the viewer's own loop, ${spec.leftOutSeconds} s of frames left out, then the intervals between frames over ${spec.seconds} s; ` +
    (options.cap === 'off' ? `the browser's frame cap off (${UNCAPPED_FLAGS.join(' ')}) and a frame request a 2 ms timer` : "the display's own pace") +
    `; each case's flood warmed to ${spec.warmUpSeconds} simulated seconds; ${spec.shared === null ? 'every run of a case on a page of its own' : 'every case on one shared page, the flood held still'}; the cases interleaved over ${spec.rounds} round(s); the load average before every run`,
  loadAtStart: load(),
  stoppedAtLimit: false,
  stoppedBecause: null,
  runs: [],
};
const write = () => {
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(output, null, 1)}\n`);
};

// The yardstick's start: the 1-minute load under a figure, waited for before the browser starts.
if (startUnder !== null) {
  const waitStarted = Date.now();
  const readings = [];
  for (;;) {
    const now = load();
    readings.push({ at: now.at, load1m: now.loadAverage1m5m15m[0] });
    if (now.loadAverage1m5m15m[0] < startUnder) break;
    if (Date.now() - waitStarted >= waitMinutes * 60000) {
      output.startWait = { under: startUnder, waitMinutes, readings, started: false };
      output.stoppedBecause = `the 1-minute load average did not come under ${startUnder} in ${waitMinutes} minutes (last ${now.loadAverage1m5m15m[0].toFixed(2)}): the block did not start`;
      write();
      console.log(output.stoppedBecause);
      process.exit(3);
    }
    console.log(`  waiting for the 1-minute load to come under ${startUnder}: ${now.loadAverage1m5m15m[0].toFixed(2)} (${((Date.now() - waitStarted) / 1000).toFixed(0)} s of ${waitMinutes * 60})`);
    await sleep(10000);
  }
  output.startWait = { under: startUnder, waitMinutes, readings, started: true, waitedSeconds: (Date.now() - waitStarted) / 1000 };
  output.loadAtStart = load();
}

// A visible block keeps the display awake while it runs, as experiment 018's did.
let caffeinate = null;
if (visible) {
  caffeinate = spawn('/usr/bin/caffeinate', ['-d', '-w', String(process.pid)], { stdio: 'ignore' });
  output.displayAwake = { command: `/usr/bin/caffeinate -d -w ${process.pid}`, pid: caffeinate.pid };
}

let browser = null;
const block = startBlock({
  name: `frame ${options.name} (${options.cases})`,
  kind: visible ? 'visible' : 'hidden',
  limitMinutes: Number(options.limit),
  list: judgedCase
    ? [`judged run of ${judgedCase.name}: ${judgedCase.what}, ${judgedCase.steps} steps a frame; display interval over ${JUDGED.baselineSeconds} s, ${restSeconds} s of rest, ${JUDGED.runSeconds} s along experiment 018's orbit`]
    : blockList(spec),
  onLimit: async () => {
    output.stoppedAtLimit = true;
    output.loadAtEnd = load();
    write();
    if (browser !== null) await browser.close();
    caffeinate?.kill();
  },
});
const evaluate = (expression) => browser.evaluate(expression);

function url(query) {
  const params = new URLSearchParams({ selftest: '1', width: String(spec.canvas.width), height: String(spec.canvas.height), ...query });
  if (options.backend === 'webgl2') params.set('backend', 'webgl2');
  return `${spec.page}?${params}`;
}

/** Opens a page and waits until the viewer says it is ready, or failed. */
async function open(address) {
  await browser.navigate('about:blank');
  await browser.navigate(address);
  await waitFor(
    'the viewer',
    async () => {
      const state = await evaluate('window.datumSelfTestError ? "error: " + window.datumSelfTestError : Boolean(window.datumLook && window.datumClock && document.getElementById("message").textContent === "")');
      if (typeof state === 'string') throw new Error(state);
      return state === true ? true : null;
    },
    120000,
  );
  await evaluate('window.datumLook.loop(false)');
  const description = await evaluate('window.datumSelfTest.describe()');
  if (description.host.backend !== options.backend) throw new Error(`asked for ${options.backend}, the page runs ${description.host.backend}`);
  return description;
}

/** The flood to the file's simulated time, its results read and its traffic brought there: a person's page by then. */
async function warm() {
  if (!(await evaluate('Boolean(window.datumFlood)'))) return { flood: false };
  const started = Date.now();
  const time = await evaluate(`(async () => {
    const flood = window.datumFlood;
    let time = flood.state().time;
    while (time < ${spec.warmUpSeconds}) {
      const left = Math.ceil((${spec.warmUpSeconds} - time) / flood.state().timeStep);
      time = flood.advance(Math.min(${WARM_BATCH}, left));
      await flood.finish();
      if (flood.state().stopped !== null) break;
    }
    if (window.datumCoupling) await window.datumCoupling.read();
    if (window.datumTraffic) window.datumTraffic.follow();
    return time;
  })()`);
  const state = await evaluate('window.datumFlood.state()');
  return { flood: true, warmedTo: time, warmSeconds: (Date.now() - started) / 1000, cellSize: state.cellSize, cells: state.cells, timeStep: state.timeStep, stopped: state.stopped };
}

/** Sets what a case on the shared page changes, through the page, and resolves when its shaders are compiled. */
async function apply(entry) {
  if (entry.water !== null) await evaluate(`window.datumClock.chooseWater(${JSON.stringify(entry.water)}, ${JSON.stringify(entry.waterWithout)})`);
  if (entry.look !== null) await evaluate(`window.datumLook.setLook(${JSON.stringify(entry.look)})`);
}

/** The pages of a block; the shared one is opened and warmed once. */
let sharedPage = null;

async function runCase(entry, round) {
  const result = { name: entry.name, round, what: entry.what, steps: entry.steps, loadBefore: load() };
  output.runs.push(result);
  if (spec.shared === null) {
    result.url = url(entry.query);
    const opened = Date.now();
    result.page = await open(result.url);
    result.openSeconds = (Date.now() - opened) / 1000;
    result.warm = await warm();
  } else {
    if (sharedPage === null) {
      const address = url(spec.shared.query);
      const opened = Date.now();
      sharedPage = { url: address, page: await open(address), openSeconds: (Date.now() - opened) / 1000 };
      sharedPage.warm = await warm();
      output.sharedPage = sharedPage;
    }
    result.url = sharedPage.url;
    const applied = Date.now();
    await apply(entry);
    result.applySeconds = (Date.now() - applied) / 1000;
  }
  result.pageVisibility = await evaluate('document.visibilityState');
  if (visible && result.pageVisibility !== 'visible') {
    output.stoppedBecause = `the page of case "${entry.name}" (round ${round}) is ${result.pageVisibility}: a visible block stops (hard rule 15)`;
    throw new Error(output.stoppedBecause);
  }
  result.look = (await evaluate('window.datumLook.describe()')).host.look;
  const hasFlood = await evaluate('Boolean(window.datumFlood)');
  if (entry.steps > 0 && !hasFlood) throw new Error(`case "${entry.name}" asks for ${entry.steps} steps a frame on a page with no flood`);
  if (hasFlood) {
    await evaluate(entry.steps > 0 ? `(() => { window.datumFlood.setPace({ kind: 'steps', perFrame: ${entry.steps} }); window.datumFlood.start(); })()` : 'window.datumFlood.pause()');
  }
  await evaluate('window.datumLook.loop(true)');
  await sleep(spec.leftOutSeconds * 1000);
  const before = hasFlood ? await evaluate('window.datumFlood.state()') : null;
  const recorded = await evaluate(`window.datumLook.recordFrames(${spec.seconds})`);
  const after = hasFlood ? await evaluate('window.datumFlood.state()') : null;
  if (hasFlood) await evaluate('window.datumFlood.pause()');
  await evaluate('window.datumLook.loop(false)');
  Object.assign(result, { frames: recorded });
  if (before !== null && after !== null) {
    result.flood = { timeBefore: before.time, timeAfter: after.time, stepsAFrame: (after.steps - before.steps) / recorded.count, stopped: after.stopped };
    if (after.steps > before.steps) result.flood.timesRealTime = ((after.time - before.time) / (recorded.count * recorded.mean)) * 1000;
  }
  result.loadAfter = load();
  console.log(
    `  ${entry.name} (round ${round}): mean ${recorded.mean.toFixed(2)} ms, median ${recorded.median.toFixed(2)} ms over ${recorded.count} frames` +
      `${result.flood ? `, ${result.flood.stepsAFrame.toFixed(1)} steps a frame` : ''}; load before ${result.loadBefore.loadAverage1m5m15m.map((v) => v.toFixed(2)).join(' ')}; page ${result.pageVisibility}`,
  );
  write();
}

/** Stops a visible block whose page is hidden (hard rule 15). */
async function requireVisible(when) {
  if (!visible) return;
  const state = await evaluate('document.visibilityState');
  if (state !== 'visible') {
    output.stoppedBecause = `the page is ${state} ${when}: a visible block stops (hard rule 15)`;
    throw new Error(output.stoppedBecause);
  }
}

/** Experiment 018's orbit on this page: its box from the page's frame and terrain and the package's solids. */
function orbitOf(description, siteId) {
  const pack = readPackage(siteId);
  let highest = description.terrainBounds.maxH;
  for (const feature of pack.features) for (const solid of feature.solids) if (isDrawn(solid) && solid.top > highest) highest = solid.top;
  const { bbox } = description.frame;
  const diagonal = Math.hypot(bbox.maxE - bbox.minE, bbox.maxN - bbox.minN);
  return {
    target: { e: (bbox.minE + bbox.maxE) / 2, n: (bbox.minN + bbox.maxN) / 2, h: (description.terrainBounds.minH + highest) / 2 },
    startAzimuthDeg: ORBIT.startAzimuthDeg,
    secondsPerTurn: ORBIT.secondsPerTurn,
    elevationDeg: ORBIT.elevationDeg,
    distance: ORBIT.distanceShare * diagonal,
  };
}

/** One judged run (D-047) of a case on a page of its own. */
async function judgedRun(entry) {
  const result = { name: entry.name, what: entry.what, steps: entry.steps, complete: false, loadAtStart: load() };
  output.judged = result;
  result.url = url(entry.query);
  const opened = Date.now();
  result.page = await open(result.url);
  result.openSeconds = (Date.now() - opened) / 1000;
  result.warm = await warm();
  if (!result.warm.flood) throw new Error(`case "${entry.name}": a judged run needs a flood on its page`);
  await requireVisible('after the warm-up');
  const description = await evaluate('window.datumSelfTest.describe()');
  result.orbit = orbitOf(description, entry.query.site);
  result.lookAsOpened = (await evaluate('window.datumLook.describe()')).host.look;
  result.waterAsOpened = { form: await evaluate('window.datumClock.waterChosen()'), leftOut: await evaluate('window.datumClock.waterLeftOut()') };
  write();
  // The display interval: the plain look, the flood held still, at the orbit's start (experiment 018's baseline).
  const lookId = await evaluate('window.datumLook.lookId()');
  await evaluate('window.datumFlood.pause()');
  await evaluate(`window.datumLook.setLook(${JSON.stringify(JUDGED.baselineLook)})`);
  await evaluate(`window.datumSelfTest.setView(${JSON.stringify({ target: result.orbit.target, azimuthDeg: result.orbit.startAzimuthDeg, elevationDeg: result.orbit.elevationDeg, distance: result.orbit.distance })})`);
  await evaluate('window.datumLook.loop(true)');
  await sleep(500);
  const baseline = await evaluate(`window.datumLook.recordAlong(${JUDGED.baselineSeconds}, null)`);
  await evaluate('window.datumLook.loop(false)');
  const displayIntervalMs = median(baseline.intervalsMs);
  result.baseline = { look: JUDGED.baselineLook, seconds: JUDGED.baselineSeconds, frames: baseline.intervalsMs.length, displayIntervalMs, summary: baseline.summary };
  const setStarted = Date.now();
  await evaluate(`window.datumLook.setLook(${JSON.stringify(lookId)})`);
  result.setLookSeconds = (Date.now() - setStarted) / 1000;
  result.lookAsRun = (await evaluate('window.datumLook.describe()')).host.look;
  result.waterAsRun = { form: await evaluate('window.datumClock.waterChosen()'), leftOut: await evaluate('window.datumClock.waterLeftOut()') };
  console.log(`  judged ${entry.name}: display interval ${displayIntervalMs.toFixed(3)} ms over ${baseline.intervalsMs.length} frames; look ${result.lookAsRun.name}, water ${result.waterAsRun.form}${result.waterAsRun.leftOut.length > 0 ? ` without ${result.waterAsRun.leftOut.join(', ')}` : ''}; resting ${restSeconds} s`);
  write();
  result.loadBeforeRest = load();
  const restStarted = Date.now();
  while (Date.now() - restStarted < restSeconds * 1000) {
    await sleep(Math.min(15000, restSeconds * 1000 - (Date.now() - restStarted)));
    await requireVisible('during the rest');
  }
  result.restedSeconds = (Date.now() - restStarted) / 1000;
  await requireVisible('before the run');
  result.loadBefore = load();
  result.pageVisibility = await evaluate('document.visibilityState');
  console.log(`  judged ${entry.name}: running ${JUDGED.runSeconds} s along the orbit, ${entry.steps} steps a frame; load before ${result.loadBefore.loadAverage1m5m15m.map((v) => v.toFixed(2)).join(' ')}`);
  await evaluate(`(() => { window.datumFlood.setPace({ kind: 'steps', perFrame: ${entry.steps} }); window.datumFlood.start(); })()`);
  const recording = await evaluate(`window.datumLook.recordAlong(${JUDGED.runSeconds}, ${JSON.stringify(result.orbit)})`);
  await evaluate('window.datumFlood.pause()');
  await evaluate('window.datumLook.loop(false)');
  await requireVisible('after the run');
  result.loadAfter = load();
  const wallSeconds = recording.intervalsMs.reduce((sum, value) => sum + value, 0) / 1000;
  const judged = judgeRun(recording.intervalsMs, displayIntervalMs);
  result.run = {
    seconds: JUDGED.runSeconds,
    frames: recording.intervalsMs.length,
    wallSeconds,
    flood: { first: recording.first, last: recording.last, simulatedSeconds: recording.last.time - recording.first.time, steps: recording.last.steps - recording.first.steps },
    timesRealTime: (recording.last.time - recording.first.time) / wallSeconds,
    summary: recording.summary,
    judged,
    intervalsMs: recording.intervalsMs.map((value) => Math.round(value * 1000) / 1000),
  };
  result.after = await evaluate('window.datumFlood.state()');
  result.complete = true;
  write();
  console.log(
    `  judged ${entry.name}: ${visible ? (judged.clean ? 'CLEAN' : 'NOT CLEAN') : 'a rehearsal, judging nothing'}; median ${judged.medianMs?.toFixed(3)} ms against ${displayIntervalMs.toFixed(3)}, ${judged.longFrames} long of ${judged.longFramesAllowed} allowed, worst ${judged.worstMs?.toFixed(1)} ms; ${result.run.timesRealTime.toFixed(2)} times real time`,
  );
}

try {
  browser = await startBrowser({
    kind: 'testing',
    port: 9352,
    profile: 'chrome-profile-frame',
    hidden: !visible,
    // The visible blocks' path, also when hidden (D-075): the driver's own child.
    child: true,
    windowSize: [spec.canvas.width + 40, spec.canvas.height + 140],
    flags: options.cap === 'off' ? UNCAPPED_FLAGS : [],
  });
  output.browser = browser.browser;
  output.madeBy.browser = browser.browser;
  output.launchedAs = browser.launchedAs;
  if (!visible || options.cap === 'off') {
    // A frame request is a 2 ms timer: the cap off, and on a hidden page, which gets none.
    await browser.send('Page.addScriptToEvaluateOnNewDocument', {
      source: 'window.requestAnimationFrame = (callback) => window.setTimeout(() => callback(performance.now()), 2);',
    });
  }
  if (judgedCase) {
    console.log(`frame block "${options.name}": a judged run of ${judgedCase.name}, ${visible ? 'visible' : 'hidden'}, cap ${options.cap}, ${options.backend}; load at start ${output.loadAtStart.loadAverage1m5m15m.map((v) => v.toFixed(2)).join(' ')}`);
    await judgedRun(judgedCase);
  } else {
    console.log(`frame block "${options.name}": ${order.length} runs of ${spec.cases.length} cases, ${visible ? 'visible' : 'hidden'}, cap ${options.cap}, ${options.backend}; load at start ${output.loadAtStart.loadAverage1m5m15m.map((v) => v.toFixed(2)).join(' ')}`);
  }
  for (const { case: entry, round } of order) await runCase(entry, round);
  // The means of each case over its rounds, beside each other: no difference is judged here.
  if (!judgedCase) output.byCase = Object.fromEntries(
    spec.cases.map((entry) => {
      const runs = output.runs.filter((run) => run.name === entry.name && run.frames);
      return [entry.name, { means: runs.map((run) => run.frames.mean), medians: runs.map((run) => run.frames.median), loadsBefore: runs.map((run) => run.loadBefore.loadAverage1m5m15m[0]) }];
    }),
  );
  output.loadAtEnd = load();
  output.elapsedSeconds = block.elapsedMs() / 1000;
  write();
  console.log(`written to ${out}; ${output.elapsedSeconds.toFixed(0)} s of ${visible ? 'visible' : 'hidden'} page; load at end ${output.loadAtEnd.loadAverage1m5m15m.map((v) => v.toFixed(2)).join(' ')}`);
} catch (error) {
  output.error = String(error?.stack ?? error);
  output.loadAtEnd = load();
  write();
  console.log(`ERROR: ${output.error.slice(0, 800)}`);
  process.exitCode = 1;
} finally {
  if (browser !== null) await browser.close();
  caffeinate?.kill();
  block.close();
}
