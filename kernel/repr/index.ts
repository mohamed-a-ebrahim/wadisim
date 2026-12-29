// kernel/repr: the representation contract (contract four), as fixed for step 2
// in docs/adr/007-representation-contract.md.

export type { FeatureRef, PickHit, PickRay, PickResult, Representation } from './repr';
export { createPickRay, pickNearest, rayDown } from './repr';
