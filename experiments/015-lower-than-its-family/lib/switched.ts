// Experiment 015: the flood's reference step, copied, with switches.
//
// This is modules/flood/reference.ts written again in the experiment, so that a
// candidate cause can be switched on without touching the engine (the brief of
// step 3 session 6, task B; direction's ruling 1 at the go-ahead). With every
// switch at its default it does the reference's arithmetic in the reference's
// order, and is equal to it to the last bit: node/run.test.ts shows that once,
// on tests 4 and 5, before any candidate is run.
//
// A switch is a diagnostic. Nothing here is proposed for the engine by being
// here. Where a switch follows the published runs of LISFLOOD-FP 8.0, the form
// was read in that program's source (GPL-2.0, Zenodo record 4073011) and is
// written here as mathematics, in the lab's own code; the file and the lines
// are cited in REPORT.md, task A.
//
// It is not a `Simulation` of the kernel: it has what the experiment's runner
// needs and no more.

import { ALPHA, DRY_DEPTH_M, createLayout, createSourceRelease, sourceUnit, stabiliserFor, tableAt } from '../../../modules/flood/index';
import type { FloodDomain, FloodInputs, FloodStop, FloodVolumes, Layout, SourceRelease } from '../../../modules/flood/index';

export interface Switches {
  /** The stabiliser's weight at the stabiliser depth. The engine: 0.9. The published runs: 1, no stabiliser. */
  readonly theta0: number;
  /**
   * 'fixed': the engine's, from the depth cap, once a run.
   * 'following': alpha dx / sqrt(g h_max) before every step, h_max the largest
   * depth on the grid, and `maxStepS` at most; `maxStepS` while the grid is dry.
   */
  readonly timeStep: 'fixed' | 'following';
  /** The largest step of 'following', seconds. Null with 'fixed'. */
  readonly maxStepS: number | null;
  /**
   * The size of the discharge in the friction term of a face.
   * 'face': the face's own old discharge, |q| (the engine; Bates et al. 2010).
   * 'planar': sqrt(q^2 + p^2), p the mean of the old discharge of the other
   * component on the four faces around this one (the published program's default).
   */
  readonly friction: 'face' | 'planar';
  /** g, m/s^2. The engine: 9.81. The published program: 9.80655. */
  readonly gravity: number;
  /**
   * What a free outflow face does.
   * 'engine': the relaxed overfall to critical flow.
   * 'slope': the local inertial update with the size of the water surface slope
   * between the edge cell and its inner neighbour, always outward, friction by
   * the face's own old discharge (the published program's free edge with no slope given).
   */
  readonly edgeRule: 'engine' | 'slope';
  /** When in the step an inflow's table is read: its middle (the engine) or its start (the published program). */
  readonly inflowRead: 'middle' | 'start';
  /** 'units': released in whole units Float32 can add (the engine). 'exact': the amount of the step as it is. */
  readonly inflowRelease: 'units' | 'exact';
  /**
   * 'engine': the donor limit on a face, then a cell's outgoing faces scaled to what it holds.
   * 'published': no donor limit; a cell of more than the dry depth whose net change in the
   * step would take it under zero has its outgoing faces scaled by depth / (-net change),
   * cell after cell in place (the published program's dry check).
   */
  readonly limits: 'engine' | 'published';
  /** With limits 'published': whether what an inflow adds counts in the net change (an edge inflow is a face there; a point source is not). */
  readonly inflowInDryCheck: boolean;
  /**
   * Which faces are computed at all.
   * 'engine': every face with water in either cell.
   * 'published': only a face with more than the dry depth in either cell.
   */
  readonly wetFace: 'engine' | 'published';
}

/** The engine: every switch at its default. */
export const ENGINE: Switches = {
  theta0: 0.9,
  timeStep: 'fixed',
  maxStepS: null,
  friction: 'face',
  gravity: 9.81,
  edgeRule: 'engine',
  inflowRead: 'middle',
  inflowRelease: 'units',
  limits: 'engine',
  inflowInDryCheck: false,
  wetFace: 'engine',
};

export function requireSwitches(s: Switches): void {
  if (!(s.theta0 > 0 && s.theta0 <= 1)) throw new Error('experiment 015: theta0 is over 0, up to 1');
  if (s.timeStep === 'following' && !(s.maxStepS !== null && s.maxStepS > 0)) throw new Error('experiment 015: a following step needs maxStepS');
  if (s.timeStep === 'fixed' && s.maxStepS !== null) throw new Error('experiment 015: maxStepS is for a following step');
  if (!(s.gravity > 9 && s.gravity < 10)) throw new Error('experiment 015: gravity is in m/s^2');
}

export interface SwitchedCounters {
  donorHits: number;
  cellsScaled: number;
  clamps: number;
  maxDepth: { value: number; i: number; j: number };
}

export interface SwitchedFlood {
  readonly state: { readonly W: number; readonly H: number; readonly bed: Float32Array; readonly h: Float64Array; readonly qx: Float64Array; readonly qy: Float64Array };
  readonly counters: SwitchedCounters;
  readonly stopped: FloodStop | null;
  readonly steps: number;
  readonly time: number;
  /** The step the next call of `step` takes, seconds. */
  readonly nextStep: number;
  readonly numbers: { readonly theta: number; readonly edgeRelax: number; readonly smallestStepS: number; readonly largestStepS: number };
  readonly layout: Layout;
  volumes(): FloodVolumes;
  /** One step, unless the run is stopped. */
  step(): void;
}

export function createSwitchedFlood(domain: FloodDomain, inputs: FloodInputs, switches: Switches): SwitchedFlood {
  requireSwitches(switches);
  const layout: Layout = createLayout(domain, inputs);
  const { W, H } = layout;
  const dx = layout.grid.cellSize;
  const area = dx * dx;
  const size = W * H;
  const g = switches.gravity;
  const planar = switches.friction === 'planar';
  const published = switches.limits === 'published';
  const wetOnly = switches.wetFace === 'published';
  const following = switches.timeStep === 'following';

  const h = new Float64Array(size);
  let qx: Float64Array = new Float64Array(size);
  let qy: Float64Array = new Float64Array(size);
  let qxNext: Float64Array = new Float64Array(size);
  let qyNext: Float64Array = new Float64Array(size);

  // The same expression as the engine's timeStepFor, with g as given.
  const fixedStep = (ALPHA * dx) / Math.sqrt(g * inputs.depthCap);
  let dt = following ? (switches.maxStepS as number) : fixedStep;
  let donorCap = dx / dt;
  const gn2 = g * inputs.manning * inputs.manning;
  const stabiliser = stabiliserFor(inputs.stabiliserDepth, inputs.depthCap, switches.theta0);
  const theta = stabiliser.theta;
  const mix = 0.5 * (1 - theta);
  const edgeRelax = stabiliser.edgeRelax;
  const unit = sourceUnit(inputs.depthCap);
  const exactRelease = (): SourceRelease => {
    let released = 0;
    return {
      take(amount: number): number {
        released += amount;
        return amount;
      },
      get released() {
        return released;
      },
      reset(): void {
        released = 0;
      },
    };
  };
  const release = (): SourceRelease => (switches.inflowRelease === 'exact' ? exactRelease() : createSourceRelease(unit));
  const rainRelease: SourceRelease = createSourceRelease(unit);
  const inflowReleases: SourceRelease[] = layout.inflows.map(() => release());

  let steps = 0;
  let time = 0;
  let clamped = 0;
  let stopped: FloodStop | null = null;
  let smallestStep = Number.POSITIVE_INFINITY;
  let largestStep = 0;
  const counters: SwitchedCounters = { donorHits: 0, cellsScaled: 0, clamps: 0, maxDepth: { value: 0, i: -1, j: -1 } };

  h.set(layout.depth);
  const gridCells = (W - 2) * (H - 2);
  const inflowVolume = (): number => inflowReleases.reduce((sum, r, k) => sum + r.released * (layout.inflows[k]?.cells ?? 0) * area, 0);
  const rainVolume = (): number => rainRelease.released * gridCells * area;

  // An inner face between cells k1 and k2, in the positive direction. `across`
  // is the mean of the other component on the four faces around this one, and
  // is read only with the planar friction.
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
    const sizeOfQ = planar ? Math.sqrt(qOld * qOld + across * across) : Math.abs(qOld);
    let q = (qStar - g * flowDepth * dt * slope) / (1 + (gn2 * dt * sizeOfQ) / Math.pow(flowDepth, 7 / 3));
    if (published) return q;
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

  // A free outflow face: what leaves edge cell k, as a positive number. `kInner`
  // is the cell next to k away from the edge.
  const outflow = (k: number, kInner: number, qOldOut: number): number => {
    const depth = h[k] as number;
    if (!(depth > DRY_DEPTH_M)) return 0;
    if (switches.edgeRule === 'slope') {
      const bed = layout.bed;
      const fall = (depth + (bed[k] as number) - (h[kInner] as number) - (bed[kInner] as number)) / dx;
      const q = (Math.abs(qOldOut) + Math.abs(g * dt * depth * fall)) / (1 + (gn2 * dt * Math.abs(qOldOut)) / Math.pow(depth, 7 / 3));
      return published ? q : Math.min(q, depth * donorCap);
    }
    const q = qOldOut + edgeRelax * (depth * Math.sqrt(g * depth) - qOldOut);
    return Math.min(Math.max(q, 0), depth * donorCap);
  };

  const step = (): void => {
    if (stopped !== null) return;
    const codes = layout.codes;
    counters.donorHits = 0;
    counters.cellsScaled = 0;
    counters.clamps = 0;

    if (following) {
      const deepest = counters.maxDepth.value;
      const limit = switches.maxStepS as number;
      dt = deepest > DRY_DEPTH_M ? Math.min(limit, (ALPHA * dx) / Math.sqrt(g * deepest)) : limit;
      donorCap = dx / dt;
    }
    if (dt < smallestStep) smallestStep = dt;
    if (dt > largestStep) largestStep = dt;

    // What is released in this step.
    const readAt = switches.inflowRead === 'start' ? time : time + dt / 2;
    const rain = inputs.rain === null ? 0 : rainRelease.take(tableAt(inputs.rain, readAt) * dt);
    const inflow = [0, 0, 0, 0, 0];
    layout.inflows.forEach((segment, k) => {
      const perCell = (tableAt(segment.discharge, readAt) * dt) / (segment.cells * area);
      inflow[k + 1] = (inflowReleases[k] as SourceRelease).take(perCell);
    });

    for (let j = 1; j < H; j += 1) {
      const row = j * W;
      for (let i = 1; i < W; i += 1) {
        const k = row + i;
        const here = h[k] as number;
        let x = 0;
        if (j < H - 1) {
          if (i === 1) {
            if (codes[k - 1] === 1 && here !== 0) x = -outflow(k, k + 1, -(qx[k] as number));
          } else if (i === W - 1) {
            if (codes[k] === 1 && (h[k - 1] as number) !== 0) x = outflow(k - 1, k - 2, qx[k] as number);
          } else if (wetOnly ? here > DRY_DEPTH_M || (h[k - 1] as number) > DRY_DEPTH_M : here !== 0 || (h[k - 1] as number) !== 0) {
            const across = planar ? ((qy[k - 1] as number) + (qy[k] as number) + (qy[k - 1 + W] as number) + (qy[k + W] as number)) / 4 : 0;
            x = inner(k - 1, k, qx[k] as number, qx[k - 1] as number, qx[k + 1] as number, across);
          }
        }
        let y = 0;
        if (i < W - 1) {
          if (j === 1) {
            if (codes[k - W] === 1 && here !== 0) y = -outflow(k, k + W, -(qy[k] as number));
          } else if (j === H - 1) {
            if (codes[k] === 1 && (h[k - W] as number) !== 0) y = outflow(k - W, k - 2 * W, qy[k] as number);
          } else if (wetOnly ? here > DRY_DEPTH_M || (h[k - W] as number) > DRY_DEPTH_M : here !== 0 || (h[k - W] as number) !== 0) {
            const across = planar ? ((qx[k - W] as number) + (qx[k - W + 1] as number) + (qx[k] as number) + (qx[k + 1] as number)) / 4 : 0;
            y = inner(k - W, k, qy[k] as number, qy[k - W] as number, qy[k + W] as number, across);
          }
        }
        qxNext[k] = x;
        qyNext[k] = y;
      }
    }

    const ratio = dt / dx;
    if (published) {
      // The published program's dry check, cell after cell, in place.
      for (let j = 1; j < H - 1; j += 1) {
        const row = j * W;
        for (let i = 1; i < W - 1; i += 1) {
          const k = row + i;
          const depth = h[k] as number;
          if (!(depth > DRY_DEPTH_M)) continue;
          const west = qxNext[k] as number;
          const east = qxNext[k + 1] as number;
          const north = qyNext[k] as number;
          const south = qyNext[k + W] as number;
          const change = ratio * (west - east + north - south) + (switches.inflowInDryCheck ? (inflow[codes[k] as number] as number) : 0);
          if (depth + change < 0) {
            const scale = -depth / change;
            if (west < 0) qxNext[k] = west * scale;
            if (east > 0) qxNext[k + 1] = east * scale;
            if (north < 0) qyNext[k] = north * scale;
            if (south > 0) qyNext[k + W] = south * scale;
            counters.cellsScaled += 1;
          }
        }
      }
    } else {
      // The engine's cell limit (ADR-004 amendment 1).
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
    }
    [qx, qxNext] = [qxNext, qx];
    [qy, qyNext] = [qyNext, qy];

    let maxDepth = 0;
    let maxI = -1;
    let maxJ = -1;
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
      }
    }
    counters.maxDepth = { value: maxDepth, i: maxI, j: maxJ };
    steps += 1;
    time += dt;
    if (!finite || !(maxDepth <= inputs.depthCap)) {
      stopped = { runId: 'experiment-015', steps, time, depth: finite ? maxDepth : Number.NaN, depthCap: inputs.depthCap };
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

  return {
    get state() {
      return { W, H, bed: layout.bed, h, qx, qy };
    },
    counters,
    get stopped() {
      return stopped;
    },
    get steps() {
      return steps;
    },
    get time() {
      return time;
    },
    get nextStep() {
      return dt;
    },
    get numbers() {
      return { theta, edgeRelax, smallestStepS: smallestStep, largestStepS: largestStep };
    },
    layout,
    volumes,
    step,
  };
}
