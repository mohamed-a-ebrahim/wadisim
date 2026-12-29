// Experiment 009, task B.4: where a volume balance kept in Float32 goes wrong,
// and what keeping every depth a multiple of one quantum does about it. Plain
// arithmetic, with Float32 emulated by Math.fround. It is not a solver and it
// runs nothing of the verification ladder.
//
// Run from the repo root:
//   node experiments/009-flood-module/instability/float32-balance.ts
// Writes results/float32-balance.json.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const f = Math.fround;
/** The quantum ADR-004 proposes: 2^-19 m, 1.9 micrometres. Exact in Float32 for depths under 32 m. */
const QUANTUM = 2 ** -19;
const quantise = (x: number): number => Math.floor(x / QUANTUM + 0.5) * QUANTUM;
const DT = 0.0706746288284613;

const record: Record<string, unknown> = { quantumM: QUANTUM, timeStepS: DT };
const percent = (got: number, wanted: number): number => (100 * (got - wanted)) / wanted;

// 1. Rain on still water. Each step adds R dt to a depth held in Float32.
{
  const rows = [];
  for (const mmPerHour of [1, 10, 50]) {
    for (const depth of [0.05, 0.5, 2, 8]) {
      const perStep = (mmPerHour / 1000 / 3600) * DT;
      const steps = Math.round(3600 / DT);
      // As experiment 008 would: the increment is a Float32 uniform, the sum is Float32.
      let naive = f(depth);
      for (let s = 0; s < steps; s += 1) naive = f(naive + f(perStep));
      // As proposed: the rain is kept in Float64 on the CPU and released in whole quanta.
      let held = f(quantise(depth));
      const start = held;
      let pending = 0;
      let released = 0;
      for (let s = 0; s < steps; s += 1) {
        pending += perStep;
        const quanta = Math.floor(pending / QUANTUM);
        if (quanta > 0) {
          const release = quanta * QUANTUM;
          pending -= release;
          released += release;
          held = f(held + f(release));
        }
      }
      rows.push({
        mmPerHour,
        depthM: depth,
        rainInOneHourM: perStep * steps,
        naiveErrorPercent: percent(naive - f(depth), perStep * steps),
        // Against what was released: the rest is still pending on the CPU, and is known.
        quantisedErrorM: held - start - released,
        stillPendingM: pending,
      });
    }
  }
  record.rainOnStillWater = rows;
  console.log('1. rain for one hour on still water, depth in Float32: error of the rain that arrived');
  for (const r of rows) console.log(`   ${String(r.mmPerHour).padStart(2)} mm/h on ${r.depthM} m: per-step add ${r.naiveErrorPercent.toFixed(2)} %; in quanta ${r.quantisedErrorM} m`);
}

// 2. A steady trickle from a shallow cell into a deep one. The same number leaves
// one cell and enters the other; in Float32 the two additions round differently.
{
  const rows = [];
  for (const q of [2e-5, 2e-4, 2e-3]) {
    for (const deep of [0.5, 4, 9]) {
      const transfer = q * DT; // dx = 1
      const steps = 20000;
      let a = f(1);
      let b = f(deep);
      for (let s = 0; s < steps; s += 1) {
        a = f(a - f(transfer));
        b = f(b + f(transfer));
      }
      const naive = a + b - (f(1) + f(deep));
      let qa = f(quantise(1));
      let qb = f(quantise(deep));
      const before = qa + qb;
      for (let s = 0; s < steps; s += 1) {
        const t = f(quantise(transfer));
        qa = f(qa - t);
        qb = f(qb + t);
      }
      rows.push({ dischargeM2S: q, deepCellM: deep, movedM: transfer * steps, naiveVolumeMadeM: naive, naivePercentOfMoved: (100 * naive) / (transfer * steps), quantisedVolumeMadeM: qa + qb - before, quantisedMovedM: f(quantise(transfer)) * steps });
    }
  }
  record.trickleIntoDeepWater = rows;
  console.log('2. a steady trickle for 20,000 steps from a 1 m cell into a deeper one: water made or lost');
  for (const r of rows) {
    console.log(`   q ${r.dischargeM2S} m2/s into ${r.deepCellM} m: plain ${r.naivePercentOfMoved.toFixed(3)} % of what moved; in quanta ${r.quantisedVolumeMadeM} m (moved ${(100 * r.quantisedMovedM / r.movedM).toFixed(1)} % of the exact amount)`);
  }
}

// 3. The volume that left, summed in the ring cell. Experiment 008: one Float32
// sum for the whole run. Proposed: two words, a count of whole units and the
// rest, both exact.
{
  const UNIT = 16; // metres of depth in one count of the high word
  const rows = [];
  for (const steps of [150000, 1000000, 4600000]) {
    let naive = f(0);
    let low = f(0);
    let high = f(0);
    let exact = 0;
    let exactQuantised = 0;
    for (let s = 0; s < steps; s += 1) {
      // About 65 m2/s through a 1 m face, wobbling, as at the outflow edge of the 3,200 m3/s run.
      const out = (65 + 3 * Math.sin(s * 0.013)) * DT;
      exact += out;
      naive = f(naive + f(out));
      const t = f(quantise(out));
      exactQuantised += t;
      low = f(low + t);
      const carry = Math.floor(low / UNIT);
      low = f(low - carry * UNIT);
      high = f(high + carry);
    }
    rows.push({ steps, simulatedSeconds: steps * DT, naiveErrorPercent: percent(naive, exact), twoWordErrorM: high * UNIT + low - exactQuantised });
  }
  record.outflowSum = rows;
  console.log('3. the volume that left through one edge face, summed on the GPU');
  for (const r of rows) console.log(`   ${r.steps} steps (${Math.round(r.simulatedSeconds)} s): one Float32 sum ${r.naiveErrorPercent.toFixed(4)} %; two exact words ${r.twoWordErrorM} m`);
}

const out = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'results', 'float32-balance.json');
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify({ what: 'experiment 009, task B.4: Float32 arithmetic of a volume balance, emulated with Math.fround; not a solver, not a GPU', ...record }, null, 1)}\n`);
