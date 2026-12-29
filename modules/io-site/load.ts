// Fetching a site package over HTTP and reading it, with the time of each stage.
// The reading itself is in site.ts and is pure; this file only fetches and times.

import { parseScenario } from './scenario';
import type { ScenarioFile } from './scenario';
import type { SiteManifest } from './manifest';
import { SitePackageError } from './errors';
import { MANIFEST_FILE, parseManifest } from './manifest';
import { networkFileOf, parseNetwork } from './network';
import type { SiteNetwork } from './network';
import { assembleSite, decodeSitePackage } from './site';
import type { Site } from './site';

export interface LoadTimings {
  /** Requests and reading the bodies of every file, including text decoding. */
  readonly fetchMs: number;
  /** JSON.parse of the manifest and the layer files, and validation of every file. */
  readonly parseMs: number;
  /** Building the frame, the store and the terrain fields. */
  readonly buildMs: number;
  /** From the first request to the finished site. */
  readonly totalMs: number;
  /**
   * The longest stretch for which the loader holds the thread without yielding:
   * parsing and validating the files and building the store run back to
   * back, with no await between them.
   */
  readonly longestBlockMs: number;
}

export interface LoadedSite {
  readonly site: Site;
  /** The road network the manifest declares (ADR-014, part 1), or null when it declares none. */
  readonly network: SiteNetwork | null;
  readonly timings: LoadTimings;
  /** Bytes of every file, after any transport decoding. */
  readonly bytes: number;
}

export interface LoadOptions {
  /** The fetch to use. Defaults to the global one. */
  readonly fetch?: typeof fetch;
  /** The HTTP cache mode of every request, for example "no-store" for a cold load. */
  readonly cache?: RequestCache;
}

/**
 * Loads the site package under `baseUrl` (the folder that holds `site.json`).
 * The manifest is fetched first, because it names the other files; those are
 * fetched together.
 */
export async function loadSite(baseUrl: string, options: LoadOptions = {}): Promise<LoadedSite> {
  const fetchFile = options.fetch ?? fetch;
  const init: RequestInit = options.cache === undefined ? {} : { cache: options.cache };
  const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;

  async function request(file: string): Promise<Response> {
    const url = `${base}${file}`;
    let response: Response;
    try {
      response = await fetchFile(url, init);
    } catch (error) {
      throw new SitePackageError(file, `could not be fetched from ${url} (${String(error)})`);
    }
    if (!response.ok) {
      throw new SitePackageError(file, `could not be fetched from ${url}: HTTP ${response.status}`);
    }
    return response;
  }
  const bytes = async (file: string): Promise<ArrayBuffer> => (await request(file)).arrayBuffer();
  // Every file is read as bytes, so the byte count is exact. A JSON file is then
  // decoded as UTF-8; bytes that are not UTF-8 are an error, not replaced.
  let byteCount = 0;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const text = async (file: string): Promise<string> => {
    const body = await bytes(file);
    byteCount += body.byteLength;
    try {
      return decoder.decode(body);
    } catch {
      throw new SitePackageError(file, 'is not valid UTF-8');
    }
  };

  const start = performance.now();
  const manifestText = await text(MANIFEST_FILE);
  const manifestFetched = performance.now();

  const manifest = parseManifest(manifestText);
  const manifestParsed = performance.now();

  const networkFile = networkFileOf(manifest);
  const [layerTexts, terrain, terrainMask, networkText] = await Promise.all([
    Promise.all(manifest.layers.map((layer) => text(layer.file))),
    bytes(manifest.terrain.file),
    bytes(manifest.terrain.maskFile),
    networkFile === null ? Promise.resolve(null) : text(networkFile),
  ]);
  const bodiesFetched = performance.now();

  const layers: Record<string, string> = {};
  manifest.layers.forEach((layer, index) => {
    layers[layer.file] = layerTexts[index] as string;
  });
  const decoded = decodeSitePackage(manifest, { layers, terrain, terrainMask });
  const decodedAt = performance.now();

  const site = assembleSite(decoded);
  const network = networkText === null ? null : parseNetwork(networkText, manifest);
  if (network !== null) {
    // Every edge names a road of the network's layer, by its identity.
    const roads = site.store.layer(network.layer);
    const unknown = network.edges.find((edge) => roads.indexOf(edge.road) < 0);
    if (unknown !== undefined) throw new SitePackageError(networkFile as string, `an edge names road ${JSON.stringify(unknown.road)}, which is not in layer ${JSON.stringify(network.layer)}`);
  }
  const end = performance.now();

  return {
    site,
    network,
    timings: {
      fetchMs: manifestFetched - start + (bodiesFetched - manifestParsed),
      parseMs: manifestParsed - manifestFetched + (decodedAt - bodiesFetched),
      buildMs: end - decodedAt,
      totalMs: end - start,
      longestBlockMs: Math.max(manifestParsed - manifestFetched, end - bodiesFetched),
    },
    bytes: byteCount + terrain.byteLength + terrainMask.byteLength,
  };
}

/**
 * Fetches a scenario's file and reads it against the package it is for
 * (scenario.ts). It is refused when it was written against another package.
 */
export async function loadScenario(url: string, manifest: SiteManifest, options: LoadOptions = {}): Promise<ScenarioFile> {
  const fetchFile = options.fetch ?? fetch;
  let response: Response;
  try {
    response = await fetchFile(url);
  } catch (error) {
    throw new SitePackageError(url, `could not be fetched (${String(error)})`);
  }
  if (!response.ok) throw new SitePackageError(url, `could not be fetched: HTTP ${response.status}`);
  return parseScenario(await response.text(), manifest, url);
}
