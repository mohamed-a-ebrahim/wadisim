// Experiment 014: the yardstick of rung 5 (D-061) as code. The ranges come
// from expected.json, which was committed before any run; nothing here holds a
// tolerance of its own except the backends', which are the brief's.

export interface Verdict {
  readonly quantity: string;
  readonly point: number | null;
  /** Null: reported, not judged. */
  readonly passed: boolean | null;
  readonly value: number | boolean | null;
  /** The range the value must lie in, or the bound it must reach, as the expected file gives it. */
  readonly passesIn: readonly [number, number] | number | boolean | null;
  /** How far outside its range the value lies, in the quantity's unit; 0 when inside. */
  readonly outsideBy: number | null;
  readonly note?: string;
}

/** A value against a closed range. A missing value fails. */
export function inRange(quantity: string, point: number | null, value: number | null, range: readonly [number, number]): Verdict {
  if (value === null || Number.isNaN(value)) return { quantity, point, passed: false, value, passesIn: range, outsideBy: null, note: 'no value' };
  const outsideBy = value < range[0] ? range[0] - value : value > range[1] ? value - range[1] : 0;
  return { quantity, point, passed: outsideBy === 0, value, passesIn: range, outsideBy };
}

export function atLeast(quantity: string, point: number | null, value: number, bound: number): Verdict {
  return { quantity, point, passed: value >= bound, value, passesIn: bound, outsideBy: value >= bound ? 0 : bound - value };
}

export function reported(quantity: string, point: number | null, value: number | boolean | null, note: string): Verdict {
  return { quantity, point, passed: null, value, passesIn: null, outsideBy: null, note };
}

/** What a run gives at one point. */
export interface PointResult {
  readonly id: number;
  readonly peakDepthM: number;
  readonly firstWaterSeconds: number | null;
  readonly depthAtTheEndM: number;
  readonly levelAtTheEndM: number;
}

interface ExpectedPoint45 {
  readonly id: number;
  readonly peakDepthPassesInM: readonly [number, number];
  readonly firstWaterPassesInSeconds: readonly [number, number];
  readonly depthAtTheEndPassesInM?: readonly [number, number];
}

/** Tests 4 and 5 at their points: peak depth, first water and, in test 5, the depth at the end. */
export function judgePoints45(points: readonly PointResult[], expected: readonly ExpectedPoint45[]): Verdict[] {
  const out: Verdict[] = [];
  for (const want of expected) {
    const got = points.find((point) => point.id === want.id);
    if (got === undefined) throw new Error(`experiment 014: no result at point ${want.id}`);
    out.push(inRange('peak depth, m', want.id, got.peakDepthM, want.peakDepthPassesInM));
    out.push(inRange('first water, s', want.id, got.firstWaterSeconds, want.firstWaterPassesInSeconds));
    if (want.depthAtTheEndPassesInM !== undefined) out.push(inRange('depth at the end, m', want.id, got.depthAtTheEndM, want.depthAtTheEndPassesInM));
  }
  return out;
}

interface ExpectedPoint2 {
  readonly id: number;
  /** Null where the full packages do not agree. */
  readonly wetInTheFullPackages: boolean | null;
  readonly levelPassesInM?: readonly [number, number];
}

/** Test 2 at its points: wet or dry, and the level at the end where the point ends wet and has a range. */
export function judgePoints2(points: readonly PointResult[], expected: readonly ExpectedPoint2[], wetM: number): Verdict[] {
  const out: Verdict[] = [];
  for (const want of expected) {
    const got = points.find((point) => point.id === want.id);
    if (got === undefined) throw new Error(`experiment 014: no result at point ${want.id}`);
    const wet = got.depthAtTheEndM >= wetM;
    if (want.wetInTheFullPackages === null) out.push(reported('wet at the end', want.id, wet, 'the full packages do not agree here'));
    else out.push({ quantity: 'wet at the end', point: want.id, passed: wet === want.wetInTheFullPackages, value: wet, passesIn: want.wetInTheFullPackages, outsideBy: null });
    if (!wet) continue;
    if (want.levelPassesInM === undefined) out.push(reported('level at the end, m', want.id, got.levelAtTheEndM, 'no range could be read here'));
    else out.push(inRange('level at the end, m', want.id, got.levelAtTheEndM, want.levelPassesInM));
  }
  return out;
}

/** True when every judged quantity passed. */
export function allPassed(verdicts: readonly Verdict[]): boolean {
  return verdicts.every((verdict) => verdict.passed !== false);
}

/** A backend against the reference at one point, by the brief's tolerances. */
export function judgeBackendPoint(
  id: number,
  backend: { peakDepthM: number; depthAtTheEndM: number; firstWaterSeconds: number | null },
  reference: { peakDepthM: number; depthAtTheEndM: number; firstWaterSeconds: number | null },
  tolerance: { depthM: number; intervalSeconds: number },
): Verdict[] {
  const depth = (quantity: string, here: number, there: number): Verdict => {
    const difference = Math.abs(here - there);
    return { quantity, point: id, passed: difference <= tolerance.depthM, value: here - there, passesIn: [-tolerance.depthM, tolerance.depthM], outsideBy: Math.max(0, difference - tolerance.depthM) };
  };
  const out = [depth('peak depth, backend less reference, m', backend.peakDepthM, reference.peakDepthM), depth('depth at the end, backend less reference, m', backend.depthAtTheEndM, reference.depthAtTheEndM)];
  const a = backend.firstWaterSeconds;
  const b = reference.firstWaterSeconds;
  if (a === null || b === null) {
    out.push({ quantity: 'first water, backend less reference, s', point: id, passed: a === b, value: null, passesIn: [-tolerance.intervalSeconds, tolerance.intervalSeconds], outsideBy: null, note: a === b ? 'neither has first water' : 'one has first water and the other has not' });
  } else {
    const difference = Math.abs(a - b);
    out.push({ quantity: 'first water, backend less reference, s', point: id, passed: difference <= tolerance.intervalSeconds, value: a - b, passesIn: [-tolerance.intervalSeconds, tolerance.intervalSeconds], outsideBy: Math.max(0, difference - tolerance.intervalSeconds) });
  }
  return out;
}
