// A layer file of a site package (docs/adr/008-site-package-version-1.md, part 1,
// with the multipolygon kind of docs/adr/009-multipolygon-geometry.md): its
// validation, and its decoding into the arrays the store takes.
//
// Every layer file has one shape, and this file reads it for any layer: the
// columns, the relations and the geometry kind come from the manifest's
// declaration. No layer and no column is named here.
//
// Decoding reads every field of every feature once. Values go straight into
// typed arrays and geometry into flat arrays, so no record per feature is kept.

import type { ColumnInput, GeometryInput } from '../../kernel/store/index';
import { SitePackageError, asArray, asObject, asString, parseJson } from './errors';
import { checkPackageVersion } from './manifest';
import type { ManifestLayer, SiteManifest } from './manifest';

/** A layer after parsing and validation, before its relations are resolved. */
export interface DecodedLayer {
  readonly name: string;
  /** One identity per feature, in the order of the file. */
  readonly ids: readonly string[];
  /** The declared columns, in the declared order. */
  readonly columns: readonly ColumnInput[];
  /** Per declared relation, in the declared order: the identity each feature points to, or null. */
  readonly references: readonly (readonly (string | null)[])[];
  readonly geometry: GeometryInput;
}

function describe(value: unknown): string {
  if (value === undefined) return 'missing';
  return JSON.stringify(value);
}

function sameKeys(object: Record<string, unknown>, expected: readonly string[]): boolean {
  const keys = Object.keys(object);
  return keys.length === expected.length && expected.every((key) => Object.hasOwn(object, key));
}

/** Parses and validates one layer file against its declaration in the manifest. */
export function decodeLayer(text: string, manifest: SiteManifest, declaration: ManifestLayer): DecodedLayer {
  const { file, name } = declaration;
  const layer = asObject(parseJson(text, file), file);
  if (layer['layer'] !== name) {
    throw new SitePackageError(`${file}: layer`, `must be ${JSON.stringify(name)}, as in the manifest, and is ${describe(layer['layer'])}`);
  }
  checkPackageVersion(layer['packageVersion'], `${file}: packageVersion`);
  const crs = asString(layer['crs'], `${file}: crs`);
  if (crs !== manifest.frame.horizontalCrs) {
    throw new SitePackageError(
      `${file}: crs`,
      `is ${JSON.stringify(crs)}, and the frame is in ${JSON.stringify(manifest.frame.horizontalCrs)}; ` +
        'every layer must be in the frame CRS',
    );
  }

  const features = asArray(layer['features'], `${file}: features`);
  const count = features.length;
  if (layer['count'] !== count) {
    throw new SitePackageError(`${file}: count`, `is ${describe(layer['count'])}, and the file holds ${count} features`);
  }
  if (declaration.count !== count) {
    throw new SitePackageError(
      `site.json: layer ${JSON.stringify(name)}: count`,
      `is ${declaration.count}, and ${file} holds ${count} features`,
    );
  }

  const columnNames = declaration.columns.map((column) => column.name);
  const relations = declaration.relations ?? [];
  const relationNames = relations.map((relation) => relation.name);
  const featureKeys = relations.length > 0 ? ['id', 'values', 'refs', 'geometry'] : ['id', 'values', 'geometry'];
  // The geometry of a feature is a list of rings (`polygon`), a list of lines
  // (`lines`), or a list of polygons that are each a list of rings (`multipolygon`).
  const multipolygon = declaration.geometry === 'multipolygon';
  const rings = declaration.geometry !== 'lines';
  const minimumPoints = rings ? 4 : 2;

  // One store per column, by kind.
  const numbers = declaration.columns.map((column) => (column.kind === 'number' ? new Float64Array(count) : null));
  const booleans = declaration.columns.map((column) => (column.kind === 'boolean' ? new Uint8Array(count) : null));
  const categories = declaration.columns.map((column) =>
    column.kind === 'category'
      ? { positions: new Map<string, number>(), dictionary: [] as string[], indices: new Int32Array(count) }
      : null,
  );
  const references = relations.map(() => new Array<string | null>(count));

  const ids = new Array<string>(count);
  const rows = new Map<string, number>();
  const partCounts = new Uint32Array(count);
  const partLists: (readonly unknown[])[] = [];
  // For a multipolygon layer: the polygons of each feature, and the rings of each polygon.
  const polygonCounts = new Uint32Array(multipolygon ? count : 0);
  const ringCounts: number[] = [];
  let points = 0;

  /** Validates one ring or line and keeps it for the flat arrays. */
  const readPart = (value: unknown, field: string): void => {
    const list = asArray(value, field);
    if (list.length < minimumPoints) {
      throw new SitePackageError(field, `must have at least ${minimumPoints} points, and has ${list.length}`);
    }
    for (let k = 0; k < list.length; k += 1) {
      const point = list[k];
      if (
        !Array.isArray(point) ||
        point.length !== 2 ||
        typeof point[0] !== 'number' ||
        typeof point[1] !== 'number' ||
        !Number.isFinite(point[0]) ||
        !Number.isFinite(point[1])
      ) {
        throw new SitePackageError(`${field}[${k}]`, 'must be a pair [E, N] of finite numbers');
      }
    }
    if (rings) {
      const first = list[0] as readonly [number, number];
      const last = list[list.length - 1] as readonly [number, number];
      if (first[0] !== last[0] || first[1] !== last[1]) {
        throw new SitePackageError(field, 'is a ring that does not repeat its first point at the end');
      }
    }
    points += list.length;
    partLists.push(list);
  };

  for (let i = 0; i < count; i += 1) {
    const where = `${file}: features[${i}]`;
    const feature = asObject(features[i], where);
    if (!sameKeys(feature, featureKeys)) {
      throw new SitePackageError(where, `must have exactly the keys ${featureKeys.join(', ')}, and has ${Object.keys(feature).join(', ')}`);
    }
    const id = asString(feature['id'], `${where}.id`);
    const earlier = rows.get(id);
    if (earlier !== undefined) {
      throw new SitePackageError(`${where}.id`, `duplicate identity ${JSON.stringify(id)}, also at features[${earlier}]`);
    }
    rows.set(id, i);
    ids[i] = id;

    const values = asObject(feature['values'], `${where}.values`);
    if (!sameKeys(values, columnNames)) {
      const missing = columnNames.filter((column) => !Object.hasOwn(values, column));
      const extra = Object.keys(values).filter((key) => !columnNames.includes(key));
      throw new SitePackageError(
        `${where}.values`,
        'must have exactly the columns the manifest declares' +
          (missing.length > 0 ? `; missing: ${missing.join(', ')}` : '') +
          (extra.length > 0 ? `; not declared: ${extra.join(', ')}` : ''),
      );
    }
    for (let c = 0; c < columnNames.length; c += 1) {
      const columnName = columnNames[c] as string;
      const value = values[columnName];
      const numberStore = numbers[c];
      const booleanStore = booleans[c];
      const categoryStore = categories[c];
      if (numberStore) {
        if (value === null) numberStore[i] = Number.NaN; // a missing value is NaN
        else if (typeof value === 'number' && Number.isFinite(value)) numberStore[i] = value;
        else throw new SitePackageError(`${where}.values.${columnName}`, `must be a finite number or null, and is ${describe(value)}`);
      } else if (booleanStore) {
        if (typeof value !== 'boolean') {
          throw new SitePackageError(`${where}.values.${columnName}`, `must be true or false, and is ${describe(value)}`);
        }
        booleanStore[i] = value ? 1 : 0;
      } else if (categoryStore) {
        if (value === null) {
          categoryStore.indices[i] = -1; // a missing value is index -1
        } else if (typeof value === 'string') {
          let position = categoryStore.positions.get(value);
          if (position === undefined) {
            position = categoryStore.dictionary.length;
            categoryStore.dictionary.push(value);
            categoryStore.positions.set(value, position);
          }
          categoryStore.indices[i] = position;
        } else {
          throw new SitePackageError(`${where}.values.${columnName}`, `must be a string or null, and is ${describe(value)}`);
        }
      }
    }

    if (relations.length > 0) {
      const refs = asObject(feature['refs'], `${where}.refs`);
      if (!sameKeys(refs, relationNames)) {
        throw new SitePackageError(`${where}.refs`, `must have exactly the relations the manifest declares: ${relationNames.join(', ')}`);
      }
      for (let r = 0; r < relationNames.length; r += 1) {
        const relationName = relationNames[r] as string;
        const reference = refs[relationName];
        if (reference !== null && (typeof reference !== 'string' || reference === '')) {
          throw new SitePackageError(`${where}.refs.${relationName}`, `must be an identity or null, and is ${describe(reference)}`);
        }
        (references[r] as (string | null)[])[i] = reference;
      }
    }

    const geometry = asArray(feature['geometry'], `${where}.geometry`);
    if (multipolygon) {
      if (geometry.length < 1) throw new SitePackageError(`${where}.geometry`, 'must have at least one polygon');
      polygonCounts[i] = geometry.length;
      let ringsOfFeature = 0;
      for (let q = 0; q < geometry.length; q += 1) {
        const polygonRings = asArray(geometry[q], `${where}.geometry[${q}]`);
        if (polygonRings.length < 1) throw new SitePackageError(`${where}.geometry[${q}]`, 'must have at least one ring');
        ringCounts.push(polygonRings.length);
        ringsOfFeature += polygonRings.length;
        for (let p = 0; p < polygonRings.length; p += 1) readPart(polygonRings[p], `${where}.geometry[${q}][${p}]`);
      }
      partCounts[i] = ringsOfFeature;
    } else {
      if (geometry.length < 1) {
        throw new SitePackageError(`${where}.geometry`, rings ? 'must have at least one ring' : 'must have at least one line');
      }
      partCounts[i] = geometry.length;
      for (let p = 0; p < geometry.length; p += 1) readPart(geometry[p], `${where}.geometry[${p}]`);
    }
  }

  // Geometry as the flat arrays of the store (architecture 5.4). For a
  // multipolygon layer a feature starts at a polygon, and one more array says at
  // which ring each polygon starts.
  const coords = new Float64Array(2 * points);
  const partOffsets = new Uint32Array(partLists.length + 1);
  const featureOffsets = new Uint32Array(count + 1);
  let part = 0;
  let point = 0;
  let polygonTotal = 0;
  for (let i = 0; i < count; i += 1) {
    featureOffsets[i] = multipolygon ? polygonTotal : part;
    polygonTotal += multipolygon ? (polygonCounts[i] as number) : 0;
    const end = part + (partCounts[i] as number);
    for (; part < end; part += 1) {
      partOffsets[part] = point;
      for (const pair of partLists[part] as readonly (readonly [number, number])[]) {
        coords[2 * point] = pair[0];
        coords[2 * point + 1] = pair[1];
        point += 1;
      }
    }
  }
  featureOffsets[count] = multipolygon ? polygonTotal : part;
  partOffsets[part] = point;
  let polygonOffsets: Uint32Array | null = null;
  if (multipolygon) {
    polygonOffsets = new Uint32Array(ringCounts.length + 1);
    let ring = 0;
    for (let q = 0; q < ringCounts.length; q += 1) {
      polygonOffsets[q] = ring;
      ring += ringCounts[q] as number;
    }
    polygonOffsets[ringCounts.length] = ring;
  }

  const columns: ColumnInput[] = declaration.columns.map((column, c) => {
    const numberStore = numbers[c];
    const booleanStore = booleans[c];
    const categoryStore = categories[c];
    if (numberStore) return { kind: 'number', name: column.name, values: numberStore };
    if (booleanStore) return { kind: 'boolean', name: column.name, values: booleanStore };
    const store = categoryStore as NonNullable<typeof categoryStore>;
    return { kind: 'category', name: column.name, dictionary: store.dictionary, indices: store.indices };
  });

  return {
    name,
    ids,
    columns,
    references,
    geometry: { kind: declaration.geometry, coords, partOffsets, ...(polygonOffsets ? { polygonOffsets } : {}), featureOffsets },
  };
}

/**
 * Resolves the relations of every layer: each identity becomes the row of the
 * target feature, in a number column named after the relation (NaN for none).
 * An identity that is not in the target layer rejects the package, and so does a
 * null on a relation that is not optional.
 */
export function resolveRelations(manifest: SiteManifest, decoded: readonly DecodedLayer[]): ColumnInput[][] {
  const rowsOf = new Map<string, Map<string, number>>();
  const rows = (layerName: string): Map<string, number> => {
    let map = rowsOf.get(layerName);
    if (map === undefined) {
      map = new Map<string, number>();
      const target = decoded.find((layer) => layer.name === layerName) as DecodedLayer;
      for (let i = 0; i < target.ids.length; i += 1) map.set(target.ids[i] as string, i);
      rowsOf.set(layerName, map);
    }
    return map;
  };

  return manifest.layers.map((declaration, l) => {
    const layer = decoded[l] as DecodedLayer;
    return (declaration.relations ?? []).map((relation, r): ColumnInput => {
      const target = rows(relation.to);
      const identities = layer.references[r] as readonly (string | null)[];
      const values = new Float64Array(identities.length);
      for (let i = 0; i < identities.length; i += 1) {
        const identity = identities[i] as string | null;
        const where = `${declaration.file}: features[${i}].refs.${relation.name}`;
        if (identity === null) {
          if (relation.optional !== true) {
            throw new SitePackageError(where, `is null for feature ${JSON.stringify(layer.ids[i])}, and the relation is not optional`);
          }
          values[i] = Number.NaN;
          continue;
        }
        const row = target.get(identity);
        if (row === undefined) {
          throw new SitePackageError(
            where,
            `feature ${JSON.stringify(layer.ids[i])} of layer ${JSON.stringify(layer.name)} points to ` +
              `${JSON.stringify(identity)}, which is not in layer ${JSON.stringify(relation.to)}`,
          );
        }
        values[i] = row;
      }
      return { kind: 'number', name: relation.name, values };
    });
  });
}
