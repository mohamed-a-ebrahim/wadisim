// Tests of modules/io-site: reading a site package of version 1 into a frame, a
// store and a terrain field (docs/adr/008-site-package-version-1.md).
//
// Four parts:
//   1. two synthetic packages in testdata/ (committed), with nothing in common
//      but the format: no layer name and no column name of one is in the other,
//      so a name written into the loader would fail one of them;
//   2. validation: each failure names the field;
//   3. loadSite: fetching;
//   4. the real package in data/processed/valkenburg-pilot/ (not committed): runs
//      when the folder exists and is reported as skipped when it does not.
//
// A test may name a site, its layers and its numbers (hard rule 14).

import { existsSync, readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { cellCentre, cellIndex, gridBounds, requireVerticalDatum } from '../../kernel/frame/index';
import { booleanColumn, categoryColumn, numberColumn, polygonsOf } from '../../kernel/store/index';
import type { Layer } from '../../kernel/store/index';
import { SitePackageError, loadSite, parseManifest, parseSitePackage } from './index';
import type { Site, SitePackageFiles } from './index';

const SYNTHETIC = new URL('./testdata/synthetic/', import.meta.url);
const OTHER = new URL('./testdata/synthetic-other/', import.meta.url);
const REAL = new URL('../../data/processed/valkenburg-pilot/', import.meta.url);

function readText(folder: URL, file: string): string {
  return readFileSync(new URL(file, folder), 'utf8');
}

function readBytes(folder: URL, file: string): ArrayBuffer {
  const buffer = readFileSync(new URL(file, folder));
  // A Node Buffer may be a window into a larger pool; copy out exactly its bytes.
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
}

function readPackage(folder: URL): SitePackageFiles {
  const manifest = readText(folder, 'site.json');
  const names = parseManifest(manifest);
  const layers: Record<string, string> = {};
  for (const layer of names.layers) layers[layer.file] = readText(folder, layer.file);
  return {
    manifest,
    layers,
    terrain: readBytes(folder, names.terrain.file),
    terrainMask: readBytes(folder, names.terrain.maskFile),
  };
}

// --- 1. the synthetic packages -------------------------------------------------------

describe('the synthetic package', () => {
  let site: Site;
  beforeAll(() => {
    site = parseSitePackage(readPackage(SYNTHETIC));
  });

  it('gives the manifest as it was read, with its declarations', () => {
    expect(site.manifest.siteId).toBe('synthetic');
    expect(site.manifest.packageVersion).toBe(1);
    expect(site.manifest.layers.map((layer) => layer.name)).toEqual(['buildings', 'building_parts', 'roads']);
    expect(site.manifest.solids).toEqual([{ layer: 'building_parts', base: 'hBase', top: 'hTop', feature: 'building' }]);
    expect(site.manifest.terrain.source).toContain('made by hand');
  });

  it('gives a frame built from the manifest', () => {
    expect(site.frame.horizontalCrs).toBe('LOCAL:synthetic');
    expect(site.frame.verticalDatum).toBe('LOCAL:synthetic-height');
    expect(site.frame.origin).toEqual({ e: 1000, n: 2000, h: 0 });
    expect(site.frame.toLocal(1010, 2010, 5)).toEqual({ x: 10, y: 5, z: -10 });
  });

  it('gives a store with one layer per layer of the manifest, in its order', () => {
    expect(site.store.layerNames).toEqual(['buildings', 'building_parts', 'roads']);
    expect(site.store.layerNames.map((name) => site.store.layer(name).count)).toEqual([2, 3, 1]);
  });

  it('gives each layer its declared columns in their order, then one column per relation', () => {
    expect(site.store.layer('buildings').columnNames).toEqual([
      'hGround', 'hRoof70p', 'hRoofMin', 'hRoofMax', 'pointCloudSource', 'pointCloudYear', 'constructionYear',
      'status', 'crossesBoxEdge',
    ]);
    expect(site.store.layer('building_parts').columnNames).toEqual(['hBase', 'hTop', 'building']);
    expect(site.store.layer('roads').columnNames).toEqual(['highway', 'name', 'cut', 'closedRing', 'area']);
  });

  it('keeps identities from the file', () => {
    const buildings = site.store.layer('buildings');
    expect([buildings.idAt(0), buildings.idAt(1)]).toEqual(['T.001', 'T.002']);
    expect(buildings.indexOf('T.002')).toBe(1);
    expect(buildings.indexOf('T.999')).toBe(-1);
    expect(site.store.layer('roads').idAt(0)).toBe('501');
  });

  it('reads the columns in their declared kinds', () => {
    const buildings = site.store.layer('buildings');
    expect(numberColumn(buildings, 'hGround').values[1]).toBe(11.25);
    expect(numberColumn(buildings, 'constructionYear').values[0]).toBe(1950);
    expect(categoryColumn(buildings, 'status').valueAt(1)).toBe('Verbouwing pand');
    expect(booleanColumn(buildings, 'crossesBoxEdge').values[1]).toBe(1);
    expect(() => numberColumn(buildings, 'status')).toThrow();
  });

  it('reads a null as a missing value, not as a number', () => {
    const buildings = site.store.layer('buildings');
    for (const name of ['hRoof70p', 'hRoofMin', 'hRoofMax']) {
      const column = numberColumn(buildings, name);
      expect(column.isPresent(0)).toBe(false);
      expect(Number.isNaN(column.values[0])).toBe(true);
      expect(column.isPresent(1)).toBe(true);
    }
    const area = categoryColumn(site.store.layer('roads'), 'area');
    expect(area.isPresent(0)).toBe(false);
    expect(area.valueAt(0)).toBe(null);
  });

  it('gives a polygon its rings, the hole included', () => {
    const outline = site.store.layer('buildings').geometryAt(1);
    expect(outline.kind).toBe('polygon');
    expect(outline.partCount).toBe(2);
    expect(Array.from(outline.part(0))).toEqual([1000, 2000, 1012, 2000, 1012, 2008, 1000, 2008, 1000, 2000]);
    expect(Array.from(outline.part(1))).toEqual([1004, 2003, 1004, 2005, 1006, 2005, 1006, 2003, 1004, 2003]);
  });

  it('resolves a relation to the row of the target feature, in a number column', () => {
    const parts = site.store.layer('building_parts');
    const buildings = site.store.layer('buildings');
    const building = numberColumn(parts, 'building').values;
    expect([parts.idAt(0), parts.idAt(1), parts.idAt(2)]).toEqual(['T.001-0', 'T.002-0', 'T.002-1']);
    expect(Array.from(building)).toEqual([0, 1, 1]);
    expect(buildings.idAt(building[2] as number)).toBe('T.002');
    expect(numberColumn(parts, 'hTop').values[1]).toBe(18);
  });

  it('gives lines as separate parts under one identity', () => {
    const road = site.store.layer('roads').geometryAt(0);
    expect(road.kind).toBe('lines');
    expect(road.partCount).toBe(2);
    expect(categoryColumn(site.store.layer('roads'), 'highway').valueAt(0)).toBe('residential');
  });

  it('gives the terrain as two fields on one grid, outside the store, with the declared classes', () => {
    const { heights, mask, maskClasses } = site.terrain;
    expect(heights.grid).toEqual({ westE: 990, northN: 2010, cellSize: 5, nx: 4, ny: 4 });
    expect(mask.grid).toBe(heights.grid);
    expect(gridBounds(heights.grid)).toEqual({ minE: 990, minN: 1990, maxE: 1010, maxN: 2010 });
    expect(Array.from(heights.values.slice(0, 5))).toEqual([10, 10.25, 10.5, 10.75, 11]);
    expect(Array.from(mask.values)).toEqual([0, 0, 1, 1, 0, 1, 1, 2, 0, 0, 2, 2, 0, 0, 0, 2]);
    expect(maskClasses.map((maskClass) => maskClass.value)).toEqual([0, 1, 2]);
    expect(maskClasses[0]?.label).toBe('measured');
    expect(site.store.layerNames).not.toContain('terrain');
  });

  it('puts terrain cell (0, 0) in the north-west, where the frame says', () => {
    const { grid } = site.terrain.heights;
    expect(cellCentre(grid, 0, 0)).toEqual({ e: 992.5, n: 2007.5 });
    expect(cellIndex(grid, 3, 0)).toBe(12);
  });

  it('does not copy the rasters: the fields are views of the bytes that were read', () => {
    const files = readPackage(SYNTHETIC);
    const read = parseSitePackage(files);
    expect(read.terrain.heights.values.buffer).toBe(files.terrain);
    expect(read.terrain.mask.values.buffer).toBe(files.terrainMask);
  });
});

describe('a second synthetic package, with another schema', () => {
  let site: Site;
  beforeAll(() => {
    site = parseSitePackage(readPackage(OTHER));
  });

  it('loads with its own layers and columns', () => {
    expect(site.store.layerNames).toEqual(['paths', 'plots', 'estates']);
    expect(site.store.layer('plots').columnNames).toEqual(['floors', 'use', 'ground', 'roof', 'roofAssumed']);
    expect(site.store.layer('paths').columnNames).toEqual(['surface', 'plot']);
  });

  it('declares solids that are their own feature, and an assumption with its marker', () => {
    expect(site.manifest.solids).toEqual([{ layer: 'plots', base: 'ground', top: 'roof' }]);
    expect(site.manifest.assumptions?.[0]?.marker).toBe('roofAssumed');
    const plots = site.store.layer('plots');
    expect(Array.from(booleanColumn(plots, 'roofAssumed').values)).toEqual([1, 1, 0]);
    // B has a top equal to its base, C has no top: both are valid features.
    expect(Array.from(numberColumn(plots, 'roof').values)).toEqual([9, 2.5, Number.NaN]);
  });

  it('resolves a relation to a layer that comes later, and leaves an optional one missing', () => {
    const plot = numberColumn(site.store.layer('paths'), 'plot');
    expect(plot.values[0]).toBe(site.store.layer('plots').indexOf('B'));
    expect(plot.isPresent(1)).toBe(false);
  });

  it('has its own mask classes', () => {
    expect(site.terrain.maskClasses).toEqual([
      { value: 0, label: 'as published' },
      { value: 7, label: 'as published, under a plot' },
    ]);
    expect(Array.from(site.terrain.mask.values)).toEqual([0, 0, 7, 0, 7, 7]);
  });

  it('reads a multipolygon layer: polygons under one identity, each with its own holes', () => {
    expect(site.manifest.layers[2]?.geometry).toBe('multipolygon');
    const estates = site.store.layer('estates');
    expect(estates.count).toBe(2);
    expect(estates.columnNames).toEqual(['owner']);
    // "north" is a square with a hole, and a triangle: two polygons, three rings.
    const north = estates.geometryAt(estates.indexOf('north'));
    expect(north.kind).toBe('multipolygon');
    expect(north.polygonCount).toBe(2);
    expect(north.partCount).toBe(3);
    expect(north.pointCount).toBe(14);
    expect([0, 1, 2].map((i) => north.polygonStart(i))).toEqual([0, 2, 3]);
    expect(polygonsOf(north).map((rings) => rings.map((ring) => ring.length / 2))).toEqual([[5, 5], [4]]);
    expect(Array.from(north.part(1).subarray(0, 4))).toEqual([500012, 4000012, 500012, 4000016]);
    expect(Array.from(north.part(2))).toEqual([500022, 4000002, 500028, 4000002, 500025, 4000008, 500022, 4000002]);
    // "west" is one square: a multipolygon layer also holds its single polygons.
    const west = estates.geometryAt(estates.indexOf('west'));
    expect(west.polygonCount).toBe(1);
    expect(west.partCount).toBe(1);
    expect([0, 1].map((i) => west.polygonStart(i))).toEqual([0, 1]);
    expect(categoryColumn(estates, 'owner').valueAt(estates.indexOf('west'))).toBe(null);
  });

  it('gives every geometry a polygon count: one for a polygon, none for lines', () => {
    expect(site.store.layer('plots').geometryAt(0).polygonCount).toBe(1);
    expect(site.store.layer('paths').geometryAt(0).polygonCount).toBe(0);
  });

  it('accepts an unknown vertical datum, and says so', () => {
    expect(site.frame.verticalDatum).toBe(null);
    expect(site.frame.toLocal(500025, 4000015, 2)).toEqual({ x: 10, y: 2, z: -5 });
    expect(() => requireVerticalDatum(site.frame, 'a flood depth')).toThrow(/vertical datum/);
  });
});

// --- 2. validation -------------------------------------------------------------------

describe('validation: each failure names the field', () => {
  const good = readPackage(SYNTHETIC);
  const other = readPackage(OTHER);

  /* eslint-disable @typescript-eslint/no-explicit-any */
  type Change = (json: any) => void;
  const changed = (text: string, change: Change): string => {
    const json = JSON.parse(text);
    change(json);
    return JSON.stringify(json);
  };
  const withManifest = (change: Change, files = good) => () =>
    parseSitePackage({ ...files, manifest: changed(files.manifest, change) });
  const withLayer = (file: string, change: Change, files = good) => () =>
    parseSitePackage({ ...files, layers: { ...files.layers, [file]: changed(files.layers[file] as string, change) } });

  function fieldOf(run: () => unknown): string {
    try {
      run();
    } catch (error) {
      if (error instanceof SitePackageError) return error.field;
      throw error;
    }
    throw new Error('expected a SitePackageError, and nothing was thrown');
  }

  it('the unchanged packages load', () => {
    expect(() => parseSitePackage(good)).not.toThrow();
    expect(() => parseSitePackage(other)).not.toThrow();
  });

  it('package version, and a version 0 package says it must be rebuilt', () => {
    expect(fieldOf(withManifest((m) => (m.packageVersion = 2)))).toBe('site.json: packageVersion');
    expect(withManifest((m) => (m.packageVersion = 0))).toThrow(/version 1 only. A version 0 package must be rebuilt/);
    expect(fieldOf(withLayer('roads.json', (l) => (l.packageVersion = 0)))).toBe('roads.json: packageVersion');
  });

  it('required manifest fields, each one', () => {
    const cases: [Change, string][] = [
      [(m) => delete m.siteId, 'site.json: siteId'],
      [(m) => delete m.frame, 'site.json: frame'],
      [(m) => delete m.frame.horizontalCrs, 'site.json: frame.horizontalCrs'],
      [(m) => delete m.frame.verticalDatum, 'site.json: frame.verticalDatum'],
      [(m) => delete m.frame.origin.h, 'site.json: frame.origin.h'],
      [(m) => delete m.frame.bbox.maxN, 'site.json: frame.bbox.maxN'],
      [(m) => delete m.terrain.file, 'site.json: terrain.file'],
      [(m) => delete m.terrain.maskFile, 'site.json: terrain.maskFile'],
      [(m) => delete m.terrain.cellSize, 'site.json: terrain.cellSize'],
      [(m) => delete m.terrain.nx, 'site.json: terrain.nx'],
      [(m) => delete m.terrain.source, 'site.json: terrain.source'],
      [(m) => delete m.terrain.fill.method, 'site.json: terrain.fill.method'],
      [(m) => delete m.terrain.maskClasses, 'site.json: terrain.maskClasses'],
      [(m) => delete m.layers, 'site.json: layers'],
      [(m) => delete m.layers[0].name, 'site.json: layers[0].name'],
      [(m) => delete m.layers[0].file, 'site.json: layers[0].file'],
      [(m) => delete m.layers[1].geometry, 'site.json: layers[1].geometry'],
      [(m) => delete m.layers[1].count, 'site.json: layers[1].count'],
      [(m) => delete m.layers[2].identity, 'site.json: layers[2].identity'],
      [(m) => delete m.layers[2].identity.source, 'site.json: layers[2].identity.source'],
      [(m) => delete m.layers[2].columns, 'site.json: layers[2].columns'],
      [(m) => delete m.layers[0].columns[3].kind, 'site.json: layers[0].columns[3].kind'],
      [(m) => delete m.layers[1].relations[0].to, 'site.json: layers[1].relations[0].to'],
      [(m) => delete m.solids, 'site.json: solids'],
      [(m) => delete m.solids[0].layer, 'site.json: solids[0].layer'],
      [(m) => delete m.solids[0].top, 'site.json: solids[0].top'],
      [(m) => delete m.provenance.toolVersion, 'site.json: provenance.toolVersion'],
      [(m) => delete m.provenance.licensesRef, 'site.json: provenance.licensesRef'],
    ];
    for (const [change, field] of cases) expect(fieldOf(withManifest(change))).toBe(field);
  });

  it('a manifest without relations or assumptions is valid', () => {
    expect(withManifest((m) => delete m.assumptions)).not.toThrow();
    expect(withManifest((m) => delete m.assumptions, other)).not.toThrow();
    expect(withManifest((m) => (m.solids = []))).not.toThrow();
  });

  it('names, kinds and files of the declarations', () => {
    const cases: [Change, string][] = [
      [(m) => (m.frame.units = 'foot'), 'site.json: frame.units'],
      [(m) => (m.terrain.cellSize = 0), 'site.json: terrain.cellSize'],
      [(m) => (m.terrain.file = '../terrain.f32'), 'site.json: terrain.file'],
      [(m) => (m.layers[0].name = '1st'), 'site.json: layers[0].name'],
      [(m) => (m.layers[1].name = 'buildings'), 'site.json: layers[1].name'],
      [(m) => (m.layers[0].file = 'a/b.json'), 'site.json: layers[0].file'],
      [(m) => (m.layers[2].file = 'buildings.json'), 'site.json: layers[2].file'],
      [(m) => (m.layers[2].file = 'site.json'), 'site.json: layers[2].file'],
      [(m) => (m.layers[2].file = 'terrain.f32'), 'site.json: layers[2].file'],
      [(m) => (m.layers[0].geometry = 'points'), 'site.json: layers[0].geometry'],
      [(m) => (m.layers[0].geometry = 'collection'), 'site.json: layers[0].geometry'],
      [(m) => (m.layers[0].count = -1), 'site.json: layers[0].count'],
      [(m) => (m.layers[0].columns[0].kind = 'text'), 'site.json: layers[0].columns[0].kind'],
      [(m) => (m.layers[0].columns[1].name = 'hGround'), 'site.json: layers[0].columns[1].name'],
      [(m) => (m.layers[0].columns[1].name = 'h-roof'), 'site.json: layers[0].columns[1].name'],
      [(m) => (m.layers[1].relations[0].name = 'hTop'), 'site.json: layers[1].relations[0].name'],
      [(m) => (m.layers[1].relations[0].to = 'nowhere'), 'site.json: layers[1].relations[0].to'],
      [(m) => (m.layers[1].relations[0].optional = 'no'), 'site.json: layers[1].relations[0].optional'],
    ];
    for (const [change, field] of cases) expect(fieldOf(withManifest(change))).toBe(field);
  });

  it('solids: a polygon layer, two number columns, a relation that is not optional', () => {
    const cases: [Change, string][] = [
      [(m) => (m.solids[0].layer = 'nowhere'), 'site.json: solids[0].layer'],
      [(m) => (m.solids[0].layer = 'roads'), 'site.json: solids[0].layer'],
      [(m) => m.solids.push({ ...m.solids[0] }), 'site.json: solids[1].layer'],
      [(m) => (m.solids[0].base = 'nothing'), 'site.json: solids[0].base'],
      [(m) => (m.solids[0].top = 'building'), 'site.json: solids[0].top'],
      [(m) => (m.solids[0].feature = 'owner'), 'site.json: solids[0].feature'],
      [(m) => (m.layers[1].relations[0].optional = true), 'site.json: solids[0].feature'],
    ];
    for (const [change, field] of cases) expect(fieldOf(withManifest(change))).toBe(field);
    expect(fieldOf(withManifest((m) => (m.solids[0].top = 'use'), other))).toBe('site.json: solids[0].top');
    // A solids layer must be `polygon`: a multipolygon layer is never drawn as solids (ADR-009).
    expect(fieldOf(withManifest((m) => (m.layers[1].geometry = 'multipolygon'), other))).toBe('site.json: solids[0].layer');
  });

  it('assumptions: a layer, its columns, and a boolean marker', () => {
    const cases: [Change, string][] = [
      [(m) => (m.assumptions[0].layer = 'nowhere'), 'site.json: assumptions[0].layer'],
      [(m) => (m.assumptions[0].columns = []), 'site.json: assumptions[0].columns'],
      [(m) => (m.assumptions[0].columns = ['height']), 'site.json: assumptions[0].columns[0]'],
      [(m) => (m.assumptions[0].marker = 'floors'), 'site.json: assumptions[0].marker'],
      [(m) => delete m.assumptions[0].rule, 'site.json: assumptions[0].rule'],
      [(m) => delete m.assumptions[0].parameters, 'site.json: assumptions[0].parameters'],
    ];
    for (const [change, field] of cases) expect(fieldOf(withManifest(change, other))).toBe(field);
  });

  it('mask classes: class 0 listed, values unique and in a byte, and every cell declared', () => {
    expect(fieldOf(withManifest((m) => m.terrain.maskClasses.shift()))).toBe('site.json: terrain.maskClasses');
    expect(fieldOf(withManifest((m) => (m.terrain.maskClasses[1].value = 2)))).toBe(
      'site.json: terrain.maskClasses[2].value',
    );
    expect(fieldOf(withManifest((m) => (m.terrain.maskClasses[2].value = 256)))).toBe(
      'site.json: terrain.maskClasses[2].value',
    );
    expect(fieldOf(withManifest((m) => (m.terrain.maskClasses[1].label = '')))).toBe(
      'site.json: terrain.maskClasses[1].label',
    );
    // The mask holds class 2; a manifest that does not declare it is refused.
    expect(withManifest((m) => m.terrain.maskClasses.pop())).toThrow(
      /terrain-mask\.u8: holds 2 at cell \(row 1, column 3\); the manifest declares the classes 0, 1/,
    );
    const mask = new Uint8Array(good.terrainMask.slice(0));
    mask[5] = 9;
    expect(() => parseSitePackage({ ...good, terrainMask: mask.buffer })).toThrow(/holds 9 at cell \(row 1, column 1\)/);
  });

  it('raster byte lengths against nx * ny, and every terrain value finite', () => {
    expect(fieldOf(() => parseSitePackage({ ...good, terrain: good.terrain.slice(4) }))).toBe('terrain.f32');
    expect(fieldOf(() => parseSitePackage({ ...good, terrainMask: good.terrainMask.slice(1) }))).toBe('terrain-mask.u8');
    expect(fieldOf(withManifest((m) => (m.terrain.nx = 5)))).toBe('terrain.f32');
    const heights = new Float32Array(good.terrain.slice(0));
    heights[6] = Number.NaN;
    expect(() => parseSitePackage({ ...good, terrain: heights.buffer })).toThrow(/NaN at cell \(row 1, column 2\)/);
  });

  it('a layer file against its declaration: name, CRS, counts', () => {
    expect(fieldOf(withLayer('roads.json', (l) => (l.layer = 'streets')))).toBe('roads.json: layer');
    expect(fieldOf(withLayer('roads.json', (l) => (l.crs = 'EPSG:4326')))).toBe('roads.json: crs');
    expect(fieldOf(withLayer('roads.json', (l) => (l.count = 2)))).toBe('roads.json: count');
    expect(fieldOf(withManifest((m) => (m.layers[1].count = 4)))).toBe('site.json: layer "building_parts": count');
    expect(fieldOf(() => parseSitePackage({ ...good, layers: { 'buildings.json': good.layers['buildings.json'] as string } }))).toBe(
      'building_parts.json',
    );
  });

  it('a feature has exactly its keys, its declared columns and its declared relations', () => {
    const parts = 'building_parts.json';
    expect(fieldOf(withLayer(parts, (l) => delete l.features[0].id))).toBe(`${parts}: features[0]`);
    expect(fieldOf(withLayer(parts, (l) => (l.features[0].colour = 'red')))).toBe(`${parts}: features[0]`);
    expect(fieldOf(withLayer(parts, (l) => delete l.features[1].refs))).toBe(`${parts}: features[1]`);
    expect(fieldOf(withLayer('roads.json', (l) => (l.features[0].refs = {})))).toBe('roads.json: features[0]');
    expect(fieldOf(withLayer(parts, (l) => (l.features[0].id = '')))).toBe(`${parts}: features[0].id`);
    expect(fieldOf(withLayer(parts, (l) => (l.features[2].id = 'T.002-0')))).toBe(`${parts}: features[2].id`);
    expect(fieldOf(withLayer(parts, (l) => delete l.features[0].values.hTop))).toBe(`${parts}: features[0].values`);
    expect(withLayer(parts, (l) => (l.features[0].values.height = 3))).toThrow(/not declared: height/);
    expect(fieldOf(withLayer(parts, (l) => (l.features[0].refs.owner = 'T.001')))).toBe(`${parts}: features[0].refs`);
  });

  it('values of the declared kinds', () => {
    const b = 'buildings.json';
    const cases: [Change, string][] = [
      [(l) => (l.features[0].values.hGround = '10.5'), `${b}: features[0].values.hGround`],
      [(l) => (l.features[0].values.hGround = true), `${b}: features[0].values.hGround`],
      [(l) => (l.features[1].values.status = 3), `${b}: features[1].values.status`],
      [(l) => (l.features[1].values.crossesBoxEdge = null), `${b}: features[1].values.crossesBoxEdge`],
      [(l) => (l.features[1].values.crossesBoxEdge = 1), `${b}: features[1].values.crossesBoxEdge`],
    ];
    for (const [change, field] of cases) expect(fieldOf(withLayer(b, change))).toBe(field);
    // null is a missing number or a missing category, never a missing boolean.
    expect(withLayer(b, (l) => (l.features[0].values.hGround = null))).not.toThrow();
    expect(withLayer(b, (l) => (l.features[0].values.status = null))).not.toThrow();
  });

  it('a reference that does not resolve rejects the package, naming the feature', () => {
    const parts = 'building_parts.json';
    expect(withLayer(parts, (l) => (l.features[1].refs.building = 'T.404'))).toThrow(
      /building_parts\.json: features\[1\]\.refs\.building: feature "T\.002-0" of layer "building_parts" points to "T\.404", which is not in layer "buildings"/,
    );
    expect(withLayer(parts, (l) => (l.features[0].refs.building = null))).toThrow(/is null for feature "T\.001-0", and the relation is not optional/);
    expect(fieldOf(withLayer(parts, (l) => (l.features[0].refs.building = 7)))).toBe(`${parts}: features[0].refs.building`);
    // On an optional relation null is allowed, and an unknown identity is still an error.
    expect(fieldOf(withLayer('paths.json', (l) => (l.features[0].refs.plot = 'Z'), other))).toBe(
      'paths.json: features[0].refs.plot',
    );
  });

  it('geometry that is not what the format describes', () => {
    const b = 'buildings.json';
    expect(fieldOf(withLayer(b, (l) => (l.features[0].geometry = [])))).toBe(`${b}: features[0].geometry`);
    expect(fieldOf(withLayer(b, (l) => l.features[0].geometry[0].pop()))).toBe(`${b}: features[0].geometry[0]`);
    expect(fieldOf(withLayer(b, (l) => (l.features[0].geometry[0][0] = [992, 1993])))).toBe(`${b}: features[0].geometry[0]`);
    expect(fieldOf(withLayer(b, (l) => (l.features[0].geometry[0][1] = [996, 'x'])))).toBe(`${b}: features[0].geometry[0][1]`);
    expect(fieldOf(withLayer(b, (l) => (l.features[0].geometry[0][1] = [996, 1992, 3])))).toBe(`${b}: features[0].geometry[0][1]`);
    expect(fieldOf(withLayer('roads.json', (l) => (l.features[0].geometry[1] = [[1, 2]])))).toBe(
      'roads.json: features[0].geometry[1]',
    );
  });

  it('geometry of a multipolygon layer: polygons, then rings, then points', () => {
    const e = 'estates.json';
    const estate = (change: Change) => withLayer(e, change, other);
    expect(fieldOf(estate((l) => (l.features[0].geometry = [])))).toBe(`${e}: features[0].geometry`);
    expect(fieldOf(estate((l) => (l.features[0].geometry[1] = [])))).toBe(`${e}: features[0].geometry[1]`);
    expect(fieldOf(estate((l) => l.features[0].geometry[0][1].pop()))).toBe(`${e}: features[0].geometry[0][1]`);
    expect(fieldOf(estate((l) => l.features[0].geometry[1][0].splice(1, 1)))).toBe(`${e}: features[0].geometry[1][0]`);
    expect(fieldOf(estate((l) => (l.features[1].geometry[0][0][2] = [500005, 'x'])))).toBe(`${e}: features[1].geometry[0][0][2]`);
    // The rings of a polygon written where a list of polygons is expected: one level short.
    expect(fieldOf(estate((l) => (l.features[1].geometry = l.features[1].geometry[0])))).toBe(`${e}: features[1].geometry[0][0]`);
    // A polygon layer file read as a multipolygon layer is refused the same way.
    expect(fieldOf(withManifest((m) => (m.layers[0].geometry = 'multipolygon')))).toBe('buildings.json: features[0].geometry[0][0]');
    // And a multipolygon file read as a polygon layer: a polygon where a ring is expected.
    expect(fieldOf(withManifest((m) => (m.layers[2].geometry = 'polygon'), other))).toBe(`${e}: features[0].geometry[0]`);
  });

  it('text that is not JSON', () => {
    expect(fieldOf(() => parseSitePackage({ ...good, manifest: '{' }))).toBe('site.json');
    expect(fieldOf(() => parseSitePackage({ ...good, layers: { ...good.layers, 'roads.json': 'not json' } }))).toBe('roads.json');
  });
});

// --- 3. loadSite ---------------------------------------------------------------------

describe('loadSite', () => {
  const files = readPackage(SYNTHETIC);
  const served: Record<string, string | ArrayBuffer> = {
    'site.json': files.manifest,
    ...files.layers,
    'terrain.f32': files.terrain,
    'terrain-mask.u8': files.terrainMask,
  };
  const requests: { url: string; cache: RequestCache | undefined }[] = [];
  const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    requests.push({ url, cache: init?.cache });
    const body = served[url.replace('https://example.test/site/', '')];
    return body === undefined ? new Response('not found', { status: 404 }) : new Response(body);
  }) as typeof fetch;

  it('fetches the manifest first, then every file it names, and reads the package', async () => {
    requests.length = 0;
    const loaded = await loadSite('https://example.test/site', { fetch: fakeFetch, cache: 'no-store' });
    expect(requests[0]?.url).toBe('https://example.test/site/site.json');
    expect(requests.map((request) => request.url.split('/').pop()).sort()).toEqual([
      'building_parts.json',
      'buildings.json',
      'roads.json',
      'site.json',
      'terrain-mask.u8',
      'terrain.f32',
    ]);
    expect(requests.every((request) => request.cache === 'no-store')).toBe(true);
    expect(loaded.site.manifest.siteId).toBe('synthetic');
    expect(loaded.site.store.layer('buildings').count).toBe(2);
    expect(loaded.site.terrain.heights.values.length).toBe(16);
    const layerBytes = Object.values(files.layers).reduce((sum, text) => sum + text.length, 0);
    expect(loaded.bytes).toBe(files.manifest.length + layerBytes + 64 + 16);
  });

  it('reports the time of each stage', async () => {
    const { timings } = await loadSite('https://example.test/site/', { fetch: fakeFetch });
    for (const value of [timings.fetchMs, timings.parseMs, timings.buildMs, timings.totalMs]) {
      expect(Number.isFinite(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(0);
    }
    expect(timings.fetchMs + timings.parseMs + timings.buildMs).toBeCloseTo(timings.totalMs, 6);
    expect(timings.longestBlockMs).toBeGreaterThan(0);
    expect(timings.longestBlockMs).toBeLessThanOrEqual(timings.parseMs + timings.buildMs);
  });

  it('names the file that could not be fetched', async () => {
    await expect(loadSite('https://example.test/elsewhere', { fetch: fakeFetch })).rejects.toThrow(
      /site package: site\.json: could not be fetched from https:\/\/example\.test\/elsewhere\/site\.json: HTTP 404/,
    );
  });
});

// --- 4. the real package -------------------------------------------------------------

// The package is not committed. It is built by `tools/build_site.py`. Without it
// this block is reported as skipped. The package is read in beforeAll, which does
// not run for a skipped block.
describe.skipIf(!existsSync(new URL('site.json', REAL)))('the real package, data/processed/valkenburg-pilot', () => {
  let site: Site;
  let buildings: Layer;
  let parts: Layer;
  let roads: Layer;
  let buildingIndex: Float64Array;

  beforeAll(() => {
    site = parseSitePackage(readPackage(REAL));
    buildings = site.store.layer('buildings');
    parts = site.store.layer('building_parts');
    roads = site.store.layer('roads');
    buildingIndex = numberColumn(parts, 'building').values;
  });

  /** The rows of the parts of one building, found through the relation's column. */
  function partsOf(id: string): number[] {
    const index = buildings.indexOf(id);
    return Array.from(buildingIndex.keys()).filter((row) => buildingIndex[row] === index);
  }

  it('is the pilot site in its frame', () => {
    expect(site.manifest.siteId).toBe('valkenburg-pilot');
    expect(site.frame.horizontalCrs).toBe('EPSG:28992');
    expect(site.frame.verticalDatum).toBe('EPSG:5709');
    expect(site.frame.origin).toEqual({ e: 186300, n: 319500, h: 0 });
    expect(site.frame.bbox).toEqual({ minE: 185800, minN: 319000, maxE: 186800, maxN: 320000 });
  });

  it('declares three layers, one relation and one solids entry', () => {
    expect(site.store.layerNames).toEqual(['buildings', 'building_parts', 'roads']);
    expect(site.manifest.layers[1]?.relations).toHaveLength(1);
    expect(site.manifest.solids).toEqual([{ layer: 'building_parts', base: 'hBase', top: 'hTop', feature: 'building' }]);
    expect(site.manifest.assumptions).toEqual([]);
  });

  it('has the counts 1488, 1492 and 625', () => {
    expect(buildings.count).toBe(1488);
    expect(parts.count).toBe(1492);
    expect(roads.count).toBe(625);
  });

  it('resolves every part to a building', () => {
    let unresolved = 0;
    for (let row = 0; row < parts.count; row += 1) {
      const index = buildingIndex[row] as number;
      const resolves =
        Number.isInteger(index) &&
        index >= 0 &&
        index < buildings.count &&
        // The source names a part after its building: "<identificatie>-<n>".
        parts.idAt(row).startsWith(`${buildings.idAt(index)}-`);
      if (!resolves) unresolved += 1;
    }
    expect(unresolved).toBe(0);
    // Every building has at least one part.
    expect(new Set(buildingIndex).size).toBe(1488);
  });

  it('knows building NL.IMBAG.Pand.0994100002010693: one part, published values to the millimetre', () => {
    const id = 'NL.IMBAG.Pand.0994100002010693';
    const row = buildings.indexOf(id);
    expect(row).toBeGreaterThanOrEqual(0);
    expect(buildings.idAt(row)).toBe(id);
    expect(numberColumn(buildings, 'hGround').values[row]).toBe(67.905);
    expect(numberColumn(buildings, 'hRoof70p').values[row]).toBe(71.826);
    expect(numberColumn(buildings, 'hRoofMin').values[row]).toBe(71.718);
    expect(numberColumn(buildings, 'hRoofMax').values[row]).toBe(74.259);
    expect(numberColumn(buildings, 'constructionYear').values[row]).toBe(1979);
    expect(categoryColumn(buildings, 'pointCloudSource').valueAt(row)).toBe('ahn5');
    expect(booleanColumn(buildings, 'crossesBoxEdge').values[row]).toBe(0);
    const outline = buildings.geometryAt(row);
    expect(outline.partCount).toBe(1);
    expect(outline.pointCount).toBe(29);
    expect([outline.coords[0], outline.coords[1]]).toEqual([186094.772, 319603.259]);

    const own = partsOf(id);
    expect(own.map((p) => parts.idAt(p))).toEqual([`${id}-0`]);
    const footprint = parts.geometryAt(own[0] as number);
    expect([footprint.coords[0], footprint.coords[1]]).toEqual([186087.322, 319574.747]);
    expect(numberColumn(parts, 'hBase').values[own[0] as number]).toBe(67.904);
    expect(numberColumn(parts, 'hTop').values[own[0] as number]).toBe(71.824);
  });

  it('knows building NL.IMBAG.Pand.0994100002043517: three parts with their own tops', () => {
    const id = 'NL.IMBAG.Pand.0994100002043517';
    const row = buildings.indexOf(id);
    expect(numberColumn(buildings, 'hGround').values[row]).toBe(74.394);
    expect(numberColumn(buildings, 'hRoof70p').values[row]).toBe(85.809);
    const own = partsOf(id);
    expect(own.map((p) => parts.idAt(p))).toEqual([`${id}-0`, `${id}-1`, `${id}-2`]);
    expect(own.map((p) => numberColumn(parts, 'hBase').values[p])).toEqual([74.393, 74.393, 74.393]);
    expect(own.map((p) => numberColumn(parts, 'hTop').values[p])).toEqual([85.58, 78.913, 85.844]);
    expect(own.map((p) => buildings.idAt(buildingIndex[p] as number))).toEqual([id, id, id]);
  });

  it('knows building NL.IMBAG.Pand.0994100002018502: defective roof values are missing', () => {
    const id = 'NL.IMBAG.Pand.0994100002018502';
    const row = buildings.indexOf(id);
    expect(numberColumn(buildings, 'hGround').values[row]).toBe(85.589);
    for (const name of ['hRoof70p', 'hRoofMin', 'hRoofMax']) {
      expect(numberColumn(buildings, name).isPresent(row)).toBe(false);
    }
    // It is still a sane solid, from its part.
    const own = partsOf(id);
    expect(own).toHaveLength(1);
    expect(numberColumn(parts, 'hBase').values[own[0] as number]).toBe(85.588);
    expect(numberColumn(parts, 'hTop').values[own[0] as number]).toBe(89.284);
  });

  it('has missing roof values for exactly the four buildings the manifest lists', () => {
    const roofMax = numberColumn(buildings, 'hRoofMax');
    const missing: string[] = [];
    for (let row = 0; row < buildings.count; row += 1) {
      if (!roofMax.isPresent(row)) missing.push(buildings.idAt(row));
    }
    const defects = (site.manifest.layers[0] as unknown as { sourceDefects: { identities: string[] } }).sourceDefects;
    expect(missing).toEqual(defects.identities);
    expect(missing).toHaveLength(4);
  });

  it('has the terrain of 2000 by 2000 cells, with three declared mask classes and their counts', () => {
    const { heights, mask, maskClasses } = site.terrain;
    expect(heights.grid).toEqual({ westE: 185800, northN: 320000, cellSize: 0.5, nx: 2000, ny: 2000 });
    expect(heights.values.length).toBe(4_000_000);
    expect(mask.values.length).toBe(4_000_000);
    expect(maskClasses.map((maskClass) => maskClass.value)).toEqual([0, 1, 2]);
    expect(maskClasses[0]?.label).toBe('measured');
    const counts = [0, 0, 0];
    for (const value of mask.values) counts[value] = (counts[value] as number) + 1;
    expect(counts).toEqual([2815582, 784721, 399697]);
  });

  it('has 625 roads in 627 pieces, two of them in more than one piece', () => {
    let pieces = 0;
    let split = 0;
    for (let row = 0; row < roads.count; row += 1) {
      const count = roads.geometryAt(row).partCount;
      pieces += count;
      if (count > 1) split += 1;
    }
    expect(pieces).toBe(627);
    expect(split).toBe(2);
  });
});

// --- the optional globe of ADR-013 ----------------------------------------------------

describe('the globe (ADR-013): optional, checked when it is there', () => {
  const text = readText(SYNTHETIC, 'site.json');
  const withGlobe = (globe: unknown): string => JSON.stringify({ ...(JSON.parse(text) as object), globe });

  it('leaves it undefined in a package without it', () => {
    expect(parseManifest(text).globe).toBeUndefined();
  });

  it('gives it out as written', () => {
    const globe = { latitudeDeg: 50.5, longitudeDeg: 5.8, trueNorthGridBearingDeg: -0.35, at: { e: 1, n: 2 }, method: 'made up' };
    expect(parseManifest(withGlobe(globe)).globe).toEqual(globe);
  });

  it('refuses a latitude off the globe or a bearing that is not a convergence, naming the field', () => {
    expect(() => parseManifest(withGlobe({ latitudeDeg: 95, longitudeDeg: 0, trueNorthGridBearingDeg: 0, at: { e: 0, n: 0 } }))).toThrow(/globe\.latitudeDeg/);
    expect(() => parseManifest(withGlobe({ latitudeDeg: 0, longitudeDeg: 0, trueNorthGridBearingDeg: 120, at: { e: 0, n: 0 } }))).toThrow(/globe\.trueNorthGridBearingDeg/);
    expect(() => parseManifest(withGlobe({ latitudeDeg: 0, longitudeDeg: 0, trueNorthGridBearingDeg: 0 }))).toThrow(/globe\.at/);
  });

  it('is in both real packages, as the pipeline writes it', () => {
    for (const site of ['valkenburg-pilot', 'paiporta-pilot']) {
      const folder = new URL(`../../data/processed/${site}/`, import.meta.url);
      if (!existsSync(new URL('site.json', folder))) continue;
      const globe = parseManifest(readText(folder, 'site.json')).globe;
      expect(globe).toBeDefined();
      expect(Math.abs(globe?.trueNorthGridBearingDeg ?? 99)).toBeLessThan(3);
    }
  });
});
