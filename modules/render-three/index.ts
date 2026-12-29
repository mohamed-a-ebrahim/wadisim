// modules/render-three: the scene host on Three.js. The only module that owns
// renderer objects (docs/ARCHITECTURE.md section 2; docs/adr/003, part 1).
// It imports Three.js through `three/webgpu` and `three/tsl` only.

export type {
  Backend,
  FaceFlowTexture,
  FieldLookOptions,
  FieldTexture,
  FrameInfo,
  HostDescription,
  HostOptions,
  Look,
  MeshHandle,
  MeshHit,
  MeshSpec,
  SceneHost,
  SunDirection,
  SurfaceImage,
  View,
  WorldBox,
} from './host';
export { createHost } from './host';
export type {
  AmbientOcclusionSettings,
  AtmosphereSettings,
  LookLevel,
  LookSettings,
  PhysicalLight,
  PlainLight,
  RippleSettings,
  SecondWaterPart,
  SecondWaterSettings,
  ShadowSettings,
  SkyModel,
  UpscaleSettings,
  WaterClaritySettings,
  WaterFarSettings,
  WaterLookSettings,
  WaterMarkSettings,
  WaterReflectionSettings,
} from './look';
export { PLAIN_LIGHT, SECOND_WATER_PARTS } from './look';

export type { FeatureState, FeatureStateLayout } from './feature-state';
export { FEATURE_STATE_WIDTH, featureStateLayout, linearColor } from './feature-state';
