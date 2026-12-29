import { describe, expect, it } from 'vitest';
import { createFrame } from '../frame/index';
import type { SpatialFrame } from '../frame/index';
import { createStore } from '../store/index';
import { createPickRay, pickNearest, rayDown } from './index';
import type { PickHit, PickRay, Representation } from './index';

const frame: SpatialFrame = createFrame({
  horizontalCrs: 'EPSG:32633',
  verticalDatum: 'EPSG:5773',
  origin: { e: 500000, n: 4000000, h: 100 },
  bbox: { minE: 499000, minN: 3999000, maxE: 501000, maxN: 4001000 },
});

/** A representation that is a horizontal plane at scene height `y`. */
function plane(y: number, feature: PickHit['feature'], log?: PickRay[]): Representation {
  return {
    build: async () => {},
    pick(ray) {
      log?.push(ray);
      if (ray.direction.y === 0) return null;
      const distance = (y - ray.origin.y) / ray.direction.y;
      if (distance < 0) return null;
      return {
        distance,
        position: {
          x: ray.origin.x + distance * ray.direction.x,
          y,
          z: ray.origin.z + distance * ray.direction.z,
        },
        feature,
      };
    },
    apply() {},
    dispose() {},
  };
}

describe('createPickRay', () => {
  it('scales the direction to length 1 and keeps the origin', () => {
    const ray = createPickRay({ x: 1, y: 2, z: 3 }, { x: 0, y: -4, z: 3 });
    expect(ray.origin).toEqual({ x: 1, y: 2, z: 3 });
    expect(ray.direction.x).toBe(0);
    expect(ray.direction.y).toBeCloseTo(-0.8, 15);
    expect(ray.direction.z).toBeCloseTo(0.6, 15);
    expect(Math.hypot(ray.direction.x, ray.direction.y, ray.direction.z)).toBeCloseTo(1, 15);
  });

  it('refuses a direction of length 0', () => {
    expect(() => createPickRay({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 })).toThrow(/length 0/);
  });

  it('refuses numbers that are not finite, naming what is wrong', () => {
    expect(() => createPickRay({ x: Number.NaN, y: 0, z: 0 }, { x: 0, y: -1, z: 0 })).toThrow(/origin/);
    expect(() => createPickRay({ x: 0, y: 0, z: 0 }, { x: 0, y: Number.POSITIVE_INFINITY, z: 0 })).toThrow(/direction/);
  });
});

describe('rayDown', () => {
  it('starts at the point and points to lower heights only', () => {
    const ray = rayDown(frame, 500123.5, 4000456.25, 900);
    const start = frame.toWorld(ray.origin.x, ray.origin.y, ray.origin.z);
    expect(start).toEqual({ e: 500123.5, n: 4000456.25, h: 900 });
    const further = frame.toWorld(
      ray.origin.x + 10 * ray.direction.x,
      ray.origin.y + 10 * ray.direction.y,
      ray.origin.z + 10 * ray.direction.z,
    );
    expect(further.e).toBe(500123.5);
    expect(further.n).toBe(4000456.25);
    expect(further.h).toBeCloseTo(890, 9);
  });
});

describe('pickNearest', () => {
  const ray = rayDown(frame, 500010, 4000020, 600);
  const building = { layer: 'buildings', id: 'b-7' };

  it('returns null when there is nothing to ask', () => {
    expect(pickNearest([], ray, frame)).toBeNull();
  });

  it('returns null when no representation is hit', () => {
    const above = plane(900, null); // above the ray's origin: behind it
    expect(pickNearest([above], ray, frame)).toBeNull();
  });

  it('gives the position in frame coordinates, through the frame', () => {
    const result = pickNearest([plane(150, null)], ray, frame);
    expect(result).not.toBeNull();
    expect(result?.feature).toBeNull();
    expect(result?.position.e).toBe(500010);
    expect(result?.position.n).toBe(4000020);
    expect(result?.position.h).toBeCloseTo(250, 9); // scene y 150 plus the origin height 100
    expect(result?.distance).toBeCloseTo(350, 9);
  });

  it('takes the nearest hit whatever the order of the list', () => {
    const terrain = plane(150, null);
    const roof = plane(180, building);
    for (const list of [
      [terrain, roof],
      [roof, terrain],
    ]) {
      const result = pickNearest(list, ray, frame);
      expect(result?.feature).toEqual(building);
      expect(result?.position.h).toBeCloseTo(280, 9);
    }
  });

  it('a terrain hit in front of a feature hides the feature', () => {
    const hill = plane(200, null);
    const roof = plane(180, building);
    const result = pickNearest([roof, hill], ray, frame);
    expect(result?.feature).toBeNull();
    expect(result?.position.h).toBeCloseTo(300, 9);
  });

  it('on equal distances the earlier representation wins', () => {
    const first = plane(150, { layer: 'a', id: '1' });
    const second = plane(150, { layer: 'b', id: '2' });
    expect(pickNearest([first, second], ray, frame)?.feature).toEqual({ layer: 'a', id: '1' });
    expect(pickNearest([second, first], ray, frame)?.feature).toEqual({ layer: 'b', id: '2' });
  });

  it('asks every representation with the same ray', () => {
    const log: PickRay[] = [];
    pickNearest([plane(150, null, log), plane(900, null, log), plane(10, null, log)], ray, frame);
    expect(log).toHaveLength(3);
    for (const asked of log) expect(asked).toBe(ray);
  });

  it('refuses a hit at a negative distance', () => {
    const broken: Representation = {
      build: async () => {},
      pick: () => ({ distance: -1, position: { x: 0, y: 0, z: 0 }, feature: null }),
      apply() {},
      dispose() {},
    };
    expect(() => pickNearest([broken], ray, frame)).toThrow(/never negative/);
  });

  it('a representation is built from a view of the store and a frame; the store is its own base view', async () => {
    const store = createStore([]);
    await expect(plane(0, null).build(store, frame)).resolves.toBeUndefined();
    await expect(plane(0, null).build(store.view(), frame)).resolves.toBeUndefined();
  });
});
