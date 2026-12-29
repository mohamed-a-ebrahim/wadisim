// A scenario's file (ADR-012, section 2, Accepted): a moment of a site, not
// part of its package (D-028), kept beside the site's data in
// `data/scenarios/<site-id>/<name>.json`. It records the package it was written
// against, and is refused on another. It holds the changes of step 4 (layers it
// adds, features of the base it removes) and the declaration of which of its
// layers hold barriers. An added layer is written in the package's own layer
// encoding, with its declaration beside it, and is read by the package's own
// layer reader: a scenario's layer is checked as a package's is.
//
// Nothing here names a layer, a column or a site.
//
//   {
//     "scenarioVersion": 1,
//     "scenario": "<name>",
//     "comment": "...",                                     optional
//     "package": { "siteId": "...", "inputsSha256": "..." },  packageInputsSha256 of the package
//     "crs": "<the frame's CRS>",
//     "layers": [ { "name", "geometry", "count", "identity", "columns", "features" } ],   optional
//     "remove": [ { "layer": "<a base layer>", "ids": [ ... ] } ],                     optional
//     "barriers": [ { "layer": "<an added lines layer>", "height": "<its number column>" } ]   optional
//   }

import type { Change, LayerInput } from '../../kernel/store/index';
import { SitePackageError, asArray, asInteger, asObject, asString, parseJson } from './errors';
import { decodeLayer } from './layers';
import type { ManifestColumn, ManifestLayer, SiteManifest } from './manifest';

export const SUPPORTED_SCENARIO_VERSION = 1;
const NAME = /^[A-Za-z][A-Za-z0-9_]*$/;
const SCENARIO_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** A scenario as read from its file: what the store's transaction and the flood's domain take. */
export interface ScenarioFile {
  readonly id: string;
  readonly comment: string | null;
  readonly package: { readonly siteId: string; readonly inputsSha256: string };
  readonly changes: readonly Change[];
  /** Which added layers hold barriers, and which of their number columns gives the height above the ground. */
  readonly barriers: readonly { readonly layer: string; readonly height: string }[];
  /** The declarations of the layers it adds, as a manifest's. */
  readonly layers: readonly ManifestLayer[];
}

/**
 * The checksum of a package's inputs: the SHA-256 of one line per input of its
 * provenance, in the manifest's order, each "<sha256>  <path>\n" (the form of
 * `sha256sum`), so that any language gives the same number.
 */
export async function packageInputsSha256(manifest: SiteManifest): Promise<string> {
  const text = manifest.provenance.inputs.map((input) => `${input.sha256}  ${input.path}\n`).join('');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Reads a scenario's file against the package it is for. Throws a SitePackageError naming the field at fault. */
export async function parseScenario(text: string, manifest: SiteManifest, file = 'scenario'): Promise<ScenarioFile> {
  const at = (path: string): string => `${file}: ${path}`;
  const root = asObject(parseJson(text, file), file);
  if (root['scenarioVersion'] !== SUPPORTED_SCENARIO_VERSION) {
    throw new SitePackageError(at('scenarioVersion'), `must be ${SUPPORTED_SCENARIO_VERSION}, and is ${JSON.stringify(root['scenarioVersion'])}`);
  }
  const id = asString(root['scenario'], at('scenario'));
  if (!SCENARIO_NAME.test(id)) throw new SitePackageError(at('scenario'), 'must be letters, digits, dots, hyphens and underscores, starting with a letter or a digit');
  const comment = root['comment'] === undefined ? null : asString(root['comment'], at('comment'));

  const written = asObject(root['package'], at('package'));
  const siteId = asString(written['siteId'], at('package.siteId'));
  const inputsSha256 = asString(written['inputsSha256'], at('package.inputsSha256'));
  if (siteId !== manifest.siteId) throw new SitePackageError(at('package.siteId'), `is ${JSON.stringify(siteId)}; the scenario is for that site, and this package is ${JSON.stringify(manifest.siteId)}`);
  const actual = await packageInputsSha256(manifest);
  if (inputsSha256 !== actual) {
    throw new SitePackageError(at('package.inputsSha256'), `is ${inputsSha256}; the scenario was written against another package of the site, whose inputs give ${actual}`);
  }
  const crs = asString(root['crs'], at('crs'));

  const changes: Change[] = [];
  const declarations: ManifestLayer[] = [];
  const baseNames = new Set(manifest.layers.map((layer) => layer.name));
  if (root['layers'] !== undefined) {
    asArray(root['layers'], at('layers')).forEach((value, index) => {
      const where = at(`layers[${index}]`);
      const entry = asObject(value, where);
      const name = asString(entry['name'], `${where}.name`);
      if (!NAME.test(name)) throw new SitePackageError(`${where}.name`, 'must be a letter, then letters, digits and underscores');
      if (baseNames.has(name) || declarations.some((declared) => declared.name === name)) throw new SitePackageError(`${where}.name`, `is ${JSON.stringify(name)}, which the package or the scenario already has`);
      const geometry = asString(entry['geometry'], `${where}.geometry`);
      if (geometry !== 'polygon' && geometry !== 'lines' && geometry !== 'multipolygon') throw new SitePackageError(`${where}.geometry`, 'must be polygon, lines or multipolygon');
      const count = asInteger(entry['count'], `${where}.count`, 0);
      const identity = asObject(entry['identity'], `${where}.identity`);
      const source = asString(identity['source'], `${where}.identity.source`);
      if (entry['relations'] !== undefined) throw new SitePackageError(`${where}.relations`, "a scenario's layer has no relations in step 4");
      const columns: ManifestColumn[] = asArray(entry['columns'], `${where}.columns`).map((columnValue, c) => {
        const column = asObject(columnValue, `${where}.columns[${c}]`);
        const columnName = asString(column['name'], `${where}.columns[${c}].name`);
        if (!NAME.test(columnName)) throw new SitePackageError(`${where}.columns[${c}].name`, 'must be a letter, then letters, digits and underscores');
        const kind = asString(column['kind'], `${where}.columns[${c}].kind`);
        if (kind !== 'number' && kind !== 'boolean' && kind !== 'category') throw new SitePackageError(`${where}.columns[${c}].kind`, 'must be number, boolean or category');
        return { name: columnName, kind, ...(typeof column['unit'] === 'string' ? { unit: column['unit'] } : {}) };
      });
      const declaration: ManifestLayer = { name, file: `${file} layers[${index}]`, geometry, count, identity: { source }, columns };
      // The package's own reader: the body is a layer file of the package's encoding.
      const decoded = decodeLayer(JSON.stringify({ layer: name, packageVersion: 1, crs, count: entry['count'], features: entry['features'] }), manifest, declaration);
      const layer: LayerInput = { name, ids: decoded.ids, columns: decoded.columns, geometry: decoded.geometry };
      declarations.push(declaration);
      changes.push({ kind: 'addLayer', layer });
    });
  }
  if (root['remove'] !== undefined) {
    asArray(root['remove'], at('remove')).forEach((value, index) => {
      const where = at(`remove[${index}]`);
      const entry = asObject(value, where);
      const layer = asString(entry['layer'], `${where}.layer`);
      const ids = asArray(entry['ids'], `${where}.ids`).map((idValue, k) => asString(idValue, `${where}.ids[${k}]`));
      changes.push({ kind: 'removeFeatures', layer, ids });
    });
  }
  const barriers: { layer: string; height: string }[] = [];
  if (root['barriers'] !== undefined) {
    asArray(root['barriers'], at('barriers')).forEach((value, index) => {
      const where = at(`barriers[${index}]`);
      const entry = asObject(value, where);
      const layer = asString(entry['layer'], `${where}.layer`);
      const height = asString(entry['height'], `${where}.height`);
      const declared = declarations.find((candidate) => candidate.name === layer);
      if (declared === undefined || declared.geometry !== 'lines') throw new SitePackageError(`${where}.layer`, `is ${JSON.stringify(layer)}; barriers are a lines layer the scenario adds`);
      if (declared.columns.find((column) => column.name === height)?.kind !== 'number') throw new SitePackageError(`${where}.height`, `is ${JSON.stringify(height)}; it must be a number column of layer ${JSON.stringify(layer)}`);
      barriers.push({ layer, height });
    });
  }
  if (changes.length === 0) throw new SitePackageError(file, 'holds no change: no layer to add and no feature to remove');
  return { id, comment, package: { siteId, inputsSha256 }, changes, barriers, layers: declarations };
}
