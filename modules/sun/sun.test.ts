// The sun against JPL Horizons (experiment 018, task B.2, moved here with the
// code). Horizons' answers were fetched in experiment 018 and are kept in
// .lab/docs-018/horizons/, which is not committed; the four numbers of each
// answer are written here from them (experiments/018-visual-feasibility/
// results/sun-check.json). Like is compared with like: the geometric
// elevation with Horizons' airless one, the refracted with the refracted.
// Tests may name a site and its numbers (hard rule 14).

import { describe, expect, it } from 'vitest';
import { localMeanSolarToUtc, siteSun, sunPosition, utcToLocalMeanSolar } from './index';

const CASES = [
  {
    site: 'paiporta-pilot',
    utc: '2024-10-29T14:00:00Z',
    globe: { latitudeDeg: 39.427536841289744, longitudeDeg: -0.41965946674894666, trueNorthGridBearingDeg: -1.639604852938403 },
    horizons: { azimuthDeg: 217.695360005, airlessDeg: 28.276115457, refractedDeg: 28.30734771 },
  },
  {
    site: 'valkenburg-pilot',
    utc: '2021-07-14T13:00:00Z',
    globe: { latitudeDeg: 50.86446185071476, longitudeDeg: 5.831773712852594, trueNorthGridBearingDeg: -0.3481320836055847 },
    horizons: { azimuthDeg: 214.5025, airlessDeg: 57.0484, refractedDeg: 57.0594 },
  },
] as const;

const angle = (a: number, b: number): number => Math.abs(((a - b + 540) % 360) - 180);

describe('the sun (modules/sun)', () => {
  for (const c of CASES) {
    it(`is within 0.01° of JPL Horizons on ${c.site} at ${c.utc}, like with like`, () => {
      const p = sunPosition({ utc: c.utc, latitudeDeg: c.globe.latitudeDeg, longitudeDeg: c.globe.longitudeDeg });
      expect(angle(p.azimuthTrueDeg, c.horizons.azimuthDeg)).toBeLessThan(0.01);
      expect(Math.abs(p.elevationAirlessDeg - c.horizons.airlessDeg)).toBeLessThan(0.01);
      expect(Math.abs(p.elevationRefractedDeg - c.horizons.refractedDeg)).toBeLessThan(0.01);
    });
  }

  it('turns true north to grid north by the bearing, and points toward the sun in frame terms', () => {
    const c = CASES[0];
    const sun = siteSun(c.globe, c.utc);
    expect(sun.azimuthGridDeg).toBeCloseTo(sun.position.azimuthTrueDeg + c.globe.trueNorthGridBearingDeg, 10);
    expect(Math.hypot(sun.toward.e, sun.toward.n, sun.toward.h)).toBeCloseTo(1, 12);
    // In the afternoon the sun is south-west: west (e < 0) and south (n < 0), above the horizon.
    expect(sun.toward.e).toBeLessThan(0);
    expect(sun.toward.n).toBeLessThan(0);
    expect(sun.toward.h).toBeGreaterThan(0);
    expect(sun.belowHorizon).toBe(false);
    expect(siteSun(c.globe, '2024-10-29T02:00:00Z').belowHorizon).toBe(true);
  });

  it('converts local mean solar time and back', () => {
    // 14:00 at longitude 15° E is 13:00 UTC.
    expect(localMeanSolarToUtc('2026-06-21', 14, 15)).toBe('2026-06-21T13:00:00Z');
    expect(localMeanSolarToUtc('2026-06-21', 14, -0.42)).toBe('2026-06-21T14:01:41Z');
    const back = utcToLocalMeanSolar('2026-06-21T13:00:00Z', 15);
    expect(back.date).toBe('2026-06-21');
    expect(back.hours).toBeCloseTo(14, 9);
    expect(() => localMeanSolarToUtc('21/06/2026', 14, 0)).toThrow(/YYYY-MM-DD/);
  });
});
