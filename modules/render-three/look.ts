// The settings of a look (ADR-013): what `SceneHost.setLook` takes. A look is
// a level, experiment 018's, each with the one before, and its numbers. The
// numbers are drawing choices and are held by the app, as its colours are; no
// value of a site is in them. The sun's direction is not a setting: it is
// given by `SceneHost.setSun`, from the site and a moment (modules/sun).
//
//   level 0  the host as it was before step 5: a sun light and a hemisphere
//            light, no tone mapping, multisample anti-aliasing, a flat
//            background, the water unlit and coloured by depth
//   level 1  materials that answer to light (PBR), light from a sky model
//            (an environment map of three's SkyMesh), ACES filmic tone
//            mapping, temporal anti-aliasing (TRAA) in a render pipeline
//   level 2  one shadow map from the sun over every mesh that casts
//   level 3  ambient occlusion (GTAO) from a pre-pass of normals, depth and
//            velocity, resolved by the temporal anti-aliasing
//   level 4  the sky drawn, haze, and the water's own material, in one of
//            two forms (ADR-013 amendment 1): the first, opaque and coloured
//            by depth, and the second, which shows the ground through shallow
//            water, reflects the sky, widens the sun's glint, marks fast water
//            and the front, and keeps a pattern from far
//
// `upscale` makes experiment 018's form R (D-071) of level 4: the scene and its
// effects at a share of the canvas's resolution, brought up by TAAU and a
// sharpening pass; ambient occlusion at its own share; shadows drawn once for
// a sun that does not move.

export type LookLevel = 0 | 1 | 2 | 3 | 4;

/** Level 0's lights, and the fixed sun the host keeps when no sun is given. */
export interface PlainLight {
  /** Degrees clockwise from grid north: the sun of a host that is given none. */
  readonly fixedSunAzimuthGridDeg: number;
  readonly fixedSunElevationDeg: number;
  readonly sunIntensity: number;
  readonly skyIntensity: number;
  readonly skyColor: number;
  readonly groundColor: number;
  readonly background: number;
}

/** three's SkyMesh (Preetham, with clouds): examples/jsm/objects/SkyMesh.js. */
export interface SkyModel {
  readonly turbidity: number;
  readonly rayleigh: number;
  readonly mieCoefficient: number;
  readonly mieDirectionalG: number;
  readonly cloudCoverage: number;
  readonly cloudDensity: number;
  readonly cloudElevation: number;
}

/** Level 1's light and materials. */
export interface PhysicalLight {
  readonly exposure: number;
  readonly sunIntensity: number;
  readonly sunColor: number;
  readonly sky: SkyModel;
  readonly environmentIntensity: number;
  readonly terrainRoughness: number;
  readonly solidsRoughness: number;
  /** The water below level 4: the field look, lit. */
  readonly waterRoughness: number;
}

/** Level 2: one shadow map, PCF. */
export interface ShadowSettings {
  readonly mapSize: number;
  readonly radius: number;
  readonly bias: number;
  /** Metres along a surface's normal. */
  readonly normalBias: number;
}

/** Level 3: three's GTAO node (examples/jsm/tsl/display/GTAONode.js). */
export interface AmbientOcclusionSettings {
  readonly samples: number;
  /** Metres. */
  readonly radius: number;
  readonly thickness: number;
  readonly distanceExponent: number;
  readonly distanceFallOff: number;
  readonly scale: number;
  /** Of the drawing buffer, without an upscale. */
  readonly resolutionScale: number;
  readonly temporalFiltering: boolean;
}

/**
 * Ripples computed in the shader, with no image (D-070): they change the
 * shading normal only. Two noise phases moved along the flow and blended, a
 * pattern `wavelength` metres across, moving `speed` metres a second. Their
 * strength follows the flow's speed, from nothing at `stillSpeed` to full at
 * `fullSpeed` (metres a second), when the water is given its flow; without a
 * flow it follows the slope of the water level, from `stillSlope` to
 * `fullSlope`, as in experiment 018. They fade where the water is shallow and
 * with distance from the camera.
 */
export interface RippleSettings {
  readonly amplitude: number;
  readonly wavelength: number;
  readonly speed: number;
  readonly stillSpeed: number;
  readonly fullSpeed: number;
  readonly stillSlope: number;
  readonly fullSlope: number;
  readonly shallowDepth: number;
  readonly fullDepth: number;
  readonly fadeFromM: number;
  readonly goneAtM: number;
}

/**
 * The second form's shallow water (ADR-013 amendment 1): the ground shows
 * through by the share the water lets through, (1 - F) exp(-depth /
 * clearDepth), with F Schlick's Fresnel from `f0`. The water is then blended
 * over the ground as premultiplied light and leaves the pre-pass.
 */
export interface WaterClaritySettings {
  /** Metres of water that let through 1/e of the ground's light. */
  readonly clearDepth: number;
  readonly f0: number;
}

/**
 * The second form's sky and sun: the sky's environment read along the
 * reflected ray, weighted by Fresnel, at `strength` times the sky as drawn;
 * the roughness rises from `nearRoughness` to `farRoughness` as the ripples
 * fade with distance, scaled as the ripples are by the flow and the depth, so
 * that the ripples no longer drawn widen the sun's glint.
 */
export interface WaterReflectionSettings {
  readonly strength: number;
  readonly f0: number;
  readonly nearRoughness: number;
  readonly farRoughness: number;
}

/**
 * The second form's marks: foam where the water is fast (from `fastFrom` to
 * `fastFull` metres a second), and a front where a neighbour cell is dry and
 * the water flows toward it (from `frontFrom` to `frontFull` metres a second
 * toward it). The foam is a pattern computed in the shader that covers about
 * `coverage` of the surface where it is drawn, and its mean where the
 * ripples have faded; `threshold` is the pattern's value from which it is
 * foam.
 */
export interface WaterMarkSettings {
  readonly fastFrom: number;
  readonly fastFull: number;
  readonly frontFrom: number;
  readonly frontFull: number;
  readonly color: number;
  readonly threshold: number;
  readonly coverage: number;
}

/** The second form's far pattern: ripples `wavelength` metres across that move with the flow and are gone at `goneAtM`. */
export interface WaterFarSettings {
  readonly wavelength: number;
  readonly amplitude: number;
  readonly speed: number;
  readonly goneAtM: number;
}

/** The second form of level 4's water (ADR-013 amendment 1). A part that is null is left out. */
export interface SecondWaterSettings {
  readonly clarity: WaterClaritySettings | null;
  readonly reflection: WaterReflectionSettings | null;
  readonly marks: WaterMarkSettings | null;
  readonly far: WaterFarSettings | null;
}

/** The parts of the second form, by name. */
export const SECOND_WATER_PARTS = ['clarity', 'reflection', 'marks', 'far'] as const;
export type SecondWaterPart = (typeof SECOND_WATER_PARTS)[number];

/** Level 4's water: colour by depth over 1 - exp(-depth / depthScale), the sky's reflection, a normal from the water level, ripples. */
export interface WaterLookSettings {
  /**
   * The first form is level 4's water as step 5 built it; the second adds
   * `second` (ADR-013 amendment 1). Where the water is and how deep is the same
   * in both.
   */
  readonly form: 'first' | 'second';
  readonly roughness: number;
  readonly shallowColor: number;
  readonly deepColor: number;
  readonly depthScale: number;
  readonly ripples: RippleSettings;
  /** The second form's numbers, used when `form` is 'second'. */
  readonly second: SecondWaterSettings;
}

/** Level 4's air. */
export interface AtmosphereSettings {
  readonly showSunDisc: boolean;
  /** Exponential-squared fog: a colour and a density a metre. */
  readonly haze: { readonly color: number; readonly density: number };
}

/** Form R (D-071): lower internal resolution, TAAU and sharpening, AO lower again, shadows drawn once. */
export interface UpscaleSettings {
  /** The scene's share of the canvas's resolution in each direction. */
  readonly sceneScale: number;
  /** GTAO's share of the drawing buffer. */
  readonly aoScale: number;
  readonly sharpness: number;
  /** The shadow map is drawn when the sun or a mesh changes, not in every frame. */
  readonly shadowsOnce: boolean;
}

export interface LookSettings {
  /** Shown to a person. */
  readonly name: string;
  readonly level: LookLevel;
  readonly plain: PlainLight;
  readonly physical: PhysicalLight;
  readonly shadows: ShadowSettings;
  readonly ambientOcclusion: AmbientOcclusionSettings;
  readonly atmosphere: AtmosphereSettings;
  readonly water: WaterLookSettings;
  /** Form R, on level 4 only. */
  readonly upscale: UpscaleSettings | null;
}

/** The host's level 0 when it is made: its lights before step 5, line for line. */
export const PLAIN_LIGHT: PlainLight = {
  fixedSunAzimuthGridDeg: 150,
  fixedSunElevationDeg: 48,
  sunIntensity: 2.4,
  skyIntensity: 1.1,
  skyColor: 0xffffff,
  groundColor: 0x8a8a8a,
  background: 0xc9d6e2,
};
