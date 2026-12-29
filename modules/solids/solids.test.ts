// Tests of the solids module's pure functions: the triangulation and the
// geometry of parts. They run in Node, without a renderer.
//
// The last part reads the real package from disk when it is there (it is not
// committed), which is why this file may import a Node built-in. It reads the
// layer file itself: a module's test does not import another module.

import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createFrame } from '../../kernel/frame/index';
import type { SpatialFrame } from '../../kernel/frame/index';
import { createLayer } from '../../kernel/store/index';
import type { Layer } from '../../kernel/store/index';
import { ROOF_AREA_TOLERANCE_M2, buildSolidsGeometry, interiorPoint, keepsOrientation, ringsOf } from './geometry';
import type { SolidsGeometry } from './geometry';
import { polygonArea, triangulatePolygon, triangulationArea } from './triangulate';
import { buildWallsGeometry, groundAt } from './walls';

function sequence(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

/** A closed ring from points. */
function ring(points: readonly (readonly [number, number])[]): Float64Array {
  const first = points[0] as readonly [number, number];
  return Float64Array.from([...points, first].flat());
}

function pointInRing(x: number, y: number, r: Float64Array): boolean {
  let inside = false;
  const n = r.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i, i += 1) {
    const xi = r[2 * i] as number;
    const yi = r[2 * i + 1] as number;
    const xj = r[2 * j] as number;
    const yj = r[2 * j + 1] as number;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Every triangle's centroid is inside the outer ring and outside every hole. */
function centroidsInside(rings: readonly Float64Array[]): boolean {
  const { points, triangles } = triangulatePolygon(rings);
  for (let i = 0; i < triangles.length; i += 3) {
    const [a, b, c] = [triangles[i] as number, triangles[i + 1] as number, triangles[i + 2] as number];
    const x = ((points[2 * a] as number) + (points[2 * b] as number) + (points[2 * c] as number)) / 3;
    const y = ((points[2 * a + 1] as number) + (points[2 * b + 1] as number) + (points[2 * c + 1] as number)) / 3;
    if (!pointInRing(x, y, rings[0] as Float64Array)) return false;
    for (let h = 1; h < rings.length; h += 1) if (pointInRing(x, y, rings[h] as Float64Array)) return false;
  }
  return true;
}

function allCounterClockwise(rings: readonly Float64Array[]): boolean {
  const { points, triangles } = triangulatePolygon(rings);
  for (let i = 0; i < triangles.length; i += 3) {
    const [a, b, c] = [triangles[i] as number, triangles[i + 1] as number, triangles[i + 2] as number];
    const area =
      ((points[2 * b] as number) - (points[2 * a] as number)) * ((points[2 * c + 1] as number) - (points[2 * a + 1] as number)) -
      ((points[2 * b + 1] as number) - (points[2 * a + 1] as number)) * ((points[2 * c] as number) - (points[2 * a] as number));
    if (!(area > 0)) return false;
  }
  return true;
}

/** A star-shaped ring around (cx, cy) with random radii. Counter-clockwise. */
function star(random: () => number, cx: number, cy: number, n: number, rMin: number, rMax: number): Float64Array {
  const points: [number, number][] = [];
  for (let i = 0; i < n; i += 1) {
    const angle = (2 * Math.PI * (i + 0.8 * random())) / n;
    const radius = rMin + (rMax - rMin) * random();
    points.push([cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)]);
  }
  return ring(points);
}

describe('triangulatePolygon', () => {
  const SQUARE = ring([
    [0, 0],
    [4, 0],
    [4, 4],
    [0, 4],
  ]);

  it('a rectangle is two triangles', () => {
    const result = triangulatePolygon([SQUARE]);
    expect(result.triangles.length / 3).toBe(2);
    expect(result.points.length / 2).toBe(4); // the closing point is dropped
    expect(Array.from(result.ringStarts)).toEqual([0, 4]);
    expect(Array.from(result.ringTurns)).toEqual([1]);
    expect(triangulationArea(result)).toBe(16);
    expect(result.areaError).toBeLessThan(1e-9);
  });

  it('a clockwise ring gives the same area, and counter-clockwise triangles', () => {
    const clockwise = ring([
      [0, 4],
      [4, 4],
      [4, 0],
      [0, 0],
    ]);
    const result = triangulatePolygon([clockwise]);
    expect(Array.from(result.ringTurns)).toEqual([-1]);
    expect(triangulationArea(result)).toBe(16);
    expect(allCounterClockwise([clockwise])).toBe(true);
  });

  it('a concave polygon: n - 2 triangles, all inside', () => {
    const l = ring([
      [0, 0],
      [6, 0],
      [6, 2],
      [2, 2],
      [2, 5],
      [0, 5],
    ]);
    const result = triangulatePolygon([l]);
    expect(result.triangles.length / 3).toBe(4);
    expect(triangulationArea(result)).toBe(polygonArea([l]));
    expect(polygonArea([l])).toBe(18);
    expect(centroidsInside([l])).toBe(true);
    expect(result.areaError).toBeLessThan(1e-9);
  });

  it('a polygon with a hole: the hole stays empty', () => {
    const hole = ring([
      [1, 1],
      [1, 2],
      [2, 2],
      [2, 1],
    ]); // clockwise
    const rings = [SQUARE, hole];
    const result = triangulatePolygon(rings);
    expect(result.points.length / 2).toBe(8);
    expect(Array.from(result.ringStarts)).toEqual([0, 4, 8]);
    expect(Array.from(result.ringTurns)).toEqual([1, -1]);
    expect(result.triangles.length / 3).toBe(8); // (4 + 4) + 2 * 1 hole - 2
    expect(triangulationArea(result)).toBe(15);
    expect(polygonArea(rings)).toBe(15);
    expect(centroidsInside(rings)).toBe(true);
    expect(allCounterClockwise(rings)).toBe(true);
    expect(result.areaError).toBeLessThan(1e-9);
  });

  it('a hole given counter-clockwise is handled the same', () => {
    const hole = ring([
      [1, 1],
      [2, 1],
      [2, 2],
      [1, 2],
    ]);
    const result = triangulatePolygon([SQUARE, hole]);
    expect(Array.from(result.ringTurns)).toEqual([1, 1]);
    expect(triangulationArea(result)).toBe(15);
    expect(centroidsInside([SQUARE, hole])).toBe(true);
  });

  it('two holes, one hidden behind a corner of the other', () => {
    const outer = ring([
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 10],
    ]);
    const a = ring([
      [6, 4],
      [6, 8],
      [8, 8],
      [8, 4],
    ]);
    const b = ring([
      [2, 5],
      [2, 6],
      [3, 6],
      [3, 5],
    ]);
    const rings = [outer, a, b];
    const result = triangulatePolygon(rings);
    expect(triangulationArea(result)).toBeCloseTo(100 - 8 - 1, 12);
    expect(result.triangles.length / 3).toBe(4 + 4 + 4 + 2 * 2 - 2);
    expect(centroidsInside(rings)).toBe(true);
    expect(result.areaError).toBeLessThan(1e-9);
  });

  it('points on a straight edge and repeated points do not change the area', () => {
    const withExtras = Float64Array.from([0, 0, 2, 0, 4, 0, 4, 0, 4, 4, 2, 4, 0, 4, 0, 2, 0, 0]);
    const result = triangulatePolygon([withExtras]);
    expect(triangulationArea(result)).toBe(16);
    expect(result.areaError).toBeLessThan(1e-9);
  });

  it('keeps its precision at large coordinates', () => {
    const shift = (r: Float64Array): Float64Array => r.map((v, i) => v + (i % 2 === 0 ? 186094.772 : 319603.259));
    const l = ring([
      [0, 0],
      [6.125, 0],
      [6.125, 2.5],
      [2.25, 2.5],
      [2.25, 5.375],
      [0, 5.375],
    ]);
    const exact = polygonArea([l]);
    expect(Math.abs(polygonArea([shift(l)]) - exact)).toBeLessThan(1e-8);
    expect(Math.abs(triangulationArea(triangulatePolygon([shift(l)])) - exact)).toBeLessThan(1e-8);
  });

  it('random star-shaped polygons, with and without a hole: area and insideness hold', () => {
    const random = sequence(42);
    for (let trial = 0; trial < 60; trial += 1) {
      const n = 5 + Math.floor(120 * random());
      const outer = star(random, 500, -300, n, 20, 60);
      const rings: Float64Array[] = [outer];
      if (trial % 2 === 1) {
        // A star-shaped hole inside the smallest radius of the outer ring, walked clockwise.
        const hole = star(random, 500, -300, 3 + Math.floor(20 * random()), 2, 15);
        const points: [number, number][] = [];
        for (let i = hole.length / 2 - 2; i >= 0; i -= 1) points.push([hole[2 * i] as number, hole[2 * i + 1] as number]);
        rings.push(ring(points));
      }
      const result = triangulatePolygon(rings);
      const expected = polygonArea(rings);
      expect(Math.abs(triangulationArea(result) - expected)).toBeLessThan(1e-7 * expected);
      const distinct = result.points.length / 2;
      expect(result.triangles.length / 3).toBe(distinct + 2 * (rings.length - 1) - 2);
      expect(centroidsInside(rings)).toBe(true);
      expect(result.areaError).toBeLessThan(1e-9);
    }
  });

  it('holes in awkward places: touching a ring at a point, in a row, behind one another, with right edges that line up', () => {
    const box = (x0: number, y0: number, x1: number, y1: number, clockwise = true): Float64Array =>
      ring(
        clockwise
          ? [
              [x0, y0],
              [x0, y1],
              [x1, y1],
              [x1, y0],
            ]
          : [
              [x0, y0],
              [x1, y0],
              [x1, y1],
              [x0, y1],
            ],
      );
    const outer = box(0, 0, 20, 20, false);
    const cases: [string, Float64Array[], number][] = [
      ['a hole that touches the outer ring at one point', [outer, ring([[0, 10], [4, 14], [8, 10], [4, 6]])], 368],
      ['a hole that touches the outer ring at a vertex of both', [outer, ring([[20, 20], [14, 18], [12, 12], [18, 14]])], 368],
      ['two holes that touch each other at a point', [outer, box(4, 4, 8, 8), box(8, 8, 12, 12)], 368],
      ['three holes in a row at one height', [outer, box(2, 8, 5, 12), box(8, 8, 11, 12), box(14, 8, 17, 12)], 364],
      ['a small hole behind a large one', [outer, box(12, 2, 16, 18), box(4, 9, 6, 11)], 332],
      [
        'a hole inside the bay of a U-shaped hole',
        [outer, ring([[4, 4], [4, 16], [16, 16], [16, 12], [8, 12], [8, 8], [16, 8], [16, 4]]), box(11, 9, 13, 11)],
        284,
      ],
      ['a staircase of holes', [outer, box(2, 2, 5, 5), box(6, 6, 9, 9), box(10, 10, 13, 13), box(14, 14, 17, 17)], 364],
      // The lab's own ear clipping, replaced in step 2b session 2, failed on this one:
      // 13 forced cuts and an area 656 too large.
      ['holes whose right edges line up', [outer, box(2, 2, 10, 4), box(6, 6, 10, 8), box(3, 10, 10, 12), box(8, 14, 10, 18)], 354],
    ];
    for (const [name, rings, area] of cases) {
      const result = triangulatePolygon(rings);
      expect(polygonArea(rings), name).toBe(area);
      expect(triangulationArea(result), name).toBeCloseTo(area, 9);
      expect(result.areaError, name).toBeLessThan(1e-9);
      expect(centroidsInside(rings), name).toBe(true);
      expect(allCounterClockwise(rings), name).toBe(true);
    }
  });

  it('reports the difference when the triangles do not cover the polygon', () => {
    // A hole that lies outside the outer ring is not a valid polygon. Whatever the
    // triangles are, the check says they are not the polygon's area.
    const outside = ring([
      [10, 10],
      [10, 12],
      [12, 12],
      [12, 10],
    ]);
    const result = triangulatePolygon([SQUARE, outside]);
    expect(Math.abs(triangulationArea(result) - polygonArea([SQUARE, outside]))).toBeCloseTo(result.areaError, 9);
    expect(result.areaError).toBeGreaterThan(1);
  });

  it('leaves out a hole without area, and still covers the polygon', () => {
    const flat = Float64Array.from([1, 1, 2, 2, 3, 3, 1, 1]);
    const result = triangulatePolygon([SQUARE, flat]);
    expect(Array.from(result.ringTurns)).toEqual([1, 0]);
    expect(result.points.length / 2).toBe(7);
    expect(triangulationArea(result)).toBe(16);
    expect(result.areaError).toBe(0);
  });

  it('a ring without area gives no triangles', () => {
    expect(triangulatePolygon([Float64Array.from([0, 0, 1, 1, 2, 2, 0, 0])]).triangles.length).toBe(0);
  });
});

// ---------------------------------------------------------------- geometry of parts

const frame: SpatialFrame = createFrame({
  horizontalCrs: 'EPSG:32633',
  verticalDatum: 'EPSG:5773',
  origin: { e: 500000, n: 4000000, h: 10 },
  bbox: { minE: 499000, minN: 3999000, maxE: 501000, maxN: 4001000 },
});

const COLUMNS = { base: 'low', top: 'high', feature: 'owner' };

interface HandPart {
  id: string;
  rings: Float64Array[];
  low: number;
  high: number;
  owner: number;
}

function solidsLayer(parts: readonly HandPart[]): Layer {
  const coords: number[] = [];
  const partOffsets: number[] = [0];
  const featureOffsets: number[] = [0];
  for (const part of parts) {
    for (const r of part.rings) {
      coords.push(...r);
      partOffsets.push(coords.length / 2);
    }
    featureOffsets.push(partOffsets.length - 1);
  }
  return createLayer({
    name: 'solids',
    ids: parts.map((part) => part.id),
    columns: [
      { kind: 'number', name: 'low', values: Float64Array.from(parts.map((part) => part.low)) },
      { kind: 'number', name: 'high', values: Float64Array.from(parts.map((part) => part.high)) },
      { kind: 'number', name: 'owner', values: Float64Array.from(parts.map((part) => part.owner)) },
    ],
    geometry: {
      kind: 'polygon',
      coords: Float64Array.from(coords),
      partOffsets: Uint32Array.from(partOffsets),
      featureOffsets: Uint32Array.from(featureOffsets),
    },
  });
}

const at = (e: number, n: number): [number, number] => [500000 + e, 4000000 + n];
const RECTANGLE: HandPart = {
  id: 'part-a',
  rings: [ring([at(10, 20), at(18, 20), at(18, 25), at(10, 25)])],
  low: 50,
  high: 62.5,
  owner: 7,
};
const WITH_HOLE: HandPart = {
  id: 'part-b',
  rings: [
    ring([at(-40, -40), at(-20, -40), at(-20, -20), at(-40, -20)]),
    ring([at(-34, -34), at(-34, -26), at(-26, -26), at(-26, -34)]),
  ],
  low: 48,
  high: 51,
  owner: 2,
};

/** The world position of a vertex of the geometry. */
function worldOf(geometry: SolidsGeometry, v: number): { e: number; n: number; h: number } {
  return frame.toWorld(
    geometry.positions[3 * v] as number,
    geometry.positions[3 * v + 1] as number,
    geometry.positions[3 * v + 2] as number,
  );
}

/** The normal of triangle t in frame terms (E, N, H), not normalised. */
function worldNormal(geometry: SolidsGeometry, t: number): [number, number, number] {
  const a = worldOf(geometry, geometry.indices[3 * t] as number);
  const b = worldOf(geometry, geometry.indices[3 * t + 1] as number);
  const c = worldOf(geometry, geometry.indices[3 * t + 2] as number);
  const u = [b.e - a.e, b.n - a.n, b.h - a.h] as const;
  const v = [c.e - a.e, c.n - a.n, c.h - a.h] as const;
  // The frame's mapping keeps orientation, so the cross product can be taken in frame terms.
  return [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
}

describe('buildSolidsGeometry', () => {
  it('the frame keeps orientation: east x north is up in the scene', () => {
    expect(keepsOrientation(frame)).toBe(true);
  });

  it('a rectangle is 20 vertices and 10 triangles: a roof and four walls, no floor', () => {
    const geometry = buildSolidsGeometry(frame, solidsLayer([RECTANGLE]), COLUMNS);
    expect(geometry.positions.length / 3).toBe(20);
    expect(geometry.indices.length / 3).toBe(10);
    expect(geometry.solidRoofIndexCount[0]).toBe(6);
    expect(Array.from(geometry.solidVertexStart)).toEqual([0, 20]);
    expect(Array.from(geometry.solidIndexStart)).toEqual([0, 30]);
    expect(geometry.skippedSolids).toEqual([]);
    expect(geometry.largestRoofAreaError).toBeLessThan(1e-9);
    // Four vertices at the top for the roof, and each wall has two at the base and two at the top.
    const levels = Array.from(geometry.vertexLevel);
    expect(levels.filter((level) => level === 1)).toHaveLength(4 + 8);
    expect(levels.filter((level) => level === 0)).toHaveLength(8);
    // No triangle lies at the base height.
    for (let t = 0; t < 10; t += 1) {
      const heights = [0, 1, 2].map((k) => worldOf(geometry, geometry.indices[3 * t + k] as number).h);
      expect(heights.every((h) => Math.abs(h - 50) < 1e-4)).toBe(false);
    }
  });

  it('every vertex carries the index of its building, and knows its part, its point and its level', () => {
    const geometry = buildSolidsGeometry(frame, solidsLayer([RECTANGLE, WITH_HOLE]), COLUMNS);
    const split = geometry.solidVertexStart[1] as number;
    expect(Array.from(geometry.featureIndex.subarray(0, split)).every((index) => index === 7)).toBe(true);
    expect(Array.from(geometry.featureIndex.subarray(split)).every((index) => index === 2)).toBe(true);
    expect(Array.from(geometry.vertexSolid.subarray(0, split)).every((part) => part === 0)).toBe(true);
    expect(Array.from(geometry.vertexSolid.subarray(split)).every((part) => part === 1)).toBe(true);
    const parts = [RECTANGLE, WITH_HOLE];
    for (let v = 0; v < geometry.positions.length / 3; v += 1) {
      const part = parts[geometry.vertexSolid[v] as number] as HandPart;
      const distinct = part.rings.flatMap((r) => Array.from(r.subarray(0, r.length - 2)));
      const point = geometry.vertexPoint[v] as number;
      const world = worldOf(geometry, v);
      expect(Math.abs(world.e - (distinct[2 * point] as number))).toBeLessThan(1e-4);
      expect(Math.abs(world.n - (distinct[2 * point + 1] as number))).toBeLessThan(1e-4);
      expect(Math.abs(world.h - (geometry.vertexLevel[v] === 1 ? part.high : part.low))).toBeLessThan(1e-4);
    }
  });

  it('the roof faces up and the walls face outward', () => {
    const geometry = buildSolidsGeometry(frame, solidsLayer([RECTANGLE]), COLUMNS);
    const centre = { e: 500014, n: 4000022.5 };
    for (let t = 0; t < 10; t += 1) {
      const normal = worldNormal(geometry, t);
      if (t < 2) {
        expect(normal[2]).toBeGreaterThan(0);
        expect(Math.abs(normal[0]) + Math.abs(normal[1])).toBeLessThan(1e-3);
      } else {
        expect(Math.abs(normal[2])).toBeLessThan(1e-3);
        const a = worldOf(geometry, geometry.indices[3 * t] as number);
        const b = worldOf(geometry, geometry.indices[3 * t + 1] as number);
        const c = worldOf(geometry, geometry.indices[3 * t + 2] as number);
        const outward = [(a.e + b.e + c.e) / 3 - centre.e, (a.n + b.n + c.n) / 3 - centre.n] as const;
        expect(normal[0] * outward[0] + normal[1] * outward[1]).toBeGreaterThan(0);
      }
    }
  });

  it('a polygon with a hole: 8 roof triangles, 16 wall triangles, and the hole walls face into the hole', () => {
    const geometry = buildSolidsGeometry(frame, solidsLayer([WITH_HOLE]), COLUMNS);
    expect(geometry.solidRoofIndexCount[0]).toBe(8 * 3);
    expect(geometry.indices.length / 3).toBe(8 + 16);
    expect(geometry.positions.length / 3).toBe(8 + 4 * 8);
    const centre = { e: 499970, n: 3999970 }; // of the square and of its hole
    let roofArea = 0;
    for (let t = 0; t < 24; t += 1) {
      const normal = worldNormal(geometry, t);
      const a = worldOf(geometry, geometry.indices[3 * t] as number);
      const b = worldOf(geometry, geometry.indices[3 * t + 1] as number);
      const c = worldOf(geometry, geometry.indices[3 * t + 2] as number);
      const mid = { e: (a.e + b.e + c.e) / 3, n: (a.n + b.n + c.n) / 3 };
      if (t < 8) {
        expect(normal[2]).toBeGreaterThan(0);
        roofArea += normal[2] / 2;
        // Not over the hole.
        expect(Math.max(Math.abs(mid.e - centre.e), Math.abs(mid.n - centre.n))).toBeGreaterThan(4);
      } else {
        const fromCentre = [mid.e - centre.e, mid.n - centre.n] as const;
        const distance = Math.max(Math.abs(fromCentre[0]), Math.abs(fromCentre[1]));
        const sign = distance > 7 ? 1 : -1; // outer walls face away from the centre, hole walls toward it
        expect(sign * (normal[0] * fromCentre[0] + normal[1] * fromCentre[1])).toBeGreaterThan(0);
      }
    }
    expect(roofArea).toBeCloseTo(20 * 20 - 8 * 8, 2);
  });

  it('a part with no height, or with its top not above its base, is left out and listed', () => {
    const flat: HandPart = { ...RECTANGLE, id: 'flat', high: 50 };
    const missing: HandPart = { ...RECTANGLE, id: 'missing', high: Number.NaN };
    const geometry = buildSolidsGeometry(frame, solidsLayer([flat, WITH_HOLE, missing]), COLUMNS);
    expect(geometry.skippedSolids).toEqual([0, 2]);
    expect(geometry.areaCheckFailures).toEqual([]);
    expect(Array.from(geometry.solidVertexStart)).toEqual([0, 0, 40, 40]);
    expect(geometry.indices.length / 3).toBe(24);
  });

  it('a solid that fails the area check is left out and counted, like one with no height', () => {
    // A hole outside the outer ring is not a valid footprint: the roof triangles
    // cannot have the footprint's area, whatever the triangulation returns.
    const broken: HandPart = {
      ...RECTANGLE,
      id: 'broken',
      rings: [
        ring([at(10, 20), at(18, 20), at(18, 25), at(10, 25)]),
        ring([at(30, 30), at(30, 32), at(32, 32), at(32, 30)]),
      ],
    };
    expect(triangulatePolygon(broken.rings).areaError).toBeGreaterThan(ROOF_AREA_TOLERANCE_M2);
    const flat: HandPart = { ...RECTANGLE, id: 'flat', high: 50 };
    const geometry = buildSolidsGeometry(frame, solidsLayer([RECTANGLE, broken, flat, WITH_HOLE]), COLUMNS);
    // Both are left out; only the broken one is an area-check failure.
    expect(geometry.skippedSolids).toEqual([1, 2]);
    expect(geometry.areaCheckFailures).toEqual([1]);
    // Nothing of the broken solid is in the mesh: it has no vertices and no indices.
    expect(Array.from(geometry.solidVertexStart)).toEqual([0, 20, 20, 20, 60]);
    expect(Array.from(geometry.solidIndexStart)).toEqual([0, 30, 30, 30, 102]);
    expect(geometry.solidRoofIndexCount[1]).toBe(0);
    expect(new Set(geometry.vertexSolid)).toEqual(new Set([0, 3]));
    // What is drawn is the same as without the two that were left out.
    const alone = buildSolidsGeometry(frame, solidsLayer([RECTANGLE, WITH_HOLE]), COLUMNS);
    expect(Array.from(geometry.positions)).toEqual(Array.from(alone.positions));
    expect(geometry.indices.length).toBe(alone.indices.length);
    // The error reported is of what is drawn, so it stays within the tolerance.
    expect(geometry.largestRoofAreaError).toBeLessThanOrEqual(ROOF_AREA_TOLERANCE_M2);
  });

  it('a footprint whose area error is within the tolerance is drawn', () => {
    expect(ROOF_AREA_TOLERANCE_M2).toBe(1e-6);
    const geometry = buildSolidsGeometry(frame, solidsLayer([RECTANGLE, WITH_HOLE]), COLUMNS);
    expect(geometry.skippedSolids).toEqual([]);
    expect(geometry.areaCheckFailures).toEqual([]);
  });

  it('without a feature column every solid is its own feature', () => {
    const layer = solidsLayer([RECTANGLE, WITH_HOLE]);
    const owned = buildSolidsGeometry(frame, layer, COLUMNS);
    const alone = buildSolidsGeometry(frame, layer, { base: COLUMNS.base, top: COLUMNS.top });
    expect(Array.from(alone.positions)).toEqual(Array.from(owned.positions));
    expect(Array.from(alone.indices)).toEqual(Array.from(owned.indices));
    for (let v = 0; v < alone.featureIndex.length; v += 1) expect(alone.featureIndex[v]).toBe(alone.vertexSolid[v]);
  });

  it('takes the column names it is given, and fails by name when one is not there', () => {
    expect(() => buildSolidsGeometry(frame, solidsLayer([RECTANGLE]), { ...COLUMNS, top: 'height' })).toThrow(/no column "height"/);
  });
});

describe('interiorPoint', () => {
  it('is inside the footprint and outside its holes', () => {
    const layer = solidsLayer([RECTANGLE, WITH_HOLE]);
    for (let i = 0; i < layer.count; i += 1) {
      const geometry = layer.geometryAt(i);
      const point = interiorPoint(geometry);
      expect(point).not.toBeNull();
      const rings = ringsOf(geometry);
      expect(pointInRing(point?.e ?? 0, point?.n ?? 0, rings[0] as Float64Array)).toBe(true);
      for (let h = 1; h < rings.length; h += 1) {
        expect(pointInRing(point?.e ?? 0, point?.n ?? 0, rings[h] as Float64Array)).toBe(false);
      }
    }
  });
});

// ------------------------------------------------------------------ the real package

const REAL = new URL('../../data/processed/valkenburg-pilot/', import.meta.url);

interface RealPart {
  id: string;
  values: { hBase: number; hTop: number };
  refs: { building: string };
  geometry: number[][][];
}

describe.skipIf(!existsSync(new URL('site.json', REAL)))('the real package, data/processed/valkenburg-pilot', () => {
  const read = (file: string): string => readFileSync(new URL(file, REAL), 'utf8');

  function realParts(): { layer: Layer; frame: SpatialFrame } {
    // The package's own files, read as the manifest names them (package version 1).
    const manifest = JSON.parse(read('site.json')) as {
      frame: Parameters<typeof createFrame>[0];
      layers: { name: string; file: string }[];
    };
    const fileOf = (name: string): string => manifest.layers.find((layer) => layer.name === name)?.file ?? '';
    const buildings = JSON.parse(read(fileOf('buildings'))) as { features: { id: string }[] };
    const rowOf = new Map(buildings.features.map((feature, row) => [feature.id, row]));
    const file = JSON.parse(read(fileOf('building_parts'))) as { features: RealPart[] };
    const parts: HandPart[] = file.features.map((part) => ({
      id: part.id,
      rings: part.geometry.map((r) => Float64Array.from(r.flat())),
      low: part.values.hBase,
      high: part.values.hTop,
      owner: rowOf.get(part.refs.building) ?? -1,
    }));
    return { layer: solidsLayer(parts), frame: createFrame(manifest.frame) };
  }

  it('the roof triangles of every one of the 1492 parts add up to its footprint area', () => {
    const { layer, frame: realFrame } = realParts();
    expect(layer.count).toBe(1492);
    const geometry = buildSolidsGeometry(realFrame, layer, COLUMNS);
    expect(geometry.skippedSolids).toEqual([]);
    expect(geometry.largestRoofAreaError).toBeLessThan(1e-9);

    let worstExact = 0;
    let worstMesh = 0;
    for (let part = 0; part < layer.count; part += 1) {
      const rings = ringsOf(layer.geometryAt(part));
      const footprint = polygonArea(rings);
      expect(footprint).toBeGreaterThan(0);
      // From the triangulation, in Float64.
      worstExact = Math.max(worstExact, Math.abs(triangulationArea(triangulatePolygon(rings)) - footprint));
      // From the mesh itself: the roof triangles, in the Float32 scene positions.
      let meshArea = 0;
      const first = geometry.solidIndexStart[part] as number;
      for (let i = first; i < first + (geometry.solidRoofIndexCount[part] as number); i += 3) {
        const p = (k: number): [number, number, number] => {
          const v = geometry.indices[i + k] as number;
          return [geometry.positions[3 * v] as number, geometry.positions[3 * v + 1] as number, geometry.positions[3 * v + 2] as number];
        };
        const [a, b, c] = [p(0), p(1), p(2)];
        const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as const;
        const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]] as const;
        meshArea += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
      }
      worstMesh = Math.max(worstMesh, Math.abs(meshArea - footprint));
    }
    expect(worstExact).toBeLessThan(1e-6); // square metres
    expect(worstMesh).toBeLessThan(0.01);
  });
});

describe('walls: a lines layer as thin solids on the ground (ADR-012, section 4)', () => {
  const frame = createFrame({ horizontalCrs: 'EPSG:25830', verticalDatum: null, origin: { e: 1000, n: 2000, h: 0 }, bbox: { minE: 1000, minN: 1990, maxE: 1010, maxN: 2000 } });
  // Ground: 10 x 10 cells of 1 m, each the height 100 + its column.
  const groundValues = new Float32Array(100);
  for (let k = 0; k < 100; k += 1) groundValues[k] = 100 + (k % 10);
  const ground = { grid: { westE: 1000, northN: 2000, cellSize: 1, nx: 10, ny: 10 }, values: groundValues };
  const layer = createLayer({
    name: 'barriers',
    ids: ['wall-a', 'wall-b', 'wall-c'],
    columns: [{ kind: 'number', name: 'height', values: Float64Array.of(1.5, Number.NaN, 2) }],
    geometry: {
      kind: 'lines',
      coords: Float64Array.of(1001.5, 1995.5, 1004.5, 1995.5, 1004.5, 1992.5, 1002, 1998, 1003, 1998, 1020, 1995.5, 1020, 1994.5),
      partOffsets: Uint32Array.of(0, 3, 5, 7),
      featureOffsets: Uint32Array.of(0, 1, 2, 3),
    },
  });
  const walls = buildWallsGeometry(frame, layer, 'height', ground);

  it('stands every segment on the ground of the cell under its end, raised by the height', () => {
    // wall-a: two segments; wall-c: one segment, outside the ground, on the nearest cells. Two faces of 4 vertices each a segment.
    expect(walls.positions.length / 3).toBe(3 * 8);
    expect(walls.indices.length / 3).toBe(3 * 4);
    expect(walls.skipped).toEqual([1]);
    const vertex = (v: number) => frame.toWorld(walls.positions[3 * v] as number, walls.positions[3 * v + 1] as number, walls.positions[3 * v + 2] as number);
    // The first segment of wall-a: from column 1 to column 4.
    expect(vertex(0).h).toBeCloseTo(101, 5);
    expect(vertex(1).h).toBeCloseTo(104, 5);
    expect(vertex(2).h).toBeCloseTo(105.5, 5);
    expect(vertex(3).h).toBeCloseTo(102.5, 5);
    expect(vertex(0).e).toBeCloseTo(1001.5, 4);
    expect(vertex(0).n).toBeCloseTo(1995.5, 4);
    // wall-c lies east of the ground: it stands on the last column.
    expect(vertex(16).h).toBeCloseTo(109, 5);
    expect(vertex(18).h).toBeCloseTo(111, 5);
    expect(Array.from(new Set(walls.featureIndex))).toEqual([0, 2]);
    expect(groundAt(ground, 999, 2010)).toBe(100);
  });

  it('draws both faces, each with a horizontal normal at right angles to the segment', () => {
    // The first segment runs east: its normals point north and south, which is -z and +z.
    for (let v = 0; v < 4; v += 1) expect([walls.normals[3 * v], walls.normals[3 * v + 1], Math.abs(walls.normals[3 * v + 2] as number)]).toEqual([0, 0, 1]);
    expect((walls.normals[2] as number) * (walls.normals[3 * 4 + 2] as number)).toBe(-1);
  });

  it('with a width (ADR-013), a box along every segment, a foot under the ground, every face wound outward', () => {
    const thick = buildWallsGeometry(frame, layer, 'height', ground, { width: 0.4, foot: 0.5 });
    // Five faces of 4 vertices a segment; three segments.
    expect(thick.positions.length / 3).toBe(3 * 20);
    expect(thick.indices.length / 3).toBe(3 * 10);
    expect(thick.skipped).toEqual([1]);
    const at = (v: number) => frame.toWorld(thick.positions[3 * v] as number, thick.positions[3 * v + 1] as number, thick.positions[3 * v + 2] as number);
    // The first segment runs east from (1001.5, 1995.5): its left face is 0.2 m north, its foot 0.5 m under the ground.
    const north = [0, 1, 2, 3].map(at);
    for (const p of north) expect(p.n).toBeCloseTo(1995.7, 4);
    expect(Math.min(...north.map((p) => p.h))).toBeCloseTo(100.5, 4);
    expect(Math.max(...north.map((p) => p.h))).toBeCloseTo(105.5, 4);
    // Every triangle's normal from its winding agrees with the face's given normal.
    let disagree = 0;
    for (let t = 0; t < thick.indices.length; t += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => thick.indices[t + k] as number) as [number, number, number];
      const p = (v: number) => [thick.positions[3 * v] as number, thick.positions[3 * v + 1] as number, thick.positions[3 * v + 2] as number];
      const [pa, pb, pc] = [p(a), p(b), p(c)] as [number[], number[], number[]];
      const u = [pb[0]! - pa[0]!, pb[1]! - pa[1]!, pb[2]! - pa[2]!];
      const w = [pc[0]! - pa[0]!, pc[1]! - pa[1]!, pc[2]! - pa[2]!];
      const cross = [u[1]! * w[2]! - u[2]! * w[1]!, u[2]! * w[0]! - u[0]! * w[2]!, u[0]! * w[1]! - u[1]! * w[0]!];
      const dot = cross[0]! * thick.normals[3 * a]! + cross[1]! * thick.normals[3 * a + 1]! + cross[2]! * thick.normals[3 * a + 2]!;
      if (!(dot > 0)) disagree += 1;
    }
    expect(disagree).toBe(0);
  });
});

