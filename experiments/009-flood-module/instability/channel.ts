// Experiment 009, task B.1: the instability on a made-up channel, where the depth
// at the outflow edge is chosen. A bed between two walls, an inflow along the
// north row and a free outflow along the south row. The inflow is the critical
// discharge of a target depth, so the water at the edge settles near that depth.
// The bed carries noise of half a millimetre from a fixed seed: on a perfectly
// even bed no row-to-row pattern has anything to grow from.
//
// Two beds. 'flat': the water is deeper upstream than at the edge (friction), so
// the edge can be tried only up to about 8.5 m before the inflow end passes the
// 10 m cap. 'sloped': the bed falls at the slope on which the target depth flows
// uniformly at critical speed, n^2 g / h^(1/3), so the depth is the same all
// along and the edge can be tried up to the cap.
//
// Run from the repo root:
//   node experiments/009-flood-module/instability/channel.ts
// Writes results/instability-channel.json.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { madeBy, requirePinnedNode } from '../../../bench/provenance.mjs';
import { EXPERIMENT_008, GRAVITY, MANNING_N, createSolver } from './scheme64.ts';

requirePinnedNode();
import type { Case, Options } from './scheme64.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const WIDTH = 40;
const LENGTH = 80;
const RAMP = 120;
const UNTIL = 900;

function channel(cellSize: number, slope: number): Case {
  const nx = WIDTH + 2;
  const ny = LENGTH;
  const bed = new Float32Array(nx * ny);
  const blocked = new Uint8Array(nx * ny);
  let seed = 12345;
  for (let k = 0; k < nx * ny; k += 1) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const c = k % nx;
    const r = Math.floor(k / nx);
    bed[k] = (seed / 4294967296 - 0.5) * 1e-3 + slope * (ny - 1 - r) * cellSize;
    if (c === 0 || c === nx - 1) blocked[k] = 1;
  }
  return { nx, ny, cellSize, bed, blocked, inflowCol0: 1, inflowCol1: nx - 2, initialLevel: null };
}

export interface ChannelResult {
  targetDepth: number;
  failed: boolean;
  failedAtSeconds: number | null;
  /** Where the deepest cell was when the run failed: the row counted from the outflow edge (0 is the edge row). */
  failedRowsFromEdge: number | null;
  /** Mean depth of the edge row, and its Courant number sqrt(g h) dt/dx, when last steady or at the end. */
  edgeDepth: number;
  edgeCourant: number;
  largestDepth: number;
  /** Largest |h_i - mean of its two neighbours| along the edge row at the end, metres. */
  sawtooth: number;
}

export function runChannel(targetDepth: number, options: Options, bedKind: 'flat' | 'sloped' = 'flat', cellSize = 1): ChannelResult {
  const input = channel(cellSize, bedKind === 'sloped' ? (MANNING_N * MANNING_N * GRAVITY) / Math.cbrt(targetDepth) : 0);
  const solver = createSolver(input, options);
  const { W, H } = solver;
  const discharge = WIDTH * cellSize * targetDepth * Math.sqrt(GRAVITY * targetDepth);
  const edgeRow = (H - 2) * W;
  let failedAt: number | null = null;
  let failedRow: number | null = null;
  let largest = 0;
  let edgeDepth = 0;
  let sawtooth = 0;
  const lookAtEdge = (): void => {
    let sum = 0;
    let saw = 0;
    for (let i = 2; i < W - 2; i += 1) {
      const h = solver.h[edgeRow + i] as number;
      sum += h;
      if (i > 2 && i < W - 3) saw = Math.max(saw, Math.abs(h - 0.5 * ((solver.h[edgeRow + i - 1] as number) + (solver.h[edgeRow + i + 1] as number))));
    }
    edgeDepth = sum / (W - 4);
    sawtooth = saw;
  };
  while (solver.time < UNTIL * cellSize) {
    solver.step(discharge * Math.min(1, (solver.time + 0.5 * solver.dt) / (RAMP * cellSize)));
    const deepest = solver.counters.maxDepth.value;
    if (deepest > largest) largest = deepest;
    if (!(deepest <= 2 * options.depthCap)) {
      failedAt = solver.time;
      failedRow = H - 2 - solver.counters.maxDepth.j;
      break;
    }
    if (solver.steps % 50 === 0) lookAtEdge();
  }
  if (failedAt === null) lookAtEdge();
  return {
    targetDepth,
    failed: failedAt !== null,
    failedAtSeconds: failedAt,
    failedRowsFromEdge: failedRow,
    edgeDepth,
    edgeCourant: (Math.sqrt(GRAVITY * edgeDepth) * solver.dt) / cellSize,
    largestDepth: largest,
    sawtooth,
  };
}

const VARIANTS: Record<string, Partial<Options>> = {
  'experiment 008: critical, alpha 0.7': {},
  'critical, alpha 0.6': { alpha: 0.6 },
  'critical, alpha 0.55': { alpha: 0.55 },
  'critical-relaxed 0.5, alpha 0.7': { edgeRule: 'critical-relaxed', edgeRelax: 0.5 },
  'critical-relaxed 0.2, alpha 0.7': { edgeRule: 'critical-relaxed', edgeRelax: 0.2 },
  'critical-relaxed 0.1, alpha 0.7': { edgeRule: 'critical-relaxed', edgeRelax: 0.1 },
  // Tried and dropped (ADR-004): neither is a remedy.
  'critical-implicit, alpha 0.7': { edgeRule: 'critical-implicit' },
  'slope 0.005, alpha 0.7': { edgeRule: 'slope', edgeSlope: 0.005 },
};
const DEPTHS = [5, 6, 7, 7.25, 7.5, 7.75, 8, 8.5, 9, 9.25, 9.5, 9.75];

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const results: Record<string, Record<string, ChannelResult[]>> = {};
  for (const bedKind of ['flat', 'sloped'] as const) {
    results[bedKind] = {};
    for (const [name, overrides] of Object.entries(VARIANTS)) {
      const options = { ...EXPERIMENT_008, ...overrides };
      const rows = DEPTHS.map((depth) => runChannel(depth, options, bedKind));
      (results[bedKind] as Record<string, ChannelResult[]>)[name] = rows;
      console.log(`\n${bedKind} bed; ${name}`);
      for (const r of rows) {
        console.log(
          `  target ${r.targetDepth.toFixed(2)} m: ${r.failed ? `FAILED at ${(r.failedAtSeconds as number).toFixed(0)} s, ${r.failedRowsFromEdge} rows from the edge;` : 'held;'} ` +
            `edge ${r.edgeDepth.toFixed(3)} m (Courant ${r.edgeCourant.toFixed(3)}), largest ${r.largestDepth.toFixed(2)} m, sawtooth ${r.sawtooth.toExponential(1)} m`,
        );
      }
    }
  }
  const out = resolve(HERE, '..', 'results', 'instability-channel.json');
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(
    out,
    `${JSON.stringify(
      {
        what: 'experiment 009, task B.1: a made-up channel with a chosen depth at its outflow edge',
        // What made the run (D-058).
        madeBy: madeBy(null),
        widthCells: WIDTH,
        lengthCells: LENGTH,
        rampSeconds: RAMP,
        untilSeconds: UNTIL,
        failure: 'a depth over twice the cap the time step was computed from',
        depthCap: EXPERIMENT_008.depthCap,
        variants: VARIANTS,
        results,
      },
      null,
      1,
    )}\n`,
  );
}
