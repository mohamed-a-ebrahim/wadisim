// Reading a site package into a frame, a store and a terrain field
// (docs/adr/008-site-package-version-1.md). Pure: no fetching and no file access
// here, so it runs and is tested in Node. Fetching is in load.ts.
//
// Two stages, so each can be timed:
//   decodeSitePackage  parse the JSON, view the rasters, validate everything,
//                      resolve the relations
//   assembleSite       build the frame, the store and the terrain fields

import { createFrame, createGridField, createGridSpec } from '../../kernel/frame/index';
import type { GridField, SpatialFrame } from '../../kernel/frame/index';
import { createLayer, createStore } from '../../kernel/store/index';
import type { ColumnInput, Store } from '../../kernel/store/index';
import { SitePackageError } from './errors';
import { decodeLayer, resolveRelations } from './layers';
import type { DecodedLayer } from './layers';
import { parseManifest } from './manifest';
import type { ManifestMaskClass, SiteManifest } from './manifest';
import { decodeRasters } from './rasters';

/** The content of the layer and raster files of a package, as it was read. */
export interface SitePackageBodies {
  /** The text of every layer file, by file name. */
  readonly layers: Readonly<Record<string, string>>;
  /** Bytes of the terrain file. */
  readonly terrain: ArrayBuffer;
  /** Bytes of the terrain mask file. */
  readonly terrainMask: ArrayBuffer;
}

/** The content of every file of a package. */
export interface SitePackageFiles extends SitePackageBodies {
  /** Text of `site.json`. */
  readonly manifest: string;
}

/** A package after parsing and validation, before the frame and the store exist. */
export interface DecodedSitePackage {
  readonly manifest: SiteManifest;
  /** One per layer of the manifest, in its order. */
  readonly layers: readonly DecodedLayer[];
  /** Per layer, one number column per relation: the row of the target feature. */
  readonly relationColumns: readonly (readonly ColumnInput[])[];
  readonly heights: Float32Array;
  readonly mask: Uint8Array;
}

/** The terrain of a site: two fields on one grid. It is not in the store. */
export interface SiteTerrain {
  /** Filled terrain heights on the vertical datum. Every cell has a value. */
  readonly heights: GridField<Float32Array>;
  /** Per cell, a class of `maskClasses`. Class 0 is the source's own value. */
  readonly mask: GridField<Uint8Array>;
  /** The classes the mask may hold, as the manifest declares them. */
  readonly maskClasses: readonly ManifestMaskClass[];
}

export interface Site {
  /** The manifest, with its declarations: layers, relations, solids, assumptions. */
  readonly manifest: SiteManifest;
  readonly frame: SpatialFrame;
  /**
   * One layer per layer of the manifest, in its order. Each has its declared
   * columns, then one number column per relation, named after the relation, with
   * the row of the target feature (NaN for none).
   */
  readonly store: Store;
  readonly terrain: SiteTerrain;
}

/**
 * Stage one: parses the layer files, views the rasters, validates all of it
 * against the manifest, and resolves the relations. Throws a SitePackageError
 * naming the field at fault.
 */
export function decodeSitePackage(manifest: SiteManifest, bodies: SitePackageBodies): DecodedSitePackage {
  const layers = manifest.layers.map((declaration) => {
    const text = bodies.layers[declaration.file];
    if (text === undefined) throw new SitePackageError(declaration.file, 'was not given to the loader');
    return decodeLayer(text, manifest, declaration);
  });
  const relationColumns = resolveRelations(manifest, layers);
  const { heights, mask } = decodeRasters(manifest, bodies.terrain, bodies.terrainMask);
  return { manifest, layers, relationColumns, heights, mask };
}

/** Stage two: builds the frame, the store and the terrain fields. */
export function assembleSite(decoded: DecodedSitePackage): Site {
  const { manifest } = decoded;
  const frame = createFrame(manifest.frame);
  const store = createStore(
    decoded.layers.map((layer, index) =>
      createLayer({
        name: layer.name,
        ids: layer.ids,
        columns: [...layer.columns, ...(decoded.relationColumns[index] as readonly ColumnInput[])],
        geometry: layer.geometry,
      }),
    ),
  );
  const grid = createGridSpec(manifest.terrain);
  return {
    manifest,
    frame,
    store,
    terrain: {
      heights: createGridField(grid, decoded.heights),
      mask: createGridField(grid, decoded.mask),
      maskClasses: manifest.terrain.maskClasses,
    },
  };
}

/** Reads a whole package from the content of its files. */
export function parseSitePackage(files: SitePackageFiles): Site {
  return assembleSite(decodeSitePackage(parseManifest(files.manifest), files));
}
