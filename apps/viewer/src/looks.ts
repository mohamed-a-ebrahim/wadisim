// The viewer's looks (ADR-013): experiment 018's settings, as they were fixed
// before its owner's go and measured (experiments/018-visual-feasibility/
// page/settings.ts), held by the app as its colours are. Nothing here is a
// value of a site: the sun's place is computed per site (modules/sun).
//
// Four looks are offered (the brief of step 5 session 1, task B):
//   L0    the plain scene of steps 2 to 4
//   L4    the full list of D-069 at the canvas's resolution
//   R     L4 at half the internal resolution, upscaled (D-071)
//   R+W2  R, with the water drawn from a mesh of every second cell (D-074,
//         D-075): the form the owner accepted (D-077), and the default
//
// One setting is new, and reasoned: the ripples' strength follows the flow's
// speed now that the water is given the simulated discharge (ruling 3).
// Experiment 018's thresholds were slopes of the water level, 0.0004 and
// 0.004; Manning's formula with n = 0.035 at 1 m of depth turns them into
// 0.57 and 1.81 m/s. They are taken as 0.5 and 1.8 m/s.
//
// The water has two forms (ADR-013 amendment 1), offered beside any of the
// full looks: the first, as step 5 built it, and the second. Since feasibility
// point F2 the viewer opens in the owner's water (D-083): the second form
// without its marks, whose foam reads as pale patches (D-082). The marks stay
// in the host; a driver draws them with waterwithout=none. The second form's
// numbers are drawing choices, reasoned in experiment 022's report:
//   clarity     Fresnel's f0 of water, ((1.33 - 1) / (1.33 + 1))^2 = 0.020;
//               the ground shows through the first 10 cm or so of water and is
//               hidden under half a metre (exp(-0.5 / 0.15) = 0.04): flood
//               water carries silt
//   reflection  the sky at the strength it is drawn with (1, where the scene's
//               environment light is 0.18); the roughness from 0.06 near to
//               0.3 where the ripples have faded, about the slope of the
//               ripples' normals (amplitude 0.22 on a noise of about 0.3)
//   marks       foam from 1.5 m/s, full at 4 m/s, the channel's speeds at the
//               3,200 m3/s run; a front where the water flows at 5 to 40 cm/s
//               toward a dry cell; a dirty white, which the water's own tan is
//               not (a first try at 0xd2c9b6 could not be told from it)
//   far         a pattern 24 m across, eight times the first's, at half its
//               amplitude and twice its speed, gone at 4 km

import { PLAIN_LIGHT, SECOND_WATER_PARTS } from '../../../modules/render-three/index';
import type { LookSettings, SecondWaterPart, SecondWaterSettings } from '../../../modules/render-three/index';

/** The second form of the water, with every part (ADR-013 amendment 1). */
const SECOND_WATER: SecondWaterSettings = {
  clarity: { clearDepth: 0.15, f0: 0.02 },
  reflection: { strength: 1.0, f0: 0.02, nearRoughness: 0.06, farRoughness: 0.3 },
  marks: { fastFrom: 1.5, fastFull: 4.0, frontFrom: 0.05, frontFull: 0.4, color: 0xece7dc, threshold: 0.15, coverage: 0.35 },
  far: { wavelength: 24, amplitude: 0.11, speed: 3.2, goneAtM: 4000 },
};

const BASE: Omit<LookSettings, 'name' | 'level' | 'upscale'> = {
  plain: PLAIN_LIGHT,
  physical: {
    exposure: 0.5,
    sunIntensity: 4.0,
    // A warm white: the sun's light at a low elevation is not the sky's blue.
    sunColor: 0xfff2e2,
    sky: { turbidity: 3.5, rayleigh: 1.2, mieCoefficient: 0.004, mieDirectionalG: 0.8, cloudCoverage: 0.3, cloudDensity: 0.35, cloudElevation: 0.55 },
    environmentIntensity: 0.18,
    terrainRoughness: 0.95,
    solidsRoughness: 0.82,
    waterRoughness: 0.55,
  },
  shadows: { mapSize: 4096, radius: 1.0, bias: -0.0002, normalBias: 0.35 },
  ambientOcclusion: { samples: 16, radius: 3.5, thickness: 1.5, distanceExponent: 1, distanceFallOff: 1, scale: 1, resolutionScale: 1, temporalFiltering: true },
  atmosphere: { showSunDisc: true, haze: { color: 0xb9c6d2, density: 0.00032 } },
  water: {
    form: 'first',
    second: SECOND_WATER,
    roughness: 0.05,
    shallowColor: 0x9a8763,
    deepColor: 0x3f3423,
    depthScale: 1.2,
    ripples: {
      amplitude: 0.22,
      wavelength: 3.0,
      speed: 1.6,
      stillSpeed: 0.5,
      fullSpeed: 1.8,
      stillSlope: 0.0004,
      fullSlope: 0.004,
      shallowDepth: 0.05,
      fullDepth: 0.4,
      fadeFromM: 120,
      goneAtM: 450,
    },
  },
};

/** Form R of D-071: half the resolution each way, TAAU and a sharpening of 0.2, AO at a quarter, shadows drawn once. */
const FORM_R = { sceneScale: 0.5, aoScale: 0.25, sharpness: 0.2, shadowsOnce: true } as const;

export type LookId = 'L0' | 'L4' | 'R' | 'RW2';

export interface ViewerLook {
  readonly id: LookId;
  /** What a person reads. */
  readonly label: string;
  readonly settings: LookSettings;
  /** The water's mesh: every cell, or every second cell (W2). */
  readonly waterMeshStep: 1 | 2;
}

export const LOOKS: readonly ViewerLook[] = [
  {
    id: 'RW2',
    label: 'Full look, lighter (the default)',
    settings: { ...BASE, name: 'R with W2', level: 4, upscale: FORM_R },
    waterMeshStep: 2,
  },
  {
    id: 'R',
    label: 'Full look, half resolution, every water cell',
    settings: { ...BASE, name: 'R', level: 4, upscale: FORM_R },
    waterMeshStep: 1,
  },
  {
    id: 'L4',
    label: 'Full look, full resolution (heaviest)',
    settings: { ...BASE, name: 'L4', level: 4, upscale: null },
    waterMeshStep: 1,
  },
  {
    id: 'L0',
    label: 'Plain (no shadows, no sky)',
    settings: { ...BASE, name: 'L0', level: 0, upscale: null },
    waterMeshStep: 1,
  },
];

export const DEFAULT_LOOK: LookId = 'RW2';

export function lookOf(id: string | null): ViewerLook {
  const found = LOOKS.find((look) => look.id === id);
  if (id !== null && found === undefined) throw new Error(`viewer: a look is one of ${LOOKS.map((look) => look.id).join(', ')}, got "${id}"`);
  return found ?? (LOOKS.find((look) => look.id === DEFAULT_LOOK) as ViewerLook);
}

export type WaterFormId = 'first' | 'second';

export interface WaterForm {
  readonly id: WaterFormId;
  /** What a person reads. */
  readonly label: string;
}

/** The water's two forms, as the viewer offers them; the second is the default since feasibility point F2 (D-083). */
export const WATER_FORMS: readonly WaterForm[] = [
  { id: 'second', label: 'Clear, with the sky (the default)' },
  { id: 'first', label: 'As before, opaque' },
];

export const DEFAULT_WATER: WaterFormId = 'second';

/** The parts of the second form the viewer leaves out unless a driver asks otherwise: the marks (D-082, D-083). */
export const DEFAULT_WATER_WITHOUT: readonly SecondWaterPart[] = ['marks'];

export function waterFormOf(id: string | null): WaterFormId {
  if (id === null) return DEFAULT_WATER;
  const found = WATER_FORMS.find((form) => form.id === id);
  if (found === undefined) throw new Error(`viewer: the water is one of ${WATER_FORMS.map((form) => form.id).join(', ')}, got "${id}"`);
  return found.id;
}

/**
 * The parts of the water's second form left out, from a comma-separated list:
 * with no list (null), the viewer's default, the marks; `none` or an empty
 * list, every part drawn. For a driver; a person leaves out what the default does.
 */
export function waterPartsLeftOut(text: string | null): readonly SecondWaterPart[] {
  if (text === null) return DEFAULT_WATER_WITHOUT;
  if (text === '' || text === 'none') return [];
  return text.split(',').map((part) => {
    const found = SECOND_WATER_PARTS.find((known) => known === part);
    if (found === undefined) throw new Error(`viewer: a part of the water's second form is one of ${SECOND_WATER_PARTS.join(', ')}, got "${part}"`);
    return found;
  });
}

/** A look's settings with the water in a form, and with the parts of the second form a driver leaves out. */
export function settingsWithWater(look: ViewerLook, form: WaterFormId, leftOut: readonly SecondWaterPart[] = []): LookSettings {
  const second: { -readonly [K in keyof SecondWaterSettings]: SecondWaterSettings[K] } = { ...look.settings.water.second };
  for (const part of leftOut) second[part] = null;
  return { ...look.settings, water: { ...look.settings.water, form, second } };
}
