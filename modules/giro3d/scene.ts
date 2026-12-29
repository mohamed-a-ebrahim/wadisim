// The site in Giro3D's scene (ADR-015): the instance in the frame's CRS, the
// terrain from the package's COG, every drawn solid extruded and every lines
// layer draped with its feature's identity, a pick that returns a FeatureRef,
// colours and a selection per feature, the lab's sun on the engine's light,
// the camera and its controls, and the frame's hooks.
//
// Experiment 025's page (site.ts, pick.ts) made a part of the lab. Giro3D 2.0.7's
// pages (https://giro3d.org/latest/apidoc/, read 2026-11-24 and 25; saved in
// .lab/docs-024/ and .lab/docs-026/): CoordinateSystem.register ("it is
// recommended to provide WKT definitions"), Map with an ElevationLayer of a
// GeoTIFFSource, FeatureCollection (`elevation`, `extrusionOffset`, a style
// function, `updateStyles`; "choose one level ... configure both minLevel and
// maxLevel"), ColorLayer of a VectorSource (`updateFeature`),
// Instance.pickObjectsAt with `where` and `pickFeatures`, View.setControls,
// the instance's `before-render` and `after-render` events.
//
// Nothing of a site is written here: the app gives the CRS, the box, the
// terrain's URL and the layers, from the package (hard rule 14).

import Feature from 'ol/Feature.js';
import MultiLineString from 'ol/geom/MultiLineString.js';
import Polygon from 'ol/geom/Polygon.js';
import OlVectorSource from 'ol/source/Vector.js';
import { Stroke, Style } from 'ol/style.js';
import { AmbientLight, BufferAttribute, BufferGeometry, Color, DirectionalLight, Group, Mesh, MeshLambertMaterial, Object3D, Vector2, Vector3 } from 'three';
import type { PerspectiveCamera } from 'three';
import { MapControls } from 'three/examples/jsm/controls/MapControls.js';
import * as LAB from 'three/webgpu';
import CoordinateSystem from '@giro3d/giro3d/core/geographic/CoordinateSystem.js';
import Extent from '@giro3d/giro3d/core/geographic/Extent.js';
import Instance from '@giro3d/giro3d/core/Instance.js';
import ColorLayer from '@giro3d/giro3d/core/layer/ColorLayer.js';
import ElevationLayer from '@giro3d/giro3d/core/layer/ElevationLayer.js';
import FeatureCollection from '@giro3d/giro3d/entities/FeatureCollection.js';
import GiroMap from '@giro3d/giro3d/entities/Map.js';
import { MapLightingMode } from '@giro3d/giro3d/entities/MapLightingOptions.js';
import GeoTIFFSource from '@giro3d/giro3d/sources/GeoTIFFSource.js';
import VectorSource from '@giro3d/giro3d/sources/VectorSource.js';
import type { GridField } from '../../kernel/frame/index';
import type { FeatureRef } from '../../kernel/repr/index';
import type { StoreView } from '../../kernel/store/index';
import { drawnSolids, wallsGeometry } from './site';
import type { SolidsDeclaration, SolidsOfView, WallsDeclaration } from './site';

/** What the engine needs of a site, all of it from the package. */
export interface EngineSite {
  /** The frame's CRS, by its code and its WKT (the package's `terrainCog.crs`). */
  readonly crs: { readonly code: string; readonly wkt: string };
  readonly bbox: { readonly minE: number; readonly minN: number; readonly maxE: number; readonly maxN: number };
  /** The terrain the engine draws, a Cloud Optimized GeoTIFF of the package's heights, and their range. */
  readonly terrain: { readonly url: string; readonly lowest: number; readonly highest: number };
  readonly solids: readonly SolidsDeclaration[];
  /** The lines layers to drape. */
  readonly lines: readonly string[];
}

/** Drawing choices, the app's: none is a value of a site. */
export interface EngineStyle {
  readonly background: string;
  readonly ground: string;
  readonly solids: number;
  readonly lines: number;
  readonly selected: number;
  /** A draped line's width in the pixels of the map's tiles. */
  readonly lineWidth: number;
  readonly walls: number;
}

export interface EngineSceneOptions {
  readonly container: HTMLElement;
  readonly site: EngineSite;
  /** The base view: what is drawn. */
  readonly view: StoreView;
  readonly style: EngineStyle;
}

/** A pick: the feature hit, if any, and the point in frame coordinates. */
export interface EnginePick {
  readonly feature: FeatureRef | null;
  readonly point: { readonly e: number; readonly n: number; readonly h: number };
  /** The lines draped where the ground was hit, by identity: what the map's vector layers hold there. */
  readonly linesThere: readonly FeatureRef[];
}

/** A scenario's barriers, drawn. */
export interface EngineWalls {
  readonly layer: string;
  readonly drawn: number;
  readonly skipped: readonly string[];
  setVisible(on: boolean): void;
  dispose(): void;
}

export interface EngineScene {
  readonly canvas: HTMLCanvasElement;
  /** The drawn solids of a view, for the flood's blocked cells and the query's link. */
  solidsOf(view: StoreView): SolidsOfView[];
  readonly partsDrawn: number;
  readonly linesDrawn: number;
  /** The feature under a pixel of the canvas (CSS pixels from its top left), or the ground there, or null. */
  pickAt(x: number, y: number): EnginePick | null;
  /** A colour of the feature's own, or back to the plain one with null; shown at the next `commitColors`. */
  setFeatureColor(ref: FeatureRef, color: number | null): void;
  /** Draws every colour set since the last commit, restyling only the features that changed. */
  commitColors(): number;
  select(ref: FeatureRef | null): void;
  readonly selected: FeatureRef | null;
  /** The sun toward which the light points, a unit vector in frame terms; under the horizon the light is off. */
  setSun(toward: { readonly e: number; readonly n: number; readonly h: number }): void;
  /** The camera at an azimuth (grid degrees from north) and an elevation, at a share of a box's diagonal from a point of it. */
  setView(view: { azimuthDeg: number; elevationDeg: number; distanceShare: number; target: { e: number; n: number }; box: EngineSite['bbox'] }): void;
  lookAt(e: number, n: number, h: number, distance: number, azimuthDeg: number, elevationDeg: number): void;
  /** Where a point of the frame is on the canvas, in CSS pixels. */
  project(e: number, n: number, h: number): { x: number; y: number };
  addWalls(view: StoreView, declaration: WallsDeclaration, ground: GridField<Float32Array>, width: number, foot: number): EngineWalls;
  /** Called before the engine draws a frame, and after it has drawn one. */
  onBeforeRender(listener: () => void): () => void;
  onAfterRender(listener: () => void): () => void;
  /** While on, a frame is drawn after every frame, as a running simulation needs. */
  keepDrawing(on: boolean): void;
  requestFrame(): void;
  readonly loading: boolean;
  memory(): Record<string, unknown>;
  /** For the shared GPU (gpu.ts): the engine's renderer and camera. */
  readonly engine: { readonly instance: Instance };
  dispose(): void;
}

const keyOf = (layer: string, id: string): string => `${layer}\u0000${id}`;
const hex = (color: number): string => `#${color.toString(16).padStart(6, '0')}`;

/**
 * Refuses a page where Giro3D and the lab do not share one three (ADR-015,
 * section 7): Giro3D's camera and map must be objects of the classes that
 * `three/webgpu`, the flood's three, gives.
 */
function requireOneThree(instance: Instance, map: GiroMap): void {
  const same = Object3D === LAB.Object3D && instance.view.camera instanceof LAB.PerspectiveCamera && map.object3d instanceof LAB.Object3D;
  if (!same) throw new Error('giro3d: Giro3D and the lab do not share one three.js; the route of ADR-015 needs one (see modules/giro3d/one-three.test.ts)');
}

export async function createEngineScene(options: EngineSceneOptions): Promise<EngineScene> {
  const { site, view, style, container } = options;
  const crs = CoordinateSystem.register(site.crs.code, site.crs.wkt);
  const instance = new Instance({ target: container as HTMLDivElement, crs, backgroundColor: style.background });
  const { minE, minN, maxE, maxN } = site.bbox;
  const extent = new Extent(crs, minE, maxE, minN, maxN);

  // The terrain, light-based so that the lab's sun shades it.
  const map = new GiroMap({ extent, lighting: { enabled: true, mode: MapLightingMode.LightBased }, backgroundColor: style.ground });
  await instance.add(map);
  requireOneThree(instance, map);
  await map.addLayer(new ElevationLayer({ name: 'terrain', extent, source: new GeoTIFFSource({ url: site.terrain.url, crs }) }));

  // The light: a sun the app sets, and the sky's share as an ambient light.
  const ambient = new AmbientLight(0xffffff, 1.1);
  const sun = new DirectionalLight(0xfff4e6, 2.2);
  const middle = new Vector3((minE + maxE) / 2, (minN + maxN) / 2, (site.terrain.lowest + site.terrain.highest) / 2);
  sun.target.position.copy(middle);
  instance.scene.add(ambient, sun, sun.target);

  // The solids: one OpenLayers feature per polygon of a drawn solid, with its feature's identity.
  const colors = new Map<string, number>();
  const pending = new Set<string>();
  let selectedKey: string | null = null;
  let selected: FeatureRef | null = null;
  const fillStyles = new Map<number, { fill: { color: Color; shading: boolean } }>();
  const fillOf = (color: number) => {
    let found = fillStyles.get(color);
    if (found === undefined) {
      found = { fill: { color: new Color(hex(color)), shading: true } };
      fillStyles.set(color, found);
    }
    return found;
  };
  const colorOfKey = (key: string, plain: number): number => (key === selectedKey ? style.selected : (colors.get(key) ?? plain));

  const solidCollections: FeatureCollection[] = [];
  let partsDrawn = 0;
  for (const entry of drawnSolids(view, site.solids)) {
    const features = view.layer(entry.featureLayer);
    const declaration = site.solids.find((candidate) => candidate.featureLayer === entry.featureLayer) as SolidsDeclaration;
    const solidsLayer = view.layer(declaration.layer);
    const base = solidsLayer.column(declaration.base);
    const top = solidsLayer.column(declaration.top);
    const olFeatures: Feature[] = [];
    for (const drawn of entry.drawn) {
      const rings = drawn.rings.map((ring) => {
        const points: number[][] = [];
        for (let k = 0; k < ring.length; k += 2) points.push([ring[k] as number, ring[k + 1] as number]);
        return points;
      });
      const feature = new Feature({ geometry: new Polygon(rings) });
      const id = features.idAt(drawn.feature);
      feature.setProperties({
        datumKey: keyOf(entry.featureLayer, id),
        datumLayer: entry.featureLayer,
        datumId: id,
        datumSolid: solidsLayer.idAt(drawn.solid),
        datumBase: base.kind === 'number' ? (base.values[drawn.solid] as number) : 0,
        datumTop: top.kind === 'number' ? (top.values[drawn.solid] as number) : 0,
      });
      olFeatures.push(feature);
    }
    partsDrawn += olFeatures.length;
    const collection = new FeatureCollection({
      name: `solids of ${declaration.layer}`,
      source: new OlVectorSource({ features: olFeatures }),
      extent,
      // One level, the whole box in one tile: experiment 025's, measured over 24 km².
      minLevel: 0,
      maxLevel: 0,
      elevation: (feature) => feature.get('datumBase') as number,
      extrusionOffset: (feature) => (feature.get('datumTop') as number) - (feature.get('datumBase') as number),
      style: (feature) => fillOf(colorOfKey(feature.get('datumKey') as string, style.solids)),
    });
    await instance.add(collection);
    solidCollections.push(collection);
  }

  // The lines layers, draped on the map, each feature with its identity.
  const strokeStyles = new Map<number, Style>();
  const strokeOf = (color: number, selectedLine: boolean): Style => {
    const key = selectedLine ? -1 - color : color;
    let found = strokeStyles.get(key);
    if (found === undefined) {
      found = new Style({ stroke: new Stroke({ color: hex(color), width: selectedLine ? style.lineWidth * 2 : style.lineWidth }) });
      strokeStyles.set(key, found);
    }
    return found;
  };
  const lineLayers: { layer: string; source: VectorSource; color: ColorLayer; byKey: Map<string, Feature> }[] = [];
  let linesDrawn = 0;
  for (const name of site.lines) {
    const layer = view.layer(name);
    const olFeatures: Feature[] = [];
    const byKey = new Map<string, Feature>();
    for (let index = 0; index < layer.count; index += 1) {
      if (!layer.present(index)) continue;
      const geometry = layer.geometryAt(index);
      const lines: number[][][] = [];
      for (let part = 0; part < geometry.partCount; part += 1) {
        const coords = geometry.part(part);
        const points: number[][] = [];
        for (let k = 0; k < coords.length; k += 2) points.push([coords[k] as number, coords[k + 1] as number]);
        if (points.length >= 2) lines.push(points);
      }
      if (lines.length === 0) continue;
      const id = layer.idAt(index);
      const feature = new Feature({ geometry: new MultiLineString(lines) });
      feature.setId(id);
      feature.setProperties({ datumKey: keyOf(name, id), datumLayer: name, datumId: id });
      olFeatures.push(feature);
      byKey.set(keyOf(name, id), feature);
    }
    linesDrawn += olFeatures.length;
    const source = new VectorSource({
      data: olFeatures,
      dataProjection: crs,
      style: (feature) => {
        const key = feature.get('datumKey') as string;
        return strokeOf(colorOfKey(key, style.lines), key === selectedKey);
      },
    });
    const color = new ColorLayer({ name: `lines of ${name}`, extent, source });
    await map.addLayer(color);
    lineLayers.push({ layer: name, source, color, byKey });
  }

  // The camera: Z up, the engine's own controls of three's examples, as Giro3D's examples use them.
  const camera = instance.view.camera as PerspectiveCamera;
  camera.up.set(0, 0, 1);
  const controls = new MapControls(camera, instance.domElement);
  controls.enableDamping = false;
  instance.view.setControls(controls);
  const aimAt = (aim: Vector3, distance: number, azimuthDeg: number, elevationDeg: number): void => {
    const azimuth = (azimuthDeg * Math.PI) / 180;
    const elevation = (elevationDeg * Math.PI) / 180;
    camera.fov = 45;
    camera.position.set(
      aim.x + distance * Math.cos(elevation) * Math.sin(azimuth),
      aim.y + distance * Math.cos(elevation) * Math.cos(azimuth),
      aim.z + distance * Math.sin(elevation),
    );
    camera.lookAt(aim);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
    controls.target.copy(aim);
    controls.update();
    instance.notifyChange(camera);
  };

  const wallsGroup = new Group();
  wallsGroup.name = 'walls';
  instance.add(wallsGroup);
  const wallMaterial = new MeshLambertMaterial({ color: style.walls });

  let drawing = false;
  const beforeListeners = new Set<() => void>();
  const afterListeners = new Set<() => void>();
  const before = (): void => {
    for (const listener of beforeListeners) listener();
  };
  const after = (): void => {
    for (const listener of afterListeners) listener();
    if (drawing) instance.notifyChange(wallsGroup);
  };
  instance.addEventListener('before-render', before);
  instance.addEventListener('after-render', after);

  const scene: EngineScene = {
    canvas: instance.domElement as unknown as HTMLCanvasElement,
    engine: { instance },
    partsDrawn,
    linesDrawn,
    solidsOf: (other) => drawnSolids(other, site.solids),
    pickAt(x, y) {
      const results = instance.pickObjectsAt(new Vector2(x, y), { where: [...solidCollections, wallsGroup, map], sortByDistance: true, pickFeatures: true });
      const nearest = results[0];
      if (nearest === undefined) return null;
      const point = { e: nearest.point.x, n: nearest.point.y, h: nearest.point.z };
      const ofWall = (nearest.object?.userData as { datumFeature?: FeatureRef } | undefined)?.datumFeature;
      if (ofWall !== undefined) return { feature: ofWall, point, linesThere: [] };
      const ofSolid = (nearest.object?.userData as { feature?: Feature } | undefined)?.feature;
      if (ofSolid !== undefined && ofSolid.get('datumLayer') !== undefined) {
        return { feature: { layer: ofSolid.get('datumLayer') as string, id: ofSolid.get('datumId') as string }, point, linesThere: [] };
      }
      const linesThere: FeatureRef[] = [];
      for (const picked of (nearest as { features?: readonly { feature?: Feature }[] }).features ?? []) {
        const feature = picked.feature;
        if (feature?.get('datumLayer') !== undefined) linesThere.push({ layer: feature.get('datumLayer') as string, id: feature.get('datumId') as string });
      }
      return { feature: linesThere[0] ?? null, point, linesThere };
    },
    setFeatureColor(ref, color) {
      const key = keyOf(ref.layer, ref.id);
      if (color === null ? !colors.has(key) : colors.get(key) === color) return;
      if (color === null) colors.delete(key);
      else colors.set(key, color);
      pending.add(key);
    },
    commitColors() {
      if (pending.size === 0) return 0;
      const changed = pending.size;
      for (const collection of solidCollections) {
        const meshes: Parameters<FeatureCollection['updateStyles']>[0] & object = [];
        collection.traverseGeometries((mesh) => {
          const feature = (mesh.userData as { feature?: Feature }).feature;
          if (feature !== undefined && pending.has(feature.get('datumKey') as string)) meshes.push(mesh);
        });
        if (meshes.length > 0) collection.updateStyles(meshes);
      }
      for (const entry of lineLayers) {
        const features: Feature[] = [];
        for (const key of pending) {
          const feature = entry.byKey.get(key);
          if (feature !== undefined) features.push(feature);
        }
        if (features.length > 0) entry.source.updateFeature(...features);
      }
      pending.clear();
      instance.notifyChange();
      return changed;
    },
    select(ref) {
      const key = ref === null ? null : keyOf(ref.layer, ref.id);
      if (key === selectedKey) return;
      if (selectedKey !== null) pending.add(selectedKey);
      if (key !== null) pending.add(key);
      selectedKey = key;
      selected = ref;
      for (const child of wallsGroup.children) {
        const own = (child.userData as { datumFeature?: FeatureRef }).datumFeature;
        const material = (child as Mesh).material as MeshLambertMaterial;
        if (own !== undefined) material.color.set(own.layer === ref?.layer && own.id === ref.id ? style.selected : style.walls);
      }
      scene.commitColors();
    },
    get selected() {
      return selected;
    },
    setSun(toward) {
      const up = toward.h > 0;
      sun.visible = up;
      sun.intensity = up ? 2.2 : 0;
      const far = Math.hypot(maxE - minE, maxN - minN);
      sun.position.set(middle.x + toward.e * far, middle.y + toward.n * far, middle.z + toward.h * far);
      sun.updateMatrixWorld(true);
      sun.target.updateMatrixWorld(true);
      instance.notifyChange();
    },
    setView({ azimuthDeg, elevationDeg, distanceShare, target, box }) {
      const diagonal = Math.hypot(box.maxE - box.minE, box.maxN - box.minN);
      aimAt(new Vector3(target.e, target.n, (site.terrain.lowest + site.terrain.highest) / 2), distanceShare * diagonal, azimuthDeg, elevationDeg);
    },
    lookAt(e, n, h, distance, azimuthDeg, elevationDeg) {
      aimAt(new Vector3(e, n, h), distance, azimuthDeg, elevationDeg);
    },
    project(e, n, h) {
      const p = new Vector3(e, n, h).project(camera);
      const canvas = instance.domElement;
      return { x: ((p.x + 1) / 2) * canvas.clientWidth, y: ((1 - p.y) / 2) * canvas.clientHeight };
    },
    addWalls(wallsView, declaration, ground, width, foot) {
      const built = wallsGeometry(wallsView, declaration, ground, width, foot);
      const meshes: Mesh[] = [];
      for (const wall of built.walls) {
        const geometry = new BufferGeometry();
        geometry.setAttribute('position', new BufferAttribute(built.positions, 3));
        geometry.setAttribute('normal', new BufferAttribute(built.normals, 3));
        geometry.setIndex(new BufferAttribute(built.indices.slice(wall.firstIndex, wall.firstIndex + wall.indexCount), 1));
        const mesh = new Mesh(geometry, wallMaterial.clone());
        mesh.position.set(built.origin.e, built.origin.n, built.origin.h);
        mesh.userData = { datumFeature: { layer: declaration.layer, id: wall.id } };
        mesh.updateMatrixWorld(true);
        wallsGroup.add(mesh);
        meshes.push(mesh);
      }
      instance.notifyChange(wallsGroup);
      return {
        layer: declaration.layer,
        drawn: meshes.length,
        skipped: built.skipped,
        setVisible(on) {
          for (const mesh of meshes) mesh.visible = on;
          instance.notifyChange(wallsGroup);
        },
        dispose() {
          for (const mesh of meshes) {
            wallsGroup.remove(mesh);
            mesh.geometry.dispose();
            (mesh.material as MeshLambertMaterial).dispose();
          }
        },
      };
    },
    onBeforeRender(listener) {
      beforeListeners.add(listener);
      return () => beforeListeners.delete(listener);
    },
    onAfterRender(listener) {
      afterListeners.add(listener);
      return () => afterListeners.delete(listener);
    },
    keepDrawing(on) {
      drawing = on;
      if (on) instance.notifyChange(wallsGroup);
    },
    requestFrame() {
      instance.notifyChange(wallsGroup);
    },
    get loading() {
      return instance.loading;
    },
    memory() {
      return { giro3d: instance.getMemoryUsage(), renderer: { ...instance.renderer.info.memory } };
    },
    dispose() {
      instance.removeEventListener('before-render', before);
      instance.removeEventListener('after-render', after);
      beforeListeners.clear();
      afterListeners.clear();
      controls.dispose();
      instance.dispose();
    },
  };
  scene.setSun({ e: -0.4, n: -0.6, h: 0.7 });
  return scene;
}
