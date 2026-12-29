// modules/sun: the sun's place, computed and not chosen (ADR-013; experiment
// 018, task B.2, moved here as it was measured).
//
// The solar position of NOAA's Global Monitoring Laboratory ("NOAA Solar
// Calculator", its spreadsheet NOAA_Solar_Calculations_day.xls), which follows
// Meeus, "Astronomical Algorithms": the sun's apparent longitude, its
// declination and the equation of time from the Julian century, then the hour
// angle at the site, then elevation and azimuth. Stated accuracy about 0.01°
// for dates between 1800 and 2100. Its refraction is the spreadsheet's too.
//
// The direction is then turned from true north to grid north by the site's own
// grid bearing of true north (sun/<site-id>.json, from pyproj; architecture
// section 4.4). The bearing is the package's (`globe` in its manifest, written
// by tools/package.py). This module has no DOM and no renderer and imports no
// other module: it runs in Node as well, where it is checked against JPL
// Horizons (sun.test.ts).

export interface SunPlace {
  /** The moment, in UTC. */
  readonly utc: string;
  readonly latitudeDeg: number;
  /** East positive. */
  readonly longitudeDeg: number;
}

export interface SunPosition {
  /** Degrees clockwise from true north. */
  readonly azimuthTrueDeg: number;
  /** Geometric elevation, without the atmosphere's refraction. */
  readonly elevationAirlessDeg: number;
  /** The elevation as seen: with the spreadsheet's refraction. */
  readonly elevationRefractedDeg: number;
  readonly declinationDeg: number;
  readonly equationOfTimeMin: number;
}

const rad = (deg: number): number => (deg * Math.PI) / 180;
const deg = (radians: number): number => (radians * 180) / Math.PI;
const mod = (value: number, by: number): number => ((value % by) + by) % by;

/** Julian day of a UTC moment. */
export function julianDay(utc: string): number {
  const ms = Date.parse(utc);
  if (!Number.isFinite(ms) || !/Z$|[+-]\d\d:\d\d$/.test(utc)) throw new Error(`sun: a moment is an ISO time with its zone, got "${utc}"`);
  return ms / 86_400_000 + 2_440_587.5;
}

/** The refraction of the NOAA spreadsheet, in degrees, for a geometric elevation. */
export function refractionDeg(elevationDeg: number): number {
  const e = elevationDeg;
  if (e > 85) return 0;
  const t = Math.tan(rad(e));
  if (e > 5) return (58.1 / t - 0.07 / t ** 3 + 0.000086 / t ** 5) / 3600;
  if (e > -0.575) return (1735 + e * (-518.2 + e * (103.4 + e * (-12.79 + e * 0.711)))) / 3600;
  return -20.772 / t / 3600;
}

export function sunPosition(place: SunPlace): SunPosition {
  const jd = julianDay(place.utc);
  const jc = (jd - 2_451_545) / 36_525;
  const meanLong = mod(280.46646 + jc * (36000.76983 + jc * 0.0003032), 360);
  const meanAnom = 357.52911 + jc * (35999.05029 - 0.0001537 * jc);
  const eccent = 0.016708634 - jc * (0.000042037 + 0.0000001267 * jc);
  const centre =
    Math.sin(rad(meanAnom)) * (1.914602 - jc * (0.004817 + 0.000014 * jc)) +
    Math.sin(rad(2 * meanAnom)) * (0.019993 - 0.000101 * jc) +
    Math.sin(rad(3 * meanAnom)) * 0.000289;
  const trueLong = meanLong + centre;
  const omega = 125.04 - 1934.136 * jc;
  const apparentLong = trueLong - 0.00569 - 0.00478 * Math.sin(rad(omega));
  const meanObliq = 23 + (26 + (21.448 - jc * (46.815 + jc * (0.00059 - jc * 0.001813))) / 60) / 60;
  const obliq = meanObliq + 0.00256 * Math.cos(rad(omega));
  const declination = deg(Math.asin(Math.sin(rad(obliq)) * Math.sin(rad(apparentLong))));
  const y = Math.tan(rad(obliq / 2)) ** 2;
  const eqTime =
    4 *
    deg(
      y * Math.sin(2 * rad(meanLong)) -
        2 * eccent * Math.sin(rad(meanAnom)) +
        4 * eccent * y * Math.sin(rad(meanAnom)) * Math.cos(2 * rad(meanLong)) -
        0.5 * y * y * Math.sin(4 * rad(meanLong)) -
        1.25 * eccent * eccent * Math.sin(2 * rad(meanAnom)),
    );
  // Minutes past midnight UTC, from the Julian day: its fraction from noon.
  const minutesUtc = mod((jd + 0.5) * 1440, 1440);
  const trueSolarTime = mod(minutesUtc + eqTime + 4 * place.longitudeDeg, 1440);
  const hourAngle = trueSolarTime / 4 < 0 ? trueSolarTime / 4 + 180 : trueSolarTime / 4 - 180;
  const lat = rad(place.latitudeDeg);
  const dec = rad(declination);
  const cosZenith = Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(rad(hourAngle));
  const zenith = deg(Math.acos(Math.min(1, Math.max(-1, cosZenith))));
  const elevation = 90 - zenith;
  const cosAz = (Math.sin(lat) * Math.cos(rad(zenith)) - Math.sin(dec)) / (Math.cos(lat) * Math.sin(rad(zenith)));
  const a = deg(Math.acos(Math.min(1, Math.max(-1, cosAz))));
  const azimuth = hourAngle > 0 ? mod(a + 180, 360) : mod(540 - a, 360);
  return {
    azimuthTrueDeg: azimuth,
    elevationAirlessDeg: elevation,
    elevationRefractedDeg: elevation + refractionDeg(elevation),
    declinationDeg: declination,
    equationOfTimeMin: eqTime,
  };
}

/** What the page lights the scene with: the direction to the sun on the grid. */
export interface GridSun {
  /** Degrees clockwise from grid north. */
  readonly azimuthGridDeg: number;
  /** The elevation as seen. */
  readonly elevationDeg: number;
  readonly position: SunPosition;
}

/**
 * The sun on the grid. `trueNorthGridBearingDeg` is the grid bearing of true
 * north at the site: a direction of true azimuth A has the grid bearing
 * A + that.
 */
export function gridSun(place: SunPlace, trueNorthGridBearingDeg: number): GridSun {
  const position = sunPosition(place);
  return {
    azimuthGridDeg: mod(position.azimuthTrueDeg + trueNorthGridBearingDeg, 360),
    elevationDeg: position.elevationRefractedDeg,
    position,
  };
}

/** The unit vector toward the sun in frame terms: east, north, up. */
export function towardSun(azimuthGridDeg: number, elevationDeg: number): { e: number; n: number; h: number } {
  const horizontal = Math.cos(rad(elevationDeg));
  return {
    e: horizontal * Math.sin(rad(azimuthGridDeg)),
    n: horizontal * Math.cos(rad(azimuthGridDeg)),
    h: Math.sin(rad(elevationDeg)),
  };
}

/** Where a site is on the globe, as its package says (the manifest's `globe`). */
export interface SiteGlobe {
  readonly latitudeDeg: number;
  /** East positive. */
  readonly longitudeDeg: number;
  /** The grid bearing of true north at the site: a true azimuth A has the grid bearing A + this. */
  readonly trueNorthGridBearingDeg: number;
}

/** The sun of a site at a moment: on the grid, and the unit vector toward it in frame terms. */
export interface SiteSun extends GridSun {
  readonly utc: string;
  /** East, north, up; unit length. */
  readonly toward: { readonly e: number; readonly n: number; readonly h: number };
  /** True when the sun as seen is under the horizon. */
  readonly belowHorizon: boolean;
}

export function siteSun(globe: SiteGlobe, utc: string): SiteSun {
  const sun = gridSun({ utc, latitudeDeg: globe.latitudeDeg, longitudeDeg: globe.longitudeDeg }, globe.trueNorthGridBearingDeg);
  return { ...sun, utc, toward: towardSun(sun.azimuthGridDeg, sun.elevationDeg), belowHorizon: sun.elevationDeg < 0 };
}

/**
 * The UTC moment of an hour of local mean solar time at a longitude: the clock
 * of the sun at the site, twelve at the sun's mean noon, with no time zone and
 * no equation of time. `date` is YYYY-MM-DD, `hours` from 0 to 24.
 */
export function localMeanSolarToUtc(date: string, hours: number, longitudeDeg: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`sun: a date is YYYY-MM-DD, got "${date}"`);
  if (!(hours >= 0 && hours <= 24)) throw new Error(`sun: an hour is from 0 to 24, got ${hours}`);
  const midnight = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(midnight)) throw new Error(`sun: no such date "${date}"`);
  const ms = midnight + (hours - longitudeDeg / 15) * 3_600_000;
  return new Date(Math.round(ms / 1000) * 1000).toISOString().replace('.000Z', 'Z');
}

/** The hour of local mean solar time of a UTC moment at a longitude, and its date. */
export function utcToLocalMeanSolar(utc: string, longitudeDeg: number): { date: string; hours: number } {
  const ms = Date.parse(utc);
  if (!Number.isFinite(ms)) throw new Error(`sun: not a moment "${utc}"`);
  const local = new Date(ms + (longitudeDeg / 15) * 3_600_000);
  const date = local.toISOString().slice(0, 10);
  const hours = (local.getTime() - Date.parse(`${date}T00:00:00Z`)) / 3_600_000;
  return { date, hours };
}
