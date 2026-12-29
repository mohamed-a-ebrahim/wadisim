// Tests of the road network a package may declare (ADR-014, part 1): a made-up
// network read and refused where it is wrong, and the two real packages in
// data/processed/ (not committed), each when its folder exists.
//
// A test may name a site and its numbers (hard rule 14).

import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SitePackageError, networkFileOf, parseManifest, parseNetwork } from './index';
import type { SiteManifest } from './index';

const manifestWith = (network: unknown): SiteManifest =>
  ({
    layers: [{ name: 'ways', file: 'ways.json', geometry: 'lines', columns: [] }],
    ...(network === undefined ? {} : { network }),
  }) as unknown as SiteManifest;

const DECLARED = { file: 'network.json', layer: 'ways', speedUnit: 'km/h' };
const FILE = {
  network: 'ways',
  nodeCount: 3,
  edgeCount: 2,
  nodes: [
    [0, 0],
    [10, 0],
    [10, 5],
  ],
  edges: [
    { road: 'a', piece: 0, points: [0, 1], from: 0, to: 1, length: 10, speed: 30, geometry: [[0, 0], [10, 0]] },
    { road: 'b', piece: 0, points: [0, 2], from: 1, to: 2, length: 5, speed: null, geometry: [[10, 0], [10, 2], [10, 5]] },
  ],
};

describe('a made-up network', () => {
  it('is read with its nodes, edges, speeds and points', () => {
    const network = parseNetwork(JSON.stringify(FILE), manifestWith(DECLARED));
    expect(network.layer).toBe('ways');
    expect(Array.from(network.nodes)).toEqual([0, 0, 10, 0, 10, 5]);
    expect(network.edges.map((edge) => [edge.road, edge.from, edge.to, edge.length, edge.speed])).toEqual([
      ['a', 0, 1, 10, 30],
      ['b', 1, 2, 5, null],
    ]);
    expect(Array.from(network.edges[1]?.points ?? [])).toEqual([10, 0, 10, 2, 10, 5]);
  });

  it('is absent when the manifest declares none', () => {
    expect(networkFileOf(manifestWith(undefined))).toBeNull();
    expect(networkFileOf(manifestWith(DECLARED))).toBe('network.json');
  });

  it('is refused where it is wrong, naming the field', () => {
    const broken = (change: (file: typeof FILE) => unknown): (() => unknown) => () => parseNetwork(JSON.stringify(change(structuredClone(FILE))), manifestWith(DECLARED));
    expect(broken((file) => ({ ...file, network: 'roads' }))).toThrow(SitePackageError);
    expect(broken((file) => ({ ...file, edges: [{ ...file.edges[0], to: 7 }] }))).toThrow(/node the file does not have/);
    expect(broken((file) => ({ ...file, edges: [{ ...file.edges[0], geometry: [[0, 0], [9, 0]] }, file.edges[1]] }))).toThrow(/does not begin at its node/);
    expect(broken((file) => ({ ...file, edges: [{ ...file.edges[0], speed: 0 }, file.edges[1]] }))).toThrow(/speed/);
    expect(broken((file) => ({ ...file, nodeCount: 4 }))).toThrow(/nodeCount/);
    expect(() => parseNetwork(JSON.stringify(FILE), manifestWith({ ...DECLARED, layer: 'rivers' }))).toThrow(/not a lines layer/);
  });
});

for (const site of ['valkenburg-pilot', 'paiporta-pilot']) {
  const folder = new URL(`../../data/processed/${site}/`, import.meta.url);
  const present = existsSync(new URL('network.json', folder));
  describe.skipIf(!present)(`the network of ${site}`, () => {
    it('is read, every edge on a road of the layer and every speed of the declaration', () => {
      const manifest = parseManifest(readFileSync(new URL('site.json', folder), 'utf8'));
      const network = parseNetwork(readFileSync(new URL('network.json', folder), 'utf8'), manifest);
      const declared = (manifest as unknown as { network: { nodes: number; edges: number; edgesCarryingVehicles: number; vehicles: { speedKmhByValue: Record<string, number> } } }).network;
      expect(network.nodes.length / 2).toBe(declared.nodes);
      expect(network.edges.length).toBe(declared.edges);
      expect(network.edges.filter((edge) => edge.speed !== null).length).toBe(declared.edgesCarryingVehicles);
      const speeds = new Set(Object.values(declared.vehicles.speedKmhByValue));
      expect(network.edges.every((edge) => edge.speed === null || speeds.has(edge.speed))).toBe(true);
      const roads = new Set((JSON.parse(readFileSync(new URL('roads.json', folder), 'utf8')) as { features: { id: string }[] }).features.map((feature) => feature.id));
      expect(network.edges.every((edge) => roads.has(edge.road))).toBe(true);
    });
  });
}
