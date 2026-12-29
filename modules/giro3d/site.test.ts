// The adapter's plain part, in Node (ADR-015): which solids are drawn, the
// barriers' walls, and the water's mesh at an origin of its own. Made-up
// layers; nothing of a site.

import { describe, expect, it } from 'vitest';
import { createGridField, createGridSpec } from '../../kernel/frame/index';
import { createLayer, createStore } from '../../kernel/store/index';
import type { LayerInput } from '../../kernel/store/index';
import { drawnSolids, groundAt, wallsGeometry, waterGeometry } from './site';

const box = (minE: number, minN: number, maxE: number, maxN: number): number[] => [minE, minN, maxE, minN, maxE, maxN, minE, maxN, minE, minN];

function store() {
  const owners: LayerInput = {
    name: 'owners',
    ids: ['O1', 'O2'],
    columns: [],
    geometry: { kind: 'polygon', coords: Float64Array.from([...box(0, 0, 4, 4), ...box(5, 0, 9, 4)]), partOffsets: Uint32Array.of(0, 5, 10), featureOffsets: Uint32Array.of(0, 1, 2) },
  };
  // P1 and P2 of O1 (P2 flat), P3 of O2 inverted, P4 of no owner, P5 of O2 with no top.
  const parts: LayerInput = {
    name: 'parts',
    ids: ['P1', 'P2', 'P3', 'P4', 'P5'],
    columns: [
      { name: 'base', kind: 'number', values: Float64Array.of(10, 10, 12, 10, 10) },
      { name: 'top', kind: 'number', values: Float64Array.of(20, 10, 11, 20, Number.NaN) },
      { name: 'owner', kind: 'number', values: Float64Array.of(0, 0, 1, Number.NaN, 1) },
    ],
    geometry: {
      kind: 'polygon',
      coords: Float64Array.from([...box(0, 0, 2, 2), ...box(2, 0, 4, 2), ...box(5, 0, 7, 2), ...box(0, 2, 2, 4), ...box(5, 2, 7, 4)]),
      partOffsets: Uint32Array.of(0, 5, 10, 15, 20, 25),
      featureOffsets: Uint32Array.of(0, 1, 2, 3, 4, 5),
    },
  };
  const barriers: LayerInput = {
    name: 'barriers',
    ids: ['B1', 'B2'],
    columns: [{ name: 'height', kind: 'number', values: Float64Array.of(1.5, 0) }],
    geometry: { kind: 'lines', coords: Float64Array.of(0.5, 0.5, 3.5, 0.5, 1, 1, 2, 2), partOffsets: Uint32Array.of(0, 2, 4), featureOffsets: Uint32Array.of(0, 1, 2) },
  };
  return createStore([createLayer(owners), createLayer(parts), createLayer(barriers)]);
}

describe('modules/giro3d, its plain part', () => {
  it('draws a solid with a top above its base and a feature, and nothing else', () => {
    const [entry] = drawnSolids(store(), [{ layer: 'parts', base: 'base', top: 'top', feature: 'owner', featureLayer: 'owners' }]);
    expect(entry?.featureLayer).toBe('owners');
    expect(entry?.drawn.map((drawn) => [drawn.solid, drawn.feature])).toEqual([[0, 0]]);
    // With no relation a solid is its own feature.
    const [own] = drawnSolids(store(), [{ layer: 'parts', base: 'base', top: 'top', featureLayer: 'parts' }]);
    expect(own?.drawn.map((drawn) => [drawn.solid, drawn.feature])).toEqual([[0, 0], [3, 3]]);
  });

  it('leaves out a solid whose feature a scenario removed', () => {
    const base = store();
    base.transaction('gone', [{ kind: 'removeFeatures', layer: 'owners', ids: ['O1'] }]);
    const [entry] = drawnSolids(base.view('gone'), [{ layer: 'parts', base: 'base', top: 'top', feature: 'owner', featureLayer: 'owners' }]);
    expect(entry?.drawn).toEqual([]);
  });

  it('stands a wall on the ground under its ends, up to its height, at its own origin', () => {
    const ground = createGridField(createGridSpec({ westE: 0, northN: 4, cellSize: 1, nx: 4, ny: 4 }), Float32Array.from({ length: 16 }, (_, k) => 100 + (k % 4)));
    expect(groundAt(ground, 0.5, 0.5)).toBe(100);
    expect(groundAt(ground, 3.5, 0.5)).toBe(103);
    expect(groundAt(ground, -10, 99)).toBe(100); // outside: the nearest cell
    const walls = wallsGeometry(store(), { layer: 'barriers', height: 'height' }, ground, 0.5, 0.5);
    expect(walls.walls.map((wall) => wall.id)).toEqual(['B1']);
    expect(walls.skipped).toEqual(['B2']);
    expect(walls.origin).toEqual({ e: 0.5, n: 0.5, h: 100 });
    // Five faces of four corners, two triangles each.
    expect(walls.positions.length / 3).toBe(20);
    expect(walls.indices.length).toBe(30);
    let lowest = Infinity;
    let highest = -Infinity;
    for (let k = 2; k < walls.positions.length; k += 3) {
      lowest = Math.min(lowest, walls.positions[k] as number);
      highest = Math.max(highest, walls.positions[k] as number);
    }
    expect(lowest).toBe(-0.5); // a foot under the ground at the first end
    expect(highest).toBe(3 + 1.5); // the second end's ground is 3 m higher
  });

  it("puts the water's vertices at the cell centres, offset from the grid's north-west corner", () => {
    const grid = createGridSpec({ westE: 700000, northN: 4300000, cellSize: 5, nx: 3, ny: 2 });
    const bed = createGridField(grid, Float32Array.of(1, 2, 3, 4, 5, 6));
    const water = waterGeometry(bed);
    expect(water.origin).toEqual({ e: 700000, n: 4300000 });
    expect(Array.from(water.positions.slice(0, 6))).toEqual([2.5, -2.5, 1, 7.5, -2.5, 2]);
    expect(Array.from(water.positions.slice(9, 12))).toEqual([2.5, -7.5, 4]);
    expect(Array.from(water.cellIndex)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(water.indices.length).toBe(2 * 1 * 6);
  });
});
