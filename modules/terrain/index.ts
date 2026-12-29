// modules/terrain: the terrain of a site as a representation. It imports the kernel
// and modules/render-three only.

export { blockClassShares, renderFactorFor, terrainTriangles } from './render-grid';
export type { RenderBudget, RenderFactorChoice } from './render-grid';
export type { TerrainChunk } from './mesh';
export { buildChunk, chunkClassColors, chunkWindows, upDirection } from './mesh';
export type { Terrain, TerrainOptions, TerrainStats, WorldBounds } from './representation';
export { createTerrain } from './representation';
