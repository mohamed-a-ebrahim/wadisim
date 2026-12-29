// Expected values for the verification driver (bench/verify.mjs), derived from a
// site package's files with plain Node code. Nothing here imports kernel/,
// modules/ or apps/: the point is an answer that does not come from the code under
// test. Nothing here names a site either: what is specific to a site is in its own
// file, bench/expected/<site-id>.json, which the driver is given as an argument.
//
// The package is read as it describes itself (site package version 1,
// docs/adr/008-site-package-version-1.md, with the multipolygon kind of
// docs/adr/009-multipolygon-geometry.md): site.json, the layers its first solids
// declaration names, and the two rasters. The checks and the sampling are the ones
// of experiment 004.
//
// Words used below: a "solid" is a feature of the layer the declaration draws; a
// "feature" is what a pick on a solid returns: the target of the declaration's
// relation, or the solid itself when it has none.

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..');

/** Reads a site's file of expected values. */
export function readExpected(path) {
  return JSON.parse(readFileSync(resolve(REPO, path), 'utf8'));
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A solid with something to draw: a base, a top, and the top above the base. */
export const isDrawn = (solid) => typeof solid.base === 'number' && typeof solid.top === 'number' && solid.top > solid.base;

/**
 * Reads the package: manifest, the features with their solids, heights and mask.
 * A feature's `polygons` are the polygons of its own geometry, each a list of
 * rings, whatever the kind of its layer.
 */
export function readPackage(siteId) {
  const folder = resolve(REPO, 'data', 'processed', siteId);
  const manifest = JSON.parse(readFileSync(resolve(folder, 'site.json'), 'utf8'));
  const declaration = manifest.solids[0];
  if (declaration === undefined) throw new Error(`site ${siteId} declares no solids; these checks need some`);
  const layerOf = (name) => manifest.layers.find((layer) => layer.name === name);
  const featuresOf = (layer) => JSON.parse(readFileSync(resolve(folder, layer.file), 'utf8')).features;
  const solidsLayer = layerOf(declaration.layer);
  const relation = declaration.feature ? solidsLayer.relations.find((candidate) => candidate.name === declaration.feature) : null;
  const solidFeatures = featuresOf(solidsLayer);
  const solidsOf = new Map();
  for (const solid of solidFeatures) {
    const owner = relation ? solid.refs[relation.name] : solid.id;
    if (!solidsOf.has(owner)) solidsOf.set(owner, []);
    solidsOf.get(owner).push({
      solidId: solid.id,
      base: solid.values[declaration.base],
      top: solid.values[declaration.top],
      footprint: solid.geometry,
    });
  }
  const featureLayer = relation ? layerOf(relation.to) : solidsLayer;
  const polygonsOf = (geometry) => (featureLayer.geometry === 'multipolygon' ? geometry : [geometry]);
  const features = (relation ? featuresOf(featureLayer) : solidFeatures).map((feature) => ({
    id: feature.id,
    polygons: polygonsOf(feature.geometry),
    solids: solidsOf.get(feature.id) ?? [],
  }));
  const terrainBytes = readFileSync(resolve(folder, manifest.terrain.file));
  const heights = new Float32Array(terrainBytes.buffer.slice(terrainBytes.byteOffset, terrainBytes.byteOffset + terrainBytes.byteLength));
  const maskBytes = readFileSync(resolve(folder, manifest.terrain.maskFile));
  const mask = new Uint8Array(maskBytes.buffer.slice(maskBytes.byteOffset, maskBytes.byteOffset + maskBytes.byteLength));
  return { manifest, declaration, solidsLayer: solidsLayer.name, featureLayer: featureLayer.name, features, heights, mask };
}

/** Every `every`-th feature by identity, in sorted order. */
export function sampleIds(pack, every) {
  return pack.features
    .map((feature) => feature.id)
    .sort()
    .filter((_, index) => index % every === 0);
}

/** The distinct points of a polygon's rings, in order, without the closing points. */
export function distinctPoints(rings) {
  const points = [];
  for (const ring of rings) {
    const first = ring[0];
    const last = ring[ring.length - 1];
    const closed = ring.length >= 2 && first[0] === last[0] && first[1] === last[1];
    points.push(...(closed ? ring.slice(0, -1) : ring));
  }
  return points;
}

function pointInRings(e, n, rings) {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if (yi > n !== yj > n && e < ((xj - xi) * (n - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

function distanceToRings(e, n, rings) {
  let best = Number.POSITIVE_INFINITY;
  for (const ring of rings) {
    for (let i = 0; i + 1 < ring.length; i += 1) {
      const [ax, ay] = ring[i];
      const [bx, by] = ring[i + 1];
      const dx = bx - ax;
      const dy = by - ay;
      const length2 = dx * dx + dy * dy;
      const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, ((e - ax) * dx + (n - ay) * dy) / length2));
      best = Math.min(best, Math.hypot(e - (ax + t * dx), n - (ay + t * dy)));
    }
  }
  return best;
}

/** Distance from a point to the nearest feature geometry (a polygon of it, or a solid's footprint); 0 inside one. */
export function distanceToFeatures(pack, e, n, stopBelow) {
  let best = Number.POSITIVE_INFINITY;
  for (const feature of pack.features) {
    for (const rings of [...feature.polygons, ...feature.solids.map((solid) => solid.footprint)]) {
      if (pointInRings(e, n, rings)) return 0;
      best = Math.min(best, distanceToRings(e, n, rings));
      if (best < stopBelow) return best;
    }
  }
  return best;
}

/**
 * Control points on the terrain for a render grid `factor` times coarser than the
 * package grid: render cells whose package cells are all of mask class 0, at least
 * the given distance from any feature. The expected height is the mean of the
 * package cells, summed in Float64 here.
 */
export function terrainControlPoints(pack, expected, factor) {
  const count = expected.controlPoints.terrainCells;
  const { westE, northN, cellSize, nx, ny } = pack.manifest.terrain;
  if (nx % factor !== 0 || ny % factor !== 0) throw new Error(`factor ${factor} does not divide the grid`);
  const coarseNx = nx / factor;
  const coarseNy = ny / factor;
  const size = cellSize * factor;
  const random = mulberry32(expected.controlPoints.seed + factor);
  const minimum = expected.controlPoints.minDistanceFromSolidsM;
  const points = [];
  const used = new Set();
  let tried = 0;
  while (points.length < count && tried < 200000) {
    tried += 1;
    const row = Math.floor(random() * coarseNy);
    const col = Math.floor(random() * coarseNx);
    const key = row * coarseNx + col;
    if (used.has(key)) continue;
    used.add(key);
    let sourceOwn = true;
    let sum = 0;
    for (let dr = 0; dr < factor && sourceOwn; dr += 1) {
      for (let dc = 0; dc < factor; dc += 1) {
        const index = (row * factor + dr) * nx + col * factor + dc;
        if (pack.mask[index] !== 0) {
          sourceOwn = false;
          break;
        }
        sum += pack.heights[index];
      }
    }
    if (!sourceOwn) continue;
    const e = westE + (col + 0.5) * size;
    const n = northN - (row + 0.5) * size;
    if (distanceToFeatures(pack, e, n, minimum) < minimum) continue;
    points.push({ row, col, e, n, h: sum / (factor * factor) });
  }
  if (points.length < count) throw new Error(`only ${points.length} control cells found for factor ${factor}`);
  return points;
}

/**
 * Control points on solids: footprint points of the known features, then of
 * others from the sample, with the base and the top of their solid. Only solids
 * with something to draw are taken: the others have no mesh.
 */
export function solidControlPoints(pack, expected) {
  const count = expected.controlPoints.solidVertices;
  const byId = new Map(pack.features.map((feature) => [feature.id, feature]));
  const requests = [];
  const add = (feature, solid, pointIndex) => {
    const points = distinctPoints(solid.footprint);
    if (pointIndex >= points.length) return;
    requests.push({
      featureId: feature.id,
      solidId: solid.solidId,
      pointIndex,
      e: points[pointIndex][0],
      n: points[pointIndex][1],
      base: solid.base,
      top: solid.top,
    });
  };
  // The known features: check the package against what is written down, then take 10 points of each.
  for (const known of expected.knownFeatures) {
    const feature = byId.get(known.id);
    if (!feature) throw new Error(`known feature ${known.id} is not in the package`);
    if (feature.solids.length !== known.solids.length) throw new Error(`${known.id}: ${feature.solids.length} solids, expected ${known.solids.length}`);
    known.solids.forEach((solid, index) => {
      if (feature.solids[index].base !== solid.base || feature.solids[index].top !== solid.top) {
        throw new Error(`${known.id} solid ${index}: heights differ from the expected values`);
      }
    });
    const drawn = feature.solids.filter(isDrawn);
    let taken = 0;
    for (let solidIndex = 0; solidIndex < drawn.length && taken < 10; solidIndex += 1) {
      const points = distinctPoints(drawn[solidIndex].footprint).length;
      const share = Math.ceil(10 / drawn.length);
      for (let k = 0; k < share && taken < 10; k += 1) {
        add(feature, drawn[solidIndex], Math.floor((k * points) / share));
        taken += 1;
      }
    }
  }
  // Others: one point of the last drawn solid of every seventh sampled feature.
  const others = sampleIds(pack, expected.sampleEvery).filter((_, index) => index % 7 === 3);
  for (const id of others) {
    if (requests.length >= count) break;
    const feature = byId.get(id);
    const drawn = feature.solids.filter(isDrawn);
    if (drawn.length === 0) continue;
    const solid = drawn[drawn.length - 1];
    const points = distinctPoints(solid.footprint).length;
    add(feature, solid, (requests.length * 3) % points);
  }
  return requests.slice(0, count);
}

/**
 * Why a ray straight down at a feature's roof point returned something else,
 * judged from the package alone. `got` is the identity that was returned, or null
 * for terrain.
 */
export function explainRayFailure(pack, failure) {
  const { e, n, h } = failure.point;
  if (failure.got !== null) {
    const other = pack.features.find((feature) => feature.id === failure.got);
    const over = other?.solids.filter((solid) => isDrawn(solid) && pointInRings(e, n, solid.footprint)) ?? [];
    const top = Math.max(...over.map((solid) => solid.top));
    if (over.length > 0 && top >= h) {
      return {
        explainedByData: true,
        cause: `the point is also inside a solid of ${failure.got}, whose top is ${(top - h).toFixed(3)} m higher: two features overlap in plan`,
      };
    }
    return { explainedByData: false, cause: `returned ${failure.got}, which has no solid over the point at or above the roof` };
  }
  // Terrain was returned: is the package terrain above the roof here?
  const { westE, northN, cellSize, nx, ny } = pack.manifest.terrain;
  const col = Math.floor((e - westE) / cellSize);
  const row = Math.floor((northN - n) / cellSize);
  let low = Number.POSITIVE_INFINITY;
  let high = Number.NEGATIVE_INFINITY;
  for (let r = Math.max(0, row - 2); r <= Math.min(ny - 1, row + 2); r += 1) {
    for (let c = Math.max(0, col - 2); c <= Math.min(nx - 1, col + 2); c += 1) {
      low = Math.min(low, pack.heights[r * nx + c]);
      high = Math.max(high, pack.heights[r * nx + c]);
    }
  }
  if (high > h) {
    return {
      explainedByData: true,
      cause: `the terrain is above the roof here: the package cells within ${2 * cellSize} m are ${low.toFixed(3)} to ${high.toFixed(3)} m and the roof is at ${h.toFixed(3)} m`,
    };
  }
  return { explainedByData: false, cause: 'terrain was returned although the package terrain is below the roof' };
}
