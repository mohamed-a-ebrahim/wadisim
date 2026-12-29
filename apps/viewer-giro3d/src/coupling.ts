// The viewer's results per feature and its scenario on the existing engine
// (ADR-011, ADR-012, ADR-015): a scenario loaded from its file into the store
// and its barriers drawn by the adapter, the query's link and table for each
// run, the comparison of the two runs, and what the panel shows of them. The
// rules of which cells a feature is read in, of a barrier's cells and of a
// comparison are the query's.
//
// Copied from apps/viewer/src/coupling.ts: the depth classes and their colours,
// the record of a run, the reading at most once a second, the colouring of the
// shown run, `clock`, `runLabel`, the status words, `resultView` and
// `legendItems`, as they are. New: a run's results are made when its run is
// (the scenario's when a person turns it on, ruling 8); only the runs that
// step are read; the comparison is made only when both runs stand at the same
// step; colours and barriers go through the adapter.
//
// URL parameter, for drivers: underwater=METRES, the depth of a road's length
// under water (default 0.30).

import { cellIndexAt } from '../../../kernel/frame/index';
import type { FeatureRef } from '../../../kernel/repr/index';
import type { ChangeSet, StoreView } from '../../../kernel/store/index';
import type { EngineScene, EngineWalls, SharedGpu } from '../../../modules/giro3d/index';
import { loadScenario, packageInputsSha256 } from '../../../modules/io-site/index';
import type { ScenarioFile, Site } from '../../../modules/io-site/index';
import { buildLink, canonicalJson, compareTables, readResults, runIdentity, sha256Hex, staleReasons } from '../../../modules/query/index';
import type { Comparison, FeatureComparison, FeatureResult, Link, ResultTable, RunDescription, RunRecord } from '../../../modules/query/index';
import type { FloodControl, FloodRequest, FloodRun } from './flood';

// Drawing choices and the default question, not values of a site.
const DEFAULT_UNDER_WATER_M = 0.3;
/** A barrier is drawn as a wall of this thickness, reaching this far under the ground (the lab's viewer's). */
const WALL_WIDTH_M = 0.5;
const WALL_FOOT_M = 0.5;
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

export function underWaterDepthFrom(params: URLSearchParams): number {
  const text = params.get('underwater') ?? String(DEFAULT_UNDER_WATER_M);
  const depth = Number(text);
  if (!(depth >= 0)) throw new Error(`coupling: underwater must be a number of metres, got "${text}"`);
  return depth;
}

/** A scenario loaded into the store, its barriers drawn and hidden until it is turned on. */
export interface LoadedScenario {
  readonly file: ScenarioFile;
  readonly changes: ChangeSet;
  readonly view: StoreView;
  readonly walls: readonly EngineWalls[];
}

/** Loads a scenario's file, makes its transaction in the store, and draws its barriers, hidden. Refused whole on another package. */
export async function loadScenarioInto(scene: EngineScene, site: Site, fileName: string): Promise<LoadedScenario> {
  const file = await loadScenario(`/scenarios/${site.manifest.siteId}/${fileName}`, site.manifest);
  const changes = site.store.transaction(file.id, file.changes);
  const view = site.store.view(file.id);
  const walls = file.barriers.map((barrier) => {
    const drawn = scene.addWalls(view, barrier, site.terrain.heights, WALL_WIDTH_M, WALL_FOOT_M);
    drawn.setVisible(false);
    return drawn;
  });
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
  /** The base's results, then the scenario's once its run is made. */
  readonly runs: readonly RunResults[];
  readonly underWaterDepth: number;
  /** Reads the fields of every run that steps and makes their tables and the comparison. One read at a time. */
  read(): Promise<void>;
  /** Called by the app every frame: reads while the flood runs, at most once a second, and when it is paused. */
  tick(nowMs: number, running: boolean): void;
  readonly comparison: Comparison | null;
  staleOf(results: RunResults): string[];
  /** The line features read in the simulation cell that holds a point. */
  linesAtPoint(e: number, n: number): FeatureRef[];
  /** A feature's result in each run shown side by side, and their comparison. */
  resultOf(ref: FeatureRef): { readonly results: readonly (FeatureResult | null)[]; readonly comparison: FeatureComparison | null };
  /** The runs a person reads side by side: the base's, and the scenario's while it is on. */
  shownRuns(): readonly RunResults[];
  linesUnderWater(limit: number): FeatureResult[];
  readonly linkMs: readonly number[];
}

/** The link and the record of every run, made with the run; the scenario's when it appears (ruling 8). */
export async function composeCoupling(scene: EngineScene, gpu: SharedGpu, site: Site, flood: FloodControl, request: FloodRequest, underWaterDepth: number): Promise<Coupling> {
  const arrivalDepth = request.inputs.arrivalDepth;
  if (arrivalDepth === undefined) throw new Error('coupling: the flood keeps nothing to read (arrival=off)');
  const packageSha = await packageInputsSha256(site.manifest);
  const inputsSha256 = await sha256Hex(canonicalJson({ inputs: request.inputs, simulationFactor: flood.factor }));
  const runs: RunResults[] = [];
  const linkMs: number[] = [];

  /** The results of every run the flood has, made for a run when it first appears. */
  const resultsOfRuns = async (): Promise<void> => {
    for (const run of flood.runs) {
      if (runs.some((results) => results.run === run)) continue;
      const link = buildLink({ view: run.view, packageGrid: site.terrain.heights.grid, factor: flood.factor, blocked: run.blocked, solids: run.solids });
      const description: RunDescription = {
        solver: 'gpu-webgl2',
        package: { siteId: site.manifest.siteId, inputsSha256: packageSha },
        inputsSha256,
        scenario: run.view.scenario === null ? null : { id: run.view.scenario, version: run.view.version },
        grid: link.grid,
        stabiliserDepth: request.inputs.stabiliserDepth,
        depthCap: request.inputs.depthCap,
        arrivalDepth,
      };
      runs.push({ run, link, description, identity: await runIdentity(description), table: null });
      linkMs.push(link.buildMs);
    }
  };
  await resultsOfRuns();

  let comparison: Comparison | null = null;
  let reading: Promise<void> | null = null;
  let lastReadMs = Number.NEGATIVE_INFINITY;
  let wasRunning = false;
  const shownRuns = (): RunResults[] => runs.filter((results) => results.run.name === 'base' || flood.state().scenarioOn);
  const shown = (): RunResults => {
    const list = shownRuns();
    return list[list.length - 1] as RunResults;
  };

  const staleOf = (results: RunResults): string[] => {
    if (results.table === null) return ['not read yet'];
    const scenario = results.run.view.scenario;
    return staleReasons(results.table, {
      runId: results.run.flood.runId,
      scenarioVersion: scenario === null ? null : site.store.view(scenario).version,
      packageInputsSha256: packageSha,
    });
  };

  /** Colours every building and road by its class of largest depth in the shown run (ADR-011, section 6); a dry road keeps the plain colour of roads. */
  const colour = (): void => {
    const table = shown().table;
    if (table === null) return;
    for (const result of table.features) {
      const depth = result.largestDepth;
      const depthClass = depth === null ? null : (DEPTH_CLASSES.find((entry) => depth < entry.below) ?? null);
      const isLine = result.length !== undefined;
      scene.setFeatureColor({ layer: result.layer, id: result.id }, isLine ? (depthClass === null || depthClass === DEPTH_CLASSES[0] ? null : depthClass.color) : (depthClass?.color ?? NO_READING_COLOR));
    }
    scene.commitColors();
  };

  const readNow = async (): Promise<void> => {
    await resultsOfRuns();
    // Every run that steps is read at the same step: nothing steps between the reads.
    const reading = shownRuns();
    const readings = await Promise.all(reading.map((results) => gpu.bracket(() => results.run.flood.read('reached'))));
    readings.forEach((value, k) => {
      const results = reading[k] as RunResults;
      const record: RunRecord = { ...results.description, runId: value.stamp.runId, identity: results.identity, stamp: value.stamp };
      results.table = readResults(results.link, value.value, record, { underWaterDepth });
    });
    const [a, b] = reading;
    comparison = null;
    if (a?.table && b?.table && a.table.run.stamp.steps === b.table.run.stamp.steps) comparison = compareTables(a.table, b.table);
    colour();
  };

  const read = (): Promise<void> => {
    reading ??= readNow().finally(() => {
      reading = null;
    });
    return reading;
  };

  return {
    runs,
    underWaterDepth,
    get comparison() {
      return comparison;
    },
    linkMs,
    read,
    tick(nowMs, running) {
      const paused = wasRunning && !running;
      wasRunning = running;
      if (reading !== null) return;
      if (paused || (running && nowMs - lastReadMs >= READ_EVERY_MS)) {
        lastReadMs = nowMs;
        void read();
      }
    },
    staleOf,
    shownRuns,
    linesAtPoint(e, n) {
      const link = shown().link;
      const cell = cellIndexAt(link.grid, e, n);
      return cell < 0 ? [] : link.linesAt(cell);
    },
    resultOf(ref) {
      const results = shownRuns().map((entry) => entry.table?.features.find((result) => result.layer === ref.layer && result.id === ref.id) ?? null);
      const change = shownRuns().length === 2 ? (comparison?.both.find((entry) => entry.layer === ref.layer && entry.id === ref.id) ?? null) : null;
      return { results, comparison: change };
    },
    linesUnderWater(limit) {
      const table = shown().table;
      if (table === null) return [];
      return table.features
        .filter((result) => result.length !== undefined && result.length.underWater > 0)
        .sort((x, y) => (y.length?.underWater ?? 0) - (x.length?.underWater ?? 0))
        .slice(0, limit);
    },
  };
}

// --- what the panel shows, in words a person reads (copied as it is) -------------------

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
  readonly runs: readonly string[];
  readonly rows: readonly { readonly label: string; readonly values: readonly string[] }[];
  readonly change: readonly string[];
  readonly notes: readonly string[];
}

/** A feature's flood results in each run shown, side by side, and the change, in words a person reads. */
export function resultView(coupling: Coupling, ref: FeatureRef): ResultTableView {
  const { results, comparison } = coupling.resultOf(ref);
  const runs = coupling.shownRuns();
  const arrivalDepth = runs[0]?.description.arrivalDepth ?? 0;
  const arrivalCm = `${Math.round(arrivalDepth * 100)} cm`;
  const notes: string[] = [];
  const isLine = results.some((result) => result?.length !== undefined);
  const value = (k: number, what: (result: FeatureResult) => string): string => {
    const entry = runs[k] as RunResults;
    if (entry.table === null) return 'not read yet';
    const result = results[k] ?? null;
    return result === null ? 'not in this case' : what(result);
  };
  const rows: { label: string; values: string[] }[] = [];
  const each = (label: string, what: (result: FeatureResult) => string): void => {
    rows.push({ label, values: runs.map((_entry, k) => value(k, what)) });
  };
  rows.push({ label: 'Results at', values: runs.map((entry) => (entry.table === null ? 'not read yet' : `${clock(entry.table.run.stamp.time)} of the flood`)) });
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
  if (comparison !== null && runs.length === 2) {
    const name = runLabel(runs[1] as RunResults).replace(/^With /, '');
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
  if (!isLine) notes.push("Highest water beside a building: the deepest water in the flood grid's cells along its walls during the flood. It is not the depth at its door or inside it.");
  if (marked) notes.push(`Uncertain: the highest water there is within 1 cm of ${arrivalCm}, so the moment it first reaches ${arrivalCm} is fragile.`);
  for (const entry of runs) {
    if (entry.table !== null && coupling.staleOf(entry).length > 0) {
      notes.push(`${runLabel(entry)}: these results are from before the flood was reset or changed. Run the flood again to update them.`);
    }
  }
  return { runs: runs.map(runLabel), rows, change, notes };
}

/** The legend of the buildings' and roads' colours. */
export function legendItems(): { color: number; label: string }[] {
  return [...DEPTH_CLASSES.map((entry) => ({ color: entry.color, label: entry.label })), { color: NO_READING_COLOR, label: 'not measured' }];
}
