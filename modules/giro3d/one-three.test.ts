// The guard of ADR-015, section 7 (the brief's ruling 5), run by `npm run
// check`: it fails when Giro3D and the flood do not share one three, or when a
// pinned version moves. Giro3D 2.0.7 declares three ^0.180.0 and runs on the
// lab's 0.187.0 (D-088): a standing risk, so it is checked on every check and
// not trusted.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PINNED } from './pins';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const json = (path: string): Record<string, unknown> => JSON.parse(readFileSync(resolve(REPO, path), 'utf8')) as Record<string, unknown>;

/** Every folder named `name` that holds a package of that name, anywhere under node_modules. */
function installedCopies(name: string): string[] {
  const found: string[] = [];
  const walk = (folder: string, depth: number): void => {
    if (depth > 8) return;
    let entries: string[];
    try {
      entries = readdirSync(folder);
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = join(folder, entry);
      if (entry.startsWith('@')) {
        walk(path, depth);
        continue;
      }
      if (entry === name) {
        try {
          const manifest = JSON.parse(readFileSync(join(path, 'package.json'), 'utf8')) as { name?: string };
          if (manifest.name === name) found.push(path.slice(REPO.length + 1));
        } catch {
          // not a package
        }
      }
      const nested = join(path, 'node_modules');
      try {
        if (statSync(nested).isDirectory()) walk(nested, depth + 1);
      } catch {
        // no nested folder
      }
    }
  };
  walk(resolve(REPO, 'node_modules'), 0);
  return found.sort();
}

describe('ADR-015: one three, and the pinned versions', () => {
  it('names each pinned package at its exact version in package.json', () => {
    const manifest = json('package.json') as { dependencies: Record<string, string>; overrides?: Record<string, unknown> };
    for (const [name, version] of Object.entries(PINNED)) expect(manifest.dependencies[name], name).toBe(version);
    // The declared form of the risk: Giro3D is given the lab's three.
    expect(manifest.overrides).toEqual({ '@giro3d/giro3d': { three: '$three' } });
  });

  it('has the pinned versions in the lock file and on disk', () => {
    const lock = json('package-lock.json') as { packages: Record<string, { version?: string }> };
    for (const [name, version] of Object.entries(PINNED)) {
      expect(lock.packages[`node_modules/${name}`]?.version, `${name} in package-lock.json`).toBe(version);
      expect((json(`node_modules/${name}/package.json`) as { version: string }).version, `${name} installed`).toBe(version);
    }
  });

  it('holds one three, in the lock file and on disk', () => {
    const lock = json('package-lock.json') as { packages: Record<string, unknown> };
    expect(Object.keys(lock.packages).filter((key) => /(^|\/)node_modules\/three$/.test(key))).toEqual(['node_modules/three']);
    expect(installedCopies('three')).toEqual(['node_modules/three']);
  });

  it("resolves Giro3D's three to the lab's", () => {
    const fromLab = createRequire(resolve(REPO, 'package.json')).resolve('three');
    const fromGiro3d = createRequire(resolve(REPO, 'node_modules/@giro3d/giro3d/package.json')).resolve('three');
    expect(fromGiro3d).toBe(fromLab);
  });

  it("makes Giro3D's objects of the classes the flood's three/webgpu gives", async () => {
    // Giro3D's View makes the camera the engine draws with, from Giro3D's own
    // import of three; it loads in Node, where its Map (which starts web workers) does not.
    const LAB = await import('three/webgpu');
    const CORE = await import('three');
    const { default: CoordinateSystem } = await import('@giro3d/giro3d/core/geographic/CoordinateSystem.js');
    const { default: View } = await import('@giro3d/giro3d/renderer/View.js');
    const view = new View({ crs: CoordinateSystem.epsg3857, width: 640, height: 480 });
    expect(CORE.Object3D).toBe(LAB.Object3D);
    expect(view.camera instanceof LAB.PerspectiveCamera).toBe(true);
    expect(CORE.REVISION).toBe(PINNED.three.split('.')[1]);
  });
});
