import { describe, expect, it } from 'vitest';
import { createFrame, createGridField, createGridSpec } from '../../kernel/frame/index';
import { buildWaterMesh, latticeIndices } from './representation';

describe('the water mesh', () => {
  const frame = createFrame({
    horizontalCrs: 'EPSG:0000',
    verticalDatum: null,
    origin: { e: 500000, n: 4000000, h: 20 },
    bbox: { minE: 499990, minN: 3999990, maxE: 500010, maxN: 4000010 },
  });
  const grid = createGridSpec({ westE: 500000, northN: 4000006, cellSize: 2, nx: 4, ny: 3 });
  const bed = createGridField(grid, Float32Array.from({ length: 12 }, (_v, k) => 20 + k));

  it('has a vertex at the centre of every cell, at the bed, through the frame', () => {
    const mesh = buildWaterMesh(frame, bed);
    expect(mesh.positions.length).toBe(36);
    // Cell (row 1, column 2): centre E 500005, N 4000003, bed 26.
    const local = frame.toLocal(500005, 4000003, 26);
    const at = 3 * (1 * 4 + 2);
    expect([mesh.positions[at], mesh.positions[at + 1], mesh.positions[at + 2]]).toEqual([local.x, local.y, local.z]);
  });

  it('gives every vertex its own cell, and two triangles to every quad between cells', () => {
    const mesh = buildWaterMesh(frame, bed);
    expect(Array.from(mesh.cellIndex)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(mesh.indices.length).toBe(6 * 3 * 2);
    expect(Math.max(...mesh.indices)).toBe(11);
    expect(Array.from(mesh.indices.slice(0, 6))).toEqual([0, 4, 1, 1, 4, 5]);
  });

  it('refuses a grid too small for a surface', () => {
    const line = createGridField(createGridSpec({ westE: 0, northN: 0, cellSize: 1, nx: 5, ny: 1 }), new Float32Array(5));
    expect(() => buildWaterMesh(frame, line)).toThrow(/2 x 2/);
  });

  it('with a step of 2 (W2), a vertex at every second cell and the last, each on its own cell, not a mean', () => {
    expect(latticeIndices(4, 2)).toEqual([0, 2, 3]);
    expect(latticeIndices(5, 2)).toEqual([0, 2, 4]);
    expect(latticeIndices(3, 1)).toEqual([0, 1, 2]);
    expect(() => latticeIndices(4, 0)).toThrow(/whole number/);
    const mesh = buildWaterMesh(frame, bed, 2);
    // Columns 0, 2, 3 and rows 0, 2: six vertices, two quads.
    expect(Array.from(mesh.cellIndex)).toEqual([0, 2, 3, 8, 10, 11]);
    expect(mesh.indices.length).toBe(6 * 2 * 1);
    // Cell (row 2, column 3): centre E 500007, N 4000001, its own bed 31.
    const local = frame.toLocal(500007, 4000001, 31);
    expect([mesh.positions[15], mesh.positions[16], mesh.positions[17]]).toEqual([local.x, local.y, local.z]);
    // With step 1 it is the cell mesh, as before.
    expect(Array.from(buildWaterMesh(frame, bed, 1).cellIndex)).toEqual(Array.from(buildWaterMesh(frame, bed).cellIndex));
  });
});
