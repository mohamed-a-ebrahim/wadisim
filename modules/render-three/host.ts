// The scene host: the one place in the lab that owns renderer objects.
//
// It holds the renderer (WebGPURenderer, with its WebGL 2 backend as fallback;
// ADR-003 part 1), the scene, the camera, map-style controls, the lights, the
// render pipeline, the render loop and the frame statistics. It draws meshes it
// is handed as plain typed arrays, keeps feature-state textures, and turns a
// pointer position into a ray that the representations are asked about.
//
// Nothing here knows what a building or a terrain is. Everything that touches
// frame coordinates goes through the frame: east, south and up in the scene
// are taken from it, never assumed.
//
// It also does two things for a simulation, without knowing which (ADR-010,
// part 3; D-046): it runs a pass (a full-target quad with a node material into a
// render target) and reads a float target back, which is the shape the flood
// declares as what it needs from a renderer; and it draws a surface raised and
// coloured by a field that lives in a texture, with no readback. This module
// imports no simulation: the app hands the objects over.
//
// The look (ADR-013): `setLook` sets every light, material, shadow, sky, haze
// and pass to a level of experiment 018, with its numbers (look.ts); `setSun`
// gives the sun's direction. The levels' code is experiment 018's copy of this
// host (experiments/018-visual-feasibility/page/host.ts), as it was measured,
// with the flow of the water taken from the simulation's discharge, the axes
// taken from the frame, and the hooks the experiment lacked. At level 0 a
// frame is what this host drew before step 5.
//
// Read against the installed three, revision 187 (node_modules/three, 0.187.0):
// src/renderers/common/RenderPipeline.js, src/nodes/display/PassNode.js
// (setMRT, setResolutionScale), src/nodes/lighting/ShadowNode.js,
// src/lights/LightShadow.js (autoUpdate, needsUpdate),
// src/renderers/common/Renderer.js (tone mapping applies to the screen only,
// readRenderTargetPixelsAsync), src/renderers/common/extras/PMREMGenerator.js
// (fromScene), src/nodes/fog/Fog.js, src/materials/Material.js
// (polygonOffset), src/core/Object3D.js (visible, castShadow, receiveShadow),
// examples/jsm/objects/SkyMesh.js, examples/jsm/tsl/display/GTAONode.js,
// TRAANode.js, TAAUNode.js and SharpenNode.js; and the documentation pages
// https://threejs.org/docs/pages/QuadMesh.html,
// https://threejs.org/docs/pages/Renderer.html and
// https://threejs.org/docs/pages/TSL.html (read 2026-11-14 and in experiment 018).

import * as THREE from 'three/webgpu';
import {
  attribute,
  builtinAOContext,
  cameraPosition,
  cameraViewMatrix,
  densityFogFactor,
  exp,
  float,
  fog,
  fract,
  int,
  ivec2,
  max,
  min,
  mix,
  mrt,
  mx_noise_vec3,
  normalView,
  output,
  packNormalToRGB,
  pass,
  pmremTexture,
  positionLocal,
  positionWorld,
  sample,
  screenUV,
  smoothstep,
  texture,
  textureLoad,
  time,
  uniform,
  unpackRGBToNormal,
  varying,
  vec2,
  vec3,
  vec4,
  velocity,
} from 'three/tsl';
import { MapControls } from 'three/addons/controls/MapControls.js';
import { SkyMesh } from 'three/addons/objects/SkyMesh.js';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { traa } from 'three/addons/tsl/display/TRAANode.js';
import { taau } from 'three/addons/tsl/display/TAAUNode.js';
import { sharpen } from 'three/addons/tsl/display/SharpenNode.js';
import type { GridField, GridSpec, SpatialFrame, Vec3, WorldPoint } from '../../kernel/frame/index';
import { createPickRay, pickNearest } from '../../kernel/repr/index';
import type { PickRay, PickResult, Representation } from '../../kernel/repr/index';
import { FeatureStateBuffer } from './feature-state';
import type { FeatureState } from './feature-state';
import { PLAIN_LIGHT } from './look';
import type { LookLevel, LookSettings } from './look';

export type Backend = 'webgpu' | 'webgl2';

export interface HostOptions {
  /** The element the canvas is put in. */
  readonly container: HTMLElement;
  readonly frame: SpatialFrame;
  /** Use the WebGL 2 backend even where WebGPU is available. */
  readonly forceWebGL?: boolean;
  /** Multisample antialiasing at level 0. On by default. */
  readonly antialias?: boolean;
  /** A fixed canvas size in CSS pixels. Without it the canvas follows the container. */
  readonly size?: { readonly width: number; readonly height: number };
  /** Device pixels per CSS pixel. The window's own ratio by default. */
  readonly pixelRatio?: number;
}

/** Where the camera is, in frame terms. */
export interface View {
  /** The point the camera looks at. */
  readonly target: WorldPoint;
  /** Bearing of the camera as seen from the target, in degrees clockwise from grid north. */
  readonly azimuthDeg: number;
  /** Angle of the camera above the horizontal, in degrees. 90 is straight down. */
  readonly elevationDeg: number;
  /** Distance from the target to the camera, in metres. */
  readonly distance: number;
}

/** A box in frame coordinates. */
export interface WorldBox {
  readonly minE: number;
  readonly minN: number;
  readonly maxE: number;
  readonly maxN: number;
  readonly minH: number;
  readonly maxH: number;
}

/**
 * A field that lives in a texture: one value per cell of a grid, in the
 * texture's first channel (ADR-010, part 3). Declared here, by the side that
 * draws. Whoever computes the field hands over an object of this shape; this
 * module does not import it.
 */
export interface FieldTexture {
  /** The grid the field lies on, in frame coordinates. */
  readonly grid: GridSpec;
  /** Cell (row, col) is the texel (col + margin, row + margin). */
  readonly margin: number;
  /** The texture that holds the field now. It may be another object after any step. */
  current(): THREE.Texture;
}

/**
 * A flow on the faces of a grid (ADR-013): texel (col + margin, row + margin)
 * holds in x the discharge per unit width through the west face of cell
 * (row, col), in square metres a second, positive toward east, and in y through
 * its north face, positive toward south. Declared here, by the side that draws;
 * the flood's discharge has this shape.
 */
export interface FaceFlowTexture {
  readonly grid: GridSpec;
  readonly margin: number;
  current(): THREE.Texture;
}

export interface FieldLookOptions {
  readonly field: FieldTexture;
  /** A surface is not drawn where the field is under this. */
  readonly minimum: number;
  /** The colour at the minimum, as an sRGB number. Levels 0 to 3. */
  readonly lowColor: number;
  /** The colour at `highAt` and above. Levels 0 to 3. */
  readonly highColor: number;
  readonly highAt: number;
  /** The bed under the field, on its grid: level 4's water takes the slope of the water level from it. */
  readonly bed?: GridField<Float32Array>;
  /** The flow over the field's grid: level 4's ripples move along it, as strong as it is fast. */
  readonly flow?: FaceFlowTexture;
}

/** An image laid on a lit surface by world position, over a box in frame coordinates. */
export interface SurfaceImage {
  readonly source: ImageBitmap | HTMLImageElement | HTMLCanvasElement;
  /** Its first row is the north edge of the box, its first column the west edge. */
  readonly box: { readonly minE: number; readonly minN: number; readonly maxE: number; readonly maxN: number };
}

/** A look: how a surface is coloured. Made by the host, shared by meshes. */
export interface Look {
  readonly kind: 'lit' | 'feature-state' | 'field';
  /** For a lit look with review colours: 0 shows the base colour, 1 the review colours. */
  setReviewMix(amount: number): void;
  /** For a lit look made with an image: whether the image is drawn (from level 1). */
  setImageShown(on: boolean): void;
  dispose(): void;
}

export interface MeshSpec {
  /** Scene coordinates, x y z per vertex, from the frame's bulk conversions. */
  readonly positions: Float32Array;
  readonly indices: Uint32Array;
  /** Unit normals per vertex. Computed from the triangles when left out. */
  readonly normals?: Float32Array;
  readonly look: Look;
  /** The feature index of every vertex. Needed by a feature-state look. */
  readonly featureIndex?: Uint32Array;
  /** A second colour per vertex, linear r g b. Needed by a lit look with review colours. */
  readonly reviewColors?: Float32Array;
  /** The cell of the field's grid every vertex stands on, row-major. Needed by a field look. */
  readonly cellIndex?: Uint32Array;
  /**
   * Shadows, from level 2. A lit or feature-state mesh casts and receives by
   * default, a field mesh receives. A draped surface receives only.
   */
  readonly shadows?: 'cast-and-receive' | 'receive';
}

/** Where a ray meets a mesh. */
export interface MeshHit {
  readonly distance: number;
  readonly position: Vec3;
  /** The three vertices of the triangle that was hit. */
  readonly vertices: readonly [number, number, number];
}

export interface MeshHandle {
  readonly vertices: number;
  readonly triangles: number;
  /**
   * The nearest intersection of the ray with this mesh, or null. With `accept`,
   * the nearest whose triangle it accepts, given the triangle's first vertex:
   * how a hidden feature is passed over. A mesh that is not visible is not hit.
   */
  raycast(ray: PickRay, accept?: (vertex: number) => boolean): MeshHit | null;
  /** Leaves the mesh out of the frame and its picks, or puts it back, without disposing it. */
  setVisible(on: boolean): void;
  readonly visible: boolean;
  /**
   * New positions, and normals if given, for the same vertices: as many as the
   * mesh has, uploaded before the next frame (ADR-014, part 3: bodies that
   * move). Its bounds follow.
   */
  setPositions(positions: Float32Array, normals?: Float32Array): void;
  dispose(): void;
}

export interface FrameInfo {
  /** The frame's timestamp, in milliseconds. */
  readonly timeMs: number;
  /** Time since the previous frame of the loop, or null for the first one. */
  readonly intervalMs: number | null;
  /** Main-thread time inside the render call. Not GPU time. */
  readonly renderCpuMs: number;
  readonly triangles: number;
  readonly drawCalls: number;
}

export interface HostDescription {
  readonly renderer: string;
  readonly backend: Backend;
  readonly threeRevision: string;
  readonly canvas: { cssWidth: number; cssHeight: number; width: number; height: number };
  readonly pixelRatio: number;
  readonly antialias: boolean;
  readonly samples: number;
  readonly gpu: string;
  readonly cameraNear: number;
  readonly cameraFar: number;
  /**
   * The look's name and level, and its form; and the form of level 4's water
   * (ADR-013 amendment 1), null below level 4, which draws no water of its own.
   */
  readonly look: { readonly name: string; readonly level: LookLevel; readonly upscale: boolean; readonly water: 'first' | 'second' | null };
  /** Whether the sun is the one given by `setSun`, or the host's fixed one. */
  readonly sun: 'given' | 'fixed';
}

/** The direction toward the sun in frame terms: east, north, up. */
export interface SunDirection {
  readonly e: number;
  readonly n: number;
  readonly h: number;
}

export interface SceneHost {
  readonly backend: Backend;
  readonly canvas: HTMLCanvasElement;
  readonly frame: SpatialFrame;

  createLitLook(options: { color: number; reviewColors?: boolean; image?: SurfaceImage }): Look;
  createFeatureState(count: number, initialColor: number): FeatureState;
  /** With `draped`, the look is drawn with a polygon offset over the surface under it. */
  createFeatureStateLook(state: FeatureState, options?: { readonly draped?: boolean }): Look;
  /**
   * A look that raises each vertex by the field's value at its cell, straight
   * up, colours it by that value and leaves out what is under the minimum. The
   * field is read from its texture in the vertex stage; nothing is read back.
   */
  createFieldLook(options: FieldLookOptions): Look;
  addMesh(spec: MeshSpec): MeshHandle;

  /**
   * Sets every light, material, shadow, sky, haze and pass to a level with its
   * numbers (ADR-013). Resolves when the new shaders are compiled.
   */
  setLook(settings: LookSettings): Promise<void>;
  readonly look: LookSettings | null;
  /**
   * The sun, as the direction toward it in frame terms; null gives the host's
   * fixed sun. Under the horizon the sun light is off.
   */
  setSun(toward: SunDirection | null): void;
  /** The direction the sun light shines from, in scene coordinates, unit length. */
  sunDirection(): Vec3;
  /** Draws one frame and reads the canvas: RGBA bytes, row by row from the top. */
  readCanvas(): { width: number; height: number; data: Uint8ClampedArray };

  /**
   * Draws a full-target quad with the material into the target, then puts the
   * renderer's own target back. For a simulation's passes; they are not counted
   * in a frame's triangles and draw calls.
   */
  runPass(material: THREE.NodeMaterial, target: THREE.RenderTarget): void;
  /**
   * Reads a rectangle of a float target: `width * height` texels, row by row
   * from row `y`, in the same order on both backends. The array holds as many
   * numbers per texel as the backend returns, the target's own channels first.
   * The read is of the target as it is when this is called.
   */
  readTarget(target: THREE.RenderTarget, x: number, y: number, width: number, height: number): Promise<Float32Array>;

  /** Representations are asked, in the order they were added, when something is picked. */
  addRepresentation(representation: Representation): void;
  removeRepresentation(representation: Representation): void;
  /** Picks at a pointer position in client (viewport) pixels. */
  pickAtClient(clientX: number, clientY: number): PickResult | null;
  pickRay(ray: PickRay): PickResult | null;
  /** The client position of a point, or null when it is behind the camera. */
  clientPointOf(point: WorldPoint): { x: number; y: number } | null;

  setView(view: View): void;
  getView(): View;
  /** Looks at the middle of a box from a bearing and an elevation, far enough to see it whole. */
  setViewToBox(box: WorldBox, azimuthDeg: number, elevationDeg: number): void;

  /** Starts the continuous loop. */
  start(): void;
  stop(): void;
  /** Draws one frame by hand, outside the loop, and returns its statistics. */
  renderFrame(): FrameInfo;
  /** Called before every frame of the loop with the frame's timestamp. */
  beforeFrame(listener: (timeMs: number) => void): () => void;
  /** Called after every frame of the loop. */
  onFrame(listener: (info: FrameInfo) => void): () => void;

  describe(): HostDescription;
  dispose(): void;
}

const radians = (degrees: number): number => (degrees * Math.PI) / 180;
/** An integer node held in 0 to `top`. TSL's min and max take integers; their declared types are of floats. */
const clampInt = (value: unknown, top: number) => min(max(value as never, int(0) as never) as never, int(top) as never) as never;
const vec3Of = (v: THREE.Vector3) => vec3(v.x, v.y, v.z);

type MadeFrom = {
  color?: number;
  reviewColors?: boolean;
  image?: SurfaceImage;
  state?: { texture: THREE.DataTexture; width: number };
  draped?: boolean;
  field?: FieldLookOptions;
};

class LookImpl implements Look {
  readonly kind: Look['kind'];
  /** The material of level 0. */
  readonly material: THREE.NodeMaterial;
  readonly needsFeatureIndex: boolean;
  readonly needsReviewColors: boolean;
  readonly needsCellIndex: boolean;
  readonly #reviewMix: { value: number } | null;
  /** Whether the image is drawn, for a lit look with an image. */
  readonly imageShown: { value: number } = uniform(1) as unknown as { value: number };
  /** The meshes drawn with this look, so that a level can change their material. */
  readonly meshes = new Set<THREE.Mesh>();
  /** Materials of the other levels, made when first asked for. */
  readonly byLevel = new Map<string, THREE.NodeMaterial>();
  /** What this look was made from, for the materials of other levels. */
  readonly made: MadeFrom;

  constructor(
    kind: Look['kind'],
    material: THREE.NodeMaterial,
    needs: { featureIndex: boolean; reviewColors: boolean; cellIndex?: boolean },
    reviewMix: { value: number } | null,
    made: MadeFrom,
  ) {
    this.kind = kind;
    this.material = material;
    this.needsFeatureIndex = needs.featureIndex;
    this.needsReviewColors = needs.reviewColors;
    this.needsCellIndex = needs.cellIndex === true;
    this.#reviewMix = reviewMix;
    this.made = made;
  }

  get reviewMix(): { value: number } | null {
    return this.#reviewMix;
  }

  setReviewMix(amount: number): void {
    if (this.#reviewMix === null) throw new Error('look: this look has no review colours');
    this.#reviewMix.value = Math.min(1, Math.max(0, amount));
  }

  setImageShown(on: boolean): void {
    if (this.made.image === undefined) throw new Error('look: this look has no image');
    this.imageShown.value = on ? 1 : 0;
  }

  dispose(): void {
    this.material.dispose();
    for (const material of this.byLevel.values()) material.dispose();
  }
}

/** Builds the host. The renderer is initialised when this resolves. */
export async function createHost(options: HostOptions): Promise<SceneHost> {
  const { container, frame } = options;
  const antialias = options.antialias ?? true;

  const renderer = new THREE.WebGPURenderer({ antialias, forceWebGL: options.forceWebGL === true });
  // WebGPU starts asynchronously. Nothing is drawn, picked or asked of the renderer
  // before this resolves (Three.js manual, "WebGPURenderer").
  await renderer.init();
  const rendererBackend = renderer.backend as unknown as { isWebGPUBackend?: boolean };
  const backend: Backend = rendererBackend.isWebGPUBackend === true ? 'webgpu' : 'webgl2';

  const canvas = renderer.domElement;
  canvas.style.display = 'block';
  container.appendChild(canvas);
  const pixelRatio = options.pixelRatio ?? window.devicePixelRatio;
  renderer.setPixelRatio(pixelRatio);

  // --- the frame, as the scene sees it. Directions come from the frame, never from
  // an assumption about its axes.
  const { minE, minN, maxE, maxN } = frame.bbox;
  const centre: WorldPoint = { e: (minE + maxE) / 2, n: (minN + maxN) / 2, h: frame.origin.h };
  const local = (point: WorldPoint): THREE.Vector3 => {
    const p = frame.toLocal(point.e, point.n, point.h);
    return new THREE.Vector3(p.x, p.y, p.z);
  };
  const along = (de: number, dn: number, dh: number): THREE.Vector3 =>
    local({ e: centre.e + de, n: centre.n + dn, h: centre.h + dh })
      .sub(local(centre))
      .normalize();
  const up = along(0, 0, 1);
  const east = along(1, 0, 0);
  const south = along(0, -1, 0);
  const diagonal = Math.hypot(maxE - minE, maxN - minN);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(PLAIN_LIGHT.background);

  // Camera planes come from the frame's box, not from a fixed number.
  const near = diagonal / 2000;
  const far = diagonal * 10;
  const camera = new THREE.PerspectiveCamera(45, 1, near, far);
  camera.up.copy(up);

  const controls = new MapControls(camera, canvas);
  controls.minDistance = near * 4;
  controls.maxDistance = diagonal * 4;
  controls.maxPolarAngle = radians(89);

  const offset = (azimuthDeg: number, elevationDeg: number, distance: number): WorldPoint => {
    const horizontal = distance * Math.cos(radians(elevationDeg));
    return {
      e: horizontal * Math.sin(radians(azimuthDeg)),
      n: horizontal * Math.cos(radians(azimuthDeg)),
      h: distance * Math.sin(radians(elevationDeg)),
    };
  };

  // --- the sun and the sky light
  const sun = new THREE.DirectionalLight(0xffffff, PLAIN_LIGHT.sunIntensity);
  scene.add(sun, sun.target);
  const sky = new THREE.HemisphereLight(PLAIN_LIGHT.skyColor, PLAIN_LIGHT.groundColor, PLAIN_LIGHT.skyIntensity);
  sky.position.copy(up);
  scene.add(sky);
  /** The sun given by setSun, in frame terms; null: the fixed sun. */
  let givenSun: { e: number; n: number; h: number } | null = null;
  const fixedToward = (): { e: number; n: number; h: number } => offset(PLAIN_LIGHT.fixedSunAzimuthGridDeg, PLAIN_LIGHT.fixedSunElevationDeg, 1);
  const towardNow = (): { e: number; n: number; h: number } => givenSun ?? fixedToward();
  const sunBelowHorizon = (): boolean => towardNow().h < 0;
  const placeSun = (): void => {
    const toward = towardNow();
    sun.position.copy(local({ e: centre.e + toward.e * diagonal, n: centre.n + toward.n * diagonal, h: centre.h + toward.h * diagonal }));
    sun.target.position.copy(local(centre));
    sun.updateMatrixWorld();
    sun.target.updateMatrixWorld();
  };
  placeSun();

  // --- size
  let cssWidth = 1;
  let cssHeight = 1;
  const applySize = (width: number, height: number): void => {
    cssWidth = Math.max(1, Math.floor(width));
    cssHeight = Math.max(1, Math.floor(height));
    renderer.setSize(cssWidth, cssHeight);
    camera.aspect = cssWidth / cssHeight;
    camera.updateProjectionMatrix();
  };
  let resizeObserver: ResizeObserver | null = null;
  if (options.size) {
    applySize(options.size.width, options.size.height);
  } else {
    applySize(container.clientWidth, container.clientHeight);
    resizeObserver = new ResizeObserver(() => applySize(container.clientWidth, container.clientHeight));
    resizeObserver.observe(container);
  }

  // --- view
  let view: View = { target: centre, azimuthDeg: 180, elevationDeg: 45, distance: diagonal };
  const applyView = (next: View): void => {
    view = next;
    const from = offset(next.azimuthDeg, next.elevationDeg, next.distance);
    controls.target.copy(local(next.target));
    camera.position.copy(local({ e: next.target.e + from.e, n: next.target.n + from.n, h: next.target.h + from.h }));
    // The controls keep the camera looking at the target, and keep north up when
    // the camera is straight above it.
    controls.update();
    camera.updateMatrixWorld();
  };
  applyView(view);

  // --- feature states and looks
  const states: { buffer: FeatureStateBuffer; texture: THREE.DataTexture }[] = [];
  const looks = new Set<LookImpl>();
  const uploadChangedStates = (): void => {
    // One upload per frame and per state, however many features changed.
    for (const { buffer, texture: stateTexture } of states) {
      if (buffer.takeDirty()) stateTexture.needsUpdate = true;
    }
  };

  // --- fields: every texture node that reads a field or a flow, pointed at its
  // current texture before a frame is drawn. Level 4's water reads the depth
  // five times and the flow four.
  // The nodes are kept by the material they belong to, so that a material
  // disposed by a change of look leaves the list with its nodes.
  type FieldNode = { field: { current(): THREE.Texture }; node: { value: THREE.Texture } };
  const fieldNodes = new Map<THREE.NodeMaterial, FieldNode[]>();
  let pendingFieldNodes: FieldNode[] = [];
  // The second form's reads of the sky's environment (ADR-013 amendment 1), by
  // material, pointed at the environment again when it is made again for a
  // new sun.
  type EnvironmentRead = { value: THREE.Texture };
  const environmentReads = new Map<THREE.NodeMaterial, EnvironmentRead[]>();
  let pendingEnvironmentReads: EnvironmentRead[] = [];
  const keepFieldNodes = (material: THREE.NodeMaterial): THREE.NodeMaterial => {
    if (pendingFieldNodes.length > 0) fieldNodes.set(material, pendingFieldNodes);
    if (pendingEnvironmentReads.length > 0) environmentReads.set(material, pendingEnvironmentReads);
    pendingFieldNodes = [];
    pendingEnvironmentReads = [];
    return material;
  };
  const disposeMaterial = (material: THREE.NodeMaterial): void => {
    fieldNodes.delete(material);
    environmentReads.delete(material);
    material.dispose();
  };
  const pointFieldsAtCurrent = (): void => {
    for (const entries of fieldNodes.values()) for (const { field, node } of entries) node.value = field.current();
  };
  const bedTextures = new Map<GridField<Float32Array>, THREE.DataTexture>();
  const bedTextureOf = (bed: GridField<Float32Array>): THREE.DataTexture => {
    const existing = bedTextures.get(bed);
    if (existing) return existing;
    const made = new THREE.DataTexture(new Float32Array(bed.values), bed.grid.nx, bed.grid.ny, THREE.RedFormat, THREE.FloatType);
    made.needsUpdate = true;
    bedTextures.set(bed, made);
    return made;
  };
  const imageTextures = new Map<SurfaceImage, THREE.Texture>();
  const imageTextureOf = (image: SurfaceImage): THREE.Texture => {
    const existing = imageTextures.get(image);
    if (existing) return existing;
    const made = new THREE.Texture(image.source);
    made.colorSpace = THREE.SRGBColorSpace;
    // The first row of the image is the north edge, at v = 0, on both backends.
    made.flipY = false;
    made.anisotropy = 8;
    made.needsUpdate = true;
    imageTextures.set(image, made);
    return made;
  };

  // --- passes
  const idleMaterial = new THREE.NodeMaterial();
  const passQuad = new THREE.QuadMesh(idleMaterial);

  // --- meshes
  const meshes = new Set<THREE.Mesh>();
  const raycaster = new THREE.Raycaster();

  // --- representations and picking
  const representations: Representation[] = [];
  const pointer = new THREE.Vector2();

  // --- the look
  let settings: LookSettings | null = null;
  let level: LookLevel = 0;
  let pipeline: THREE.RenderPipeline | null = null;
  let skyMesh: SkyMesh | null = null;
  let environment: THREE.RenderTarget | null = null;
  /** The sun the environment and the sky were made for. */
  let environmentFor = '';
  let shadowBoxDirty = true;

  const roughnessOf = (kind: Look['kind']): number => {
    const physical = settings?.physical;
    if (!physical) return 1;
    return kind === 'lit' ? physical.terrainRoughness : kind === 'feature-state' ? physical.solidsRoughness : physical.waterRoughness;
  };

  /** The colour node of a lit look: its colour or its image, then its review colours over it. */
  const litColorNode = (look: LookImpl, withImage: boolean) => {
    const made = look.made;
    let base = uniform(new THREE.Color(made.color ?? 0xffffff)) as unknown as ReturnType<typeof vec3>;
    if (withImage && made.image !== undefined) {
      // The image over its box, by the fragment's world position, through the
      // frame's own mapping of the box's corners (architecture 4.2).
      const box = made.image.box;
      const northWest = local({ e: box.minE, n: box.maxN, h: frame.origin.h });
      const southEast = local({ e: box.maxE, n: box.minN, h: frame.origin.h });
      const u = positionWorld.x.sub(northWest.x).div(southEast.x - northWest.x);
      const v = positionWorld.z.sub(northWest.z).div(southEast.z - northWest.z);
      const photo = texture(imageTextureOf(made.image), vec2(u, v)).rgb;
      base = mix(base, photo, look.imageShown as never) as never;
    }
    if (made.reviewColors === true && look.reviewMix !== null) {
      return mix(base, attribute('reviewColor', 'vec3'), look.reviewMix as never);
    }
    return base;
  };

  /** The feature-state colour and its hidden alpha, for any material. */
  const applyFeatureState = (material: THREE.NodeMaterial, state: { texture: THREE.DataTexture; width: number }, draped: boolean): void => {
    // The feature index is an identifier: a per-vertex unsigned integer. The texel
    // is fetched in the vertex stage and handed on without interpolation.
    const index = int(attribute('featureIndex', 'uint'));
    const width = int(state.width);
    const texel = textureLoad(state.texture, ivec2(index.mod(width), index.div(width)));
    material.colorNode = varying(vec3(texel.rgb)).setInterpolation('flat');
    // A hidden feature has alpha 0 in its texel and is discarded, as the field
    // look discards what is under its minimum (ADR-012, section 4).
    material.opacityNode = varying(float(texel.a)).setInterpolation('flat');
    material.alphaTest = 0.5;
    if (draped) {
      material.polygonOffset = true;
      material.polygonOffsetFactor = -2;
      material.polygonOffsetUnits = -4;
    }
  };

  /** The field look's surface: where it is and how deep, the same at every level. */
  const fieldCell = (field: FieldTexture) => {
    const cell = int(attribute('cellIndex', 'uint'));
    const columns = int(field.grid.nx);
    return { c: cell.mod(columns), r: cell.div(columns) };
  };
  const readField = (field: { current(): THREE.Texture }, at: ReturnType<typeof ivec2>) => {
    const node = textureLoad(field.current(), at);
    pendingFieldNodes.push({ field, node: node as unknown as { value: THREE.Texture } });
    return node;
  };

  /** The engine's field look, at level 0 (basic) or lit (levels 1 to 3). */
  const plainFieldMaterial = ({ field, minimum, lowColor, highColor, highAt }: FieldLookOptions, lit: boolean): THREE.NodeMaterial => {
    const material = lit ? new THREE.MeshStandardNodeMaterial({ roughness: roughnessOf('field'), metalness: 0 }) : new THREE.MeshBasicNodeMaterial();
    material.side = THREE.DoubleSide;
    const { c, r } = fieldCell(field);
    const texel = readField(field, ivec2(c.add(field.margin), r.add(field.margin)));
    const value = varying(float(texel.x));
    material.positionNode = positionLocal.add(vec3Of(up).mul(value));
    const low = new THREE.Color(lowColor);
    const high = new THREE.Color(highColor);
    material.colorNode = mix(vec3(low.r, low.g, low.b), vec3(high.r, high.g, high.b), value.sub(minimum).div(highAt - minimum).clamp(0, 1));
    material.opacityNode = value.greaterThanEqual(minimum).select(float(1), float(0));
    material.alphaTest = 0.5;
    return material;
  };

  const ripplesOn = uniform(1);

  /**
   * Level 4's water (experiment 018). Where the water is, and how deep, is the
   * field look's exactly: the same vertex raised by the same depth, the same
   * cells left out. What changes is the shading: colour by depth, a surface
   * that reflects the sky, a normal from the slope of the water level (bed plus
   * depth of the neighbouring cells), and ripples that change that normal only.
   * With a flow they move along it and are as strong as it is fast; without
   * one they follow the slope of the water level, as in experiment 018.
   */
  const waterMaterial = (options: FieldLookOptions, look: LookSettings): THREE.NodeMaterial => {
    const { field, minimum, bed, flow } = options;
    if (!bed) return plainFieldMaterial(options, true);
    const bedTexture = bedTextureOf(bed);
    const water = look.water;
    const material = new THREE.MeshStandardNodeMaterial({ roughness: water.roughness, metalness: 0 });
    material.side = THREE.DoubleSide;
    const { nx, ny, cellSize } = field.grid;
    const { c, r } = fieldCell(field);
    const m = field.margin;
    const depthAt = (dc: number, dr: number) => float(readField(field, ivec2(c.add(dc + m), r.add(dr + m))).x);
    const bedAt = (dc: number, dr: number) => float(textureLoad(bedTexture, ivec2(clampInt(c.add(dc), nx - 1), clampInt(r.add(dr), ny - 1))).x);
    const depth = depthAt(0, 0);
    const level0 = bedAt(0, 0).add(depth);
    // A dry neighbour has no water level: the slope toward it is taken as flat.
    const levelOr = (dc: number, dr: number) => {
      const d = depthAt(dc, dr);
      return d.greaterThanEqual(minimum).select(bedAt(dc, dr).add(d), level0);
    };
    // Columns run east and rows south (architecture 3.1): the slope along each.
    const slopeEast = levelOr(1, 0).sub(levelOr(-1, 0)).div(2 * cellSize);
    const slopeSouth = levelOr(0, 1).sub(levelOr(0, -1)).div(2 * cellSize);
    const value = varying(depth);
    const vNormal = varying(vec3Of(up).sub(vec3Of(east).mul(slopeEast)).sub(vec3Of(south).mul(slopeSouth)).normalize());
    // The flow in the (east, south) plane: the mean of a cell's two faces each
    // way, over its depth, in metres a second. Without a flow, downhill.
    let vFlow;
    if (flow) {
      const fm = flow.margin;
      const here = readField(flow, ivec2(c.add(fm), r.add(fm)));
      const toEast = readField(flow, ivec2(c.add(fm + 1), r.add(fm)));
      const toSouth = readField(flow, ivec2(c.add(fm), r.add(fm + 1)));
      const over = depth.max(minimum);
      vFlow = varying(vec2(float(here.x).add(float(toEast.x)).mul(0.5).div(over), float(here.y).add(float(toSouth.y)).mul(0.5).div(over)));
    } else {
      vFlow = varying(vec2(slopeEast.negate(), slopeSouth.negate()));
    }
    material.positionNode = positionLocal.add(vec3Of(up).mul(depth));
    // Colour by depth.
    const shallow = new THREE.Color(water.shallowColor);
    const deep = new THREE.Color(water.deepColor);
    const share = float(1).sub(exp(value.negate().div(water.depthScale)));
    material.colorNode = mix(vec3(shallow.r, shallow.g, shallow.b), vec3(deep.r, deep.g, deep.b), share);
    material.opacityNode = value.greaterThanEqual(minimum).select(float(1), float(0));
    material.alphaTest = 0.5;
    // Ripples: the shading normal only.
    const rp = water.ripples;
    const amount = vFlow.length();
    const direction = vFlow.div(amount.max(1e-9));
    const moving = flow ? smoothstep(rp.stillSpeed, rp.fullSpeed, amount) : smoothstep(rp.stillSlope, rp.fullSlope, amount);
    const farAway = float(1).sub(smoothstep(rp.fadeFromM, rp.goneAtM, positionWorld.sub(cameraPosition).length()));
    const strength = moving.mul(smoothstep(rp.shallowDepth, rp.fullDepth, value)).mul(farAway).mul(ripplesOn);
    const travel = time.mul(rp.speed / rp.wavelength);
    const phase0 = fract(travel);
    const phase1 = fract(travel.add(0.5));
    // The pattern lies in the (east, south) plane of the scene.
    const p = vec2(positionWorld.dot(vec3Of(east)), positionWorld.dot(vec3Of(south))).div(rp.wavelength);
    const n0 = mx_noise_vec3(vec3(p.sub(direction.mul(phase0)), float(0.0))).xy;
    const n1 = mx_noise_vec3(vec3(p.sub(direction.mul(phase1)), float(7.31))).xy;
    const weight = phase0.mul(2).sub(1).abs();
    const bump = mix(n0, n1, weight).mul(strength).mul(rp.amplitude);
    const worldNormal = vNormal.add(vec3Of(east).mul(bump.x)).add(vec3Of(south).mul(bump.y)).normalize();
    material.normalNode = cameraViewMatrix.mul(vec4(worldNormal, 0)).xyz.normalize();
    return material;
  };

  /**
   * Level 4's water in its second form (ADR-013 amendment 1). Where the water
   * is, and how deep, is the first form's exactly: the same vertex raised by
   * the same depth, and a cell under the minimum discarded by the same
   * comparison on the same varying (a mask in place of the alpha test, so that
   * thin water may be drawn at a low alpha). The colour by depth, the normal
   * from the slope of the water level, the flow and the first pattern of
   * ripples are the first form's. Four parts are added, each left out when its
   * settings are null:
   *   clarity     the ground shows through by (1 - F) exp(-depth / clearDepth),
   *               blended as premultiplied light, the haze applied to it so
   *   reflection  the sky's environment along the reflected ray, by Fresnel, at
   *               its own strength; the ripples that fade with distance become
   *               roughness, which widens the sun's glint
   *   marks       foam where the water is fast, and a front where a neighbour
   *               cell is dry and the water flows toward it
   *   far         a second, longer pattern of ripples, drawn to kilometres
   */
  const secondWaterMaterial = (options: FieldLookOptions, look: LookSettings): THREE.NodeMaterial => {
    const { field, minimum, bed, flow } = options;
    if (!bed) return plainFieldMaterial(options, true);
    const bedTexture = bedTextureOf(bed);
    const water = look.water;
    const { clarity, reflection, marks, far: farPattern } = water.second;
    const material = new THREE.MeshStandardNodeMaterial({ roughness: water.roughness, metalness: 0 });
    material.side = THREE.DoubleSide;
    const { nx, ny, cellSize } = field.grid;
    const { c, r } = fieldCell(field);
    const m = field.margin;
    const depthAt = (dc: number, dr: number) => float(readField(field, ivec2(c.add(dc + m), r.add(dr + m))).x);
    const bedAt = (dc: number, dr: number) => float(textureLoad(bedTexture, ivec2(clampInt(c.add(dc), nx - 1), clampInt(r.add(dr), ny - 1))).x);
    const depth = depthAt(0, 0);
    // The four neighbours' depths, each read once: for the slope and for the front.
    const east1 = depthAt(1, 0);
    const west1 = depthAt(-1, 0);
    const south1 = depthAt(0, 1);
    const north1 = depthAt(0, -1);
    const level0 = bedAt(0, 0).add(depth);
    // A dry neighbour has no water level: the slope toward it is taken as flat.
    const levelOf = (d: ReturnType<typeof float>, dc: number, dr: number) => d.greaterThanEqual(minimum).select(bedAt(dc, dr).add(d), level0);
    const slopeEast = levelOf(east1, 1, 0).sub(levelOf(west1, -1, 0)).div(2 * cellSize);
    const slopeSouth = levelOf(south1, 0, 1).sub(levelOf(north1, 0, -1)).div(2 * cellSize);
    const value = varying(depth);
    const vNormal = varying(vec3Of(up).sub(vec3Of(east).mul(slopeEast)).sub(vec3Of(south).mul(slopeSouth)).normalize());
    // The flow in the (east, south) plane, in metres a second, as the first form's.
    let flowHere;
    if (flow) {
      const fm = flow.margin;
      const here = readField(flow, ivec2(c.add(fm), r.add(fm)));
      const toEast = readField(flow, ivec2(c.add(fm + 1), r.add(fm)));
      const toSouth = readField(flow, ivec2(c.add(fm), r.add(fm + 1)));
      const over = depth.max(minimum);
      flowHere = vec2(float(here.x).add(float(toEast.x)).mul(0.5).div(over), float(here.y).add(float(toSouth.y)).mul(0.5).div(over));
    } else {
      flowHere = vec2(slopeEast.negate(), slopeSouth.negate());
    }
    const vFlow = varying(flowHere);
    // The front, at a vertex: a dry neighbour, and the water flowing toward it.
    let vFront: ReturnType<typeof float> | null = null;
    if (marks && flow) {
      const toward = (d: ReturnType<typeof float>, along: ReturnType<typeof float>) => d.lessThan(minimum).select(smoothstep(marks.frontFrom, marks.frontFull, along), float(0));
      const u = float(flowHere.x);
      const w = float(flowHere.y);
      const front = max(max(toward(east1, u), toward(west1, u.negate() as never)) as never, max(toward(south1, w), toward(north1, w.negate() as never)) as never) as unknown as ReturnType<typeof float>;
      vFront = varying(depth.greaterThanEqual(minimum).select(front, float(0))) as unknown as ReturnType<typeof float>;
    }
    material.positionNode = positionLocal.add(vec3Of(up).mul(depth));
    material.maskNode = value.greaterThanEqual(minimum);
    // Colour by depth, as the first form's.
    const shallow = new THREE.Color(water.shallowColor);
    const deep = new THREE.Color(water.deepColor);
    const share = float(1).sub(exp(value.negate().div(water.depthScale)));
    const body = mix(vec3(shallow.r, shallow.g, shallow.b), vec3(deep.r, deep.g, deep.b), share);
    // The first pattern of ripples, as the first form's.
    const rp = water.ripples;
    const amount = vFlow.length();
    const direction = vFlow.div(amount.max(1e-9));
    const moving = flow ? smoothstep(rp.stillSpeed, rp.fullSpeed, amount) : smoothstep(rp.stillSlope, rp.fullSlope, amount);
    const toCamera = cameraPosition.sub(positionWorld);
    const distance = toCamera.length();
    const farAway = float(1).sub(smoothstep(rp.fadeFromM, rp.goneAtM, distance));
    // How strong the ripples are by the flow and the depth, before the distance.
    const rippled = moving.mul(smoothstep(rp.shallowDepth, rp.fullDepth, value));
    const strength = rippled.mul(farAway).mul(ripplesOn);
    const travel = time.mul(rp.speed / rp.wavelength);
    const phase0 = fract(travel);
    const phase1 = fract(travel.add(0.5));
    const plane = vec2(positionWorld.dot(vec3Of(east)), positionWorld.dot(vec3Of(south)));
    const p = plane.div(rp.wavelength);
    const n0 = mx_noise_vec3(vec3(p.sub(direction.mul(phase0)), float(0.0)));
    const n1 = mx_noise_vec3(vec3(p.sub(direction.mul(phase1)), float(7.31)));
    const weight = phase0.mul(2).sub(1).abs();
    let bump = mix(n0.xy, n1.xy, weight).mul(strength).mul(rp.amplitude);
    if (farPattern) {
      // The second pattern: longer, moving with the flow, drawn to kilometres.
      const travelFar = time.mul(farPattern.speed / farPattern.wavelength);
      const far0 = fract(travelFar);
      const far1 = fract(travelFar.add(0.5));
      const q = plane.div(farPattern.wavelength);
      const m0 = mx_noise_vec3(vec3(q.sub(direction.mul(far0)), float(3.17))).xy;
      const m1 = mx_noise_vec3(vec3(q.sub(direction.mul(far1)), float(11.43))).xy;
      const farStrength = rippled.mul(float(1).sub(smoothstep(farPattern.goneAtM * 0.5, farPattern.goneAtM, distance))).mul(ripplesOn);
      bump = bump.add(mix(m0, m1, far0.mul(2).sub(1).abs()).mul(farStrength).mul(farPattern.amplitude));
    }
    const worldNormal = vNormal.add(vec3Of(east).mul(bump.x)).add(vec3Of(south).mul(bump.y)).normalize();
    material.normalNode = cameraViewMatrix.mul(vec4(worldNormal, 0)).xyz.normalize();
    const toViewer = toCamera.div(distance.max(1e-6));
    const facing = float(1).sub(worldNormal.dot(toViewer).clamp(0, 1));
    const fresnel = (f0: number) => float(f0).add(float(1 - f0).mul(facing.pow(5)));
    // Foam where the water is fast and at the front: the first pattern's third
    // channel where it is drawn, its mean where it has faded.
    let colour = body;
    let foamShare = float(0) as unknown as ReturnType<typeof float>;
    if (marks && flow && vFront !== null) {
      const pattern = mix(n0.z, n1.z, weight);
      const drawn = smoothstep(marks.threshold, marks.threshold + 0.2, pattern);
      const foam = mix(float(marks.coverage), drawn, farAway);
      const where = max(smoothstep(marks.fastFrom, marks.fastFull, amount) as never, vFront as never) as unknown as ReturnType<typeof float>;
      foamShare = foam.mul(where) as unknown as ReturnType<typeof float>;
      const foamColor = new THREE.Color(marks.color);
      colour = mix(body, vec3(foamColor.r, foamColor.g, foamColor.b), foamShare);
    }
    if (reflection) {
      // The ripples no longer drawn become roughness; the sky along the reflected ray at it.
      const roughness = mix(float(reflection.nearRoughness), float(reflection.farRoughness), rippled.mul(float(1).sub(farAway)));
      material.roughnessNode = roughness;
      const reflected = toViewer.negate().reflect(worldNormal);
      if (environment === null) throw new Error('host: the second form of the water needs the sky\'s environment (level 1 and above)');
      const sky = pmremTexture(environment.texture, reflected, roughness);
      pendingEnvironmentReads.push(sky as unknown as EnvironmentRead);
      // The material's own light already reflects the environment at the scene's
      // intensity: what is added brings it to the reflection's strength.
      const added = Math.max(0, reflection.strength - look.physical.environmentIntensity);
      material.emissiveNode = sky.mul(fresnel(reflection.f0)).mul(added).mul(float(1).sub(foamShare));
    }
    if (clarity) {
      // The light the water sends, premultiplied: its reflections whole, its body
      // by the share it hides of the ground; the ground behind it by the share
      // the water lets through. Foam hides the ground.
      const facingFresnel = fresnel(clarity.f0);
      const hidden = float(1).sub(exp(value.negate().div(clarity.clearDepth)));
      const through = float(1).sub(facingFresnel).mul(float(1).sub(hidden));
      material.colorNode = colour.mul(mix(float(1).sub(facingFresnel).mul(hidden), float(1), foamShare));
      material.opacityNode = mix(float(1).sub(through), float(1), foamShare);
      material.transparent = true;
      material.blending = THREE.CustomBlending;
      material.blendEquation = THREE.AddEquation;
      material.blendSrc = THREE.OneFactor;
      material.blendDst = THREE.OneMinusSrcAlphaFactor;
      material.blendSrcAlpha = THREE.OneFactor;
      material.blendDstAlpha = THREE.OneMinusSrcAlphaFactor;
      // A transparent surface drawn from both sides is otherwise drawn twice.
      material.forceSinglePass = true;
      material.depthWrite = true;
      // The haze on premultiplied light: the haze's colour by the water's alpha.
      material.fog = false;
      const haze = new THREE.Color(look.atmosphere.haze.color);
      material.outputNode = vec4(mix(output.rgb, vec3(haze.r, haze.g, haze.b).mul(output.a), densityFogFactor(look.atmosphere.haze.density)), output.a);
    } else {
      material.colorNode = colour;
    }
    return material;
  };

  /** The material of a look at the current level; level 0 is the look's own. */
  const materialFor = (look: LookImpl): THREE.NodeMaterial => {
    if (level === 0 || settings === null) return look.material;
    const current = settings;
    const key = look.kind === 'field' ? (level >= 4 ? 'water' : 'lit') : 'lit';
    const existing = look.byLevel.get(key);
    if (existing) return existing;
    let material: THREE.NodeMaterial;
    if (look.kind === 'lit') {
      const lit = new THREE.MeshStandardNodeMaterial({ roughness: roughnessOf('lit'), metalness: 0 });
      lit.colorNode = litColorNode(look, true) as never;
      material = lit;
    } else if (look.kind === 'feature-state') {
      const state = look.made.state;
      if (!state) throw new Error('look: no state');
      const lit = new THREE.MeshStandardNodeMaterial({ roughness: roughnessOf('feature-state'), metalness: 0 });
      applyFeatureState(lit, state, look.made.draped === true);
      material = lit;
    } else {
      const field = look.made.field;
      if (!field) throw new Error('look: no field');
      material = keepFieldNodes(key === 'water' ? (current.water.form === 'second' ? secondWaterMaterial(field, current) : waterMaterial(field, current)) : plainFieldMaterial(field, true));
    }
    look.byLevel.set(key, material);
    return material;
  };

  const castsShadow = (mesh: THREE.Mesh): boolean => (mesh.userData['shadows'] as MeshSpec['shadows']) === 'cast-and-receive';
  const setMeshMaterials = (): void => {
    for (const look of looks) {
      const material = materialFor(look);
      for (const mesh of look.meshes) {
        mesh.material = material;
        const shadows = level >= 2;
        mesh.castShadow = shadows && castsShadow(mesh);
        mesh.receiveShadow = shadows;
      }
    }
  };

  /** The shadow camera covers every mesh that casts, seen from the sun. */
  const fitShadow = (): void => {
    shadowBoxDirty = false;
    const box = new THREE.Box3();
    for (const mesh of meshes) {
      if (!mesh.visible || !castsShadow(mesh) || mesh.geometry.boundingBox === null) continue;
      box.union(mesh.geometry.boundingBox);
    }
    if (box.isEmpty()) return;
    const shadowCamera = sun.shadow.camera as THREE.OrthographicCamera;
    shadowCamera.position.copy(sun.position);
    shadowCamera.lookAt(sun.target.position);
    shadowCamera.updateMatrixWorld();
    const toLight = shadowCamera.matrixWorldInverse;
    const bounds = new THREE.Box3();
    for (const x of [box.min.x, box.max.x]) {
      for (const y of [box.min.y, box.max.y]) {
        for (const z of [box.min.z, box.max.z]) bounds.expandByPoint(new THREE.Vector3(x, y, z).applyMatrix4(toLight));
      }
    }
    shadowCamera.left = bounds.min.x;
    shadowCamera.right = bounds.max.x;
    shadowCamera.bottom = bounds.min.y;
    shadowCamera.top = bounds.max.y;
    shadowCamera.near = Math.max(0.1, -bounds.max.z - 10);
    shadowCamera.far = -bounds.min.z + 10;
    shadowCamera.updateProjectionMatrix();
    sun.shadow.needsUpdate = true;
  };

  const makeSky = (look: LookSettings, sunDisc: boolean): SkyMesh => {
    const mesh = new SkyMesh();
    mesh.scale.setScalar(far * 0.5);
    const model = look.physical.sky;
    mesh.turbidity.value = model.turbidity;
    mesh.rayleigh.value = model.rayleigh;
    mesh.mieCoefficient.value = model.mieCoefficient;
    mesh.mieDirectionalG.value = model.mieDirectionalG;
    mesh.cloudCoverage.value = model.cloudCoverage;
    mesh.cloudDensity.value = model.cloudDensity;
    mesh.cloudElevation.value = model.cloudElevation;
    mesh.showSunDisc.value = sunDisc ? 1 : 0;
    return mesh;
  };
  /** The sky's sun, through the frame. */
  const pointSky = (mesh: SkyMesh): void => {
    const toward = towardNow();
    mesh.sunPosition.value.copy(along(toward.e, toward.n, toward.h));
  };

  /** The environment light from the sky model, made again when the sun or the sky's numbers change. */
  const ensureEnvironment = (look: LookSettings): void => {
    const toward = towardNow();
    const key = JSON.stringify([toward, look.physical.sky]);
    if (environment !== null && key === environmentFor) return;
    environment?.dispose();
    const envScene = new THREE.Scene();
    const envSky = makeSky(look, false);
    pointSky(envSky);
    envScene.add(envSky);
    const generator = new THREE.PMREMGenerator(renderer);
    environment = generator.fromScene(envScene);
    generator.dispose();
    envSky.geometry.dispose();
    (envSky.material as THREE.Material).dispose();
    environmentFor = key;
    scene.environment = environment.texture;
    for (const reads of environmentReads.values()) for (const read of reads) read.value = environment.texture;
  };

  const buildPipeline = (look: LookSettings): THREE.RenderPipeline | null => {
    if (look.level === 0) return null;
    const renderPipeline = new THREE.RenderPipeline(renderer);
    if (look.level <= 2) {
      // The scene at one sample, its velocity beside it, resolved by TRAA.
      const scenePass = pass(scene, camera, { samples: 0 });
      scenePass.setMRT(mrt({ output, velocity }));
      const resolved = traa(scenePass.getTextureNode('output'), scenePass.getTextureNode('depth'), scenePass.getTextureNode('velocity'), camera);
      resolved.useSubpixelCorrection = false;
      renderPipeline.outputNode = resolved;
      return renderPipeline;
    }
    // Level 3 and above: the r187 example's pipeline. A pre-pass for normals,
    // depth and velocity; GTAO from it; the scene pass with the ambient
    // occlusion in its ambient term; TRAA, which also resolves GTAO's temporal
    // noise, or TAAU in form R.
    const upscale = look.level === 4 ? look.upscale : null;
    const prePass = pass(scene, camera, { samples: 0 });
    prePass.transparent = false;
    if (upscale) prePass.setResolutionScale(upscale.sceneScale);
    prePass.setMRT(mrt({ output: packNormalToRGB(normalView), velocity }));
    const prePassNormal = sample((uv) => unpackRGBToNormal(prePass.getTextureNode().sample(uv)));
    const prePassDepth = prePass.getTextureNode('depth');
    const prePassVelocity = prePass.getTextureNode('velocity');
    prePass.getTexture('output').type = THREE.UnsignedByteType;
    const scenePass = pass(scene, camera, { samples: 0 });
    if (upscale) scenePass.setResolutionScale(upscale.sceneScale);
    const aoSettings = look.ambientOcclusion;
    const aoPass = ao(prePassDepth, prePassNormal, camera);
    aoPass.resolutionScale = upscale ? upscale.aoScale : aoSettings.resolutionScale;
    aoPass.samples.value = aoSettings.samples;
    aoPass.radius.value = aoSettings.radius;
    aoPass.thickness.value = aoSettings.thickness;
    aoPass.distanceExponent.value = aoSettings.distanceExponent;
    aoPass.distanceFallOff.value = aoSettings.distanceFallOff;
    aoPass.scale.value = aoSettings.scale;
    aoPass.useTemporalFiltering = aoSettings.temporalFiltering;
    scenePass.contextNode = builtinAOContext(aoPass.getTextureNode().sample(screenUV).r);
    if (upscale) {
      // Form R (D-071): the r187 example webgpu_upscaling_taau.html, on level 4's pipeline.
      const upscaled = taau(scenePass.getTextureNode('output'), prePassDepth, prePassVelocity, camera);
      renderPipeline.outputNode = sharpen(upscaled.getTextureNode(), upscale.sharpness);
      return renderPipeline;
    }
    const resolved = traa(scenePass, prePassDepth, prePassVelocity, camera);
    resolved.useSubpixelCorrection = false;
    renderPipeline.outputNode = resolved;
    return renderPipeline;
  };

  /** Lights, sky and haze for the level and the sun now. */
  const applyLights = (): void => {
    placeSun();
    const look = settings;
    const night = sunBelowHorizon();
    if (look === null || level === 0) {
      const plain = look?.plain ?? PLAIN_LIGHT;
      sun.intensity = night ? 0 : plain.sunIntensity;
      sun.color.set(0xffffff);
      sky.intensity = plain.skyIntensity;
      sky.color.set(plain.skyColor);
      sky.groundColor.set(plain.groundColor);
      renderer.toneMapping = THREE.NoToneMapping;
      renderer.toneMappingExposure = 1;
      scene.environment = null;
      scene.background = new THREE.Color(plain.background);
      scene.fogNode = null;
      if (skyMesh !== null) scene.remove(skyMesh);
      return;
    }
    sun.intensity = night ? 0 : look.physical.sunIntensity;
    sun.color.set(look.physical.sunColor);
    sky.intensity = 0;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = look.physical.exposure;
    ensureEnvironment(look);
    scene.environmentIntensity = look.physical.environmentIntensity;
    if (level >= 4) {
      if (skyMesh === null) skyMesh = makeSky(look, look.atmosphere.showSunDisc);
      pointSky(skyMesh);
      if (skyMesh.parent === null) scene.add(skyMesh);
      scene.background = null;
      scene.fogNode = fog(vec3(...new THREE.Color(look.atmosphere.haze.color).toArray()), densityFogFactor(look.atmosphere.haze.density));
    } else {
      if (skyMesh !== null) scene.remove(skyMesh);
      scene.background = new THREE.Color(look.plain.background);
      scene.fogNode = null;
    }
  };

  const applyShadows = (): void => {
    const look = settings;
    const on = look !== null && level >= 2;
    renderer.shadowMap.enabled = on;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    sun.castShadow = on;
    if (!on || look === null) return;
    sun.shadow.mapSize.set(look.shadows.mapSize, look.shadows.mapSize);
    sun.shadow.radius = look.shadows.radius;
    sun.shadow.bias = look.shadows.bias;
    sun.shadow.normalBias = look.shadows.normalBias;
    sun.shadow.autoUpdate = !(level === 4 && look.upscale?.shadowsOnce === true);
    fitShadow();
  };

  const compile = async (): Promise<void> => {
    pointFieldsAtCurrent();
    // Every material the scene draws, with the level's lights and fog.
    await renderer.compileAsync(scene, camera);
  };

  // --- loop
  const beforeListeners = new Set<(timeMs: number) => void>();
  const frameListeners = new Set<(info: FrameInfo) => void>();
  let previousTime: number | null = null;
  let running = false;

  const draw = (timeMs: number, intervalMs: number | null): FrameInfo => {
    uploadChangedStates();
    pointFieldsAtCurrent();
    if (shadowBoxDirty && renderer.shadowMap.enabled) fitShadow();
    // The statistics count from the frame's start, and a simulation's passes
    // come before the scene: what the scene itself drew is the difference.
    const trianglesBefore = renderer.info.render.triangles;
    const drawCallsBefore = renderer.info.render.drawCalls;
    const started = performance.now();
    if (pipeline === null) renderer.render(scene, camera);
    else pipeline.render();
    const renderCpuMs = performance.now() - started;
    return {
      timeMs,
      intervalMs,
      renderCpuMs,
      triangles: renderer.info.render.triangles - trianglesBefore,
      drawCalls: renderer.info.render.drawCalls - drawCallsBefore,
    };
  };

  const tick = (timeMs: number): void => {
    for (const listener of beforeListeners) listener(timeMs);
    const info = draw(timeMs, previousTime === null ? null : timeMs - previousTime);
    previousTime = timeMs;
    for (const listener of frameListeners) listener(info);
  };

  const readCanvasElement = document.createElement('canvas');
  const readContext = readCanvasElement.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D;

  let disposed = false;

  return {
    backend,
    canvas,
    frame,

    get look() {
      return settings;
    },

    createLitLook({ color, reviewColors = false, image }): Look {
      const material = new THREE.MeshStandardNodeMaterial({ roughness: 1, metalness: 0 });
      let reviewMix: { value: number } | null = null;
      if (reviewColors) {
        const base = uniform(new THREE.Color(color));
        const amount = uniform(0);
        reviewMix = amount;
        material.colorNode = mix(base, attribute('reviewColor', 'vec3'), amount);
      } else {
        material.color.set(color);
      }
      const look = new LookImpl('lit', material, { featureIndex: false, reviewColors }, reviewMix, { color, reviewColors, ...(image ? { image } : {}) });
      looks.add(look);
      return look;
    },

    createFeatureState(count: number, initialColor: number): FeatureState {
      const buffer = new FeatureStateBuffer(count, initialColor);
      const stateTexture = new THREE.DataTexture(buffer.data, buffer.width, buffer.height, THREE.RGBAFormat, THREE.UnsignedByteType);
      stateTexture.needsUpdate = true;
      buffer.takeDirty();
      states.push({ buffer, texture: stateTexture });
      return buffer;
    },

    createFeatureStateLook(state: FeatureState, lookOptions?: { readonly draped?: boolean }): Look {
      const entry = states.find((candidate) => candidate.buffer === state);
      if (entry === undefined) throw new Error('look: this feature state was not made by this host');
      const draped = lookOptions?.draped === true;
      const material = new THREE.MeshStandardNodeMaterial({ roughness: 1, metalness: 0 });
      const made = { state: { texture: entry.texture, width: entry.buffer.width }, draped };
      applyFeatureState(material, made.state, draped);
      const look = new LookImpl('feature-state', material, { featureIndex: true, reviewColors: false }, null, made);
      looks.add(look);
      return look;
    },

    createFieldLook(fieldOptions: FieldLookOptions): Look {
      if (!(fieldOptions.highAt > fieldOptions.minimum)) throw new Error('look: a field look needs highAt above its minimum');
      const { field, bed, flow } = fieldOptions;
      if (bed && (bed.grid.nx !== field.grid.nx || bed.grid.ny !== field.grid.ny)) throw new Error('look: the bed must lie on the grid of the field');
      if (flow && (flow.grid.nx !== field.grid.nx || flow.grid.ny !== field.grid.ny)) throw new Error('look: the flow must lie on the grid of the field');
      const material = keepFieldNodes(plainFieldMaterial(fieldOptions, false));
      const look = new LookImpl('field', material, { featureIndex: false, reviewColors: false, cellIndex: true }, null, { field: fieldOptions });
      looks.add(look);
      return look;
    },

    async setLook(next: LookSettings): Promise<void> {
      if (next.upscale !== null && next.level !== 4) throw new Error('host: an upscale is a form of level 4');
      // Materials of another level's numbers are made again.
      if (settings !== null && JSON.stringify(settings) !== JSON.stringify(next)) {
        for (const look of looks) {
          for (const material of look.byLevel.values()) disposeMaterial(material);
          look.byLevel.clear();
        }
        skyMesh = null;
        environmentFor = '';
      }
      settings = next;
      level = next.level;
      ripplesOn.value = 1;
      applyLights();
      applyShadows();
      setMeshMaterials();
      pipeline?.dispose();
      pipeline = buildPipeline(next);
      await compile();
    },

    setSun(toward: SunDirection | null): void {
      if (toward !== null) {
        const length = Math.hypot(toward.e, toward.n, toward.h);
        if (!(Math.abs(length - 1) < 1e-6)) throw new Error('host: the sun is a direction of length 1');
      }
      givenSun = toward === null ? null : { e: toward.e, n: toward.n, h: toward.h };
      applyLights();
      if (renderer.shadowMap.enabled) fitShadow();
    },

    sunDirection(): Vec3 {
      const d = sun.position.clone().sub(sun.target.position).normalize();
      return { x: d.x, y: d.y, z: d.z };
    },

    readCanvas() {
      renderer.info.reset();
      draw(performance.now(), null);
      readCanvasElement.width = canvas.width;
      readCanvasElement.height = canvas.height;
      readContext.drawImage(canvas, 0, 0);
      const image = readContext.getImageData(0, 0, canvas.width, canvas.height);
      return { width: image.width, height: image.height, data: image.data };
    },

    runPass(material: THREE.NodeMaterial, target: THREE.RenderTarget): void {
      passQuad.material = material;
      renderer.setRenderTarget(target);
      passQuad.render(renderer);
      renderer.setRenderTarget(null);
    },

    async readTarget(target: THREE.RenderTarget, x: number, y: number, width: number, height: number): Promise<Float32Array> {
      if (backend === 'webgpu') {
        return (await renderer.readRenderTargetPixelsAsync(target, x, y, width, height)) as Float32Array;
      }
      // On the WebGL 2 backend a target's rows count from its other end
      // (measured in experiment 008): the rectangle is asked for from there, and
      // its rows are put back in order.
      const pixels = (await renderer.readRenderTargetPixelsAsync(target, x, target.height - y - height, width, height)) as Float32Array;
      if (height === 1) return pixels;
      const perRow = pixels.length / height;
      const ordered = new Float32Array(pixels.length);
      for (let row = 0; row < height; row += 1) {
        ordered.set(pixels.subarray((height - 1 - row) * perRow, (height - row) * perRow), row * perRow);
      }
      return ordered;
    },

    addMesh(spec: MeshSpec): MeshHandle {
      const look = spec.look as LookImpl;
      if (!looks.has(look)) throw new Error('mesh: the look was not made by this host');
      const vertexCount = spec.positions.length / 3;
      if (!Number.isInteger(vertexCount)) throw new Error('mesh: positions must hold x, y, z triples');
      if (spec.indices.length % 3 !== 0) throw new Error('mesh: indices must hold triangles');

      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(spec.positions, 3));
      geometry.setIndex(new THREE.BufferAttribute(spec.indices, 1));
      if (spec.normals) {
        if (spec.normals.length !== spec.positions.length) throw new Error('mesh: one normal per vertex is needed');
        geometry.setAttribute('normal', new THREE.BufferAttribute(spec.normals, 3));
      } else {
        geometry.computeVertexNormals();
      }
      if (look.needsFeatureIndex) {
        if (!spec.featureIndex || spec.featureIndex.length !== vertexCount) {
          throw new Error('mesh: a feature-state look needs one feature index per vertex');
        }
        const featureIndex = new THREE.BufferAttribute(spec.featureIndex, 1);
        featureIndex.gpuType = THREE.IntType;
        geometry.setAttribute('featureIndex', featureIndex);
      }
      if (look.needsReviewColors) {
        if (!spec.reviewColors || spec.reviewColors.length !== spec.positions.length) {
          throw new Error('mesh: a look with review colours needs one colour per vertex');
        }
        geometry.setAttribute('reviewColor', new THREE.BufferAttribute(spec.reviewColors, 3));
      }
      if (look.needsCellIndex) {
        if (!spec.cellIndex || spec.cellIndex.length !== vertexCount) {
          throw new Error('mesh: a field look needs one cell index per vertex');
        }
        const cellIndex = new THREE.BufferAttribute(spec.cellIndex, 1);
        cellIndex.gpuType = THREE.IntType;
        geometry.setAttribute('cellIndex', cellIndex);
      }
      // Both are used to reject a ray early. The renderer does not compute the box itself.
      geometry.computeBoundingBox();
      geometry.computeBoundingSphere();

      const mesh = new THREE.Mesh(geometry, materialFor(look));
      mesh.matrixAutoUpdate = false;
      // A field look moves its vertices in the vertex stage, so the box of the
      // positions it was given says nothing about where it is drawn.
      if (look.needsCellIndex) mesh.frustumCulled = false;
      const shadows = spec.shadows ?? (look.kind === 'field' ? 'receive' : 'cast-and-receive');
      mesh.userData['shadows'] = shadows;
      mesh.castShadow = level >= 2 && shadows === 'cast-and-receive';
      mesh.receiveShadow = level >= 2;
      scene.add(mesh);
      meshes.add(mesh);
      look.meshes.add(mesh);
      if (shadows === 'cast-and-receive') shadowBoxDirty = true;

      return {
        vertices: vertexCount,
        triangles: spec.indices.length / 3,
        get visible() {
          return mesh.visible;
        },
        raycast(ray: PickRay, accept?: (vertex: number) => boolean): MeshHit | null {
          if (!mesh.visible) return null;
          raycaster.ray.origin.set(ray.origin.x, ray.origin.y, ray.origin.z);
          raycaster.ray.direction.set(ray.direction.x, ray.direction.y, ray.direction.z);
          raycaster.near = 0;
          raycaster.far = Number.POSITIVE_INFINITY;
          // Every hit, nearest first (Raycaster.intersectObject sorts them).
          const hits = raycaster.intersectObject(mesh, false);
          const hit = accept === undefined ? hits[0] : hits.find((candidate) => candidate.face && accept(candidate.face.a));
          if (hit === undefined || !hit.face) return null;
          return {
            distance: hit.distance,
            position: { x: hit.point.x, y: hit.point.y, z: hit.point.z },
            vertices: [hit.face.a, hit.face.b, hit.face.c],
          };
        },
        setVisible(on: boolean): void {
          if (mesh.visible === on) return;
          mesh.visible = on;
          if (castsShadow(mesh)) shadowBoxDirty = true;
          sun.shadow.needsUpdate = true;
        },
        setPositions(positions: Float32Array, normals?: Float32Array): void {
          if (positions.length !== vertexCount * 3) throw new Error(`mesh: ${vertexCount * 3} position values are needed, got ${positions.length}`);
          // A changed attribute is uploaded again when its version rises (needsUpdate; three r187).
          const position = geometry.getAttribute('position') as THREE.BufferAttribute;
          (position.array as Float32Array).set(positions);
          position.needsUpdate = true;
          if (normals !== undefined) {
            if (normals.length !== positions.length) throw new Error('mesh: one normal per vertex is needed');
            const normal = geometry.getAttribute('normal') as THREE.BufferAttribute;
            (normal.array as Float32Array).set(normals);
            normal.needsUpdate = true;
          }
          geometry.computeBoundingBox();
          geometry.computeBoundingSphere();
          if (castsShadow(mesh)) {
            shadowBoxDirty = true;
            sun.shadow.needsUpdate = true;
          }
        },
        dispose(): void {
          scene.remove(mesh);
          meshes.delete(mesh);
          look.meshes.delete(mesh);
          geometry.dispose();
          if (castsShadow(mesh)) shadowBoxDirty = true;
          sun.shadow.needsUpdate = true;
        },
      };
    },

    addRepresentation(representation: Representation): void {
      if (!representations.includes(representation)) representations.push(representation);
    },

    removeRepresentation(representation: Representation): void {
      const at = representations.indexOf(representation);
      if (at >= 0) representations.splice(at, 1);
    },

    pickAtClient(clientX: number, clientY: number): PickResult | null {
      const rect = canvas.getBoundingClientRect();
      pointer.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
      if (Math.abs(pointer.x) > 1 || Math.abs(pointer.y) > 1) return null;
      camera.updateMatrixWorld();
      raycaster.setFromCamera(pointer, camera);
      const { origin, direction } = raycaster.ray;
      const ray = createPickRay({ x: origin.x, y: origin.y, z: origin.z }, { x: direction.x, y: direction.y, z: direction.z });
      return pickNearest(representations, ray, frame);
    },

    pickRay(ray: PickRay): PickResult | null {
      return pickNearest(representations, ray, frame);
    },

    clientPointOf(point: WorldPoint): { x: number; y: number } | null {
      camera.updateMatrixWorld();
      const projected = local(point).project(camera);
      if (projected.z < -1 || projected.z > 1) return null;
      const rect = canvas.getBoundingClientRect();
      return {
        x: rect.left + ((projected.x + 1) / 2) * rect.width,
        y: rect.top + ((1 - projected.y) / 2) * rect.height,
      };
    },

    setView(next: View): void {
      applyView(next);
    },

    getView(): View {
      return view;
    },

    setViewToBox(box: WorldBox, azimuthDeg: number, elevationDeg: number): void {
      applyView({
        target: { e: (box.minE + box.maxE) / 2, n: (box.minN + box.maxN) / 2, h: (box.minH + box.maxH) / 2 },
        azimuthDeg,
        elevationDeg,
        distance: 1.15 * Math.hypot(box.maxE - box.minE, box.maxN - box.minN, box.maxH - box.minH),
      });
    },

    start(): void {
      if (running || disposed) return;
      running = true;
      previousTime = null;
      // The renderer's own loop. It also resets the renderer's frame statistics.
      void renderer.setAnimationLoop(tick);
    },

    stop(): void {
      if (!running) return;
      running = false;
      void renderer.setAnimationLoop(null);
    },

    renderFrame(): FrameInfo {
      // Outside its own loop the renderer does not reset its frame statistics
      // (experiment 003), so the host does.
      renderer.info.reset();
      return draw(performance.now(), null);
    },

    beforeFrame(listener: (timeMs: number) => void): () => void {
      beforeListeners.add(listener);
      return () => beforeListeners.delete(listener);
    },

    onFrame(listener: (info: FrameInfo) => void): () => void {
      frameListeners.add(listener);
      return () => frameListeners.delete(listener);
    },

    describe(): HostDescription {
      let gpu = 'unknown';
      const gl = (renderer.backend as unknown as { gl?: WebGL2RenderingContext }).gl;
      if (backend === 'webgl2' && gl) {
        const extension = gl.getExtension('WEBGL_debug_renderer_info');
        gpu = String(gl.getParameter(extension ? extension.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
      } else {
        const device = (renderer.backend as unknown as { device?: { adapterInfo?: { vendor?: string; architecture?: string } } }).device;
        const info = device?.adapterInfo;
        if (info) gpu = `vendor "${info.vendor ?? ''}", architecture "${info.architecture ?? ''}"`;
      }
      return {
        renderer: 'WebGPURenderer',
        backend,
        threeRevision: THREE.REVISION,
        canvas: { cssWidth, cssHeight, width: canvas.width, height: canvas.height },
        pixelRatio,
        antialias,
        samples: renderer.samples,
        gpu,
        cameraNear: near,
        cameraFar: far,
        look: { name: settings?.name ?? 'level 0', level, upscale: level === 4 && settings?.upscale != null, water: level === 4 && settings !== null ? settings.water.form : null },
        sun: givenSun === null ? 'fixed' : 'given',
      };
    },

    dispose(): void {
      if (disposed) return;
      disposed = true;
      running = false;
      void renderer.setAnimationLoop(null);
      resizeObserver?.disconnect();
      controls.dispose();
      for (const mesh of meshes) {
        scene.remove(mesh);
        mesh.geometry.dispose();
      }
      meshes.clear();
      for (const look of looks) look.dispose();
      looks.clear();
      for (const { texture: stateTexture } of states) stateTexture.dispose();
      states.length = 0;
      for (const bedTexture of bedTextures.values()) bedTexture.dispose();
      for (const imageTexture of imageTextures.values()) imageTexture.dispose();
      fieldNodes.clear();
      idleMaterial.dispose();
      representations.length = 0;
      pipeline?.dispose();
      environment?.dispose();
      renderer.dispose();
      canvas.remove();
    },
  };
}
