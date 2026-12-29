// Experiment 019: a site package read in Node with what the coupling needs:
// the store (with a scenario's transaction made in it, when one is given), the
// drawn solids of a view by declaration, as the solids module gives them to the
// viewer (`drawnSolids(view)`: a solid that is not drawn, or that the view
// removed, is left out), and the flood's domain on a view as the viewer makes
// it (apps/viewer/src/flood.ts). A test may name a site (hard rule 14).

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { blockMean } from '../../../kernel/frame/index';
import type { GridField } from '../../../kernel/frame/index';
import { numberColumn, polygonsOf } from '../../../kernel/store/index';
import type { StoreView } from '../../../kernel/store/index';
import { blockedCells, coarsenBlocked } from '../../../modules/flood/index';
import { parseManifest, parseScenario, parseSitePackage } from '../../../modules/io-site/index';
import type { ScenarioFile, Site } from '../../../modules/io-site/index';
import { barrierBed } from '../../../modules/query/index';
import type { SolidsOfView } from '../../../modules/query/index';
import { buildSolidsGeometry } from '../../../modules/solids/index';

export interface CouplingSite {
  readonly site: Site;
  readonly scenario: { readonly file: ScenarioFile; readonly view: StoreView } | null;
  /** The drawn solids present in a view, per declaration, with their features; and their solid identities. */
  solidsOf(view: StoreView): { readonly solids: SolidsOfView[]; readonly drawnIds: string[][] };
  /** The flood's domain on a view at a factor, as the viewer makes it. */
  domainOf(view: StoreView, factor: number): { readonly bed: GridField<Float32Array>; readonly blocked: Uint8Array; readonly raisedCells: number; readonly solids: SolidsOfView[] };
}

export async function loadCouplingSite(repo: string, siteId: string, scenarioPath: string | null): Promise<CouplingSite> {
  const root = resolve(repo, 'data', 'processed', siteId);
  const bytes = (file: string): ArrayBuffer => {
    const buffer = readFileSync(resolve(root, file));
    return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
  };
  const manifestText = readFileSync(resolve(root, 'site.json'), 'utf8');
  const manifest = parseManifest(manifestText);
  const site = parseSitePackage({
    manifest: manifestText,
    layers: Object.fromEntries(manifest.layers.map((layer) => [layer.file, readFileSync(resolve(root, layer.file), 'utf8')])),
    terrain: bytes(manifest.terrain.file),
    terrainMask: bytes(manifest.terrain.maskFile),
  });
  let scenario: CouplingSite['scenario'] = null;
  if (scenarioPath !== null) {
    const file = await parseScenario(readFileSync(resolve(repo, scenarioPath), 'utf8'), site.manifest, scenarioPath);
    site.store.transaction(file.id, file.changes);
    scenario = { file, view: site.store.view(file.id) };
  }
  // What the solids module leaves out, by declaration: computed once, from the base.
  const declarations = site.manifest.solids.map((declaration) => {
    const layer = site.store.layer(declaration.layer);
    const relation = (site.manifest.layers.find((candidate) => candidate.name === declaration.layer)?.relations ?? []).find((candidate) => candidate.name === declaration.feature);
    const geometry = buildSolidsGeometry(site.frame, layer, { base: declaration.base, top: declaration.top, ...(relation ? { feature: relation.name } : {}) });
    return {
      layer,
      featureLayer: relation ? relation.to : declaration.layer,
      featureOf: relation ? numberColumn(layer, relation.name).values : null,
      skipped: new Set(geometry.skippedSolids),
    };
  });
  const solidsOf = (view: StoreView) => {
    const solids: SolidsOfView[] = [];
    const drawnIds: string[][] = [];
    for (const { layer, featureLayer, featureOf, skipped } of declarations) {
      const solidsView = view.layer(layer.name);
      const featuresView = view.layer(featureLayer);
      const drawn: { rings: Float64Array[]; feature: number }[] = [];
      const ids: string[] = [];
      for (let solid = 0; solid < layer.count; solid += 1) {
        if (skipped.has(solid) || !solidsView.present(solid)) continue;
        const feature = featureOf === null ? solid : (featureOf[solid] as number);
        if (!featuresView.present(feature)) continue;
        ids.push(layer.idAt(solid));
        for (const rings of polygonsOf(layer.geometryAt(solid))) drawn.push({ rings, feature });
      }
      solids.push({ featureLayer, drawn });
      drawnIds.push(ids);
    }
    return { solids, drawnIds };
  };
  const domainOf = (view: StoreView, factor: number) => {
    const { solids } = solidsOf(view);
    const bed = blockMean(site.terrain.heights, factor);
    const fine = blockedCells(site.terrain.heights.grid, solids.flatMap((entry) => entry.drawn.map((drawn) => drawn.rings)));
    const { blocked } = coarsenBlocked(site.terrain.heights.grid, fine, factor);
    const barriers = view.scenario === null || scenario === null ? [] : scenario.file.barriers;
    const raised = barriers.length === 0 ? null : barrierBed(bed, blocked, view, barriers);
    return { bed: raised?.bed ?? bed, blocked, raisedCells: raised?.raisedCells ?? 0, solids };
  };
  return { site, scenario, solidsOf, domainOf };
}
