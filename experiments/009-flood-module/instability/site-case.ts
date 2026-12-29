// Experiment 009, task B.1: the simulation's input from a site package, read in
// Node. It is experiment 008's `siteCase` (src/main.ts there) for a simulation
// cell equal to the package's cell or a whole multiple of it: the bed is the
// terrain relative to its lowest cell, held as Float32 values as the GPU solver
// had them; a cell is blocked when it is of mask class 1 (when coarser: when at
// least half of its package cells are); the inflow cells are the channel on the
// north row, the run of cells around the row's lowest that lie less than 8 m
// above it.

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Case } from './scheme64.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const CHANNEL_HEIGHT_M = 8;

export interface SiteCase {
  readonly input: Case;
  /** The height that was subtracted from the terrain, metres. */
  readonly bedOffset: number;
  readonly siteId: string;
}

export function siteCase(siteId: string, factor = 1): SiteCase {
  const folder = resolve(REPO, 'data', 'processed', siteId);
  const manifest = JSON.parse(readFileSync(resolve(folder, 'site.json'), 'utf8'));
  const terrain = manifest.terrain;
  const fullNx: number = terrain.nx;
  const fullNy: number = terrain.ny;
  const heightsFile = readFileSync(resolve(folder, terrain.file));
  const heights = new Float32Array(heightsFile.buffer, heightsFile.byteOffset, fullNx * fullNy);
  const mask = new Uint8Array(readFileSync(resolve(folder, terrain.maskFile)));
  if (fullNx % factor !== 0 || fullNy % factor !== 0) throw new Error('the factor does not divide the grid');

  const nx = fullNx / factor;
  const ny = fullNy / factor;
  const mean = new Float64Array(nx * ny);
  const blocked = new Uint8Array(nx * ny);
  for (let r = 0; r < ny; r += 1) {
    for (let c = 0; c < nx; c += 1) {
      let sum = 0;
      let ones = 0;
      for (let dr = 0; dr < factor; dr += 1) {
        for (let dc = 0; dc < factor; dc += 1) {
          const k = (r * factor + dr) * fullNx + (c * factor + dc);
          sum += heights[k] as number;
          if (mask[k] === 1) ones += 1;
        }
      }
      // The block mean as modules/terrain computes it: a Float32 value.
      mean[r * nx + c] = Math.fround(sum / (factor * factor));
      blocked[r * nx + c] = ones / (factor * factor) >= 0.5 ? 1 : 0;
    }
  }
  let lowest = Number.POSITIVE_INFINITY;
  for (const value of mean) if (value < lowest) lowest = value;
  const bed = new Float32Array(nx * ny);
  for (let k = 0; k < nx * ny; k += 1) bed[k] = (mean[k] as number) - lowest;

  let at = -1;
  for (let c = 0; c < nx; c += 1) if (blocked[c] === 0 && (at < 0 || (bed[c] as number) < (bed[at] as number))) at = c;
  let col0 = at;
  let col1 = at;
  const limit = (bed[at] as number) + CHANNEL_HEIGHT_M;
  while (col0 > 0 && blocked[col0 - 1] === 0 && (bed[col0 - 1] as number) < limit) col0 -= 1;
  while (col1 < nx - 1 && blocked[col1 + 1] === 0 && (bed[col1 + 1] as number) < limit) col1 += 1;

  return {
    input: { nx, ny, cellSize: terrain.cellSize * factor, bed, blocked, inflowCol0: col0, inflowCol1: col1, initialLevel: null },
    bedOffset: lowest,
    siteId,
  };
}
