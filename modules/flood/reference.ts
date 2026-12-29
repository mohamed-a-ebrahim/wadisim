// The flood's reference solver: the scheme of scheme.ts in Float64, on the CPU.
// It runs in Node, with no renderer. It is slow and it is what the GPU solver is
// checked against (architecture 7.4).
//
// It is a `Simulation` (kernel/sim), like the GPU solver. Beyond the contract it
// gives its state in Float64 and counts what a step did, for the checks of the
// verification ladder.

import { createGridField } from '../../kernel/frame/index';
import { requireStepCount } from '../../kernel/sim/index';
import type { Reading, RunStamp, Simulation, StepReport } from '../../kernel/sim/index';
import {
  DRY_DEPTH_M,
  GRAVITY,
  THETA_0,
  createLayout,
  createSourceRelease,
  sourceUnit,
  stabiliserFor,
  tableAt,
  timeStepFor,
} from './scheme';
import type { FloodDomain, FloodInputs, FloodReadings, FloodStop, FloodVolumes, Layout, SourceRelease } from './scheme';

/** A value and the ring cell it was found at. */
export interface Extreme {
  value: number;
  i: number;
  j: number;
}

/** What the last step did. */
export interface StepCounters {
  /** Inner faces whose discharge the donor limit cut. */
  donorHits: number;
  /** Cells whose outgoing faces were scaled together to what the cell holds (ADR-004 amendment 1). */
  cellsScaled: number;
  /** Cells whose depth was clamped at zero. */
  clamps: number;
  /** The largest depth on a grid cell after the step. */
  maxDepth: Extreme;
  /** The largest change of depth of a grid cell in the step, as a positive number. */
  maxDepthChange: Extreme;
}

export interface ReferenceFlood extends Simulation<FloodInputs, FloodReadings> {
  /** Null while the run is valid. Once set, `advance` takes no more steps. */
  readonly stopped: FloodStop | null;
  /** The state in Float64, on the ring grid: index = j * W + i. The arrays are the solver's own; do not write to them. */
  readonly state: {
    readonly W: number;
    readonly H: number;
    readonly bed: Float32Array;
    readonly h: Float64Array;
    readonly qx: Float64Array;
    readonly qy: Float64Array;
  };
  readonly counters: StepCounters;
  /** The stabiliser's weight and the edge relaxation of this run (ADR-004 amendment 2), and the theta_0 they come from. */
  readonly numbers: { readonly theta0: number; readonly theta: number; readonly edgeRelax: number };
  /** The volume balance now, in Float64. The same numbers `read('volumes')` gives. */
  volumes(): FloodVolumes;
  readonly stamp: RunStamp;
}

/** What only the reference can be created with. */
export interface ReferenceOptions {
  /**
   * The stabiliser's weight at the stabiliser depth, in place of THETA_0. For a
   * reading of sensitivity only (D-057): it is not an input of a run, the GPU
   * solver has no such option, and a result made with it says so.
   */
  readonly theta0?: number;
}

let created = 0;

export function createReferenceFlood(domain: FloodDomain, firstInputs: FloodInputs, options: ReferenceOptions = {}): ReferenceFlood {
  const theta0 = options.theta0 ?? THETA_0;
  if (!(theta0 > 0 && theta0 <= 1)) throw new Error(`flood: theta_0 is a number over 0, up to 1, got ${String(theta0)}`);
  created += 1;
  const name = `flood-reference-${created}`;
  let run = 0;

  let inputs = firstInputs;
  let layout: Layout = createLayout(domain, inputs);
  const { W, H } = layout;
  const dx = layout.grid.cellSize;
  const area = dx * dx;
  const size = W * H;

  const h = new Float64Array(size);
  // What is kept of every grid cell when the run has an arrival depth (ADR-011):
  // the largest depth, and the time of arrival, -1 until then. Float64.
  const cellsOfGrid = layout.grid.nx * layout.grid.ny;
  let largest: Float64Array | null = null;
  let arrival: Float64Array | null = null;
  let arrivalDepth: number | null = null;
  const startAccumulation = (): void => {
    arrivalDepth = inputs.arrivalDepth ?? null;
    largest = arrivalDepth === null ? null : new Float64Array(cellsOfGrid);
    arrival = arrivalDepth === null ? null : new Float64Array(cellsOfGrid).fill(-1);
  };
  let qx: Float64Array = new Float64Array(size);
  let qy: Float64Array = new Float64Array(size);
  let qxNext: Float64Array = new Float64Array(size);
  let qyNext: Float64Array = new Float64Array(size);

  let dt = 0;
  let donorCap = 0;
  let gn2 = 0;
  let theta = theta0;
  let mix = 0.5 * (1 - theta0);
  let edgeRelax = 0;
  let rainRelease: SourceRelease = createSourceRelease(1);
  let inflowReleases: SourceRelease[] = [];
  // Volumes that came in before the inputs last changed, in cubic metres.
  let inflowBefore = 0;
  let rainBefore = 0;

  let steps = 0;
  let time = 0;
  let clamped = 0;
  let stopped: FloodStop | null = null;
  const counters: StepCounters = {
    donorHits: 0,
    cellsScaled: 0,
    clamps: 0,
    maxDepth: { value: 0, i: -1, j: -1 },
    maxDepthChange: { value: 0, i: -1, j: -1 },
  };

  const gridCells = (W - 2) * (H - 2);
  const inflowVolume = (): number =>
    inflowBefore + inflowReleases.reduce((sum, release, k) => sum + release.released * (layout.inflows[k]?.cells ?? 0) * area, 0);
  const rainVolume = (): number => rainBefore + rainRelease.released * gridCells * area;

  const applyInputs = (): void => {
    dt = timeStepFor(dx, inputs.depthCap);
    donorCap = dx / dt;
    gn2 = GRAVITY * inputs.manning * inputs.manning;
    // Once a run (ADR-004 amendment 2).
    const stabiliser = stabiliserFor(inputs.stabiliserDepth, inputs.depthCap, theta0);
    theta = stabiliser.theta;
    mix = 0.5 * (1 - theta);
    edgeRelax = stabiliser.edgeRelax;
    const unit = sourceUnit(inputs.depthCap);
    rainRelease = createSourceRelease(unit);
    inflowReleases = layout.inflows.map(() => createSourceRelease(unit));
  };
  applyInputs();

  const start = (): void => {
    h.set(layout.depth);
    qx.fill(0);
    qy.fill(0);
    steps = 0;
    time = 0;
    clamped = 0;
    inflowBefore = 0;
    rainBefore = 0;
    rainRelease.reset();
    for (const release of inflowReleases) release.reset();
    stopped = null;
    counters.donorHits = 0;
    counters.cellsScaled = 0;
    counters.clamps = 0;
    counters.maxDepth = { value: 0, i: -1, j: -1 };
    counters.maxDepthChange = { value: 0, i: -1, j: -1 };
    startAccumulation();
  };
  start();

  /** After a step: the largest depth and the arrival of every grid cell. */
  const accumulate = (): void => {
    if (largest === null || arrival === null || arrivalDepth === null) return;
    const { nx, ny } = layout.grid;
    for (let r = 0; r < ny; r += 1) {
      const row = (r + 1) * W + 1;
      for (let c = 0; c < nx; c += 1) {
        const d = h[row + c] as number;
        const k = r * nx + c;
        if (d > (largest[k] as number)) largest[k] = d;
        if ((arrival[k] as number) < 0 && d >= arrivalDepth) arrival[k] = time;
      }
    }
  };

  const stamp = (): RunStamp => ({ runId: `${name}-${run}`, steps, time });

  // An inner face between cells k1 and k2, in the positive direction. `across`
  // is the mean of the other component's old discharge on the four faces
  // round this one (ADR-004 amendment 4).
  const inner = (k1: number, k2: number, qOld: number, qBefore: number, qAfter: number, across: number): number => {
    const bed = layout.bed;
    const h1 = h[k1] as number;
    const h2 = h[k2] as number;
    const z1 = bed[k1] as number;
    const z2 = bed[k2] as number;
    const eta1 = h1 + z1;
    const eta2 = h2 + z2;
    const flowDepth = Math.max(eta1, eta2) - Math.max(z1, z2);
    if (!(flowDepth > DRY_DEPTH_M)) return 0;
    const slope = (eta2 - eta1) / dx;
    const qStar = theta * qOld + mix * (qBefore + qAfter);
    // The friction takes the size of the discharge in two dimensions.
    const sizeOfQ = Math.sqrt(qOld * qOld + across * across);
    let q = (qStar - GRAVITY * flowDepth * dt * slope) / (1 + (gn2 * dt * sizeOfQ) / Math.pow(flowDepth, 7 / 3));
    // One face takes at most what the cell it draws from holds.
    if (q > 0) {
      const most = h1 * donorCap;
      if (q > most) {
        q = most;
        counters.donorHits += 1;
      }
    } else {
      const most = -h2 * donorCap;
      if (q < most) {
        q = most;
        counters.donorHits += 1;
      }
    }
    return q;
  };

  // A free outflow face: what leaves edge cell k, as a positive number.
  const outflow = (k: number, qOldOut: number): number => {
    const depth = h[k] as number;
    if (!(depth > DRY_DEPTH_M)) return 0;
    const q = qOldOut + edgeRelax * (depth * Math.sqrt(GRAVITY * depth) - qOldOut);
    return Math.min(Math.max(q, 0), depth * donorCap);
  };

  const step = (): void => {
    const codes = layout.codes;
    counters.donorHits = 0;
    counters.cellsScaled = 0;
    counters.clamps = 0;

    // What is released in this step, read at its middle.
    const middle = time + dt / 2;
    const rain = inputs.rain === null ? 0 : rainRelease.take(tableAt(inputs.rain, middle) * dt);
    const inflow = [0, 0, 0, 0, 0];
    layout.inflows.forEach((segment, k) => {
      const perCell = (tableAt(segment.discharge, middle) * dt) / (segment.cells * area);
      inflow[k + 1] = (inflowReleases[k] as SourceRelease).take(perCell);
    });

    // The discharge of every face. A face between two cells with no water at all
    // is zero without the arithmetic: the result is the same.
    for (let j = 1; j < H; j += 1) {
      const row = j * W;
      for (let i = 1; i < W; i += 1) {
        const k = row + i;
        const here = h[k] as number;
        let x = 0;
        if (j < H - 1) {
          if (i === 1) {
            if (codes[k - 1] === 1 && here !== 0) x = -outflow(k, -(qx[k] as number));
          } else if (i === W - 1) {
            if (codes[k] === 1 && (h[k - 1] as number) !== 0) x = outflow(k - 1, qx[k] as number);
          } else if (here !== 0 || (h[k - 1] as number) !== 0) {
            const across = ((qy[k - 1] as number) + (qy[k] as number) + (qy[k - 1 + W] as number) + (qy[k + W] as number)) / 4;
            x = inner(k - 1, k, qx[k] as number, qx[k - 1] as number, qx[k + 1] as number, across);
          }
        }
        let y = 0;
        if (i < W - 1) {
          if (j === 1) {
            if (codes[k - W] === 1 && here !== 0) y = -outflow(k, -(qy[k] as number));
          } else if (j === H - 1) {
            if (codes[k] === 1 && (h[k - W] as number) !== 0) y = outflow(k - W, qy[k] as number);
          } else if (here !== 0 || (h[k - W] as number) !== 0) {
            const across = ((qx[k - W] as number) + (qx[k - W + 1] as number) + (qx[k] as number) + (qx[k + 1] as number)) / 4;
            y = inner(k - W, k, qy[k] as number, qy[k - W] as number, qy[k + W] as number, across);
          }
        }
        qxNext[k] = x;
        qyNext[k] = y;
      }
    }

    // A cell's outgoing faces together take at most what the cell holds
    // (ADR-004 amendment 1). The donor limit above looks at one face at a time;
    // a cell that loses through two or more faces could still give more than it
    // has. Every face has one donor cell, so scaling in place is the same as
    // scaling all cells at once. An edge's outflow face is one of the faces.
    for (let j = 1; j < H - 1; j += 1) {
      const row = j * W;
      for (let i = 1; i < W - 1; i += 1) {
        const k = row + i;
        const depth = h[k] as number;
        if (depth === 0) continue;
        const west = qxNext[k] as number;
        const east = qxNext[k + 1] as number;
        const north = qyNext[k] as number;
        const south = qyNext[k + W] as number;
        const out = Math.max(-west, 0) + Math.max(east, 0) + Math.max(-north, 0) + Math.max(south, 0);
        const most = depth * donorCap;
        if (out > most) {
          const scale = most / out;
          if (west < 0) qxNext[k] = west * scale;
          if (east > 0) qxNext[k + 1] = east * scale;
          if (north < 0) qyNext[k] = north * scale;
          if (south > 0) qyNext[k + W] = south * scale;
          counters.cellsScaled += 1;
        }
      }
    }
    [qx, qxNext] = [qxNext, qx];
    [qy, qyNext] = [qyNext, qy];

    // The depth of every cell. A ring cell keeps what its edge face let out.
    const ratio = dt / dx;
    let maxDepth = 0;
    let maxI = -1;
    let maxJ = -1;
    let maxChange = 0;
    let changeI = -1;
    let changeJ = -1;
    let finite = true;
    for (let j = 0; j < H; j += 1) {
      const row = j * W;
      const ringRow = j === 0 || j === H - 1;
      for (let i = 0; i < W; i += 1) {
        const k = row + i;
        const qEast = i < W - 1 ? (qx[k + 1] as number) : 0;
        const qSouth = j < H - 1 ? (qy[k + W] as number) : 0;
        const before = h[k] as number;
        const moved = ratio * ((qx[k] as number) - qEast + (qy[k] as number) - qSouth);
        if (ringRow || i === 0 || i === W - 1) {
          h[k] = before + moved;
          continue;
        }
        let next = before + moved + rain + (inflow[codes[k] as number] as number);
        if (next < 0) {
          clamped += -next * area;
          counters.clamps += 1;
          next = 0;
        } else if (next !== next) {
          finite = false;
        }
        h[k] = next;
        if (next > maxDepth) {
          maxDepth = next;
          maxI = i;
          maxJ = j;
        }
        const change = Math.abs(next - before);
        if (change > maxChange) {
          maxChange = change;
          changeI = i;
          changeJ = j;
        }
      }
    }
    counters.maxDepth = { value: maxDepth, i: maxI, j: maxJ };
    counters.maxDepthChange = { value: maxChange, i: changeI, j: changeJ };
    steps += 1;
    time += dt;
    accumulate();
    // The guard: a run that passes its cap is stopped.
    if (!finite || !(maxDepth <= inputs.depthCap)) {
      stopped = { ...stamp(), depth: finite ? maxDepth : Number.NaN, depthCap: inputs.depthCap };
    }
  };

  const volumes = (): FloodVolumes => {
    let stored = 0;
    let out = 0;
    for (let j = 0; j < H; j += 1) {
      const ringRow = j === 0 || j === H - 1;
      for (let i = 0; i < W; i += 1) {
        const d = h[j * W + i] as number;
        if (ringRow || i === 0 || i === W - 1) out += d;
        else stored += d;
      }
    }
    stored *= area;
    out *= area;
    const inflow = inflowVolume();
    const rain = rainVolume();
    return { inflow, rain, stored, out, clamped, balance: stored + out - inflow - rain };
  };

  const valueOf = (what: keyof FloodReadings): FloodReadings[keyof FloodReadings] => {
    if (what === 'depth') {
      const { nx, ny } = layout.grid;
      const values = new Float32Array(nx * ny);
      for (let r = 0; r < ny; r += 1) {
        for (let c = 0; c < nx; c += 1) values[r * nx + c] = h[(r + 1) * W + (c + 1)] as number;
      }
      return createGridField(layout.grid, values);
    }
    if (what === 'discharge') return { width: W, height: H, qx: Float32Array.from(qx), qy: Float32Array.from(qy) };
    if (what === 'volumes') return volumes();
    if (what === 'reached') {
      if (largest === null || arrival === null || arrivalDepth === null) throw new Error('flood: this run has no arrival depth, so nothing is kept for `reached` (FloodInputs.arrivalDepth)');
      return { arrivalDepth, largest: createGridField(layout.grid, Float32Array.from(largest)), arrival: createGridField(layout.grid, Float32Array.from(arrival)) };
    }
    return counters.maxDepth.value;
  };

  return {
    get runId() {
      return `${name}-${run}`;
    },
    get nextStep() {
      return dt;
    },
    get stopped() {
      return stopped;
    },
    get stamp() {
      return stamp();
    },
    get state() {
      return { W, H, bed: layout.bed, h, qx, qy };
    },
    counters,
    get numbers() {
      return { theta0, theta, edgeRelax };
    },
    volumes,

    setInputs(next: FloodInputs): void {
      const nextLayout = createLayout(domain, next);
      inflowBefore = inflowVolume();
      rainBefore = rainVolume();
      const keep = (next.arrivalDepth ?? null) === arrivalDepth;
      inputs = next;
      layout = nextLayout;
      applyInputs();
      // The accumulation goes on with the state, unless the arrival depth changed: then it starts again here.
      if (!keep) startAccumulation();
      run += 1;
    },

    advance(count: number): StepReport {
      requireStepCount(count);
      const from = time;
      let taken = 0;
      while (taken < count && stopped === null) {
        step();
        taken += 1;
      }
      return { ...stamp(), stepsTaken: taken, advanced: time - from };
    },

    read<K extends keyof FloodReadings>(what: K): Promise<Reading<FloodReadings[K]>> {
      try {
        return Promise.resolve({ stamp: stamp(), value: valueOf(what) as FloodReadings[K] });
      } catch (error) {
        return Promise.reject(error);
      }
    },

    reset(): void {
      start();
      run += 1;
    },

    dispose(): void {},
  };
}
