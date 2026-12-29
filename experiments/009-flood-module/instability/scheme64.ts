// Experiment 009, task B.1: the scheme of experiment 008 in Float64, written to
// find the instability at 3,300 m3/s. It is the same arithmetic as
// experiments/008-flood-feasibility/src/reference.ts, expression for expression
// (equal.test.ts compares the two bit for bit), with three things added:
//
//   - it skips what is exactly zero, so a million cells run in Node in reasonable time;
//   - it counts and locates what the scheme does (donor limit, clamp, speed, Froude);
//   - it has switches for the remedies ADR-004 weighs. With every switch at its
//     default it is experiment 008's scheme.
//
// Self-contained and free of syntax Node cannot strip, so `node run.ts` runs it.
// Layout, as in experiment 008: the site's nx by ny cells get a ring of one cell,
// W = nx + 2 by H = ny + 2; index = j * W + i; qx(i, j) is the discharge through
// the west face of cell (i, j), positive eastward; qy(i, j) through its north
// face, positive southward. What leaves through an edge face is added to the ring.

export const GRAVITY = 9.81;
export const MANNING_N = 0.035;
export const DRY_DEPTH_M = 1e-3;
export const BLOCKED_BED_M = 1e4;

export interface Case {
  readonly nx: number;
  readonly ny: number;
  readonly cellSize: number;
  /** Bed per site cell, row-major, row 0 north. */
  readonly bed: Float32Array;
  /** 1 where the cell is blocked. */
  readonly blocked: Uint8Array;
  /** First and last site column of the inflow cells on the north row; -1 for none. */
  readonly inflowCol0: number;
  readonly inflowCol1: number;
  /** A still level to start from, or null for a dry start. */
  readonly initialLevel: number | null;
}

/** How an edge face lets water out. */
export type EdgeRule =
  /** Experiment 008: critical flow of the edge cell's own depth, q = h sqrt(g h). */
  | 'critical'
  /**
   * Critical flow of the depth the edge cell has after the outflow, not before:
   * q = h c / (1 + 1.5 c dt/dx), c = sqrt(g h). The linearised implicit form.
   */
  | 'critical-implicit'
  /** The face's discharge moves a share `edgeRelax` of the way to critical flow each step. */
  | 'critical-relaxed'
  /** The edge face is an inner face whose outer cell has the edge cell's bed and no water. */
  | 'drop'
  /** Uniform flow of the edge cell's depth on a given slope (LISFLOOD-FP's free boundary). */
  | 'slope'
  /**
   * Added in experiment 011 (step 3 session 3, task B.4): the face's discharge
   * moves a share `edgeRelax` of the way, each step, to the uniform flow of the
   * edge cell's depth on the slope `edgeSlope`, by Manning's formula:
   * q_n = h^(5/3) sqrt(S) / n. Relaxed as 'critical-relaxed' is.
   */
  | 'normal-relaxed';

export interface Options {
  /** True: the weighting of de Almeida et al. 2012. */
  readonly stabilised: boolean;
  readonly theta: number;
  /** The Courant number of the time step. */
  readonly alpha: number;
  /** The depth the fixed time step is computed from. */
  readonly depthCap: number;
  /** True: the time step follows the largest depth on the grid, and depthCap only bounds it from above. */
  readonly adaptive: boolean;
  /** A face takes at most this share of what its donor cell holds; Infinity turns the limit off. */
  readonly donorShare: number;
  /**
   * The donor limit of experiment 008 looks at one face at a time. True: the
   * outgoing faces of a cell are scaled together so that they take at most what
   * the cell holds (after the per-face limit).
   */
  readonly cellLimit: boolean;
  /** A face's discharge is capped at this Froude number of its flow depth; null for no cap. */
  readonly froudeLimit: number | null;
  readonly edgeRule: EdgeRule;
  /** The slope of the 'slope' edge rule. */
  readonly edgeSlope: number;
  /** The share of the 'critical-relaxed' and 'normal-relaxed' edge rules, from 0 to 1; 1 is 'critical'. */
  readonly edgeRelax: number;
  /** Manning's n, one number for the grid. Added in experiment 011; experiment 008's is MANNING_N. */
  readonly manning: number;
}

export const EXPERIMENT_008: Options = {
  stabilised: true,
  theta: 0.9,
  alpha: 0.7,
  depthCap: 10,
  adaptive: false,
  donorShare: 1,
  cellLimit: false,
  froudeLimit: null,
  edgeRule: 'critical',
  edgeSlope: 0,
  edgeRelax: 1,
  manning: MANNING_N,
};

export interface Extreme {
  value: number;
  i: number;
  j: number;
}

/** What one step did, cheap enough to keep for every step. */
export interface StepCounters {
  /** Inner faces whose discharge the donor limit cut. */
  donorHits: number;
  /** Faces the Froude cap cut. */
  froudeHits: number;
  /** Cells the per-cell limit scaled. */
  cellLimitHits: number;
  /** Cells whose depth was clamped at zero, and the depth that added, summed. */
  clamps: number;
  clampedDepth: number;
  /** The largest depth on a site cell after the step. */
  maxDepth: Extreme;
  /** The largest change of depth of a site cell in the step. */
  maxDepthChange: Extreme;
  finite: boolean;
}

export interface Diagnosis {
  storedM3: number;
  outM3: number;
  wetCells: number;
  maxDepth: Extreme;
  /** Largest |q| / flow depth over inner faces, metres per second. */
  maxSpeed: Extreme & { face: 'x' | 'y'; flowDepth: number; q: number };
  /** Largest Froude number |u| / sqrt(g flow depth) over inner faces with at least 5 cm of flow depth. */
  maxFroude: Extreme & { face: 'x' | 'y'; flowDepth: number; q: number };
  /** Largest (|u| + sqrt(g h)) dt / dx over inner faces: over 1, a wave crosses more than a cell in a step. */
  maxCourant: Extreme & { face: 'x' | 'y' };
  /** Inner faces with a Froude number over 1, at 5 cm or more. */
  supercriticalFaces: number;
}

export interface Solver {
  readonly W: number;
  readonly H: number;
  readonly dx: number;
  readonly bed: Float64Array;
  readonly h: Float64Array;
  qx: Float64Array;
  qy: Float64Array;
  /** The time step of the last step taken (the fixed one before any step). */
  dt: number;
  steps: number;
  /** Simulated seconds. */
  time: number;
  /** Volume that came in through the inflow, cubic metres. */
  volumeIn: number;
  /** Volume the clamp at zero added, cubic metres. */
  clampedVolume: number;
  readonly counters: StepCounters;
  /** One step with the given inflow in cubic metres per second. */
  step(discharge: number): void;
  diagnose(): Diagnosis;
}

const noExtreme = (): Extreme => ({ value: 0, i: -1, j: -1 });

export function createSolver(input: Case, options: Options): Solver {
  const { nx, ny } = input;
  const W = nx + 2;
  const H = ny + 2;
  const dx = input.cellSize;
  const bed = new Float64Array(W * H);
  const h = new Float64Array(W * H);
  for (let r = 0; r < ny; r += 1) {
    for (let c = 0; c < nx; c += 1) {
      const k = (r + 1) * W + (c + 1);
      const z = input.bed[r * nx + c] as number;
      if (input.blocked[r * nx + c] === 1) bed[k] = BLOCKED_BED_M;
      else {
        bed[k] = z;
        if (input.initialLevel !== null) h[k] = Math.max(input.initialLevel - z, 0);
      }
    }
  }
  const inflowI0 = input.inflowCol0 >= 0 ? input.inflowCol0 + 1 : -1;
  const inflowI1 = input.inflowCol1 >= 0 ? input.inflowCol1 + 1 : -1;
  const inflowCells = inflowI0 >= 0 ? inflowI1 - inflowI0 + 1 : 0;

  const fixedDt = (options.alpha * dx) / Math.sqrt(GRAVITY * options.depthCap);
  const n2 = options.manning * options.manning;
  const { stabilised, theta, froudeLimit, edgeRule, edgeSlope, edgeRelax } = options;

  let qxNext: Float64Array = new Float64Array(W * H);
  let qyNext: Float64Array = new Float64Array(W * H);
  const counters: StepCounters = {
    donorHits: 0,
    froudeHits: 0,
    cellLimitHits: 0,
    clamps: 0,
    clampedDepth: 0,
    maxDepth: noExtreme(),
    maxDepthChange: noExtreme(),
    finite: true,
  };

  const solver: Solver = {
    W,
    H,
    dx,
    bed,
    h,
    qx: new Float64Array(W * H),
    qy: new Float64Array(W * H),
    dt: fixedDt,
    steps: 0,
    time: 0,
    volumeIn: 0,
    clampedVolume: 0,
    counters,
    step,
    diagnose,
  };

  let dt = fixedDt;
  let donorCap = (options.donorShare * dx) / dt;

  // An inner face between cells k1 and k2, in the positive direction.
  function inner(k1: number, k2: number, qOld: number, qBefore: number, qAfter: number): number {
    const h1 = h[k1] as number;
    const h2 = h[k2] as number;
    const z1 = bed[k1] as number;
    const z2 = bed[k2] as number;
    const eta1 = h1 + z1;
    const eta2 = h2 + z2;
    const flowDepth = Math.max(eta1, eta2) - Math.max(z1, z2);
    if (!(flowDepth > DRY_DEPTH_M)) return 0;
    const slope = (eta2 - eta1) / dx;
    const qStar = stabilised ? theta * qOld + 0.5 * (1 - theta) * (qBefore + qAfter) : qOld;
    let q = (qStar - GRAVITY * flowDepth * dt * slope) / (1 + (GRAVITY * dt * n2 * Math.abs(qOld)) / Math.pow(flowDepth, 7 / 3));
    if (froudeLimit !== null) {
      const cap = froudeLimit * flowDepth * Math.sqrt(GRAVITY * flowDepth);
      if (q > cap) {
        q = cap;
        counters.froudeHits += 1;
      } else if (q < -cap) {
        q = -cap;
        counters.froudeHits += 1;
      }
    }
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
  }

  // An edge face: what leaves the edge cell k, as a positive number.
  function edge(k: number, qOldOut: number): number {
    const depth = h[k] as number;
    if (!(depth > DRY_DEPTH_M)) return 0;
    if (edgeRule === 'critical') return Math.min(depth * Math.sqrt(GRAVITY * depth), depth * donorCap);
    if (edgeRule === 'critical-implicit') {
      const c = Math.sqrt(GRAVITY * depth);
      return Math.min((depth * c) / (1 + (1.5 * c * dt) / dx), depth * donorCap);
    }
    if (edgeRule === 'critical-relaxed') {
      const q = qOldOut + edgeRelax * (depth * Math.sqrt(GRAVITY * depth) - qOldOut);
      return Math.min(Math.max(q, 0), depth * donorCap);
    }
    if (edgeRule === 'normal-relaxed') {
      const normal = (Math.pow(depth, 5 / 3) * Math.sqrt(edgeSlope)) / options.manning;
      const q = qOldOut + edgeRelax * (normal - qOldOut);
      return Math.min(Math.max(q, 0), depth * donorCap);
    }
    if (edgeRule === 'slope') {
      // Uniform flow on the given slope, with the scheme's own friction term.
      const q = (qOldOut + GRAVITY * depth * dt * edgeSlope) / (1 + (GRAVITY * dt * n2 * Math.abs(qOldOut)) / Math.pow(depth, 7 / 3));
      return Math.min(Math.max(q, 0), depth * donorCap);
    }
    // 'drop': the inner face formula against an empty cell on the same bed. The
    // surface falls by the cell's own depth over one cell.
    let q = (qOldOut + GRAVITY * depth * dt * (depth / dx)) / (1 + (GRAVITY * dt * n2 * Math.abs(qOldOut)) / Math.pow(depth, 7 / 3));
    if (froudeLimit !== null) q = Math.min(q, froudeLimit * depth * Math.sqrt(GRAVITY * depth));
    return Math.min(Math.max(q, 0), depth * donorCap);
  }

  function step(discharge: number): void {
    if (options.adaptive) {
      const deepest = Math.max(counters.maxDepth.value, DRY_DEPTH_M);
      dt = Math.min(fixedDt, (options.alpha * dx) / Math.sqrt(GRAVITY * deepest));
      if (solver.steps === 0) dt = fixedDt;
      donorCap = (options.donorShare * dx) / dt;
    }
    const qx = solver.qx;
    const qy = solver.qy;
    counters.donorHits = 0;
    counters.froudeHits = 0;
    counters.cellLimitHits = 0;
    counters.clamps = 0;
    counters.clampedDepth = 0;

    // The discharge of every face. A face between two cells with no water at all
    // carries exactly zero in experiment 008's arithmetic too.
    for (let j = 1; j < H; j += 1) {
      const row = j * W;
      for (let i = 1; i < W; i += 1) {
        const k = row + i;
        const here = h[k] as number;
        let x = 0;
        if (j < H - 1) {
          if (i === 1) {
            if (here !== 0) x = -edge(k, -(qx[k] as number));
          } else if (i === W - 1) {
            if ((h[k - 1] as number) !== 0) x = edge(k - 1, qx[k] as number);
          } else if (here !== 0 || (h[k - 1] as number) !== 0) {
            x = inner(k - 1, k, qx[k] as number, qx[k - 1] as number, qx[k + 1] as number);
          }
        }
        let y = 0;
        if (i < W - 1) {
          if (j === 1) {
            const closed = i >= inflowI0 && i <= inflowI1;
            if (!closed && here !== 0) y = -edge(k, -(qy[k] as number));
          } else if (j === H - 1) {
            if ((h[k - W] as number) !== 0) y = edge(k - W, qy[k] as number);
          } else if (here !== 0 || (h[k - W] as number) !== 0) {
            y = inner(k - W, k, qy[k] as number, qy[k - W] as number, qy[k + W] as number);
          }
        }
        qxNext[k] = x;
        qyNext[k] = y;
      }
    }

    // The per-cell limit: all the faces a cell loses water through, together.
    if (options.cellLimit) {
      const hold = dx / dt;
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
          if (out > depth * hold) {
            const scale = (depth * hold) / out;
            if (west < 0) qxNext[k] = west * scale;
            if (east > 0) qxNext[k + 1] = east * scale;
            if (north < 0) qyNext[k] = north * scale;
            if (south > 0) qyNext[k + W] = south * scale;
            counters.cellLimitHits += 1;
          }
        }
      }
    }

    solver.qx = qxNext;
    solver.qy = qyNext;
    qxNext = qx;
    qyNext = qy;
    const nqx = solver.qx;
    const nqy = solver.qy;

    const ratio = dt / dx;
    const inflowRate = inflowCells > 0 ? discharge / (inflowCells * dx * dx) : 0;
    let maxDepth = 0;
    let maxAt = -1;
    let maxChange = 0;
    let changeAt = -1;
    let finite = true;
    for (let j = 0; j < H; j += 1) {
      const row = j * W;
      const ringRow = j === 0 || j === H - 1;
      for (let i = 0; i < W; i += 1) {
        const k = row + i;
        const east = i < W - 1 ? (nqx[k + 1] as number) : 0;
        const south = j < H - 1 ? (nqy[k + W] as number) : 0;
        const before = h[k] as number;
        let next = before + ratio * ((nqx[k] as number) - east + (nqy[k] as number) - south);
        if (j === 1 && i >= inflowI0 && i <= inflowI1) next += inflowRate * dt;
        if (next < 0) {
          counters.clamps += 1;
          counters.clampedDepth -= next;
          next = 0;
        }
        if (next !== before) {
          h[k] = next;
          if (!ringRow && i !== 0 && i !== W - 1) {
            const change = Math.abs(next - before);
            if (change > maxChange) {
              maxChange = change;
              changeAt = k;
            }
            if (!Number.isFinite(next)) finite = false;
          }
        }
        if (next > maxDepth && !ringRow && i !== 0 && i !== W - 1) {
          maxDepth = next;
          maxAt = k;
        }
      }
    }
    counters.maxDepth = { value: maxDepth, i: maxAt % W, j: Math.floor(maxAt / W) };
    counters.maxDepthChange = { value: maxChange, i: changeAt % W, j: Math.floor(changeAt / W) };
    counters.finite = finite;
    solver.clampedVolume += counters.clampedDepth * dx * dx;
    solver.volumeIn += discharge * dt;
    solver.steps += 1;
    solver.time += dt;
    solver.dt = dt;
  }

  function diagnose(): Diagnosis {
    const qx = solver.qx;
    const qy = solver.qy;
    let stored = 0;
    let out = 0;
    let wet = 0;
    const maxDepth = noExtreme();
    const maxSpeed = { ...noExtreme(), face: 'x' as 'x' | 'y', flowDepth: 0, q: 0 };
    const maxFroude = { ...noExtreme(), face: 'x' as 'x' | 'y', flowDepth: 0, q: 0 };
    const maxCourant = { ...noExtreme(), face: 'x' as 'x' | 'y' };
    let supercritical = 0;
    const look = (k1: number, k2: number, q: number, i: number, j: number, face: 'x' | 'y'): void => {
      if (q === 0) return;
      const z1 = bed[k1] as number;
      const z2 = bed[k2] as number;
      const flowDepth = Math.max((h[k1] as number) + z1, (h[k2] as number) + z2) - Math.max(z1, z2);
      if (!(flowDepth > DRY_DEPTH_M)) return;
      const speed = Math.abs(q) / flowDepth;
      const celerity = Math.sqrt(GRAVITY * flowDepth);
      if (speed > maxSpeed.value) Object.assign(maxSpeed, { value: speed, i, j, face, flowDepth, q });
      const courant = ((speed + celerity) * solver.dt) / dx;
      if (courant > maxCourant.value) Object.assign(maxCourant, { value: courant, i, j, face });
      if (flowDepth >= 0.05) {
        const froude = speed / celerity;
        if (froude > 1) supercritical += 1;
        if (froude > maxFroude.value) Object.assign(maxFroude, { value: froude, i, j, face, flowDepth, q });
      }
    };
    for (let j = 0; j < H; j += 1) {
      const ringRow = j === 0 || j === H - 1;
      for (let i = 0; i < W; i += 1) {
        const k = j * W + i;
        const depth = h[k] as number;
        if (ringRow || i === 0 || i === W - 1) {
          out += depth;
          continue;
        }
        stored += depth;
        if (depth >= 0.01) wet += 1;
        if (depth > maxDepth.value) Object.assign(maxDepth, { value: depth, i, j });
        if (i > 1) look(k - 1, k, qx[k] as number, i, j, 'x');
        if (j > 1) look(k - W, k, qy[k] as number, i, j, 'y');
      }
    }
    const area = dx * dx;
    return { storedM3: stored * area, outM3: out * area, wetCells: wet, maxDepth, maxSpeed, maxFroude, maxCourant, supercriticalFaces: supercritical };
  }

  return solver;
}
