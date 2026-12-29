// modules/io-site: reads a site package (docs/ARCHITECTURE.md section 3,
// docs/adr/008-site-package-version-1.md) into a frame, a store and a terrain
// field. It depends on the kernel only, and it names no layer and no column: the
// package's manifest declares them.

export { SitePackageError } from './errors';

export type {
  ManifestAssumption,
  ManifestColumn,
  ManifestFrame,
  ManifestGlobe,
  ManifestLayer,
  ManifestMaskClass,
  ManifestProvenance,
  ManifestRelation,
  ManifestSolids,
  ManifestTerrain,
  SiteManifest,
} from './manifest';
export { MANIFEST_FILE, SUPPORTED_PACKAGE_VERSION, parseManifest } from './manifest';

export type { DecodedLayer } from './layers';

export type { DecodedSitePackage, Site, SitePackageBodies, SitePackageFiles, SiteTerrain } from './site';
export { assembleSite, decodeSitePackage, parseSitePackage } from './site';

export type { LoadOptions, LoadTimings, LoadedSite } from './load';
export { loadScenario, loadSite } from './load';

export type { SiteNetwork, SiteNetworkEdge } from './network';
export { NETWORK_SPEED_UNIT, networkFileOf, parseNetwork } from './network';

export type { ScenarioFile } from './scenario';
export { SUPPORTED_SCENARIO_VERSION, packageInputsSha256, parseScenario } from './scenario';
