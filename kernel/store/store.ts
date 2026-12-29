// The store (docs/ARCHITECTURE.md sections 5.2 and 5.3; ADR-012, Accepted).
//
// The base is read-only: the layers it was built from are never changed. A
// scenario is an ordered list of change sets on top of the base, made by
// transactions. A transaction takes a list of changes in their data form and is
// applied whole or refused whole. Step 4 has two kinds of change: add a layer
// the base does not have, and remove features of a base layer by identity.
// `subscribe` waits for live editing (ADR-012, ruling 2).
//
// A view is the base, or the base with one scenario's changes, at one version.
// A view's layer keeps the base's indices: a removed feature keeps its index,
// and `present(index)` says it is not there. So a mesh whose vertices carry a
// feature index stays valid in every view. A view is a snapshot: a later
// transaction makes a new version and a new view, and an older view stays what
// it was.

import { createLayer } from './layer';
import type { FeatureId, Layer, LayerInput } from './layer';

/** The name of a scenario, given by whoever makes it. */
export type ScenarioId = string;

/** One change of a scenario (ADR-012, section 2). */
export type Change =
  | { readonly kind: 'addLayer'; readonly layer: LayerInput }
  | { readonly kind: 'removeFeatures'; readonly layer: string; readonly ids: readonly FeatureId[] };

/** What a transaction changed: what goes stale and what a representation updates. */
export interface ChangeSet {
  readonly scenario: ScenarioId;
  /** The scenario's version after the transaction: 1 after the first. */
  readonly version: number;
  /** One entry per change, in order. For an added layer, every identity it holds. */
  readonly touched: readonly { readonly layer: string; readonly kind: Change['kind']; readonly ids: readonly FeatureId[] }[];
}

/** A layer as a view sees it. */
export interface ViewLayer extends Layer {
  /** False for a feature the scenario removed; it keeps its index. */
  present(index: number): boolean;
  /** How many features are present. */
  readonly presentCount: number;
}

/** The base, or the base with a scenario's changes, at one version. */
export interface StoreView {
  /** Null: the base. */
  readonly scenario: ScenarioId | null;
  /** 0 for the base; the scenario's version otherwise. */
  readonly version: number;
  /** The base's layers, in their order, then the layers the scenario added, in theirs. */
  readonly layerNames: readonly string[];
  /** The layer called `name`. Throws when the view has none. */
  layer(name: string): ViewLayer;
}

/** The store is its own base view. */
export interface Store extends StoreView {
  readonly scenario: null;
  readonly version: 0;
  /** The base with no argument; a scenario's view at its current version with one. Throws for a scenario no transaction made. */
  view(scenario?: ScenarioId): StoreView;
  /** Applies the changes to the scenario, whole, or throws and changes nothing. A new scenario starts at version 0. */
  transaction(scenario: ScenarioId, changes: readonly Change[]): ChangeSet;
}

function checkIndex(length: number, index: number, what: string): void {
  if (!Number.isInteger(index) || index < 0 || index >= length) {
    throw new RangeError(`${what}: index ${index} is outside 0 to ${length - 1}`);
  }
}

/** A base layer seen through a view: every call goes to the layer, and `present` says what the view removed. */
function viewLayer(layer: Layer, removed: ReadonlySet<number> | null): ViewLayer {
  const count = layer.count;
  return Object.freeze({
    name: layer.name,
    count,
    columnNames: layer.columnNames,
    presentCount: count - (removed?.size ?? 0),
    indexOf: (id: FeatureId) => layer.indexOf(id),
    idAt: (index: number) => layer.idAt(index),
    column: (name: string) => layer.column(name),
    geometryAt: (index: number) => layer.geometryAt(index),
    present(index: number): boolean {
      checkIndex(count, index, `layer "${layer.name}"`);
      return removed === null || !removed.has(index);
    },
  });
}

interface ScenarioState {
  readonly version: number;
  /** Layers the scenario added, in order. */
  readonly added: readonly Layer[];
  /** Per base layer, the indices the scenario removed. */
  readonly removed: ReadonlyMap<string, ReadonlySet<number>>;
}

function makeView(scenario: ScenarioId | null, version: number, base: readonly Layer[], state: ScenarioState | null): StoreView {
  const layers = new Map<string, ViewLayer>();
  for (const layer of base) layers.set(layer.name, viewLayer(layer, state?.removed.get(layer.name) ?? null));
  for (const layer of state?.added ?? []) layers.set(layer.name, viewLayer(layer, null));
  const layerNames: readonly string[] = Object.freeze([...layers.keys()]);
  return Object.freeze({
    scenario,
    version,
    layerNames,
    layer(name: string): ViewLayer {
      const layer = layers.get(name);
      if (layer === undefined) {
        throw new Error(`store: no layer "${name}"${scenario === null ? '' : ` in scenario "${scenario}"`}; the layers are ${layerNames.join(', ')}`);
      }
      return layer;
    },
  });
}

/** Builds a store from layers. A repeated layer name is an error. */
export function createStore(layers: readonly Layer[]): Store {
  const byName = new Map<string, Layer>();
  for (const layer of layers) {
    if (byName.has(layer.name)) throw new Error(`store: duplicate layer "${layer.name}"`);
    byName.set(layer.name, layer);
  }
  const base = Object.freeze([...byName.values()]);
  const baseView = makeView(null, 0, base, null);
  const scenarios = new Map<ScenarioId, { state: ScenarioState; view: StoreView }>();

  const refuse = (scenario: ScenarioId, at: number | null, message: string): never => {
    throw new Error(`store: the transaction on scenario "${scenario}" is refused, and nothing is changed: ${at === null ? '' : `change ${at}: `}${message}`);
  };

  return Object.freeze({
    scenario: null,
    version: 0,
    layerNames: baseView.layerNames,
    layer: (name: string) => baseView.layer(name),

    view(scenario?: ScenarioId): StoreView {
      if (scenario === undefined) return baseView;
      const entry = scenarios.get(scenario);
      if (entry === undefined) throw new Error(`store: no scenario "${scenario}"; a scenario exists once a transaction has made it`);
      return entry.view;
    },

    transaction(scenario: ScenarioId, changes: readonly Change[]): ChangeSet {
      if (typeof scenario !== 'string' || scenario === '') throw new Error('store: a scenario is named by a non-empty string');
      if (!Array.isArray(changes) || changes.length === 0) refuse(scenario, null, 'a transaction holds at least one change');
      const before = scenarios.get(scenario)?.state ?? { version: 0, added: [], removed: new Map() };
      // Everything is checked and built on copies; the scenario is replaced only at the end.
      const added: Layer[] = [...before.added];
      const removed = new Map<string, Set<number>>();
      for (const [name, set] of before.removed) removed.set(name, new Set(set));
      const touched: { layer: string; kind: Change['kind']; ids: readonly FeatureId[] }[] = [];

      changes.forEach((change, at) => {
        if (change === null || typeof change !== 'object') refuse(scenario, at, 'a change is an object');
        if (change.kind === 'addLayer') {
          const name = change.layer?.name;
          if (byName.has(name)) refuse(scenario, at, `the base already has a layer "${name}"`);
          if (added.some((layer) => layer.name === name)) refuse(scenario, at, `the scenario already added a layer "${name}"`);
          let layer: Layer;
          try {
            layer = createLayer(change.layer);
          } catch (error) {
            return refuse(scenario, at, error instanceof Error ? error.message : String(error));
          }
          added.push(layer);
          touched.push({ layer: layer.name, kind: 'addLayer', ids: Object.freeze(Array.from({ length: layer.count }, (_, i) => layer.idAt(i))) });
          return;
        }
        if (change.kind === 'removeFeatures') {
          const layer = byName.get(change.layer);
          if (layer === undefined) {
            const what = added.some((candidate) => candidate.name === change.layer) ? 'is a layer the scenario added; only features of a base layer are removed' : 'is not a layer of the base';
            refuse(scenario, at, `"${change.layer}" ${what}`);
          }
          const base = layer as Layer;
          if (!Array.isArray(change.ids) || change.ids.length === 0) refuse(scenario, at, 'a removal names at least one identity');
          const set = removed.get(base.name) ?? new Set<number>();
          const here = new Set<FeatureId>();
          for (const id of change.ids) {
            if (here.has(id)) refuse(scenario, at, `identity "${id}" is named twice`);
            here.add(id);
            const index = base.indexOf(id);
            if (index < 0) refuse(scenario, at, `layer "${base.name}" has no feature "${id}"`);
            if (set.has(index)) refuse(scenario, at, `feature "${id}" of layer "${base.name}" is removed already`);
            set.add(index);
          }
          removed.set(base.name, set);
          touched.push({ layer: base.name, kind: 'removeFeatures', ids: Object.freeze([...change.ids]) });
          return;
        }
        refuse(scenario, at, `the kind "${String((change as { kind?: unknown }).kind)}" is not a change of step 4; a change is "addLayer" or "removeFeatures"`);
      });

      const state: ScenarioState = { version: before.version + 1, added, removed };
      scenarios.set(scenario, { state, view: makeView(scenario, state.version, base, state) });
      return Object.freeze({ scenario, version: state.version, touched: Object.freeze(touched) });
    },
  });
}
