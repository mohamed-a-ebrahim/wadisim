// kernel/frame: the spatial frame (contract one) and the raster convention.

export type { FrameBbox, FrameOrigin, FrameSpec, GridWindow, SpatialFrame, Vec3, WorldPoint } from './frame';
export { createFrame, gridToLocalArray, requireVerticalDatum, toLocalArray } from './frame';

export type { GridField, GridSpec, GridValues } from './grid';
export {
  blockMean,
  cellAt,
  cellBounds,
  cellCentre,
  cellCentreE,
  cellCentreN,
  cellCount,
  cellIndex,
  cellIndexAt,
  coarseGrid,
  columnAt,
  createGridField,
  createGridSpec,
  gridBounds,
  isInsideGrid,
  polygonCells,
  rowAt,
} from './grid';
