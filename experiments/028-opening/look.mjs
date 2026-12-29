// Experiment 028, first block: does the illustrative run of the first site stand
// in the viewer as a person gets it, and what does its barriers change? A hidden
// page (hard rule 16) of the installed Chrome, WebGPU unless --backend says so.
// It takes both runs to the run file's own end, keeps the counts, the
// comparison and any stop of the flood's guard, and one picture of the page.
//
//   node bench/session.mjs start opening
//   node experiments/028-opening/look.mjs --backend webgpu
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startBrowser, waitFor } from '../../bench/browser.mjs';
import { startBlock } from '../../bench/limits.mjs';
import { readOptions } from '../../bench/options.mjs';
import { madeBy, requirePinnedNode } from '../../bench/provenance.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
requirePinnedNode();
const options = readOptions(process.argv.slice(2), {
  script: 'node experiments/028-opening/look.mjs',
  limitMinutes: (values) => Number(values.limit),
  options: {
    backend: { value: 'NAME', default: 'webgpu', help: 'webgpu or webgl2' },
    limit: { value: 'MINUTES', default: '10', help: "the block's limit" },
    chrome: { value: 'KIND', default: 'installed', help: 'installed or testing' },
  },
});
const SITE = 'valkenburg-pilot';
const RUN = 'geul-50.json';
const SCENARIO = 'street-barriers.json';
const until = JSON.parse(readFileSync(resolve(REPO, 'data/runs', SITE, RUN), 'utf8')).fullExtentSimulatedSeconds;
const results = resolve(REPO, 'experiments/028-opening/results');
const out = resolve(results, `look-${options.backend}.json`);
const output = { what: 'experiment 028: the illustrative run of the first site and its barriers, hidden page', madeBy: madeBy(options), checkpoints: [] };
mkdirSync(resolve(REPO, '.scratch/028'), { recursive: true });
const write = () => { mkdirSync(results, { recursive: true }); writeFileSync(out, `${JSON.stringify(output, null, 1)}\n`); };
let browser = null;
const block = startBlock({ name: `028 look ${options.backend}`, kind: 'hidden', limitMinutes: Number(options.limit), list: [`both runs to ${until} s, a reading every 1200 s, the comparison, one picture`], onLimit: async () => { output.stoppedAtLimit = true; write(); await browser?.close(); } });
browser = await startBrowser({ kind: options.chrome, hidden: true, port: 9341 });
try {
  output.browser = browser.browser;
  // As experiment 020: on a hidden page a frame request is a 2 ms timer. The viewer itself is not changed.
  await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.requestAnimationFrame = (callback) => window.setTimeout(() => callback(performance.now()), 2);' });
  const query = new URLSearchParams({ site: SITE, selftest: '1', runfile: RUN, scenario: SCENARIO, width: '1280', height: '720', ...(options.backend === 'webgl2' ? { backend: 'webgl2' } : {}) });
  await browser.navigate(`http://localhost:5180/?${query}`);
  await waitFor('the viewer', async () => {
    const state = await browser.evaluate('window.datumSelfTestError ? "error: " + window.datumSelfTestError : Boolean(window.datumCoupling && window.datumLook && window.datumTraffic)');
    if (typeof state === 'string') { console.error(state); process.exit(1); }
    return state;
  }, 120000);
  await browser.evaluate('window.datumFlood.loop(false)');
  const described = await browser.evaluate('window.datumCoupling.describe()');
  output.flood = { ...(await browser.evaluate('window.datumFlood.state()')), backend: described.backend, factor: described.factor, runs: described.runs.map(({ name, raisedCells, timeStep }) => ({ name, raisedCells, timeStep })) };
  for (let t = 1200; t <= until; t += 1200) {
    const ran = await browser.evaluate(`window.datumCoupling.runTo(${t})`);
    const read = await browser.evaluate('window.datumCoupling.read()');
    output.checkpoints.push({ ...ran, runs: read.runs });
    console.log(t, JSON.stringify({ ...ran, statuses: read.runs[0].statuses }));
    write();
    if (ran.stopped.some((s) => s !== null)) break;
  }
  output.comparison = await browser.evaluate('window.datumCoupling.comparison()');
  console.log(JSON.stringify(output.comparison, null, 1));
  writeFileSync(resolve(REPO, '.scratch/028', `look-${options.backend}.png`), await browser.screenshot());
  write();
} finally {
  await browser.close();
  block.close();
}
