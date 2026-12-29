// modules/flood: the flood as a simulation (kernel/sim), in two solvers of one
// scheme: the Float64 reference on the CPU and render-target passes on the GPU.
// It imports the kernel, `three/webgpu` and `three/tsl`, and no other module.

export {
  ALPHA,
  BLOCKED_ABOVE_M,
  DRY_DEPTH_M,
  EDGE_RELAX_0,
  GRAVITY,
  GUARD_BLOCK,
  INTERVAL_STEPS,
  MAX_CAP_OVER_DEPTH,
  MAX_INFLOWS,
  THETA_0,
  constantTable,
  createLayout,
  createSourceRelease,
  sourceUnit,
  stabiliserFor,
  tableAt,
  timeStepFor,
} from './scheme';
export type {
  BoundarySegment,
  Edge,
  FloodDischarge,
  FloodDomain,
  FloodInputs,
  FloodReached,
  FloodReadings,
  FloodStop,
  FloodVolumes,
  GridSource,
  Layout,
  SourceRelease,
  Stabiliser,
  Table,
} from './scheme';
export { blockedCells, coarsenBlocked } from './blocked';
export type { PolygonRings } from './blocked';
export { createReferenceFlood } from './reference';
export type { Extreme, ReferenceFlood, ReferenceOptions, StepCounters } from './reference';
export { createGpuFlood } from './gpu';
export type { DepthTexture, DischargeTexture, GpuFlood, PassHost } from './gpu';
