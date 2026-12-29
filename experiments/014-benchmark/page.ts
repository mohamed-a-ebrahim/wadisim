// Experiment 014, task E: tests 2, 4 and 5 of the benchmark on the GPU solver
// of modules/flood, through the render host of modules/render-three, on
// whichever backend the page was opened with (?backend=webgl2 for the
// fallback). Also task B's test of a source inside the grid on the GPU.
//
// The page draws no frame: it runs passes and reads targets, so it works on a
// hidden page. A driving script (gpu.mjs) calls the functions of
// window.benchmark and compares what they return with the reference's results.
// Nothing is judged here.

import { createFrame, createGridField, createGridSpec } from '../../kernel/frame/index';
import { createGpuFlood, createReferenceFlood } from '../../modules/flood/index';
import type { FloodDomain, FloodInputs } from '../../modules/flood/index';
import { createHost } from '../../modules/render-three/index';
import { FIRST_DEPTH, buildCase } from './lib/case';
import type { CaseSpec } from './lib/case';

// A hidden page gets no animation frames, and the WebGL 2 backend of Three.js
// waits for a readback by asking again in the next frame; while the page is
// hidden a frame request here is a timer of 2 ms (as experiment 009's page).
const realFrame = window.requestAnimationFrame.bind(window);
window.requestAnimationFrame = (callback: FrameRequestCallback): number =>
  document.visibilityState === 'hidden' ? window.setTimeout(() => callback(performance.now()), 2) : realFrame(callback);

const params = new URLSearchParams(window.location.search);
const statusElement = document.getElementById('status') as HTMLElement;
const say = (text: string): void => {
  statusElement.textContent = text;
};

async function main(): Promise<void> {
  const frame = createFrame({ horizontalCrs: 'made-up', verticalDatum: null, origin: { e: 0, n: 0, h: 0 }, bbox: { minE: 0, minN: 0, maxE: 64, maxN: 64 } });
  const host = await createHost({
    container: document.getElementById('scene') as HTMLElement,
    frame,
    forceWebGL: params.get('backend') === 'webgl2',
    size: { width: 64, height: 64 },
    pixelRatio: 1,
  });

  const benchmark = {
    info: () => host.describe(),

    /**
     * Task B on the GPU: a source of three cells in a closed basin with one
     * blocked cell, against the reference in this page. What comes in is the
     * table's integral; all of it is stored.
     */
    async source() {
      const nx = 20;
      const ny = 16;
      const grid = createGridSpec({ westE: 1000, northN: 5000, cellSize: 1, nx, ny });
      const bed = new Float32Array(nx * ny);
      const blocked = new Uint8Array(nx * ny);
      for (let r = 0; r < ny; r += 1) for (let c = 0; c < nx; c += 1) bed[r * nx + c] = 2 + 0.05 * Math.sin(r * 0.8) + 0.04 * Math.cos(c * 0.6);
      blocked[3 * nx + 15] = 1;
      const at = (row: number, col: number) => ({ e: grid.westE + col + 0.5, n: grid.northN - row - 0.5 });
      const domain: FloodDomain = { bed: createGridField(grid, bed), blocked };
      const inputs: FloodInputs = {
        boundaries: [],
        sources: [{ at: [at(7, 9), at(8, 9), at(8, 10)], discharge: { times: [0, 40, 100, 160], values: [0, 5, 5, 0] } }],
        rain: null,
        manning: 0.035,
        depthCap: 10,
        stabiliserDepth: 10,
      };
      const flood = createGpuFlood(host, domain, inputs);
      const reference = createReferenceFlood(domain, inputs);
      const steps = Math.ceil(200 / flood.nextStep);
      flood.advance(steps);
      reference.advance(steps);
      const here = (await flood.read('depth')).value.values;
      const there = (await reference.read('depth')).value.values;
      const volumes = (await flood.read('volumes')).value;
      const referenceVolumes = reference.volumes();
      let largest = 0;
      for (let k = 0; k < here.length; k += 1) largest = Math.max(largest, Math.abs((here[k] as number) - (there[k] as number)));
      flood.dispose();
      return {
        steps,
        simulatedSeconds: reference.stamp.time,
        tableIntegralM3: 550,
        gpu: volumes,
        reference: referenceVolumes,
        inflowGpuLessReferenceM3: volumes.inflow - referenceVolumes.inflow,
        inflowLessTableM3: volumes.inflow - 550,
        storedLessInflowRelative: (volumes.stored - volumes.inflow) / volumes.inflow,
        largestDepthDifferenceM: largest,
        depthAtASourceCellM: here[8 * nx + 9],
      };
    },

    /**
     * One test of the benchmark at theta0 = 0.9 and its first D. `sampleSteps`
     * are the step counts of the reference's samples: the depth is read at the
     * same steps, and the series at the output points is returned.
     */
    async run(test: number, depth: number, sampleSteps: number[]) {
      const started = performance.now();
      const spec = (await (await fetch(`/test${test}.json`)).json()) as CaseSpec & { bedFile: string; blockedFile?: string };
      const bed = new Float32Array(await (await fetch(`/${spec.bedFile}`)).arrayBuffer());
      const blocked = spec.blockedFile === undefined ? null : new Uint8Array(await (await fetch(`/${spec.blockedFile}`)).arrayBuffer());
      if (depth !== FIRST_DEPTH[test]) say(`test ${test} at D = ${depth} m, not its first D`);
      const { domain, inputs } = buildCase(spec, bed, blocked, depth);
      const flood = createGpuFlood(host, domain, inputs);
      const { nx } = spec.grid;
      const cells = spec.points.map((point) => point.row * nx + point.col);
      const times: number[] = [];
      const depths: number[][] = spec.points.map(() => []);
      let taken = 0;
      let readMs = 0;
      let issueMs = 0;
      for (const steps of sampleSteps) {
        let t0 = performance.now();
        flood.advance(steps - taken);
        taken = steps;
        issueMs += performance.now() - t0;
        t0 = performance.now();
        const reading = await flood.read('depth');
        readMs += performance.now() - t0;
        times.push(reading.stamp.time);
        const values = reading.value.values;
        cells.forEach((cell, p) => (depths[p] as number[]).push(values[cell] as number));
        if (flood.stopped !== null) break;
      }
      const volumes = (await flood.read('volumes')).value;
      const deepest = (await flood.read('deepest')).value;
      const out = {
        test,
        depthM: depth,
        timeStepS: flood.nextStep,
        steps: flood.stamp.steps,
        reachedSeconds: flood.stamp.time,
        stopped: flood.stopped,
        intervalReads: flood.intervalReads,
        memoryBytes: flood.memoryBytes,
        volumes,
        deepestAtTheEndM: deepest,
        samples: times.length,
        wallMs: performance.now() - started,
        issuingTheStepsMs: issueMs,
        waitingForTheReadsMs: readMs,
        hidden: document.visibilityState === 'hidden',
        series: { times, depthM: depths },
      };
      flood.dispose();
      return out;
    },
  };
  (window as unknown as { benchmark?: unknown }).benchmark = benchmark;
  say(`ready: ${host.backend} backend, three r${host.describe().threeRevision}`);
}

main().catch((error: unknown) => {
  const text = error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error);
  say(`failed: ${text}`);
  (window as unknown as { benchmarkError?: string }).benchmarkError = text;
});
