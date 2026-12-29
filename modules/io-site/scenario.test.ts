// Tests of a scenario's file (ADR-012, section 2) on the synthetic package of
// testdata/, and of the transaction it makes in the store.

import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { packageInputsSha256, parseManifest, parseScenario, parseSitePackage } from './index';
import type { SitePackageFiles } from './index';

const SYNTHETIC = new URL('./testdata/synthetic/', import.meta.url);
const text = (file: string): string => readFileSync(new URL(file, SYNTHETIC), 'utf8');
const bytes = (file: string): ArrayBuffer => {
  const buffer = readFileSync(new URL(file, SYNTHETIC));
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
};
function files(): SitePackageFiles {
  const manifest = text('site.json');
  const names = parseManifest(manifest);
  const layers: Record<string, string> = {};
  for (const layer of names.layers) layers[layer.file] = text(layer.file);
  return { manifest, layers, terrain: bytes(names.terrain.file), terrainMask: bytes(names.terrain.maskFile) };
}

const site = parseSitePackage(files());
// The checksum of no input at all, as `sha256sum` gives it of an empty text.
const EMPTY = createHash('sha256').update('').digest('hex');

const scenario = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    scenarioVersion: 1,
    scenario: 'wall-1',
    package: { siteId: 'synthetic', inputsSha256: EMPTY },
    crs: 'LOCAL:synthetic',
    layers: [
      {
        name: 'barriers',
        geometry: 'lines',
        count: 1,
        identity: { source: 'the scenario' },
        columns: [{ name: 'height', kind: 'number', unit: 'm' }],
        features: [{ id: 'W1', values: { height: 1.2 }, geometry: [[[991, 2001], [999, 2001]]] }],
      },
    ],
    remove: [{ layer: 'buildings', ids: ['T.002'] }],
    barriers: [{ layer: 'barriers', height: 'height' }],
    ...over,
  });

describe("a scenario's file", () => {
  it('gives the checksum of a package by the lines of its inputs, as sha256sum would', async () => {
    expect(await packageInputsSha256(site.manifest)).toBe(EMPTY);
    const two = { ...site.manifest, provenance: { ...site.manifest.provenance, inputs: [{ path: 'a', sha256: '11' }, { path: 'b', sha256: '22' }] } };
    expect(await packageInputsSha256(two)).toBe(createHash('sha256').update('11  a\n22  b\n').digest('hex'));
  });

  it('reads its changes and its barriers, and the store takes them as one transaction', async () => {
    const read = await parseScenario(scenario(), site.manifest);
    expect(read.id).toBe('wall-1');
    expect(read.barriers).toEqual([{ layer: 'barriers', height: 'height' }]);
    expect(read.changes.map((change) => change.kind)).toEqual(['addLayer', 'removeFeatures']);
    const changes = site.store.transaction(read.id, read.changes);
    expect(changes.version).toBe(1);
    const view = site.store.view(read.id);
    expect(view.layer('barriers').idAt(0)).toBe('W1');
    expect(view.layer('barriers').geometryAt(0).coords).toEqual(Float64Array.of(991, 2001, 999, 2001));
    expect(view.layer('buildings').present(view.layer('buildings').indexOf('T.002'))).toBe(false);
  });

  it('is refused on another package, in another CRS, and with a barrier that is not a lines layer it adds', async () => {
    await expect(parseScenario(scenario({ package: { siteId: 'synthetic', inputsSha256: '00' } }), site.manifest)).rejects.toThrow(/written against another package/);
    await expect(parseScenario(scenario({ package: { siteId: 'elsewhere', inputsSha256: EMPTY } }), site.manifest)).rejects.toThrow(/for that site/);
    await expect(parseScenario(scenario({ crs: 'EPSG:4326' }), site.manifest)).rejects.toThrow(/frame CRS/);
    await expect(parseScenario(scenario({ barriers: [{ layer: 'roads', height: 'height' }] }), site.manifest)).rejects.toThrow(/lines layer the scenario adds/);
    await expect(parseScenario(scenario({ layers: [], remove: [], barriers: [] }), site.manifest)).rejects.toThrow(/holds no change/);
  });
});
