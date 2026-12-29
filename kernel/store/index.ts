// kernel/store: the feature store (contract two): the read-only base, and
// scenarios on it (ADR-012).

export type {
  BooleanColumn,
  CategoryColumn,
  Column,
  ColumnInput,
  ColumnType,
  FeatureId,
  Geometry,
  GeometryInput,
  GeometryKind,
  Layer,
  LayerInput,
  NumberColumn,
} from './layer';
export { booleanColumn, categoryColumn, createLayer, numberColumn, polygonsOf } from './layer';

export type { Change, ChangeSet, ScenarioId, Store, StoreView, ViewLayer } from './store';
export { createStore } from './store';
