// modules/solids: the solids a site package declares, as a representation: any
// polygon layer with a base and a top column; and walls, a lines layer drawn as
// thin solids standing on the ground (a scenario's barriers, ADR-012). It
// imports the kernel and modules/render-three only. (Named `buildings` until
// step 2b session 2.)

export type { Triangulation } from './triangulate';
export { polygonArea, triangulatePolygon, triangulationArea } from './triangulate';
export type { SolidColumns, SolidsGeometry } from './geometry';
export { ROOF_AREA_TOLERANCE_M2, buildSolidsGeometry, interiorPoint, keepsOrientation, ringsOf } from './geometry';
export type { DrawnSolid, MeshVertex, Solids, SolidsOptions, SolidsStats } from './representation';
export { createSolids } from './representation';
export type { Walls, WallsGeometry, WallsOptions } from './walls';
export { buildWallsGeometry, createWalls, groundAt } from './walls';
