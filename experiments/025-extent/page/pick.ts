// Item 2: a click on a building returns its source identity and its
// attributes, by Giro3D's own picking: Instance.pickObjectsAt with `where`
// (classes/core_Instance.Instance.html#pickObjectsAt; examples/wfs-mesh.html,
// where a picked object's `userData.feature` is the OpenLayers feature).

import { Vector2 } from 'three';
import type FeatureCollection from '@giro3d/giro3d/entities/FeatureCollection.js';
import type Instance from '@giro3d/giro3d/core/Instance.js';
import type Feature from 'ol/Feature.js';

export interface BuildingPick {
  readonly partId: string;
  readonly buildingId: string;
  readonly attributes: Record<string, unknown> | null;
  readonly point: { readonly x: number; readonly y: number; readonly z: number };
}

/** The building under a pixel of the canvas, or null. */
export function pickBuilding(instance: Instance, buildings: FeatureCollection, x: number, y: number): BuildingPick | null {
  const results = instance.pickObjectsAt(new Vector2(x, y), { where: [buildings], sortByDistance: true });
  const found = results[0];
  if (found === undefined) return null;
  const feature = (found.object.userData as { feature?: Feature }).feature;
  if (feature === undefined) return null;
  return {
    partId: feature.get('partId') as string,
    buildingId: feature.get('buildingId') as string,
    attributes: feature.get('building') as Record<string, unknown> | null,
    point: { x: found.point.x, y: found.point.y, z: found.point.z },
  };
}
