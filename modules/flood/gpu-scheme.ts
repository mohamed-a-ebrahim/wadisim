// The scheme of scheme.ts as TSL nodes: what the three passes of a step compute
// for one cell. It mirrors reference.ts line by line, in Float32.
//
// A solver hands in how a cell's depth, ground (bed and code) and discharge are
// read; what comes back is the node for the new discharge of a cell's two faces,
// the node that scales it to what the donor cells hold (ADR-004 amendment 1),
// the node for its new depth, and the node of the guard.
//
// TSL nodes are typed loosely here: the node types of Three.js do not follow a
// chain of operations, and a wrong operation fails when the shader is built,
// which the ladder's hidden-page run does on both backends.

import * as tsl from 'three/tsl';
import { DRY_DEPTH_M, GRAVITY, GUARD_BLOCK } from './scheme';

/* eslint-disable @typescript-eslint/no-explicit-any */
export type N = any;
const { float, Fn, If, max, min, pow, select, sqrt, uniform, vec2 }: Record<string, N> = tsl;

export interface CellAccess {
  /** Depth of ring cell (i, j); i and j are int nodes inside the grid. */
  depth(i: N, j: N): N;
  /** A vec2 of ring cell (i, j): x is its bed, y its code (scheme.ts, `Layout.codes`). */
  ground(i: N, j: N): N;
  /** Discharge of ring cell (i, j) as a vec2: x through its west face, y through its north face. */
  discharge(i: N, j: N): N;
}

export interface SchemeUniforms {
  readonly dt: { value: number };
  readonly dx: { value: number };
  /** g n^2, with Manning's n. */
  readonly gn2: { value: number };
  /** The stabiliser's weight of a face's own discharge, once a run (ADR-004 amendment 2). */
  readonly theta: { value: number };
  /** (1 - theta) / 2: the weight of the sum of the two neighbours' discharge. */
  readonly mix: { value: number };
  /** The share of the way to critical flow an edge face moves in one step, once a run. */
  readonly edgeRelax: { value: number };
  /** Depth added to every grid cell in this step, in metres. */
  readonly rain: { value: number };
  /** Depth added in this step to each cell of inflow segment or source 1 to 4. */
  readonly inflow: readonly [{ value: number }, { value: number }, { value: number }, { value: number }];
  /** 1: a ring cell keeps what it holds. 0: it starts again from zero in this step. */
  readonly keepRing: { value: number };
}

export function createSchemeUniforms(): SchemeUniforms {
  return {
    dt: uniform(0),
    dx: uniform(1),
    gn2: uniform(0),
    theta: uniform(1),
    mix: uniform(0),
    edgeRelax: uniform(0),
    rain: uniform(0),
    inflow: [uniform(0), uniform(0), uniform(0), uniform(0)],
    keepRing: uniform(1),
  } as unknown as SchemeUniforms;
}

const clampInt = (value: N, low: number, high: number): N => min(max(value, low), high);

/**
 * One face, as in reference.ts. On an inner face cells 1 and 2 are the cell
 * before and the cell itself. On an edge face one of them is the edge cell:
 * the face is a free outflow when `open`, and carries nothing otherwise.
 */
function face(
  U: SchemeUniforms,
  cell1: { h: N; z: N },
  cell2: { h: N; z: N },
  first: N, // true: an edge face whose edge cell is cell 1 (the west or north edge)
  last: N, // true: an edge face whose edge cell is cell 2 (the east or south edge)
  open: N, // on an edge face: true when it is a free outflow
  none: N, // true: there is no face here
  qOld: N,
  qNeighbours: N, // the sum of the discharge before and after
  across: N, // the mean of the other component on the four faces round this one (ADR-004 amendment 4)
): N {
  const dt = U.dt as N;
  const dx = U.dx as N;
  const cap = dx.div(dt).toVar();

  // The edge face: a share of the way to critical flow, outward only.
  const edgeDepth = select(first, cell1.h, cell2.h).toVar();
  const outOld = select(first, qOld.negate(), qOld);
  const critical = edgeDepth.mul(sqrt(edgeDepth.mul(GRAVITY)));
  const out = min(max(outOld.add(critical.sub(outOld).mul(U.edgeRelax as N)), 0), edgeDepth.mul(cap));
  const boundary = select(open.and(edgeDepth.greaterThan(DRY_DEPTH_M)), select(first, out.negate(), out), 0);

  // The inner face.
  const eta1 = cell1.h.add(cell1.z).toVar();
  const eta2 = cell2.h.add(cell2.z).toVar();
  const flowDepth = max(eta1, eta2).sub(max(cell1.z, cell2.z)).toVar();
  const slope = eta2.sub(eta1).div(dx);
  const qStar = qOld.mul(U.theta as N).add(qNeighbours.mul(U.mix as N));
  // The friction takes the size of the discharge in two dimensions.
  const sizeOfQ = sqrt(qOld.mul(qOld).add(across.mul(across)));
  const friction = float(1).add((U.gn2 as N).mul(dt).mul(sizeOfQ).div(pow(max(flowDepth, DRY_DEPTH_M), 7 / 3)));
  const raw = qStar.sub(flowDepth.mul(dt).mul(GRAVITY).mul(slope)).div(friction).toVar();
  // One face takes at most what the cell it draws from holds.
  const limited = select(raw.greaterThan(0), min(raw, cell1.h.mul(cap)), max(raw, cell2.h.mul(cap).negate()));
  const inner = select(flowDepth.greaterThan(DRY_DEPTH_M), limited, 0);

  return select(none, 0, select(first.or(last), boundary, inner));
}

function fullDischarge(i: N, j: N, W: number, H: number, access: CellAccess, U: SchemeUniforms): N {
  const qHere = access.discharge(i, j).toVar();
  // The four neighbours, and the two cells the friction's means need beyond
  // them (ADR-004 amendment 4): seven reads of the discharge.
  const iWest = clampInt(i.sub(1), 0, W - 1);
  const iEast = clampInt(i.add(1), 0, W - 1);
  const jNorth = clampInt(j.sub(1), 0, H - 1);
  const jSouth = clampInt(j.add(1), 0, H - 1);
  const qWest = access.discharge(iWest, j).toVar();
  const qEast = access.discharge(iEast, j).toVar();
  const qNorth = access.discharge(i, jNorth).toVar();
  const qSouth = access.discharge(i, jSouth).toVar();
  const qSouthWest = access.discharge(iWest, jSouth).toVar();
  const qNorthEast = access.discharge(iEast, jNorth).toVar();

  // The west face.
  const west = i.equal(1);
  const east = i.equal(W - 1);
  const noX = i.equal(0).or(j.equal(0)).or(j.equal(H - 1));
  const xa = clampInt(select(west, i, select(east, i.sub(2), i.sub(1))), 0, W - 2).toVar();
  const groundX1 = access.ground(xa, j).toVar();
  const groundX2 = access.ground(xa.add(1), j).toVar();
  const x1 = { h: access.depth(xa, j).toVar(), z: groundX1.x };
  const x2 = { h: access.depth(xa.add(1), j).toVar(), z: groundX2.x };
  // The ring cell beside an edge face says whether it is open.
  const ringX = select(west, access.ground(clampInt(i.sub(1), 0, W - 1), j).y, access.ground(i, j).y);
  const xNeighbours = qWest.x.add(qEast.x);
  // The same order of the sum as reference.ts.
  const xAcross = qWest.y.add(qHere.y).add(qSouthWest.y).add(qSouth.y).div(4);
  const qx = face(U, x1, x2, west, east, ringX.greaterThan(0.5), noX, qHere.x, xNeighbours, xAcross);

  // The north face.
  const north = j.equal(1);
  const south = j.equal(H - 1);
  const noY = j.equal(0).or(i.equal(0)).or(i.equal(W - 1));
  const ya = clampInt(select(north, j, select(south, j.sub(2), j.sub(1))), 0, H - 2).toVar();
  const groundY1 = access.ground(i, ya).toVar();
  const groundY2 = access.ground(i, ya.add(1)).toVar();
  const y1 = { h: access.depth(i, ya).toVar(), z: groundY1.x };
  const y2 = { h: access.depth(i, ya.add(1)).toVar(), z: groundY2.x };
  const ringY = select(north, access.ground(i, clampInt(j.sub(1), 0, H - 1)).y, access.ground(i, j).y);
  const yNeighbours = qNorth.y.add(qSouth.y);
  const yAcross = qNorth.x.add(qNorthEast.x).add(qHere.x).add(qEast.x).div(4);
  const qy = face(U, y1, y2, north, south, ringY.greaterThan(0.5), noY, qHere.y, yNeighbours, yAcross);

  return vec2(qx, qy);
}

/**
 * The new discharge of ring cell (i, j): a vec2 node.
 *
 * A cell whose own depth and the depths of its west and north neighbours are
 * all zero leaves early with zero discharge, after three reads (ruling 7 on
 * experiment 008). The result is the same, value for value: both faces of such
 * a cell have no flow depth on an inner face, and a dry edge cell on an edge
 * face. The pass still covers every cell.
 */
export function dischargeNode(i: N, j: N, W: number, H: number, access: CellAccess, U: SchemeUniforms): N {
  // `If` needs a stack to write into, which a function gives it
  // (https://threejs.org/docs/pages/TSL.html, "If").
  return Fn(() => {
    const result = vec2(0, 0).toVar();
    const wettest = max(access.depth(i, j), max(access.depth(clampInt(i.sub(1), 0, W - 1), j), access.depth(i, clampInt(j.sub(1), 0, H - 1))));
    If(wettest.greaterThan(0), () => {
      result.assign(fullDischarge(i, j, W, H, access, U));
    });
    return result;
  })();
}

/**
 * The share a cell's outgoing faces keep: 1, or less when together they would
 * take more than the cell holds in this step (ADR-004 amendment 1). A ring
 * cell gives nothing, so its share is 1. `access.discharge` reads the
 * discharge of this step before the scaling.
 */
function shareOf(ci: N, cj: N, W: number, H: number, access: CellAccess, U: SchemeUniforms): N {
  const q = access.discharge(ci, cj).toVar();
  const east = access.discharge(clampInt(ci.add(1), 0, W - 1), cj).x;
  const south = access.discharge(ci, clampInt(cj.add(1), 0, H - 1)).y;
  const out = max(q.x.negate(), 0).add(max(east, 0)).add(max(q.y.negate(), 0)).add(max(south, 0)).toVar();
  const most = access.depth(ci, cj).mul((U.dx as N).div(U.dt as N)).toVar();
  const ring = ci.equal(0).or(ci.equal(W - 1)).or(cj.equal(0)).or(cj.equal(H - 1));
  return select(ring, 1, select(out.greaterThan(most), most.div(max(out, 1e-30)), 1));
}

/**
 * The discharge of ring cell (i, j) after its donor cells' outgoing faces were
 * scaled together: a vec2 node. A face has one donor, the cell the water
 * leaves: the cell before when the discharge is positive, the cell itself
 * when it is negative. A cell with no discharge on either face leaves after
 * one read.
 */
export function scaledDischargeNode(i: N, j: N, W: number, H: number, access: CellAccess, U: SchemeUniforms): N {
  return Fn(() => {
    const q = access.discharge(i, j).toVar();
    const result = vec2(0, 0).toVar();
    If(q.x.notEqual(0).or(q.y.notEqual(0)), () => {
      const donorX = clampInt(select(q.x.greaterThan(0), i.sub(1), i), 0, W - 1);
      const donorY = clampInt(select(q.y.greaterThan(0), j.sub(1), j), 0, H - 1);
      const x = select(q.x.equal(0), 0, q.x.mul(shareOf(donorX, j, W, H, access, U)));
      const y = select(q.y.equal(0), 0, q.y.mul(shareOf(i, donorY, W, H, access, U)));
      result.assign(vec2(x, y));
    });
    return result;
  })();
}

/** The new depth of ring cell (i, j), from the scaled discharge of this step: a float node. */
export function depthNode(i: N, j: N, W: number, H: number, access: CellAccess, U: SchemeUniforms): N {
  const qHere = access.discharge(i, j).toVar();
  const qEast = select(i.lessThan(W - 1), access.discharge(clampInt(i.add(1), 0, W - 1), j).x, 0);
  const qSouth = select(j.lessThan(H - 1), access.discharge(i, clampInt(j.add(1), 0, H - 1)).y, 0);
  const ring = i.equal(0).or(i.equal(W - 1)).or(j.equal(0)).or(j.equal(H - 1));
  const code = access.ground(i, j).y.toVar();
  const [in1, in2, in3, in4] = U.inflow as readonly N[];
  const inflow = select(code.greaterThan(3.5), in4, select(code.greaterThan(2.5), in3, select(code.greaterThan(1.5), in2, select(code.greaterThan(0.5), in1, 0))));
  const ratio = (U.dt as N).div(U.dx as N);
  const moved = ratio.mul(qHere.x.sub(qEast).add(qHere.y).sub(qSouth));
  // A ring cell keeps what its edge face let out, and starts again when told to.
  const before = select(ring.and((U.keepRing as N).lessThan(0.5)), 0, access.depth(i, j));
  const next = before.add(moved).add(select(ring, 0, U.rain as N)).add(select(ring, 0, inflow));
  return max(next, 0);
}

/**
 * The guard: the largest depth of one block of GUARD_BLOCK x GUARD_BLOCK grid
 * cells. (gi, gj) is the block; the ring is left out.
 */
export function guardNode(gi: N, gj: N, W: number, H: number, access: CellAccess): N {
  let largest: N = float(0);
  for (let b = 0; b < GUARD_BLOCK; b += 1) {
    for (let a = 0; a < GUARD_BLOCK; a += 1) {
      const i = clampInt(gi.mul(GUARD_BLOCK).add(1 + a), 1, W - 2);
      const j = clampInt(gj.mul(GUARD_BLOCK).add(1 + b), 1, H - 2);
      largest = max(largest, access.depth(i, j));
    }
  }
  return largest;
}
