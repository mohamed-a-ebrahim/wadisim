// The app's composition: which modules are put together, from what the site
// package declares (docs/adr/008-site-package-version-1.md).
//
// No layer and no column is named here. The terrain is always drawn; one solids
// representation is created per solids declaration of the manifest, with the
// layer and the columns the declaration names; a site that declares none shows
// its terrain alone. Every `lines` layer the manifest declares is draped on the
// terrain as it is drawn (modules/lines, ADR-013). What is written here is
// style and drawing budget: colours, widths, the terrain render rule's two
// numbers, the chunk size. None of it is a value of a site.

import type { FeatureRef } from '../../../kernel/repr/index';
import type { ManifestMaskClass, ManifestSolids, Site } from '../../../modules/io-site/index';
import { createLines } from '../../../modules/lines/index';
import type { Lines } from '../../../modules/lines/index';
import { createSolids } from '../../../modules/solids/index';
import type { Solids } from '../../../modules/solids/index';
import { createHost } from '../../../modules/render-three/index';
import type { SceneHost, SurfaceImage } from '../../../modules/render-three/index';
import { createTerrain, renderFactorFor, terrainTriangles } from '../../../modules/terrain/index';
import type { RenderFactorChoice, Terrain } from '../../../modules/terrain/index';

const TERRAIN_COLOR = 0x9aa286;
const SELECTED_COLOR = 0xff8a1f;
/** Lines draped on the terrain: a width and a lift above it, a plain colour. */
const LINE_WIDTH_M = 3;
export const LINE_LIFT_M = 0.15;
export const LINE_COLOR = 0x6b6f75;
// One colour per solids declaration, in the manifest's order; reused when a site
// declares more than these.
const SOLIDS_COLORS = [0xe2dccd, 0xcdd6e2, 0xe2cdd0, 0xd2e2cd];

// The mask view. Class 0 is the source's own value (ADR-008) and has one colour;
// the other classes take the next colours in the order the manifest declares
// them, whatever their numbers and however many they are.
const MASK_SOURCE_COLOR = 0x8fb58f;
const MASK_OTHER_COLORS = [0xd9534f, 0x4f81d9, 0xe0a030, 0x9b59b6, 0x2aa198, 0x8d6e63, 0xc0ca33, 0xf06292];
const MASK_UNDECLARED_COLOR = 0x808080;

/**
 * The terrain render rule (ADR-008, part 2): render cells of at least 1 m, and at
 * most 2,500,000 terrain triangles. Reasoned from experiment 004 on the lab's
 * primary device.
 */
export const TERRAIN_RENDER_BUDGET = { targetCellSize: 1, maxTriangles: 2_500_000 };
/** Largest number of quads along one side of a terrain chunk. */
const TERRAIN_CHUNK_QUADS = 125;

/** One colour per class value, as the terrain module takes them: indexed by the value. */
export function maskClassColors(classes: readonly ManifestMaskClass[]): number[] {
  const largest = classes.reduce((max, maskClass) => Math.max(max, maskClass.value), 0);
  const colors = new Array<number>(largest + 1).fill(MASK_UNDECLARED_COLOR);
  let next = 0;
  for (const maskClass of classes) {
    if (maskClass.value === 0) {
      colors[0] = MASK_SOURCE_COLOR;
    } else {
      colors[maskClass.value] = MASK_OTHER_COLORS[next % MASK_OTHER_COLORS.length] as number;
      next += 1;
    }
  }
  return colors;
}

export interface SceneOptions {
  readonly container: HTMLElement;
  readonly forceWebGL: boolean;
  /** A terrain render factor that overrides the rule, for measurements. Null: the rule decides. */
  readonly terrainFactor: number | null;
  readonly size?: { width: number; height: number };
  /** An image laid on the terrain, such as an aerial photograph; not in the package. */
  readonly terrainImage?: SurfaceImage;
  /** Drape the package's lines layers on the terrain (default true). Off for the step 2 checks, whose rays meet the terrain. */
  readonly drawLines?: boolean;
}

/** One `lines` layer of the package, drawn. */
export interface LinesScene {
  readonly layer: string;
  readonly representation: Lines;
}

/** The solids of one declaration, drawn. */
export interface SolidsScene {
  readonly declaration: ManifestSolids;
  /** The layer a pick on these solids refers to: the relation's target, or the solids layer itself. */
  readonly featureLayer: string;
  readonly representation: Solids;
}

export interface TerrainFactor extends RenderFactorChoice {
  /** True when the rule chose the factor; false when the page was given one. */
  readonly byRule: boolean;
}

export interface Scene {
  readonly site: Site;
  readonly host: SceneHost;
  readonly terrain: Terrain;
  readonly terrainFactor: TerrainFactor;
  /** One per solids declaration of the manifest, in its order. May be empty. */
  readonly solids: readonly SolidsScene[];
  /** One per `lines` layer of the manifest, in its order. May be empty. */
  readonly lines: readonly LinesScene[];
  /** Highlights one feature, in whichever representation draws it, or none. */
  select(feature: FeatureRef | null): void;
  readonly selected: FeatureRef | null;
  /** How many solids a feature has through a solids declaration, or null when its layer has none. */
  solidsOf(feature: FeatureRef): number | null;
}

/** Creates the host and the representations the site declares, and builds them. */
export async function composeScene(site: Site, options: SceneOptions): Promise<Scene> {
  const host = await createHost({
    container: options.container,
    frame: site.frame,
    forceWebGL: options.forceWebGL,
    ...(options.size ? { size: options.size } : {}),
  });

  const grid = site.terrain.heights.grid;
  const ruled = renderFactorFor(grid, TERRAIN_RENDER_BUDGET);
  const terrainFactor: TerrainFactor =
    options.terrainFactor === null
      ? { ...ruled, byRule: true }
      : {
          factor: options.terrainFactor,
          cellSize: grid.cellSize * options.terrainFactor,
          triangles: terrainTriangles(grid, options.terrainFactor),
          withinBudget: terrainTriangles(grid, options.terrainFactor) <= TERRAIN_RENDER_BUDGET.maxTriangles,
          byRule: false,
        };

  const terrain = createTerrain(host, {
    heights: site.terrain.heights,
    mask: site.terrain.mask,
    factor: terrainFactor.factor,
    color: TERRAIN_COLOR,
    maskClassColors: maskClassColors(site.terrain.maskClasses),
    chunkQuads: TERRAIN_CHUNK_QUADS,
    ...(options.terrainImage ? { image: options.terrainImage } : {}),
  });
  await terrain.build(site.store, site.frame);
  host.addRepresentation(terrain);

  const solids: SolidsScene[] = [];
  for (const [index, declaration] of site.manifest.solids.entries()) {
    // The relation of the declaration, if it has one, names the feature layer.
    const layer = site.manifest.layers.find((candidate) => candidate.name === declaration.layer);
    const relation = (layer?.relations ?? []).find((candidate) => candidate.name === declaration.feature);
    const representation = createSolids(host, {
      solidsLayer: declaration.layer,
      ...(relation ? { featureLayer: relation.to } : {}),
      columns: { base: declaration.base, top: declaration.top, ...(relation ? { feature: relation.name } : {}) },
      color: SOLIDS_COLORS[index % SOLIDS_COLORS.length] as number,
      selectedColor: SELECTED_COLOR,
    });
    await representation.build(site.store, site.frame);
    host.addRepresentation(representation);
    solids.push({ declaration, featureLayer: relation ? relation.to : declaration.layer, representation });
  }

  // The lines layers, on the terrain's render field: what is drawn.
  const lines: LinesScene[] = [];
  const ground = terrain.renderField;
  if (options.drawLines !== false && ground !== null) {
    for (const declared of site.manifest.layers) {
      if (declared.geometry !== 'lines') continue;
      const representation = createLines(host, {
        layer: declared.name,
        ground,
        width: LINE_WIDTH_M,
        lift: LINE_LIFT_M,
        color: LINE_COLOR,
        selectedColor: SELECTED_COLOR,
      });
      await representation.build(site.store, site.frame);
      host.addRepresentation(representation);
      lines.push({ layer: declared.name, representation });
    }
  }

  let selected: FeatureRef | null = null;
  return {
    site,
    host,
    terrain,
    terrainFactor,
    solids,
    lines,
    select(feature: FeatureRef | null): void {
      selected = null;
      for (const entry of solids) {
        const own = feature !== null && feature.layer === entry.featureLayer ? feature : null;
        entry.representation.select(own);
        if (entry.representation.selected !== null) selected = entry.representation.selected;
      }
      for (const entry of lines) {
        entry.representation.select(feature !== null && feature.layer === entry.layer ? feature : null);
        if (entry.representation.selected !== null) selected = entry.representation.selected;
      }
    },
    get selected() {
      return selected;
    },
    solidsOf(feature: FeatureRef): number | null {
      const entry = solids.find((candidate) => candidate.featureLayer === feature.layer);
      return entry ? entry.representation.solidCountOf(feature.id) : null;
    },
  };
}
