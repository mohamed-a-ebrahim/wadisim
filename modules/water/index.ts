// modules/water: the water of a simulation's depth field as a representation.
// It imports the kernel and modules/render-three only.

export type { Water, WaterOptions, WaterStats } from './representation';
export { buildWaterMesh, createWater, latticeIndices } from './representation';
