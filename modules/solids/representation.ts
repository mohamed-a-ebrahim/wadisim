// Solids as a representation (kernel/repr, ADR-007): every solid of one layer in
// one merged mesh, coloured per feature through the host's feature state. On the
// first site the solids are building parts and the features are buildings. A pick
// returns the feature, never the solid or the mesh.
//
// The layer names and the column names are arguments from the app, with no
// defaults: this module does not know what a site calls them. They come from a
// solids declaration of the site package (docs/adr/008-site-package-version-1.md).
// A declaration without a relation makes every solid its own feature.
//
// Step 4 (ADR-012, section 4): it is built from a view of the store, and a
// scenario's removal of a feature is applied by hiding the feature through its
// state, with no rebuild; a pick passes over a hidden feature. A feature may be
// given a colour of its own (ADR-011, section 6: its class of largest depth),
// which a selection replaces and gives back.

import type { SpatialFrame, WorldPoint } from '../../kernel/frame/index';
import type { FeatureRef, PickHit, PickRay, Representation } from '../../kernel/repr/index';
import { numberColumn, polygonsOf } from '../../kernel/store/index';
import type { ChangeSet, FeatureId, Layer, StoreView } from '../../kernel/store/index';
import type { FeatureState, Look, MeshHandle, SceneHost } from '../render-three/index';
import { buildSolidsGeometry, interiorPoint } from './geometry';
import type { SolidColumns, SolidsGeometry } from './geometry';

export interface SolidsOptions {
  /** The layer whose features are the solids: what is drawn. */
  readonly solidsLayer: string;
  /**
   * The layer whose features the solids belong to: what a pick returns. Given
   * together with `columns.feature`. Absent: a solid is its own feature.
   */
  readonly featureLayer?: string;
  /** The columns of the solids layer. */
  readonly columns: SolidColumns;
  /** The colour of a solid, as an sRGB number. */
  readonly color: number;
  /** The colour of the solids of the selected feature. */
  readonly selectedColor: number;
}

export interface SolidsStats {
  /** Features: what a pick returns. */
  readonly features: number;
  /** Solids of the layer. */
  readonly solids: number;
  readonly vertices: number;
  readonly triangles: number;
  /** Solids that are not drawn: no height, a missing value, no feature, or a failed area check. */
  readonly skippedSolids: number;
  /** Of those, the solids left out because their roof triangles do not cover their footprint. */
  readonly areaCheckFailures: number;
  /** The largest difference between a solid's roof triangles and its footprint, in square metres. */
  readonly largestRoofAreaErrorM2: number;
  readonly buildMs: number;
}

/** A vertex of the mesh, in frame coordinates, with where it came from. */
export interface MeshVertex {
  readonly e: number;
  readonly n: number;
  readonly h: number;
  /** 0 at the solid's base height, 1 at its top height. */
  readonly level: number;
}

export interface Solids extends Representation {
  /** Available after `build`. */
  readonly stats: SolidsStats | null;
  /** Highlights one feature, all its solids together, or none. */
  select(feature: FeatureRef | null): void;
  readonly selected: FeatureRef | null;
  /** How many solids a feature has, or 0 when the identity is not known. */
  solidCountOf(id: FeatureId): number;
  /** A point on the top of the feature's highest solid, inside its footprint. */
  roofPoint(id: FeatureId): WorldPoint | null;
  /**
   * The vertices of the mesh that stand on footprint point `pointIndex` of a solid,
   * read back from the mesh's own positions and converted with the frame.
   */
  meshVerticesAt(solidId: FeatureId, pointIndex: number): MeshVertex[];
  /**
   * The footprints of the solids that are drawn, after `build`: one entry per
   * polygon, its outer ring first and then its holes, in frame coordinates. A
   * solid that is not drawn (no height, a missing value, a failed area check)
   * has none. The rings are views into the layer's coordinates.
   */
  drawnFootprints(view?: StoreView): Float64Array[][];
  /**
   * The same footprints, each with the index of its feature in the feature
   * layer: what the query's link from cells to features is built from (ADR-011,
   * section 4). With a view, the solids and features it removed are left out.
   */
  drawnSolids(view?: StoreView): DrawnSolid[];
  /** Gives a feature a colour of its own, or back the plain one with null. A selection is drawn over it. */
  setFeatureColor(id: FeatureId, color: number | null): void;
  /** Whether a feature is hidden, by a scenario's removal. */
  isHidden(id: FeatureId): boolean;
}

/** One polygon of a drawn solid, with its feature. */
export interface DrawnSolid {
  /** Its outer ring, then its holes, in frame coordinates: views into the layer's coordinates. */
  readonly rings: Float64Array[];
  /** The index of its feature in the feature layer. */
  readonly feature: number;
  /** The index of the solid in the solids layer. */
  readonly solid: number;
}

export function createSolids(host: SceneHost, options: SolidsOptions): Solids {
  let features: Layer | null = null;
  let solids: Layer | null = null;
  let frame: SpatialFrame | null = null;
  let geometry: SolidsGeometry | null = null;
  let handle: MeshHandle | null = null;
  let look: Look | null = null;
  let state: FeatureState | null = null;
  let stats: SolidsStats | null = null;
  let selected: FeatureRef | null = null;
  let solidsOfFeature: number[][] = [];
  let featureOfSolid: Float64Array | null = null;
  // The colour each feature shows when it is not selected.
  let ownColors: Uint32Array = new Uint32Array(0);
  let built = false;

  const hide = (index: number): void => {
    state?.setHidden(index, true);
    if (selected !== null && features?.indexOf(selected.id) === index) selected = null;
  };

  return {
    get stats() {
      return stats;
    },
    get selected() {
      return selected;
    },

    async build(store: StoreView, sceneFrame: SpatialFrame): Promise<void> {
      if (built) throw new Error('solids: a representation is built once');
      built = true;
      const started = performance.now();
      if ((options.featureLayer === undefined) !== (options.columns.feature === undefined)) {
        throw new Error('solids: the feature layer and the feature column are given together, or not at all');
      }
      const solidsLayer = store.layer(options.solidsLayer);
      const featuresLayer = options.featureLayer === undefined ? solidsLayer : store.layer(options.featureLayer);
      const built_ = buildSolidsGeometry(sceneFrame, solidsLayer, options.columns);

      const featureState = host.createFeatureState(featuresLayer.count, options.color);
      const surface = host.createFeatureStateLook(featureState);
      handle = host.addMesh({
        positions: built_.positions,
        indices: built_.indices,
        look: surface,
        featureIndex: built_.featureIndex,
      });

      // Which solids each feature has, for the count and the roof point.
      const index = options.columns.feature === undefined ? null : numberColumn(solidsLayer, options.columns.feature).values;
      solidsOfFeature = Array.from({ length: featuresLayer.count }, () => []);
      for (let solid = 0; solid < solidsLayer.count; solid += 1) {
        solidsOfFeature[index === null ? solid : (index[solid] as number)]?.push(solid);
      }

      features = featuresLayer;
      solids = solidsLayer;
      featureOfSolid = index;
      ownColors = new Uint32Array(featuresLayer.count).fill(options.color & 0xffffff);
      // A view that removed features: they are hidden from the start.
      const featuresView = store.layer(featuresLayer.name);
      for (let feature = 0; feature < featuresLayer.count; feature += 1) if (!featuresView.present(feature)) featureState.setHidden(feature, true);
      if (index !== null) {
        const solidsView = store.layer(solidsLayer.name);
        for (let solid = 0; solid < solidsLayer.count; solid += 1) {
          if (solidsView.present(solid)) continue;
          throw new Error(`solids: the view removed solid "${solidsLayer.idAt(solid)}" of a feature; a solid is hidden through its feature's state, so its feature is removed, not one of its solids`);
        }
      }
      frame = sceneFrame;
      geometry = built_;
      look = surface;
      state = featureState;
      stats = {
        features: featuresLayer.count,
        solids: solidsLayer.count,
        vertices: built_.positions.length / 3,
        triangles: built_.indices.length / 3,
        skippedSolids: built_.skippedSolids.length,
        areaCheckFailures: built_.areaCheckFailures.length,
        largestRoofAreaErrorM2: built_.largestRoofAreaError,
        buildMs: performance.now() - started,
      };
    },

    pick(ray: PickRay): PickHit | null {
      if (handle === null || geometry === null || features === null) return null;
      const featureIndex = geometry.featureIndex;
      const shown = state;
      // A hidden feature is passed over: the ray goes on to what is behind it.
      const hit = handle.raycast(ray, (vertex) => !(shown?.isHidden(featureIndex[vertex] as number) ?? false));
      if (hit === null) return null;
      // The feature index is read from the hit triangle's own vertices.
      const index = featureIndex[hit.vertices[0]] as number;
      return {
        distance: hit.distance,
        position: hit.position,
        feature: { layer: features.name, id: features.idAt(index) },
      };
    },

    select(feature: FeatureRef | null): void {
      if (state === null || features === null) return;
      if (selected !== null) {
        const previous = features.indexOf(selected.id);
        if (previous >= 0) state.setColor(previous, ownColors[previous] as number);
      }
      selected = null;
      if (feature === null || feature.layer !== features.name) return;
      const index = features.indexOf(feature.id);
      if (index < 0 || state.isHidden(index)) return;
      state.setColor(index, options.selectedColor); // one texel; every solid follows
      selected = { layer: features.name, id: feature.id };
    },

    solidCountOf(id: FeatureId): number {
      if (features === null) return 0;
      const index = features.indexOf(id);
      return index < 0 ? 0 : (solidsOfFeature[index]?.length ?? 0);
    },

    roofPoint(id: FeatureId): WorldPoint | null {
      if (features === null || solids === null) return null;
      const index = features.indexOf(id);
      if (index < 0) return null;
      const top = numberColumn(solids, options.columns.top).values;
      let highest = -1;
      for (const solid of solidsOfFeature[index] ?? []) {
        if (highest < 0 || (top[solid] as number) > (top[highest] as number)) highest = solid;
      }
      if (highest < 0) return null;
      const point = interiorPoint(solids.geometryAt(highest));
      return point === null ? null : { e: point.e, n: point.n, h: top[highest] as number };
    },

    meshVerticesAt(solidId: FeatureId, pointIndex: number): MeshVertex[] {
      if (geometry === null || solids === null || frame === null) return [];
      const solid = solids.indexOf(solidId);
      if (solid < 0) return [];
      const found: MeshVertex[] = [];
      const first = geometry.solidVertexStart[solid] as number;
      const end = geometry.solidVertexStart[solid + 1] as number;
      for (let v = first; v < end; v += 1) {
        if (geometry.vertexPoint[v] !== pointIndex) continue;
        const world = frame.toWorld(
          geometry.positions[3 * v] as number,
          geometry.positions[3 * v + 1] as number,
          geometry.positions[3 * v + 2] as number,
        );
        found.push({ ...world, level: geometry.vertexLevel[v] as number });
      }
      return found;
    },

    drawnFootprints(view?: StoreView): Float64Array[][] {
      return this.drawnSolids(view).map((drawn) => drawn.rings);
    },

    drawnSolids(view?: StoreView): DrawnSolid[] {
      if (geometry === null || solids === null || features === null) return [];
      const skipped = new Set(geometry.skippedSolids);
      const solidsView = view?.layer(solids.name) ?? null;
      const featuresView = view?.layer(features.name) ?? null;
      const drawn: DrawnSolid[] = [];
      for (let solid = 0; solid < solids.count; solid += 1) {
        if (skipped.has(solid)) continue;
        const feature = featureOfSolid === null ? solid : (featureOfSolid[solid] as number);
        if (solidsView !== null && !solidsView.present(solid)) continue;
        if (featuresView !== null && !featuresView.present(feature)) continue;
        for (const polygon of polygonsOf(solids.geometryAt(solid))) drawn.push({ rings: polygon, feature, solid });
      }
      return drawn;
    },

    setFeatureColor(id: FeatureId, color: number | null): void {
      if (state === null || features === null) return;
      const index = features.indexOf(id);
      if (index < 0) throw new Error(`solids: no feature "${id}" in layer "${features.name}"`);
      ownColors[index] = (color ?? options.color) & 0xffffff;
      if (selected?.id !== id) state.setColor(index, ownColors[index] as number);
    },

    isHidden(id: FeatureId): boolean {
      if (state === null || features === null) return false;
      const index = features.indexOf(id);
      return index >= 0 && state.isHidden(index);
    },

    apply(changes: ChangeSet): void {
      if (state === null || features === null || solids === null) throw new Error('solids: apply comes after build');
      for (const touched of changes.touched) {
        if (touched.kind !== 'removeFeatures') continue;
        if (touched.layer === features.name) {
          for (const id of touched.ids) hide(features.indexOf(id));
        } else if (touched.layer === solids.name) {
          // Only reached when the solids are of another layer's features.
          throw new Error(`solids: scenario "${changes.scenario}" removes solids of layer "${solids.name}"; a solid is hidden through its feature's state, so its feature is removed, not one of its solids`);
        }
      }
    },

    dispose(): void {
      handle?.dispose();
      look?.dispose();
      handle = null;
      look = null;
      geometry = null;
      state = null;
      selected = null;
    },
  };
}
