// modules/lines: a `lines` layer drawn as ribbons draped on the ground, picked
// by identity (ADR-013, ruling 4 of the brief of step 5 session 1), and bodies
// on the draped lines, such as the traffic's vehicles (ADR-014). It imports
// the kernel and modules/render-three only: the fourth module of the named
// list that may (architecture section 2).

export type { DrapeOptions, RibbonGeometry } from './drape';
export { buildRibbons, densify, groundBilinear } from './drape';
export type { Lines, LinesOptions, LinesStats } from './representation';
export { createLines } from './representation';
export type { Bodies, BodiesOptions, BodiesStats } from './bodies';
export { createBodies } from './bodies';
