// modules/sun: where the sun is for a site, a date and an hour (ADR-013,
// ruling 1 of the brief of step 5 session 1). Plain TypeScript: it imports no
// other module and no renderer, and the kernel does not change for it.

export type { GridSun, SiteGlobe, SiteSun, SunPlace, SunPosition } from './sun';
export { gridSun, julianDay, localMeanSolarToUtc, refractionDeg, siteSun, sunPosition, towardSun, utcToLocalMeanSolar } from './sun';
