// Experiment 009, task B.1: the stability limit of one cell at a free-outflow
// edge, as a model of three numbers. It is the reasoning behind ADR-004, not a
// measurement.
//
// Write s = sqrt(g h) dt/dx, the Courant number of a gravity wave. Take a small
// disturbance of an edge cell's depth, h, that alternates from row to row along
// the edge and from the edge cell to its inner neighbour (the pattern measured
// on the site). Scale discharges by dt/dx. Then, for one step:
//
//   P' = P - A h                 the inner faces together: inertia, A = k s^2
//   o' = o + rho (d h - o)       the edge face: it moves a share rho of the way to
//                                critical flow, whose slope is d = 1.5 s
//   h' = h + P' - o'
//
// k counts the faces that answer: 4 from the two faces along the edge in a
// row-to-row sawtooth, and 2 from the one face inward when the neighbour moves
// the other way, 6 in all. An inner cell has 8 and no edge term. rho = 1 is
// experiment 008's rule. The cell is stable while no disturbance grows.
//
// Run from the repo root:
//   node experiments/009-flood-module/instability/edge-limit.ts
// Writes results/edge-limit.json.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** True when a disturbance of the model grows, tried from three starts over many steps. */
function grows(s: number, rho: number, k: number, edge: boolean): boolean {
  const A = k * s * s;
  const d = edge ? 1.5 * s : 0;
  for (const start of [[1, 0, 0], [0, 1, 0], [0.3, -0.7, 1]] as const) {
    let [P, o, h] = start as unknown as [number, number, number];
    const size0 = Math.hypot(P, o, h);
    for (let n = 0; n < 20000; n += 1) {
      const P1 = P - A * h;
      const o1 = o + rho * (d * h - o);
      const h1 = h + P1 - o1;
      P = P1;
      o = o1;
      h = h1;
      if (!Number.isFinite(h) || Math.hypot(P, o, h) > 1e6 * size0) return true;
    }
  }
  return false;
}

/** The largest s, to 0.0005, at which nothing grows. */
function limit(rho: number, k: number, edge: boolean): number {
  let last = 0;
  for (let s = 0.3; s < 1.0; s += 0.0005) {
    if (grows(s, rho, k, edge)) break;
    last = s;
  }
  return last;
}

const ALPHA = 0.7;
const CAP = 10;
const depthAt = (s: number): number => CAP * (s / ALPHA) ** 2;
const rows = [
  { what: 'an inner cell: 8 faces, no edge term', s: limit(1, 8, false) },
  { what: 'edge cell, experiment 008: critical flow of its own depth at once', s: limit(1, 6, true) },
  { what: 'edge cell, relaxed 0.5', s: limit(0.5, 6, true) },
  { what: 'edge cell, relaxed 0.2', s: limit(0.2, 6, true) },
  { what: 'edge cell, relaxed 0.1', s: limit(0.1, 6, true) },
].map((row) => ({ ...row, depthAtTheFixedStepM: depthAt(row.s) }));
for (const row of rows) console.log(`${row.what}: stable to s = ${row.s.toFixed(4)}, ${row.depthAtTheFixedStepM.toFixed(2)} m at alpha ${ALPHA} and a ${CAP} m cap`);

const out = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'results', 'edge-limit.json');
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify({ what: 'experiment 009, task B.1: the stability limit of an edge cell in a three-number model; reasoned, not measured', alpha: ALPHA, depthCapM: CAP, rows }, null, 1)}\n`);
