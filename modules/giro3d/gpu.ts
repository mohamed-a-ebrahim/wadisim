// The engine's GPU shared with the lab's renderer (ADR-015, section 6): a
// `WebGPURenderer` forced to its WebGL 2 backend and made on Giro3D's own
// context, which runs the flood's passes and draws the flood's water into
// Giro3D's framebuffer after Giro3D has drawn, with Giro3D's camera, against its
// depth buffer. No texture crosses from one renderer to the other, and nothing
// of the depth is read back to draw it.
//
// Experiment 025's flood.ts (the `lab` way) made a part of the lab. Read in
// three r187 (2026-11-25): the WebGL 2 backend's `context` option, documented
// in its source's JSDoc (`WebGLBackend~Options`, src/renderers/webgl-fallback/
// WebGLBackend.js: "A WebGL 2 rendering context") and not on the docs site;
// `forceWebGL` (docs/pages/WebGPURenderer.html); `Renderer.resetState` and
// `WebGLRenderer.resetState`, "Useful when the rendering context is shared
// with other libraries" (docs/pages/Renderer.html); `autoClear`,
// `outputColorSpace` and `toneMapping` (docs/pages/Renderer.html), with which
// the renderer draws to the canvas itself.
//
// The adapter imports no module: the pass host and the depth field are its
// own declarations, which the flood's objects satisfy by their shape.

import * as THREE from 'three/webgpu';
import { attribute, float, int, ivec2, mix, positionLocal, screenCoordinate, textureLoad, varying, vec3, vec4 } from 'three/tsl';
import type { GridField, GridSpec } from '../../kernel/frame/index';
import type { EngineScene } from './scene';
import { waterGeometry } from './site';

/** What the flood's passes need of a renderer (the shape of `modules/flood`'s `PassHost`). */
export interface FieldPassHost {
  readonly backend: 'webgl2';
  runPass(material: THREE.NodeMaterial, target: THREE.RenderTarget): void;
  readTarget(target: THREE.RenderTarget, x: number, y: number, width: number, height: number): Promise<Float32Array>;
}

/** A depth field on the GPU (the shape of `modules/flood`'s `DepthTexture`): cell (row, col) is texel (col + margin, row + margin). */
export interface DepthField {
  readonly grid: GridSpec;
  readonly margin: number;
  current(): THREE.Texture;
}

export interface WaterOptions {
  readonly depth: DepthField;
  /** The bed the run was made with, on the depth's grid. */
  readonly bed: GridField<Float32Array>;
  /** Under this depth the water is not drawn. */
  readonly minimumDepth: number;
  readonly shallowColor: number;
  readonly deepColor: number;
  /** The depth at which the colour is the deep one. */
  readonly deepAt: number;
}

export interface EngineWater {
  setVisible(on: boolean): void;
  readonly visible: boolean;
  readonly triangles: number;
  /**
   * For a check, outside any frame: the depth as the water reads it, drawn by
   * the lab's renderer into a float target of the grid's size and read once.
   */
  depthAsDrawn(): Promise<Float32Array>;
  dispose(): void;
}

export interface SharedGpu {
  readonly passHost: FieldPassHost;
  /** Runs work on the shared context, each renderer forgetting the other's state around it. */
  bracket<T>(work: () => T): T;
  createWater(options: WaterOptions): EngineWater;
  readonly renderer: THREE.WebGPURenderer;
  dispose(): void;
}

/** Makes the lab's renderer on the engine's context, and draws the waters after every frame of the engine. */
export async function shareGpu(scene: EngineScene): Promise<SharedGpu> {
  const giro = scene.engine.instance.renderer;
  const gl = giro.getContext() as WebGL2RenderingContext;
  const lab = new THREE.WebGPURenderer({ forceWebGL: true, context: gl } as ConstructorParameters<typeof THREE.WebGPURenderer>[0]);
  await lab.init();
  giro.resetState();
  const backendContext = (lab.backend as unknown as { gl?: WebGL2RenderingContext }).gl;
  if (backendContext !== undefined && backendContext !== gl) throw new Error("giro3d: the lab's renderer does not draw on the engine's context");
  // The lab's renderer draws into the canvas itself, with no clear (Renderer.autoClear, outputColorSpace, toneMapping).
  lab.autoClear = false;
  lab.outputColorSpace = THREE.LinearSRGBColorSpace;
  lab.toneMapping = THREE.NoToneMapping;

  const bracket = <T>(work: () => T): T => {
    lab.resetState();
    try {
      return work();
    } finally {
      giro.resetState();
    }
  };

  const quad = new THREE.QuadMesh(new THREE.NodeMaterial());
  const passHost: FieldPassHost = {
    backend: 'webgl2',
    runPass(material, target) {
      quad.material = material;
      lab.setRenderTarget(target);
      quad.render(lab);
      lab.setRenderTarget(null);
    },
    // The lab's host (modules/render-three/host.ts), WebGL 2 branch: rows count from the other end.
    async readTarget(target, x, y, width, height) {
      const pixels = (await lab.readRenderTargetPixelsAsync(target, x, target.height - y - height, width, height)) as Float32Array;
      if (height === 1) return pixels;
      const perRow = pixels.length / height;
      const ordered = new Float32Array(pixels.length);
      for (let row = 0; row < height; row += 1) ordered.set(pixels.subarray((height - 1 - row) * perRow, (height - row) * perRow), row * perRow);
      return ordered;
    },
  };

  const waters = new Set<{ scene: THREE.Scene; mesh: THREE.Mesh; sync: () => void }>();
  const camera = scene.engine.instance.view.camera;
  const stopDrawing = scene.onAfterRender(() => {
    const visible = [...waters].filter((water) => water.mesh.visible);
    if (visible.length === 0) return;
    const canvas = giro.domElement;
    bracket(() => {
      if (lab.getPixelRatio() !== giro.getPixelRatio()) lab.setPixelRatio(giro.getPixelRatio());
      const size = lab.getSize(new THREE.Vector2());
      if (size.x !== canvas.clientWidth || size.y !== canvas.clientHeight) lab.setSize(canvas.clientWidth, canvas.clientHeight, false);
      for (const water of visible) {
        water.sync();
        lab.render(water.scene, camera);
      }
    });
  });

  return {
    passHost,
    bracket,
    renderer: lab,
    createWater(options) {
      const { depth, bed } = options;
      const { nx, ny } = bed.grid;
      const built = waterGeometry(bed);
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(built.positions, 3));
      const cells = new THREE.BufferAttribute(built.cellIndex, 1);
      cells.gpuType = THREE.IntType;
      geometry.setAttribute('cellIndex', cells);
      geometry.setIndex(new THREE.BufferAttribute(built.indices, 1));

      const material = new THREE.MeshBasicNodeMaterial();
      material.side = THREE.DoubleSide;
      const cell = int(attribute('cellIndex', 'uint'));
      const depthNode = textureLoad(depth.current(), ivec2(cell.mod(int(nx)).add(depth.margin), cell.div(int(nx)).add(depth.margin)));
      const value = varying(float(depthNode.x));
      material.positionNode = positionLocal.add(vec3(0, 0, float(depthNode.x)));
      // The output colour space is linear here, so the colours are given as they are shown.
      const shallow = new THREE.Color(options.shallowColor);
      const deep = new THREE.Color(options.deepColor);
      material.colorNode = mix(vec3(shallow.r, shallow.g, shallow.b), vec3(deep.r, deep.g, deep.b), value.div(options.deepAt).clamp(0, 1));
      material.opacityNode = value.greaterThanEqual(options.minimumDepth).select(float(1), float(0));
      material.alphaTest = 0.5;
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = 'flood water';
      mesh.frustumCulled = false;
      mesh.position.set(built.origin.e, built.origin.n, 0);
      mesh.updateMatrixWorld(true);
      const waterScene = new THREE.Scene();
      waterScene.add(mesh);
      const record = {
        scene: waterScene,
        mesh,
        sync: () => {
          (depthNode as unknown as { value: THREE.Texture }).value = depth.current();
        },
      };
      waters.add(record);
      scene.requestFrame();
      return {
        setVisible(on) {
          mesh.visible = on;
          scene.requestFrame();
        },
        get visible() {
          return mesh.visible;
        },
        triangles: built.indices.length / 3,
        async depthAsDrawn() {
          const target = new THREE.RenderTarget(nx, ny, { type: THREE.FloatType, format: THREE.RGBAFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false });
          const check = new THREE.NodeMaterial();
          const at = ivec2(int(screenCoordinate.x).add(depth.margin), int(screenCoordinate.y).add(depth.margin));
          check.fragmentNode = vec4(float(textureLoad(depth.current(), at).x), 0, 0, 1);
          const checkQuad = new THREE.QuadMesh(check);
          bracket(() => {
            lab.setRenderTarget(target);
            checkQuad.render(lab);
            lab.setRenderTarget(null);
          });
          const pixels = (await bracket(() => lab.readRenderTargetPixelsAsync(target, 0, 0, nx, ny))) as Float32Array;
          target.dispose();
          check.dispose();
          // On WebGL 2 the rows of the target count from the other end (readTarget above).
          const out = new Float32Array(nx * ny);
          for (let row = 0; row < ny; row += 1) for (let x = 0; x < nx; x += 1) out[row * nx + x] = pixels[4 * ((ny - 1 - row) * nx + x)] as number;
          return out;
        },
        dispose() {
          waters.delete(record);
          geometry.dispose();
          material.dispose();
          scene.requestFrame();
        },
      };
    },
    dispose() {
      stopDrawing();
      waters.clear();
      lab.dispose();
    },
  };
}
