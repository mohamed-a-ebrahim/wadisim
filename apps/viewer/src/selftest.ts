// The viewer's self-test mode (?selftest=1): functions a driving script calls in
// the page to run the checks of the step's verification, on whichever backend the
// page was opened with.
//
// Nothing of a site is written here. Identities, points and expected values come
// from the driving script, which keeps them in its experiment folder; this file
// asks the modules and returns what they say. The checks on solids run on the
// first solids declaration of the site's manifest: a "feature" below is what a
// pick on those solids returns. Frames are drawn through the host, which owns the
// loop and the frame statistics.

import { createPickRay, rayDown } from '../../../kernel/repr/index';
import { cellIndexAt } from '../../../kernel/frame/index';
import type { PickRay, PickResult } from '../../../kernel/repr/index';
import type { WorldPoint } from '../../../kernel/frame/index';
import type { FrameInfo, View } from '../../../modules/render-three/index';
import type { Walls } from '../../../modules/solids/index';
import type { Scene } from './composition';
import type { Coupling } from './coupling';
import type { FloodControl } from './flood';
import type { TrafficControl, TrafficRun } from './traffic';

interface Extras {
  readonly loadTimings: unknown;
  readonly lastPointerPick: () => unknown;
  readonly setMaskView: (on: boolean) => void;
  /** Empties the panel and removes the selection, as if nothing had been clicked. */
  readonly clearPick: () => void;
}

function summary(values: readonly number[]): { count: number; median: number; p95: number; max: number; min: number; mean: number } {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (p: number): number => {
    if (sorted.length === 0) return Number.NaN;
    const position = (sorted.length - 1) * p;
    const low = Math.floor(position);
    const high = Math.ceil(position);
    return (sorted[low] as number) + ((sorted[high] as number) - (sorted[low] as number)) * (position - low);
  };
  return {
    count: sorted.length,
    median: at(0.5),
    p95: at(0.95),
    max: sorted[sorted.length - 1] ?? Number.NaN,
    min: sorted[0] ?? Number.NaN,
    mean: sorted.reduce((sum, value) => sum + value, 0) / sorted.length,
  };
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function installSelfTest(scene: Scene, extras: Extras): void {
  const { site, host, terrain } = scene;
  const frame = site.frame;
  // The solids the checks run on. A site that declares none has none to check.
  const primary = scene.solids[0] ?? null;
  const solids = new Proxy({} as NonNullable<typeof primary>['representation'], {
    get(_target, property) {
      if (primary === null) throw new Error('self-test: this site declares no solids');
      const value = Reflect.get(primary.representation, property) as unknown;
      return typeof value === 'function' ? value.bind(primary.representation) : value;
    },
  });
  const featureLayer = (): string => {
    if (primary === null) throw new Error('self-test: this site declares no solids');
    return primary.featureLayer;
  };

  // Rays that go straight down start above everything the terrain holds.
  const ceiling = (): number => (terrain.bounds()?.maxH ?? 0) + 1000;
  const pickDownAt = (e: number, n: number): PickResult | null => host.pickRay(rayDown(frame, e, n, ceiling()));

  // Reading the canvas the user sees: the frame is drawn by the host, copied to a
  // 2D canvas in the same task, and read there.
  const readCanvas = document.createElement('canvas');
  const readContext = readCanvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D;
  const drawAndRead = (): { info: FrameInfo; pixelAt: (clientX: number, clientY: number) => [number, number, number] } => {
    const info = host.renderFrame();
    readCanvas.width = host.canvas.width;
    readCanvas.height = host.canvas.height;
    readContext.drawImage(host.canvas, 0, 0);
    const rect = host.canvas.getBoundingClientRect();
    return {
      info,
      pixelAt(clientX: number, clientY: number): [number, number, number] {
        const x = Math.floor(((clientX - rect.left) / rect.width) * readCanvas.width);
        const y = Math.floor(((clientY - rect.top) / rect.height) * readCanvas.height);
        const data = readContext.getImageData(x, y, 1, 1).data;
        return [data[0] as number, data[1] as number, data[2] as number];
      },
    };
  };

  const api = {
    /** What is running: the site, the renderer, the two representations. */
    describe() {
      return {
        siteId: site.manifest.siteId,
        frame: { horizontalCrs: frame.horizontalCrs, verticalDatum: frame.verticalDatum, origin: frame.origin, bbox: frame.bbox },
        layers: Object.fromEntries(site.store.layerNames.map((name) => [name, site.store.layer(name).count])),
        host: host.describe(),
        terrain: terrain.stats,
        terrainFactor: scene.terrainFactor,
        terrainBounds: terrain.bounds(),
        primarySolids: primary === null ? null : primary.representation.stats,
        solids: scene.solids.map((entry) => ({
          declaration: entry.declaration,
          featureLayer: entry.featureLayer,
          stats: entry.representation.stats,
        })),
        maskClasses: site.terrain.maskClasses,
        loadTimings: extras.loadTimings,
        window: { innerWidth: window.innerWidth, innerHeight: window.innerHeight, devicePixelRatio: window.devicePixelRatio },
        visibilityState: document.visibilityState,
        userAgent: navigator.userAgent,
      };
    },

    /** Check 1: a ray straight down on the top of each feature's highest solid. */
    pickSolidsByRay(ids: readonly string[]) {
      return ids.map((id) => {
        const point = solids.roofPoint(id);
        if (point === null) return { id, point: null, got: null, position: null };
        const pick = pickDownAt(point.e, point.n);
        return { id, point, got: pick?.feature ?? null, position: pick?.position ?? null };
      });
    },

    /** The roof point of a feature, as the solids module gives it. */
    roofPoint(id: string): WorldPoint | null {
      return solids.roofPoint(id);
    },

    /** Check 3: rays straight down at the given points. */
    pickDown(points: readonly { e: number; n: number }[]) {
      return points.map(({ e, n }) => {
        const pick = pickDownAt(e, n);
        return pick === null ? null : { feature: pick.feature, position: pick.position };
      });
    },

    /** Check 4: the vertices of the mesh on one footprint point of a solid. */
    meshVertices(requests: readonly { solidId: string; pointIndex: number }[]) {
      return requests.map(({ solidId, pointIndex }) => solids.meshVerticesAt(solidId, pointIndex));
    },

    /** Puts the camera straight above a point and says where the point is on screen. */
    lookDownAt(point: WorldPoint, distance: number) {
      host.setView({ target: point, azimuthDeg: 180, elevationDeg: 90, distance });
      host.renderFrame();
      return host.clientPointOf(point);
    },

    setView(view: View) {
      host.setView(view);
      host.renderFrame();
      return host.getView();
    },

    /** Looks at the whole terrain from a bearing and an elevation. */
    viewAll(azimuthDeg: number, elevationDeg: number) {
      const bounds = terrain.bounds();
      if (bounds !== null) host.setViewToBox(bounds, azimuthDeg, elevationDeg);
      host.renderFrame();
      return host.getView();
    },

    clientPointOf(point: WorldPoint) {
      return host.clientPointOf(point);
    },

    /** What the last real pointer click picked, and how many clicks there were. */
    lastPointerPick() {
      return extras.lastPointerPick();
    },

    /** Removes the selection and empties the panel. */
    clearPick() {
      extras.clearPick();
      host.renderFrame();
    },

    select(id: string | null) {
      solids.select(id === null ? null : { layer: featureLayer(), id });
      return solids.selected;
    },

    setMaskView(on: boolean) {
      extras.setMaskView(on);
      host.renderFrame();
    },

    /** Draws a frame through the host and reads canvas pixels at client positions. */
    readPixels(points: readonly { x: number; y: number }[]) {
      const { info, pixelAt } = drawAndRead();
      return { info, pixels: points.map(({ x, y }) => pixelAt(x, y)) };
    },

    /**
     * Selection through the state texture, read from the canvas: the pixel on a
     * feature's roof before it is selected, while it is, and after; and a pixel on
     * a second feature that must not change.
     */
    selectionPixels(id: string, otherId: string, distance: number) {
      const point = solids.roofPoint(id);
      const other = solids.roofPoint(otherId);
      if (point === null || other === null) return null;
      host.setView({ target: point, azimuthDeg: 180, elevationDeg: 90, distance });
      solids.select(null);
      const before = drawAndRead();
      const here = host.clientPointOf(point);
      const there = host.clientPointOf(other);
      if (here === null || there === null) return null;
      const result = { here, there, before: before.pixelAt(here.x, here.y), otherBefore: before.pixelAt(there.x, there.y) };
      solids.select({ layer: featureLayer(), id });
      const during = drawAndRead();
      const selected = { during: during.pixelAt(here.x, here.y), otherDuring: during.pixelAt(there.x, there.y) };
      solids.select(null);
      const after = drawAndRead();
      return { ...result, ...selected, after: after.pixelAt(here.x, here.y), otherAfter: after.pixelAt(there.x, there.y) };
    },

    /**
     * The time of one pick at each of `count` pointer positions. The positions are
     * where seeded points spread over the terrain's extent appear on screen, so
     * every pick has something under it.
     */
    measurePicks(count: number, seed: number) {
      const random = mulberry32(seed);
      const bounds = terrain.bounds();
      const rect = host.canvas.getBoundingClientRect();
      const times: number[] = [];
      let solidHits = 0;
      let terrainHits = 0;
      let misses = 0;
      let offScreen = 0;
      while (bounds !== null && times.length < count && offScreen < 50 * count) {
        const at = host.clientPointOf({
          e: bounds.minE + random() * (bounds.maxE - bounds.minE),
          n: bounds.minN + random() * (bounds.maxN - bounds.minN),
          h: (bounds.minH + bounds.maxH) / 2,
        });
        if (at === null || at.x < rect.left || at.x >= rect.right || at.y < rect.top || at.y >= rect.bottom) {
          offScreen += 1;
          continue;
        }
        const started = performance.now();
        const pick = host.pickAtClient(at.x, at.y);
        times.push(performance.now() - started);
        if (pick === null) misses += 1;
        else if (pick.feature === null) terrainHits += 1;
        else solidHits += 1;
      }
      return { ms: summary(times), solidHits, terrainHits, misses, offScreen, view: host.getView() };
    },

    /**
     * Frame time on a fixed orbit around the middle of the terrain: the camera's
     * bearing depends on time only. Frames are the host's own loop.
     */
    orbit(seconds: number, warmupSeconds: number, elevationDeg: number, distanceFactor: number) {
      return new Promise((resolve) => {
        const bounds = terrain.bounds();
        if (bounds === null) {
          resolve(null);
          return;
        }
        host.setViewToBox(bounds, 180, elevationDeg);
        const base = host.getView();
        const distance = base.distance * distanceFactor;
        let first = -1;
        let recordingFrom = -1;
        const intervals: number[] = [];
        const renderMs: number[] = [];
        let last: FrameInfo | null = null;
        const stopBefore = host.beforeFrame((timeMs) => {
          if (first < 0) first = timeMs;
          const recording = timeMs - first >= warmupSeconds * 1000;
          if (recording && recordingFrom < 0) recordingFrom = timeMs;
          const elapsed = recording ? timeMs - recordingFrom : 0;
          host.setView({ ...base, distance, azimuthDeg: 180 + (360 * elapsed) / (seconds * 1000) });
        });
        const stopAfter = host.onFrame((info) => {
          if (recordingFrom < 0) return;
          if (info.timeMs > recordingFrom && info.intervalMs !== null) intervals.push(info.intervalMs);
          renderMs.push(info.renderCpuMs);
          last = info;
          if (info.timeMs - recordingFrom >= seconds * 1000) {
            stopBefore();
            stopAfter();
            const interval = summary(intervals);
            resolve({
              seconds,
              warmupSeconds,
              elevationDeg,
              distance,
              frames: renderMs.length,
              framesPerSecond: (1000 * intervals.length) / (info.timeMs - recordingFrom),
              frameIntervalMs: interval,
              framesOverOneAndAHalfMedians: intervals.filter((value) => value > 1.5 * interval.median).length,
              renderCallCpuMs: summary(renderMs),
              triangles: last?.triangles ?? null,
              drawCalls: last?.drawCalls ?? null,
            });
          }
        });
      });
    },
  };

  (window as unknown as { datumSelfTest: typeof api }).datumSelfTest = api;
}

// --- step 4 session 2: the coupling's self-test (experiment 019) --------------------

interface CouplingExtras {
  readonly walls: readonly Walls[];
  readonly panelText: () => string;
  readonly showPick: (pick: PickResult | null) => void;
  readonly showLinesUnderWater: () => void;
  readonly clickPanelRow: (index: number) => void;
}

/** Bytes as base64, in pieces small enough for one call each. */
function base64(bytes: Uint8Array): string {
  let text = '';
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text);
}

/**
 * window.datumCoupling, for experiment 019's driver: the two runs taken to a
 * simulated time on a hidden page, their tables and the fields the query read
 * (for the independent calculation in Python), and the slice's clicks. Nothing
 * of a site is written here: identities and points come from the driver.
 */
export function installCouplingTest(scene: Scene, flood: FloodControl, coupling: Coupling, extras: CouplingExtras): void {
  const { site, host } = scene;
  const frame = site.frame;
  const pickAndShow = (ray: PickRay) => {
    const pick = host.pickRay(ray);
    extras.showPick(pick);
    return { feature: pick?.feature ?? null, position: pick?.position ?? null };
  };
  const api = {
    describe() {
      return {
        backend: host.backend,
        factor: flood.factor,
        runs: coupling.runs.map((entry) => ({
          name: entry.run.name,
          scenario: entry.run.view.scenario,
          version: entry.run.view.version,
          runId: entry.run.flood.runId,
          identity: entry.identity,
          description: entry.description,
          linkMs: entry.link.buildMs,
          linkLayers: entry.link.layers.map((layer) => ({ layer: layer.layer, kind: layer.kind, features: layer.status.length, entries: layer.cells.length })),
          raisedCells: entry.run.raisedCells,
          memoryBytes: entry.run.flood.memoryBytes,
          timeStep: entry.run.flood.nextStep,
        })),
        walls: extras.walls.map((wall) => wall.stats),
      };
    },
    /** Takes both runs to a simulated time in batches, waited for on the GPU. */
    async runTo(seconds: number, batch = 2000) {
      const started = performance.now();
      let time = flood.state().time;
      while (time < seconds) {
        const left = Math.ceil((seconds - time) / flood.state().timeStep);
        time = flood.advance(Math.min(batch, left));
        await flood.finish();
        if (flood.runs.some((run) => run.flood.stopped !== null)) break;
      }
      return { time, steps: flood.state().steps, wallSeconds: (performance.now() - started) / 1000, stopped: flood.runs.map((run) => run.flood.stopped) };
    },
    /** Reads both runs' results now; what each table holds, in counts. */
    async read() {
      const started = performance.now();
      await coupling.read();
      const ms = performance.now() - started;
      return {
        readMs: ms,
        runs: coupling.runs.map((entry) => {
          const statuses: Record<string, number> = {};
          for (const result of entry.table?.features ?? []) statuses[`${result.layer}: ${result.status}`] = (statuses[`${result.layer}: ${result.status}`] ?? 0) + 1;
          return { name: entry.run.name, stamp: entry.table?.run.stamp ?? null, features: entry.table?.features.length ?? 0, statuses, stale: coupling.staleOf(entry) };
        }),
      };
    },
    /** One run's whole table. */
    table(index: number) {
      return coupling.runs[index]?.table ?? null;
    },
    /** The comparison of the two runs, in counts and its largest changes. */
    comparison() {
      const comparison = coupling.comparison;
      if (comparison === null) return null;
      const reached: Record<string, number> = {};
      for (const entry of comparison.both) reached[`${entry.layer}: ${entry.reached}`] = (reached[`${entry.layer}: ${entry.reached}`] ?? 0) + 1;
      const largest = [...comparison.both].filter((entry) => entry.largestDepthChange !== null).sort((x, y) => Math.abs(y.largestDepthChange ?? 0) - Math.abs(x.largestDepthChange ?? 0));
      return {
        noiseM: comparison.noiseM,
        inBoth: comparison.both.length,
        overNoise: comparison.both.filter((entry) => entry.overNoise).length,
        overNoiseByLayer: comparison.both.filter((entry) => entry.overNoise).reduce<Record<string, number>>((count, entry) => ({ ...count, [entry.layer]: (count[entry.layer] ?? 0) + 1 }), {}),
        reached,
        onlyA: comparison.onlyA.map((result) => ({ layer: result.layer, id: result.id })),
        onlyB: comparison.onlyB,
        largestChanges: largest.slice(0, 12).map((entry) => ({ layer: entry.layer, id: entry.id, a: entry.a.largestDepth, b: entry.b.largestDepth, change: entry.largestDepthChange, arrivalChange: entry.arrivalChange, reached: entry.reached })),
      };
    },
    /**
     * What the independent calculation needs of one run: the two fields as the
     * query read them (Float32, base64), the blocked cells the run was made with,
     * and the drawn solids by identity. Read again at the table's step.
     */
    async fields(index: number) {
      const entry = coupling.runs[index];
      if (entry === undefined || entry.table === null) throw new Error('coupling test: read the results first');
      const reading = await entry.run.flood.read('reached');
      if (reading.stamp.steps !== entry.table.run.stamp.steps) throw new Error('coupling test: the run moved since its table was read');
      const largest = reading.value.largest.values;
      const arrival = reading.value.arrival.values;
      return {
        stamp: reading.stamp,
        grid: reading.value.largest.grid,
        arrivalDepth: reading.value.arrivalDepth,
        largest: base64(new Uint8Array(largest.buffer, largest.byteOffset, largest.byteLength)),
        arrival: base64(new Uint8Array(arrival.buffer, arrival.byteOffset, arrival.byteLength)),
        blocked: base64(entry.run.blocked),
        drawn: scene.solids.map((solids) => {
          const ids = new Set<string>();
          const layer = site.store.layer(solids.declaration.layer);
          for (const drawn of solids.representation.drawnSolids(entry.run.view)) ids.add(layer.idAt(drawn.solid));
          return { solidsLayer: solids.declaration.layer, featureLayer: solids.featureLayer, drawnSolids: [...ids] };
        }),
      };
    },
    /** A click on a building's roof, through the scene's own pick, and what the panel shows. */
    pickBuilding(id: string) {
      const solids = scene.solids[0];
      const roof = solids?.representation.roofPoint(id) ?? null;
      if (roof === null) return { feature: null, panel: '', reason: 'no roof point' };
      const picked = pickAndShow(rayDown(frame, roof.e, roof.n, roof.h + 50));
      return { ...picked, panel: extras.panelText() };
    },
    /** A click straight down at a point, from a height: a barrier, the terrain, or what stands there. */
    pickPoint(e: number, n: number, fromH: number) {
      const picked = pickAndShow(rayDown(frame, e, n, fromH));
      return { ...picked, panel: extras.panelText() };
    },
    /**
     * A click along a ray from one point to another, each given as E, N and a
     * height above the terrain's cell there: how a wall, which a ray straight
     * down cannot meet, is clicked from the street beside it.
     */
    pickFrom(e: number, n: number, above: number, fromE: number, fromN: number, fromAbove: number) {
      const ground = (pe: number, pn: number): number => {
        const cell = cellIndexAt(site.terrain.heights.grid, pe, pn);
        if (cell < 0) throw new Error('coupling test: the point is outside the terrain');
        return site.terrain.heights.values[cell] as number;
      };
      const to = frame.toLocal(e, n, ground(e, n) + above);
      const from = frame.toLocal(fromE, fromN, ground(fromE, fromN) + fromAbove);
      const picked = pickAndShow(createPickRay(from, { x: to.x - from.x, y: to.y - from.y, z: to.z - from.z }));
      return { ...picked, panel: extras.panelText() };
    },
    /** The panel's list of lines under water, and a click on one of its rows. */
    linesUnderWater() {
      extras.showLinesUnderWater();
      return extras.panelText();
    },
    clickPanelRow(index: number) {
      extras.clickPanelRow(index);
      return extras.panelText();
    },
    /** The colour a building of the scene shows now, as an sRGB number. */
    isHidden(id: string) {
      return scene.solids[0]?.representation.isHidden(id) ?? false;
    },
  };
  (window as unknown as { datumCoupling?: unknown }).datumCoupling = api;
}

// --- step 5 session 1: the look's self-test (experiment 020) -----------------------

interface LookExtras {
  readonly setLook: (id: string) => Promise<void>;
  readonly lookId: () => string;
  readonly setSun: (utc: string | null) => void;
  readonly sunText: () => string;
  readonly setAerial: (on: boolean) => void;
  readonly showScenario: (on: boolean) => void;
  readonly screenText: () => { shownRun: string; floodState: string; panel: string };
}

/**
 * window.datumLook: the look of ADR-013 for a driving script. The checks of
 * the brief's task B are made with it: picks and the flood's depths under
 * every look, which datumSelfTest and datumFlood read; and a picture of the
 * canvas, read by the host.
 */
export function installLookTest(scene: Scene, extras: LookExtras): void {
  const { host } = scene;
  const api = {
    /** Sets a look and resolves when its shaders are compiled. */
    setLook: (id: string) => extras.setLook(id),
    lookId: () => extras.lookId(),
    describe: () => ({ host: host.describe(), sunDirection: host.sunDirection(), sunText: extras.sunText() }),
    /** A UTC moment for the sun, or null for the viewer's default. */
    setSun: (utc: string | null) => extras.setSun(utc),
    setAerial: (on: boolean) => extras.setAerial(on),
    showScenario: (on: boolean) => extras.showScenario(on),
    screenText: () => extras.screenText(),
    /** The host's own loop, which a measurement stops. */
    loop: (on: boolean): void => (on ? host.start() : host.stop()),
    /**
     * The intervals between the frames of the host's own loop over `seconds`,
     * as experiment 018 timed its cap-off cases: with the browser's frame cap
     * off, they are the frame's time. On a hidden page indicative only.
     */
    recordFrames(seconds: number): Promise<ReturnType<typeof summary>> {
      host.start();
      return new Promise((resolve) => {
        const intervals: number[] = [];
        let last: number | null = null;
        let first: number | null = null;
        const stop = host.onFrame((info) => {
          if (first === null) first = info.timeMs;
          if (last !== null) intervals.push(info.timeMs - last);
          last = info.timeMs;
          if (info.timeMs - first >= seconds * 1000) {
            stop();
            resolve(summary(intervals));
          }
        });
      });
    },
    /**
     * A judged run's frames (D-047, as experiment 018 made its judged runs):
     * the host's own loop over `seconds`, the camera on an orbit by time, its
     * bearing turning from `startAzimuthDeg` at one turn in `secondsPerTurn`
     * from the first frame; with no orbit (null), the camera where it is.
     * Every interval between frames is kept, and the flood's time and steps at
     * the first and the last frame, where there is a flood. With the cap on, on
     * a visible page, an interval is the display's.
     */
    recordAlong(
      seconds: number,
      orbit: { readonly target: WorldPoint; readonly startAzimuthDeg: number; readonly secondsPerTurn: number; readonly elevationDeg: number; readonly distance: number } | null,
    ): Promise<{ intervalsMs: number[]; summary: ReturnType<typeof summary>; first: { time: number; steps: number } | null; last: { time: number; steps: number } | null }> {
      const flood = (window as unknown as { datumFlood?: { state(): { time: number; steps: number } } }).datumFlood;
      const clock = () => {
        if (flood === undefined) return null;
        const state = flood.state();
        return { time: state.time, steps: state.steps };
      };
      const viewAt = (elapsedMs: number): View | null =>
        orbit === null
          ? null
          : {
              target: orbit.target,
              azimuthDeg: orbit.startAzimuthDeg + (360 * elapsedMs) / 1000 / orbit.secondsPerTurn,
              elevationDeg: orbit.elevationDeg,
              distance: orbit.distance,
            };
      const place = (elapsedMs: number): void => {
        const view = viewAt(elapsedMs);
        if (view !== null) host.setView(view);
      };
      place(0);
      return new Promise((resolve) => {
        const intervals: number[] = [];
        let startMs: number | null = null;
        let last: number | null = null;
        let first: { time: number; steps: number } | null = null;
        const stopBefore = host.beforeFrame((timeMs) => {
          if (startMs === null) startMs = timeMs;
          place(timeMs - startMs);
        });
        const stop = host.onFrame((info) => {
          if (last === null) first = clock();
          else intervals.push(info.timeMs - last);
          last = info.timeMs;
          if (startMs !== null && info.timeMs - startMs >= seconds * 1000) {
            stopBefore();
            stop();
            resolve({ intervalsMs: intervals, summary: summary(intervals), first, last: clock() });
          }
        });
        host.start();
      });
    },
    /** Draws a frame and gives the canvas as a PNG, base64. */
    async canvasPng(): Promise<{ width: number; height: number; base64: string }> {
      const image = host.readCanvas();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d') as CanvasRenderingContext2D;
      context.putImageData(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), 0, 0);
      const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((made) => (made ? resolve(made) : reject(new Error('no PNG'))), 'image/png'));
      return { width: image.width, height: image.height, base64: base64(new Uint8Array(await blob.arrayBuffer())) };
    },
    /** Milliseconds a frame, over frames drawn by hand and waited for: a hidden page's time, not a display's. */
    async frameTime(count: number, settle: number): Promise<number> {
      for (let k = 0; k < settle; k += 1) host.renderFrame();
      const flood = (window as unknown as { datumFlood?: { finish(): Promise<void> } }).datumFlood;
      await flood?.finish();
      const started = performance.now();
      if (flood !== undefined) {
        for (let k = 0; k < count; k += 1) host.renderFrame();
        await flood.finish();
      } else {
        // Without a flood, the last frame is drawn and read back, which waits for the GPU.
        for (let k = 0; k < count - 1; k += 1) host.renderFrame();
        host.readCanvas();
      }
      return (performance.now() - started) / count;
    },
  };
  (window as unknown as { datumLook: typeof api }).datumLook = api;
}

// --- step 6 session 1: the traffic's self-test (experiment 021) --------------------

interface TrafficExtras {
  readonly screenText: () => string;
  readonly clockText: () => string;
  readonly panelText: () => string;
  readonly showPick: (pick: PickResult | null) => void;
}

/**
 * window.datumTraffic: the traffic of ADR-014 for a driving script. Frames
 * and runs by hand with the traffic following the flood, the fingerprints of
 * its runs, its words on the screen, and a click on a road.
 */
export function installTrafficTest(scene: Scene, traffic: TrafficControl, flood: FloodControl | null, coupling: Coupling | null, extras: TrafficExtras): void {
  const { host, site } = scene;
  const { frame } = site;
  const sha = async (bytes: Uint8Array): Promise<string> =>
    Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes.slice())), (byte) => byte.toString(16).padStart(2, '0')).join('');
  const describeRun = (run: TrafficRun) => ({ name: run.name, runId: run.traffic.runId, steps: run.traffic.stamp.steps, time: run.traffic.stamp.time, closures: run.traffic.inputs.closures.length, covered: run.covered, counts: run.traffic.counts() });
  const api = {
    describe: () => ({
      layer: traffic.layer,
      onFloodClock: traffic.onFloodClock,
      shownRun: traffic.shownRun,
      running: traffic.running,
      runs: traffic.runs.map(describeRun),
      bodies: traffic.bodies.stats,
      nodes: (traffic.runs[0] as TrafficRun).traffic.graph.nodeCount,
      edges: (traffic.runs[0] as TrafficRun).traffic.graph.edgeCount,
      vehicleRoads: (traffic.runs[0] as TrafficRun).traffic.counts().vehicleRoads,
    }),
    shown: () => traffic.shown(),
    start: () => traffic.start(),
    pause: () => traffic.pause(),
    reset: () => traffic.reset(),
    follow: () => {
      traffic.follow();
      return traffic.runs.map(describeRun);
    },
    /**
     * Frames by hand, with the host's loop stopped: the flood advanced
     * `stepsEach`, its results read every `readEvery` frames, the traffic
     * following, the frame drawn; waited for on the GPU at the end.
     */
    async drawFrames(count: number, stepsEach: number, readEvery: number): Promise<number> {
      if (flood === null) throw new Error('traffic test: no flood');
      const started = performance.now();
      for (let k = 0; k < count; k += 1) {
        flood.advance(stepsEach);
        if (coupling !== null && readEvery > 0 && (k + 1) % readEvery === 0) await coupling.read();
        traffic.follow();
        host.renderFrame();
      }
      await flood.finish();
      return (performance.now() - started) / count;
    },
    /** Both runs of the flood to a simulated time in batches waited for on the GPU, the results read and the traffic following after each. */
    async runTo(seconds: number, batch = 2000) {
      if (flood === null) throw new Error('traffic test: no flood');
      const started = performance.now();
      let time = flood.state().time;
      while (time < seconds) {
        const left = Math.ceil((seconds - time) / flood.state().timeStep);
        time = flood.advance(Math.min(batch, left));
        await flood.finish();
        if (coupling !== null) await coupling.read();
        traffic.follow();
        if (flood.runs.some((run) => run.flood.stopped !== null)) break;
      }
      return { time, steps: flood.state().steps, wallSeconds: (performance.now() - started) / 1000, runs: traffic.runs.map(describeRun) };
    },
    /** The traffic of its own clock, by hand: `steps` steps of every run. */
    advanceOwn(steps: number) {
      for (const run of traffic.runs) run.traffic.advance(steps);
      traffic.follow();
      host.renderFrame();
      return traffic.runs.map(describeRun);
    },
    /** SHA-256 of each run's places and of its trips, to compare two pages to the bit. */
    async fingerprints() {
      return Promise.all(
        traffic.runs.map(async (run) => {
          const places = (await run.traffic.read('vehicles')).value;
          const trips = (await run.traffic.read('trips')).value;
          const parts = [places.state, places.e, places.n, places.headingE, places.headingN].map((array) => new Uint8Array(array.buffer, array.byteOffset, array.byteLength));
          const joined = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
          let at = 0;
          for (const part of parts) {
            joined.set(part, at);
            at += part.length;
          }
          return { name: run.name, stamp: run.traffic.stamp, places: await sha(joined), trips: await sha(new TextEncoder().encode(JSON.stringify(trips))) };
        }),
      );
    },
    screenText: () => ({ state: extras.screenText(), clock: extras.clockText() }),
    /** A road clicked where it is drawn: a ray down at the middle of its longest segment, away from the junctions. */
    pickRoad(id: string) {
      const graph = (traffic.runs[0] as TrafficRun).traffic.graph;
      const road = graph.roadIndex.get(id);
      if (road === undefined) throw new Error(`traffic test: no road "${id}" in the network`);
      let best = { length: -1, e: 0, n: 0 };
      graph.roadOf.forEach((of, edge) => {
        if (of !== road) return;
        const points = graph.points[edge] as Float64Array;
        for (let p = 0; p + 3 < points.length; p += 2) {
          const length = Math.hypot((points[p + 2] as number) - (points[p] as number), (points[p + 3] as number) - (points[p + 1] as number));
          if (length > best.length) best = { length, e: ((points[p] as number) + (points[p + 2] as number)) / 2, n: ((points[p + 1] as number) + (points[p + 3] as number)) / 2 };
        }
      });
      const { e, n } = best;
      const pick: PickResult | null = host.pickRay(rayDown(frame, e, n, 1000));
      extras.showPick(pick);
      return { picked: pick?.feature ?? null, panel: extras.panelText() };
    },
    /** The roads of a run most driven on, and the closed ones that carry vehicles: identities for a driver to click. */
    roads(run = 0) {
      const target = traffic.runs[run];
      if (target === undefined) throw new Error(`traffic test: no run ${run}`);
      const roads = target.traffic.roadsNow();
      const entries = roads.roads.map((id, index) => ({ id, carries: roads.carries[index] === 1, on: roads.vehiclesOn[index] as number, closedAt: Number.isNaN(roads.closedAt[index] as number) ? null : (roads.closedAt[index] as number), standing: roads.standing[index] as number }));
      return {
        mostDriven: entries.filter((entry) => entry.carries).sort((a, b) => b.on - a.on).slice(0, 5),
        closed: entries.filter((entry) => entry.carries && entry.closedAt !== null).sort((a, b) => (a.closedAt as number) - (b.closedAt as number)).slice(0, 5),
        closedCount: entries.filter((entry) => entry.carries && entry.closedAt !== null).length,
      };
    },
  };
  (window as unknown as { datumTraffic: typeof api }).datumTraffic = api;
}

// --- the session before F2: the clock's pace and the water's form (experiment 022) ----

interface ClockExtras {
  readonly flood: FloodControl | null;
  readonly traffic: TrafficControl | null;
  readonly coupling: Coupling | null;
  readonly paceText: () => string;
  readonly paceChoices: () => { value: string; label: string }[];
  readonly paceChosen: () => string;
  /** Chooses a pace as a person does, through the choice on the screen. */
  readonly choosePace: (id: string) => void;
  readonly waterChoices: () => { value: string; label: string }[];
  readonly waterChosen: () => string;
  /**
   * Chooses the water's form as a person does, and resolves when its shaders
   * are compiled; with `without`, the parts of the second form a driver leaves
   * out, as the URL's waterwithout does (an empty list: every part drawn);
   * without it, the parts left out stay as they are (the viewer's default, or
   * the URL's).
   */
  readonly chooseWater: (id: string, without?: readonly string[]) => Promise<void>;
  /** The parts of the second form left out now. */
  readonly waterLeftOut: () => readonly string[];
}

/**
 * window.datumClock: the shared clock and its pace for a driving script, and
 * the water's choice. `watch` runs the host's own loop and looks at every
 * frame: how far each traffic run stands ahead of the newest results read and
 * of the flood (both should never be above zero).
 */
export function installClockTest(scene: Scene, extras: ClockExtras): void {
  const { host } = scene;
  const { flood, traffic, coupling } = extras;
  const now = () => {
    const state = flood?.state() ?? null;
    return {
      flood: state === null ? null : { time: state.time, steps: state.steps, running: state.running, pace: state.pace },
      traffic: traffic === null ? null : traffic.runs.map((run) => ({ name: run.name, time: run.traffic.stamp.time, steps: run.traffic.stamp.steps, covered: run.covered })),
      trafficRunning: traffic?.running ?? null,
    };
  };
  const api = {
    now,
    paceText: () => extras.paceText(),
    paceChoices: () => extras.paceChoices(),
    paceChosen: () => extras.paceChosen(),
    choosePace: (id: string) => extras.choosePace(id),
    waterChoices: () => extras.waterChoices(),
    waterChosen: () => extras.waterChosen(),
    chooseWater: (id: string, without?: readonly string[]) => extras.chooseWater(id, without),
    waterLeftOut: () => [...extras.waterLeftOut()],
    /**
     * The host's own loop for `seconds`. In every frame, after its steps: the
     * largest lead of a traffic run on the newest results read (with results
     * kept) and on the flood's time; the frames and the clock at both ends.
     */
    watch(seconds: number): Promise<{ frames: number; first: ReturnType<typeof now>; last: ReturnType<typeof now>; largestLeadOnResults: number | null; largestLeadOnFlood: number | null }> {
      host.start();
      return new Promise((resolve) => {
        let frames = 0;
        let first: ReturnType<typeof now> | null = null;
        let startMs: number | null = null;
        let leadOnResults = Number.NEGATIVE_INFINITY;
        let leadOnFlood = Number.NEGATIVE_INFINITY;
        const stop = host.onFrame((info) => {
          const sample = now();
          if (first === null || startMs === null) {
            first = sample;
            startMs = info.timeMs;
          }
          frames += 1;
          for (const run of sample.traffic ?? []) {
            if (coupling !== null) leadOnResults = Math.max(leadOnResults, run.time - run.covered);
            if (sample.flood !== null) leadOnFlood = Math.max(leadOnFlood, run.time - sample.flood.time);
          }
          if (info.timeMs - startMs >= seconds * 1000) {
            stop();
            resolve({
              frames,
              first,
              last: sample,
              largestLeadOnResults: Number.isFinite(leadOnResults) ? leadOnResults : null,
              largestLeadOnFlood: Number.isFinite(leadOnFlood) ? leadOnFlood : null,
            });
          }
        });
      });
    },
  };
  (window as unknown as { datumClock: typeof api }).datumClock = api;
}
