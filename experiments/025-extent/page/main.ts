// Experiment 025's page: the lab's slice on Giro3D 2.0.7 at the extent of the
// second site's event domain, a throwaway (experiment 024's page on a larger
// site, its sun left out). It builds the items in order and gives a driver
// `window.trial`, for a hidden page of Chrome for Testing (measure.mjs).
// Nothing here is the lab's engine: kernel/, modules/ and apps/ are imported as
// they are and not changed.
//
// URL: factor=N (the flood's grid, N times the package's; default 5, 5 m cells
// on the package's 1 m grid); run=ruled|cap16 (the run file, default cap16);
// water=lab|giro (flood.ts); level=N (the buildings' level, site.ts; default 0);
// timerframes=MS (a hidden page runs no animation frames: the page then gives
// requestAnimationFrame a timer of MS milliseconds, so that Giro3D's own loop,
// which waits on animation frames, goes on; a harness shim, not a change of
// Giro3D).

const params = new URLSearchParams(location.search);
// count: checks begin (code for the driver and the checks, not the slice)
const kept: string[] = [];
(window as unknown as { __trialConsole: string[] }).__trialConsole = kept;
for (const level of ['warn', 'error'] as const) {
  const original = console[level].bind(console);
  console[level] = (...args: unknown[]) => {
    if (kept.length < 100) kept.push(`${level}: ${args.map((arg) => (arg instanceof Error ? arg.message : String(arg))).join(' ').slice(0, 400)}`);
    original(...args);
  };
}
window.addEventListener('error', (event) => kept.push(`uncaught: ${event.message}`));
// count: checks end
const timerMs = Number(params.get('timerframes') ?? '0');
if (timerMs > 0) {
  window.requestAnimationFrame = (callback: FrameRequestCallback): number => window.setTimeout(() => callback(performance.now()), timerMs);
}

import { Object3D, PerspectiveCamera as CorePerspectiveCamera, REVISION, Vector3 } from 'three';
import * as LAB from 'three/webgpu';
import type { PerspectiveCamera } from 'three';
import { loadSite } from '../../../modules/io-site/index';
import { SITE, buildSite } from './site';
import type { ViewName } from './site';
import { pickBuilding } from './pick';
import { createSharedFlood } from './flood';
import type { RunFile, WaterWay } from './flood';
import { inputsOfRun } from './flood';
import { createQuery } from './query';
import ruledRun from '../runs/paiporta-domain-ravine-3200.json';
import cap16Run from '../runs/paiporta-domain-ravine-3200-cap16.json';

const UNDER_WATER_DEPTH_M = 0.3; // experiment 019's question

const statusElement = document.getElementById('status') as HTMLPreElement;
const status = (text: string): void => {
  statusElement.textContent = text;
};
const timings: Record<string, number> = {};
const timed = async <T>(name: string, work: () => Promise<T>): Promise<T> => {
  const start = performance.now();
  try {
    return await work();
  } finally {
    timings[name] = performance.now() - start;
  }
};

async function bytesSha256(bytes: ArrayBufferView): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) as Uint8Array<ArrayBuffer>);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

const heap = (): Record<string, number> | null => {
  const memory = (performance as unknown as { memory?: { usedJSHeapSize: number; totalJSHeapSize: number; jsHeapSizeLimit: number } }).memory;
  return memory ? { usedJSHeapSize: memory.usedJSHeapSize, totalJSHeapSize: memory.totalJSHeapSize, jsHeapSizeLimit: memory.jsHeapSizeLimit } : null;
};

async function start(): Promise<void> {
  const factor = Number(params.get('factor') ?? '5');
  const way = (params.get('water') ?? 'lab') as WaterWay;
  const level = Number(params.get('level') ?? '0');
  const pageStart = performance.now();

  status('loading the site package (modules/io-site)');
  const { site } = await timed('loadSite', () => loadSite(SITE.packageUrl));
  let minTerrain = Infinity;
  for (const h of site.terrain.heights.values) minTerrain = Math.min(minTerrain, h);
  const heapAfterPackage = heap();

  status('item 1: Giro3D, the terrain, the buildings, the roads');
  const scene = await timed('item1', () => buildSite(document.getElementById('view') as HTMLDivElement, minTerrain, { level }));
  const { instance, buildings } = scene;

  status("item 3: the lab's flood on Giro3D's WebGL 2 context");
  // run=ruled (the brief's ruling 2, the pilot's 10 m cap) or cap16 (the same with a 16 m cap, D-060).
  const runName = params.get('run') ?? 'cap16';
  const run = (runName === 'ruled' ? ruledRun : cap16Run) as RunFile;
  const inputs = inputsOfRun(run);
  const shared = await timed('item3', () => createSharedFlood(instance.renderer, site, run, factor, way));
  if (way === 'giro') instance.add(shared.water);

// count: checks begin (code for the driver and the checks, not the slice)
  // Readbacks of the GPU, counted by frame: the flood's own reads at an interval are the only ones expected.
  const gl = instance.renderer.getContext() as WebGL2RenderingContext;
  let inFrame = false;
  const reads = { inFrames: [] as { frame: number; call: string; width: number; height: number }[], outside: 0 };
  let frameNumber = 0;
  const original = { readPixels: gl.readPixels.bind(gl), getBufferSubData: gl.getBufferSubData.bind(gl) };
  gl.readPixels = ((...args: unknown[]) => {
    if (inFrame) reads.inFrames.push({ frame: frameNumber, call: 'readPixels', width: args[2] as number, height: args[3] as number });
    else reads.outside += 1;
    return (original.readPixels as (...a: unknown[]) => void)(...args);
  }) as typeof gl.readPixels;
  gl.getBufferSubData = ((...args: unknown[]) => {
    if (inFrame) reads.inFrames.push({ frame: frameNumber, call: 'getBufferSubData', width: 0, height: 0 });
    else reads.outside += 1;
    return (original.getBufferSubData as (...a: unknown[]) => void)(...args);
  }) as typeof gl.getBufferSubData;
// count: checks end

  // The flood steps inside Giro3D's own loop, before it draws; with water=lab
  // its water is drawn into Giro3D's framebuffer after Giro3D has drawn.
  let stepsThisFrame = 0;
  let stepsEveryFrame = 0;
  let looping = false;
  const frameTimes: number[] = [];
  const frameLoading: boolean[] = [];
  const heapSamples: number[] = [];
  instance.addEventListener('before-render', () => {
    inFrame = true; // for the count of reads
    frameNumber += 1;
    const steps = looping ? stepsEveryFrame : stepsThisFrame;
    if (steps > 0) shared.step(steps);
    stepsThisFrame = 0;
    shared.syncWater();
  });
  instance.addEventListener('after-render', () => {
    shared.drawWater(instance.view.camera);
    inFrame = false;
    if (looping) {
      frameTimes.push(performance.now());
      frameLoading.push(instance.loading);
      if (frameTimes.length % 20 === 0) heapSamples.push(Math.round((heap()?.usedJSHeapSize ?? 0) / 1e6));
      instance.notifyChange(shared.water);
    }
  });
  const frame = (steps: number): Promise<void> =>
    new Promise((done) => {
      stepsThisFrame = steps;
      const after = (): void => {
        instance.removeEventListener('after-render', after);
        done();
      };
      instance.addEventListener('after-render', after);
      instance.notifyChange(shared.water);
    });

  status('item 4: the link of modules/query');
  const query = await timed('item4', () => createQuery(site, shared, inputs, UNDER_WATER_DEPTH_M));
  timings.pageToReady = performance.now() - pageStart;

  const project = (e: number, n: number, h: number): { x: number; y: number } => {
    const camera = instance.view.camera;
    const p = new Vector3(e, n, h).project(camera);
    const canvas = instance.domElement;
    return { x: ((p.x + 1) / 2) * canvas.clientWidth, y: ((1 - p.y) / 2) * canvas.clientHeight };
  };

  // count: checks begin (code for the driver and the checks, not the slice)
  const linkCounts = (): Record<string, Record<string, number>> => {
    const out: Record<string, Record<string, number>> = {};
    for (const layer of query.link.layers) {
      const counts: Record<string, number> = {};
      for (const value of layer.status) {
        const key = value ?? 'not in the view';
        counts[key] = (counts[key] ?? 0) + 1;
      }
      out[layer.layer] = counts;
    }
    return out;
  };
  const trial = {
    ready: true,
    timings,
    floodTimings: shared.timings,
    three: REVISION,
    /** One three on the page (item 5): Giro3D's objects are the lab's classes, and both names give one module's classes. */
    oneThree: {
      revisionOfThree: REVISION,
      revisionOfThreeWebgpu: LAB.REVISION,
      sameObject3D: Object3D === LAB.Object3D,
      giroCameraIsLabPerspectiveCamera: instance.view.camera instanceof LAB.PerspectiveCamera,
      giroCameraIsCorePerspectiveCamera: instance.view.camera instanceof CorePerspectiveCamera,
      giroMapObjectIsLabObject3D: scene.map.object3d instanceof LAB.Object3D,
      giroRendererIsWebGLRenderer: (instance.renderer as unknown as { isWebGLRenderer?: boolean }).isWebGLRenderer === true,
    },
    heap: { afterPackage: heapAfterPackage, atReady: heap() },
    site: { id: site.manifest.siteId, crs: scene.crs.id, parts: scene.partCount, roads: scene.roadCount, heights: scene.heights, terrainUrl: scene.terrainUrl, level: scene.level, packageCells: site.terrain.heights.grid.nx * site.terrain.heights.grid.ny },
    flood: {
      factor,
      way,
      grid: shared.bed.grid,
      cells: shared.bed.grid.nx * shared.bed.grid.ny,
      blockedCells: shared.blocked.reduce((sum, value) => sum + value, 0),
      blockedSha256: await bytesSha256(shared.blocked),
      inputsSha256: query.description.inputsSha256,
      packageInputsSha256: query.description.package.inputsSha256,
      identity: query.identity,
      timeStep: shared.flood.nextStep,
      inflow: run.inflow,
      run: runName,
      depthCap: run.depthCap,
    },
    linkCounts: linkCounts(),
    loading: () => ({ loading: instance.loading, progress: instance.progress }),
    reads: () => ({ inFrames: reads.inFrames.length, byFrame: reads.inFrames.slice(0, 50), outside: reads.outside, intervalReads: shared.flood.intervalReads }),
    state: () => ({ ...shared.flood.stamp, stopped: shared.flood.stopped, frames: frameNumber, nextStep: shared.flood.nextStep }),
    camera: () => ({ near: instance.view.near, far: instance.view.far, position: instance.view.camera.position.toArray(), fov: (instance.view.camera as PerspectiveCamera).fov }),
    setView: (name: ViewName) => scene.setView(name),
    /** Memory: Chrome's JS heap, Giro3D's own estimate, three's counts of the two renderers. */
    memory: () => ({ heap: heap(), giro3d: instance.getMemoryUsage(), giroRenderer: { ...instance.renderer.info.memory }, labRenderer: { ...(shared.lab.info as unknown as { memory: Record<string, number> }).memory } }),
    /** Draws `count` frames by Giro3D's loop, with `steps` steps of the flood before each. */
    async frames(count: number, steps: number) {
      for (let k = 0; k < count; k += 1) await frame(steps);
      return { ...shared.flood.stamp, frames: frameNumber };
    },
    /** Steps up to a step count, `steps` a frame. */
    async runTo(totalSteps: number, steps: number) {
      while (shared.flood.stamp.steps < totalSteps && shared.flood.stopped === null) await frame(Math.min(steps, totalSteps - shared.flood.stamp.steps));
      return { ...shared.flood.stamp, frames: frameNumber, stopped: shared.flood.stopped };
    },
    /** Steps up to a simulated time, `steps` a frame. */
    async runToTime(seconds: number, steps: number, maxMs: number) {
      const begin = performance.now();
      while (shared.flood.stamp.time < seconds && shared.flood.stopped === null && performance.now() - begin < maxMs) await frame(steps);
      return { ...shared.flood.stamp, frames: frameNumber, stopped: shared.flood.stopped, ms: performance.now() - begin };
    },
    /**
     * Giro3D's own loop, run on and on for `seconds` after `skip` seconds,
     * `steps` steps of the flood each frame: the times between frames
     * (experiment 018's cap-off case, with the page's timer of animation frames).
     */
    async loop(skip: number, seconds: number, steps: number) {
      frameTimes.length = 0;
      frameLoading.length = 0;
      heapSamples.length = 0;
      stepsEveryFrame = steps;
      const stamp0 = { ...shared.flood.stamp };
      looping = true;
      instance.notifyChange(shared.water);
      await new Promise((done) => setTimeout(done, (skip + seconds) * 1000));
      looping = false;
      const stamp1 = { ...shared.flood.stamp };
      const from = (frameTimes[0] ?? 0) + skip * 1000;
      const kept = frameTimes.filter((t) => t >= from);
      const intervals = kept.slice(1).map((t, k) => t - (kept[k] as number));
      const sorted = [...intervals].sort((a, b) => a - b);
      const median = sorted.length ? (sorted.length % 2 ? (sorted[(sorted.length - 1) / 2] as number) : ((sorted[sorted.length / 2 - 1] as number) + (sorted[sorted.length / 2] as number)) / 2) : null;
      const mean = intervals.length ? intervals.reduce((a, b) => a + b, 0) / intervals.length : null;
      const loadingKept = frameLoading.slice(frameTimes.length - kept.length + 1);
      return { intervals: intervals.map((v) => Math.round(v * 100) / 100), loadingFrames: loadingKept.filter(Boolean).length, loadingFirst: frameLoading.slice(0, 60).map((b) => (b ? 1 : 0)).join(''), heapSamplesMB: [...heapSamples], frames: intervals.length, medianMs: median, meanMs: mean, p90Ms: sorted.length ? sorted[Math.floor(0.9 * (sorted.length - 1))] : null, maxMs: sorted.length ? sorted[sorted.length - 1] : null, steps: stamp1.steps - stamp0.steps, simulatedSeconds: stamp1.time - stamp0.time, stopped: shared.flood.stopped };
    },
    /** A diagnostic, outside any frame: how long one read of a pixel of the canvas waits for the GPU to finish what is queued. */
    sync() {
      const start = performance.now();
      original.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
      return performance.now() - start;
    },
    project,
    pickAt: (x: number, y: number) => pickBuilding(instance, buildings, x, y),
    /** Looks at a point from `distance` metres at an azimuth and elevation (for the picks spread over the domain). */
    lookAt(e: number, n: number, h: number, distance: number, azimuthDeg: number, elevationDeg: number) {
      const camera = instance.view.camera as PerspectiveCamera;
      const a = (azimuthDeg * Math.PI) / 180;
      const el = (elevationDeg * Math.PI) / 180;
      camera.position.set(e + distance * Math.cos(el) * Math.sin(a), n + distance * Math.cos(el) * Math.cos(a), h + distance * Math.sin(el));
      camera.up.set(0, 0, 1);
      camera.lookAt(new Vector3(e, n, h));
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld(true);
      instance.notifyChange(camera);
    },
    async readResults() {
      const start = performance.now();
      const table = await query.read();
      return { run: table.run, features: table.features.length, ms: performance.now() - start, sha256: await bytesSha256(new TextEncoder().encode(JSON.stringify(table.features))) };
    },
    table: () => query.table,
    resultOf: (buildingId: string) => query.resultOf(buildingId),
    async reachedSha256() {
      const reading = await shared.bracket(() => shared.flood.read('reached'));
      return { stamp: reading.stamp, largest: await bytesSha256(reading.value.largest.values), arrival: await bytesSha256(reading.value.arrival.values) };
    },
    /** The water's texel mapping: the depth as the water samples it against the flood's own read of it, cell for cell. */
    async checkMapping() {
      const reading = await shared.bracket(() => shared.flood.read('depth'));
      const drawn = await shared.depthAsDrawn(instance.renderer);
      const own = reading.value.values;
      let differ = 0;
      let wet = 0;
      let firstDiffer = -1;
      for (let k = 0; k < own.length; k += 1) {
        if (!Object.is(own[k], drawn[k])) {
          differ += 1;
          if (firstDiffer < 0) firstDiffer = k;
        }
        if ((own[k] as number) >= 0.01) wet += 1;
      }
      let drawnWet = 0;
      for (const value of drawn) if (value >= 0.01) drawnWet += 1;
      return { stamp: reading.stamp, cells: own.length, differ, wet, drawnWet, firstDiffer, sample: firstDiffer < 0 ? null : { own: own[firstDiffer], drawn: drawn[firstDiffer] }, glError: gl.getError() };
    },
    setVisible(what: 'water' | 'buildings', visible: boolean) {
      if (what === 'water') shared.water.visible = visible;
      if (what === 'buildings') buildings.visible = visible;
      instance.notifyChange(shared.water);
    },
    /** The canvas's pixels after one frame of Giro3D's loop, the water drawn, read in that frame (once, for the checks). */
    async canvasPixels() {
      const { width, height } = instance.renderer.domElement;
      const pixels = new Uint8Array(width * height * 4);
      await new Promise<void>((done) => {
        const after = (): void => {
          instance.removeEventListener('after-render', after);
          inFrame = false;
          original.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
          done();
        };
        instance.addEventListener('after-render', after);
        instance.notifyChange(shared.water);
      });
      return { width, height, pixels };
    },
    /**
     * Whether the buildings hide the water behind them: four frames, the water
     * on and off with the buildings on and off. A pixel the water changes with
     * no buildings and does not change with them, where the buildings show, is
     * water hidden by a building in front.
     */
    async occlusion() {
      const take = async (water: boolean, withBuildings: boolean): Promise<Uint8Array> => {
        trial.setVisible('water', water);
        trial.setVisible('buildings', withBuildings);
        return (await trial.canvasPixels()).pixels;
      };
      const a = await take(true, true);
      const b = await take(false, true);
      const c = await take(true, false);
      const d = await take(false, false);
      trial.setVisible('water', true);
      trial.setVisible('buildings', true);
      const differs = (p: Uint8Array, q: Uint8Array, k: number): boolean => p[k] !== q[k] || p[k + 1] !== q[k + 1] || p[k + 2] !== q[k + 2];
      let waterWithBuildings = 0;
      let waterWithoutBuildings = 0;
      let hiddenByBuildings = 0;
      for (let k = 0; k < a.length; k += 4) {
        const shownWith = differs(a, b, k);
        const shownWithout = differs(c, d, k);
        if (shownWith) waterWithBuildings += 1;
        if (shownWithout) waterWithoutBuildings += 1;
        if (shownWithout && !shownWith && differs(b, d, k)) hiddenByBuildings += 1;
      }
      return { pixels: a.length / 4, waterWithBuildings, waterWithoutBuildings, hiddenByBuildings };
    },
  };
  // count: checks end
  (window as unknown as { trial: typeof trial }).trial = trial;
  status(`ready: ${site.manifest.siteId} in ${scene.crs.id}; ${scene.partCount} parts, ${scene.roadCount} roads; flood ${shared.bed.grid.nx} x ${shared.bed.grid.ny} cells of ${shared.bed.grid.cellSize} m on WebGL 2; three r${REVISION}; water ${way}`);
}

start().catch((error: unknown) => {
  const message = error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error);
  (window as unknown as { trialError: string }).trialError = message;
  status(`error: ${message}`);
  console.error(error);
});
