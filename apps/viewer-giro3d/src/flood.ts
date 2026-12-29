// The flood of the viewer on the existing engine: the flood module's GPU solver
// on the engine's context (modules/giro3d), its water drawn into the engine's
// frame, stepped by a pacer of the kernel.
//
// Copied from apps/viewer/src/flood.ts: `RunFile`, `floodRequestFrom` and its
// two helpers, as they are, so that a run file gives the same inputs, and so
// the same run identity, as in the lab's viewer. New: the grid's rule for this
// route, and the runs of ruling 8 of the brief of step 7 session 1 (D-084's
// reading): the scenario's flood is made and stepped only once a person turns
// the scenario on, and the two runs always stand at the same step.
//
// URL parameters, for drivers: those of apps/viewer/src/flood.ts, the run file
// giving them for a person. `simfactor` overrides the grid's rule.

import { blockMean } from '../../../kernel/frame/index';
import type { GridField, GridSpec } from '../../../kernel/frame/index';
import type { StoreView } from '../../../kernel/store/index';
import { createPacer } from '../../../kernel/sim/index';
import type { Pace, Pacer } from '../../../kernel/sim/index';
import { blockedCells, coarsenBlocked, constantTable, createGpuFlood } from '../../../modules/flood/index';
import type { BoundarySegment, Edge, FloodInputs, FloodStop, GpuFlood, Table } from '../../../modules/flood/index';
import type { EngineScene, EngineWater, SharedGpu, SolidsOfView } from '../../../modules/giro3d/index';
import { barrierBed } from '../../../modules/query/index';
import type { BarrierDeclaration } from '../../../modules/query/index';

// Drawing choices, not values of a site (the lab's viewer's).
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

/**
 * The flood's grid on this route (ADR-015, section 6): WebGL 2 only, so cells
 * of at least 2 m, as the lab's line on that backend is held, and at most a
 * million of them, the count every flood measurement of the lab is of. The
 * lab's choices about its devices, not values of a site.
 */
export const FLOOD_GRID_BUDGET = { minCellSize: 2, maxCells: 1_000_000 };

/** The smallest factor of the package's grid that the budget allows: 2 on the pilot's 1 m grid, 5 on the domain's. */
export function floodFactorFor(grid: GridSpec, budget = FLOOD_GRID_BUDGET): number {
  for (let factor = 1; factor <= Math.min(grid.nx, grid.ny); factor += 1) {
    if (grid.nx % factor !== 0 || grid.ny % factor !== 0) continue;
    if (grid.cellSize * factor < budget.minCellSize) continue;
    if ((grid.nx / factor) * (grid.ny / factor) <= budget.maxCells) return factor;
  }
  throw new Error(`flood: no factor of the ${grid.nx} by ${grid.ny} grid gives cells of ${budget.minCellSize} m or more and ${budget.maxCells} cells or fewer`);
}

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

/** The parameters of a run file, as the URL would give them, so that one function reads both. The grid follows the rule above. */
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

/** Reads the flood's parameters from the URL. Null when the URL asks for no flood. (Copied as it is.) */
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

/** One run of the flood: on the base's view, or on a scenario's. */
export interface FloodRun {
  readonly name: 'base' | 'scenario';
  readonly view: StoreView;
  readonly flood: GpuFlood;
  /** The blocked cells the run was made with, on the simulation grid. */
  readonly blocked: Uint8Array;
  /** The drawn solids present in the view, per declaration: what the query's link takes. */
  readonly solids: readonly SolidsOfView[];
  readonly bed: GridField<Float32Array>;
  /** Cells a barrier raised, for a scenario's run. */
  readonly raisedCells: number;
  readonly water: EngineWater;
}

/** A scenario, as the flood needs it: its view and its barriers. */
export interface FloodScenario {
  readonly view: StoreView;
  readonly barriers: readonly BarrierDeclaration[];
}

export interface FloodState {
  readonly runId: string;
  readonly steps: number;
  readonly time: number;
  readonly running: boolean;
  readonly stopped: FloodStop | null;
  /** Simulated seconds per wall-clock second over about the last second of frames; null before any. */
  readonly ratio: number | null;
  readonly stepsLastFrame: number;
  readonly pace: Pace;
  readonly timeStep: number;
  readonly cellSize: number;
  readonly cells: number;
  readonly blockedCells: number;
  /** The runs that step: the base's, and the scenario's while the scenario is on. */
  readonly stepping: number;
  readonly scenarioOn: boolean;
  readonly shownRun: FloodRun['name'];
}

/** What turning the scenario on did. */
export type ScenarioTurn = 'on' | 'needs a fresh start';

export interface FloodControl {
  /** The base's run, then the scenario's once it has been made. */
  readonly runs: readonly FloodRun[];
  readonly factor: number;
  readonly hasScenario: boolean;
  start(): void;
  pause(): void;
  /** Every run back to its start; the flood stays paused or running as it was. */
  reset(): void;
  /**
   * Turns the scenario on: its run is made, at the first time, and steps with
   * the base's from then on. Refused, with nothing changed, when the two runs
   * would not stand at the same step: the app asks the person, then calls
   * `startBothAgain`.
   */
  scenarioOn(): ScenarioTurn;
  /** Both runs back to their start, the scenario on (ruling 8). */
  startBothAgain(): void;
  /** The scenario's run stops stepping; the base's water is shown. */
  scenarioOff(): void;
  readonly shownRun: FloodRun['name'];
  setPace(pace: Pace): void;
  state(): FloodState;
  statusLine(): string;
  /** Takes steps now, outside the frames, for a driver; returns the simulated time. */
  advance(steps: number): number;
  dispose(): void;
}

/** Builds the base's run; the scenario's is made when a person turns it on (ruling 8). */
export function composeFlood(scene: EngineScene, gpu: SharedGpu, site: { terrain: { heights: GridField<Float32Array> }; store: StoreView }, request: FloodRequest, scenario: FloodScenario | null): FloodControl {
  const packageGrid = site.terrain.heights.grid;
  const bed = blockMean(site.terrain.heights, request.factor);

  const runOn = (name: FloodRun['name'], view: StoreView, barriers: readonly BarrierDeclaration[]): FloodRun => {
    // Blocked cells: the footprints of the solids drawn and present in the view, at the package's cell size, then to the simulation grid.
    const solids = scene.solidsOf(view);
    const fine = blockedCells(packageGrid, solids.flatMap((entry) => entry.drawn.map((drawn) => drawn.rings)));
    const { blocked } = coarsenBlocked(packageGrid, fine, request.factor);
    // A barrier raises the bed of the cells it passes through (ADR-012); the query finds them.
    const raised = barriers.length === 0 ? null : barrierBed(bed, blocked, view, barriers);
    const runBed = raised?.bed ?? bed;
    const flood = gpu.bracket(() => createGpuFlood(gpu.passHost, { bed: runBed, blocked }, request.inputs));
    const water = gpu.createWater({ depth: flood.depthTexture, bed: runBed, minimumDepth: WATER_MINIMUM_DEPTH_M, shallowColor: WATER_SHALLOW_COLOR, deepColor: WATER_DEEP_COLOR, deepAt: WATER_DEEP_AT_M });
    water.setVisible(false);
    return { name, view, flood, blocked, solids, bed: runBed, raisedCells: raised?.raisedCells ?? 0, water };
  };

  const base = runOn('base', site.store, []);
  base.water.setVisible(true);
  const runs: FloodRun[] = [base];
  let scenarioRun: FloodRun | null = null;
  let scenarioIsOn = false;
  let blockedCount = 0;
  for (const value of base.blocked) blockedCount += value;

  let pace = request.pace;
  let pacer: Pacer = createPacer(pace);
  let running = false;
  let stepsLastFrame = 0;
  let previousMs: number | null = null;
  const recent: { ms: number; time: number }[] = [];
  const stepping = (): FloodRun[] => (scenarioIsOn && scenarioRun !== null ? [base, scenarioRun] : [base]);
  const show = (name: FloodRun['name']): void => {
    for (const run of runs) run.water.setVisible(run.name === name);
  };

  /** The same steps for every run that steps, so that they stand at the same time. */
  const take = (count: number): number => {
    const taken = gpu.bracket(() => base.flood.advance(count).stepsTaken);
    if (scenarioIsOn && scenarioRun !== null) {
      const other = scenarioRun;
      gpu.bracket(() => other.flood.advance(taken));
    }
    return taken;
  };

  let disposed = false;
  const stopListening = scene.onBeforeRender(() => {
    if (disposed) return;
    const now = performance.now();
    const frameSeconds = previousMs === null ? 0 : (now - previousMs) / 1000;
    previousMs = now;
    stepsLastFrame = 0;
    if (running) {
      // Never more than a quarter of a second of catching up after a long frame.
      const count = pacer.stepsFor(Math.min(frameSeconds, 0.25), base.flood.nextStep);
      stepsLastFrame = take(count);
      if (stepping().some((run) => run.flood.stopped !== null)) {
        running = false;
        scene.keepDrawing(false);
      }
    }
    recent.push({ ms: now, time: base.flood.stamp.time });
    while (recent.length > 2 && now - (recent[0] as { ms: number }).ms > 1000) recent.shift();
  });

  const ratio = (): number | null => {
    const first = recent[0];
    const last = recent[recent.length - 1];
    if (!running || first === undefined || last === undefined || last.ms <= first.ms) return null;
    return (last.time - first.time) / ((last.ms - first.ms) / 1000);
  };

  const state = (): FloodState => ({
    ...base.flood.stamp,
    running,
    stopped: stepping().find((run) => run.flood.stopped !== null)?.flood.stopped ?? null,
    ratio: ratio(),
    stepsLastFrame,
    pace,
    timeStep: base.flood.nextStep,
    cellSize: bed.grid.cellSize,
    cells: bed.grid.nx * bed.grid.ny,
    blockedCells: blockedCount,
    stepping: stepping().length,
    scenarioOn: scenarioIsOn,
    shownRun: scenarioIsOn ? 'scenario' : 'base',
  });

  return {
    runs,
    factor: request.factor,
    hasScenario: scenario !== null,
    start() {
      if (stepping().some((run) => run.flood.stopped !== null)) return;
      pacer.reset();
      previousMs = null;
      running = true;
      scene.keepDrawing(true);
    },
    pause() {
      running = false;
      scene.keepDrawing(false);
    },
    reset() {
      for (const run of runs) gpu.bracket(() => run.flood.reset());
      pacer.reset();
      recent.length = 0;
      scene.requestFrame();
    },
    scenarioOn() {
      if (scenario === null) throw new Error('flood: this place has no scenario');
      if (scenarioRun === null) {
        // Made now, at its first step: if the base's run has stepped, the two would not stand at the same step.
        if (base.flood.stamp.steps > 0) return 'needs a fresh start';
        scenarioRun = runOn('scenario', scenario.view, scenario.barriers);
        runs.push(scenarioRun);
      } else if (scenarioRun.flood.stamp.steps !== base.flood.stamp.steps) {
        return 'needs a fresh start';
      }
      scenarioIsOn = true;
      show('scenario');
      return 'on';
    },
    startBothAgain() {
      if (scenario === null) throw new Error('flood: this place has no scenario');
      if (scenarioRun === null) {
        scenarioRun = runOn('scenario', scenario.view, scenario.barriers);
        runs.push(scenarioRun);
      }
      for (const run of runs) gpu.bracket(() => run.flood.reset());
      pacer.reset();
      recent.length = 0;
      scenarioIsOn = true;
      show('scenario');
    },
    scenarioOff() {
      scenarioIsOn = false;
      show('base');
    },
    get shownRun() {
      return scenarioIsOn ? ('scenario' as const) : ('base' as const);
    },
    setPace(next) {
      pace = next;
      pacer = createPacer(next);
    },
    state,
    statusLine() {
      const now = state();
      const speed = now.ratio === null ? '' : `, ${now.ratio.toFixed(1)} times real time`;
      const condition =
        now.stopped !== null
          ? `stopped: the depth passed its cap of ${now.stopped.depthCap} m (found ${now.stopped.depth.toFixed(2)} m at ${now.stopped.time.toFixed(0)} s)`
          : now.running
            ? `running, ${now.stepsLastFrame} steps a frame${speed}`
            : 'paused';
      return `flood: ${now.time.toFixed(1)} s simulated, ${condition}; ${now.cellSize} m cells, ${now.cells} of them, ${now.blockedCells} blocked; ${now.stepping} run(s) stepping`;
    },
    advance(steps) {
      take(steps);
      scene.requestFrame();
      return base.flood.stamp.time;
    },
    dispose() {
      disposed = true;
      running = false;
      stopListening();
      for (const run of runs) {
        run.water.dispose();
        gpu.bracket(() => run.flood.dispose());
      }
    },
  };
}
