// Item 3: the lab's flood, `modules/flood` as it is, over the whole domain, in
// the same page and frame as Giro3D, its water among the buildings. Experiment
// 024's flood.ts with one version of three (item 5) and a second way to draw the
// water.
//
// One three.js: the lab's 0.187.0 for Giro3D, the page and the flood
// (vite.config.ts). Giro3D renders with three's WebGLRenderer and takes no
// other (InstanceOptions.renderer, experiment 024). The flood's passes are node
// materials, which only three's WebGPURenderer runs. So the flood gets a
// WebGPURenderer on its WebGL 2 backend, made on Giro3D's own WebGL 2 context,
// as in experiment 024: the `context` option of the WebGL 2 backend (the JSDoc
// of WebGLBackend~Options in three 0.187.0, src/renderers/webgl-fallback/
// WebGLBackend.js: "A WebGL 2 rendering context"; the docs site has no page for
// WebGLBackend, docs/pages/WebGLBackend.html is a 404 again on 2026-11-25, and
// its WebGPURenderer~Options do not list `context`), `forceWebGL`
// (docs/pages/WebGPURenderer.html), and each renderer forgetting the other's
// state before it draws (Renderer.resetState, WebGLRenderer.resetState).
//
// Two ways to draw the water (URL `water=`):
// - `lab` (the default): the lab's renderer draws the water into Giro3D's own
//   framebuffer, after Giro3D has drawn its scene and before the frame is shown
//   (Giro3D's `after-render` event, apidoc InstanceEvents), with Giro3D's own
//   camera, which is an object of the same three. Giro3D draws straight to the
//   canvas with a linear depth buffer (its renderer/c3DEngine.js: render() sets
//   the render target to null; logarithmicDepthBuffer defaults to false), so
//   the water is tested against the depth of Giro3D's buildings and terrain in
//   the same buffer. The lab's renderer does not clear (Renderer.autoClear,
//   docs/pages/Renderer.html: "The target can be the canvas (default
//   framebuffer)"), and it draws to the canvas itself rather than through a
//   target of its own when it has no tone mapping and its output colour space
//   is the working one (Renderer.outputColorSpace, Renderer.toneMapping; that
//   these choose the path is in Renderer.js, needsFrameBufferTarget). The water
//   reads the flood's depth texture by TSL's textureLoad, as the lab's own host
//   does (modules/render-three/host.ts, readField). No texture crosses from one
//   renderer to the other, so nothing undocumented is needed.
// - `giro`: experiment 024's way: the water a ShaderMaterial in Giro3D's scene,
//   sampling the flood's texture through an ExternalTexture whose WebGLTexture
//   is the backend's record of it, Backend.get(texture).textureGPU, a key three
//   does not document. Kept for comparison.
//
// Nothing of the depth is read back to draw it in either way.

import * as THREE from 'three/webgpu';
import { attribute, float, int, ivec2, mix, positionLocal, screenCoordinate, textureLoad, varying, vec3, vec4 } from 'three/tsl';
import { BufferAttribute, BufferGeometry, Color, DataTexture, ExternalTexture, FloatType, GLSL3, Mesh, NearestFilter, OrthographicCamera, PlaneGeometry, RedFormat, RGBAFormat, Scene, ShaderMaterial, WebGLRenderTarget } from 'three';
import type { Camera, WebGLRenderer } from 'three';
import { blockMean } from '../../../kernel/frame/index';
import type { GridField } from '../../../kernel/frame/index';
import { blockedCells, coarsenBlocked, constantTable, createGpuFlood } from '../../../modules/flood/index';
import type { BoundarySegment, Edge, FloodInputs, GpuFlood, PassHost } from '../../../modules/flood/index';
import type { SolidsOfView } from '../../../modules/query/index';
import type { Site } from '../../../modules/io-site/index';
import { numberColumn, polygonsOf } from '../../../kernel/store/index';

/** A run file, as the viewer reads it (apps/viewer/src/flood.ts, RunFile). */
export interface RunFile {
  readonly siteId: string;
  readonly inflow: { readonly edge: string; readonly from: number; readonly to: number; readonly discharge: number; readonly rampSeconds: number };
  readonly outflow: string;
  readonly depthCap: number;
  readonly stabiliserDepth: number;
  readonly manning: number;
}

/** The flood's inputs from a run file, as the viewer's runFileParams and floodRequestFrom make them (arrival depth 0.10, D-078). */
export function inputsOfRun(run: RunFile): FloodInputs {
  const whole = { from: -Number.MAX_VALUE, to: Number.MAX_VALUE };
  const edges: Edge[] = ['north', 'east', 'south', 'west'];
  if (run.outflow !== 'all') throw new Error('flood: this trial reads outflow=all only');
  const boundaries: BoundarySegment[] = edges.map((edge) => ({ edge, ...whole, kind: 'outflow' as const }));
  const { edge, from, to, discharge, rampSeconds } = run.inflow;
  const table = rampSeconds > 0 ? { times: [0, rampSeconds], values: [0, discharge] } : constantTable(discharge);
  boundaries.push({ edge: edge as Edge, from, to, kind: 'inflow', discharge: table });
  return { arrivalDepth: 0.1, boundaries, rain: null, manning: run.manning, depthCap: run.depthCap, stabiliserDepth: run.stabiliserDepth };
}

/**
 * The drawn solids, as the solids module would give them for the base view:
 * every building part with a top above its base and a building, its polygons
 * in frame coordinates (experiment 024; the solids module also leaves out a
 * part whose roof fails its triangulation's area check, which this trial does not).
 */
export function solidsOf(site: Site): SolidsOfView[] {
  const parts = site.store.layer('building_parts');
  const base = numberColumn(parts, 'hBase').values;
  const top = numberColumn(parts, 'hTop').values;
  const building = numberColumn(parts, 'building').values;
  const drawn: { rings: Float64Array[]; feature: number }[] = [];
  for (let part = 0; part < parts.count; part += 1) {
    const feature = building[part] as number;
    if (!((top[part] as number) > (base[part] as number)) || !Number.isInteger(feature) || feature < 0) continue;
    for (const rings of polygonsOf(parts.geometryAt(part))) drawn.push({ rings, feature });
  }
  return [{ featureLayer: 'buildings', drawn }];
}

export type WaterWay = 'lab' | 'giro';

export interface SharedFlood {
  readonly flood: GpuFlood;
  readonly bed: GridField<Float32Array>;
  readonly blocked: Uint8Array;
  readonly solids: SolidsOfView[];
  readonly factor: number;
  readonly way: WaterWay;
  /** The water's mesh: in Giro3D's scene (`giro`) or in the lab's own scene (`lab`). */
  readonly water: Mesh;
  /** Steps on the shared context, each renderer forgetting the other's state. */
  step(count: number): number;
  /** Any other call of the flood on the shared context, bracketed the same way. */
  bracket<T>(work: () => T): T;
  /** Points the water at the depth texture of the last step. */
  syncWater(): void;
  /** `lab`: draws the water into Giro3D's framebuffer with Giro3D's camera, after Giro3D has drawn. `giro`: nothing. */
  drawWater(camera: Camera): void;
// count: checks begin (code for the driver and the checks, not the slice)
  /** Reads, once and outside any frame, the depth as the water samples it: for the check of the texel mapping. */
  depthAsDrawn(giro: WebGLRenderer): Promise<Float32Array>;
// count: checks end
  readonly lab: THREE.WebGPURenderer;
  /** Milliseconds of the set-up's stages. */
  readonly timings: Record<string, number>;
}

const MINIMUM_DEPTH_M = 0.01;
const SHALLOW = new Color(0x8cc7f2);
const DEEP = new Color(0x0a2e8c);

export async function createSharedFlood(giro: WebGLRenderer, site: Site, run: RunFile, factor: number, way: WaterWay): Promise<SharedFlood> {
  const timings: Record<string, number> = {};
  const timed = <T>(name: string, work: () => T): T => {
    const start = performance.now();
    try {
      return work();
    } finally {
      timings[name] = performance.now() - start;
    }
  };
  const gl = giro.getContext() as WebGL2RenderingContext;
  const lab = new THREE.WebGPURenderer({ forceWebGL: true, context: gl } as ConstructorParameters<typeof THREE.WebGPURenderer>[0]);
  await lab.init();
  giro.resetState();
  const quad = new THREE.QuadMesh(new THREE.NodeMaterial());
  const host: PassHost = {
    backend: 'webgl2',
    runPass(material, target) {
      quad.material = material;
      lab.setRenderTarget(target);
      quad.render(lab);
      lab.setRenderTarget(null);
    },
    // The viewer's host (modules/render-three/host.ts), WebGL 2 branch: rows count from the other end.
    async readTarget(target, x, y, width, height) {
      const pixels = (await lab.readRenderTargetPixelsAsync(target, x, target.height - y - height, width, height)) as Float32Array;
      if (height === 1) return pixels;
      const perRow = pixels.length / height;
      const ordered = new Float32Array(pixels.length);
      for (let row = 0; row < height; row += 1) ordered.set(pixels.subarray((height - 1 - row) * perRow, (height - row) * perRow), row * perRow);
      return ordered;
    },
  };

  const shared = <T>(work: () => T): T => {
    lab.resetState();
    try {
      return work();
    } finally {
      giro.resetState();
    }
  };

  const bed = timed('blockMean', () => blockMean(site.terrain.heights, factor));
  const solids = timed('solids', () => solidsOf(site));
  const fine = timed('blockedCells', () => blockedCells(site.terrain.heights.grid, solids.flatMap((entry) => entry.drawn.map((drawn) => drawn.rings))));
  const { blocked } = timed('coarsenBlocked', () => coarsenBlocked(site.terrain.heights.grid, fine, factor));
  const flood = timed('createGpuFlood', () => shared(() => createGpuFlood(host, { bed, blocked }, inputsOfRun(run))));

  // The water: one vertex per cell of the simulation grid, placed at the grid's
  // north-west corner (x east, y north, z up, Giro3D's scene).
  const { grid } = bed;
  const { nx, ny, cellSize } = grid;
  const margin = flood.depthTexture.margin;
  const H = ny + 2 * margin;
  const geometry = timed('waterGeometry', () => {
    const positions = new Float32Array(nx * ny * 3);
    const cells = new Float32Array(nx * ny * 2);
    const cellIndex = new Uint32Array(nx * ny);
    for (let row = 0; row < ny; row += 1) {
      for (let col = 0; col < nx; col += 1) {
        const k = row * nx + col;
        positions[3 * k] = (col + 0.5) * cellSize;
        positions[3 * k + 1] = -(row + 0.5) * cellSize;
        positions[3 * k + 2] = way === 'lab' ? (bed.values[k] as number) : 0;
        cells[2 * k] = col;
        cells[2 * k + 1] = row;
        cellIndex[k] = k;
      }
    }
    const indices = new Uint32Array((nx - 1) * (ny - 1) * 6);
    let n = 0;
    for (let row = 0; row < ny - 1; row += 1) {
      for (let col = 0; col < nx - 1; col += 1) {
        const a = row * nx + col;
        indices.set([a, a + nx, a + 1, a + 1, a + nx, a + nx + 1], n);
        n += 6;
      }
    }
    const built = new BufferGeometry();
    built.setAttribute('position', new BufferAttribute(positions, 3));
    if (way === 'giro') {
      built.setAttribute('cell', new BufferAttribute(cells, 2));
    } else {
      const attributeOfCell = new BufferAttribute(cellIndex, 1);
      attributeOfCell.gpuType = THREE.IntType;
      built.setAttribute('cellIndex', attributeOfCell);
    }
    built.setIndex(new BufferAttribute(indices, 1));
    return built;
  });

  let water: Mesh;
  let syncWater: () => void;
  let drawWater: (camera: Camera) => void = () => {};
  let fetchForCheck: string;
  let depthMapForCheck: ExternalTexture | null = null;
  if (way === 'lab') {
    // The lab's renderer draws into the canvas itself, with no clear.
    lab.autoClear = false;
    lab.outputColorSpace = THREE.LinearSRGBColorSpace;
    lab.toneMapping = THREE.NoToneMapping;
    const material = new THREE.MeshBasicNodeMaterial();
    material.side = THREE.DoubleSide;
    const cell = int(attribute('cellIndex', 'uint'));
    const c = cell.mod(int(nx));
    const r = cell.div(int(nx));
    const depthNode = textureLoad(flood.depthTexture.current(), ivec2(c.add(margin), r.add(margin)));
    const depth = float(depthNode.x);
    const value = varying(depth);
    material.positionNode = positionLocal.add(vec3(0, 0, depth));
    // The output colour space is linear here, so the colours are given as they are shown.
    material.colorNode = mix(vec3(SHALLOW.r, SHALLOW.g, SHALLOW.b), vec3(DEEP.r, DEEP.g, DEEP.b), value.div(4).clamp(0, 1));
    material.opacityNode = value.greaterThanEqual(MINIMUM_DEPTH_M).select(float(1), float(0));
    material.alphaTest = 0.5;
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = 'flood water';
    mesh.frustumCulled = false;
    mesh.position.set(grid.westE, grid.northN, 0);
    mesh.updateMatrixWorld(true);
    const waterScene = new THREE.Scene();
    waterScene.add(mesh);
    water = mesh as unknown as Mesh;
    syncWater = () => {
      (depthNode as unknown as { value: THREE.Texture }).value = flood.depthTexture.current();
    };
    drawWater = (camera) => {
      if (!mesh.visible) return;
      const canvas = giro.domElement;
      shared(() => {
        if (lab.getPixelRatio() !== giro.getPixelRatio()) lab.setPixelRatio(giro.getPixelRatio());
        const size = lab.getSize(new THREE.Vector2());
        if (size.x !== canvas.clientWidth || size.y !== canvas.clientHeight) lab.setSize(canvas.clientWidth, canvas.clientHeight, false);
        lab.render(waterScene, camera);
      });
    };
    fetchForCheck = '';
  } else {
    const bedTexture = new DataTexture(bed.values, nx, ny, RedFormat, FloatType);
    bedTexture.minFilter = NearestFilter;
    bedTexture.magFilter = NearestFilter;
    bedTexture.needsUpdate = true;
    const depthTexture = new ExternalTexture(null);
    depthMapForCheck = depthTexture;
    // The key three does not document: only this way uses it.
    const textureOf = (texture: THREE.Texture): WebGLTexture | null =>
      ((lab.backend as unknown as { get(object: unknown): { textureGPU?: WebGLTexture } }).get(texture).textureGPU ?? null);
    // The flood's targets on WebGL 2 keep cell row r at texel row H - 1 - (r + margin): the rows count from the other end.
    const fetchDepth = /* glsl */ `
      float depthAt(vec2 cell) {
        ivec2 t = ivec2(int(cell.x) + ${margin}, ${H - 1} - (int(cell.y) + ${margin}));
        return texelFetch(depthMap, t, 0).r;
      }`;
    fetchForCheck = fetchDepth;
    const material = new ShaderMaterial({
      glslVersion: GLSL3,
      uniforms: { depthMap: { value: depthTexture }, bedMap: { value: bedTexture }, shallow: { value: SHALLOW }, deep: { value: DEEP } },
      vertexShader: /* glsl */ `
        uniform sampler2D depthMap;
        uniform sampler2D bedMap;
        in vec2 cell;
        out float vDepth;
        ${fetchDepth}
        void main() {
          float depth = depthAt(cell);
          float bedHeight = texelFetch(bedMap, ivec2(cell), 0).r;
          vDepth = depth;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position.xy, bedHeight + depth, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 shallow;
        uniform vec3 deep;
        in float vDepth;
        out highp vec4 fragColour;
        void main() {
          if (vDepth < ${MINIMUM_DEPTH_M.toFixed(3)}) discard;
          fragColour = vec4(mix(shallow, deep, clamp(vDepth / 4.0, 0.0, 1.0)), 1.0);
        }`,
    });
    water = new Mesh(geometry, material);
    water.name = 'flood water';
    water.frustumCulled = false;
    water.position.set(grid.westE, grid.northN, 0);
    water.updateMatrixWorld(true);
    syncWater = () => {
      depthTexture.sourceTexture = textureOf(flood.depthTexture.current());
    };
  }

  return {
    flood,
    bed,
    blocked,
    solids,
    factor,
    way,
    water,
    lab,
    timings,
    step(count) {
      return shared(() => flood.advance(count).stepsTaken);
    },
    bracket: shared,
    syncWater,
    drawWater,
// count: checks begin (code for the driver and the checks, not the slice)
    async depthAsDrawn(renderer) {
      syncWater();
      if (way === 'giro') return readDrawnGiro(renderer, depthMapForCheck as ExternalTexture, nx, ny, fetchForCheck);
      return readDrawnLab(lab, shared, flood.depthTexture.current(), nx, ny, margin);
    },
// count: checks end
  };
}

// count: checks begin (code for the driver and the checks, not the slice)
/** `giro`: the water's own depthAt, drawn by Giro3D's renderer into a float target of the grid's size and read once. */
function readDrawnGiro(renderer: WebGLRenderer, depthMap: ExternalTexture, nx: number, ny: number, fetchDepth: string): Float32Array {
  const target = new WebGLRenderTarget(nx, ny, { type: FloatType, format: RGBAFormat, minFilter: NearestFilter, magFilter: NearestFilter, depthBuffer: false });
  const scene = new Scene();
  const quad = new Mesh(
    new PlaneGeometry(2, 2),
    new ShaderMaterial({
      glslVersion: GLSL3,
      uniforms: { depthMap: { value: depthMap } },
      vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: /* glsl */ `
        uniform sampler2D depthMap;
        out highp vec4 fragColour;
        ${fetchDepth}
        void main() {
          vec2 cell = vec2(floor(gl_FragCoord.x), float(${ny - 1}) - floor(gl_FragCoord.y));
          fragColour = vec4(depthAt(cell), 0.0, 0.0, 1.0);
        }`,
    }),
  );
  quad.frustumCulled = false;
  scene.add(quad);
  renderer.setRenderTarget(target);
  renderer.render(scene, new OrthographicCamera());
  const pixels = new Float32Array(nx * ny * 4);
  renderer.readRenderTargetPixels(target, 0, 0, nx, ny, pixels);
  renderer.setRenderTarget(null);
  target.dispose();
  const out = new Float32Array(nx * ny);
  for (let y = 0; y < ny; y += 1) for (let x = 0; x < nx; x += 1) out[(ny - 1 - y) * nx + x] = pixels[4 * (y * nx + x)] as number;
  return out;
}

/**
 * `lab`: the water's own read of the depth (textureLoad at cell plus margin),
 * drawn by the lab's renderer into a float target of the grid's size and read
 * once: a pass of the lab's host, so its rows are the flood's (readTarget's order).
 */
async function readDrawnLab(lab: THREE.WebGPURenderer, shared: <T>(work: () => T) => T, depth: THREE.Texture, nx: number, ny: number, margin: number): Promise<Float32Array> {
  const target = new THREE.RenderTarget(nx, ny, { type: THREE.FloatType, format: THREE.RGBAFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false });
  const material = new THREE.NodeMaterial();
  const at = ivec2(int(screenCoordinate.x).add(margin), int(screenCoordinate.y).add(margin));
  material.fragmentNode = vec4(float(textureLoad(depth, at).x), 0, 0, 1);
  const quad = new THREE.QuadMesh(material);
  shared(() => {
    lab.setRenderTarget(target);
    quad.render(lab);
    lab.setRenderTarget(null);
  });
  const pixels = (await shared(() => lab.readRenderTargetPixelsAsync(target, 0, 0, nx, ny))) as Float32Array;
  target.dispose();
  // On WebGL 2 the rows of the target count from the other end (the viewer's readTarget).
  const out = new Float32Array(nx * ny);
  for (let row = 0; row < ny; row += 1) for (let x = 0; x < nx; x += 1) out[row * nx + x] = pixels[4 * ((ny - 1 - row) * nx + x)] as number;
  return out;
}
// count: checks end
