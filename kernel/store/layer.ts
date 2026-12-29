// Contract two: the feature store, read-only base (docs/ARCHITECTURE.md sections
// 5.1, 5.2 and 5.4). Scenarios, transactions and subscriptions (5.3) are step 4.
//
// A layer is columns, not objects: one identity per feature, typed arrays for the
// attributes, and flat coordinate arrays for the geometry. The store knows nothing
// about the site package or JSON; a layer is built from plain typed inputs.

/** A stable identity from the source. Never generated from row order. */
export type FeatureId = string;

// --- columns -----------------------------------------------------------------------

/** The three kinds of column. A column declares its kind. */
export type ColumnType = 'number' | 'boolean' | 'category';

interface ColumnBase<T extends ColumnType> {
  readonly name: string;
  readonly kind: T;
  /** Number of features, equal to the layer's count. */
  readonly length: number;
  /** Whether feature `index` has a value. The one question for all three kinds. */
  isPresent(index: number): boolean;
}

/** Numbers as Float64. A missing value is NaN. */
export interface NumberColumn extends ColumnBase<'number'> {
  readonly values: Float64Array;
}

/** Flags as one byte each, 0 or 1. A flag is never missing. */
export interface BooleanColumn extends ColumnBase<'boolean'> {
  readonly values: Uint8Array;
}

/** Text from a small set: a dictionary plus one index per feature. Index -1 is missing. */
export interface CategoryColumn extends ColumnBase<'category'> {
  readonly dictionary: readonly string[];
  readonly indices: Int32Array;
  /** The text of feature `index`, or null when it is missing. */
  valueAt(index: number): string | null;
}

/** The column of one kind; with no kind given, any of the three. */
export type Column<T extends ColumnType = ColumnType> = T extends 'number'
  ? NumberColumn
  : T extends 'boolean'
    ? BooleanColumn
    : T extends 'category'
      ? CategoryColumn
      : never;

// --- geometry ----------------------------------------------------------------------

/**
 * The three kinds of geometry. A layer has one (docs/adr/009-multipolygon-geometry.md).
 *
 * - `polygon`: one polygon per feature, its outer ring first, then its holes.
 * - `lines`: one or more polylines per feature.
 * - `multipolygon`: one or more polygons per feature, each with its own holes.
 */
export type GeometryKind = 'polygon' | 'lines' | 'multipolygon';

/**
 * The geometry of one feature, in frame coordinates, Float64, two-dimensional.
 * It is a view into the layer's arrays: nothing is copied.
 *
 * A geometry is a flat list of parts. For `lines` the parts are separate polylines
 * under one identity. For the two polygon kinds the parts are rings, every ring
 * repeating its first point at the end, and the rings are grouped into polygons:
 * the first ring of a polygon is its outer boundary and the rest are its holes. A
 * `polygon` is one polygon; a `multipolygon` is one or more, and `polygonStart`
 * says where each begins in the list of rings.
 */
export interface Geometry {
  readonly kind: GeometryKind;
  /** Number of rings or lines, over the whole feature. At least 1. */
  readonly partCount: number;
  /** Number of points over all parts. */
  readonly pointCount: number;
  /** Every coordinate of the feature, E and N interleaved: 2 * pointCount numbers. */
  readonly coords: Float64Array;
  /**
   * Where part `i` starts in `coords`, counted in points. Valid for 0 to partCount:
   * part `i` is points partStart(i) to partStart(i + 1) - 1, and
   * partStart(partCount) is pointCount.
   */
  partStart(i: number): number;
  /** The coordinates of part `i`, E and N interleaved: a view, not a copy. */
  part(i: number): Float64Array;

  /**
   * Number of polygons of the feature: 1 for `polygon`, at least 1 for
   * `multipolygon`, 0 for `lines`.
   */
  readonly polygonCount: number;
  /**
   * The part at which polygon `i` starts. Valid for 0 to polygonCount: polygon `i`
   * is the rings polygonStart(i) to polygonStart(i + 1) - 1, the first its outer
   * boundary and the rest its holes, and polygonStart(polygonCount) is partCount.
   * A `lines` geometry has no polygon and refuses every call, index 0 included.
   */
  polygonStart(i: number): number;
}

// --- layer -------------------------------------------------------------------------

/** The interface of architecture section 5.2. */
export interface Layer {
  readonly name: string;
  readonly count: number;
  /** The names of the columns, in the order they were given. */
  readonly columnNames: readonly string[];
  indexOf(id: FeatureId): number; // -1 if absent
  idAt(index: number): FeatureId;
  /** The column called `name`, of any kind. The caller narrows by `kind`. */
  column(name: string): Column;
  geometryAt(index: number): Geometry; // frame coordinates, Float64
}

// --- inputs ------------------------------------------------------------------------

export type ColumnInput =
  | { readonly kind: 'number'; readonly name: string; readonly values: Float64Array }
  | { readonly kind: 'boolean'; readonly name: string; readonly values: Uint8Array }
  | {
      readonly kind: 'category';
      readonly name: string;
      readonly dictionary: readonly string[];
      readonly indices: Int32Array;
    };

/**
 * Geometry of a whole layer as flat arrays, the nested-list layout GeoArrow uses.
 *
 * - `coords`: E and N interleaved, for every point of every feature.
 * - `partOffsets`: where each part (ring or line) starts in `coords`, counted in
 *   points, plus the total number of points at the end: parts + 1 entries.
 * - `polygonOffsets`, for `multipolygon` only: where each polygon starts in
 *   `partOffsets`, counted in rings, plus the total number of rings at the end:
 *   polygons + 1 entries. Absent for the other two kinds.
 * - `featureOffsets`: where each feature starts, plus the total at the end:
 *   features + 1 entries. It points into `polygonOffsets` for `multipolygon`, and
 *   into `partOffsets` for `polygon` and `lines`.
 */
export interface GeometryInput {
  readonly kind: GeometryKind;
  readonly coords: Float64Array;
  readonly partOffsets: Uint32Array;
  readonly polygonOffsets?: Uint32Array;
  readonly featureOffsets: Uint32Array;
}

export interface LayerInput {
  readonly name: string;
  /** One identity per feature, in the order of every other array. */
  readonly ids: readonly FeatureId[];
  readonly columns: readonly ColumnInput[];
  readonly geometry: GeometryInput;
}

// --- implementation ----------------------------------------------------------------

function fail(layer: string, message: string): never {
  throw new Error(`layer "${layer}": ${message}`);
}

function checkIndex(length: number, index: number, what: string): void {
  if (!Number.isInteger(index) || index < 0 || index >= length) {
    throw new RangeError(`${what}: index ${index} is outside 0 to ${length - 1}`);
  }
}

function buildColumn(layer: string, count: number, input: ColumnInput): Column {
  const where = `column "${input.name}"`;
  if (input.kind === 'number') {
    const values = input.values;
    if (!(values instanceof Float64Array)) fail(layer, `${where} must be a Float64Array`);
    if (values.length !== count) fail(layer, `${where} has ${values.length} values for ${count} features`);
    return Object.freeze({
      name: input.name,
      kind: 'number' as const,
      length: count,
      values,
      isPresent(index: number): boolean {
        checkIndex(count, index, where);
        return !Number.isNaN(values[index] as number);
      },
    });
  }
  if (input.kind === 'boolean') {
    const values = input.values;
    if (!(values instanceof Uint8Array)) fail(layer, `${where} must be a Uint8Array`);
    if (values.length !== count) fail(layer, `${where} has ${values.length} values for ${count} features`);
    for (let i = 0; i < count; i += 1) {
      if ((values[i] as number) > 1) fail(layer, `${where} holds ${values[i]} at row ${i}; a flag is 0 or 1`);
    }
    return Object.freeze({
      name: input.name,
      kind: 'boolean' as const,
      length: count,
      values,
      isPresent(index: number): boolean {
        checkIndex(count, index, where);
        return true;
      },
    });
  }
  if (input.kind === 'category') {
    const indices = input.indices;
    const dictionary: readonly string[] = Object.freeze([...input.dictionary]);
    if (!(indices instanceof Int32Array)) fail(layer, `${where} must have Int32Array indices`);
    if (indices.length !== count) fail(layer, `${where} has ${indices.length} values for ${count} features`);
    if (new Set(dictionary).size !== dictionary.length) fail(layer, `${where} has a repeated dictionary entry`);
    for (const entry of dictionary) {
      if (typeof entry !== 'string') fail(layer, `${where} has a dictionary entry that is not a string`);
    }
    for (let i = 0; i < count; i += 1) {
      const value = indices[i] as number;
      if (value < -1 || value >= dictionary.length) {
        fail(layer, `${where} holds index ${value} at row ${i}; the dictionary has ${dictionary.length} entries`);
      }
    }
    return Object.freeze({
      name: input.name,
      kind: 'category' as const,
      length: count,
      dictionary,
      indices,
      isPresent(index: number): boolean {
        checkIndex(count, index, where);
        return (indices[index] as number) >= 0;
      },
      valueAt(index: number): string | null {
        checkIndex(count, index, where);
        const position = indices[index] as number;
        return position < 0 ? null : (dictionary[position] as string);
      },
    });
  }
  return fail(layer, `${where} has an unknown kind`);
}

function checkOffsets(layer: string, name: string, offsets: Uint32Array, entries: number, end: number): void {
  if (!(offsets instanceof Uint32Array)) fail(layer, `geometry ${name} must be a Uint32Array`);
  if (offsets.length !== entries + 1) {
    fail(layer, `geometry ${name} has ${offsets.length} entries; expected ${entries + 1}`);
  }
  if (offsets[0] !== 0) fail(layer, `geometry ${name} must start at 0`);
  if (offsets[entries] !== end) {
    fail(layer, `geometry ${name} ends at ${offsets[entries]}; expected ${end}`);
  }
  for (let i = 0; i < entries; i += 1) {
    if ((offsets[i + 1] as number) <= (offsets[i] as number)) {
      fail(layer, `geometry ${name} is not increasing at entry ${i}: an empty feature, polygon or part`);
    }
  }
}

function checkGeometry(layer: string, count: number, geometry: GeometryInput): void {
  const { kind, coords, partOffsets, polygonOffsets, featureOffsets } = geometry;
  if (kind !== 'polygon' && kind !== 'lines' && kind !== 'multipolygon') {
    fail(layer, `geometry kind "${String(kind)}" is not known`);
  }
  if (!(coords instanceof Float64Array)) fail(layer, 'geometry coords must be a Float64Array');
  if (coords.length % 2 !== 0) fail(layer, 'geometry coords must hold E, N pairs');
  if (!(partOffsets instanceof Uint32Array)) fail(layer, 'geometry partOffsets must be a Uint32Array');
  const parts = partOffsets.length - 1;
  if (kind === 'multipolygon') {
    // One more level: features point to polygons, polygons to rings.
    if (polygonOffsets === undefined) fail(layer, 'geometry polygonOffsets is required for a multipolygon layer');
    if (!(polygonOffsets instanceof Uint32Array)) fail(layer, 'geometry polygonOffsets must be a Uint32Array');
    const polygons = polygonOffsets.length - 1;
    checkOffsets(layer, 'featureOffsets', featureOffsets, count, Math.max(polygons, 0));
    checkOffsets(layer, 'polygonOffsets', polygonOffsets, polygons, Math.max(parts, 0));
  } else {
    if (polygonOffsets !== undefined) fail(layer, `geometry polygonOffsets is for a multipolygon layer, not for a ${kind} layer`);
    checkOffsets(layer, 'featureOffsets', featureOffsets, count, Math.max(parts, 0));
  }
  checkOffsets(layer, 'partOffsets', partOffsets, parts, coords.length / 2);
  const rings = kind !== 'lines';
  const minimum = rings ? 4 : 2;
  for (let p = 0; p < parts; p += 1) {
    const start = partOffsets[p] as number;
    const end = partOffsets[p + 1] as number;
    if (end - start < minimum) {
      fail(layer, `geometry part ${p} has ${end - start} points; a ${rings ? 'ring' : 'line'} needs ${minimum}`);
    }
    if (
      rings &&
      (coords[2 * start] !== coords[2 * end - 2] || coords[2 * start + 1] !== coords[2 * end - 1])
    ) {
      fail(layer, `geometry part ${p} is a ring that does not repeat its first point at the end`);
    }
  }
}

class GeometryView implements Geometry {
  readonly kind: GeometryKind;
  readonly partCount: number;
  readonly pointCount: number;
  readonly coords: Float64Array;
  readonly polygonCount: number;
  readonly #layerCoords: Float64Array;
  readonly #partOffsets: Uint32Array;
  /** The layer's polygon offsets, for a multipolygon layer only. */
  readonly #polygonOffsets: Uint32Array | null;
  readonly #firstPolygon: number;
  readonly #firstPart: number;
  readonly #firstPoint: number;

  constructor(geometry: GeometryInput, index: number) {
    const first = geometry.featureOffsets[index] as number;
    const end = geometry.featureOffsets[index + 1] as number;
    // For a multipolygon layer a feature is a run of polygons; for the other two
    // kinds it is a run of parts.
    const polygonOffsets = geometry.kind === 'multipolygon' ? (geometry.polygonOffsets as Uint32Array) : null;
    const firstPart = polygonOffsets === null ? first : (polygonOffsets[first] as number);
    const endPart = polygonOffsets === null ? end : (polygonOffsets[end] as number);
    this.polygonCount = polygonOffsets === null ? (geometry.kind === 'polygon' ? 1 : 0) : end - first;
    this.#polygonOffsets = polygonOffsets;
    this.#firstPolygon = first;
    const firstPoint = geometry.partOffsets[firstPart] as number;
    const endPoint = geometry.partOffsets[endPart] as number;
    this.kind = geometry.kind;
    this.partCount = endPart - firstPart;
    this.pointCount = endPoint - firstPoint;
    this.coords = geometry.coords.subarray(2 * firstPoint, 2 * endPoint);
    this.#layerCoords = geometry.coords;
    this.#partOffsets = geometry.partOffsets;
    this.#firstPart = firstPart;
    this.#firstPoint = firstPoint;
  }

  partStart(i: number): number {
    if (!Number.isInteger(i) || i < 0 || i > this.partCount) {
      throw new RangeError(`geometry: part ${i} is outside 0 to ${this.partCount}`);
    }
    return (this.#partOffsets[this.#firstPart + i] as number) - this.#firstPoint;
  }

  part(i: number): Float64Array {
    checkIndex(this.partCount, i, 'geometry part');
    return this.#layerCoords.subarray(
      2 * (this.#partOffsets[this.#firstPart + i] as number),
      2 * (this.#partOffsets[this.#firstPart + i + 1] as number),
    );
  }

  polygonStart(i: number): number {
    if (this.kind === 'lines') {
      throw new RangeError('geometry: a lines geometry has no polygon, so polygonStart refuses every call');
    }
    if (!Number.isInteger(i) || i < 0 || i > this.polygonCount) {
      throw new RangeError(`geometry: polygon ${i} is outside 0 to ${this.polygonCount}`);
    }
    if (this.#polygonOffsets === null) return i === 0 ? 0 : this.partCount;
    return (this.#polygonOffsets[this.#firstPolygon + i] as number) - this.#firstPart;
  }
}

/**
 * The polygons of a feature, each as its list of rings: the outer boundary first,
 * then the holes. One polygon for a `polygon`, one or more for a `multipolygon`,
 * none for `lines`. The rings are views into the layer's coordinates: nothing is
 * copied.
 */
export function polygonsOf(geometry: Geometry): Float64Array[][] {
  const polygons: Float64Array[][] = [];
  for (let p = 0; p < geometry.polygonCount; p += 1) {
    const rings: Float64Array[] = [];
    for (let r = geometry.polygonStart(p); r < geometry.polygonStart(p + 1); r += 1) rings.push(geometry.part(r));
    polygons.push(rings);
  }
  return polygons;
}

/**
 * Builds a layer from plain typed inputs. The arrays are used as they are, not
 * copied: after this call they belong to the layer, which is read-only.
 *
 * Throws when the inputs do not fit together. A duplicate identity is an error
 * here, at build time.
 */
export function createLayer(input: LayerInput): Layer {
  const { name } = input;
  if (typeof name !== 'string' || name === '') throw new Error('layer: name must be a non-empty string');
  const ids: readonly FeatureId[] = Object.freeze([...input.ids]);
  const count = ids.length;

  const indexById = new Map<FeatureId, number>();
  for (let i = 0; i < count; i += 1) {
    const id = ids[i];
    if (typeof id !== 'string' || id === '') fail(name, `the identity at row ${i} is not a non-empty string`);
    const earlier = indexById.get(id);
    if (earlier !== undefined) fail(name, `duplicate identity "${id}" at rows ${earlier} and ${i}`);
    indexById.set(id, i);
  }

  const columns = new Map<string, Column>();
  for (const columnInput of input.columns) {
    if (typeof columnInput.name !== 'string' || columnInput.name === '') {
      fail(name, 'a column name must be a non-empty string');
    }
    if (columns.has(columnInput.name)) fail(name, `duplicate column "${columnInput.name}"`);
    columns.set(columnInput.name, buildColumn(name, count, columnInput));
  }

  const columnNames: readonly string[] = Object.freeze([...columns.keys()]);

  checkGeometry(name, count, input.geometry);
  const geometry = input.geometry;

  return Object.freeze({
    name,
    count,
    columnNames,
    indexOf(id: FeatureId): number {
      return indexById.get(id) ?? -1;
    },
    idAt(index: number): FeatureId {
      checkIndex(count, index, `layer "${name}"`);
      return ids[index] as FeatureId;
    },
    column(columnName: string): Column {
      const column = columns.get(columnName);
      if (column === undefined) fail(name, `no column "${columnName}"`);
      return column;
    },
    geometryAt(index: number): Geometry {
      checkIndex(count, index, `layer "${name}"`);
      return new GeometryView(geometry, index);
    },
  });
}

function columnOfKind<T extends ColumnType>(layer: Layer, name: string, kind: T): Column<T> {
  const column = layer.column(name);
  if (column.kind !== kind) {
    throw new Error(`layer "${layer.name}": column "${name}" is a ${column.kind} column, not a ${kind} column`);
  }
  return column as Column<T>;
}

/** The number column `name` of the layer. Throws when it is of another kind. */
export function numberColumn(layer: Layer, name: string): NumberColumn {
  return columnOfKind(layer, name, 'number');
}

/** The boolean column `name` of the layer. Throws when it is of another kind. */
export function booleanColumn(layer: Layer, name: string): BooleanColumn {
  return columnOfKind(layer, name, 'boolean');
}

/** The category column `name` of the layer. Throws when it is of another kind. */
export function categoryColumn(layer: Layer, name: string): CategoryColumn {
  return columnOfKind(layer, name, 'category');
}
