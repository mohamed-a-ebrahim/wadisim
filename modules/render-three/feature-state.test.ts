import { describe, expect, it } from 'vitest';
import { FeatureStateBuffer, featureStateLayout, srgbByteToLinearByte } from './feature-state';

describe('featureStateLayout', () => {
  it('is one row while the features fit in the width', () => {
    expect(featureStateLayout(1)).toEqual({ width: 1, height: 1 });
    expect(featureStateLayout(200)).toEqual({ width: 200, height: 1 });
    expect(featureStateLayout(256)).toEqual({ width: 256, height: 1 });
  });

  it('makes more rows, not a wider texture, beyond the width', () => {
    expect(featureStateLayout(257)).toEqual({ width: 256, height: 2 });
    expect(featureStateLayout(1488)).toEqual({ width: 256, height: 6 });
    expect(featureStateLayout(100000)).toEqual({ width: 256, height: 391 });
    expect(featureStateLayout(10, 4)).toEqual({ width: 4, height: 3 });
  });

  it('has room for every feature, and a texture even for none', () => {
    for (const count of [0, 1, 255, 256, 257, 511, 512, 513, 1488, 99999]) {
      const { width, height } = featureStateLayout(count);
      expect(width * height).toBeGreaterThanOrEqual(Math.max(count, 1));
      expect(width).toBeLessThanOrEqual(256);
    }
  });

  it('refuses a count that is not a whole number', () => {
    expect(() => featureStateLayout(-1)).toThrow(/count/);
    expect(() => featureStateLayout(1.5)).toThrow(/count/);
  });
});

describe('srgbByteToLinearByte', () => {
  it('keeps the ends and darkens the middle', () => {
    expect(srgbByteToLinearByte(0)).toBe(0);
    expect(srgbByteToLinearByte(255)).toBe(255);
    expect(srgbByteToLinearByte(128)).toBe(55);
  });
});

describe('FeatureStateBuffer', () => {
  it('starts with every feature at the initial colour and remembers what was set', () => {
    const state = new FeatureStateBuffer(10, 0xffffff, 4);
    expect(state.count).toBe(10);
    expect([state.width, state.height]).toEqual([4, 3]);
    expect(state.data.length).toBe(4 * 3 * 4);
    for (let i = 0; i < 10; i += 1) expect(state.colorAt(i)).toBe(0xffffff);
    expect(Array.from(state.data.subarray(0, 4))).toEqual([255, 255, 255, 255]);
    // Texels beyond the last feature are left at zero.
    expect(Array.from(state.data.subarray(10 * 4))).toEqual(new Array(8).fill(0));
  });

  it('setting one feature writes exactly its texel', () => {
    const state = new FeatureStateBuffer(10, 0x000000, 4);
    const before = Uint8Array.from(state.data);
    state.setColor(6, 0xff8000);
    expect(state.texelOf(6)).toEqual([2, 1]); // the second row
    const changed: number[] = [];
    for (let i = 0; i < before.length; i += 1) if (before[i] !== state.data[i]) changed.push(i);
    expect(changed).toEqual([24, 25]); // red and green of texel 6; blue stays 0, alpha stays 255
    expect(Array.from(state.data.subarray(24, 28))).toEqual([255, srgbByteToLinearByte(0x80), 0, 255]);
    expect(state.colorAt(6)).toBe(0xff8000);
    expect(state.writes).toBe(1);
  });

  it('many changes between two frames are one upload', () => {
    const state = new FeatureStateBuffer(1488, 0xcccccc);
    expect(state.takeDirty()).toBe(true); // the first upload
    expect(state.takeDirty()).toBe(false);
    for (let i = 0; i < 500; i += 1) state.setColor(i, 0x112233);
    expect(state.takeDirty()).toBe(true);
    expect(state.takeDirty()).toBe(false);
    state.fill(0xffffff);
    expect(state.takeDirty()).toBe(true);
  });

  it('refuses an index outside the features', () => {
    const state = new FeatureStateBuffer(3, 0);
    expect(() => state.setColor(3, 0)).toThrow(RangeError);
    expect(() => state.setColor(-1, 0)).toThrow(RangeError);
    expect(() => state.colorAt(3)).toThrow(RangeError);
  });

  it('hides a feature by its alpha alone, and keeps it hidden through a change of colour', () => {
    const state = new FeatureStateBuffer(5, 0x336699);
    state.takeDirty();
    state.setHidden(3, true);
    expect(state.isHidden(3)).toBe(true);
    expect(state.data[3 * 4 + 3]).toBe(0);
    expect(state.takeDirty()).toBe(true);
    state.setColor(3, 0xff0000);
    expect(state.data[3 * 4 + 3]).toBe(0);
    expect(state.colorAt(3)).toBe(0xff0000);
    state.fill(0x000000);
    expect(state.data[3 * 4 + 3]).toBe(0);
    state.setHidden(3, false);
    expect(state.data[3 * 4 + 3]).toBe(255);
    expect([0, 1, 2, 4].every((i) => state.data[i * 4 + 3] === 255 && !state.isHidden(i))).toBe(true);
    expect(() => state.setHidden(5, true)).toThrow(RangeError);
  });
});
