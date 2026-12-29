// The road network of a site package (ADR-014, part 1): the file the manifest's
// optional `network` entry names, built by the pipeline from a lines layer. A
// loader may ignore it; the package stays at version 1.
//
// It names no layer, no column and no class: the manifest says which layer the
// network is of, and every edge carries its own speed (km/h, or null where its
// road carries no vehicles), which the pipeline wrote from the site's own
// declaration.

import { SitePackageError, asArray, asInteger, asNumber, asObject, asString, parseJson } from './errors';
import type { SiteManifest } from './manifest';

export const NETWORK_SPEED_UNIT = 'km/h';

/** One edge: the stretch of one piece of a road between two nodes. Undirected. */
export interface SiteNetworkEdge {
  /** The identity of the road (a feature of the network's layer) it is part of. */
  readonly road: string;
  readonly from: number;
  readonly to: number;
  /** Metres, to the millimetre, as the file gives it. */
  readonly length: number;
  /** km/h, or null: the road carries no vehicles. */
  readonly speed: number | null;
  /** Its points in frame coordinates, E N E N ..., from the node `from` to the node `to`. */
  readonly points: Float64Array;
}

export interface SiteNetwork {
  /** The lines layer the network is built from. */
  readonly layer: string;
  /** Nodes in frame coordinates, E N E N ... */
  readonly nodes: Float64Array;
  readonly edges: readonly SiteNetworkEdge[];
}

/** The manifest's `network` entry, or null when the package has none. */
export function networkFileOf(manifest: SiteManifest): string | null {
  const entry = (manifest as unknown as Record<string, unknown>)['network'];
  if (entry === undefined) return null;
  const declared = asObject(entry, 'site.json: network');
  return asString(declared['file'], 'site.json: network.file');
}

/** Reads the network file against its manifest. Throws a SitePackageError naming the field at fault. */
export function parseNetwork(text: string, manifest: SiteManifest): SiteNetwork {
  const declared = asObject((manifest as unknown as Record<string, unknown>)['network'], 'site.json: network');
  const file = asString(declared['file'], 'site.json: network.file');
  const layer = asString(declared['layer'], 'site.json: network.layer');
  const declaredLayer = manifest.layers.find((entry) => entry.name === layer);
  if (declaredLayer === undefined || declaredLayer.geometry !== 'lines') {
    throw new SitePackageError('site.json: network.layer', `is ${JSON.stringify(layer)}, which is not a lines layer of the package`);
  }
  if (declared['speedUnit'] !== NETWORK_SPEED_UNIT) throw new SitePackageError('site.json: network.speedUnit', `must be ${NETWORK_SPEED_UNIT}`);
  const root = asObject(parseJson(text, file), file);
  if (root['network'] !== layer) throw new SitePackageError(`${file}: network`, `must be ${JSON.stringify(layer)}, the manifest's network.layer`);
  const nodeValues = asArray(root['nodes'], `${file}: nodes`);
  const nodes = new Float64Array(nodeValues.length * 2);
  nodeValues.forEach((value, index) => {
    const point = asArray(value, `${file}: nodes[${index}]`);
    if (point.length !== 2) throw new SitePackageError(`${file}: nodes[${index}]`, 'must be a pair [E, N]');
    nodes[index * 2] = asNumber(point[0], `${file}: nodes[${index}][0]`);
    nodes[index * 2 + 1] = asNumber(point[1], `${file}: nodes[${index}][1]`);
  });
  const edges = asArray(root['edges'], `${file}: edges`).map((value, index): SiteNetworkEdge => {
    const where = `${file}: edges[${index}]`;
    const edge = asObject(value, where);
    const from = asInteger(edge['from'], `${where}.from`, 0);
    const to = asInteger(edge['to'], `${where}.to`, 0);
    if (from >= nodeValues.length || to >= nodeValues.length) throw new SitePackageError(where, 'names a node the file does not have');
    const length = asNumber(edge['length'], `${where}.length`);
    if (!(length > 0)) throw new SitePackageError(`${where}.length`, 'must be above 0');
    const speed = edge['speed'] === null ? null : asNumber(edge['speed'], `${where}.speed`);
    if (speed !== null && !(speed > 0)) throw new SitePackageError(`${where}.speed`, 'must be above 0, or null');
    const geometry = asArray(edge['geometry'], `${where}.geometry`);
    if (geometry.length < 2) throw new SitePackageError(`${where}.geometry`, 'needs two points or more');
    const points = new Float64Array(geometry.length * 2);
    geometry.forEach((pointValue, p) => {
      const point = asArray(pointValue, `${where}.geometry[${p}]`);
      points[p * 2] = asNumber(point[0], `${where}.geometry[${p}][0]`);
      points[p * 2 + 1] = asNumber(point[1], `${where}.geometry[${p}][1]`);
    });
    const last = points.length - 2;
    if (points[0] !== nodes[from * 2] || points[1] !== nodes[from * 2 + 1] || points[last] !== nodes[to * 2] || points[last + 1] !== nodes[to * 2 + 1]) {
      throw new SitePackageError(where, 'does not begin at its node `from` and end at its node `to`');
    }
    return { road: asString(edge['road'], `${where}.road`), from, to, length, speed, points };
  });
  if (root['nodeCount'] !== nodeValues.length || root['edgeCount'] !== edges.length) {
    throw new SitePackageError(file, 'nodeCount and edgeCount must be the numbers of nodes and edges');
  }
  return { layer, nodes, edges };
}
