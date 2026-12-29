// Item 1: the site drawn by Giro3D at the event domain's extent: the terrain from
// its raw file as the engine tiles it, every building part and every road with
// its identity. Experiment 024's site.ts on the larger site, its sun and sky left
// out (not among this test's items).
//
// - The instance in EPSG:25830, registered with its proj4 definition
//   (apidoc/index.html, "Register a custom CRS"; CoordinateSystem.register).
// - The terrain: the raw GeoTIFF window of the ICV over the domain (6,000 by
//   4,000 cells of 1 m, 512-cell tiles, no overviews), read by GeoTIFFSource as
//   an ElevationLayer of a Map (examples/geotiff-elevation.html). The page of
//   GeoTIFFSource says "Performance might be degraded if the GeoTIFF is not
//   optimized for streaming. We recommend using Cloud Optimized GeoTIFFs". The
//   raw window is read as it is; how long the map takes to load is measured.
//   The map is lit by its hillshade model (Map, "Lighting and shadows").
// - The buildings: the package's building parts, as OpenLayers features with
//   the part's identity and its building's identity and attributes, extruded
//   from hBase to hTop by a FeatureCollection (options `elevation` and
//   `extrusionOffset`; examples/ign-data.html). The page of FeatureCollection:
//   "If your source doesn't have a notion of level of detail ... you must
//   choose one level where data will be downloaded ... You must configure both
//   minLevel and maxLevel to this level." `level=N` chooses it; 0, one tile for
//   the whole domain, is experiment 024's.
// - The roads: the package's roads, as OpenLayers line features with the OSM way
//   id, draped on the Map by a ColorLayer of a VectorSource
//   (examples/vector-source.html).

import Feature from 'ol/Feature.js';
import LineString from 'ol/geom/LineString.js';
import Polygon from 'ol/geom/Polygon.js';
import OlVectorSource from 'ol/source/Vector.js';
import { Stroke, Style } from 'ol/style.js';
import { AmbientLight, Color, DirectionalLight, Vector3 } from 'three';
import type { PerspectiveCamera } from 'three';
import CoordinateSystem from '@giro3d/giro3d/core/geographic/CoordinateSystem.js';
import Extent from '@giro3d/giro3d/core/geographic/Extent.js';
import Instance from '@giro3d/giro3d/core/Instance.js';
import ColorLayer from '@giro3d/giro3d/core/layer/ColorLayer.js';
import ElevationLayer from '@giro3d/giro3d/core/layer/ElevationLayer.js';
import FeatureCollection from '@giro3d/giro3d/entities/FeatureCollection.js';
import Map from '@giro3d/giro3d/entities/Map.js';
import { MapLightingMode } from '@giro3d/giro3d/entities/MapLightingOptions.js';
import GeoTIFFSource from '@giro3d/giro3d/sources/GeoTIFFSource.js';
import VectorSource from '@giro3d/giro3d/sources/VectorSource.js';

/** The second site's event domain, as its package and raw files name it (an experiment may name a site). */
export const SITE = {
  id: 'paiporta-domain',
  crs: 'EPSG:25830',
  // pyproj 3.8.0 (PROJ 9.8.1): CRS('EPSG:25830').to_proj4(), in the tools environment (experiment 024).
  proj4: '+proj=utm +zone=30 +ellps=GRS80 +units=m +no_defs +type=crs',
  bbox: { minE: 717000, minN: 4365500, maxE: 723000, maxN: 4369500 },
  packageUrl: '/processed/paiporta-domain/',
  terrainTiff: '/raw/icv/030201_MDT_2015PVAL0100_hoja_0722_window_717000_4365500_723000_4369500.tif',
  /** The pilot box, inside the domain: where experiment 018's street view is placed. */
  pilotBox: { minE: 721600, minN: 4366900, maxE: 722600, maxN: 4367900 },
};

/** Experiment 018's two views (experiments/018-visual-feasibility/page/settings.ts, VIEWS). */
export const VIEWS = {
  // Scaled to the domain: its share of the domain's diagonal, from the domain's middle.
  overview: { azimuthDeg: 200, elevationDeg: 32, distanceShare: 0.62, targetShare: { e: 0.5, n: 0.5 }, box: 'domain' },
  // Along a street: 018's street view as it is on the pilot box, which lies in the domain.
  street: { azimuthDeg: 235, elevationDeg: 14, distanceShare: 0.16, targetShare: { e: 0.5, n: 0.55 }, box: 'pilot' },
} as const;
export type ViewName = keyof typeof VIEWS;

interface PackageFeature {
  readonly id: string;
  readonly values: Record<string, unknown>;
  readonly refs?: Record<string, string>;
  readonly geometry: number[][][] | number[][][][];
}
interface PackageLayer {
  readonly features: readonly PackageFeature[];
}

export interface SiteScene {
  readonly instance: Instance;
  readonly crs: CoordinateSystem;
  readonly map: Map;
  readonly buildings: FeatureCollection;
  readonly partCount: number;
  readonly roadCount: number;
  readonly heights: { readonly minTerrain: number; readonly maxTop: number };
  readonly terrainUrl: string;
  readonly level: number;
  /** Places the camera at one of experiment 018's views. */
  setView(name: ViewName): { position: number[]; target: number[] };
}

async function layerOf(file: string): Promise<PackageLayer> {
  const response = await fetch(`${SITE.packageUrl}${file}`);
  if (!response.ok) throw new Error(`site: ${file}: HTTP ${response.status}`);
  return (await response.json()) as PackageLayer;
}

export async function buildSite(target: HTMLDivElement, minTerrain: number, options: { level: number }): Promise<SiteScene> {
  const crs = CoordinateSystem.register(SITE.crs, SITE.proj4);
  const instance = new Instance({ target, crs, backgroundColor: '#10141a' });
  const { minE, minN, maxE, maxN } = SITE.bbox;
  const extent = new Extent(crs, minE, maxE, minN, maxN);

  const terrainUrl = SITE.terrainTiff;
  const map = new Map({ extent, lighting: { enabled: true, mode: MapLightingMode.Hillshade }, backgroundColor: '#8a8478' });
  await instance.add(map);
  await map.addLayer(new ElevationLayer({ name: 'terrain', extent, source: new GeoTIFFSource({ url: terrainUrl, crs }) }));

  // Plain lights for the buildings' shading (no sun: not among this test's items).
  instance.scene.add(new AmbientLight(0xffffff, 1.2));
  const light = new DirectionalLight(0xffffff, 2.0);
  light.position.set((minE + maxE) / 2 - 2000, (minN + maxN) / 2 - 3000, 3000);
  light.target.position.set((minE + maxE) / 2, (minN + maxN) / 2, 0);
  instance.scene.add(light, light.target);
  light.updateMatrixWorld(true);
  light.target.updateMatrixWorld(true);

  // The buildings: each part a feature, with its building's identity and attributes.
  const [buildingsLayer, partsLayer, roadsLayer] = await Promise.all([layerOf('buildings.json'), layerOf('building_parts.json'), layerOf('roads.json')]);
  const buildingById = new globalThis.Map(buildingsLayer.features.map((building) => [building.id, building]));
  const parts: Feature[] = [];
  let maxTop = -Infinity;
  for (const part of partsLayer.features) {
    const hBase = part.values.hBase as number;
    const hTop = part.values.hTop as number;
    const buildingId = part.refs?.building ?? null;
    if (!(hTop > hBase) || buildingId === null) continue;
    const building = buildingById.get(buildingId);
    const feature = new Feature({ geometry: new Polygon(part.geometry as number[][][]) });
    feature.setId(part.id);
    feature.setProperties({ partId: part.id, buildingId, hBase, hTop, building: building?.values ?? null });
    parts.push(feature);
    maxTop = Math.max(maxTop, hTop);
  }
  const buildings = new FeatureCollection({
    name: 'buildings',
    source: new OlVectorSource({ features: parts }),
    extent,
    minLevel: options.level,
    maxLevel: options.level,
    elevation: (feature) => feature.get('hBase') as number,
    extrusionOffset: (feature) => (feature.get('hTop') as number) - (feature.get('hBase') as number),
    style: { fill: { color: new Color('#d9d2c5'), shading: true } },
  });
  await instance.add(buildings);

  // The roads, draped on the terrain.
  const roads = roadsLayer.features.map((road) => {
    const feature = new Feature({ geometry: new LineString((road.geometry as number[][][])[0] as number[][]) });
    feature.setId(road.id);
    feature.setProperties({ ...road.values });
    return feature;
  });
  await map.addLayer(
    new ColorLayer({
      name: 'roads',
      extent,
      source: new VectorSource({ data: roads, dataProjection: crs, style: new Style({ stroke: new Stroke({ color: '#5b5f66', width: 4 }) }) }),
    }),
  );

  // Experiment 018's views: azimuth, elevation, a share of the box's diagonal
  // from a target at a share of the box, at half the height between the lowest
  // terrain and the highest top; a vertical field of view of 45°.
  const camera = instance.view.camera as PerspectiveCamera;
  const setView = (name: ViewName) => {
    const view = VIEWS[name];
    const box = view.box === 'domain' ? SITE.bbox : SITE.pilotBox;
    const diagonal = Math.hypot(box.maxE - box.minE, box.maxN - box.minN);
    const aim = new Vector3(box.minE + view.targetShare.e * (box.maxE - box.minE), box.minN + view.targetShare.n * (box.maxN - box.minN), (minTerrain + maxTop) / 2);
    const azimuth = (view.azimuthDeg * Math.PI) / 180;
    const elevation = (view.elevationDeg * Math.PI) / 180;
    const distance = view.distanceShare * diagonal;
    camera.fov = 45;
    camera.position.set(
      aim.x + distance * Math.cos(elevation) * Math.sin(azimuth),
      aim.y + distance * Math.cos(elevation) * Math.cos(azimuth),
      aim.z + distance * Math.sin(elevation),
    );
    camera.up.set(0, 0, 1);
    camera.lookAt(aim);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
    instance.notifyChange(camera);
    return { position: camera.position.toArray(), target: aim.toArray() };
  };
  setView('overview');

  return { instance, crs, map, buildings, partCount: parts.length, roadCount: roads.length, heights: { minTerrain, maxTop }, terrainUrl, level: options.level, setView };
}
