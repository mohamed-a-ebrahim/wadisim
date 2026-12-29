// The manifest of a site package, `site.json`: its type and its validation
// (docs/adr/008-site-package-version-1.md, part 1).
//
// The manifest declares what the package holds: its layers, their columns and
// relations, which layers hold solids to draw, and the classes of the terrain
// mask. Nothing here names a layer or a column of a site: every name is read from
// the manifest. A package may add fields; they stay on the object as they were
// read, they are just not typed here.

import type { ColumnType, GeometryKind } from '../../kernel/store/index';
import { SitePackageError, asArray, asBoolean, asInteger, asNumber, asObject, asString, parseJson } from './errors';

/** The package version this loader reads. */
export const SUPPORTED_PACKAGE_VERSION = 1;

/** The length unit the frame and the kernel work in. */
export const SUPPORTED_UNITS = 'metre';

export const MANIFEST_FILE = 'site.json';

const COLUMN_KINDS: readonly ColumnType[] = ['number', 'boolean', 'category'];
const GEOMETRY_KINDS: readonly GeometryKind[] = ['polygon', 'lines', 'multipolygon'];
const NAME = /^[A-Za-z][A-Za-z0-9_]*$/;
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export interface ManifestFrame {
  readonly horizontalCrs: string;
  readonly verticalDatum: string | null;
  readonly units: string;
  readonly origin: { readonly e: number; readonly n: number; readonly h: number };
  readonly bbox: { readonly minE: number; readonly minN: number; readonly maxE: number; readonly maxN: number };
}

/** One class of the terrain mask. Class 0 is the source's own value; its label says what that means. */
export interface ManifestMaskClass {
  readonly value: number;
  readonly label: string;
}

export interface ManifestTerrain {
  readonly file: string;
  readonly maskFile: string;
  readonly westE: number;
  readonly northN: number;
  readonly cellSize: number;
  readonly nx: number;
  readonly ny: number;
  readonly source: string;
  readonly fill: { readonly method: string; readonly parameters: Readonly<Record<string, unknown>> };
  /** Every class the mask may hold, class 0 included. */
  readonly maskClasses: readonly ManifestMaskClass[];
}

export interface ManifestColumn {
  readonly name: string;
  readonly kind: ColumnType;
  readonly unit?: string;
  readonly description?: string;
}

/** A relation from a layer to a layer: each feature points to a feature of `to`. */
export interface ManifestRelation {
  /** The name of the relation, and of the column the loader builds for it. */
  readonly name: string;
  /** The name of the target layer. */
  readonly to: string;
  /** True when a feature may have no target. Absent means false. */
  readonly optional?: boolean;
  readonly description?: string;
}

export interface ManifestLayer {
  readonly name: string;
  readonly file: string;
  readonly geometry: GeometryKind;
  readonly count: number;
  /** What the identity is in the source. Documentation; the loader does not use it. */
  readonly identity: { readonly source: string; readonly description?: string };
  readonly columns: readonly ManifestColumn[];
  readonly relations?: readonly ManifestRelation[];
}

/** A declaration of solids to draw: a layer, and what its columns mean. */
export interface ManifestSolids {
  /** The layer whose features are the solids. A polygon layer. */
  readonly layer: string;
  /** The number column with the height of a solid's base, absolute, on the frame's vertical datum. */
  readonly base: string;
  /** The number column with the height of a solid's top. */
  readonly top: string;
  /** The relation through which a solid belongs to a feature. Absent: the solid is its own feature. */
  readonly feature?: string;
}

/** Values the pipeline derived from an assumption, and the column that marks them. */
export interface ManifestAssumption {
  readonly layer: string;
  readonly columns: readonly string[];
  /** A boolean column of the layer: true for the features the rule was applied to. */
  readonly marker: string;
  readonly rule: string;
  readonly parameters: Readonly<Record<string, unknown>>;
}

export interface ManifestProvenance {
  readonly toolVersion: string;
  readonly inputs: readonly { readonly path: string; readonly sha256: string }[];
  readonly licensesRef: string;
}

/**
 * Where the site is on the globe (ADR-013): the latitude and longitude of the
 * point `at` of the frame (the box's centre), and the grid bearing of true
 * north there. A field a loader may ignore; the package stays at version 1.
 * The sun needs it (modules/sun); a package without it has no `globe`.
 */
export interface ManifestGlobe {
  readonly latitudeDeg: number;
  /** East positive. */
  readonly longitudeDeg: number;
  /** A true azimuth A has the grid bearing A + this. */
  readonly trueNorthGridBearingDeg: number;
  readonly at: { readonly e: number; readonly n: number };
  readonly method?: string;
}

export interface SiteManifest {
  readonly packageVersion: number;
  readonly siteId: string;
  readonly frame: ManifestFrame;
  /** Optional: absent in a package written before ADR-013. */
  readonly globe?: ManifestGlobe;
  readonly terrain: ManifestTerrain;
  readonly layers: readonly ManifestLayer[];
  readonly solids: readonly ManifestSolids[];
  readonly assumptions?: readonly ManifestAssumption[];
  readonly provenance: ManifestProvenance;
}

const at = (path: string): string => `${MANIFEST_FILE}: ${path}`;

/** A file of the package is named by a plain file name, never by a path. */
function asFileName(value: unknown, field: string): string {
  const name = asString(value, field);
  if (!FILE_NAME.test(name)) {
    throw new SitePackageError(field, `must be a plain file name, and is ${JSON.stringify(name)}`);
  }
  return name;
}

/** The optional `globe` (ADR-013): checked when it is there, never required. */
function parseGlobe(manifest: Record<string, unknown>): void {
  if (manifest['globe'] === undefined) return;
  const globe = asObject(manifest['globe'], at('globe'));
  const latitude = asNumber(globe['latitudeDeg'], at('globe.latitudeDeg'));
  const longitude = asNumber(globe['longitudeDeg'], at('globe.longitudeDeg'));
  const bearing = asNumber(globe['trueNorthGridBearingDeg'], at('globe.trueNorthGridBearingDeg'));
  if (!(latitude >= -90 && latitude <= 90)) throw new SitePackageError(at('globe.latitudeDeg'), `must be from -90 to 90, and is ${latitude}`);
  if (!(longitude >= -180 && longitude <= 180)) throw new SitePackageError(at('globe.longitudeDeg'), `must be from -180 to 180, and is ${longitude}`);
  if (!(Math.abs(bearing) < 90)) throw new SitePackageError(at('globe.trueNorthGridBearingDeg'), `must be under 90 degrees either way, and is ${bearing}`);
  const point = asObject(globe['at'], at('globe.at'));
  asNumber(point['e'], at('globe.at.e'));
  asNumber(point['n'], at('globe.at.n'));
  if (globe['method'] !== undefined) asString(globe['method'], at('globe.method'));
}

/** The name of a layer, a column or a relation. */
function asName(value: unknown, field: string): string {
  const name = asString(value, field);
  if (!NAME.test(name)) {
    throw new SitePackageError(field, `must be letters, digits and "_", starting with a letter, and is ${JSON.stringify(name)}`);
  }
  return name;
}

function asOneOf<T extends string>(value: unknown, field: string, allowed: readonly T[]): T {
  const text = asString(value, field);
  if (!(allowed as readonly string[]).includes(text)) {
    throw new SitePackageError(field, `must be one of ${allowed.map((a) => JSON.stringify(a)).join(', ')}, and is ${JSON.stringify(text)}`);
  }
  return text as T;
}

/** Checks the package version stated by a file of the package. */
export function checkPackageVersion(value: unknown, field: string): void {
  if (value !== SUPPORTED_PACKAGE_VERSION) {
    throw new SitePackageError(
      field,
      `is ${JSON.stringify(value)}; this loader reads package version ${SUPPORTED_PACKAGE_VERSION} only` +
        (value === 0 ? '. A version 0 package must be rebuilt' : ''),
    );
  }
}

function parseFrame(manifest: Record<string, unknown>): void {
  const frame = asObject(manifest['frame'], at('frame'));
  asString(frame['horizontalCrs'], at('frame.horizontalCrs'));
  if (frame['verticalDatum'] !== null) asString(frame['verticalDatum'], at('frame.verticalDatum'));
  if (asString(frame['units'], at('frame.units')) !== SUPPORTED_UNITS) {
    throw new SitePackageError(
      at('frame.units'),
      `is ${JSON.stringify(frame['units'])}; this loader reads packages in ${JSON.stringify(SUPPORTED_UNITS)}`,
    );
  }
  const origin = asObject(frame['origin'], at('frame.origin'));
  for (const key of ['e', 'n', 'h']) asNumber(origin[key], at(`frame.origin.${key}`));
  const bbox = asObject(frame['bbox'], at('frame.bbox'));
  for (const key of ['minE', 'minN', 'maxE', 'maxN']) asNumber(bbox[key], at(`frame.bbox.${key}`));
}

function parseTerrain(manifest: Record<string, unknown>): { file: string; maskFile: string } {
  const terrain = asObject(manifest['terrain'], at('terrain'));
  const file = asFileName(terrain['file'], at('terrain.file'));
  const maskFile = asFileName(terrain['maskFile'], at('terrain.maskFile'));
  asNumber(terrain['westE'], at('terrain.westE'));
  asNumber(terrain['northN'], at('terrain.northN'));
  if (!(asNumber(terrain['cellSize'], at('terrain.cellSize')) > 0)) {
    throw new SitePackageError(at('terrain.cellSize'), `must be positive, and is ${String(terrain['cellSize'])}`);
  }
  asInteger(terrain['nx'], at('terrain.nx'), 1);
  asInteger(terrain['ny'], at('terrain.ny'), 1);
  asString(terrain['source'], at('terrain.source'));
  const fill = asObject(terrain['fill'], at('terrain.fill'));
  asString(fill['method'], at('terrain.fill.method'));
  asObject(fill['parameters'], at('terrain.fill.parameters'));

  const seen = new Set<number>();
  asArray(terrain['maskClasses'], at('terrain.maskClasses')).forEach((value, index) => {
    const where = at(`terrain.maskClasses[${index}]`);
    const entry = asObject(value, where);
    const code = asInteger(entry['value'], `${where}.value`, 0);
    if (code > 255) throw new SitePackageError(`${where}.value`, `must be at most 255, and is ${code}`);
    if (seen.has(code)) throw new SitePackageError(`${where}.value`, `repeats class ${code}`);
    seen.add(code);
    asString(entry['label'], `${where}.label`);
  });
  if (!seen.has(0)) {
    throw new SitePackageError(
      at('terrain.maskClasses'),
      'must list class 0, the class of the values that are the source\'s own, with its label',
    );
  }
  return { file, maskFile };
}

function parseLayers(manifest: Record<string, unknown>, reserved: readonly string[]): Map<string, Record<string, unknown>> {
  const layers = new Map<string, Record<string, unknown>>();
  const files = new Set<string>(reserved);
  const entries = asArray(manifest['layers'], at('layers'));
  entries.forEach((value, index) => {
    const where = at(`layers[${index}]`);
    const layer = asObject(value, where);
    const name = asName(layer['name'], `${where}.name`);
    if (layers.has(name)) throw new SitePackageError(`${where}.name`, `repeats the layer name ${JSON.stringify(name)}`);
    const file = asFileName(layer['file'], `${where}.file`);
    if (files.has(file)) {
      throw new SitePackageError(`${where}.file`, `is ${JSON.stringify(file)}, which another file of the package already uses`);
    }
    files.add(file);
    asOneOf(layer['geometry'], `${where}.geometry`, GEOMETRY_KINDS);
    asInteger(layer['count'], `${where}.count`, 0);
    const identity = asObject(layer['identity'], `${where}.identity`);
    asString(identity['source'], `${where}.identity.source`);

    const used = new Set<string>();
    const use = (columnOrRelation: string, field: string): void => {
      if (used.has(columnOrRelation)) {
        throw new SitePackageError(field, `repeats the name ${JSON.stringify(columnOrRelation)}; column and relation names of a layer are unique together`);
      }
      used.add(columnOrRelation);
    };
    asArray(layer['columns'], `${where}.columns`).forEach((columnValue, c) => {
      const column = asObject(columnValue, `${where}.columns[${c}]`);
      use(asName(column['name'], `${where}.columns[${c}].name`), `${where}.columns[${c}].name`);
      asOneOf(column['kind'], `${where}.columns[${c}].kind`, COLUMN_KINDS);
    });
    if (layer['relations'] !== undefined) {
      asArray(layer['relations'], `${where}.relations`).forEach((relationValue, r) => {
        const relation = asObject(relationValue, `${where}.relations[${r}]`);
        use(asName(relation['name'], `${where}.relations[${r}].name`), `${where}.relations[${r}].name`);
        asName(relation['to'], `${where}.relations[${r}].to`);
        if (relation['optional'] !== undefined) asBoolean(relation['optional'], `${where}.relations[${r}].optional`);
      });
    }
    layers.set(name, layer);
  });

  // A relation points to a layer of the manifest. Checked after every layer is known.
  entries.forEach((value, index) => {
    const relations = (value as Record<string, unknown>)['relations'];
    if (!Array.isArray(relations)) return;
    relations.forEach((relation: Record<string, unknown>, r: number) => {
      if (!layers.has(relation['to'] as string)) {
        throw new SitePackageError(
          at(`layers[${index}].relations[${r}].to`),
          `is ${JSON.stringify(relation['to'])}, and the manifest has no layer of that name`,
        );
      }
    });
  });
  return layers;
}

function columnKind(layer: Record<string, unknown>, column: unknown): ColumnType | undefined {
  const columns = layer['columns'] as readonly { name: string; kind: ColumnType }[];
  return columns.find((candidate) => candidate.name === column)?.kind;
}

function parseSolids(manifest: Record<string, unknown>, layers: Map<string, Record<string, unknown>>): void {
  const drawn = new Set<string>();
  asArray(manifest['solids'], at('solids')).forEach((value, index) => {
    const where = at(`solids[${index}]`);
    const entry = asObject(value, where);
    const layerName = asString(entry['layer'], `${where}.layer`);
    const layer = layers.get(layerName);
    if (layer === undefined) {
      throw new SitePackageError(`${where}.layer`, `is ${JSON.stringify(layerName)}, and the manifest has no layer of that name`);
    }
    if (layer['geometry'] !== 'polygon') {
      throw new SitePackageError(`${where}.layer`, `names a layer of ${JSON.stringify(layer['geometry'])}; solids are polygons`);
    }
    if (drawn.has(layerName)) {
      throw new SitePackageError(`${where}.layer`, `is ${JSON.stringify(layerName)}, which another solids entry already uses`);
    }
    drawn.add(layerName);
    for (const key of ['base', 'top']) {
      const column = asString(entry[key], `${where}.${key}`);
      if (columnKind(layer, column) !== 'number') {
        throw new SitePackageError(`${where}.${key}`, `is ${JSON.stringify(column)}, which is not a number column of layer ${JSON.stringify(layerName)}`);
      }
    }
    if (entry['feature'] !== undefined) {
      const name = asString(entry['feature'], `${where}.feature`);
      const relations = (layer['relations'] ?? []) as readonly { name: string; optional?: boolean }[];
      const relation = relations.find((candidate) => candidate.name === name);
      if (relation === undefined) {
        throw new SitePackageError(`${where}.feature`, `is ${JSON.stringify(name)}, which is not a relation of layer ${JSON.stringify(layerName)}`);
      }
      if (relation.optional === true) {
        throw new SitePackageError(`${where}.feature`, `names the optional relation ${JSON.stringify(name)}; a solid must always have its feature`);
      }
    }
  });
}

function parseAssumptions(manifest: Record<string, unknown>, layers: Map<string, Record<string, unknown>>): void {
  if (manifest['assumptions'] === undefined) return;
  asArray(manifest['assumptions'], at('assumptions')).forEach((value, index) => {
    const where = at(`assumptions[${index}]`);
    const entry = asObject(value, where);
    const layerName = asString(entry['layer'], `${where}.layer`);
    const layer = layers.get(layerName);
    if (layer === undefined) {
      throw new SitePackageError(`${where}.layer`, `is ${JSON.stringify(layerName)}, and the manifest has no layer of that name`);
    }
    const columns = asArray(entry['columns'], `${where}.columns`);
    if (columns.length < 1) throw new SitePackageError(`${where}.columns`, 'must name at least one column');
    columns.forEach((column, c) => {
      if (columnKind(layer, asString(column, `${where}.columns[${c}]`)) === undefined) {
        throw new SitePackageError(`${where}.columns[${c}]`, `is ${JSON.stringify(column)}, which is not a column of layer ${JSON.stringify(layerName)}`);
      }
    });
    const marker = asString(entry['marker'], `${where}.marker`);
    if (columnKind(layer, marker) !== 'boolean') {
      throw new SitePackageError(`${where}.marker`, `is ${JSON.stringify(marker)}, which is not a boolean column of layer ${JSON.stringify(layerName)}`);
    }
    asString(entry['rule'], `${where}.rule`);
    asObject(entry['parameters'], `${where}.parameters`);
  });
}

/**
 * Parses and validates `site.json`. Returns the object as it was read, so the
 * additional fields of the package stay available. Throws a SitePackageError
 * naming the first field that is missing or wrong.
 */
export function parseManifest(text: string): SiteManifest {
  const manifest = asObject(parseJson(text, MANIFEST_FILE), MANIFEST_FILE);

  checkPackageVersion(manifest['packageVersion'], at('packageVersion'));
  asString(manifest['siteId'], at('siteId'));
  parseFrame(manifest);
  const rasters = parseTerrain(manifest);
  const layers = parseLayers(manifest, [MANIFEST_FILE, rasters.file, rasters.maskFile]);
  parseSolids(manifest, layers);
  parseAssumptions(manifest, layers);
  parseGlobe(manifest);

  const provenance = asObject(manifest['provenance'], at('provenance'));
  asString(provenance['toolVersion'], at('provenance.toolVersion'));
  asArray(provenance['inputs'], at('provenance.inputs')).forEach((input, index) => {
    const entry = asObject(input, at(`provenance.inputs[${index}]`));
    asString(entry['path'], at(`provenance.inputs[${index}].path`));
    asString(entry['sha256'], at(`provenance.inputs[${index}].sha256`));
  });
  asString(provenance['licensesRef'], at('provenance.licensesRef'));

  return manifest as unknown as SiteManifest;
}
