// The two rasters of a site package, the terrain and its mask
// (docs/adr/002-site-package-formats.md for the encoding;
// docs/adr/008-site-package-version-1.md for the mask classes): raw binary, no
// header, row-major, row 0 northernmost. The grid is described once, in the
// manifest, and so are the classes the mask may hold.

import { SitePackageError } from './errors';
import type { SiteManifest } from './manifest';

export interface DecodedRasters {
  readonly heights: Float32Array;
  readonly mask: Uint8Array;
}

function cellName(index: number, nx: number): string {
  return `cell (row ${Math.floor(index / nx)}, column ${index % nx})`;
}

/**
 * Views the two raster files as typed arrays, without copying, and checks them:
 * byte lengths against nx * ny, every height finite, every mask value a class the
 * manifest declares.
 */
export function decodeRasters(manifest: SiteManifest, terrain: ArrayBuffer, terrainMask: ArrayBuffer): DecodedRasters {
  const { nx, ny, file, maskFile } = manifest.terrain;
  const cells = nx * ny;

  if (terrain.byteLength !== 4 * cells) {
    throw new SitePackageError(
      file,
      `has ${terrain.byteLength} bytes; terrain.nx * terrain.ny * 4 = ${nx} * ${ny} * 4 = ${4 * cells}`,
    );
  }
  if (terrainMask.byteLength !== cells) {
    throw new SitePackageError(
      maskFile,
      `has ${terrainMask.byteLength} bytes; terrain.nx * terrain.ny = ${nx} * ${ny} = ${cells}`,
    );
  }
  // The file is little-endian and a typed-array view reads in the machine's order.
  if (new Uint8Array(Uint16Array.of(1).buffer)[0] !== 1) {
    throw new SitePackageError(file, 'is little-endian, and this machine is not; refusing to misread it');
  }

  const heights = new Float32Array(terrain);
  for (let i = 0; i < cells; i += 1) {
    const value = heights[i] as number;
    // `value - value` is 0 for a finite number and NaN for NaN and the infinities.
    if (value - value !== 0) {
      throw new SitePackageError(file, `holds ${value} at ${cellName(i, nx)}; every terrain value must be finite`);
    }
  }

  const declared = new Uint8Array(256);
  for (const maskClass of manifest.terrain.maskClasses) declared[maskClass.value] = 1;
  const mask = new Uint8Array(terrainMask);
  for (let i = 0; i < cells; i += 1) {
    if (declared[mask[i] as number] === 0) {
      const classes = manifest.terrain.maskClasses.map((maskClass) => maskClass.value).join(', ');
      throw new SitePackageError(
        maskFile,
        `holds ${mask[i]} at ${cellName(i, nx)}; the manifest declares the classes ${classes}`,
      );
    }
  }
  return { heights, mask };
}
