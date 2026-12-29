// Results per feature (ADR-011, sections 3 and 5, Accepted): the two fields a
// run kept, reduced to every building and line of the link, with the record of
// the run they came from. Fresh or stale is asked, not stored.
//
// The fields come in as the kernel's `GridField`s; this module does not know
// the flood. What a building's largest depth means is declared with it: the
// largest depth in the open cells beside its walls over the run, at the grid's
// cell size; not the depth at its door or inside it.

import type { GridField, GridSpec } from '../../kernel/frame/index';
import type { RunStamp } from '../../kernel/sim/index';
import type { FeatureId, ScenarioId } from '../../kernel/store/index';
import type { Link, LinkStatus } from './link';

/**
 * A result's arrival is marked when its largest depth is within this of the
 * arrival depth, on either side (D-078): where the water levels off near the
 * arrival depth, the time it first reaches it is fragile, and so is "not
 * reached" just under it. Experiment 019 found such times minutes apart from
 * the Float64 reference's.
 */
export const ARRIVAL_MARK_M = 0.01;

/** True when a largest depth is within ARRIVAL_MARK_M of the arrival depth: the arrival, or its absence, is marked. */
export function arrivalIsMarked(largestDepth: number | null, arrivalDepth: number): boolean {
  return largestDepth !== null && Math.abs(largestDepth - arrivalDepth) <= ARRIVAL_MARK_M;
}

/** The two fields of a run, as the simulation gives them (the flood's `reached`). */
export interface ReachedFields {
  readonly arrivalDepth: number;
  /** The largest depth of each cell over the run, in metres. */
  readonly largest: GridField<Float32Array>;
  /** The simulated time the cell first reached the arrival depth; below 0: not reached. */
  readonly arrival: GridField<Float32Array>;
}

/** What made a run, so that it can be found again; all of it but the stamp and the session's `runId` makes its identity. */
export interface RunDescription {
  readonly solver: 'reference' | 'gpu-webgpu' | 'gpu-webgl2';
  /** The package: its site and the checksum of its inputs. */
  readonly package: { readonly siteId: string; readonly inputsSha256: string };
  /** The SHA-256 of the run's inputs, as canonical JSON (`canonicalJson`). */
  readonly inputsSha256: string;
  readonly scenario: { readonly id: ScenarioId; readonly version: number } | null;
  readonly grid: GridSpec;
  readonly stabiliserDepth: number;
  readonly depthCap: number;
  readonly arrivalDepth: number;
}

export interface RunRecord extends RunDescription {
  /** The simulation's own name of the run, for this session. */
  readonly runId: string;
  /** SHA-256 of the description: the same run made again has the same identity. */
  readonly identity: string;
  /** Steps and simulated time the fields were read at. */
  readonly stamp: RunStamp;
}

export interface FeatureResult {
  readonly layer: string;
  readonly id: FeatureId;
  readonly status: LinkStatus;
  /** Metres, the largest over its cells; null with no cell read. */
  readonly largestDepth: number | null;
  /** Simulated seconds, the earliest over its cells; null: not reached, or no cell read. */
  readonly arrival: number | null;
  /** The largest depth is within ARRIVAL_MARK_M of the arrival depth: the arrival (or "not reached") is fragile (D-078). */
  readonly arrivalMarked: boolean;
  /** Cells it is read in, and how many of them reached the arrival depth. */
  readonly cells: number;
  readonly cellsReached: number;
  /** A line's lengths, in metres: read; in blocked cells; off the grid; read in cells whose largest depth reached the question's depth. */
  readonly length?: { readonly read: number; readonly underSolids: number; readonly outside: number; readonly underWater: number };
}

export interface ResultTable {
  readonly run: RunRecord;
  readonly question: { readonly underWaterDepth: number };
  /** Every feature the link holds that is in its view, in the link's order of layers, then by index. */
  readonly features: readonly FeatureResult[];
}

/** JSON with the keys of every object sorted, so that the same value always gives the same text. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) => {
    if (inner === null || typeof inner !== 'object' || Array.isArray(inner)) return inner;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(inner).sort()) sorted[key] = (inner as Record<string, unknown>)[key];
    return sorted;
  });
}

/** The SHA-256 of a text, as lower-case hex, by the Web Crypto API of the browser and of Node. */
export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** The identity of a run: the same description gives the same identity in any session. */
export function runIdentity(description: RunDescription): Promise<string> {
  const { solver, package: pkg, inputsSha256, scenario, grid, stabiliserDepth, depthCap, arrivalDepth } = description;
  return sha256Hex(canonicalJson({ solver, package: pkg, inputsSha256, scenario, grid, stabiliserDepth, depthCap, arrivalDepth }));
}

const sameGrid = (a: GridSpec, b: GridSpec): boolean =>
  a.westE === b.westE && a.northN === b.northN && a.cellSize === b.cellSize && a.nx === b.nx && a.ny === b.ny;

/** Reduces the run's fields to every feature of the link (ADR-011, section 3). */
export function readResults(link: Link, fields: ReachedFields, run: RunRecord, question: { readonly underWaterDepth: number }): ResultTable {
  if (!sameGrid(fields.largest.grid, link.grid) || !sameGrid(fields.arrival.grid, link.grid)) throw new Error('query: the fields are not on the grid of the link');
  if (!sameGrid(run.grid, link.grid)) throw new Error("query: the run's grid is not the link's");
  if (fields.arrivalDepth !== run.arrivalDepth) throw new Error(`query: the fields were kept at an arrival depth of ${fields.arrivalDepth} m and the run's record says ${run.arrivalDepth} m`);
  const runScenario = run.scenario?.id ?? null;
  const runVersion = run.scenario?.version ?? 0;
  if (runScenario !== link.scenario || runVersion !== link.version) {
    throw new Error(`query: the run is of scenario ${String(runScenario)} at version ${runVersion}, and the link of ${String(link.scenario)} at version ${link.version}`);
  }
  if (!(question.underWaterDepth >= 0)) throw new Error('query: the depth of a question is a number of metres, 0 or more');
  const largest = fields.largest.values;
  const arrival = fields.arrival.values;
  const features: FeatureResult[] = [];
  for (const layer of link.layers) {
    for (let feature = 0; feature < layer.status.length; feature += 1) {
      const status = layer.status[feature];
      if (status === null || status === undefined) continue;
      let deepest = Number.NEGATIVE_INFINITY;
      let earliest = Number.POSITIVE_INFINITY;
      let reached = 0;
      let read = 0;
      let underWater = 0;
      const first = layer.start[feature] as number;
      const end = layer.start[feature + 1] as number;
      for (let k = first; k < end; k += 1) {
        const cell = layer.cells[k] as number;
        const depth = largest[cell] as number;
        const time = arrival[cell] as number;
        if (depth > deepest) deepest = depth;
        if (time >= 0) {
          reached += 1;
          if (time < earliest) earliest = time;
        }
        if (layer.lengths !== null) {
          const length = layer.lengths[k] as number;
          read += length;
          if (depth >= question.underWaterDepth) underWater += length;
        }
      }
      const cells = end - first;
      const id = link.layerIdAt(layer.layer, feature);
      const result: FeatureResult = {
        layer: layer.layer,
        id,
        status,
        largestDepth: cells > 0 ? deepest : null,
        arrival: reached > 0 ? earliest : null,
        arrivalMarked: arrivalIsMarked(cells > 0 ? deepest : null, fields.arrivalDepth),
        cells,
        cellsReached: reached,
        ...(layer.kind === 'lines'
          ? { length: { read, underSolids: layer.underSolids?.[feature] as number, outside: layer.outside?.[feature] as number, underWater } }
          : {}),
      };
      features.push(result);
    }
  }
  return { run, question: { underWaterDepth: question.underWaterDepth }, features };
}

/** What the table is checked against to say whether it is fresh. */
export interface Current {
  /** The simulation's run now. */
  readonly runId: string;
  /** The current version of the table's scenario, or null when the table is of the base. */
  readonly scenarioVersion: number | null;
  /** The checksum of the package's inputs now. */
  readonly packageInputsSha256: string;
}

/** Why a table is stale; an empty list when it is fresh (ADR-011, section 5). Stale is asked, not stored. */
export function staleReasons(table: ResultTable, current: Current): string[] {
  const reasons: string[] = [];
  if (table.run.runId !== current.runId) reasons.push(`its run ${table.run.runId} is not the current run ${current.runId}`);
  const version = table.run.scenario?.version ?? null;
  if (version !== current.scenarioVersion) reasons.push(`its scenario is at version ${String(version)} and is now at ${String(current.scenarioVersion)}`);
  if (table.run.package.inputsSha256 !== current.packageInputsSha256) reasons.push('it is of another package');
  return reasons;
}
