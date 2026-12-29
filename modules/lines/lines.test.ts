import { describe, expect, it } from 'vitest';
import { createFrame } from '../../kernel/frame/index';
import { createLayer } from '../../kernel/store/index';
import { buildRibbons, densify, groundBilinear } from './drape';

describe('draped lines (ADR-013, ruling 4)', () => {
  const frame = createFrame({ horizontalCrs: 'EPSG:25830', verticalDatum: null, origin: { e: 1000, n: 2000, h: 0 }, bbox: { minE: 1000, minN: 1990, maxE: 1010, maxN: 2000 } });
  // Ground: 10 x 10 cells of 1 m, each the height 100 + its column.
  const values = new Float32Array(100);
  for (let k = 0; k < 100; k += 1) values[k] = 100 + (k % 10);
  const ground = { grid: { westE: 1000, northN: 2000, cellSize: 1, nx: 10, ny: 10 }, values };

  it('reads the ground bilinear between cell centres, and the edge value beyond them', () => {
    expect(groundBilinear(ground, 1002.5, 1995.5)).toBeCloseTo(102, 9); // a cell centre
    expect(groundBilinear(ground, 1003, 1995.5)).toBeCloseTo(102.5, 9); // between two
    expect(groundBilinear(ground, 999, 1995.5)).toBeCloseTo(100, 9);
    expect(groundBilinear(ground, 1020, 1995.5)).toBeCloseTo(109, 9);
  });

  it('cuts a line into pieces no longer than the step, keeping its own points', () => {
    expect(densify([0, 0, 3, 0], 1)).toEqual([0, 0, 1, 0, 2, 0, 3, 0]);
    expect(densify([0, 0, 0, 0, 1, 0], 1)).toEqual([0, 0, 1, 0]);
  });

  const layer = createLayer({
    name: 'roads',
    ids: ['r-1', 'r-2'],
    columns: [],
    geometry: { kind: 'lines', coords: Float64Array.of(1001.5, 1995.5, 1004.5, 1995.5, 1005, 1998, 1005, 1998), partOffsets: Uint32Array.of(0, 2, 4), featureOffsets: Uint32Array.of(0, 1, 2) },
  });
  const ribbons = buildRibbons(frame, layer, ground, { width: 2, lift: 0.1, step: 1 });

  it('lays a ribbon of the width on the ground, lifted, and leaves out a line with no length', () => {
    // r-1: 3 m east in pieces of 1 m: 4 points, 2 vertices each, 3 quads.
    expect(ribbons.positions.length / 3).toBe(8);
    expect(ribbons.indices.length / 3).toBe(6);
    expect(ribbons.skipped).toEqual([1]);
    const at = (v: number) => frame.toWorld(ribbons.positions[3 * v] as number, ribbons.positions[3 * v + 1] as number, ribbons.positions[3 * v + 2] as number);
    // The first point: left 1 m north, right 1 m south, both on the ground of column 1 plus the lift.
    expect(at(0).n).toBeCloseTo(1996.5, 4);
    expect(at(1).n).toBeCloseTo(1994.5, 4);
    expect(at(0).h).toBeCloseTo(101.1, 4);
    expect(at(7).e).toBeCloseTo(1004.5, 4);
    expect(at(7).h).toBeCloseTo(104.1, 4);
    expect(Array.from(new Set(ribbons.featureIndex))).toEqual([0]);
  });

  it('winds every triangle anticlockwise seen from above, the way its normal points', () => {
    let wrong = 0;
    for (let t = 0; t < ribbons.indices.length; t += 3) {
      const p = (k: number) => {
        const v = ribbons.indices[t + k] as number;
        return [ribbons.positions[3 * v] as number, ribbons.positions[3 * v + 1] as number, ribbons.positions[3 * v + 2] as number];
      };
      const [a, b, c] = [p(0), p(1), p(2)] as [number[], number[], number[]];
      const u = [b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!];
      const w = [c[0]! - a[0]!, c[1]! - a[1]!, c[2]! - a[2]!];
      const y = u[2]! * w[0]! - u[0]! * w[2]!; // the cross product's up component (scene y)
      if (!(y > 0)) wrong += 1;
    }
    expect(wrong).toBe(0);
    expect(ribbons.normals[1]).toBeCloseTo(1, 12);
  });
});
