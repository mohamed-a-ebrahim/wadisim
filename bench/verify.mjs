// The verification driver: runs the checks of step 2 against the viewer's
// self-test mode, on any site, in a browser driven through bench/browser.mjs.
// (Experiment 004's run.mjs until step 2b session 2.)
//
// The driver, the viewer and the modules name no site and hold no expected value.
// A site's expected values are in its own file, given with --expected. This
// script reads the package itself (bench/expected.mjs), sends identities and
// points to the page, and compares what comes back.
//
// The viewer's dev server must be running: npm run dev (http://localhost:5180).
//
// A run is one block of bench/limits.mjs (hard rule 16), so a session
// must have been started: node bench/session.mjs start NAME. Without
// --require-visible the block is hidden: the browser's window is minimised, the
// owner's screen is not taken, and the pointer check, the frame time and the
// screenshots are not run. With it the block is visible: the window comes to
// the front, and the run starts only after the owner said go.
//
// Run from the repo root:
//   node bench/verify.mjs --expected bench/expected/<site-id>.json
// Options:
//   --expected FILE              the site's expected values (required)
//   --chrome testing|installed   the pinned Chrome for Testing (default), or the installed Chrome
//   --backends webgpu,webgl2     which backends of the renderer (default: both)
//   --factor N                   the terrain render grid for the checks (default: the viewer's)
//   --factors 1,2,4,8            also measure these terrain factors (default: none)
//   --uncapped                   start the browser with the display cap off ("headroom")
//   --shots                      take the review screenshots
//   --only orbit|checks|factors  run only the frame-time orbit, only the checks without it,
//                                or only the terrain factors of --factors
//   --require-visible            a visible block: the window in front; stop at once when the page
//                                is hidden (a gate run, rules 15 and 16)
//   --limit MINUTES              the block's time limit (default and most: 10). At the limit the
//                                run stops, writes what it has and closes the browser
//   --name NAME                  the results file is NAME.json (default: run)
//   --results DIR                the folder of the results (default: .scratch/verify/<site-id>/)
//   --shots-folder NAME          screenshots go to .scratch/qa/NAME/ (default: the site id)

import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sleep, startBrowser, waitFor } from './browser.mjs';
import { BLOCK_LIMIT_MINUTES, startBlock } from './limits.mjs';
import { readOptions } from './options.mjs';
import { madeBy, requirePinnedNode } from './provenance.mjs';
import { explainRayFailure, isDrawn, readExpected, readPackage, sampleIds, solidControlPoints, terrainControlPoints } from './expected.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..');
const PAGE = 'http://localhost:5180/';
const CANVAS = { width: 1280, height: 720 };
const UNCAPPED_FLAGS = ['--disable-frame-rate-limit', '--disable-gpu-vsync'];
// What the viewer writes beside a height when the frame has no vertical datum.
const UNKNOWN_DATUM = 'vertical datum unknown';

// The options, by the rule of bench/options.mjs: an option this script does not
// know ends it before anything runs, and its first lines say what it runs with
// and its time limit.
requirePinnedNode();
const options = readOptions(process.argv.slice(2), {
  script: 'node bench/verify.mjs',
  limitMinutes: (values) => Number(values.limit),
  options: {
    expected: { value: 'FILE', required: true, help: "the site's expected values, bench/expected/<site-id>.json" },
    chrome: { value: 'KIND', default: 'testing', help: 'testing (the pinned Chrome for Testing) or installed' },
    backends: { value: 'LIST', default: 'webgpu,webgl2', help: 'which backends of the renderer' },
    factor: { value: 'N', help: "the terrain render grid for the checks (the viewer's own when not given)" },
    factors: { value: 'LIST', default: '', help: 'also measure these terrain factors, such as 1,2,4,8' },
    uncapped: { help: 'start the browser with the display cap off' },
    shots: { help: 'take the review screenshots' },
    only: { value: 'PART', help: 'orbit, checks or factors' },
    'require-visible': { help: 'a visible block: the window in front, only after the owner said go' },
    limit: { value: 'MINUTES', default: String(BLOCK_LIMIT_MINUTES), help: "the block's time limit" },
    name: { value: 'NAME', default: 'run', help: 'the results file is NAME.json' },
    results: { value: 'DIR', help: 'the folder of the results (.scratch/verify/<site-id>/ when not given)' },
    'shots-folder': { value: 'NAME', help: 'screenshots go to .scratch/qa/NAME/ (the site id when not given)' },
  },
});
const refuse = (message) => {
  console.log(`node bench/verify.mjs: ${message}`);
  process.exit(2);
};
if (options.chrome !== 'testing' && options.chrome !== 'installed') refuse(`unknown --chrome "${options.chrome}": testing or installed`);
if (options.only !== null && !['orbit', 'checks', 'factors'].includes(options.only)) refuse(`unknown --only "${options.only}": orbit, checks or factors`);
const expected = readExpected(options.expected);
const TOLERANCE = expected.toleranceM;
const chromeKind = options.chrome;
const backends = options.backends.split(',');
for (const backend of backends) if (backend !== 'webgpu' && backend !== 'webgl2') refuse(`unknown backend "${backend}": webgpu or webgl2`);
const factor = options.factor;
const factors = options.factors.split(',').filter(Boolean).map(Number);
if (factors.some((value) => !Number.isInteger(value) || value < 1)) refuse(`--factors takes whole numbers, got "${options.factors}"`);
const uncapped = options.uncapped;
const shots = options.shots;
const requireVisible = options['require-visible'];
const limitMinutes = Number(options.limit);
if (!(limitMinutes > 0)) refuse(`--limit takes minutes, got "${options.limit}"`);
const only = options.only;
const name = options.name;
const out = resolve(REPO, options.results ?? resolve(REPO, '.scratch', 'verify', expected.siteId), `${name}.json`);
const SHOTS = resolve(REPO, '.scratch', 'qa', options['shots-folder'] ?? expected.siteId);
const startedAt = Date.now();
const git = (...parameters) => execFileSync('git', parameters, { cwd: REPO, encoding: 'utf8' }).trim();

await waitFor('the viewer on http://localhost:5180 (npm run dev)', async () => ((await fetch(PAGE)).ok ? true : undefined), 3000);

const pack = readPackage(expected.siteId);
const ids = sampleIds(pack, expected.sampleEvery);
// A feature none of whose solids has anything to draw has no roof to pick.
const drawnIds = ids.filter((id) => pack.features.find((feature) => feature.id === id).solids.some(isDrawn));
// Those of the sample, and any the site's expected values name.
const hasNothingToDraw = (id) => !pack.features.find((feature) => feature.id === id).solids.some(isDrawn);
const undrawnIds = [...new Set([...ids.filter((id) => !drawnIds.includes(id)), ...(expected.nothingToDraw ?? []).map((entry) => entry.id)])];
for (const id of undrawnIds) if (!hasNothingToDraw(id)) throw new Error(`${id} is expected to have nothing to draw, and the package gives it a solid`);
const pointerIds = drawnIds.filter((_, index) => index % expected.pointerSampleEvery === 0).slice(0, 50);
const solidPoints = solidControlPoints(pack, expected);

// What this run measures, fixed here before the browser opens (hard rule 16).
const plannedList = [
  ...(only === 'factors' ? [] : backends.map((backend) => `${expected.siteId}, ${backend}: ${only ?? 'the checks of step 2'}${shots ? ', screenshots' : ''}`)),
  ...(factors.length > 0 ? backends.flatMap((backend) => factors.map((value) => `${expected.siteId}, ${backend}: terrain factor ${value}`)) : []),
];
let browser = null;
let output = null;
const writeOutput = () => {
  if (output === null) return;
  output.elapsedSeconds = (Date.now() - startedAt) / 1000;
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(output, null, 1)}\n`);
};
const block = startBlock({
  name: `verify ${expected.siteId} (${name})`,
  kind: requireVisible ? 'visible' : 'hidden',
  limitMinutes,
  list: plannedList,
  onLimit: async () => {
    if (output !== null) output.stoppedAtLimit = true;
    writeOutput();
    await browser?.close();
  },
});
try {
  browser = await startBrowser({ kind: chromeKind, port: 9336, profile: 'chrome-profile-verify', flags: uncapped ? UNCAPPED_FLAGS : [], hidden: !requireVisible });
} catch (error) {
  block.close();
  throw error;
}
const { send, evaluate } = browser;

/** Calls a function of the page's self-test with JSON arguments. Gives up after three minutes. */
const call = (fn, ...parameters) => {
  let timer;
  const tooLate = new Promise((_, fail) => {
    timer = setTimeout(() => fail(new Error(`the page did not answer ${fn} within three minutes`)), 180000);
  });
  // The timer is cleared when the page answers, so it does not keep the script alive.
  return Promise.race([evaluate(`window.datumSelfTest.${fn}(...${JSON.stringify(parameters)})`), tooLate]).finally(() => clearTimeout(timer));
};

async function open(backend, terrainFactor) {
  // The step 2 checks are of the plain scene: its colours, and rays that meet the
  // terrain where no line is draped on it (ADR-013 made both the viewer's default).
  const query = new URLSearchParams({ site: expected.siteId, selftest: '1', width: String(CANVAS.width), height: String(CANVAS.height), look: 'L0', lines: 'off' });
  if (backend === 'webgl2') query.set('backend', 'webgl2');
  if (terrainFactor) query.set('factor', String(terrainFactor));
  await browser.navigate('about:blank');
  await sleep(400);
  await browser.navigate(`${PAGE}?${query}`);
  await waitFor(
    `the viewer to be ready (${backend})`,
    async () => {
      const state = await evaluate('window.datumSelfTestError ? "error: " + window.datumSelfTestError : Boolean(window.datumSelfTest)');
      if (typeof state === 'string') throw Object.assign(new Error(state), { fatal: true });
      return state;
    },
    120000,
    300,
  );
  await sleep(500);
  return call('describe');
}

async function click(x, y) {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
  await sleep(60);
}

/** The rows of the viewer's panel, as [label, value] pairs. */
const panelRows = () => evaluate('[...document.querySelectorAll("#panel tr")].map((tr) => [...tr.cells].map((td) => td.textContent))');

async function pageIsVisible() {
  const visible = (await evaluate('document.visibilityState')) === 'visible';
  if (!visible && requireVisible) {
    throw new Error('the page is hidden (screen locked or window covered) and this is a gate run: stopped (rule 15)');
  }
  return visible;
}

const worst = (values) => values.reduce((m, v) => Math.max(m, v), 0);

async function terrainControl(description) {
  const points = terrainControlPoints(pack, expected, description.terrain.factor);
  const hits = await call('pickDown', points.map(({ e, n }) => ({ e, n })));
  const failures = [];
  const dh = [];
  const dxy = [];
  hits.forEach((hit, index) => {
    const point = points[index];
    if (hit === null) {
      failures.push({ ...point, cause: 'no hit' });
      return;
    }
    if (hit.feature !== null) {
      failures.push({ ...point, cause: `hit ${hit.feature.id}, not terrain` });
      return;
    }
    const height = Math.abs(hit.position.h - point.h);
    const horizontal = Math.hypot(hit.position.e - point.e, hit.position.n - point.n);
    dh.push(height);
    dxy.push(horizontal);
    if (height > TOLERANCE || horizontal > TOLERANCE) failures.push({ ...point, got: hit.position, cause: 'outside the tolerance' });
  });
  return {
    factor: description.terrain.factor,
    points: points.length,
    within: points.length - failures.length,
    largestHeightDifferenceM: worst(dh),
    largestHorizontalDifferenceM: worst(dxy),
    failures,
  };
}

async function checks(backend) {
  const description = await open(backend, factor);
  // In the output from the start, so that a run stopped at its limit keeps what
  // this backend had got to.
  const result = { backend, complete: false, description };
  output.runs.push(result);
  console.log(`\n== ${expected.siteId} on ${backend}: ${description.host.renderer}, ${description.host.backend}; terrain factor ${description.terrain.factor}`);
  if (description.siteId !== expected.siteId) throw new Error(`the page loaded ${description.siteId}`);
  for (const [layer, count] of Object.entries(expected.counts)) {
    if (description.layers[layer] !== count) throw new Error(`layer ${layer}: ${description.layers[layer]} features, expected ${count}`);
  }

  // Frames are drawn and pointer events are delivered only while the page is
  // visible. With the screen locked or the window covered, the checks that need
  // either are left out and the run says so; a gate run stops instead.
  const visible = await pageIsVisible();
  result.pageVisible = visible;
  if (!visible) console.log('   the page is hidden (a hidden block, or the screen locked or the window covered): no pointer check, no frame time, no screenshots in this run');

  if (only !== 'orbit') {
    // 1. Picking by ray.
    const byRay = await call('pickSolidsByRay', drawnIds);
    const rayFailures = byRay
      .filter((r) => r.got === null || r.got.id !== r.id)
      .map((r) => ({ id: r.id, point: r.point, got: r.got?.id ?? null, hitHeight: r.position?.h ?? null }))
      .map((failure) => ({ ...failure, ...(failure.point === null ? { explainedByData: false, cause: 'the page gave no roof point' } : explainRayFailure(pack, failure)) }));
    // The features of the sample with nothing to draw: a ray down at them must
    // not return them.
    const undrawn = await call('pickSolidsByRay', undrawnIds);
    const undrawnPicked = undrawn.filter((r) => r.got !== null && r.got.id === r.id).map((r) => r.id);
    result.pickByRay = {
      sample: ids.length,
      withSolidsToDraw: drawnIds.length,
      right: drawnIds.length - rayFailures.length,
      failuresExplainedByData: rayFailures.filter((f) => f.explainedByData).length,
      failures: rayFailures,
      withNothingToDraw: undrawnIds.length,
      withNothingToDrawAndARoofPoint: undrawn.filter((r) => r.point !== null).length,
      withNothingToDrawYetPicked: undrawnPicked,
    };
    console.log(
      `1. picking by ray: ${result.pickByRay.right} of ${drawnIds.length}; ${result.pickByRay.failuresExplainedByData} of ${rayFailures.length} failures explained by the data` +
        (undrawnIds.length > 0 ? `; ${undrawnIds.length} features with nothing to draw, ${undrawnPicked.length} of them picked` : ''),
    );
    for (const f of rayFailures) console.log(`     ${f.id}: ${f.cause}`);

    // 2. Picking by pointer: a real pointer event, with the camera straight above.
    const pointerFailures = [];
    let pointerRight = 0;
    let solidPanel = null;
    for (const id of visible ? pointerIds : []) {
      const point = await call('roofPoint', id);
      const at = await call('lookDownAt', point, 160);
      const before = await call('lastPointerPick');
      await click(at.x, at.y);
      const after = await call('lastPointerPick');
      const got = after.pick?.feature?.id ?? null;
      const selected = after.selected?.id ?? null;
      if (after.picks === before.picks + 1 && got === id && selected === id) {
        pointerRight += 1;
        if (solidPanel === null) solidPanel = await panelRows();
      } else {
        // What the click did pick, so that a miss can be told apart: terrain, or nothing at all.
        const picked = after.picks === before.picks + 1 ? after.pick : null;
        pointerFailures.push({
          id, at, got, selected,
          clicksSeen: after.picks - before.picks,
          pickedTerrain: picked !== null && picked.feature === null,
          pickedNothing: picked === null,
          pickPosition: picked?.position ?? null,
          ...(picked === null
            ? { explainedByData: false, cause: 'the click picked nothing, or was not seen as one click' }
            : explainRayFailure(pack, { point, got })),
        });
      }
    }
    result.pickByPointer = visible
      ? {
          sample: pointerIds.length,
          right: pointerRight,
          failuresExplainedByData: pointerFailures.filter((f) => f.explainedByData).length,
          failures: pointerFailures,
        }
      : null;
    console.log(visible ? `2. picking by pointer: ${pointerRight} of ${pointerIds.length}` : '2. picking by pointer: not run, the page is hidden');
    for (const f of pointerFailures) console.log(`     ${f.id}: ${f.cause}`);

    // 3. Control points on the terrain.
    result.terrainControl = await terrainControl(description);
    console.log(
      `3. terrain control points: ${result.terrainControl.within} of ${result.terrainControl.points} within 0.1 mm; ` +
        `largest ${(1000 * result.terrainControl.largestHeightDifferenceM).toFixed(4)} mm in height, ` +
        `${(1000 * result.terrainControl.largestHorizontalDifferenceM).toFixed(4)} mm horizontally`,
    );

    // 4. Control points on solids.
    const vertices = await call('meshVertices', solidPoints.map(({ solidId, pointIndex }) => ({ solidId, pointIndex })));
    const vertexFailures = [];
    const dxy = [];
    const dh = [];
    let meshVertexCount = 0;
    vertices.forEach((found, index) => {
      const point = solidPoints[index];
      const levels = new Set(found.map((v) => v.level));
      if (found.length === 0 || !levels.has(0) || !levels.has(1)) {
        vertexFailures.push({ ...point, cause: `mesh vertices at this point: ${found.length}, levels ${[...levels].join(',')}` });
        return;
      }
      for (const v of found) {
        meshVertexCount += 1;
        const horizontal = Math.hypot(v.e - point.e, v.n - point.n);
        const height = Math.abs(v.h - (v.level === 1 ? point.top : point.base));
        dxy.push(horizontal);
        dh.push(height);
        if (horizontal > TOLERANCE || height > TOLERANCE) vertexFailures.push({ ...point, got: v, cause: 'outside the tolerance' });
      }
    });
    result.solidControl = {
      points: solidPoints.length,
      knownFeaturePoints: solidPoints.filter((p) => expected.knownFeatures.some((k) => k.id === p.featureId)).length,
      meshVertices: meshVertexCount,
      within: solidPoints.length - new Set(vertexFailures.map((f) => `${f.solidId}:${f.pointIndex}`)).size,
      largestHorizontalDifferenceM: worst(dxy),
      largestHeightDifferenceM: worst(dh),
      failures: vertexFailures,
    };
    console.log(
      `4. solid control points: ${result.solidControl.within} of ${solidPoints.length} (${meshVertexCount} mesh vertices); ` +
        `largest ${(1000 * result.solidControl.largestHorizontalDifferenceM).toFixed(4)} mm horizontally, ` +
        `${(1000 * result.solidControl.largestHeightDifferenceM).toFixed(4)} mm in height`,
    );

    // Selection through the state texture, read from the canvas.
    const selection = [];
    const selectionIds = pointerIds.slice(0, 20);
    for (let i = 0; i < selectionIds.length; i += 1) {
      const id = selectionIds[i];
      const other = selectionIds[(i + 7) % selectionIds.length];
      const pixels = await call('selectionPixels', id, other, 160);
      const same = (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
      selection.push({
        id,
        ...pixels,
        changedWhenSelected: pixels !== null && !same(pixels.before, pixels.during),
        restored: pixels !== null && same(pixels.before, pixels.after),
        otherUntouched: pixels !== null && same(pixels.otherBefore, pixels.otherDuring) && same(pixels.otherBefore, pixels.otherAfter),
      });
    }
    result.selection = {
      sample: selection.length,
      changedWhenSelected: selection.filter((s) => s.changedWhenSelected).length,
      restored: selection.filter((s) => s.restored).length,
      otherUntouched: selection.filter((s) => s.otherUntouched).length,
      selectedColoursSeen: [...new Set(selection.map((s) => JSON.stringify(s.during)))],
      unselectedColoursSeen: [...new Set(selection.map((s) => JSON.stringify(s.before)))],
      details: selection,
    };
    console.log(
      `   selection read from the canvas: changed ${result.selection.changedWhenSelected}, restored ${result.selection.restored}, ` +
        `other feature untouched ${result.selection.otherUntouched}, of ${selection.length}; selected colours ${result.selection.selectedColoursSeen.join(' ')}`,
    );

    // The vertical datum, as the viewer words it: in the status text, and beside
    // the picked height of a solid and of the terrain. Needs real pointer events.
    if (visible) {
      const datum = description.frame.verticalDatum;
      const status = await evaluate('document.getElementById("status").textContent');
      const heightRow = (rows) => rows?.find((row) => row[0] === 'Clicked point height')?.[1] ?? null;
      const point = terrainControlPoints(pack, expected, description.terrain.factor)[0];
      const terrainBounds = description.terrainBounds;
      const at = await call('lookDownAt', { e: point.e, n: point.n, h: (terrainBounds.minH + terrainBounds.maxH) / 2 }, 160);
      await click(at.x, at.y);
      const terrainPanel = await panelRows();
      const says = (text) => typeof text === 'string' && text.includes(UNKNOWN_DATUM);
      result.datumWording = {
        verticalDatum: datum,
        statusSaysUnknown: says(status),
        pickedHeightOnASolid: heightRow(solidPanel),
        pickedHeightOnTerrain: heightRow(terrainPanel),
        // Every row of the panel that says so: the picked height, the frame, and any
        // column whose declared unit says it.
        rowsOfTheSolidPickThatSayUnknown: (solidPanel ?? []).filter((row) => /vertical datum (is )?unknown/.test(row[1] ?? '')).map((row) => row[0]),
        panelOfTheSolidPick: solidPanel,
        panelOfTheTerrainPick: terrainPanel,
      };
      const wanted = datum === null;
      result.datumWording.asItShouldBe =
        says(status) === wanted && says(heightRow(solidPanel)) === wanted && says(heightRow(terrainPanel)) === wanted;
      console.log(
        `   vertical datum ${datum ?? 'unknown'}: picked height on a solid "${heightRow(solidPanel)}", on terrain "${heightRow(terrainPanel)}"; ` +
          `${result.datumWording.asItShouldBe ? 'worded as it should be' : 'NOT worded as it should be'}`,
      );
      await call('clearPick');
    }

    // The time of one pick, from the overview and from a low view across the site.
    await call('viewAll', 180, 38);
    const overview = await call('measurePicks', 200, 7);
    await call('viewAll', 180, 12);
    const low = await call('measurePicks', 200, 8);
    result.pickTime = { overview, low };
    console.log(
      `   one pick: overview median ${overview.ms.median.toFixed(2)} ms, worst ${overview.ms.max.toFixed(2)} ms ` +
        `(${overview.solidHits} solids, ${overview.terrainHits} terrain, ${overview.misses} none); ` +
        `low view median ${low.ms.median.toFixed(2)} ms, worst ${low.ms.max.toFixed(2)} ms`,
    );
  }

  // 6. Frame time on a fixed orbit.
  if (visible && only !== 'checks') {
    result.orbit = await call('orbit', 10, 3, 30, 1);
    const o = result.orbit;
    console.log(
      `6. orbit: ${o.frames} frames, interval median ${o.frameIntervalMs.median.toFixed(2)} ms, p95 ${o.frameIntervalMs.p95.toFixed(2)} ms; ` +
        `render call median ${o.renderCallCpuMs.median.toFixed(2)} ms, p95 ${o.renderCallCpuMs.p95.toFixed(2)} ms; ` +
        `${o.triangles} triangles, ${o.drawCalls} draw calls`,
    );
    // The page must still be visible at the end, or the frame times are not a gate number.
    result.pageVisibleAtTheEnd = await pageIsVisible();
  }

  // 7. Screenshots for review.
  if (shots && visible) {
    mkdirSync(SHOTS, { recursive: true });
    // The picture is the canvas, as far as the window shows it.
    const inner = await evaluate('({ width: innerWidth, height: innerHeight })');
    const clip = { x: 0, y: 0, width: Math.min(CANVAS.width, inner.width), height: Math.min(CANVAS.height, inner.height), scale: 1 };
    const save = async (label, wholeWindow = false) => {
      await sleep(300);
      const shot = await send('Page.captureScreenshot', wholeWindow ? { format: 'png' } : { format: 'png', clip });
      writeFileSync(resolve(SHOTS, `${name}-${backend}-${label}.png`), Buffer.from(shot.data, 'base64'));
    };
    const centre = expected.views.close;
    const middleHeight = (description.terrainBounds.minH + description.terrainBounds.maxH) / 2;
    await call('clearPick');
    await call('viewAll', 180, 32);
    await save('1-oblique-from-the-south');
    await call('setView', { target: { e: centre.e, n: centre.n, h: middleHeight - 20 }, azimuthDeg: 200, elevationDeg: 30, distance: 330 });
    await save('2-close-oblique');
    await call('viewAll', 180, 90);
    await save('3-straight-down');
    const known = await call('roofPoint', (expected.knownFeatures[1] ?? expected.knownFeatures[0]).id);
    await call('setView', { target: known, azimuthDeg: 160, elevationDeg: 42, distance: 220 });
    const at = await call('clientPointOf', known);
    await click(at.x, at.y);
    await save('4-feature-selected', true); // the whole window, so the panel is in the picture
    await call('clearPick');
    await call('setMaskView', true);
    await call('viewAll', 180, 55);
    await save('5-mask-view');
    await call('setMaskView', false);
  }
  result.complete = true;
  return result;
}

async function terrainFactor(backend, terrainFactorValue) {
  const description = await open(backend, terrainFactorValue);
  const control = await terrainControl(description);
  await call('viewAll', 180, 38);
  const picks = await call('measurePicks', 200, 7);
  const visible = await pageIsVisible();
  const orbit = visible ? await call('orbit', 10, 3, 30, 1) : null;
  console.log(
    `factor ${terrainFactorValue} on ${backend}: ${description.terrain.vertices} vertices, ${description.terrain.triangles} triangles, ` +
      `${description.terrain.chunks} chunks; build ${description.terrain.buildMs.toFixed(0)} ms, longest block ${description.terrain.longestBlockMs.toFixed(1)} ms; ` +
      (orbit
        ? `frame median ${orbit.frameIntervalMs.median.toFixed(2)} ms, p95 ${orbit.frameIntervalMs.p95.toFixed(2)} ms, render call ${orbit.renderCallCpuMs.median.toFixed(2)} ms; `
        : 'page hidden, no frame time; ') +
      `pick median ${picks.ms.median.toFixed(2)} ms, worst ${picks.ms.max.toFixed(2)} ms; control ${control.within}/${control.points}`,
  );
  return {
    pageVisible: visible, backend, factor: terrainFactorValue, terrain: description.terrain, solids: description.primarySolids, loadTimings: description.loadTimings, control, picks, orbit };
}

try {
  output = {
    block: { kind: requireVisible ? 'visible' : 'hidden', limitMinutes, list: plannedList },
    stoppedAtLimit: false,
    // What made the run (D-058).
    madeBy: madeBy(options, { browser: browser.browser }),
    browser: browser.browser,
    chrome: chromeKind === 'installed' ? 'the installed Google Chrome' : 'Chrome for Testing, pinned in bench/chrome-for-testing.json',
    chromeFlags: browser.flags,
    uncapped,
    canvas: CANVAS,
    profile: 'fresh profile in .scratch/, no extensions',
    siteId: expected.siteId,
    expectedValues: expectedFile,
    // The commit the code under test is at, and whether anything under the engine's
    // folders or this driver's differs from it.
    commit: git('rev-parse', 'HEAD'),
    uncommittedChanges: git('status', '--porcelain', '--', 'kernel', 'modules', 'apps', 'bench', 'package.json').split('\n').filter(Boolean),
    runs: [],
    factors: [],
  };
  for (const backend of only === 'factors' ? [] : backends) await checks(backend);
  for (const backend of factors.length > 0 ? backends : []) {
    for (const value of factors) output.factors.push(await terrainFactor(backend, value));
  }
  output.screen = await evaluate('({ width: screen.width, height: screen.height, devicePixelRatio })');
  writeOutput();
  console.log(
    `\n${browser.browser} (${chromeKind})${uncapped ? ', display cap off' : ''}; ${output.elapsedSeconds.toFixed(0)} s; written to ${out.slice(REPO.length + 1)}`,
  );
} finally {
  await browser.close();
  block.close();
}
