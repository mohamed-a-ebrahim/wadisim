// Experiment 028: the pictures of the public pages, made from the running
// viewer on the first site. A hidden page (hard rule 16) of the installed
// Chrome, WebGPU. The frames are drawn one by one at stated moments of the
// simulation and kept as PNG in .scratch/028/capture/: a clip made of them is
// not a recording of the screen in real time, and its caption gives its speed.
// captions.py turns them into the files of docs/pictures/public/.
//
//   npm run dev                                    (in another terminal)
//   node bench/session.mjs start opening
//   node experiments/028-opening/capture.mjs town
//   node experiments/028-opening/capture.mjs pair
//   node experiments/028-opening/capture.mjs page
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startBrowser, waitFor } from '../../bench/browser.mjs';
import { startBlock } from '../../bench/limits.mjs';
import { madeBy, requirePinnedNode } from '../../bench/provenance.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
requirePinnedNode();
const what = process.argv[2];
if (what !== 'town' && what !== 'pair' && what !== 'page') {
  console.log('usage: node experiments/028-opening/capture.mjs town|pair|page');
  process.exit(2);
}
const SITE = 'valkenburg-pilot';
const RUN = 'geul-50.json';
const SCENARIO = 'street-barriers.json';
const SUN = '2026-06-21T13:30:00Z';
const EVERY = what === 'pair' ? 90 : 45; // simulated seconds between two frames of a clip
const LAST = 2700;
const SETTLE = 24; // frames drawn at one moment before it is kept
const VIEWS = {
  town: { target: { e: 186380, n: 319390, h: 69 }, azimuthDeg: 150, elevationDeg: 35, distance: 430 },
  square: { target: { e: 186425, n: 319385, h: 69 }, azimuthDeg: 160, elevationDeg: 42, distance: 270 },
};
const folder = resolve(REPO, '.scratch/028/capture', what);
rmSync(folder, { recursive: true, force: true });
mkdirSync(folder, { recursive: true });
const record = { site: SITE, run: RUN, scenario: SCENARIO, sun: SUN, views: VIEWS, everySeconds: EVERY, lastSeconds: LAST, madeBy: madeBy({ what }), moments: [] };
let browser = null;
const block = startBlock({ name: `028 capture ${what}`, kind: 'hidden', limitMinutes: 9, list: [what !== 'page' ? `both runs to ${LAST} s, a frame every ${EVERY} s` : 'the page with a building and with a closed road clicked'], onLimit: async () => browser?.close() });
browser = await startBrowser({ kind: 'installed', hidden: true, port: 9341, windowSize: [1440, 1000] });
const evaluate = (expression) => browser.evaluate(expression);
const look = async (name) => {
  await evaluate(`window.datumSelfTest.setView(${JSON.stringify(VIEWS[name])})`);
  await evaluate(`(async () => { for (let k = 0; k < ${SETTLE}; k += 1) await window.datumLook.frameTime(1, 0); })()`);
};
const keep = async (file) => writeFileSync(resolve(folder, file), Buffer.from((await evaluate('window.datumLook.canvasPng()')).base64, 'base64'));
try {
  // As experiment 020: on a hidden page a frame request is a 2 ms timer. The viewer itself is not changed.
  await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.requestAnimationFrame = (callback) => window.setTimeout(() => callback(performance.now()), 2);' });
  const size = what !== 'page' ? { width: '1280', height: '720' } : { width: '1400', height: '740' };
  await browser.navigate(`http://localhost:5180/?${new URLSearchParams({ site: SITE, selftest: '1', runfile: RUN, scenario: SCENARIO, sun: SUN, ...size })}`);
  await waitFor('the viewer', async () => {
    const state = await evaluate('window.datumSelfTestError ? "error: " + window.datumSelfTestError : Boolean(window.datumCoupling && window.datumTraffic && window.datumLook)');
    if (typeof state === 'string') throw new Error(state);
    return state;
  }, 120000);
  await evaluate('window.datumFlood.loop(false)');
  if (what !== 'page') {
    for (let time = 0, k = 0; time <= LAST; time += EVERY, k += 1) {
      const ran = time === 0 ? await evaluate('window.datumTraffic.runTo(0.01)') : await evaluate(`window.datumTraffic.runTo(${time})`);
      const n = String(k).padStart(3, '0');
      for (const scenario of what === 'pair' ? [false, true] : [false]) {
        await evaluate(`window.datumLook.showScenario(${scenario})`);
        await look(what === 'pair' ? 'square' : 'town');
        await keep(`${scenario ? 'barriers' : 'base'}-${n}.png`);
      }
      record.moments.push({ frame: k, time: ran.time, traffic: ran.runs.map((run) => ({ name: run.name, counts: run.counts })) });
      if (k % 10 === 0) console.log(`  ${time} s, ${Math.round(block.elapsedMs() / 1000)} s of the block`);
    }
  } else {
    await evaluate('window.datumTraffic.runTo(1200)');
    const closed = await evaluate('window.datumTraffic.roads(0)');
    await evaluate('window.datumLook.showScenario(false)');
    record.road = await evaluate(`window.datumTraffic.pickRoad(${JSON.stringify(closed.closed[closed.closed.length - 1].id)})`);
    await look('town');
    writeFileSync(resolve(folder, 'page-road.png'), await browser.screenshot());
    await evaluate('window.datumTraffic.runTo(2700)');
    const comparison = await evaluate('window.datumCoupling.comparison()');
    record.comparison = comparison;
    const building = comparison.largestChanges.find((entry) => entry.layer === 'buildings');
    await evaluate('window.datumLook.showScenario(true)');
    record.building = await evaluate(`window.datumCoupling.pickBuilding(${JSON.stringify(building.id)})`);
    await look('square');
    writeFileSync(resolve(folder, 'page-building.png'), await browser.screenshot());
  }
  writeFileSync(resolve(folder, 'record.json'), `${JSON.stringify(record, null, 1)}\n`);
} finally {
  await browser.close();
  block.close();
}
