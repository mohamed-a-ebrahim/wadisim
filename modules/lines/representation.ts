// Lines as a representation (kernel/repr; ADR-013, ruling 4 of the brief of
// step 5 session 1): a `lines` layer of a view drawn as ribbons draped on a
// ground field, one feature-state texel per feature, picked by identity.
//
// The app gives the layer, the ground (the terrain's render field, so that the
// ribbons lie on what is drawn), the width, the lift and the colours. Nothing
// here names a layer or a column. A feature the view does not hold is hidden
// through its texel and passed over by a pick (ADR-012, section 4).

import type { GridField, SpatialFrame } from '../../kernel/frame/index';
import type { FeatureRef, PickHit, PickRay, Representation } from '../../kernel/repr/index';
import type { ChangeSet, FeatureId, StoreView, ViewLayer } from '../../kernel/store/index';
import type { FeatureState, Look, MeshHandle, SceneHost } from '../render-three/index';
import { buildRibbons } from './drape';
import type { RibbonGeometry } from './drape';

export interface LinesOptions {
  /** The `lines` layer of the view to drape. */
  readonly layer: string;
  /** The ground the ribbons lie on: heights on the frame's vertical datum, one per cell. */
  readonly ground: GridField<Float32Array>;
  readonly width: number;
  readonly lift: number;
  /** The longest piece of a line, in metres; the ground's cell size by default. */
  readonly step?: number;
  readonly color: number;
  readonly selectedColor: number;
}

export interface LinesStats {
  readonly lines: number;
  readonly skipped: number;
  readonly vertices: number;
  readonly triangles: number;
  readonly buildMs: number;
}

export interface Lines extends Representation {
  readonly layer: string;
  /** Available after `build`. */
  readonly stats: LinesStats | null;
  select(feature: FeatureRef | null): void;
  readonly selected: FeatureRef | null;
  /** A colour of the feature's own, which a selection replaces and gives back; null: the plain colour. */
  setFeatureColor(id: FeatureId, color: number | null): void;
  setVisible(on: boolean): void;
  readonly visible: boolean;
}

export function createLines(host: SceneHost, options: LinesOptions): Lines {
  let layer: ViewLayer | null = null;
  let geometry: RibbonGeometry | null = null;
  let handle: MeshHandle | null = null;
  let look: Look | null = null;
  let state: FeatureState | null = null;
  let ownColors: Uint32Array | null = null;
  let selected: FeatureRef | null = null;
  let stats: LinesStats | null = null;
  let built = false;
  let visible = true;

  const colorOf = (index: number): number => (ownColors?.[index] ?? options.color) & 0xffffff;

  return {
    layer: options.layer,
    get stats() {
      return stats;
    },
    get selected() {
      return selected;
    },
    get visible() {
      return visible;
    },

    async build(view: StoreView, frame: SpatialFrame): Promise<void> {
      if (built) throw new Error('lines: a representation is built once');
      built = true;
      const started = performance.now();
      const lines = view.layer(options.layer);
      if (lines.count > 0 && lines.geometryAt(0).kind !== 'lines') throw new Error(`lines: layer "${options.layer}" is not a lines layer`);
      const made = buildRibbons(frame, lines, options.ground, { width: options.width, lift: options.lift, ...(options.step === undefined ? {} : { step: options.step }) });
      const featureState = host.createFeatureState(lines.count, options.color);
      for (let feature = 0; feature < lines.count; feature += 1) if (!lines.present(feature)) featureState.setHidden(feature, true);
      const surface = host.createFeatureStateLook(featureState, { draped: true });
      if (made.indices.length > 0) {
        handle = host.addMesh({
          positions: made.positions,
          normals: made.normals,
          indices: made.indices,
          look: surface,
          featureIndex: made.featureIndex,
          shadows: 'receive',
        });
        handle.setVisible(visible);
      }
      layer = lines;
      geometry = made;
      look = surface;
      state = featureState;
      ownColors = new Uint32Array(lines.count).fill(options.color & 0xffffff);
      stats = {
        lines: lines.count - made.skipped.length,
        skipped: made.skipped.length,
        vertices: made.positions.length / 3,
        triangles: made.indices.length / 3,
        buildMs: performance.now() - started,
      };
    },

    pick(ray: PickRay): PickHit | null {
      if (handle === null || geometry === null || layer === null || state === null) return null;
      const featureIndex = geometry.featureIndex;
      const shown = state;
      const hit = handle.raycast(ray, (vertex) => !shown.isHidden(featureIndex[vertex] as number));
      if (hit === null) return null;
      return { distance: hit.distance, position: hit.position, feature: { layer: layer.name, id: layer.idAt(featureIndex[hit.vertices[0]] as number) } };
    },

    select(feature: FeatureRef | null): void {
      if (state === null || layer === null) return;
      if (selected !== null) state.setColor(layer.indexOf(selected.id), colorOf(layer.indexOf(selected.id)));
      selected = null;
      if (feature === null || feature.layer !== layer.name) return;
      const index = layer.indexOf(feature.id);
      if (index < 0) return;
      state.setColor(index, options.selectedColor);
      selected = { layer: layer.name, id: feature.id };
    },

    setFeatureColor(id: FeatureId, color: number | null): void {
      if (state === null || layer === null || ownColors === null) return;
      const index = layer.indexOf(id);
      if (index < 0) throw new Error(`lines: no feature "${id}" in layer "${layer.name}"`);
      ownColors[index] = (color ?? options.color) & 0xffffff;
      if (selected?.id !== id) state.setColor(index, ownColors[index] as number);
    },

    setVisible(on: boolean): void {
      visible = on;
      handle?.setVisible(on);
    },

    apply(changes: ChangeSet): void {
      if (state === null || layer === null) throw new Error('lines: apply comes after build');
      for (const touched of changes.touched) {
        if (touched.kind !== 'removeFeatures' || touched.layer !== layer.name) continue;
        for (const id of touched.ids) {
          const index = layer.indexOf(id);
          if (index >= 0) state.setHidden(index, true);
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
