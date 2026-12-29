// Experiment 009, task E: rungs 1 to 4 of the verification ladder on the GPU
// solver of modules/flood, through the render host of modules/render-three, on
// whichever backend the page was opened with (?backend=webgl2 for the fallback).
//
// The page draws no frame: every function below runs passes and reads targets,
// so it works on a hidden page. A driving script (ladder.mjs) calls the
// functions of window.ladder and writes what they return. Nothing here judges a
// rung beyond comparing with the tolerances of cases.ts; nothing is tuned.

import { createFrame, createGridField, createGridSpec } from '../../../kernel/frame/index';
import { INTERVAL_STEPS, createGpuFlood, createReferenceFlood } from '../../../modules/flood/index';
import type { FloodDomain, FloodInputs, GpuFlood } from '../../../modules/flood/index';
import { createHost } from '../../../modules/render-three/index';
import { CHANNEL, TOLERANCES, channel, closedBasin, lakeAtRest, smallInflow } from './cases';
import { channelRun, closedBasinRun, compareDepths, lakeThroughReadings } from './rungs';

// A hidden page gets no animation frames. The WebGL 2 backend of Three.js waits
// for a readback by asking again in the next frame (WebGLUtils.js,
// `_clientWaitAsync`, revision 187), so on a hidden page a read there never
// returns (measured: the first read of this page hung until the block's limit).
// While the page is hidden, a frame request here is a timer of 2 ms. Nothing
// of the solver or the host is changed by it.
const realFrame = window.requestAnimationFrame.bind(window);
window.requestAnimationFrame = (callback: FrameRequestCallback): number =>
  document.visibilityState === 'hidden' ? window.setTimeout(() => callback(performance.now()), 2) : realFrame(callback);

const params = new URLSearchParams(window.location.search);
const statusElement = document.getElementById('status') as HTMLElement;
const say = (text: string): void => {
  statusElement.textContent = text;
};

async function main(): Promise<void> {
  // A made-up frame: the host needs one, the ladder's grids do not.
  const frame = createFrame({
    horizontalCrs: 'made-up',
    verticalDatum: null,
    origin: { e: 0, n: 0, h: 0 },
    bbox: { minE: 0, minN: 0, maxE: 64, maxN: 64 },
  });
  const host = await createHost({
    container: document.getElementById('scene') as HTMLElement,
    frame,
    forceWebGL: params.get('backend') === 'webgl2',
    size: { width: 64, height: 64 },
    pixelRatio: 1,
  });
  const gpu = (domain: FloodDomain, inputs: FloodInputs): GpuFlood => createGpuFlood(host, domain, inputs);

  const ladder = {
    info: () => host.describe(),

    async rung1() {
      const run = lakeAtRest();
      const flood = gpu(run.domain, run.inputs);
      const rows = await lakeThroughReadings(flood, TOLERANCES.rung1.steps);
      flood.dispose();
      const tolerance = TOLERANCES.rung1.gpu;
      const within = rows.every((row) => row.largestQ <= tolerance.largestQ && row.depthChange <= tolerance.depthChange);
      const first = rows[0] as (typeof rows)[number];
      const second = rows[1] as (typeof rows)[number];
      // "No growth between the two readings": the later reading is not above the earlier one.
      const noGrowth = second.largestQ <= first.largestQ && second.depthChange <= first.depthChange;
      return { case: run.name, rows, tolerance, within, noGrowth, passed: within && noGrowth };
    },

    async rung2() {
      const run = closedBasin();
      const flood = gpu(run.domain, run.inputs);
      const result = await closedBasinRun(flood);
      const deepest = (await flood.read('deepest')).value;
      const stopped = flood.stopped;
      const intervalReads = flood.intervalReads;
      flood.dispose();
      const tolerance = TOLERANCES.rung2.gpu;
      return { case: run.name, ...result, deepest, stopped, intervalReads, tolerance, passed: result.relativeError <= tolerance };
    },

    async rung3(direction: 'south' | 'east') {
      const run = channel(direction);
      const flood = gpu(run.domain, run.inputs);
      const started = performance.now();
      // The bed goes in for the grain of Float32 (ruling 2 of step 3 session 3).
      const result = await channelRun(flood, direction, run.domain.bed.values);
      const volumes = (await flood.read('volumes')).value;
      const stopped = flood.stopped;
      flood.dispose();
      const tolerance = TOLERANCES.rung3.gpu;
      const withinTolerance = result.relativeError <= tolerance;
      // Steady by the case's own test, or, by ruling 2, moving within the grain of Float32.
      const settledBy = result.steady ? 'the test for steady' : result.grain?.passed === true ? 'the grain of Float32' : null;
      return { case: run.name, channel: CHANNEL, ...result, volumes, stopped, wallSeconds: (performance.now() - started) / 1000, tolerance, withinTolerance, settledBy, passed: withinTolerance && settledBy !== null };
    },

    /** The GPU against the reference, which runs here in the page, in Float64. */
    async rung4() {
      const run = smallInflow();
      const flood = gpu(run.domain, run.inputs);
      const reference = createReferenceFlood(run.domain, run.inputs);
      const area = run.domain.bed.grid.cellSize ** 2;
      const rows = [];
      const depths: Record<string, number[]> = {};
      let taken = 0;
      for (const steps of [500, 5000]) {
        flood.advance(steps - taken);
        reference.advance(steps - taken);
        taken = steps;
        const here = (await flood.read('depth')).value.values;
        const there = (await reference.read('depth')).value.values;
        const volumes = (await flood.read('volumes')).value;
        rows.push({ ...compareDepths(steps, here, there, area), volumes, referenceVolumes: reference.volumes() });
        depths[String(steps)] = Array.from(here);
      }
      const stopped = flood.stopped;
      flood.dispose();
      const [first, second] = rows as [(typeof rows)[number], (typeof rows)[number]];
      const t = TOLERANCES.rung4;
      const passed500 = first.largest <= t.after500.largest && first.meanWet <= t.after500.mean && first.stored <= t.after500.stored;
      const passed5000 = second.largest <= t.after5000.largest && second.stored <= t.after5000.stored;
      return { case: run.name, rows, tolerance: t, passed500, passed5000, passed: passed500 && passed5000, stopped, depths };
    },

    /** Not a rung with a fixed tolerance: the basin of rung 2 at the end of its hour, GPU against reference. */
    async basinAgainstReference() {
      const run = closedBasin();
      const flood = gpu(run.domain, run.inputs);
      const reference = createReferenceFlood(run.domain, run.inputs);
      const steps = Math.ceil(3600 / flood.nextStep);
      let left = steps;
      while (left > 0) {
        const batch = Math.min(left, 2000);
        flood.advance(batch);
        reference.advance(batch);
        left -= batch;
        await flood.read('deepest');
      }
      const here = (await flood.read('depth')).value.values;
      const there = (await reference.read('depth')).value.values;
      flood.dispose();
      return { case: run.name, ...compareDepths(steps, here, there, 1) };
    },

    /** Checks of the engine's own parts, beside the rungs. */
    async parts() {
      const run = smallInflow();
      // 1. A read that is asked and not waited for, with more steps issued after
      //    it, is of the step it was asked at.
      const a = gpu(run.domain, run.inputs);
      a.advance(300);
      const early = a.read('depth');
      a.advance(200);
      const earlyDepth = (await early).value.values;
      const earlyStamp = (await early).stamp;
      const b = gpu(run.domain, run.inputs);
      b.advance(300);
      const restDepth = (await b.read('depth')).value.values;
      let readOrderDifference = 0;
      for (let k = 0; k < restDepth.length; k += 1) readOrderDifference = Math.max(readOrderDifference, Math.abs((earlyDepth[k] as number) - (restDepth[k] as number)));
      // 2. The guard's number is the largest depth of a read of the depth.
      const deepest = (await b.read('deepest')).value;
      let largest = 0;
      for (const depth of restDepth) largest = Math.max(largest, depth);
      // 3. The same run twice gives the same bits, however the steps are split into calls.
      const c = gpu(run.domain, run.inputs);
      for (let s = 0; s < 20; s += 1) c.advance(15);
      const splitDepth = (await c.read('depth')).value.values;
      let splitDifference = 0;
      for (let k = 0; k < restDepth.length; k += 1) splitDifference = Math.max(splitDifference, Math.abs((splitDepth[k] as number) - (restDepth[k] as number)));
      // 4. After a reset the run is the same again, with a new identity.
      const before = b.runId;
      b.advance(700);
      b.reset();
      b.advance(300);
      const again = (await b.read('depth')).value.values;
      let resetDifference = 0;
      for (let k = 0; k < restDepth.length; k += 1) resetDifference = Math.max(resetDifference, Math.abs((again[k] as number) - (restDepth[k] as number)));
      const newIdentity = b.runId !== before;
      // 5. The outflow summed over intervals: past several intervals, against the reference.
      const reference = createReferenceFlood(run.domain, run.inputs);
      const steps = 4 * INTERVAL_STEPS + 300;
      a.reset();
      a.advance(steps);
      reference.advance(steps);
      const volumes = (await a.read('volumes')).value;
      const referenceVolumes = reference.volumes();
      // A second reading of the volumes at the same step must give the same numbers.
      const volumesAgain = (await a.read('volumes')).value;
      const intervalReads = a.intervalReads;
      a.dispose();
      b.dispose();
      c.dispose();
      return {
        readOrder: { askedAt: earlyStamp.steps, differenceFromAReadAtRest: readOrderDifference },
        guard: { deepest, largestOfDepthRead: largest, difference: Math.abs(deepest - largest) },
        splitIntoCalls: { difference: splitDifference },
        reset: { difference: resetDifference, newIdentity },
        outflowOverIntervals: {
          steps,
          intervalReads,
          volumes,
          referenceVolumes,
          outRelativeDifference: Math.abs(volumes.out - referenceVolumes.out) / referenceVolumes.out,
          inflowDifference: volumes.inflow - referenceVolumes.inflow,
          balanceShareOfInflow: volumes.balance / volumes.inflow,
          secondReadingSame: volumesAgain.out === volumes.out && volumesAgain.stored === volumes.stored,
        },
      };
    },

    /**
     * The cost of a step and of the reads at an interval, on a made-up grid of
     * the given size that is wet everywhere: every edge closed, a still level.
     * Times are of this page as it is; on a hidden page they are rough.
     */
    async cost(cells: number, rounds: number, flowing = false) {
      const grid = createGridSpec({ westE: 0, northN: cells, cellSize: 1, nx: cells, ny: cells });
      const bed = new Float32Array(cells * cells);
      for (let r = 0; r < cells; r += 1) for (let c = 0; c < cells; c += 1) bed[r * cells + c] = 0.3 * Math.sin(c * 0.05) * Math.cos(r * 0.04);
      // At rest every discharge is zero, and a pass that leaves early on a zero
      // discharge costs next to nothing. `flowing` lets water in along the whole
      // west edge, a cubic metre a second per metre, and waits until its wave has
      // crossed the grid, so that every pass takes its full path.
      const inputs: FloodInputs = flowing
        ? { ...lakeAtRest().inputs, boundaries: [{ edge: 'west', from: 0, to: cells, kind: 'inflow', discharge: { times: [0], values: [cells] } }] }
        : lakeAtRest().inputs;
      const flood = gpu({ bed: createGridField(grid, bed), blocked: new Uint8Array(cells * cells), initialLevel: 2 }, inputs);
      flood.advance(8);
      await flood.finish();
      let movingFaces: number | null = null;
      if (flowing) {
        // A gravity wave on 2 m of water crosses a cell in about three steps.
        let left = 4 * cells;
        while (left > 0) {
          flood.advance(Math.min(left, 512));
          left -= 512;
          await flood.finish();
        }
        const { qx, qy } = (await flood.read('discharge')).value;
        movingFaces = 0;
        for (let k = 0; k < qx.length; k += 1) if (qx[k] !== 0 || qy[k] !== 0) movingFaces += 1;
      }
      const stepMs: number[] = [];
      const intervalMs: number[] = [];
      for (let round = 0; round < rounds; round += 1) {
        // Up to one step short of an interval, and waited for.
        const short = INTERVAL_STEPS - 1 - (flood.stamp.steps % INTERVAL_STEPS);
        let t0 = performance.now();
        flood.advance(short);
        await flood.finish();
        stepMs.push((performance.now() - t0) / short);
        // The one step that closes the interval, with the ring's reads and the guard.
        t0 = performance.now();
        flood.advance(1);
        await flood.read('deepest');
        intervalMs.push(performance.now() - t0);
      }
      const result = { cells: cells * cells, rounds, flowing, cellsWithDischarge: movingFaces, stepMs, intervalStepMs: intervalMs, intervalReads: flood.intervalReads, memoryBytes: flood.memoryBytes, hidden: document.visibilityState === 'hidden' };
      flood.dispose();
      return result;
    },
  };
  (window as unknown as { ladder?: unknown }).ladder = ladder;
  say(`ready: ${host.backend} backend, three r${host.describe().threeRevision}`);
}

main().catch((error: unknown) => {
  const text = error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error);
  say(`failed: ${text}`);
  (window as unknown as { ladderError?: string }).ladderError = text;
});
