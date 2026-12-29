// Tests of the read-only base of the feature store, on small hand-made layers
// (docs/ARCHITECTURE.md sections 5.1, 5.2 and 5.4).

import { describe, expect, it } from 'vitest';
import { booleanColumn, categoryColumn, createLayer, createStore, numberColumn, polygonsOf } from './index';
import type { LayerInput } from './index';

// Three polygons. "P.b" is a square with a square hole. Rings repeat their first
// point. Coordinates are frame coordinates, E and N interleaved.
const SQUARE_A = [0, 0, 10, 0, 10, 10, 0, 10, 0, 0];
const SQUARE_B_OUTER = [20, 0, 40, 0, 40, 20, 20, 20, 20, 0];
const SQUARE_B_HOLE = [25, 5, 25, 15, 35, 15, 35, 5, 25, 5];
const TRIANGLE_C = [50, 0, 60, 0, 55, 8, 50, 0];

function polygonsInput(): LayerInput {
  return {
    name: 'polygons',
    ids: ['P.a', 'P.b', 'P.c'],
    columns: [
      { kind: 'number', name: 'height', values: Float64Array.of(12.5, Number.NaN, 7.25) },
      { kind: 'boolean', name: 'flag', values: Uint8Array.of(0, 1, 0) },
      { kind: 'category', name: 'status', dictionary: ['in use', 'planned'], indices: Int32Array.of(0, -1, 1) },
    ],
    geometry: {
      kind: 'polygon',
      coords: Float64Array.from([...SQUARE_A, ...SQUARE_B_OUTER, ...SQUARE_B_HOLE, ...TRIANGLE_C]),
      partOffsets: Uint32Array.of(0, 5, 10, 15, 19),
      featureOffsets: Uint32Array.of(0, 1, 3, 4),
    },
  };
}

// Two roads. "R.2" left the area and came back: two pieces under one identity.
const ROAD_1 = [0, 0, 5, 5, 10, 5];
const ROAD_2_FIRST = [100, 0, 100, 10];
const ROAD_2_SECOND = [100, 30, 100, 40, 105, 45];

function roadsInput(): LayerInput {
  return {
    name: 'roads',
    ids: ['R.1', 'R.2'],
    columns: [
      { kind: 'category', name: 'class', dictionary: ['residential', 'footway'], indices: Int32Array.of(1, 0) },
    ],
    geometry: {
      kind: 'lines',
      coords: Float64Array.from([...ROAD_1, ...ROAD_2_FIRST, ...ROAD_2_SECOND]),
      partOffsets: Uint32Array.of(0, 3, 5, 8),
      featureOffsets: Uint32Array.of(0, 1, 3),
    },
  };
}

describe('identity', () => {
  const layer = createLayer(polygonsInput());

  it('reports its name and its count', () => {
    expect(layer.name).toBe('polygons');
    expect(layer.count).toBe(3);
  });

  it('round-trips every identity through both maps', () => {
    for (const id of ['P.a', 'P.b', 'P.c']) {
      expect(layer.idAt(layer.indexOf(id))).toBe(id);
    }
    for (let index = 0; index < layer.count; index += 1) {
      expect(layer.indexOf(layer.idAt(index))).toBe(index);
    }
  });

  it('answers -1 for an absent identity', () => {
    expect(layer.indexOf('P.z')).toBe(-1);
    expect(layer.indexOf('')).toBe(-1);
    expect(layer.indexOf('p.a')).toBe(-1);
  });

  it('refuses an index that is not a row', () => {
    expect(() => layer.idAt(3)).toThrow(RangeError);
    expect(() => layer.idAt(-1)).toThrow(RangeError);
    expect(() => layer.idAt(0.5)).toThrow(RangeError);
  });

  it('makes a duplicate identity an error at build time, naming it', () => {
    const input = polygonsInput();
    expect(() => createLayer({ ...input, ids: ['P.a', 'P.b', 'P.a'] })).toThrow(
      /layer "polygons": duplicate identity "P\.a" at rows 0 and 2/,
    );
  });

  it('refuses an empty identity', () => {
    expect(() => createLayer({ ...polygonsInput(), ids: ['P.a', '', 'P.c'] })).toThrow(/row 1/);
  });

  it('ties attributes to the identity, not to the row: the same features in another order', () => {
    const reordered = createLayer({
      name: 'polygons',
      ids: ['P.c', 'P.a', 'P.b'],
      columns: [{ kind: 'number', name: 'height', values: Float64Array.of(7.25, 12.5, Number.NaN) }],
      geometry: {
        kind: 'polygon',
        coords: Float64Array.from([...TRIANGLE_C, ...SQUARE_A, ...SQUARE_B_OUTER, ...SQUARE_B_HOLE]),
        partOffsets: Uint32Array.of(0, 4, 9, 14, 19),
        featureOffsets: Uint32Array.of(0, 1, 2, 4),
      },
    });
    for (const id of ['P.a', 'P.c']) {
      const before = numberColumn(layer, 'height').values[layer.indexOf(id)];
      const after = numberColumn(reordered, 'height').values[reordered.indexOf(id)];
      expect(after).toBe(before);
      expect(Array.from(reordered.geometryAt(reordered.indexOf(id)).coords)).toEqual(
        Array.from(layer.geometryAt(layer.indexOf(id)).coords),
      );
    }
    expect(layer.indexOf('P.a')).not.toBe(reordered.indexOf('P.a'));
  });
});

describe('columns', () => {
  const layer = createLayer(polygonsInput());

  it('are listed by name, in the order they were given', () => {
    expect(layer.columnNames).toEqual(polygonsInput().columns.map((column) => column.name));
    expect(layer.columnNames).toContain('height');
    for (const name of layer.columnNames) expect(layer.column(name).name).toBe(name);
    expect(Object.isFrozen(layer.columnNames)).toBe(true);
  });

  it('column(name) returns any kind, and the caller narrows by kind', () => {
    const seen: string[] = [];
    for (const name of layer.columnNames) {
      const column = layer.column(name);
      if (column.kind === 'number') seen.push(`${name}: ${column.values.constructor.name}`);
      else if (column.kind === 'boolean') seen.push(`${name}: ${column.values.constructor.name}`);
      else seen.push(`${name}: dictionary of ${column.dictionary.length}`);
    }
    expect(seen).toContain('height: Float64Array');
    expect(seen).toContain('flag: Uint8Array');
    expect(seen.some((line) => line.startsWith('status: dictionary of'))).toBe(true);
  });

  it('declare their kind, so a flag is told from a number without a convention', () => {
    expect(layer.column('height').kind).toBe('number');
    expect(layer.column('flag').kind).toBe('boolean');
    expect(layer.column('status').kind).toBe('category');
    expect(layer.column('height').length).toBe(3);
  });

  it('number: a Float64Array, NaN for missing', () => {
    const height = numberColumn(layer, 'height');
    expect(height.values).toBeInstanceOf(Float64Array);
    expect(Array.from(height.values)).toEqual([12.5, Number.NaN, 7.25]);
    expect([0, 1, 2].map((i) => height.isPresent(i))).toEqual([true, false, true]);
  });

  it('boolean: a Uint8Array of 0 and 1, never missing', () => {
    const flag = booleanColumn(layer, 'flag');
    expect(flag.values).toBeInstanceOf(Uint8Array);
    expect(Array.from(flag.values)).toEqual([0, 1, 0]);
    expect([0, 1, 2].map((i) => flag.isPresent(i))).toEqual([true, true, true]);
  });

  it('category: a dictionary plus indices, index -1 for missing', () => {
    const status = categoryColumn(layer, 'status');
    expect(status.dictionary).toEqual(['in use', 'planned']);
    expect(status.indices).toBeInstanceOf(Int32Array);
    expect(Array.from(status.indices)).toEqual([0, -1, 1]);
    expect([0, 1, 2].map((i) => status.valueAt(i))).toEqual(['in use', null, 'planned']);
    expect([0, 1, 2].map((i) => status.isPresent(i))).toEqual([true, false, true]);
  });

  it('answers "is present" the same way for all three kinds', () => {
    const present = ['height', 'flag', 'status'].map((name) => layer.column(name).isPresent(1));
    expect(present).toEqual([false, true, false]);
  });

  it('does not copy the arrays it was given', () => {
    const input = polygonsInput();
    const built = createLayer(input);
    const [height, flag, status] = input.columns;
    expect(height?.kind === 'number' && numberColumn(built, 'height').values === height.values).toBe(true);
    expect(flag?.kind === 'boolean' && booleanColumn(built, 'flag').values === flag.values).toBe(true);
    expect(status?.kind === 'category' && categoryColumn(built, 'status').indices === status.indices).toBe(true);
  });

  it('refuses a column that does not exist, and a read of the wrong kind', () => {
    expect(() => layer.column('nope')).toThrow(/layer "polygons": no column "nope"/);
    expect(() => numberColumn(layer, 'flag')).toThrow(/"flag" is a boolean column, not a number column/);
    expect(() => booleanColumn(layer, 'status')).toThrow(/category column, not a boolean column/);
    expect(() => categoryColumn(layer, 'height')).toThrow(/number column, not a category column/);
  });

  it('refuses an index that is not a row', () => {
    expect(() => layer.column('height').isPresent(3)).toThrow(RangeError);
    expect(() => categoryColumn(layer, 'status').valueAt(-1)).toThrow(RangeError);
  });

  it('refuses columns that do not fit the layer', () => {
    const input = polygonsInput();
    const withColumns = (columns: LayerInput['columns']) => () => createLayer({ ...input, columns });
    expect(withColumns([{ kind: 'number', name: 'h', values: new Float64Array(2) }])).toThrow(
      /column "h" has 2 values for 3 features/,
    );
    expect(withColumns([{ kind: 'boolean', name: 'f', values: Uint8Array.of(0, 2, 1) }])).toThrow(
      /column "f" holds 2 at row 1/,
    );
    expect(
      withColumns([{ kind: 'category', name: 'c', dictionary: ['x'], indices: Int32Array.of(0, 1, 0) }]),
    ).toThrow(/column "c" holds index 1 at row 1/);
    expect(
      withColumns([{ kind: 'category', name: 'c', dictionary: ['x'], indices: Int32Array.of(0, -2, 0) }]),
    ).toThrow(/holds index -2/);
    expect(
      withColumns([{ kind: 'category', name: 'c', dictionary: ['x', 'x'], indices: Int32Array.of(0, 0, 0) }]),
    ).toThrow(/repeated dictionary entry/);
    expect(
      withColumns([
        { kind: 'number', name: 'h', values: new Float64Array(3) },
        { kind: 'boolean', name: 'h', values: new Uint8Array(3) },
      ]),
    ).toThrow(/duplicate column "h"/);
  });
});

describe('geometry', () => {
  it('a simple polygon is one ring that repeats its first point', () => {
    const layer = createLayer(polygonsInput());
    const geometry = layer.geometryAt(layer.indexOf('P.a'));
    expect(geometry.kind).toBe('polygon');
    expect(geometry.partCount).toBe(1);
    expect(geometry.pointCount).toBe(5);
    expect(Array.from(geometry.coords)).toEqual(SQUARE_A);
    expect(Array.from(geometry.part(0))).toEqual(SQUARE_A);
  });

  it('a polygon with a hole is two rings: the outer one, then the hole', () => {
    const layer = createLayer(polygonsInput());
    const geometry = layer.geometryAt(layer.indexOf('P.b'));
    expect(geometry.partCount).toBe(2);
    expect(geometry.pointCount).toBe(10);
    expect(Array.from(geometry.part(0))).toEqual(SQUARE_B_OUTER);
    expect(Array.from(geometry.part(1))).toEqual(SQUARE_B_HOLE);
    expect(Array.from(geometry.coords)).toEqual([...SQUARE_B_OUTER, ...SQUARE_B_HOLE]);
    expect([0, 1, 2].map((i) => geometry.partStart(i))).toEqual([0, 5, 10]);
    expect(() => geometry.part(2)).toThrow(RangeError);
    expect(() => geometry.partStart(3)).toThrow(RangeError);
  });

  it('the last feature ends where the layer ends', () => {
    const layer = createLayer(polygonsInput());
    expect(Array.from(layer.geometryAt(2).coords)).toEqual(TRIANGLE_C);
  });

  it('a road in two pieces is two lines under one identity', () => {
    const layer = createLayer(roadsInput());
    const whole = layer.geometryAt(layer.indexOf('R.1'));
    expect(whole.kind).toBe('lines');
    expect(whole.partCount).toBe(1);
    expect(Array.from(whole.part(0))).toEqual(ROAD_1);

    const split = layer.geometryAt(layer.indexOf('R.2'));
    expect(split.partCount).toBe(2);
    expect(split.pointCount).toBe(5);
    expect(Array.from(split.part(0))).toEqual(ROAD_2_FIRST);
    expect(Array.from(split.part(1))).toEqual(ROAD_2_SECOND);
    expect([0, 1, 2].map((i) => split.partStart(i))).toEqual([0, 2, 5]);
  });

  it('geometryAt returns a view: no coordinate is copied', () => {
    const input = polygonsInput();
    const layer = createLayer(input);
    const source = input.geometry.coords;
    const geometry = layer.geometryAt(1);

    // The view shares the layer's memory and starts where the feature starts.
    expect(geometry.coords.buffer).toBe(source.buffer);
    expect(geometry.coords.byteOffset).toBe(source.byteOffset + 5 * 2 * 8);
    expect(geometry.coords.length).toBe(20);
    expect(geometry.part(1).buffer).toBe(source.buffer);
    expect(geometry.part(1).byteOffset).toBe(source.byteOffset + 10 * 2 * 8);

    // Shared memory, shown the other way: a change in the layer's array is seen
    // through a view taken earlier. (The base is read-only; this only proves the
    // sharing.)
    const before = geometry.coords[0];
    source[10] = 12345;
    expect(geometry.coords[0]).toBe(12345);
    source[10] = before as number;
  });

  it('refuses a feature that does not exist', () => {
    const layer = createLayer(polygonsInput());
    expect(() => layer.geometryAt(3)).toThrow(RangeError);
  });

  it('refuses geometry arrays that do not fit together', () => {
    const input = polygonsInput();
    const withGeometry = (changes: Partial<LayerInput['geometry']>) => () =>
      createLayer({ ...input, geometry: { ...input.geometry, ...changes } });
    expect(withGeometry({ featureOffsets: Uint32Array.of(0, 1, 3) })).toThrow(/featureOffsets has 3 entries; expected 4/);
    expect(withGeometry({ featureOffsets: Uint32Array.of(0, 1, 1, 4) })).toThrow(/featureOffsets is not increasing/);
    expect(withGeometry({ featureOffsets: Uint32Array.of(0, 1, 3, 5) })).toThrow(/featureOffsets ends at 5; expected 4/);
    expect(withGeometry({ partOffsets: Uint32Array.of(0, 5, 10, 15, 18) })).toThrow(/partOffsets ends at 18; expected 19/);
    expect(withGeometry({ coords: new Float64Array(37) })).toThrow(/E, N pairs/);
  });

  it('refuses a ring of fewer than four points', () => {
    expect(() =>
      createLayer({
        name: 'slivers',
        ids: ['S.1'],
        columns: [],
        geometry: {
          kind: 'polygon',
          coords: Float64Array.of(0, 0, 1, 1, 0, 0),
          partOffsets: Uint32Array.of(0, 3),
          featureOffsets: Uint32Array.of(0, 1),
        },
      }),
    ).toThrow(/part 0 has 3 points; a ring needs 4/);
  });

  it('refuses a ring that is not closed, and a line of one point', () => {
    const input = polygonsInput();
    const open = Float64Array.from(input.geometry.coords);
    open[8] = 1;
    expect(() => createLayer({ ...input, geometry: { ...input.geometry, coords: open } })).toThrow(
      /part 0 is a ring that does not repeat its first point/,
    );
    const roads = roadsInput();
    expect(() =>
      createLayer({
        ...roads,
        geometry: { ...roads.geometry, partOffsets: Uint32Array.of(0, 3, 4, 8) },
      }),
    ).toThrow(/part 1 has 1 points; a line needs 2/);
  });
});

// A multipolygon layer (docs/adr/009-multipolygon-geometry.md). "M.one" is a single
// square. "M.two" is two polygons under one identity: a square with a hole, and a
// triangle. "M.three" is three squares. Rings and their order are the ones above.
const SQUARE_D = [70, 0, 80, 0, 80, 10, 70, 10, 70, 0];
const SQUARE_E = [90, 0, 95, 0, 95, 5, 90, 5, 90, 0];
const SQUARE_F = [100, 0, 105, 0, 105, 5, 100, 5, 100, 0];

function multipolygonsInput(): LayerInput {
  return {
    name: 'blocks',
    ids: ['M.one', 'M.two', 'M.three'],
    columns: [{ kind: 'number', name: 'area', values: Float64Array.of(100, 332, 150) }],
    geometry: {
      kind: 'multipolygon',
      coords: Float64Array.from([...SQUARE_A, ...SQUARE_B_OUTER, ...SQUARE_B_HOLE, ...TRIANGLE_C, ...SQUARE_D, ...SQUARE_E, ...SQUARE_F]),
      // Seven rings: A | B outer, B hole | C | D | E | F.
      partOffsets: Uint32Array.of(0, 5, 10, 15, 19, 24, 29, 34),
      // Six polygons: A | B with its hole | C | D | E | F.
      polygonOffsets: Uint32Array.of(0, 1, 3, 4, 5, 6, 7),
      // Three features: one polygon, two polygons, three polygons.
      featureOffsets: Uint32Array.of(0, 1, 3, 6),
    },
  };
}

describe('multipolygon', () => {
  it('a feature of one polygon in a multipolygon layer has one polygon', () => {
    const layer = createLayer(multipolygonsInput());
    const geometry = layer.geometryAt(layer.indexOf('M.one'));
    expect(geometry.kind).toBe('multipolygon');
    expect(geometry.polygonCount).toBe(1);
    expect(geometry.partCount).toBe(1);
    expect(geometry.pointCount).toBe(5);
    expect([0, 1].map((i) => geometry.polygonStart(i))).toEqual([0, 1]);
    expect(Array.from(geometry.part(0))).toEqual(SQUARE_A);
  });

  it('a feature of two polygons keeps each hole with its own polygon', () => {
    const layer = createLayer(multipolygonsInput());
    const geometry = layer.geometryAt(layer.indexOf('M.two'));
    expect(geometry.polygonCount).toBe(2);
    // The rings of the feature stay one flat list, over all its polygons.
    expect(geometry.partCount).toBe(3);
    expect(geometry.pointCount).toBe(14);
    expect([0, 1, 2, 3].map((i) => geometry.partStart(i))).toEqual([0, 5, 10, 14]);
    expect(Array.from(geometry.part(0))).toEqual(SQUARE_B_OUTER);
    expect(Array.from(geometry.part(1))).toEqual(SQUARE_B_HOLE);
    expect(Array.from(geometry.part(2))).toEqual(TRIANGLE_C);
    expect(Array.from(geometry.coords)).toEqual([...SQUARE_B_OUTER, ...SQUARE_B_HOLE, ...TRIANGLE_C]);
    // Polygon 0 is rings 0 and 1; polygon 1 is ring 2; the end is the part count.
    expect([0, 1, 2].map((i) => geometry.polygonStart(i))).toEqual([0, 2, 3]);
    expect(() => geometry.polygonStart(3)).toThrow(RangeError);
    expect(() => geometry.polygonStart(-1)).toThrow(RangeError);
    expect(() => geometry.polygonStart(0.5)).toThrow(RangeError);
  });

  it('the last feature ends where the layer ends', () => {
    const layer = createLayer(multipolygonsInput());
    const geometry = layer.geometryAt(2);
    expect(geometry.polygonCount).toBe(3);
    expect(geometry.partCount).toBe(3);
    expect([0, 1, 2, 3].map((i) => geometry.polygonStart(i))).toEqual([0, 1, 2, 3]);
    expect(Array.from(geometry.coords)).toEqual([...SQUARE_D, ...SQUARE_E, ...SQUARE_F]);
  });

  it('every geometry answers polygonCount and polygonStart: a polygon is one polygon', () => {
    const layer = createLayer(polygonsInput());
    const simple = layer.geometryAt(layer.indexOf('P.a'));
    expect(simple.polygonCount).toBe(1);
    expect([0, 1].map((i) => simple.polygonStart(i))).toEqual([0, 1]);
    const holed = layer.geometryAt(layer.indexOf('P.b'));
    expect(holed.polygonCount).toBe(1);
    // Its one polygon is all of its rings.
    expect([0, 1].map((i) => holed.polygonStart(i))).toEqual([0, 2]);
    expect(() => holed.polygonStart(2)).toThrow(RangeError);
  });

  it('every geometry answers polygonCount and polygonStart: lines have no polygon', () => {
    const layer = createLayer(roadsInput());
    const split = layer.geometryAt(layer.indexOf('R.2'));
    expect(split.polygonCount).toBe(0);
    // No polygon, so no start of one: every call is refused, index 0 included.
    for (const i of [0, 1, -1, 0.5]) expect(() => split.polygonStart(i)).toThrow(RangeError);
    expect(() => split.polygonStart(0)).toThrow(/lines geometry has no polygon/);
    const single = layer.geometryAt(0);
    expect(single.kind).toBe('lines');
    expect(() => single.polygonStart(0)).toThrow(RangeError);
  });

  it('one loop over polygonCount handles both polygon kinds', () => {
    const ringsPerPolygon = (input: LayerInput): number[][] => {
      const layer = createLayer(input);
      const result: number[][] = [];
      for (let index = 0; index < layer.count; index += 1) {
        const geometry = layer.geometryAt(index);
        const counts: number[] = [];
        for (let p = 0; p < geometry.polygonCount; p += 1) counts.push(geometry.polygonStart(p + 1) - geometry.polygonStart(p));
        result.push(counts);
      }
      return result;
    };
    expect(ringsPerPolygon(polygonsInput())).toEqual([[1], [2], [1]]);
    expect(ringsPerPolygon(multipolygonsInput())).toEqual([[1], [2, 1], [1, 1, 1]]);
    expect(ringsPerPolygon(roadsInput())).toEqual([[], []]);
  });

  it('polygonsOf gives the polygons as lists of rings, for all three kinds', () => {
    const blocks = createLayer(multipolygonsInput());
    const two = polygonsOf(blocks.geometryAt(1));
    expect(two.map((rings) => rings.map((ring) => Array.from(ring)))).toEqual([[SQUARE_B_OUTER, SQUARE_B_HOLE], [TRIANGLE_C]]);
    expect(polygonsOf(blocks.geometryAt(0)).map((rings) => rings.length)).toEqual([1]);
    expect(polygonsOf(blocks.geometryAt(2)).map((rings) => rings.length)).toEqual([1, 1, 1]);

    const polygons = createLayer(polygonsInput());
    const holed = polygonsOf(polygons.geometryAt(1));
    expect(holed.map((rings) => rings.map((ring) => Array.from(ring)))).toEqual([[SQUARE_B_OUTER, SQUARE_B_HOLE]]);

    expect(polygonsOf(createLayer(roadsInput()).geometryAt(1))).toEqual([]);
  });

  it('polygonsOf copies nothing: its rings are views into the layer', () => {
    const input = multipolygonsInput();
    const layer = createLayer(input);
    const source = input.geometry.coords;
    const [first, second] = polygonsOf(layer.geometryAt(1)) as [Float64Array[], Float64Array[]];
    expect((first[1] as Float64Array).buffer).toBe(source.buffer);
    expect((first[1] as Float64Array).byteOffset).toBe(source.byteOffset + 10 * 2 * 8);
    expect((second[0] as Float64Array).byteOffset).toBe(source.byteOffset + 15 * 2 * 8);
    expect(layer.geometryAt(1).coords.byteOffset).toBe(source.byteOffset + 5 * 2 * 8);
  });

  it('identity and columns work as on any layer', () => {
    const layer = createLayer(multipolygonsInput());
    expect(layer.count).toBe(3);
    expect(layer.idAt(layer.indexOf('M.two'))).toBe('M.two');
    expect(numberColumn(layer, 'area').values[1]).toBe(332);
  });

  it('refuses a multipolygon layer without polygonOffsets, and polygonOffsets on another kind', () => {
    const input = multipolygonsInput();
    const { polygonOffsets: _dropped, ...withoutPolygons } = input.geometry;
    expect(() => createLayer({ ...input, geometry: withoutPolygons })).toThrow(/polygonOffsets is required for a multipolygon layer/);
    const polygons = polygonsInput();
    expect(() =>
      createLayer({ ...polygons, geometry: { ...polygons.geometry, polygonOffsets: Uint32Array.of(0, 1, 3, 4) } }),
    ).toThrow(/polygonOffsets is for a multipolygon layer, not for a polygon layer/);
    const roads = roadsInput();
    expect(() => createLayer({ ...roads, geometry: { ...roads.geometry, polygonOffsets: Uint32Array.of(0, 1, 3) } })).toThrow(
      /polygonOffsets is for a multipolygon layer, not for a lines layer/,
    );
  });

  it('refuses offsets that do not fit together', () => {
    const input = multipolygonsInput();
    const withGeometry = (changes: Partial<LayerInput['geometry']>) => () =>
      createLayer({ ...input, geometry: { ...input.geometry, ...changes } });
    // Features point into polygonOffsets: three features, six polygons.
    expect(withGeometry({ featureOffsets: Uint32Array.of(0, 1, 3) })).toThrow(/featureOffsets has 3 entries; expected 4/);
    expect(withGeometry({ featureOffsets: Uint32Array.of(0, 1, 3, 7) })).toThrow(/featureOffsets ends at 7; expected 6/);
    expect(withGeometry({ featureOffsets: Uint32Array.of(1, 2, 3, 6) })).toThrow(/featureOffsets must start at 0/);
    // A feature with no polygon.
    expect(withGeometry({ featureOffsets: Uint32Array.of(0, 1, 1, 6) })).toThrow(/featureOffsets is not increasing at entry 1/);
    // Polygons point into partOffsets: six polygons, seven rings.
    expect(withGeometry({ polygonOffsets: Uint32Array.of(0, 1, 3, 4, 5, 6, 8) })).toThrow(/polygonOffsets ends at 8; expected 7/);
    expect(withGeometry({ polygonOffsets: Uint32Array.of(1, 1, 3, 4, 5, 6, 7) })).toThrow(/polygonOffsets must start at 0/);
    // A polygon with no ring.
    expect(withGeometry({ polygonOffsets: Uint32Array.of(0, 1, 1, 4, 5, 6, 7) })).toThrow(/polygonOffsets is not increasing at entry 1/);
    expect(withGeometry({ polygonOffsets: Uint32Array.of(0, 3, 1, 4, 5, 6, 7) })).toThrow(/polygonOffsets is not increasing at entry 1/);
    expect(withGeometry({ polygonOffsets: new Uint16Array([0, 1, 3, 4, 5, 6, 7]) as unknown as Uint32Array })).toThrow(
      /polygonOffsets must be a Uint32Array/,
    );
    expect(withGeometry({ partOffsets: Uint32Array.of(0, 5, 10, 15, 19, 24, 29, 33) })).toThrow(/partOffsets ends at 33; expected 34/);
  });

  it('refuses a ring of fewer than four points, and a ring that is not closed', () => {
    const sliver = (): unknown =>
      createLayer({
        name: 'slivers',
        ids: ['S.1'],
        columns: [],
        geometry: {
          kind: 'multipolygon',
          coords: Float64Array.of(...SQUARE_A, 0, 0, 1, 1, 0, 0),
          partOffsets: Uint32Array.of(0, 5, 8),
          polygonOffsets: Uint32Array.of(0, 1, 2),
          featureOffsets: Uint32Array.of(0, 2),
        },
      });
    expect(sliver).toThrow(/part 1 has 3 points; a ring needs 4/);
    const input = multipolygonsInput();
    const open = Float64Array.from(input.geometry.coords);
    open[2 * 15] = 51; // the first point of the triangle, the third ring of the layer
    expect(() => createLayer({ ...input, geometry: { ...input.geometry, coords: open } })).toThrow(
      /part 3 is a ring that does not repeat its first point/,
    );
  });

  it('refuses a geometry kind it does not know', () => {
    const input = polygonsInput();
    expect(() =>
      createLayer({ ...input, geometry: { ...input.geometry, kind: 'collection' as unknown as 'polygon' } }),
    ).toThrow(/geometry kind "collection" is not known/);
  });

  it('holds an empty multipolygon layer', () => {
    const layer = createLayer({
      name: 'none',
      ids: [],
      columns: [],
      geometry: {
        kind: 'multipolygon',
        coords: new Float64Array(0),
        partOffsets: Uint32Array.of(0),
        polygonOffsets: Uint32Array.of(0),
        featureOffsets: Uint32Array.of(0),
      },
    });
    expect(layer.count).toBe(0);
  });

  it('does not check whether the polygons of a feature overlap: that is the package check', () => {
    const input = multipolygonsInput();
    // The triangle moved onto the first square: two overlapping polygons, one identity.
    const coords = Float64Array.from([...SQUARE_A, ...SQUARE_A, ...SQUARE_B_HOLE, ...TRIANGLE_C, ...SQUARE_D, ...SQUARE_E, ...SQUARE_F]);
    expect(() => createLayer({ ...input, geometry: { ...input.geometry, coords } })).not.toThrow();
  });
});

describe('store', () => {
  const polygons = createLayer(polygonsInput());
  const roads = createLayer(roadsInput());
  const store = createStore([polygons, roads]);

  it('lists its layers and returns them by name, as the base view sees them', () => {
    expect(store.layerNames).toEqual(['polygons', 'roads']);
    const seen = store.layer('polygons');
    expect(seen.name).toBe('polygons');
    expect(seen.count).toBe(polygons.count);
    expect(seen.idAt(1)).toBe('P.b');
    expect(seen.geometryAt(1).partCount).toBe(2);
    expect(seen.present(1)).toBe(true);
    expect(seen.presentCount).toBe(3);
    expect(store.layer('roads').indexOf('R.2')).toBe(1);
  });

  it('refuses a layer that does not exist, and a repeated layer name', () => {
    expect(() => store.layer('rivers')).toThrow(/no layer "rivers"; the layers are polygons, roads/);
    expect(() => createStore([polygons, polygons])).toThrow(/duplicate layer "polygons"/);
  });

  it('is its own base view: no scenario, version 0, and no subscribe (ADR-012, ruling 2)', () => {
    expect(Object.keys(store).sort()).toEqual(['layer', 'layerNames', 'scenario', 'transaction', 'version', 'view']);
    expect(store.scenario).toBeNull();
    expect(store.version).toBe(0);
    expect(store.view().scenario).toBeNull();
    expect(store.view().layerNames).toEqual(['polygons', 'roads']);
  });

  it('holds an empty layer', () => {
    const empty = createLayer({
      name: 'empty',
      ids: [],
      columns: [{ kind: 'number', name: 'h', values: new Float64Array(0) }],
      geometry: {
        kind: 'lines',
        coords: new Float64Array(0),
        partOffsets: Uint32Array.of(0),
        featureOffsets: Uint32Array.of(0),
      },
    });
    expect(empty.count).toBe(0);
    expect(empty.indexOf('anything')).toBe(-1);
  });
});

describe('scenarios (ADR-012)', () => {
  const barrierInput = (name = 'barriers', ids = ['B.1']): LayerInput => ({
    name,
    ids,
    columns: [{ kind: 'number', name: 'height', values: Float64Array.from(ids.map(() => 1)) }],
    geometry: {
      kind: 'lines',
      coords: Float64Array.from(ids.flatMap((_, k) => [k, 0, k, 10])),
      partOffsets: Uint32Array.from(ids.map((_, k) => 2 * k).concat([2 * ids.length])),
      featureOffsets: Uint32Array.from(ids.map((_, k) => k).concat([ids.length])),
    },
  });
  const fresh = () => createStore([createLayer(polygonsInput()), createLayer(roadsInput())]);

  it('adds a layer and removes features, as one change set with a version', () => {
    const store = fresh();
    const changes = store.transaction('s', [
      { kind: 'addLayer', layer: barrierInput() },
      { kind: 'removeFeatures', layer: 'polygons', ids: ['P.b'] },
    ]);
    expect(changes).toEqual({
      scenario: 's',
      version: 1,
      touched: [
        { layer: 'barriers', kind: 'addLayer', ids: ['B.1'] },
        { layer: 'polygons', kind: 'removeFeatures', ids: ['P.b'] },
      ],
    });
    const view = store.view('s');
    expect(view.scenario).toBe('s');
    expect(view.version).toBe(1);
    expect(view.layerNames).toEqual(['polygons', 'roads', 'barriers']);
    const polygons = view.layer('polygons');
    // A removed feature keeps its index; the view says it is not there.
    expect(polygons.count).toBe(3);
    expect(polygons.indexOf('P.b')).toBe(1);
    expect([0, 1, 2].map((i) => polygons.present(i))).toEqual([true, false, true]);
    expect(polygons.presentCount).toBe(2);
    expect(view.layer('barriers').count).toBe(1);
    expect(view.layer('barriers').present(0)).toBe(true);
  });

  it('leaves the base as it was', () => {
    const store = fresh();
    store.transaction('s', [{ kind: 'removeFeatures', layer: 'polygons', ids: ['P.a', 'P.c'] }]);
    expect(store.layer('polygons').present(0)).toBe(true);
    expect(store.layer('polygons').presentCount).toBe(3);
    expect(store.view().layerNames).toEqual(['polygons', 'roads']);
    expect(() => store.layer('barriers')).toThrow(/no layer "barriers"/);
  });

  it('keeps an older view as it was: a view is a snapshot of one version', () => {
    const store = fresh();
    store.transaction('s', [{ kind: 'removeFeatures', layer: 'polygons', ids: ['P.a'] }]);
    const first = store.view('s');
    const second = store.transaction('s', [{ kind: 'removeFeatures', layer: 'polygons', ids: ['P.c'] }]);
    expect(second.version).toBe(2);
    expect(first.version).toBe(1);
    expect(first.layer('polygons').present(2)).toBe(true);
    expect(store.view('s').layer('polygons').present(2)).toBe(false);
    expect(store.view('s').layer('polygons').present(0)).toBe(false);
  });

  it('keeps two scenarios apart', () => {
    const store = fresh();
    store.transaction('one', [{ kind: 'removeFeatures', layer: 'roads', ids: ['R.1'] }]);
    store.transaction('two', [{ kind: 'addLayer', layer: barrierInput() }]);
    expect(store.view('one').layerNames).toEqual(['polygons', 'roads']);
    expect(store.view('one').layer('roads').present(0)).toBe(false);
    expect(store.view('two').layer('roads').present(0)).toBe(true);
    expect(store.view('two').layerNames).toEqual(['polygons', 'roads', 'barriers']);
  });

  it('refuses a whole transaction when any change is refused, and changes nothing', () => {
    const store = fresh();
    store.transaction('s', [{ kind: 'removeFeatures', layer: 'polygons', ids: ['P.a'] }]);
    const refused: [string, () => unknown, RegExp][] = [
      ['an identity that does not exist', () => store.transaction('s', [{ kind: 'addLayer', layer: barrierInput() }, { kind: 'removeFeatures', layer: 'polygons', ids: ['P.z'] }]), /change 1: layer "polygons" has no feature "P.z"/],
      ['a feature removed already', () => store.transaction('s', [{ kind: 'removeFeatures', layer: 'polygons', ids: ['P.a'] }]), /removed already/],
      ['an identity named twice', () => store.transaction('s', [{ kind: 'removeFeatures', layer: 'polygons', ids: ['P.b', 'P.b'] }]), /named twice/],
      ['a layer name that clashes with the base', () => store.transaction('s', [{ kind: 'addLayer', layer: barrierInput('roads') }]), /base already has a layer "roads"/],
      ['a layer added twice', () => store.transaction('s', [{ kind: 'addLayer', layer: barrierInput() }, { kind: 'addLayer', layer: barrierInput() }]), /already added a layer "barriers"/],
      ['a removal from an added layer', () => store.transaction('s', [{ kind: 'addLayer', layer: barrierInput() }, { kind: 'removeFeatures', layer: 'barriers', ids: ['B.1'] }]), /a layer the scenario added/],
      ['a layer that does not fit together', () => store.transaction('s', [{ kind: 'addLayer', layer: { ...barrierInput(), ids: ['B.1', 'B.1'] } }]), /duplicate identity/],
      ['an empty transaction', () => store.transaction('s', []), /at least one change/],
      ['a kind of change step 4 does not have', () => store.transaction('s', [{ kind: 'moveFeatures' } as never]), /not a change of step 4/],
    ];
    for (const [what, call, message] of refused) {
      expect(call, what).toThrow(message);
      expect(call, what).toThrow(/nothing is changed/);
    }
    const view = store.view('s');
    expect(view.version).toBe(1);
    expect(view.layerNames).toEqual(['polygons', 'roads']);
    expect(view.layer('polygons').presentCount).toBe(2);
  });

  it('refuses the view of a scenario no transaction made', () => {
    expect(() => fresh().view('nothing')).toThrow(/no scenario "nothing"/);
  });
});
