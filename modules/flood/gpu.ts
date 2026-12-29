// The flood on the GPU: the scheme as render-target passes written as node
// materials, on whichever backend the renderer has (ADR-003 part 2, D-046).
// The state lives in float textures, two per field, swapped each step. Three
// passes a step: the discharge of every face, that discharge scaled to what
// its donor cells hold (ADR-004 amendment 1), then the depth of every cell.
// A run with an arrival depth has a fourth (ADR-011, section 1, option A): the
// largest depth of every cell and the time it first reached the arrival depth,
// in two RG float targets swapped each step, read as the reading `reached`.
//
// The depth and the discharge are given out as textures, for whoever draws
// them, with no readback (ADR-010 part 3; the discharge since ADR-013).
//
// This file imports `three/webgpu` and `three/tsl` and never `render-three`.
// What it needs from a renderer is `PassHost`, declared here; the render host
// satisfies it by its shape and the app wires the two (ADR-010, part 3).
//
// Read against the documentation of Three.js revision 187 on 2026-11-14:
// https://threejs.org/docs/pages/RenderTarget.html (float targets),
// https://threejs.org/docs/pages/DataTexture.html,
// https://threejs.org/docs/pages/NodeMaterial.html (fragmentNode),
// https://threejs.org/docs/pages/TSL.html (textureLoad, screenCoordinate, uniform, If).
// The fourth pass is experiment 017's, checked there cell for cell against a
// CPU accumulation on both backends; it uses `max` and `select` of the same
// page, read 2026-11-19 for that experiment, and nothing else new.

import * as THREE from 'three/webgpu';
import { ivec2, max, screenCoordinate, select, textureLoad, uniform, vec4 } from 'three/tsl';
import { createGridField } from '../../kernel/frame/index';
import type { GridSpec } from '../../kernel/frame/index';
import { requireStepCount } from '../../kernel/sim/index';
import type { Reading, RunStamp, Simulation, StepReport } from '../../kernel/sim/index';
import { createSchemeUniforms, depthNode, dischargeNode, guardNode, scaledDischargeNode } from './gpu-scheme';
import type { CellAccess, N } from './gpu-scheme';
import { GRAVITY, GUARD_BLOCK, INTERVAL_STEPS, createLayout, createSourceRelease, sourceUnit, stabiliserFor, tableAt, timeStepFor } from './scheme';
import type { FloodDomain, FloodInputs, FloodReached, FloodReadings, FloodStop, Layout, SourceRelease } from './scheme';

/** What the flood needs from a renderer. Declared here, satisfied by the render host. */
export interface PassHost {
  readonly backend: 'webgpu' | 'webgl2';
  /** Draws a full-target quad with the material into the target, then puts the renderer's own target back. */
  runPass(material: THREE.NodeMaterial, target: THREE.RenderTarget): void;
  /**
   * Reads a rectangle of a float target: `width * height` texels, row by row
   * from row `y`, in the same order on both backends. The array holds as many
   * numbers per texel as the backend returns, the target's own channels first.
   * The read is of the target as it is when this is called, whatever is drawn
   * to it afterwards.
   */
  readTarget(target: THREE.RenderTarget, x: number, y: number, width: number, height: number): Promise<Float32Array>;
}

/** The flood's depth as a texture, for whoever draws it. It has the shape `render-three` asks of a field. */
export interface DepthTexture {
  /** The grid the depth lies on, in frame coordinates. */
  readonly grid: GridSpec;
  /** Cell (row, col) is the texel (col + margin, row + margin). */
  readonly margin: number;
  /** The texture that holds the depth now. It is another object after every step. */
  current(): THREE.Texture;
}

/**
 * The flood's discharge as a texture, for whoever draws the flow (ADR-013,
 * ruling 3 of the brief of step 5 session 1). It has the shape `render-three`
 * asks of a flow on faces: texel (col + margin, row + margin) holds in x the
 * discharge per unit width through the west face of cell (row, col), positive
 * eastward, and in y through its north face, positive southward, in square
 * metres a second. It is the discharge the last step wrote, the one the
 * reading `discharge` reads; nothing is added to a step for it.
 */
export interface DischargeTexture {
  readonly grid: GridSpec;
  readonly margin: number;
  /** The texture that holds the discharge now. It is another object after every step. */
  current(): THREE.Texture;
}

export interface GpuFlood extends Simulation<FloodInputs, FloodReadings> {
  /** Null while the run is valid. Once set, `advance` takes no more steps. Found by the guard, so some steps late. */
  readonly stopped: FloodStop | null;
  readonly stamp: RunStamp;
  readonly depthTexture: DepthTexture;
  readonly dischargeTexture: DischargeTexture;
  /** Bytes of GPU memory the solver asked for, computed from what it allocates. */
  readonly memoryBytes: number;
  /** How many times the ring and the guard were read at an interval, in this run. */
  readonly intervalReads: number;
  /** Resolves when the GPU has done everything issued so far: a readback of one texel. */
  finish(): Promise<void>;
}

const FLOAT_BYTES = 4;

function floatTarget(width: number, height: number, format: THREE.PixelFormat): THREE.RenderTarget {
  return new THREE.RenderTarget(width, height, {
    type: THREE.FloatType,
    format,
    depthBuffer: false,
    stencilBuffer: false,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    generateMipmaps: false,
    colorSpace: THREE.NoColorSpace,
  });
}

function dataTexture(values: Float32Array, width: number, height: number, format: THREE.PixelFormat): THREE.DataTexture {
  const texture = new THREE.DataTexture(values, width, height, format, THREE.FloatType);
  texture.minFilter = THREE.NearestFilter;
  texture.magFilter = THREE.NearestFilter;
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}

function passMaterial(fragment: N): THREE.NodeMaterial {
  const material = new THREE.NodeMaterial();
  // fragmentNode writes the value as it is: no lighting, no clamp at zero.
  material.fragmentNode = fragment;
  material.blending = THREE.NoBlending;
  material.depthTest = false;
  material.depthWrite = false;
  return material;
}

/** Bed and code of every ring cell, interleaved, for the ground texture. */
function groundValues(layout: Layout, into: Float32Array): Float32Array {
  for (let k = 0; k < layout.bed.length; k += 1) {
    into[2 * k] = layout.bed[k] as number;
    into[2 * k + 1] = layout.codes[k] as number;
  }
  return into;
}

let created = 0;

export function createGpuFlood(host: PassHost, domain: FloodDomain, firstInputs: FloodInputs): GpuFlood {
  created += 1;
  const name = `flood-gpu-${created}`;
  let run = 0;

  let inputs = firstInputs;
  let layout: Layout = createLayout(domain, inputs);
  const { W, H } = layout;
  const { nx, ny } = layout.grid;
  const dx = layout.grid.cellSize;
  const area = dx * dx;
  const U = createSchemeUniforms();

  const groundData = groundValues(layout, new Float32Array(2 * W * H));
  const ground = dataTexture(groundData, W, H, THREE.RGFormat);
  const initialDepth = dataTexture(Float32Array.from(layout.depth), W, H, THREE.RedFormat);
  const depthTargets = [floatTarget(W, H, THREE.RedFormat), floatTarget(W, H, THREE.RedFormat)] as const;
  const dischargeTargets = [floatTarget(W, H, THREE.RGFormat), floatTarget(W, H, THREE.RGFormat)] as const;
  // The discharge of a step before it is scaled: written and read within the step.
  const rawDischarge = floatTarget(W, H, THREE.RGFormat);
  const guardWidth = Math.ceil(nx / GUARD_BLOCK);
  const guardHeight = Math.ceil(ny / GUARD_BLOCK);
  const guardTarget = floatTarget(guardWidth, guardHeight, THREE.RedFormat);

  // The fragment's own cell: the pixel it is drawn to.
  const pixel = ivec2(screenCoordinate.xy) as N;
  const i = pixel.x;
  const j = pixel.y;
  const accessOf = (depthTexture: THREE.Texture, dischargeTexture: THREE.Texture): CellAccess => ({
    depth: (ci, cj) => (textureLoad(depthTexture, ivec2(ci, cj)) as N).x,
    ground: (ci, cj) => (textureLoad(ground, ivec2(ci, cj)) as N).xy,
    discharge: (ci, cj) => (textureLoad(dischargeTexture, ivec2(ci, cj)) as N).xy,
  });

  // Parity p reads set p and writes set 1 - p.
  const sides = [0, 1] as const;
  const dischargeMaterials = sides.map((p) =>
    passMaterial(vec4(dischargeNode(i, j, W, H, accessOf(depthTargets[p].texture, dischargeTargets[p].texture), U), 0, 1)),
  );
  const scaleMaterials = sides.map((p) =>
    passMaterial(vec4(scaledDischargeNode(i, j, W, H, accessOf(depthTargets[p].texture, rawDischarge.texture), U), 0, 1)),
  );
  const depthMaterials = sides.map((p) =>
    passMaterial(vec4(depthNode(i, j, W, H, accessOf(depthTargets[p].texture, dischargeTargets[(1 - p) as 0 | 1].texture), U), 0, 0, 1)),
  );
  const guardMaterials = sides.map((p) => passMaterial(vec4(guardNode(i, j, W, H, accessOf(depthTargets[p].texture, dischargeTargets[p].texture)), 0, 0, 1)));
  const copyDepth = passMaterial(vec4((textureLoad(initialDepth, pixel) as N).x, 0, 0, 1));
  const zero = passMaterial(vec4(0, 0, 0, 1));

  // The fourth pass (ADR-011): made when a run first has an arrival depth. It
  // reads the depth as it is after the step and the accumulation as it was,
  // and writes the other accumulation target: x the largest depth so far, y the
  // time of arrival or -1. Its targets are the depth's size, ring included.
  const arrivalUniform = uniform(0) as N;
  const timeAfter = uniform(0) as N;
  let accumulation: {
    readonly targets: readonly [THREE.RenderTarget, THREE.RenderTarget];
    /** By the depth target it reads (the step's parity after it), then by the side it reads. */
    readonly materials: readonly [readonly [THREE.NodeMaterial, THREE.NodeMaterial], readonly [THREE.NodeMaterial, THREE.NodeMaterial]];
    readonly clear: THREE.NodeMaterial;
    side: 0 | 1;
  } | null = null;
  const ensureAccumulation = (): void => {
    if (accumulation !== null) return;
    const targets = [floatTarget(W, H, THREE.RGFormat), floatTarget(W, H, THREE.RGFormat)] as const;
    const make = (depth: THREE.RenderTarget, from: 0 | 1): THREE.NodeMaterial => {
      const before = textureLoad(targets[from].texture, pixel) as N;
      const d = (textureLoad(depth.texture, pixel) as N).x;
      const largest = max(before.x, d);
      const arrival = select(before.y.lessThan(0).and(d.greaterThanEqual(arrivalUniform)), timeAfter, before.y);
      return passMaterial(vec4(largest, arrival, 0, 1));
    };
    accumulation = {
      targets,
      materials: [
        [make(depthTargets[0], 0), make(depthTargets[0], 1)],
        [make(depthTargets[1], 0), make(depthTargets[1], 1)],
      ],
      clear: passMaterial(vec4(0, -1, 0, 1)),
      side: 0,
    };
    // Each material is used once here, so that building it is not a frame of the run.
    for (const p of sides) for (const side of sides) host.runPass(accumulation.materials[p][side], targets[(1 - side) as 0 | 1]);
  };
  const clearAccumulation = (): void => {
    if (accumulation === null) return;
    host.runPass(accumulation.clear, accumulation.targets[0]);
    host.runPass(accumulation.clear, accumulation.targets[1]);
    accumulation.side = 0;
  };
  const arrivalOf = (given: FloodInputs): number | null => given.arrivalDepth ?? null;

  let dt = 0;
  let rainRelease: SourceRelease = createSourceRelease(1);
  let inflowReleases: SourceRelease[] = [];
  let inflowBefore = 0;
  let rainBefore = 0;

  let parity: 0 | 1 = 0;
  let steps = 0;
  let time = 0;
  let stopped: FloodStop | null = null;
  // The ring starts again from zero in the next step: what it held has been read.
  let clearNext = false;
  // What left through the edges, of the readings of the ring taken so far, in cubic metres.
  let outSoFar: Promise<number> = Promise.resolve(0);
  let intervalReads = 0;

  const gridCells = nx * ny;
  const inflowVolume = (): number =>
    inflowBefore + inflowReleases.reduce((sum, release, k) => sum + release.released * (layout.inflows[k]?.cells ?? 0) * area, 0);
  const rainVolume = (): number => rainBefore + rainRelease.released * gridCells * area;
  const stamp = (): RunStamp => ({ runId: `${name}-${run}`, steps, time });

  const applyInputs = (): void => {
    dt = timeStepFor(dx, inputs.depthCap);
    U.dt.value = dt;
    U.dx.value = dx;
    U.gn2.value = GRAVITY * inputs.manning * inputs.manning;
    // Once a run (ADR-004 amendment 2).
    const stabiliser = stabiliserFor(inputs.stabiliserDepth, inputs.depthCap);
    U.theta.value = stabiliser.theta;
    U.mix.value = 0.5 * (1 - stabiliser.theta);
    U.edgeRelax.value = stabiliser.edgeRelax;
    const unit = sourceUnit(inputs.depthCap);
    rainRelease = createSourceRelease(unit);
    inflowReleases = layout.inflows.map(() => createSourceRelease(unit));
    const arrival = arrivalOf(inputs);
    if (arrival !== null) {
      ensureAccumulation();
      arrivalUniform.value = arrival;
    }
  };
  applyInputs();

  const start = (): void => {
    host.runPass(copyDepth, depthTargets[0]);
    host.runPass(zero, depthTargets[1]);
    host.runPass(zero, dischargeTargets[0]);
    host.runPass(zero, dischargeTargets[1]);
    parity = 0;
    steps = 0;
    time = 0;
    stopped = null;
    clearNext = false;
    outSoFar = Promise.resolve(0);
    intervalReads = 0;
    inflowBefore = 0;
    rainBefore = 0;
    rainRelease.reset();
    for (const release of inflowReleases) release.reset();
    clearAccumulation();
  };
  start();
  // The guard's two materials and the read of its target are used for the
  // first time here and not at the first interval of a run, where building
  // them was one frame of 0.1 to 0.2 s (measured, hidden page, both backends).
  host.runPass(guardMaterials[0] as THREE.NodeMaterial, guardTarget);
  host.runPass(guardMaterials[1] as THREE.NodeMaterial, guardTarget);
  void host.readTarget(guardTarget, 0, 0, 1, 1);

  /** The first channel of a read, one number per texel. */
  const firstChannel = (pixels: Float32Array, texels: number): Float32Array => {
    const channels = pixels.length / texels;
    if (channels === 1) return pixels;
    const out = new Float32Array(texels);
    for (let k = 0; k < texels; k += 1) out[k] = pixels[k * channels] as number;
    return out;
  };

  /** Reads what the ring holds now, as cubic metres. The four corners hold nothing. */
  const readRing = (): Promise<number> => {
    const target = depthTargets[parity];
    const strips = [
      host.readTarget(target, 0, 0, W, 1),
      host.readTarget(target, 0, H - 1, W, 1),
      host.readTarget(target, 0, 0, 1, H),
      host.readTarget(target, W - 1, 0, 1, H),
    ];
    const lengths = [W, W, H, H];
    return Promise.all(strips).then((parts) => {
      let sum = 0;
      parts.forEach((pixels, s) => {
        const values = firstChannel(pixels, lengths[s] as number);
        for (let k = 0; k < values.length; k += 1) sum += values[k] as number;
      });
      return sum * area;
    });
  };

  /** Runs the guard now and reads the largest depth on the grid. */
  const readDeepest = (): Promise<number> => {
    host.runPass(guardMaterials[parity] as THREE.NodeMaterial, guardTarget);
    return host.readTarget(guardTarget, 0, 0, guardWidth, guardHeight).then((pixels) => {
      const values = firstChannel(pixels, guardWidth * guardHeight);
      let deepest = 0;
      let finite = true;
      for (let k = 0; k < values.length; k += 1) {
        const value = values[k] as number;
        if (value !== value) finite = false;
        else if (value > deepest) deepest = value;
      }
      return finite ? deepest : Number.NaN;
    });
  };

  /** At every interval: the ring is read and starts again, and the guard looks. */
  const interval = (): void => {
    intervalReads += 1;
    const ring = readRing();
    const before = outSoFar;
    outSoFar = before.then((sum) => ring.then((part) => sum + part));
    clearNext = true;
    const at = stamp();
    const cap = inputs.depthCap;
    void readDeepest().then((deepest) => {
      if (at.runId !== `${name}-${run}` || stopped !== null) return;
      if (!(deepest <= cap)) stopped = { ...at, depth: deepest, depthCap: cap };
    });
  };

  const step = (): void => {
    const middle = time + dt / 2;
    U.rain.value = inputs.rain === null ? 0 : rainRelease.take(tableAt(inputs.rain, middle) * dt);
    for (let k = 0; k < U.inflow.length; k += 1) {
      const segment = layout.inflows[k];
      const uniform = U.inflow[k] as { value: number };
      uniform.value = segment === undefined ? 0 : (inflowReleases[k] as SourceRelease).take((tableAt(segment.discharge, middle) * dt) / (segment.cells * area));
    }
    U.keepRing.value = clearNext ? 0 : 1;
    clearNext = false;
    const other = (1 - parity) as 0 | 1;
    host.runPass(dischargeMaterials[parity] as THREE.NodeMaterial, rawDischarge);
    host.runPass(scaleMaterials[parity] as THREE.NodeMaterial, dischargeTargets[other]);
    host.runPass(depthMaterials[parity] as THREE.NodeMaterial, depthTargets[other]);
    parity = other;
    steps += 1;
    time += dt;
    if (accumulation !== null && arrivalOf(inputs) !== null) {
      // The time after the step, as Float32 holds it.
      timeAfter.value = time;
      const to = (1 - accumulation.side) as 0 | 1;
      host.runPass(accumulation.materials[parity][accumulation.side], accumulation.targets[to]);
      accumulation.side = to;
    }
    if (steps % INTERVAL_STEPS === 0) interval();
  };

  const readDepth = (): Promise<Float32Array> =>
    host.readTarget(depthTargets[parity], 0, 0, W, H).then((pixels) => firstChannel(pixels, W * H));

  const read = <K extends keyof FloodReadings>(what: K): Promise<Reading<FloodReadings[K]>> => {
    const at = stamp();
    const answer = <T>(value: T): Reading<FloodReadings[K]> => ({ stamp: at, value: value as FloodReadings[K] });
    if (what === 'depth') {
      return readDepth().then((ring) => {
        const values = new Float32Array(nx * ny);
        for (let r = 0; r < ny; r += 1) {
          for (let c = 0; c < nx; c += 1) values[r * nx + c] = ring[(r + 1) * W + (c + 1)] as number;
        }
        return answer(createGridField(layout.grid, values));
      });
    }
    if (what === 'discharge') {
      return host.readTarget(dischargeTargets[parity], 0, 0, W, H).then((pixels) => {
        const channels = pixels.length / (W * H);
        const qx = new Float32Array(W * H);
        const qy = new Float32Array(W * H);
        for (let k = 0; k < W * H; k += 1) {
          qx[k] = pixels[k * channels] as number;
          qy[k] = pixels[k * channels + 1] as number;
        }
        return answer({ width: W, height: H, qx, qy });
      });
    }
    if (what === 'volumes') {
      const inflow = inflowVolume();
      const rain = rainVolume();
      const before = outSoFar;
      // The ring is read with the depth, and starts again in the next step,
      // unless it was read already at this very step.
      const ringCounted = clearNext;
      const depth = readDepth();
      const own = depth.then((ring) => {
        if (ringCounted) return 0;
        let sum = 0;
        for (let jj = 0; jj < H; jj += 1) {
          const ringRow = jj === 0 || jj === H - 1;
          for (let ii = 0; ii < W; ii += 1) {
            if (ringRow || ii === 0 || ii === W - 1) sum += ring[jj * W + ii] as number;
          }
        }
        return sum * area;
      });
      outSoFar = before.then((sum) => own.then((part) => sum + part));
      clearNext = true;
      const total = outSoFar;
      return depth.then((ring) =>
        total.then((out) => {
          let stored = 0;
          for (let jj = 1; jj < H - 1; jj += 1) {
            for (let ii = 1; ii < W - 1; ii += 1) stored += ring[jj * W + ii] as number;
          }
          stored *= area;
          return answer({ inflow, rain, stored, out, clamped: null, balance: stored + out - inflow - rain });
        }),
      );
    }
    if (what === 'reached') {
      const arrivalDepth = arrivalOf(inputs);
      if (accumulation === null || arrivalDepth === null) return Promise.reject(new Error('flood: this run has no arrival depth, so nothing is kept for `reached` (FloodInputs.arrivalDepth)'));
      return host.readTarget(accumulation.targets[accumulation.side], 0, 0, W, H).then((pixels) => {
        const channels = pixels.length / (W * H);
        const largest = new Float32Array(nx * ny);
        const arrival = new Float32Array(nx * ny);
        for (let r = 0; r < ny; r += 1) {
          for (let c = 0; c < nx; c += 1) {
            const texel = (r + 1) * W + (c + 1);
            largest[r * nx + c] = pixels[texel * channels] as number;
            arrival[r * nx + c] = pixels[texel * channels + 1] as number;
          }
        }
        const value: FloodReached = { arrivalDepth, largest: createGridField(layout.grid, largest), arrival: createGridField(layout.grid, arrival) };
        return answer(value);
      });
    }
    return readDeepest().then((deepest) => answer(deepest));
  };

  const partsNow = () => [
    ...parts,
    ...(accumulation === null ? [] : [{ name: 'largest depth and arrival, 2 targets, rg32float', bytes: 2 * W * H * 2 * FLOAT_BYTES }]),
  ];
  const parts = [
    { name: 'depth, 2 targets, r32float', bytes: 2 * W * H * FLOAT_BYTES },
    { name: 'discharge, 2 targets, rg32float', bytes: 2 * W * H * 2 * FLOAT_BYTES },
    { name: 'discharge before scaling, 1 target, rg32float', bytes: W * H * 2 * FLOAT_BYTES },
    { name: 'ground (bed and code), 1 texture, rg32float', bytes: W * H * 2 * FLOAT_BYTES },
    { name: 'initial depth, 1 texture, r32float', bytes: W * H * FLOAT_BYTES },
    { name: 'guard, 1 target, r32float', bytes: guardWidth * guardHeight * FLOAT_BYTES },
  ];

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
    get intervalReads() {
      return intervalReads;
    },
    depthTexture: {
      grid: layout.grid,
      margin: 1,
      current: () => depthTargets[parity].texture,
    },
    dischargeTexture: {
      grid: layout.grid,
      margin: 1,
      current: () => dischargeTargets[parity].texture,
    },
    get memoryBytes() {
      return partsNow().reduce((sum, part) => sum + part.bytes, 0);
    },

    setInputs(next: FloodInputs): void {
      const nextLayout = createLayout(domain, next);
      inflowBefore = inflowVolume();
      rainBefore = rainVolume();
      // The accumulation goes on with the state, unless the arrival depth changed: then it starts again here.
      const keep = arrivalOf(next) === arrivalOf(inputs);
      inputs = next;
      layout = nextLayout;
      groundValues(layout, groundData);
      ground.needsUpdate = true;
      applyInputs();
      if (!keep) clearAccumulation();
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

    read,

    finish(): Promise<void> {
      return host.readTarget(depthTargets[parity], 0, 0, 1, 1).then(() => undefined);
    },

    reset(): void {
      run += 1;
      start();
    },

    dispose(): void {
      for (const target of [...depthTargets, ...dischargeTargets, rawDischarge, guardTarget, ...(accumulation?.targets ?? [])]) target.dispose();
      if (accumulation !== null) for (const material of [...accumulation.materials.flat(), accumulation.clear]) material.dispose();
      ground.dispose();
      initialDepth.dispose();
      for (const material of [...dischargeMaterials, ...scaleMaterials, ...depthMaterials, ...guardMaterials, copyDepth, zero]) material.dispose();
    },
  };
}
