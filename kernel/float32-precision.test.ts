// Tooling test for step 1: proves that code under kernel/ runs and is tested in
// Node without a browser. It adds no kernel source.
//
// It reproduces the table in docs/ARCHITECTURE.md section 4.1: the smallest step
// Float32 can represent at the site's EPSG:28992 coordinates, and after moving to
// a local origin.

import { describe, expect, it } from 'vitest';

/** Distance from the Float32 nearest to `x` up to the next Float32 above it. */
function float32Step(x: number): number {
  const value = new Float32Array(1);
  const bits = new Uint32Array(value.buffer);
  value[0] = x;
  const nearest = value[0] as number;
  bits[0] = (bits[0] as number) + 1;
  return (value[0] as number) - nearest;
}

describe('Float32 step size at site coordinates (architecture section 4.1)', () => {
  it('is 1.6 cm at E = 186,300 m', () => {
    expect(float32Step(186_300)).toBe(2 ** -6); // 0.015625 m
  });

  it('is 3.1 cm at N = 319,600 m', () => {
    expect(float32Step(319_600)).toBe(2 ** -5); // 0.03125 m
  });

  it('is 0.06 mm at the edge of a local frame of +/-1000 m', () => {
    expect(float32Step(1_000)).toBe(2 ** -14); // 0.000061 m
    expect(float32Step(999.999)).toBe(2 ** -14);
  });

  it('loses millimetres on a raw easting and keeps them on a local one', () => {
    const origin = 186_300;
    const easting = 186_300.123; // Float64, site frame

    const rawError = Math.abs(Math.fround(easting) - easting);
    const localError = Math.abs(Math.fround(easting - origin) - (easting - origin));

    expect(rawError).toBeGreaterThan(0.001); // more than 1 mm
    expect(localError).toBeLessThan(0.000_001); // less than 1 micrometre
  });
});

describe('test environment', () => {
  it('has no DOM', () => {
    expect('document' in globalThis).toBe(false);
    expect('window' in globalThis).toBe(false);
  });
});
