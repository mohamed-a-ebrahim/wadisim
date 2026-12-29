// modules/giro3d: the adapter that sets the lab's simulation in an existing
// engine's scene, Giro3D (ADR-015). It imports the engine, OpenLayers, three
// (bare, for what goes in Giro3D's scene; `three/webgpu` and `three/tsl` for the
// lab's renderer on Giro3D's context) and the kernel, and no other module: what
// it needs of the flood it declares, and the app wires the two.

export type { DrawnSolid, SolidsDeclaration, SolidsOfView, WallsDeclaration, WallsGeometry } from './site';
export { drawnSolids, groundAt, wallsGeometry, waterGeometry } from './site';
export type { EnginePick, EngineScene, EngineSceneOptions, EngineSite, EngineStyle, EngineWalls } from './scene';
export { createEngineScene } from './scene';
export type { DepthField, EngineWater, FieldPassHost, SharedGpu, WaterOptions } from './gpu';
export { shareGpu } from './gpu';
export { PINNED } from './pins';
