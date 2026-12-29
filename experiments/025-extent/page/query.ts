// Item 5: a clicked building's largest depth and arrival time, from
// `modules/query` as it is: its link from cells to features, and its table of
// results per feature from the flood's `reached` reading, made as the viewer's
// coupling makes them (apps/viewer/src/coupling.ts, composeCoupling and readNow).
// The reading is one read of the GPU at a click, not one in every frame.

import { buildLink, canonicalJson, readResults, runIdentity, sha256Hex } from '../../../modules/query/index';
import type { FeatureResult, Link, ResultTable, RunDescription } from '../../../modules/query/index';
import { packageInputsSha256 } from '../../../modules/io-site/index';
import type { Site } from '../../../modules/io-site/index';
import type { FloodInputs } from '../../../modules/flood/index';
import type { SharedFlood } from './flood';

export interface Query {
  readonly link: Link;
  readonly description: RunDescription;
  readonly identity: string;
  /** Reads the flood's fields now and makes the table of every feature. */
  read(): Promise<ResultTable>;
  /** A building's result in the last table. */
  resultOf(buildingId: string): FeatureResult | null;
  readonly table: ResultTable | null;
}

export async function createQuery(site: Site, shared: SharedFlood, inputs: FloodInputs, underWaterDepth: number): Promise<Query> {
  const arrivalDepth = inputs.arrivalDepth as number;
  const link = buildLink({ view: site.store.view(), packageGrid: site.terrain.heights.grid, factor: shared.factor, blocked: shared.blocked, solids: shared.solids });
  const description: RunDescription = {
    solver: 'gpu-webgl2',
    package: { siteId: site.manifest.siteId, inputsSha256: await packageInputsSha256(site.manifest) },
    inputsSha256: await sha256Hex(canonicalJson({ inputs, simulationFactor: shared.factor })),
    scenario: null,
    grid: link.grid,
    stabiliserDepth: inputs.stabiliserDepth,
    depthCap: inputs.depthCap,
    arrivalDepth,
  };
  const identity = await runIdentity(description);
  let table: ResultTable | null = null;
  return {
    link,
    description,
    identity,
    get table() {
      return table;
    },
    async read() {
      const reading = await shared.bracket(() => shared.flood.read('reached'));
      table = readResults(link, reading.value, { ...description, runId: reading.stamp.runId, identity, stamp: reading.stamp }, { underWaterDepth });
      return table;
    },
    resultOf(buildingId) {
      return table?.features.find((feature) => feature.layer === 'buildings' && feature.id === buildingId) ?? null;
    },
  };
}
