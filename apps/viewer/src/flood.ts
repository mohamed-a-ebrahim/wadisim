// The viewer's flood: the flood module's GPU solver on the site's terrain, its
// water drawn by the water module, stepped by a pacer of the kernel.
//
// Nothing of a site is written here (hard rule 14). Where water comes
// in, how much, where it may leave and how hard it rains are given from
// outside, by the URL:
//
//   inflow=EDGE,FROM,TO,M3S[,RAMP]  an inflow segment: the edge (north, east,
//                                   south or west), its stretch along the edge
//                                   in frame coordinates (E on the north and
//                                   south edges, N on the east and west), cubic
//                                   metres per second, and the seconds over
//                                   which it rises from zero. May be repeated.
//   outflow=all                     every edge is a free outflow, or
//   outflow=EDGE[,FROM,TO]          one edge or a stretch of it. May be repeated.
//                                   Outflow segments are applied first, then the
//                                   inflows; what neither covers is closed.
//   rain=MM_PER_HOUR                rain over the whole grid
//   simfactor=N                     the simulation grid, N times coarser than the
//                                   package grid (default 1)
//   cap=METRES                      the depth cap of the time step (default 10)
//   stabiliserdepth=METRES          D, the depth the run expects, which the
//                                   stabiliser is referred to (ADR-004 amendment
//                                   2). The cap is from D to 4 D. Default: the
//                                   cap, which is the scheme's own theta, 0.9
//   manning=N                       Manning's n (default 0.035)
//   steps=N                         a fixed number of steps in every frame, or
//   pace=RATIO                      simulated seconds per second (default 60)
//   maxsteps=N                      with pace: the most steps a frame may take (default 30)
//   run=1                           start running when the page has loaded
//   arrival=METRES                  the arrival depth (ADR-011, ruling 2; default
//                                   0.10): the largest depth and the arrival time
//                                   of every cell are kept, a fourth pass a step.
//                                   arrival=off: nothing is kept, as before step 4
//
// A flood exists when the URL has an inflow or rain, or when a person starts
// one of the site's run files (data/runs/<site-id>/, step 5): a run file is
// turned into the same parameters and read by the same function. With a
// scenario (coupling.ts) there are two runs on the same inputs, the base's and
// the scenario's, which take the same steps in every frame; each has its own
// water, and one is shown at a time (`showRun`): the scenario's at first.
//
// The water of each run is given its run's discharge as its flow (ADR-013,
// ruling 3), and a mesh of every cell or every second cell (W2), as the look
// asks (`setWaterMeshStep`).

import { blockMean } from '../../../kernel/frame/index';
import type { GridField, GridSpec } from '../../../kernel/frame/index';
import type { StoreView } from '../../../kernel/store/index';
import { createPacer } from '../../../kernel/sim/index';
import type { Pace, Pacer } from '../../../kernel/sim/index';
import { blockedCells, coarsenBlocked, constantTable, createGpuFlood } from '../../../modules/flood/index';
import type { BoundarySegment, Edge, FloodInputs, FloodReadings, FloodStop, GpuFlood, Table } from '../../../modules/flood/index';
import { barrierBed } from '../../../modules/query/index';
import type { BarrierDeclaration, SolidsOfView } from '../../../modules/query/index';
import { createWater } from '../../../modules/water/index';
import type { Water } from '../../../modules/water/index';
import type { Scene } from './composition';

// Drawing choices, not values of a site.
const WATER_MINIMUM_DEPTH_M = 0.01;
const WATER_SHALLOW_COLOR = 0x8cc7f2;
const WATER_DEEP_COLOR = 0x0a2e8c;
const WATER_DEEP_AT_M = 4;

const DEFAULT_DEPTH_CAP_M = 10;
const DEFAULT_MANNING = 0.035;
const DEFAULT_PACE_RATIO = 60;
/** The most steps of the flood a frame may take, unless the URL says (maxsteps). */
export const DEFAULT_MAX_STEPS = 30;
/** ADR-011, ruling 2: the arrival depth of step 4. */
const DEFAULT_ARRIVAL_DEPTH_M = 0.1;
const EDGES: readonly Edge[] = ['north', 'east', 'south', 'west'];

export interface FloodRequest {
  readonly inputs: FloodInputs;
  readonly factor: number;
  readonly pace: Pace;
  readonly runAtLoad: boolean;
}

/** A run file of a site (data/runs/<site-id>/): where the water comes in, how much, and the scheme's numbers. */
export interface RunFile {
  readonly title?: string;
  readonly siteId: string;
  readonly inflow: { readonly edge: string; readonly from: number; readonly to: number; readonly discharge: number; readonly rampSeconds: number };
  readonly outflow: string;
  readonly depthCap: number;
  readonly stabiliserDepth: number;
  readonly manning: number;
  readonly fullExtentSimulatedSeconds?: number;
}

/**
 * The flood's grid when a run file gives the flood: the smallest factor of the
 * package's grid with cells of at least 1 m on WebGPU and 2 m on WebGL 2, as the
 * lines of D-044 are held, and at most a million cells, the count every flood
 * measurement of the lab is of. On a 1 km box of 1 m cells it is 1 and 2, as it
 * was before the rule; a package of 0.5 m cells gets 2 and 4 (D-092).
 */
export function floodFactorFor(grid: GridSpec, backend: 'webgpu' | 'webgl2'): number {
  const minCellSize = backend === 'webgpu' ? 1 : 2;
  const maxCells = 1_000_000;
  for (let factor = 1; factor <= Math.min(grid.nx, grid.ny); factor += 1) {
    if (grid.nx % factor !== 0 || grid.ny % factor !== 0) continue;
    if (grid.cellSize * factor < minCellSize) continue;
    if ((grid.nx / factor) * (grid.ny / factor) <= maxCells) return factor;
  }
  throw new Error(`flood: no factor of the ${grid.nx} by ${grid.ny} grid gives cells of ${minCellSize} m or more and ${maxCells} cells or fewer`);
}

/**
 * The parameters of a run file, as the URL would give them, so that one
 * function reads both. The simulation grid follows the rule above.
 */
export function runFileParams(run: RunFile, factor: number): URLSearchParams {
  const { inflow } = run;
  return new URLSearchParams({
    inflow: [inflow.edge, inflow.from, inflow.to, inflow.discharge, inflow.rampSeconds].join(','),
    outflow: run.outflow,
    cap: String(run.depthCap),
    stabiliserdepth: String(run.stabiliserDepth),
    manning: String(run.manning),
    simfactor: String(factor),
  });
}

function numberOf(text: string, what: string): number {
  const value = Number(text);
  if (text.trim() === '' || !Number.isFinite(value)) throw new Error(`flood: ${what} must be a number, got "${text}"`);
  return value;
}

function edgeOf(text: string): Edge {
  const edge = EDGES.find((candidate) => candidate === text);
  if (edge === undefined) throw new Error(`flood: an edge is north, east, south or west, got "${text}"`);
  return edge;
}

/** Reads the flood's parameters from the URL. Null when the URL asks for no flood. */
export function floodRequestFrom(params: URLSearchParams): FloodRequest | null {
  const inflows = params.getAll('inflow');
  const rainText = params.get('rain');
  if (inflows.length === 0 && rainText === null) return null;

  // A stretch that covers an edge of any grid.
  const whole = { from: -Number.MAX_VALUE, to: Number.MAX_VALUE };
  const boundaries: BoundarySegment[] = [];
  for (const text of params.getAll('outflow')) {
    if (text === 'all') {
      for (const edge of EDGES) boundaries.push({ edge, ...whole, kind: 'outflow' });
      continue;
    }
    const parts = text.split(',');
    if (parts.length !== 1 && parts.length !== 3) throw new Error(`flood: outflow is "all", EDGE or EDGE,FROM,TO, got "${text}"`);
    const stretch = parts.length === 3 ? { from: numberOf(parts[1] as string, 'an outflow end'), to: numberOf(parts[2] as string, 'an outflow end') } : whole;
    boundaries.push({ edge: edgeOf(parts[0] as string), ...stretch, kind: 'outflow' });
  }
  for (const text of inflows) {
    const parts = text.split(',');
    if (parts.length !== 4 && parts.length !== 5) throw new Error(`flood: inflow is EDGE,FROM,TO,M3S or EDGE,FROM,TO,M3S,RAMP, got "${text}"`);
    const discharge = numberOf(parts[3] as string, 'an inflow discharge');
    const ramp = parts.length === 5 ? numberOf(parts[4] as string, 'an inflow ramp') : 0;
    const table: Table = ramp > 0 ? { times: [0, ramp], values: [0, discharge] } : constantTable(discharge);
    boundaries.push({
      edge: edgeOf(parts[0] as string),
      from: numberOf(parts[1] as string, 'an inflow end'),
      to: numberOf(parts[2] as string, 'an inflow end'),
      kind: 'inflow',
      discharge: table,
    });
  }

  const stepsText = params.get('steps');
  const pace: Pace =
    stepsText !== null
      ? { kind: 'steps', perFrame: numberOf(stepsText, 'steps') }
      : {
          kind: 'ratio',
          simulatedPerSecond: numberOf(params.get('pace') ?? String(DEFAULT_PACE_RATIO), 'pace'),
          maxStepsPerFrame: numberOf(params.get('maxsteps') ?? String(DEFAULT_MAX_STEPS), 'maxsteps'),
        };
  const depthCap = numberOf(params.get('cap') ?? String(DEFAULT_DEPTH_CAP_M), 'cap');
  const arrivalText = params.get('arrival') ?? String(DEFAULT_ARRIVAL_DEPTH_M);
  const arrival = arrivalText === 'off' ? {} : { arrivalDepth: numberOf(arrivalText, 'arrival') };
  return {
    inputs: {
      ...arrival,
      boundaries,
      // Millimetres per hour to metres per second.
      rain: rainText === null ? null : constantTable(numberOf(rainText, 'rain') / 1000 / 3600),
      manning: numberOf(params.get('manning') ?? String(DEFAULT_MANNING), 'manning'),
      depthCap,
      stabiliserDepth: numberOf(params.get('stabiliserdepth') ?? String(depthCap), 'stabiliserdepth'),
    },
    factor: numberOf(params.get('simfactor') ?? '1', 'simfactor'),
    pace,
    runAtLoad: params.get('run') === '1',
  };
}

export interface FloodState {
  readonly runId: string;
  readonly steps: number;
  /** Simulated seconds. */
  readonly time: number;
  readonly running: boolean;
  readonly stopped: FloodStop | null;
  /** Simulated seconds per wall-clock second over about the last second of frames; null before any. */
  readonly ratio: number | null;
  /** Steps the last frame took. */
  readonly stepsLastFrame: number;
  readonly pace: Pace;
  readonly timeStep: number;
  readonly cellSize: number;
  readonly cells: number;
  readonly blockedCells: number;
  readonly memoryBytes: number;
  readonly intervalReads: number;
  readonly waterTriangles: number;
  /** Whose water is on the screen. */
  readonly shownRun: FloodRun['name'];
  readonly waterMeshStep: number;
}

/** One stretch of frames, recorded for a measurement. */
export interface FrameRecording {
  /** Time between frames, in milliseconds. */
  readonly intervalsMs: number[];
  readonly wallMs: number;
  readonly steps: number;
  readonly simulatedSeconds: number;
}

/** One run of the flood: on the base's view, or on a scenario's. */
export interface FloodRun {
  readonly name: 'base' | 'scenario';
  readonly view: StoreView;
  readonly flood: GpuFlood;
  /** The blocked cells the run was made with, on the simulation grid. */
  readonly blocked: Uint8Array;
  /** The drawn solids present in the view, per declaration, with their features: what the query's link takes. */
  readonly solids: readonly SolidsOfView[];
  /** The bed the run was made with. */
  readonly bed: GridField<Float32Array>;
  /** Cells a barrier raised, for a scenario's run. */
  readonly raisedCells: number;
  /** Its water, drawn when it is the shown run. */
  readonly water: () => Water;
}

/** A scenario, as the flood needs it: its view and its barriers. */
export interface FloodScenario {
  readonly view: StoreView;
  readonly barriers: readonly BarrierDeclaration[];
}

export interface FloodControl {
  /** The runs: the base's first, then the scenario's when there is one. They take the same steps. */
  readonly runs: readonly FloodRun[];
  /** The simulation grid is the package grid this many times coarser. */
  readonly factor: number;
  start(): void;
  pause(): void;
  /** Back to the initial state; the flood stays paused or running as it was. */
  reset(): void;
  /** Draws this run's water and no other's. */
  showRun(name: FloodRun['name']): void;
  readonly shownRun: FloodRun['name'];
  /** Builds every run's water again with a mesh of every `step`-th cell (1, or 2 for W2). */
  setWaterMeshStep(step: number): Promise<void>;
  /** Stops the steps and frees the solver's and the water's GPU memory. */
  dispose(): void;
  setPace(pace: Pace): void;
  state(): FloodState;
  /** One line for the status text. */
  statusLine(): string;
  read<K extends 'volumes' | 'deepest'>(what: K): Promise<{ stamp: unknown; value: FloodReadings[K] }>;
  /** The largest depth and the cells with 1 cm of water or more, from a read of the depth. */
  depthSummary(): Promise<{ stamp: unknown; maxDepth: number; wetCells: number }>;
  /** Starts recording the frames from the next one. */
  startRecording(): void;
  stopRecording(): FrameRecording;
  /** Resolves when the GPU has done everything issued so far. */
  finish(): Promise<void>;
  /**
   * Takes steps now, outside the frames, and returns the simulated time after
   * them. For a driving script on a hidden page, which draws no frames.
   */
  advance(steps: number): number;
}

/** Builds the flood of a scene: the solver, the water, and the steps of each frame. With a scenario, two runs. */
export async function composeFlood(scene: Scene, request: FloodRequest, scenario: FloodScenario | null = null, waterMeshStep = 1): Promise<FloodControl> {
  const { site, host } = scene;

  // The bed: the terrain's block mean at the simulation factor, the kernel's
  // function, which the terrain's own render grid uses too.
  const bed = blockMean(site.terrain.heights, request.factor);
  /** One run on a view: its blocked cells from the solids drawn in it, its bed with its barriers. */
  const runOn = (name: FloodRun['name'], view: StoreView, barriers: readonly BarrierDeclaration[]): FloodRun => {
    // Blocked cells: the footprints of the solids that are drawn and present in
    // the view, at the package's cell size, then to the simulation grid.
    const solids: SolidsOfView[] = scene.solids.map((entry) => ({ featureLayer: entry.featureLayer, drawn: entry.representation.drawnSolids(view) }));
    const fine = blockedCells(site.terrain.heights.grid, solids.flatMap((entry) => entry.drawn.map((drawn) => drawn.rings)));
    const { blocked } = coarsenBlocked(site.terrain.heights.grid, fine, request.factor);
    // A barrier raises the bed of the cells it passes through (ADR-012); the query finds them.
    const raised = barriers.length === 0 ? null : barrierBed(bed, blocked, view, barriers);
    const runBed = raised?.bed ?? bed;
    const flood = createGpuFlood(host, { bed: runBed, blocked }, request.inputs);
    return { name, view, flood, blocked, solids, bed: runBed, raisedCells: raised?.raisedCells ?? 0, water: () => watersByRun.get(name) as Water };
  };
  const watersByRun = new Map<FloodRun['name'], Water>();
  const runs: FloodRun[] = [runOn('base', site.store.view(), [])];
  if (scenario !== null) runs.push(runOn('scenario', scenario.view, scenario.barriers));
  let shownRun: FloodRun['name'] = (runs[runs.length - 1] as FloodRun).name;
  const flood: GpuFlood = (runs[0] as FloodRun).flood;
  const blocked = (runs[0] as FloodRun).blocked;
  let blockedCount = 0;
  for (const value of blocked) blockedCount += value;

  let meshStep = waterMeshStep;
  /** Every run's water, on its own depth, bed and flow; only the shown run's is visible. */
  const buildWaters = async (): Promise<void> => {
    for (const run of runs) {
      const old = watersByRun.get(run.name);
      if (old !== undefined) {
        host.removeRepresentation(old);
        old.dispose();
      }
      const water = createWater(host, {
        depth: run.flood.depthTexture,
        bed: run.bed,
        flow: run.flood.dischargeTexture,
        meshStep,
        minimumDepth: WATER_MINIMUM_DEPTH_M,
        shallowColor: WATER_SHALLOW_COLOR,
        deepColor: WATER_DEEP_COLOR,
        deepAt: WATER_DEEP_AT_M,
      });
      water.setVisible(run.name === shownRun);
      await water.build(site.store, site.frame);
      host.addRepresentation(water);
      watersByRun.set(run.name, water);
    }
  };
  await buildWaters();
  const shownWater = (): Water => watersByRun.get(shownRun) as Water;

  let pace = request.pace;
  let pacer: Pacer = createPacer(pace);
  let running = false;
  let stepsLastFrame = 0;
  let previousMs: number | null = null;
  // The last second or so of frames: when each was, and the simulated time then.
  const recent: { ms: number; time: number }[] = [];
  // A recording runs from its first frame to its last. The steps and the
  // simulated time are those of the frames in between: taken before each
  // frame's own steps.
  let recording: { intervalsMs: number[]; firstMs: number | null; lastMs: number; steps0: number; time0: number; steps1: number; time1: number } | null = null;

  let disposed = false;
  const stopListening = host.beforeFrame((timeMs) => {
    if (disposed) return;
    const frameSeconds = previousMs === null ? 0 : (timeMs - previousMs) / 1000;
    if (recording !== null) {
      const before = flood.stamp;
      if (recording.firstMs === null) {
        recording.firstMs = timeMs;
        recording.steps0 = before.steps;
        recording.time0 = before.time;
      } else {
        recording.intervalsMs.push(timeMs - recording.lastMs);
      }
      recording.lastMs = timeMs;
      recording.steps1 = before.steps;
      recording.time1 = before.time;
    }
    previousMs = timeMs;
    stepsLastFrame = 0;
    if (running) {
      // Never more than a quarter of a second of catching up after a long frame.
      const count = pacer.stepsFor(Math.min(frameSeconds, 0.25), flood.nextStep);
      stepsLastFrame = flood.advance(count).stepsTaken;
      // The other runs take the same steps, so that they stand at the same time.
      for (const other of runs.slice(1)) other.flood.advance(stepsLastFrame);
      if (runs.some((run) => run.flood.stopped !== null)) running = false;
    }
    recent.push({ ms: timeMs, time: flood.stamp.time });
    while (recent.length > 2 && timeMs - (recent[0] as { ms: number }).ms > 1000) recent.shift();
  });

  const ratio = (): number | null => {
    const first = recent[0];
    const last = recent[recent.length - 1];
    if (first === undefined || last === undefined || last.ms <= first.ms) return null;
    return (last.time - first.time) / ((last.ms - first.ms) / 1000);
  };

  const state = (): FloodState => ({
    ...flood.stamp,
    running,
    stopped: flood.stopped,
    ratio: ratio(),
    stepsLastFrame,
    pace,
    timeStep: flood.nextStep,
    cellSize: bed.grid.cellSize,
    cells: bed.grid.nx * bed.grid.ny,
    blockedCells: blockedCount,
    memoryBytes: runs.reduce((sum, run) => sum + run.flood.memoryBytes, 0),
    intervalReads: flood.intervalReads,
    waterTriangles: shownWater().stats?.triangles ?? 0,
    shownRun,
    waterMeshStep: meshStep,
  });

  return {
    runs,
    factor: request.factor,
    start(): void {
      if (runs.some((run) => run.flood.stopped !== null)) return;
      pacer.reset();
      running = true;
    },
    pause(): void {
      running = false;
    },
    reset(): void {
      for (const run of runs) run.flood.reset();
      pacer.reset();
      recent.length = 0;
    },
    showRun(name: FloodRun['name']): void {
      if (!runs.some((run) => run.name === name)) throw new Error(`flood: no run "${name}"`);
      shownRun = name;
      for (const run of runs) watersByRun.get(run.name)?.setVisible(run.name === name);
    },
    get shownRun() {
      return shownRun;
    },
    async setWaterMeshStep(step: number): Promise<void> {
      if (step === meshStep) return;
      meshStep = step;
      await buildWaters();
    },
    dispose(): void {
      disposed = true;
      running = false;
      stopListening();
      for (const water of watersByRun.values()) {
        host.removeRepresentation(water);
        water.dispose();
      }
      watersByRun.clear();
      for (const run of runs) run.flood.dispose();
    },
    setPace(next: Pace): void {
      pace = next;
      pacer = createPacer(next);
    },
    state,
    statusLine(): string {
      const now = state();
      const speed = now.ratio === null ? '' : `, ${now.ratio.toFixed(1)} times real time`;
      const condition =
        now.stopped !== null
          ? `stopped: the depth passed its cap of ${now.stopped.depthCap} m (found ${now.stopped.depth.toFixed(2)} m at ${now.stopped.time.toFixed(0)} s)`
          : now.running
            ? `running, ${now.stepsLastFrame} steps a frame${speed}`
            : 'paused';
      return `flood: ${now.time.toFixed(1)} s simulated, ${condition}; ${now.cellSize} m cells, ${now.cells} of them, ${now.blockedCells} blocked`;
    },
    read<K extends 'volumes' | 'deepest'>(what: K) {
      return flood.read(what);
    },
    async depthSummary() {
      const reading = await flood.read('depth');
      let maxDepth = 0;
      let wetCells = 0;
      for (const depth of reading.value.values) {
        if (depth > maxDepth) maxDepth = depth;
        if (depth >= WATER_MINIMUM_DEPTH_M) wetCells += 1;
      }
      return { stamp: reading.stamp, maxDepth, wetCells };
    },
    startRecording(): void {
      recording = { intervalsMs: [], firstMs: null, lastMs: 0, steps0: 0, time0: 0, steps1: 0, time1: 0 };
    },
    stopRecording(): FrameRecording {
      if (recording === null) throw new Error('flood: no recording was started');
      const done = recording;
      recording = null;
      return {
        intervalsMs: done.intervalsMs,
        wallMs: done.firstMs === null ? 0 : done.lastMs - done.firstMs,
        steps: done.steps1 - done.steps0,
        simulatedSeconds: done.time1 - done.time0,
      };
    },
    finish: () => Promise.all(runs.map((run) => run.flood.finish())).then(() => undefined),
    advance: (steps: number): number => {
      const taken = flood.advance(steps).stepsTaken;
      for (const other of runs.slice(1)) other.flood.advance(taken);
      return flood.stamp.time;
    },
  };
}
