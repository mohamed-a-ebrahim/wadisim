// Tests of the spatial frame against the gate of step 2, session 1: round trip,
// signs, Float32 error, and the unknown vertical datum (ADR-001).

import { describe, expect, it } from 'vitest';
import { createFrame, requireVerticalDatum, toLocalArray } from './index';
import type { FrameSpec } from './index';

// The frame of the pilot site (D-020), as the manifest states it.
const PILOT: FrameSpec = {
  horizontalCrs: 'EPSG:28992',
  verticalDatum: 'EPSG:5709',
  origin: { e: 186300, n: 319500, h: 0 },
  bbox: { minE: 185800, minN: 319000, maxE: 186800, maxN: 320000 },
};

const CORNERS = {
  northWest: { e: 185800, n: 320000 },
  northEast: { e: 186800, n: 320000 },
  southWest: { e: 185800, n: 319000 },
  southEast: { e: 186800, n: 319000 },
};

/** A fixed pseudo-random sequence in [0, 1), so the sample is the same on every run. */
function sequence(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

describe('createFrame', () => {
  it('keeps the description it was given', () => {
    const frame = createFrame(PILOT);
    expect(frame.horizontalCrs).toBe('EPSG:28992');
    expect(frame.verticalDatum).toBe('EPSG:5709');
    expect(frame.origin).toEqual({ e: 186300, n: 319500, h: 0 });
    expect(frame.bbox).toEqual({ minE: 185800, minN: 319000, maxE: 186800, maxN: 320000 });
  });

  it('accepts the manifest frame object with its additional fields', () => {
    const manifestFrame = { ...PILOT, units: 'metre', layersInFrameCrs: true };
    expect(createFrame(manifestFrame).origin.e).toBe(186300);
  });

  it('is frozen: the origin cannot be moved after the frame is built', () => {
    const frame = createFrame(PILOT);
    expect(Object.isFrozen(frame)).toBe(true);
    expect(Object.isFrozen(frame.origin)).toBe(true);
    expect(Object.isFrozen(frame.bbox)).toBe(true);
  });

  it('rejects a description it cannot use, naming the field', () => {
    expect(() => createFrame({ ...PILOT, horizontalCrs: '' })).toThrow(/horizontalCrs/);
    expect(() => createFrame({ ...PILOT, verticalDatum: '' })).toThrow(/verticalDatum/);
    expect(() => createFrame({ ...PILOT, origin: { e: Number.NaN, n: 0, h: 0 } })).toThrow(/origin\.e/);
    expect(() =>
      createFrame({ ...PILOT, origin: { e: 0, n: 0, h: Number.POSITIVE_INFINITY } }),
    ).toThrow(/origin\.h/);
    expect(() =>
      createFrame({ ...PILOT, bbox: { minE: 2, minN: 0, maxE: 1, maxN: 1 } }),
    ).toThrow(/bbox\.minE/);
    expect(() =>
      createFrame({ ...PILOT, bbox: { minE: 0, minN: 1, maxE: 1, maxN: 1 } }),
    ).toThrow(/bbox\.minN/);
  });
});

describe('the mapping of ADR-001: E to +X, height to +Y, north to -Z', () => {
  const frame = createFrame(PILOT);

  it('puts the origin at (0, 0, 0)', () => {
    expect(frame.toLocal(186300, 319500, 0)).toEqual({ x: 0, y: 0, z: 0 });
  });

  it('lands the four box corners at (+/-500, +/-500) with the stated signs', () => {
    const at = (corner: { e: number; n: number }) => frame.toLocal(corner.e, corner.n, 0);
    expect(at(CORNERS.northWest)).toEqual({ x: -500, y: 0, z: -500 });
    expect(at(CORNERS.northEast)).toEqual({ x: 500, y: 0, z: -500 });
    expect(at(CORNERS.southWest)).toEqual({ x: -500, y: 0, z: 500 });
    expect(at(CORNERS.southEast)).toEqual({ x: 500, y: 0, z: 500 });
  });

  it('gives a point north of the origin a negative z, and a point south a positive z', () => {
    expect(frame.toLocal(186300, 319500 + 123.4, 0).z).toBeLessThan(0);
    expect(frame.toLocal(186300, 319500 - 123.4, 0).z).toBeGreaterThan(0);
  });

  it('gives a point east of the origin a positive x, and a higher point a larger y', () => {
    expect(frame.toLocal(186300 + 10, 319500, 0).x).toBe(10);
    expect(frame.toLocal(186300, 319500, 71.5).y).toBe(71.5);
  });

  it('subtracts a non-zero height origin', () => {
    const raised = createFrame({ ...PILOT, origin: { e: 186300, n: 319500, h: 60 } });
    expect(raised.toLocal(186300, 319500, 71.5).y).toBe(11.5);
    expect(raised.toWorld(0, 11.5, 0).h).toBe(71.5);
  });

  it('is a rotation, not a mirror: east cross north is up, in the scene too', () => {
    const o = frame.toLocal(186300, 319500, 0);
    const east = frame.toLocal(186301, 319500, 0);
    const north = frame.toLocal(186300, 319501, 0);
    const up = frame.toLocal(186300, 319500, 1);
    const a = { x: east.x - o.x, y: east.y - o.y, z: east.z - o.z };
    const b = { x: north.x - o.x, y: north.y - o.y, z: north.z - o.z };
    // Adding 0 turns a negative zero from the products into a plain zero.
    const cross = {
      x: a.y * b.z - a.z * b.y + 0,
      y: a.z * b.x - a.x * b.z + 0,
      z: a.x * b.y - a.y * b.x + 0,
    };
    expect(cross).toEqual({ x: up.x - o.x, y: up.y - o.y, z: up.z - o.z });
    expect(cross).toEqual({ x: 0, y: 1, z: 0 });
  });
});

describe('round trip: world to scene to world', () => {
  const frame = createFrame(PILOT);
  const MICROMETRE = 1e-6;

  function roundTripError(e: number, n: number, h: number): number {
    const local = frame.toLocal(e, n, h);
    const back = frame.toWorld(local.x, local.y, local.z);
    return Math.max(Math.abs(back.e - e), Math.abs(back.n - n), Math.abs(back.h - h));
  }

  it('returns the input to better than a micrometre at the box corners and the centre', () => {
    const points = [...Object.values(CORNERS), { e: 186300, n: 319500 }];
    for (const { e, n } of points) {
      for (const h of [0, 64.053, 129.579]) {
        expect(roundTripError(e, n, h)).toBeLessThan(MICROMETRE);
      }
    }
  });

  it('returns the input to better than a micrometre at millimetre coordinates in the box', () => {
    const next = sequence(1);
    let worst = 0;
    for (let i = 0; i < 20000; i += 1) {
      const e = Math.round((185800 + 1000 * next()) * 1000) / 1000;
      const n = Math.round((319000 + 1000 * next()) * 1000) / 1000;
      const h = Math.round((60 + 80 * next()) * 1000) / 1000;
      worst = Math.max(worst, roundTripError(e, n, h));
    }
    expect(worst).toBeLessThan(MICROMETRE);
  });

  it('toWorld is the inverse of toLocal from the scene side as well', () => {
    const world = frame.toWorld(-12.5, 70.25, 33.75);
    expect(world).toEqual({ e: 186287.5, n: 319466.25, h: 70.25 });
    expect(frame.toLocal(world.e, world.n, world.h)).toEqual({ x: -12.5, y: 70.25, z: 33.75 });
  });
});

describe('toLocalArray: Float64 in, Float32 out', () => {
  const frame = createFrame(PILOT);
  const TENTH_OF_A_MILLIMETRE = 1e-4;

  it('writes x, y, z triples and returns the number of points', () => {
    const en = Float64Array.of(186300, 319500, 185800, 320000, 186800, 319000);
    const out = new Float32Array(9);
    expect(toLocalArray(frame, en, 70, out)).toBe(3);
    expect(Array.from(out)).toEqual([0, 70, 0, -500, 70, -500, 500, 70, 500]);
  });

  it('takes one height per point', () => {
    const en = Float64Array.of(186300, 319500, 186301, 319501);
    const out = new Float32Array(6);
    toLocalArray(frame, en, Float64Array.of(64.5, 129.25), out);
    expect(Array.from(out)).toEqual([0, 64.5, 0, 1, 129.25, -1]);
    toLocalArray(frame, en, Float32Array.of(10, 20), out);
    expect(Array.from(out)).toEqual([0, 10, 0, 1, 20, -1]);
  });

  it('writes from the offset it is given and touches nothing else', () => {
    const out = new Float32Array(9).fill(-1);
    toLocalArray(frame, Float64Array.of(186310, 319490), 5, out, 3);
    expect(Array.from(out)).toEqual([-1, -1, -1, 10, 5, 10, -1, -1, -1]);
  });

  it('agrees with toLocal, rounded to Float32', () => {
    const en = Float64Array.of(186205.123, 319480.456);
    const out = new Float32Array(3);
    toLocalArray(frame, en, 67.905, out);
    const local = frame.toLocal(186205.123, 319480.456, 67.905);
    expect(out[0]).toBe(Math.fround(local.x));
    expect(out[1]).toBe(Math.fround(local.y));
    expect(out[2]).toBe(Math.fround(local.z));
  });

  it('keeps a scene coordinate within 0.1 mm of its Float64 value anywhere in the box', () => {
    const next = sequence(2);
    const count = 200000;
    const en = new Float64Array(2 * count);
    const h = new Float64Array(count);
    // The corners and edges first, then points with millimetre coordinates.
    const fixed = [...Object.values(CORNERS), { e: 186300, n: 319500 }, { e: 185800.001, n: 319999.999 }];
    fixed.forEach((point, i) => {
      en[2 * i] = point.e;
      en[2 * i + 1] = point.n;
      h[i] = 129.579;
    });
    for (let i = fixed.length; i < count; i += 1) {
      en[2 * i] = Math.round((185800 + 1000 * next()) * 1000) / 1000;
      en[2 * i + 1] = Math.round((319000 + 1000 * next()) * 1000) / 1000;
      h[i] = Math.round((60 + 80 * next()) * 1000) / 1000;
    }
    const out = new Float32Array(3 * count);
    toLocalArray(frame, en, h, out);

    let worst = 0;
    for (let i = 0; i < count; i += 1) {
      const exact = frame.toLocal(en[2 * i] as number, en[2 * i + 1] as number, h[i] as number);
      worst = Math.max(
        worst,
        Math.abs((out[3 * i] as number) - exact.x),
        Math.abs((out[3 * i + 1] as number) - exact.y),
        Math.abs((out[3 * i + 2] as number) - exact.z),
      );
    }
    expect(worst).toBeLessThan(TENTH_OF_A_MILLIMETRE);
    // Half a Float32 step for a coordinate below 512 m (ADR-001, reasoned).
    expect(worst).toBeLessThanOrEqual(2 ** -16);
  });

  it('stays within 0.1 mm for a building that reaches 54.2 m outside the box', () => {
    const en = Float64Array.of(186854.144, 318974.736);
    const out = new Float32Array(3);
    toLocalArray(frame, en, 0, out);
    const exact = frame.toLocal(186854.144, 318974.736, 0);
    expect(Math.abs((out[0] as number) - exact.x)).toBeLessThan(TENTH_OF_A_MILLIMETRE);
    expect(Math.abs((out[2] as number) - exact.z)).toBeLessThan(TENTH_OF_A_MILLIMETRE);
  });

  it('refuses arrays that do not fit, instead of writing a partial result', () => {
    const out = new Float32Array(6);
    expect(() => toLocalArray(frame, Float64Array.of(1, 2, 3), 0, out)).toThrow(/even length/);
    expect(() => toLocalArray(frame, new Float64Array(6), 0, out)).toThrow(/out needs 9/);
    expect(() => toLocalArray(frame, new Float64Array(4), 0, out, 3)).toThrow(/out needs 9/);
    expect(() => toLocalArray(frame, new Float64Array(4), Float64Array.of(1), out)).toThrow(/1 heights for 2 points/);
    expect(() => toLocalArray(frame, new Float64Array(2), 0, out, -3)).toThrow(/outOffset/);
    expect(Array.from(out)).toEqual([0, 0, 0, 0, 0, 0]);
  });
});

describe('an unknown vertical datum', () => {
  const unknown = createFrame({ ...PILOT, verticalDatum: null });

  it('is allowed and declared', () => {
    expect(unknown.verticalDatum).toBeNull();
  });

  it('does not stop the mapping: it is a shift and does not need the datum', () => {
    expect(unknown.toLocal(186310, 319510, 5)).toEqual({ x: 10, y: 5, z: -10 });
    expect(unknown.toWorld(10, 5, -10)).toEqual({ e: 186310, n: 319510, h: 5 });
    const out = new Float32Array(3);
    expect(toLocalArray(unknown, Float64Array.of(186310, 319510), 5, out)).toBe(1);
  });

  it('makes an operation that needs the vertical datum throw, naming the operation', () => {
    expect(() => requireVerticalDatum(unknown, 'comparing a water level with the terrain')).toThrow(
      /comparing a water level with the terrain needs the vertical datum.*unknown/,
    );
  });

  it('lets the same operation run when the datum is known', () => {
    expect(requireVerticalDatum(createFrame(PILOT), 'comparing a water level with the terrain')).toBe(
      'EPSG:5709',
    );
  });
});
