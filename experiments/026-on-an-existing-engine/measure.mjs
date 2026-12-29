// Experiment 026 (step 7 session 1): the viewer on the existing engine,
// apps/viewer-giro3d, on a hidden page of Chrome for Testing: the window is
// minimised and the owner's screen is not taken (no visible page, by the
// brief). Each block is at most 10 minutes and counts in the session's 30
// hidden minutes. A time here is indicative.
//
// Two shims, the harness's and not the page's, put in every page before it
// loads (Page.addScriptToEvaluateOnNewDocument): a hidden page runs no
// animation frames, so requestAnimationFrame is given a timer; and the harness
// has no dialog of its own, so window.confirm records its question and answers
// yes, as a person who agrees would.
//
// Blocks:
//   smoke    a site (--site) with selftest=1: loaded, the map idle, 20 frames
//            of the flood, the depth drawn against the flood's own; a picture
//   pilot    the pilot (paiporta-pilot) with selftest=1:
//            1. 30 picks, one in each of 6 by 5 equal cells of the box (the
//               tallest part whose ring's middle is in it), as a click makes
//               them: the building aimed at, its attributes against the
//               package's buildings.json;
//            2. ruling 8: the scenario off, one flood; run to experiment 019's
//               21,225 steps in the engine's frames; the base table against
//               019's WebGL 2 run in every feature, the fields and the blocked
//               cells to the bit, the depth drawn against the flood's own in
//               every cell, the GPU reads in frames;
//            3. ruling 8: the scenario turned on by its box after the flood has
//               run: the question asked, both runs at step 0, two floods; both
//               to 21,225 steps; both tables against 019's; the comparison;
//            4. pictures of the place and of the panel
//   domain   the domain (paiporta-domain) with selftest=1: 30 picks spread over
//            it, as on the pilot; the run to experiment 025's 10,750 steps; the
//            table against 025's (.scratch/025/table-final.json) in every
//            feature; the depth drawn against the flood's own; a picture
//   person   the person's path with no URL written: / as it opens, the list of
//            sites, Run, the pace, the scenario's box, clicks in the canvas by
//            the browser's own mouse events, the panel; then the domain from the
//            list, Run, a click, the panel; pictures of both and of the panel
//   frames   a site (--site): the first 30 s after load (the flood still,
//            frames drawn on and on), then the overview and the street, the
//            flood still and stepping, two rounds interleaved, the load read
//            before each case; experiment 018's cap-off case (the browser
//            without its frame cap and vsync, animation frames on a 2 ms timer,
//            3 s left out and 6 s kept)
//
// The dev server must be running (npm run dev:giro3d) and a session started
// (node bench/session.mjs start NAME). From the repo root:
//   node experiments/026-on-an-existing-engine/measure.mjs pilot
// Options: --site ID (smoke, frames), --limit MINUTES (default and most 10),
// --name NAME, --steps N (steps a frame for a run, default 25), --results DIR,
// --shots-folder DIR.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus, loadavg } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startBrowser, sleep, waitFor } from '../../bench/browser.mjs';
import { BLOCK_LIMIT_MINUTES, startBlock } from '../../bench/limits.mjs';
import { readOptions } from '../../bench/options.mjs';
import { madeBy, requirePinnedNode } from '../../bench/provenance.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..');
const ORIGIN = 'http://localhost:5181';
const BLOCKS = ['smoke', 'pilot', 'domain', 'person', 'frames'];
const UNCAPPED_FLAGS = ['--disable-frame-rate-limit', '--disable-gpu-vsync'];
const PICK_GRID = { columns: 6, rows: 5 };
const STEPS_019 = 21225;
const STEPS_025 = 10750;
const KEPT_019 = resolve(REPO, '.scratch/019');
const KEPT_025 = resolve(REPO, '.scratch/025/table-final.json');
/** Experiment 018's two views (experiments/018-visual-feasibility/page/settings.ts), as experiment 025 placed them. */
const VIEWS = {
  overview: { azimuthDeg: 200, elevationDeg: 32, distanceShare: 0.62, targetShare: { e: 0.5, n: 0.5 } },
  street: { azimuthDeg: 235, elevationDeg: 14, distanceShare: 0.16, targetShare: { e: 0.5, n: 0.55 } },
};
/** Experiment 018's street view lies on the pilot's box (experiment 025): for the domain it is placed there. */
const PILOT_BOX = { minE: 721600, minN: 4366900, maxE: 722600, maxN: 4367900 };

requirePinnedNode();
const options = readOptions(process.argv.slice(2), {
  script: 'node experiments/026-on-an-existing-engine/measure.mjs',
  limitMinutes: (values) => Number(values.limit),
  positional: { name: 'block', choices: BLOCKS },
  options: {
    site: { value: 'ID', default: 'paiporta-pilot', help: 'the site of smoke and frames' },
    limit: { value: 'MINUTES', default: String(BLOCK_LIMIT_MINUTES), help: "the block's limit" },
    name: { value: 'NAME', default: 'run', help: 'the results file is <block>-NAME.json' },
    steps: { value: 'N', default: '25', help: 'steps of the flood in a frame for a run' },
    results: { value: 'DIR', default: 'experiments/026-on-an-existing-engine/results', help: 'from the repo root' },
    'shots-folder': { value: 'DIR', default: '.scratch/qa/026', help: 'from the repo root' },
  },
});
const blockName = options.block;
const stepsEach = Number(options.steps);
const out = resolve(REPO, options.results, `${blockName}-${options.name}.json`);
const shotsFolder = resolve(REPO, options['shots-folder']);
const load = () => ({ loadAverage1m5m15m: loadavg(), logicalCpus: cpus().length, at: new Date().toISOString() });
const output = { what: `experiment 026: block "${blockName}", hidden page; times indicative`, startedAt: new Date().toISOString(), madeBy: madeBy(options), options, loadAtStart: load(), stoppedAtLimit: false };
const write = () => {
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(output, null, 1)}\n`);
};
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const log = (text) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${text}`);

const plans = {
  smoke: [`${options.site}: loaded, the map idle, 20 frames of the flood, the depth drawn against its own, a picture`],
  pilot: ['30 picks spread over the box, attributes against the package', `ruling 8: one flood to ${STEPS_019} steps, its table against 019's, fields, the depth drawn`, `ruling 8: the scenario on after the run, both from step 0 to ${STEPS_019}, both tables against 019's`, 'pictures'],
  domain: ['30 picks spread over the domain, attributes against the package', `the run to ${STEPS_025} steps, its table against 025's, the depth drawn`, 'a picture'],
  person: ['/ with no URL: the list, Run, the pace, the scenario, clicks, the panel; the domain from the list, Run, a click, the panel; pictures'],
  frames: [`${options.site}: the first 30 s after load, then the overview and the street, still and stepping, two rounds, 9 s a case`],
};

let browser = null;
const block = startBlock({
  name: `026 ${blockName} (${options.name})`,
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

/** The harness's shims, in every page before it loads. */
async function installShims(timerMs) {
  await browser.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `
      window.requestAnimationFrame = (callback) => window.setTimeout(() => callback(performance.now()), ${timerMs});
      window.__asked = [];
      window.confirm = (question) => { window.__asked.push(String(question)); return true; };
      window.__errors = [];
      window.addEventListener('error', (event) => window.__errors.push('uncaught: ' + event.message));
      const keep = (level) => { const original = console[level].bind(console); console[level] = (...args) => { if (window.__errors.length < 60) window.__errors.push(level + ': ' + args.map(String).join(' ').slice(0, 300)); original(...args); }; };
      keep('error'); keep('warn');
    `,
  });
}

/** Waits until the engine has loaded nothing for a second; returns the seconds waited. */
async function engineIdle(label, timeoutMs = 120000) {
  const started = Date.now();
  let idleSince = null;
  await waitFor(
    label,
    async () => {
      const loading = await evaluate('window.datumTool.engine.loading()');
      if (loading) idleSince = null;
      else idleSince ??= Date.now();
      return idleSince !== null && Date.now() - idleSince > 1000 ? true : null;
    },
    timeoutMs,
    250,
  );
  return (Date.now() - started - 1000) / 1000;
}

async function openTool(site) {
  await browser.navigate('about:blank');
  const started = Date.now();
  await browser.navigate(`${ORIGIN}/?site=${site}&selftest=1`);
  await waitFor(
    'the viewer',
    async () => {
      const state = await evaluate(`window.datumToolError ? "error: " + window.datumToolError : Boolean(window.datumTool && window.datumTool.ready && window.datumTool.siteId === ${JSON.stringify(site)})`);
      if (typeof state === 'string') throw new Error(state);
      return state === true ? true : null;
    },
    240000,
    500,
  );
  const readySeconds = (Date.now() - started) / 1000;
  const idleAfterReadySeconds = await engineIdle("the engine's map to load", 240000);
  return { readySeconds, idleAfterReadySeconds, loadSeconds: (Date.now() - started - 1000) / 1000, timings: await evaluate('window.datumTool.timings'), loadTimings: await evaluate('window.datumTool.loadTimings') };
}

async function picture(name) {
  const shot = browser.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }).then((r) => Buffer.from(r.data, 'base64'));
  const png = await Promise.race([shot, sleep(15000).then(() => null)]);
  if (png === null) return null;
  mkdirSync(shotsFolder, { recursive: true });
  const file = resolve(shotsFolder, `${name}-${options.name}.png`);
  writeFileSync(file, png);
  log(`picture: ${file.replace(`${REPO}/`, '')}`);
  return { file: file.replace(`${REPO}/`, ''), bytes: png.length, sha256: sha(png) };
}

const pkg = (site, file) => JSON.parse(readFileSync(resolve(REPO, 'data/processed', site, file), 'utf8'));

/** The pick targets: the tallest drawn part whose ring's middle is in each of the box's cells (experiment 025). */
function pickTargets(parts, box) {
  const { columns, rows } = PICK_GRID;
  const cellW = (box.maxE - box.minE) / columns;
  const cellH = (box.maxN - box.minN) / rows;
  const inCell = Array.from({ length: columns * rows }, () => []);
  for (const part of parts) {
    const ring = part.geometry[0];
    const e = ring.reduce((sum, p) => sum + p[0], 0) / ring.length;
    const n = ring.reduce((sum, p) => sum + p[1], 0) / ring.length;
    const c = Math.floor((e - box.minE) / cellW);
    const r = Math.floor((box.maxN - n) / cellH);
    if (c < 0 || c >= columns || r < 0 || r >= rows) continue;
    inCell[r * columns + c].push({ part, e, n });
  }
  for (const list of inCell) list.sort((a, b) => b.part.values.hTop - a.part.values.hTop || (a.part.id < b.part.id ? -1 : 1));
  const chosen = [];
  const used = new Set();
  const take = (cell) => {
    const next = inCell[cell].find((t) => !used.has(t.part.refs.building));
    if (!next) return false;
    used.add(next.part.refs.building);
    chosen.push({ ...next, cell });
    return true;
  };
  const empty = [];
  for (let cell = 0; cell < columns * rows; cell += 1) if (!take(cell)) empty.push(cell);
  const byCount = [...inCell.keys()].sort((a, b) => inCell[b].length - inCell[a].length);
  let k = 0;
  for (const _ of empty) {
    while (!take(byCount[k % byCount.length])) k += 1;
    k += 1;
  }
  return { chosen, emptyCells: empty };
}

const sameByKey = (a, b) => {
  const keys = Object.keys(a).sort();
  return JSON.stringify(keys) === JSON.stringify(Object.keys(b).sort()) && keys.every((key) => JSON.stringify(a[key]) === JSON.stringify(b[key]));
};

/** 30 picks as a click makes them, each from 250 m, and the attributes the store gives against the package's file. */
async function picks(site) {
  const manifest = pkg(site, 'site.json');
  const buildings = new Map(pkg(site, 'buildings.json').features.map((feature) => [feature.id, feature]));
  const parts = pkg(site, 'building_parts.json').features.filter((part) => part.values.hTop > part.values.hBase && part.refs?.building);
  const targets = pickTargets(parts, manifest.frame.bbox);
  const list = [];
  for (const { part, e, n, cell } of targets.chosen) {
    await evaluate(`window.datumTool.engine.lookAt(${e}, ${n}, ${part.values.hTop}, 250, 200, 55)`);
    await engineIdle(`the map at pick ${list.length + 1}`, 30000).catch(() => null);
    const pixel = await evaluate(`window.datumTool.engine.project(${e}, ${n}, ${part.values.hTop})`);
    const { pick, panel } = await evaluate(`window.datumTool.pickAt(${pixel.x}, ${pixel.y})`);
    const id = pick?.feature?.id ?? null;
    const attributes = id === null ? null : await evaluate(`window.datumTool.attributesOf(${JSON.stringify(pick.feature.layer)}, ${JSON.stringify(id)})`);
    // The file's values and its references (a relation is given by the identity it points to).
    const feature = id === null ? null : (buildings.get(id) ?? null);
    const expected = feature === null ? null : { ...feature.values, ...(feature.refs ?? {}) };
    list.push({
      cell,
      aimedAt: { part: part.id, building: part.refs.building, e, n, hTop: part.values.hTop },
      pixel,
      picked: pick?.feature ?? null,
      sameBuilding: id === part.refs.building,
      // By key: the store keeps the manifest's order of columns, the file its own.
      attributesAsPackage: expected !== null && attributes !== null && sameByKey(attributes, expected),
      attributes: list.length === 0 ? { store: attributes, package: expected } : undefined,
      panelNamesIt: id !== null && panel.startsWith(id),
    });
  }
  return {
    emptyCells: targets.emptyCells,
    list,
    summary: {
      aimed: list.length,
      picked: list.filter((p) => p.picked !== null).length,
      sameBuilding: list.filter((p) => p.sameBuilding).length,
      attributesAsPackage: list.filter((p) => p.attributesAsPackage).length,
      panelNamesIt: list.filter((p) => p.panelNamesIt).length,
      cellsCovered: new Set(list.map((p) => p.cell)).size,
    },
  };
}

/** Runs to a step count in the engine's frames, `stepsEach` a frame, logging on the way. */
async function runTo(steps) {
  const start = Date.now();
  let state = await evaluate('window.datumTool.flood.state()');
  while (state.steps < steps && state.stopped === null) {
    state = await evaluate(`window.datumTool.flood.runTo(${Math.min(steps, state.steps + 3000)}, ${stepsEach})`);
    log(`run: ${state.steps} steps, ${state.time.toFixed(1)} s simulated, ${state.stepping} run(s) stepping, ${((Date.now() - start) / 1000).toFixed(0)} s`);
    write();
  }
  return { ...state, wallSeconds: (Date.now() - start) / 1000 };
}

/** A table against a kept one, feature by feature: every field the kept one recorded equal; a mark the kept one lacks by D-078's rule. */
function compareTable(table, kept) {
  const byKey = new Map(kept.features.map((feature) => [`${feature.layer}/${feature.id}`, feature]));
  let same = 0;
  let markAsRule = 0;
  const differ = [];
  for (const feature of table.features) {
    const other = byKey.get(`${feature.layer}/${feature.id}`);
    const fieldsSame = other !== undefined && Object.keys(other).every((key) => JSON.stringify(other[key]) === JSON.stringify(feature[key])) && Object.keys(feature).every((key) => key === 'arrivalMarked' || key in other);
    const rule = feature.largestDepth !== null && Math.abs(feature.largestDepth - table.run.arrivalDepth) <= 0.01;
    if (feature.arrivalMarked === rule) markAsRule += 1;
    if (fieldsSame) same += 1;
    else if (differ.length < 10) differ.push({ now: feature, kept: other ?? null });
  }
  return {
    features: table.features.length,
    keptFeatures: kept.features.length,
    same,
    markAsRule,
    differ,
    identity: { now: table.run.identity, kept: kept.run.identity, same: table.run.identity === kept.run.identity },
    stamp: { now: table.run.stamp, kept: kept.run.stamp },
  };
}

async function against019(run) {
  const base = `gpu-webgl2-f2-${run}`;
  const kept = JSON.parse(readFileSync(resolve(KEPT_019, `${base}-table.json`), 'utf8'));
  const table = await evaluate(`window.datumTool.coupling.table(${JSON.stringify(run)})`);
  const fields = await evaluate(`window.datumTool.flood.fieldsSha256(${JSON.stringify(run)})`);
  return {
    table: compareTable(table, kept),
    blocked: { now: fields.blocked, kept: sha(readFileSync(resolve(KEPT_019, `${base}-blocked.u8`))) },
    largest: { now: fields.largest, kept: sha(readFileSync(resolve(KEPT_019, `${base}-largest.f32`))) },
    arrival: { now: fields.arrival, kept: sha(readFileSync(resolve(KEPT_019, `${base}-arrival.f32`))) },
  };
}

/** A view of experiment 018 on a box. */
const setView = (name, box) => {
  const view = VIEWS[name];
  const target = { e: box.minE + view.targetShare.e * (box.maxE - box.minE), n: box.minN + view.targetShare.n * (box.maxN - box.minN) };
  return evaluate(`window.datumTool.engine.setView(${JSON.stringify({ azimuthDeg: view.azimuthDeg, elevationDeg: view.elevationDeg, distanceShare: view.distanceShare, target, box })})`);
};

/** A click by the browser's own mouse events, at CSS pixels of the page. */
async function mouseClick(x, y) {
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
    await browser.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: type === 'mouseMoved' ? 0 : 1 });
  }
}

try {
  browser = await startBrowser({ hidden: true, windowSize: [1440, 900], flags: blockName === 'frames' ? UNCAPPED_FLAGS : [] });
  output.browser = { version: browser.browser, launchedAs: browser.launchedAs, flags: browser.flags };
  await browser.send('Runtime.enable');
  await installShims(blockName === 'frames' ? 2 : 16);
  log(`browser ${browser.browser}, hidden${blockName === 'frames' ? ', uncapped' : ''}`);

  if (blockName === 'smoke') {
    output.open = await openTool(options.site);
    log(`ready in ${output.open.readySeconds} s, idle ${output.open.idleAfterReadySeconds} s later`);
    output.engine = await evaluate('({ parts: window.datumTool.engine.partsDrawn, lines: window.datumTool.engine.linesDrawn, canvas: window.datumTool.engine.canvas(), memory: window.datumTool.engine.memory() })');
    if (await evaluate('window.datumTool.flood !== null')) {
      output.frames = await evaluate('window.datumTool.flood.runTo(100, 5)');
      output.mapping = await evaluate('window.datumTool.flood.checkMapping("base")');
      output.reads = await evaluate('window.datumTool.reads()');
      log(`100 steps: ${JSON.stringify({ steps: output.frames.steps, time: output.frames.time })}; mapping ${JSON.stringify(output.mapping)}`);
    }
    output.screen = await evaluate('window.datumTool.screenText()');
    output.picture = await picture(`smoke-${options.site}`);
  } else if (blockName === 'pilot' || blockName === 'domain') {
    const site = blockName === 'pilot' ? 'paiporta-pilot' : 'paiporta-domain';
    output.open = await openTool(site);
    log(`${site}: ready in ${output.open.readySeconds} s, idle ${output.open.idleAfterReadySeconds} s later`);
    output.engine = await evaluate('({ parts: window.datumTool.engine.partsDrawn, lines: window.datumTool.engine.linesDrawn, canvas: window.datumTool.engine.canvas(), memory: window.datumTool.engine.memory(), sites: window.datumTool.sites() })');
    output.picks = await picks(site);
    log(`picks: ${JSON.stringify(output.picks.summary)}`);
    write();
    const box = pkg(site, 'site.json').frame.bbox;
    await setView('overview', box);
    await engineIdle('the map at the overview', 60000).catch(() => null);
    output.beforeRun = { runs: await evaluate('window.datumTool.flood.runs()'), state: await evaluate('window.datumTool.flood.state()'), toggle: await evaluate('window.datumTool.scenario.toggle()') };
    const target = blockName === 'pilot' ? STEPS_019 : STEPS_025;
    output.run = await runTo(target);
    output.runsAfter = await evaluate('window.datumTool.flood.runs()');
    output.reads = await evaluate('window.datumTool.reads()');
    output.mapping = await evaluate('window.datumTool.flood.checkMapping("base")');
    output.read = await evaluate('window.datumTool.coupling.read()');
    log(`run: ${JSON.stringify(output.runsAfter)}; reads ${JSON.stringify({ inFrames: output.reads.inFrames, interval: output.reads.intervalReads })}; mapping ${JSON.stringify(output.mapping)}`);
    if (blockName === 'pilot') {
      output.base019 = await against019('base');
      log(`base against 019: ${JSON.stringify({ same: output.base019.table.same, of: output.base019.table.features, identity: output.base019.table.identity.same, largest: output.base019.largest.now === output.base019.largest.kept, arrival: output.base019.arrival.now === output.base019.arrival.kept, blocked: output.base019.blocked.now === output.base019.blocked.kept })}`);
      output.pictureBase = await picture('pilot-base');
      write();
      // Ruling 8: the scenario turned on after the flood has run, by its box, as a person does.
      await evaluate('window.__asked.length = 0');
      await evaluate('window.datumTool.scenario.click()');
      output.scenarioTurn = { asked: await evaluate('window.__asked'), runs: await evaluate('window.datumTool.flood.runs()'), state: await evaluate('window.datumTool.flood.state()'), toggle: await evaluate('window.datumTool.scenario.toggle()') };
      log(`scenario on: ${JSON.stringify({ asked: output.scenarioTurn.asked.length, runs: output.scenarioTurn.runs.map((r) => [r.name, r.steps]) })}`);
      output.runBoth = await runTo(STEPS_019);
      output.runsAfterBoth = await evaluate('window.datumTool.flood.runs()');
      output.mappingScenario = await evaluate('window.datumTool.flood.checkMapping("scenario")');
      output.readBoth = await evaluate('window.datumTool.coupling.read()');
      output.comparison = await evaluate('window.datumTool.coupling.comparison()');
      output.base019Again = await against019('base');
      output.scenario019 = await against019('scenario');
      log(`scenario against 019: ${JSON.stringify({ same: output.scenario019.table.same, of: output.scenario019.table.features, identity: output.scenario019.table.identity.same })}; base again ${output.base019Again.table.same}`);
      output.pictureScenario = await picture('pilot-scenario');
      // The panel of a building near the barrier, as a click shows it: the first pick's building.
      const aimed = output.picks.list.find((p) => p.sameBuilding);
      if (aimed) {
        await evaluate(`window.datumTool.engine.lookAt(${aimed.aimedAt.e}, ${aimed.aimedAt.n}, ${aimed.aimedAt.hTop}, 400, 200, 50)`);
        await engineIdle('the map at the panel', 30000).catch(() => null);
        const pixel = await evaluate(`window.datumTool.engine.project(${aimed.aimedAt.e}, ${aimed.aimedAt.n}, ${aimed.aimedAt.hTop})`);
        output.panel = (await evaluate(`window.datumTool.pickAt(${pixel.x}, ${pixel.y})`)).panel;
        await sleep(1500);
        output.panel = await evaluate('window.datumTool.panelText()');
        output.picturePanel = await picture('pilot-panel');
      }
    } else {
      const kept = existsSync(KEPT_025) ? JSON.parse(readFileSync(KEPT_025, 'utf8')) : null;
      const table = await evaluate('window.datumTool.coupling.table("base")');
      output.against025 = kept === null ? { kept: false } : { kept: true, ...compareTable(table, kept) };
      log(`domain against 025: ${JSON.stringify({ same: output.against025.same, of: output.against025.features, identity: output.against025.identity?.same })}`);
      output.pictureOverview = await picture('domain-overview');
      await setView('street', PILOT_BOX);
      await engineIdle('the map along the street', 60000).catch(() => null);
      output.pictureStreet = await picture('domain-street');
    }
    output.screen = await evaluate('window.datumTool.screenText()');
  } else if (blockName === 'person') {
    // With no URL written: the page as it opens.
    await browser.navigate('about:blank');
    const started = Date.now();
    await browser.navigate(`${ORIGIN}/`);
    const text = (id) => evaluate(`document.getElementById(${JSON.stringify(id)}).innerText`);
    await waitFor('the page to be ready', async () => ((await text('message')) === '' && !(await evaluate('document.getElementById("flood-section").hidden')) ? true : null), 240000, 500);
    output.opened = { seconds: (Date.now() - started) / 1000, url: await evaluate('location.href'), sites: await evaluate('[...document.getElementById("site").options].map((o) => o.textContent)'), chosen: await evaluate('document.getElementById("site").value'), floodTitle: await text('flood-title'), scenario: await text('scenario-row'), sun: await text('sun-text') };
    log(`opened: ${JSON.stringify(output.opened)}`);
    await sleep(3000);
    output.picturePilot = await picture('person-pilot');
    // Run, at 60 times real time (the default), then as fast as it goes.
    await evaluate('document.getElementById("flood-run").click()');
    await sleep(4000);
    output.running = { state: await text('flood-state'), pace: await text('pace-text') };
    await evaluate('(() => { const s = document.getElementById("pace"); s.value = "fastest"; s.dispatchEvent(new Event("change")); })()');
    await sleep(4000);
    output.fastest = { state: await text('flood-state'), pace: await text('pace-text'), shown: await text('shown-run') };
    // The scenario's box, after the flood has run: the question, then both runs from the start.
    await evaluate('window.__asked.length = 0');
    await evaluate('document.getElementById("scenario").click()');
    await sleep(4000);
    output.scenario = { asked: await evaluate('window.__asked'), checked: await evaluate('document.getElementById("scenario").checked'), shown: await text('shown-run'), state: await text('flood-state') };
    log(`scenario: ${JSON.stringify(output.scenario)}`);
    await sleep(6000);
    // Clicks by the browser's own mouse events, at points of the canvas, until one shows a building or a road.
    const canvas = await evaluate('(() => { const r = document.querySelector("#scene canvas").getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; })()');
    output.clicks = [];
    for (const [fx, fy] of [[0.5, 0.5], [0.45, 0.55], [0.55, 0.45], [0.6, 0.6], [0.4, 0.4], [0.5, 0.62], [0.62, 0.5]]) {
      const x = canvas.x + fx * canvas.width;
      const y = canvas.y + fy * canvas.height;
      await mouseClick(x, y);
      await sleep(1500);
      const panel = await text('panel');
      output.clicks.push({ x, y, panel: panel.slice(0, 1200) });
      if (/a building|a road/.test(panel)) break;
    }
    await evaluate('document.getElementById("flood-run").click()');
    output.picturePanel = await picture('person-panel');
    // The domain, from the list: the question of leaving a run, then the domain drawn.
    await evaluate('window.__asked.length = 0');
    await evaluate('(() => { const s = document.getElementById("site"); s.value = "paiporta-domain"; s.dispatchEvent(new Event("change")); })()');
    const domainStarted = Date.now();
    await sleep(1000);
    await waitFor('the domain to be ready', async () => ((await text('message')) === '' && (await evaluate('document.getElementById("flood-title").innerText')).includes('domain') ? true : null), 240000, 500);
    output.domain = { asked: await evaluate('window.__asked'), seconds: (Date.now() - domainStarted) / 1000, url: await evaluate('location.href'), floodTitle: await text('flood-title'), scenarioHidden: await evaluate('document.getElementById("scenario-row").hidden') };
    await sleep(8000);
    output.pictureDomain = await picture('person-domain');
    await evaluate('document.getElementById("flood-run").click()');
    await sleep(8000);
    await evaluate('document.getElementById("flood-run").click()');
    output.domain.state = await text('flood-state');
    await mouseClick(canvas.x + 0.5 * canvas.width, canvas.y + 0.5 * canvas.height);
    await sleep(2000);
    output.domain.panel = (await text('panel')).slice(0, 1200);
    output.errors = await evaluate('window.__errors');
  } else {
    // The frame. The first 30 s after load apart, then the cases, two rounds interleaved.
    const site = options.site;
    const box = pkg(site, 'site.json').frame.bbox;
    output.open = await openTool(site);
    log(`${site}: ready in ${output.open.readySeconds} s`);
    output.loadBeforeFirst = load();
    output.first30s = await evaluate('window.datumTool.loop(0, 30, 0)');
    log(`first 30 s: median ${output.first30s.medianMs?.toFixed(2)} ms, mean ${output.first30s.meanMs?.toFixed(2)} ms over ${output.first30s.frames} frames`);
    // The flood warmed to 600 s, then a pace near 60 times real time at 60 frames a second.
    const warm = await evaluate(`window.datumTool.flood.runTo(${site === 'paiporta-pilot' ? 4300 : 2200}, ${stepsEach})`);
    const pace = Math.max(1, Math.round(1 / (warm.time / warm.steps)));
    output.pace = { meanStepSeconds: warm.time / warm.steps, stepsAFrame: pace, timesRealAt60Hz: pace * (warm.time / warm.steps) * 60 };
    output.cases = [];
    for (const round of [1, 2]) {
      for (const view of ['overview', 'street']) {
        await setView(view, view === 'street' && site === 'paiporta-domain' ? PILOT_BOX : box);
        await engineIdle(`the map at ${view}`, 60000).catch(() => null);
        for (const [flood, steps] of [['still', 0], ['stepping', pace]]) {
          const loadBefore = load();
          const result = await evaluate(`window.datumTool.loop(3, 6, ${steps})`);
          output.cases.push({ round, view, flood, steps, loadBefore, ...result });
          log(`round ${round} ${view} ${flood}: median ${result.medianMs?.toFixed(2)} ms, mean ${result.meanMs?.toFixed(2)} ms over ${result.frames} frames; load ${loadBefore.loadAverage1m5m15m[0].toFixed(2)}`);
          write();
        }
      }
    }
    output.memoryAtEnd = await evaluate('window.datumTool.engine.memory()');
  }
  output.errors ??= await evaluate('window.__errors').catch(() => []);
} catch (error) {
  output.error = String(error?.stack ?? error);
  log(`error: ${output.error}`);
  try {
    output.errors = await evaluate('window.__errors');
    output.toolError = await evaluate('window.datumToolError ?? null');
  } catch {}
} finally {
  output.loadAtEnd = load();
  output.blockSeconds = block.elapsedMs() / 1000;
  write();
  if (browser !== null) await browser.close();
  block.close();
  log(`written ${out.replace(`${REPO}/`, '')}`);
}
