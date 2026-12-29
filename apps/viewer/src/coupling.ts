// The viewer's results per feature and its scenario (step 4 session 2; ADR-011,
// ADR-012): a scenario loaded from its file into the store and the scene, the
// query's link and table for each run, the comparison of the two runs, and
// what the panel shows of them. The app composes modules and shows what they
// return; the rules of which cells a feature is read in, of a barrier's cells
// and of a comparison are the query's.
//
// URL parameters (with a flood, flood.ts):
//   scenario=FILE      a scenario of the site, data/scenarios/<site-id>/FILE,
//                      served by the dev server at /scenarios/ (vite.config.ts)
//   underwater=METRES  the depth of a road's length under water (default 0.30)

import { cellIndexAt } from '../../../kernel/frame/index';
import type { FeatureRef } from '../../../kernel/repr/index';
import type { ChangeSet, StoreView } from '../../../kernel/store/index';
import { loadScenario, packageInputsSha256 } from '../../../modules/io-site/index';
import type { ScenarioFile } from '../../../modules/io-site/index';
import { buildLink, canonicalJson, compareTables, readResults, runIdentity, sha256Hex, staleReasons } from '../../../modules/query/index';
import type { Comparison, FeatureComparison, FeatureResult, Link, ResultTable, RunDescription, RunRecord } from '../../../modules/query/index';
import { createWalls } from '../../../modules/solids/index';
import type { Walls } from '../../../modules/solids/index';
import { LINE_COLOR } from './composition';
import type { Scene } from './composition';
import type { FloodControl, FloodRequest, FloodRun } from './flood';

// Drawing choices and the default question, not values of a site.
const DEFAULT_UNDER_WATER_M = 0.3;
const WALL_COLOR = 0xc0392b;
const WALL_SELECTED_COLOR = 0xff8a1f;
/** A barrier is drawn as a wall of this thickness (ADR-013): a body that stands on the ground. */
const WALL_WIDTH_M = 0.5;
/** ADR-011, section 6: one plain colour per class of largest depth, and one for no reading. */
const DEPTH_CLASSES: readonly { readonly below: number; readonly color: number; readonly label: string }[] = [
  { below: 0.001, color: 0xe2dccd, label: 'dry' },
  { below: 0.1, color: 0xc9e3f2, label: 'under 0.1 m' },
  { below: 0.3, color: 0x7fb6dd, label: '0.1 to 0.3 m' },
  { below: 1, color: 0x3a7fc0, label: '0.3 to 1 m' },
  { below: Number.POSITIVE_INFINITY, color: 0x1b3f8f, label: 'over 1 m' },
];
const NO_READING_COLOR = 0x8a8a8a;
/** While a run goes, its results are read at most this often (ADR-011, section 1). */
const READ_EVERY_MS = 1000;

export interface CouplingRequest {
  readonly scenarioFile: string | null;
  readonly underWaterDepth: number;
}

export function couplingRequestFrom(params: URLSearchParams): CouplingRequest {
  const text = params.get('underwater') ?? String(DEFAULT_UNDER_WATER_M);
  const underWaterDepth = Number(text);
  if (!(underWaterDepth >= 0)) throw new Error(`coupling: underwater must be a number of metres, got "${text}"`);
  return { scenarioFile: params.get('scenario'), underWaterDepth };
}

/** A scenario loaded into the store and the scene. */
export interface LoadedScenario {
  readonly file: ScenarioFile;
  readonly changes: ChangeSet;
  readonly view: StoreView;
  readonly walls: readonly Walls[];
}

/**
 * Loads a scenario's file, makes its transaction in the store, applies its
 * changes to the scene's representations (a removal hides its features), and
 * draws its barriers as walls. Refused whole on another package.
 */
export async function loadScenarioInto(scene: Scene, fileName: string): Promise<LoadedScenario> {
  const { site, host } = scene;
  const file = await loadScenario(`/scenarios/${site.manifest.siteId}/${fileName}`, site.manifest);
  const changes = site.store.transaction(file.id, file.changes);
  const view = site.store.view(file.id);
  scene.terrain.apply(changes);
  for (const entry of scene.solids) entry.representation.apply(changes);
  for (const entry of scene.lines) entry.representation.apply(changes);
  const walls: Walls[] = [];
  for (const barrier of file.barriers) {
    const wall = createWalls(host, {
      layer: barrier.layer,
      height: barrier.height,
      ground: site.terrain.heights,
      color: WALL_COLOR,
      selectedColor: WALL_SELECTED_COLOR,
      width: WALL_WIDTH_M,
    });
    await wall.build(view, site.frame);
    host.addRepresentation(wall);
    walls.push(wall);
  }
  return { file, changes, view, walls };
}

/** One run's results: its link, its record and its latest table. */
export interface RunResults {
  readonly run: FloodRun;
  readonly link: Link;
  readonly description: RunDescription;
  readonly identity: string;
  table: ResultTable | null;
}

export interface Coupling {
  readonly runs: readonly RunResults[];
  readonly underWaterDepth: number;
  /** Reads every run's fields and makes their tables and the comparison. One read at a time. */
  read(): Promise<void>;
  /** Called every frame by the app: reads while the flood runs, at most once a second. */
  tick(nowMs: number, running: boolean): void;
  readonly comparison: Comparison | null;
  /** Why a run's table is stale, or an empty list. */
  staleOf(results: RunResults): string[];
  /** The line features read in the simulation cell that holds a point. */
  linesAtPoint(e: number, n: number): FeatureRef[];
  /** A feature's result in each run (null where it is not in that run's view), and their comparison. */
  resultOf(ref: FeatureRef): { readonly results: readonly (FeatureResult | null)[]; readonly comparison: FeatureComparison | null };
  /** Lines by their length under water in the shown run, longest first. */
  linesUnderWater(limit: number): FeatureResult[];
  /** Milliseconds the links took to build, per run. */
  readonly linkMs: readonly number[];
  /** The run whose results colour the buildings and the roads: the one whose water is shown. */
  showRun(name: FloodRun['name']): void;
}

/** Builds the link of every run and the record it is identified by. A start-up moment (ADR-011, ruling 5). */
export async function composeCoupling(scene: Scene, flood: FloodControl, request: FloodRequest, coupling: CouplingRequest): Promise<Coupling> {
  const { site, host } = scene;
  const arrivalDepth = request.inputs.arrivalDepth;
  if (arrivalDepth === undefined) throw new Error('coupling: the flood keeps nothing to read (arrival=off)');
  const packageSha = await packageInputsSha256(site.manifest);
  const inputsSha256 = await sha256Hex(canonicalJson({ inputs: request.inputs, simulationFactor: flood.factor }));
  const solver = host.backend === 'webgpu' ? ('gpu-webgpu' as const) : ('gpu-webgl2' as const);
  const runs: RunResults[] = [];
  for (const run of flood.runs) {
    const link = buildLink({ view: run.view, packageGrid: site.terrain.heights.grid, factor: flood.factor, blocked: run.blocked, solids: run.solids });
    const description: RunDescription = {
      solver,
      package: { siteId: site.manifest.siteId, inputsSha256: packageSha },
      inputsSha256,
      scenario: run.view.scenario === null ? null : { id: run.view.scenario, version: run.view.version },
      grid: link.grid,
      stabiliserDepth: request.inputs.stabiliserDepth,
      depthCap: request.inputs.depthCap,
      arrivalDepth,
    };
    runs.push({ run, link, description, identity: await runIdentity(description), table: null });
  }
  let shown = runs[runs.length - 1] as RunResults;
  let comparison: Comparison | null = null;
  let reading: Promise<void> | null = null;
  let lastReadMs = Number.NEGATIVE_INFINITY;
  let wasRunning = false;

  const staleOf = (results: RunResults): string[] => {
    if (results.table === null) return ['not read yet'];
    const scenario = results.run.view.scenario;
    return staleReasons(results.table, {
      runId: results.run.flood.runId,
      scenarioVersion: scenario === null ? null : site.store.view(scenario).version,
      packageInputsSha256: packageSha,
    });
  };

  /**
   * Colours every building and every road of the shown run by its class of
   * largest depth (ADR-011, section 6; roads since they are drawn, ADR-013). A
   * dry road, or one with no reading, keeps the plain colour of roads.
   */
  const colour = (): void => {
    const table = shown.table;
    if (table === null) return;
    const solidsByLayer = new Map(scene.solids.map((entry) => [entry.featureLayer, entry.representation]));
    const linesByLayer = new Map(scene.lines.map((entry) => [entry.layer, entry.representation]));
    for (const result of table.features) {
      const depth = result.largestDepth;
      const depthClass = depth === null ? null : (DEPTH_CLASSES.find((entry) => depth < entry.below) ?? null);
      const solids = solidsByLayer.get(result.layer);
      if (solids !== undefined) solids.setFeatureColor(result.id, depthClass?.color ?? NO_READING_COLOR);
      const lines = linesByLayer.get(result.layer);
      if (lines !== undefined) lines.setFeatureColor(result.id, depthClass === null || depthClass === DEPTH_CLASSES[0] ? LINE_COLOR : depthClass.color);
    }
  };

  const readNow = async (): Promise<void> => {
    // Every run is read at the same step: nothing steps between the reads.
    const readings = await Promise.all(runs.map((results) => results.run.flood.read('reached')));
    readings.forEach((reading, k) => {
      const results = runs[k] as RunResults;
      const record: RunRecord = { ...results.description, runId: reading.stamp.runId, identity: results.identity, stamp: reading.stamp };
      results.table = readResults(results.link, reading.value, record, { underWaterDepth: coupling.underWaterDepth });
    });
    const [a, b] = runs;
    comparison = a?.table && b?.table ? compareTables(a.table, b.table) : null;
    colour();
  };

  const read = (): Promise<void> => {
    if (reading === null) {
      reading = readNow().finally(() => {
        reading = null;
      });
    }
    return reading;
  };

  return {
    runs,
    underWaterDepth: coupling.underWaterDepth,
    get comparison() {
      return comparison;
    },
    linkMs: runs.map((results) => results.link.buildMs),
    showRun(name: FloodRun['name']): void {
      const found = runs.find((results) => results.run.name === name);
      if (found === undefined) throw new Error(`coupling: no run "${name}"`);
      shown = found;
      colour();
    },
    read,
    tick(nowMs: number, running: boolean): void {
      const paused = wasRunning && !running;
      wasRunning = running;
      if (reading !== null) return;
      if (paused || (running && nowMs - lastReadMs >= READ_EVERY_MS)) {
        lastReadMs = nowMs;
        void read();
      }
    },
    staleOf,
    linesAtPoint(e: number, n: number): FeatureRef[] {
      const cell = cellIndexAt(shown.link.grid, e, n);
      return cell < 0 ? [] : shown.link.linesAt(cell);
    },
    resultOf(ref: FeatureRef) {
      const results = runs.map((entry) => entry.table?.features.find((result) => result.layer === ref.layer && result.id === ref.id) ?? null);
      const change = comparison?.both.find((entry) => entry.layer === ref.layer && entry.id === ref.id) ?? null;
      return { results, comparison: change };
    },
    linesUnderWater(limit: number): FeatureResult[] {
      const table = shown.table;
      if (table === null) return [];
      return table.features
        .filter((result) => result.length !== undefined && result.length.underWater > 0)
        .sort((x, y) => (y.length?.underWater ?? 0) - (x.length?.underWater ?? 0))
        .slice(0, limit);
    },
  };
}

// --- what the panel shows, in words a person reads ---------------------------------

/** A run's name for a person: the place as it is, or with its scenario. */
export function runLabel(results: RunResults): string {
  return results.run.view.scenario === null ? 'As it is' : `With ${results.run.view.scenario}`;
}

/** Seconds of simulated time as minutes and seconds. */
export function clock(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds - 60 * m);
  return s === 60 ? `${m + 1} min 0 s` : `${m} min ${s} s`;
}

const STATUS_WORDS: Record<string, string> = {
  read: 'measured in the open ground along it',
  'read in its outline': 'measured inside its outline (too small to hold back water on the flood grid)',
  enclosed: 'no open ground beside it on the flood grid (enclosed)',
  'under solids': 'it runs under buildings',
  'outside the grid': 'outside the flood area',
  'no cell': 'too small for the flood grid',
};

/** A table of a feature's flood results: a label, then one value per run. */
export interface ResultTableView {
  /** One heading per run. */
  readonly runs: readonly string[];
  readonly rows: readonly { readonly label: string; readonly values: readonly string[] }[];
  /** What the scenario changed, in a sentence or two; empty without a scenario. */
  readonly change: readonly string[];
  /** Notes under the table: what a number means, and whether it is out of date. */
  readonly notes: readonly string[];
}

/** A feature's flood results in each run, side by side, and the change, in words a person reads. */
export function resultView(coupling: Coupling, ref: FeatureRef): ResultTableView {
  const { results, comparison } = coupling.resultOf(ref);
  const arrivalDepth = coupling.runs[0]?.description.arrivalDepth ?? 0;
  const arrivalCm = `${Math.round(arrivalDepth * 100)} cm`;
  const notes: string[] = [];
  const isLine = results.some((result) => result?.length !== undefined);
  const value = (k: number, what: (result: FeatureResult) => string): string => {
    const entry = coupling.runs[k] as RunResults;
    if (entry.table === null) return 'not read yet';
    const result = results[k] ?? null;
    return result === null ? 'not in this case' : what(result);
  };
  const rows: { label: string; values: string[] }[] = [];
  const each = (label: string, what: (result: FeatureResult) => string): void => {
    rows.push({ label, values: coupling.runs.map((_entry, k) => value(k, what)) });
  };
  rows.push({ label: 'Results at', values: coupling.runs.map((entry) => (entry.table === null ? 'not read yet' : `${clock(entry.table.run.stamp.time)} of the flood`)) });
  each(isLine ? 'Highest water on it' : 'Highest water beside it', (result) => (result.largestDepth === null ? 'not measured' : `${result.largestDepth.toFixed(2)} m`));
  let marked = false;
  each(`Water first ${arrivalCm} deep`, (result) => {
    if (result.arrivalMarked) marked = true;
    const time = result.arrival === null ? 'not reached' : `after ${clock(result.arrival)}`;
    return result.arrivalMarked ? `${time} (uncertain)` : time;
  });
  if (isLine) {
    each(`Length under ${Math.round(coupling.underWaterDepth * 100)} cm of water or more`, (result) =>
      result.length === undefined ? '' : `${result.length.underWater.toFixed(0)} of ${result.length.read.toFixed(0)} m`,
    );
  }
  each('How it is measured', (result) => STATUS_WORDS[result.status] ?? result.status);
  const change: string[] = [];
  if (comparison !== null && coupling.runs.length === 2) {
    const name = runLabel(coupling.runs[1] as RunResults).replace(/^With /, '');
    const depth = comparison.largestDepthChange;
    if (depth !== null) {
      change.push(
        comparison.overNoise
          ? `${name} changes its highest water by ${depth >= 0 ? '+' : ''}${depth.toFixed(2)} m.`
          : `${name} changes its highest water by under 5 cm (${depth >= 0 ? '+' : ''}${depth.toFixed(3)} m): too small to be read as its effect.`,
      );
    }
    if (comparison.arrivalChange !== null) {
      const later = comparison.arrivalChange;
      change.push(Math.abs(later) < 0.5 ? `The water reaches ${arrivalCm} at the same time.` : `The water reaches ${arrivalCm} ${clock(Math.abs(later))} ${later > 0 ? 'later' : 'earlier'}.`);
    } else if (comparison.reached !== 'both') {
      change.push(comparison.reached === 'neither' ? `The water reaches ${arrivalCm} in neither case.` : `The water reaches ${arrivalCm} only ${comparison.reached === 'a only' ? 'as it is' : `with ${name}`}.`);
    }
    if (comparison.underWaterChange !== null && Math.abs(comparison.underWaterChange) >= 0.5) {
      change.push(`Its length under water changes by ${comparison.underWaterChange >= 0 ? '+' : ''}${comparison.underWaterChange.toFixed(0)} m.`);
    }
  }
  if (!isLine) notes.push('Highest water beside a building: the deepest water in the flood grid\'s cells along its walls during the flood. It is not the depth at its door or inside it.');
  if (marked) notes.push(`Uncertain: the highest water there is within 1 cm of ${arrivalCm}, so the moment it first reaches ${arrivalCm} is fragile.`);
  for (const entry of coupling.runs) {
    if (entry.table !== null && coupling.staleOf(entry).length > 0) {
      notes.push(`${runLabel(entry)}: these results are from before the flood was reset or changed. Run the flood again to update them.`);
    }
  }
  return { runs: coupling.runs.map(runLabel), rows, change, notes };
}

/** The legend of the buildings' and roads' colours. */
export function legendItems(): { color: number; label: string }[] {
  return [...DEPTH_CLASSES.map((entry) => ({ color: entry.color, label: entry.label })), { color: NO_READING_COLOR, label: 'not measured' }];
}
