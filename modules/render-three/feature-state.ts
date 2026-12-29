// Feature state: one texel per feature, written by feature index (architecture
// 8.1, ADR-003 part 1). This file is the part with no renderer in it: the layout of
// the texture, the bytes, and the "changed since the last upload" flag. The host
// wraps the bytes in a texture and uploads them at most once per frame.
//
// Callers set state per feature and never touch the texture. A change is one texel
// write here; the upload is the host's, and it is the whole texture (4 bytes per
// feature), however many texels changed.

/** The widest a state texture gets. More features than this make more rows. */
export const FEATURE_STATE_WIDTH = 256;

export interface FeatureStateLayout {
  readonly width: number;
  readonly height: number;
}

/** A two-dimensional layout for `count` features: feature i is texel (i mod width, i div width). */
export function featureStateLayout(count: number, maxWidth = FEATURE_STATE_WIDTH): FeatureStateLayout {
  if (!Number.isInteger(count) || count < 0) {
    throw new Error(`feature state: count must be a non-negative integer, got ${count}`);
  }
  if (!Number.isInteger(maxWidth) || maxWidth < 1) {
    throw new Error(`feature state: maxWidth must be a positive integer, got ${maxWidth}`);
  }
  const width = Math.max(1, Math.min(count, maxWidth));
  return { width, height: Math.max(1, Math.ceil(count / width)) };
}

/** One channel of an sRGB colour (0 to 255) as a linear value (0 to 255), rounded. */
export function srgbByteToLinearByte(value: number): number {
  const c = value / 255;
  const linear = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  return Math.round(linear * 255);
}

/** An sRGB colour such as 0xff8800 as linear r, g, b from 0 to 1. */
export function linearColor(color: number): [number, number, number] {
  const channel = (value: number): number => {
    const c = value / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return [channel((color >>> 16) & 0xff), channel((color >>> 8) & 0xff), channel(color & 0xff)];
}

/**
 * What callers see: a colour per feature, by feature index. Colours are given as
 * sRGB numbers such as 0xff8800.
 */
export interface FeatureState {
  readonly count: number;
  /** Sets the colour of one feature. One texel write. */
  setColor(index: number, color: number): void;
  /**
   * Hides one feature, or shows it again: the texel's alpha, which the
   * feature-state look discards below one half (ADR-012, section 4: a removed
   * feature is hidden with no rebuild). One texel write.
   */
  setHidden(index: number, hidden: boolean): void;
  /** Whether one feature is hidden. */
  isHidden(index: number): boolean;
  /** The colour of one feature, as it was set. */
  colorAt(index: number): number;
  /** Sets every feature to one colour. */
  fill(color: number): void;
}

/** A feature state with its bytes, for the host. */
export class FeatureStateBuffer implements FeatureState {
  readonly count: number;
  readonly width: number;
  readonly height: number;
  /** RGBA, 8 bits each, linear colour. Row 0 first. */
  readonly data: Uint8Array;
  readonly #colors: Uint32Array;
  readonly #hidden: Uint8Array;
  #dirty = true;
  #writes = 0;

  constructor(count: number, initialColor: number, maxWidth = FEATURE_STATE_WIDTH) {
    const layout = featureStateLayout(count, maxWidth);
    this.count = count;
    this.width = layout.width;
    this.height = layout.height;
    this.data = new Uint8Array(this.width * this.height * 4);
    this.#colors = new Uint32Array(count);
    this.#hidden = new Uint8Array(count);
    this.fill(initialColor);
  }

  #write(index: number, color: number): void {
    const at = index * 4;
    this.data[at] = srgbByteToLinearByte((color >>> 16) & 0xff);
    this.data[at + 1] = srgbByteToLinearByte((color >>> 8) & 0xff);
    this.data[at + 2] = srgbByteToLinearByte(color & 0xff);
    this.data[at + 3] = this.#hidden[index] === 1 ? 0 : 255;
    this.#colors[index] = color & 0xffffff;
  }

  #check(index: number): void {
    if (!Number.isInteger(index) || index < 0 || index >= this.count) {
      throw new RangeError(`feature state: index ${index} is outside 0 to ${this.count - 1}`);
    }
  }

  setHidden(index: number, hidden: boolean): void {
    this.#check(index);
    this.#hidden[index] = hidden ? 1 : 0;
    this.data[index * 4 + 3] = hidden ? 0 : 255;
    this.#writes += 1;
    this.#dirty = true;
  }

  isHidden(index: number): boolean {
    this.#check(index);
    return this.#hidden[index] === 1;
  }

  setColor(index: number, color: number): void {
    if (!Number.isInteger(index) || index < 0 || index >= this.count) {
      throw new RangeError(`feature state: index ${index} is outside 0 to ${this.count - 1}`);
    }
    this.#write(index, color);
    this.#writes += 1;
    this.#dirty = true;
  }

  colorAt(index: number): number {
    if (!Number.isInteger(index) || index < 0 || index >= this.count) {
      throw new RangeError(`feature state: index ${index} is outside 0 to ${this.count - 1}`);
    }
    return this.#colors[index] as number;
  }

  fill(color: number): void {
    for (let i = 0; i < this.count; i += 1) this.#write(i, color);
    this.#dirty = true;
  }

  /** The texel of a feature, as [x, y]. */
  texelOf(index: number): [number, number] {
    return [index % this.width, Math.floor(index / this.width)];
  }

  /** Number of single-feature writes since the buffer was made. */
  get writes(): number {
    return this.#writes;
  }

  /**
   * Whether anything changed since the last call. The host calls this once per
   * frame and uploads when it is true, so many changes in a frame are one upload.
   */
  takeDirty(): boolean {
    const dirty = this.#dirty;
    this.#dirty = false;
    return dirty;
  }
}
