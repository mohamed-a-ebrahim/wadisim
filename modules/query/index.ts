// modules/query: simulation results per feature, a scenario's barriers on a
// grid, and the comparison of two runs (ADR-011, ADR-012). It imports the
// kernel only: the flood's fields come in as the kernel's grid fields, the
// footprints and blocked cells from the app, as the flood gets them.

export type { LayerLink, Link, LinkInputs, LinkStatus, SolidsOfView } from './link';
export { buildLink, lineCells, lineLayersOf } from './link';
export type { Current, FeatureResult, ReachedFields, ResultTable, RunDescription, RunRecord } from './results';
export { ARRIVAL_MARK_M, arrivalIsMarked, canonicalJson, readResults, runIdentity, sha256Hex, staleReasons } from './results';
export type { Comparison, FeatureComparison } from './compare';
export { COMPARISON_NOISE_M, compareTables, recordsDiffer } from './compare';
export type { BarrierBed, BarrierDeclaration } from './bed';
export { barrierBed } from './bed';
