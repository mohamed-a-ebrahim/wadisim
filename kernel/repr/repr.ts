// Contract four: representation (docs/ARCHITECTURE.md section 8, ADR-007).
//
// A representation turns features or fields into something drawn, and answers
// where a ray meets it. The contract names no renderer type: a ray and a hit are
// plain numbers in scene coordinates, and a feature is a layer name and an identity.
//
// Step 2 had `build`, `pick` and `dispose`. Step 4 (ADR-012, section 4): `build`
// takes a view of the store, and `apply` takes a scenario's changes, so that a
// removed feature is hidden without a rebuild.

import type { SpatialFrame, Vec3, WorldPoint } from '../frame/index';
import type { ChangeSet, FeatureId, StoreView } from '../store/index';

/** A feature, by the name of its layer and its identity. Never a mesh or an index. */
export interface FeatureRef {
  readonly layer: string;
  readonly id: FeatureId;
}

/** A ray in scene coordinates, Float64. The direction has length 1. */
export interface PickRay {
  readonly origin: Vec3;
  readonly direction: Vec3;
}

/** Where a ray meets one representation. */
export interface PickHit {
  /** Distance from the ray's origin along the ray, in metres. Never negative. */
  readonly distance: number;
  /** The point of the hit, in scene coordinates. */
  readonly position: Vec3;
  /** The feature that was hit, or null for something without identity, such as terrain. */
  readonly feature: FeatureRef | null;
}

/** The answer to a pick over the whole scene. */
export interface PickResult {
  readonly feature: FeatureRef | null;
  /** The point of the hit, in frame coordinates, through `frame.toWorld`. */
  readonly position: WorldPoint;
  readonly distance: number;
}

export interface Representation {
  /** Derives everything that is drawn, from a view of the store. A representation is built once. */
  build(view: StoreView, frame: SpatialFrame): Promise<void>;
  /** The nearest intersection of the ray with this representation, or null. A feature it hides is not hit. */
  pick(ray: PickRay): PickHit | null;
  /**
   * Takes the changes of a scenario: it updates what it draws of the layers
   * they touch, and ignores the rest. A change it cannot draw without a
   * rebuild is refused with an error (ADR-012, section 4).
   */
  apply(changes: ChangeSet): void;
  /** Frees what `build` created. */
  dispose(): void;
}

function requireFiniteVec(v: Vec3, what: string): void {
  if (!Number.isFinite(v.x) || !Number.isFinite(v.y) || !Number.isFinite(v.z)) {
    throw new Error(`pick ray: ${what} must be three finite numbers, got (${v.x}, ${v.y}, ${v.z})`);
  }
}

/** Builds a ray. The direction is scaled to length 1; a direction of length 0 is an error. */
export function createPickRay(origin: Vec3, direction: Vec3): PickRay {
  requireFiniteVec(origin, 'origin');
  requireFiniteVec(direction, 'direction');
  const length = Math.hypot(direction.x, direction.y, direction.z);
  if (!(length > 0)) throw new Error('pick ray: direction must not have length 0');
  return {
    origin: { x: origin.x, y: origin.y, z: origin.z },
    direction: { x: direction.x / length, y: direction.y / length, z: direction.z / length },
  };
}

/**
 * The ray that starts at (e, n, fromH) in frame coordinates and points straight
 * down. It uses only the frame's own mapping.
 */
export function rayDown(frame: SpatialFrame, e: number, n: number, fromH: number): PickRay {
  const origin = frame.toLocal(e, n, fromH);
  const below = frame.toLocal(e, n, fromH - 1);
  return createPickRay(origin, { x: below.x - origin.x, y: below.y - origin.y, z: below.z - origin.z });
}

/**
 * Asks every representation where the ray meets it and returns the nearest hit,
 * with its position in frame coordinates. Returns null when nothing is hit. On
 * equal distances the earlier representation in the list wins.
 */
export function pickNearest(
  representations: readonly Representation[],
  ray: PickRay,
  frame: SpatialFrame,
): PickResult | null {
  let nearest: PickHit | null = null;
  for (const representation of representations) {
    const hit = representation.pick(ray);
    if (hit === null) continue;
    if (!(hit.distance >= 0)) {
      throw new Error(`pick: a representation returned a hit at distance ${hit.distance}; a distance is never negative`);
    }
    if (nearest === null || hit.distance < nearest.distance) nearest = hit;
  }
  if (nearest === null) return null;
  const { x, y, z } = nearest.position;
  return { feature: nearest.feature, position: frame.toWorld(x, y, z), distance: nearest.distance };
}
