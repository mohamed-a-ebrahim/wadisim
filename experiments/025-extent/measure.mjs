// Experiment 025: the lab's slice on Giro3D at the extent of the second site's
// event domain, on a hidden page of Chrome for Testing: the window is minimised
// and the owner's screen is not taken (no visible page, by the brief). Each
// block is at most 10 minutes and counts in the session's 30 hidden minutes. A
// time here is indicative; a median frame over 50 ms is the one named cost a
// frame can be (the brief's yardstick).
//
// Blocks:
//   smoke   the page loads, Giro3D's map finishes loading, 20 frames of the
//           flood, the texel check; what the page says; console errors
//   check   the items' evidence on the domain:
//           1. the CRS, the counts of parts and roads, the time to load, the
//              memory the page holds;
//           2. 30 picks spread over the domain: one in each of 6 by 5 equal
//              cells of it (the tallest part whose middle is in the cell; a cell
//              with none gives its pick to the cell with the most parts), the
//              camera 250 m from the roof; the identity returned, and its
//              attributes against the package's buildings.json;
//           3. the run to 3,000 simulated seconds in Giro3D's loop; the GPU
//              reads in frames; the water's texel mapping against the flood's
//              own read, cell for cell; whether the buildings hide the water,
//              at the overview and along the street;
//           4. the table of modules/query for every building and road at
//              3,000 s, its statuses, kept in .scratch/025/ for the Node check;
//           and a picture of the overview and one of the street, into .scratch/qa/025/.
//   frames  the frame at the overview and along the street, the flood still and
//           stepping at the pace that gives about 60 times real time on this
//           grid (steps a frame = 1 / the mean time step, at 60 frames a
//           second), two rounds interleaved, the load read before each case;
//           experiment 018's cap-off case: the browser without its frame cap and
//           vsync, animation frames on a 2 ms timer, Giro3D's own loop, 3 s left
//           out and 6 s kept; the memory after.
//
// The page's dev server must be running (npx vite experiments/025-extent
// --port 5205 --strictPort) and a session started (node bench/session.mjs start NAME).
// From the repo root:
//   node experiments/025-extent/measure.mjs check
// Options: --limit MINUTES (default and most 10), --name NAME, --factor N (default 5),
// --run ruled|cap16 (default cap16), --water lab|giro, --level N, --steps N (steps a frame for the
// run, default 25), --until SECONDS (the run's simulated end, default 3000),
// --results DIR, --shots-folder DIR.

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus, loadavg } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startBrowser, sleep, waitFor } from '../../bench/browser.mjs';
import { BLOCK_LIMIT_MINUTES, startBlock } from '../../bench/limits.mjs';
import { readOptions } from '../../bench/options.mjs';
import { madeBy, requirePinnedNode } from '../../bench/provenance.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..');
const PAGE = 'http://localhost:5205/trial.html';
const PACKAGE = resolve(REPO, 'data/processed/paiporta-domain');
const BOX = { minE: 717000, minN: 4365500, maxE: 723000, maxN: 4369500 };
const PICK_GRID = { columns: 6, rows: 5 };
const BLOCKS = ['smoke', 'check', 'frames'];
const UNCAPPED_FLAGS = ['--disable-frame-rate-limit', '--disable-gpu-vsync'];

requirePinnedNode();
const options = readOptions(process.argv.slice(2), {
  script: 'node experiments/025-extent/measure.mjs',
  limitMinutes: (values) => Number(values.limit),
  positional: { name: 'block', choices: BLOCKS },
  options: {
    limit: { value: 'MINUTES', default: String(BLOCK_LIMIT_MINUTES), help: "the block's limit" },
    name: { value: 'NAME', default: 'run', help: 'the results file is <block>-NAME.json' },
    factor: { value: 'N', default: '5', help: "the flood's grid, N times the package's" },
    run: { value: 'NAME', default: 'cap16', help: "ruled (the brief's run, its 10 m cap) or cap16 (the same with a 16 m cap)" },
    water: { value: 'WAY', default: 'lab', help: "lab (the lab's renderer draws the water into Giro3D's framebuffer) or giro (experiment 024's ExternalTexture)" },
    level: { value: 'N', default: '0', help: "the buildings' FeatureCollection level" },
    steps: { value: 'N', default: '25', help: 'steps of the flood in a frame for the run' },
    until: { value: 'SECONDS', default: '3000', help: "the run's simulated end" },
    results: { value: 'DIR', default: 'experiments/025-extent/results', help: 'from the repo root' },
    'shots-folder': { value: 'DIR', default: '.scratch/qa/025', help: 'from the repo root' },
  },
});
const blockName = options.block;
const stepsEach = Number(options.steps);
const until = Number(options.until);
const out = resolve(REPO, options.results, `${blockName}-${options.name}.json`);
const shotsFolder = resolve(REPO, options['shots-folder']);
const load = () => ({ loadAverage1m5m15m: loadavg(), logicalCpus: cpus().length, at: new Date().toISOString() });
const output = { what: `experiment 025: block "${blockName}", hidden page; times indicative`, startedAt: new Date().toISOString(), madeBy: madeBy(options), options, loadAtStart: load(), stoppedAtLimit: false, console: [] };
const write = () => {
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(output, null, 1)}\n`);
};
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const log = (text) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${text}`);

const plans = {
  smoke: ['the trial page on the domain: loaded, the map loaded, 20 frames of the flood, the texel check, console errors'],
  check: [
    'item 1: CRS, counts, time to load, memory',
    `item 2: ${PICK_GRID.columns * PICK_GRID.rows} picks spread over the domain`,
    `item 3: run to ${until} s at ${stepsEach} steps a frame in Giro3D's loop; GPU reads in frames; texel mapping; occlusion at two views`,
    "item 4: modules/query's table for every building and road; statuses",
    'a picture of the overview and one of the street',
  ],
  frames: ['the overview and the street, the flood still and stepping at about 60 times real time: two rounds interleaved, 9 s a case; the load before each; memory'],
};

let browser = null;
const block = startBlock({
  name: `025 ${blockName} (${options.name})`,
  kind: 'hidden',
  limitMinutes: Number(options.limit),
  list: plans[blockName],
  onLimit: async () => {
    output.stoppedAtLimit = true;
    output.loadAtEnd = load();
    write();
    if (browser !== null) await browser.close();
  },
});
const evaluate = (expression) => browser.evaluate(expression);

/** Waits until Giro3D has loaded nothing for a second; returns the seconds waited. */
async function mapIdle(label, timeoutMs = 120000) {
  const started = Date.now();
  let idleSince = null;
  await waitFor(
    label,
    async () => {
      const { loading } = await evaluate('window.trial.loading()');
      if (loading) idleSince = null;
      else idleSince ??= Date.now();
      return idleSince !== null && Date.now() - idleSince > 1000 ? true : null;
    },
    timeoutMs,
    250,
  );
  return (Date.now() - started - 1000) / 1000;
}

async function openTrial(timerMs) {
  await browser.navigate('about:blank');
  const started = Date.now();
  await browser.navigate(`${PAGE}?timerframes=${timerMs}&factor=${options.factor}&run=${options.run}&water=${options.water}&level=${options.level}`);
  await waitFor(
    'the trial page',
    async () => {
      const state = await evaluate(`window.trialError ? "error: " + window.trialError : Boolean(window.trial && window.trial.ready)`);
      if (typeof state === 'string') throw new Error(state);
      return state === true ? true : null;
    },
    240000,
    500,
  );
  output.readySeconds = (Date.now() - started) / 1000;
  output.mapIdleAfterReadySeconds = await mapIdle("Giro3D's map to load", 240000);
  output.loadSeconds = (Date.now() - started - 1000) / 1000;
}

async function picture(name) {
  const shot = browser.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: 1280, height: 720, scale: 1 }, captureBeyondViewport: true }).then((r) => Buffer.from(r.data, 'base64'));
  const png = await Promise.race([shot, sleep(15000).then(() => null)]);
  if (png === null) return null;
  mkdirSync(shotsFolder, { recursive: true });
  const file = resolve(shotsFolder, `${name}-${options.name}.png`);
  writeFileSync(file, png);
  log(`picture: ${file.replace(`${REPO}/`, '')}`);
  return { file: file.replace(`${REPO}/`, ''), bytes: png.length, sha256: sha(png) };
}

/** The pick targets: the tallest part whose ring's middle is in each of the grid's cells. */
function pickTargets(parts) {
  const { columns, rows } = PICK_GRID;
  const cellW = (BOX.maxE - BOX.minE) / columns;
  const cellH = (BOX.maxN - BOX.minN) / rows;
  const inCell = Array.from({ length: columns * rows }, () => []);
  for (const part of parts) {
    const ring = part.geometry[0];
    const e = ring.reduce((sum, p) => sum + p[0], 0) / ring.length;
    const n = ring.reduce((sum, p) => sum + p[1], 0) / ring.length;
    const c = Math.floor((e - BOX.minE) / cellW);
    const r = Math.floor((BOX.maxN - n) / cellH);
    if (c < 0 || c >= columns || r < 0 || r >= rows) continue;
    inCell[r * columns + c].push({ part, e, n });
  }
  for (const list of inCell) list.sort((a, b) => b.part.values.hTop - a.part.values.hTop || (a.part.id < b.part.id ? -1 : 1));
  const chosen = [];
  const usedBuildings = new Set();
  const take = (cell) => {
    const next = inCell[cell].find((t) => !usedBuildings.has(t.part.refs.building));
    if (!next) return false;
    usedBuildings.add(next.part.refs.building);
    chosen.push({ ...next, cell });
    return true;
  };
  const empty = [];
  for (let cell = 0; cell < columns * rows; cell += 1) if (!take(cell)) empty.push(cell);
  // A cell with no building gives its pick to the cells with the most parts, in turn.
  const byCount = [...inCell.keys()].sort((a, b) => inCell[b].length - inCell[a].length);
  let k = 0;
  for (const _ of empty) {
    while (!take(byCount[k % byCount.length])) k += 1;
    k += 1;
  }
  return { chosen, emptyCells: empty, partsPerCell: inCell.map((list) => list.length) };
}

try {
  browser = await startBrowser({ hidden: true, windowSize: [1400, 1000], flags: blockName === 'frames' ? UNCAPPED_FLAGS : [] });
  output.browser = { version: browser.browser, launchedAs: browser.launchedAs, flags: browser.flags };
  await browser.send('Runtime.enable');
  await browser.send('Performance.enable').catch(() => {});
  log(`browser ${browser.browser}, hidden${blockName === 'frames' ? ', uncapped' : ''}`);
  await openTrial(blockName === 'frames' ? 2 : 16);
  output.page = await evaluate('({ status: document.getElementById("status").textContent, three: window.trial.three, oneThree: window.trial.oneThree, site: window.trial.site, flood: window.trial.flood, linkCounts: window.trial.linkCounts, timings: window.trial.timings, floodTimings: window.trial.floodTimings, heap: window.trial.heap })');
  output.memoryAtLoad = await evaluate('window.trial.memory()');
  output.heapUsageAtLoad = await browser.send('Runtime.getHeapUsage').catch(() => null);
  output.canvas = await evaluate('({ devicePixelRatio: window.devicePixelRatio, width: document.querySelector("#view canvas").width, height: document.querySelector("#view canvas").height })');
  output.performanceMetricsAtLoad = await browser.send('Performance.getMetrics').then((r) => Object.fromEntries(r.metrics.filter((m) => /Heap|Nodes|Documents|Frames|LayoutCount|TaskDuration|ScriptDuration/.test(m.name)).map((m) => [m.name, m.value]))).catch(() => null);
  log(`ready in ${output.readySeconds} s, map idle ${output.mapIdleAfterReadySeconds} s later: ${output.page.status}`);

  if (blockName === 'smoke') {
    output.frames = await evaluate('window.trial.frames(20, 5)');
    output.reads = await evaluate('window.trial.reads()');
    output.mapping = await evaluate('window.trial.checkMapping()');
    log(`20 frames: ${JSON.stringify(output.frames)}; mapping ${JSON.stringify(output.mapping)}`);
    output.picture = await picture('smoke');
  } else if (blockName === 'check') {
    const pkg = (file) => JSON.parse(readFileSync(resolve(PACKAGE, file), 'utf8'));
    const buildingsById = new Map(pkg('buildings.json').features.map((feature) => [feature.id, feature]));
    const parts = pkg('building_parts.json').features.filter((part) => part.values.hTop > part.values.hBase && part.refs?.building);

    // Item 2: picks spread over the domain, before the water rises.
    const targets = pickTargets(parts);
    output.pickTargets = { emptyCells: targets.emptyCells, partsPerCell: targets.partsPerCell };
    output.picks = [];
    for (const { part, e, n, cell } of targets.chosen) {
      await evaluate(`window.trial.lookAt(${e}, ${n}, ${part.values.hTop}, 250, 200, 55)`);
      const waited = await mapIdle(`the map at pick ${output.picks.length + 1}`, 30000).catch(() => null);
      await evaluate('window.trial.frames(2, 0)');
      const pixel = await evaluate(`window.trial.project(${e}, ${n}, ${part.values.hTop})`);
      const picked = await evaluate(`window.trial.pickAt(${pixel.x}, ${pixel.y})`);
      const expectedAttributes = picked ? buildingsById.get(picked.buildingId)?.values ?? null : null;
      output.picks.push({
        cell,
        aimedAt: { part: part.id, building: part.refs.building, e, n, hTop: part.values.hTop },
        waitedSeconds: waited,
        pixel,
        picked,
        samePart: picked?.partId === part.id,
        sameBuilding: picked?.buildingId === part.refs.building,
        attributesAsPackage: picked !== null && JSON.stringify(picked.attributes) === JSON.stringify(expectedAttributes),
      });
    }
    output.pickSummary = {
      aimed: output.picks.length,
      picked: output.picks.filter((p) => p.picked !== null).length,
      samePart: output.picks.filter((p) => p.samePart).length,
      sameBuilding: output.picks.filter((p) => p.sameBuilding).length,
      attributesAsPackage: output.picks.filter((p) => p.attributesAsPackage).length,
      cellsCovered: new Set(output.picks.map((p) => p.cell)).size,
    };
    log(`item 2: ${JSON.stringify(output.pickSummary)}`);
    write();

    // Item 3: the run, in Giro3D's loop, at the overview.
    await evaluate("window.trial.setView('overview')");
    await mapIdle('the map at the overview', 60000).catch(() => null);
    const runStart = Date.now();
    let reached = await evaluate('window.trial.state()');
    output.runProgress = [];
    while (reached.time < until && reached.stopped === null) {
      reached = await evaluate(`window.trial.runToTime(${Math.min(until, reached.time + 300)}, ${stepsEach}, 60000)`);
      output.runProgress.push({ steps: reached.steps, time: reached.time, frames: reached.frames, wallSeconds: (Date.now() - runStart) / 1000 });
      log(`item 3: ${reached.steps} steps, ${reached.time.toFixed(1)} s simulated, ${reached.frames} frames, ${((Date.now() - runStart) / 1000).toFixed(0)} s`);
      write();
    }
    output.run = { ...reached, wallSeconds: (Date.now() - runStart) / 1000 };
    output.reads = await evaluate('window.trial.reads()');
    output.mapping = await evaluate('window.trial.checkMapping()');
    output.occlusion = { overview: await evaluate('window.trial.occlusion()') };
    output.pictureOverview = await picture('overview');
    await evaluate("window.trial.setView('street')");
    await mapIdle('the map along the street', 60000).catch(() => null);
    await evaluate('window.trial.frames(2, 0)');
    output.occlusion.street = await evaluate('window.trial.occlusion()');
    output.pictureStreet = await picture('street');
    log(`item 3: reads ${JSON.stringify({ inFrames: output.reads.inFrames, outside: output.reads.outside, intervalReads: output.reads.intervalReads })}; mapping ${JSON.stringify(output.mapping)}; occlusion ${JSON.stringify(output.occlusion)}`);
    write();

    // Item 4: the table of every building and road.
    output.results = await evaluate('window.trial.readResults()');
    const table = await evaluate('window.trial.table()');
    const counts = {};
    let withDepth = 0;
    for (const feature of table.features) {
      counts[feature.layer] ??= {};
      counts[feature.layer][feature.status] = (counts[feature.layer][feature.status] ?? 0) + 1;
      if (feature.largestDepth !== null && feature.largestDepth !== undefined) withDepth += 1;
    }
    output.tableCounts = { features: table.features.length, byLayerAndStatus: counts, withALargestDepth: withDepth };
    mkdirSync(resolve(REPO, '.scratch/025'), { recursive: true });
    writeFileSync(resolve(REPO, '.scratch/025', `table-${options.name}.json`), JSON.stringify(table));
    output.fields = await evaluate('window.trial.reachedSha256()');
    log(`item 4: ${JSON.stringify(output.tableCounts)} in ${output.results.ms.toFixed(0)} ms`);
    output.memoryAtEnd = await evaluate('window.trial.memory()');
    output.heapUsageAtEnd = await browser.send('Runtime.getHeapUsage').catch(() => null);
  } else {
    // The frame: warm the flood, then the cases.
    const warm = await evaluate(`window.trial.runToTime(600, ${stepsEach}, 120000)`);
    output.warm = warm;
    // A diagnostic (frames2 on): how long the GPU takes to finish what the warm-up queued, then a second.
    output.syncAfterWarmMs = await evaluate('window.trial.sync()');
    output.syncAgainMs = await evaluate('window.trial.sync()');
    log(`sync after the warm-up: ${output.syncAfterWarmMs.toFixed(1)} ms, again ${output.syncAgainMs.toFixed(1)} ms`);
    const meanStep = warm.time / warm.steps;
    const pace = Math.max(1, Math.round(1 / meanStep));
    output.pace = { meanStepSeconds: meanStep, stepsAFrame: pace, timesRealAt60Hz: pace * meanStep * 60 };
    log(`warmed to ${warm.time.toFixed(1)} s in ${warm.steps} steps: ${pace} steps a frame gives ${(pace * meanStep * 60).toFixed(1)} times real time at 60 Hz`);
    output.cases = [];
    for (const round of [1, 2]) {
      for (const view of ['overview', 'street']) {
        await evaluate(`window.trial.setView('${view}')`);
        await mapIdle(`the map at ${view}`, 60000).catch(() => null);
        for (const [flood, steps] of [['still', 0], ['stepping', pace]]) {
          const loadBefore = load();
          const result = await evaluate(`window.trial.loop(3, 6, ${steps})`);
          const heapAfter = await evaluate('window.trial.memory().heap');
          output.cases.push({ round, view, flood, steps, loadBefore, heapAfter, ...result });
          log(`round ${round} ${view} ${flood}: median ${result.medianMs?.toFixed(2)} ms, mean ${result.meanMs?.toFixed(2)} ms over ${result.frames} frames; load ${loadBefore.loadAverage1m5m15m[0].toFixed(2)}`);
          write();
        }
      }
    }
    output.memoryAtEnd = await evaluate('window.trial.memory()');
    output.heapUsageAtEnd = await browser.send('Runtime.getHeapUsage').catch(() => null);
    output.performanceMetricsAtEnd = await browser.send('Performance.getMetrics').then((r) => Object.fromEntries(r.metrics.filter((m) => /Heap/.test(m.name)).map((m) => [m.name, m.value]))).catch(() => null);
  }
  output.console = await evaluate('(window.__trialConsole || [])').catch(() => []);
  output.status = await evaluate('document.getElementById("status").textContent');
} catch (error) {
  output.error = String(error?.stack ?? error);
  log(`error: ${output.error}`);
  try {
    output.status = await evaluate('document.getElementById("status").textContent');
    output.console = await evaluate('(window.__trialConsole || [])');
  } catch {}
} finally {
  output.loadAtEnd = load();
  output.blockSeconds = block.elapsedMs() / 1000;
  write();
  if (browser !== null) await browser.close();
  block.close();
  log(`written ${out.replace(`${REPO}/`, '')}`);
}
