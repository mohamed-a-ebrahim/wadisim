// The viewer on the existing engine (ADR-015; step 7 session 1): a tool of
// flood scenarios. A person opens it with no URL to write, picks a place from
// the sites found in data/processed/, sees it drawn by Giro3D, runs the flood at
// a pace they choose, turns the place's scenario on and off, and clicks a
// building, a road or a barrier to read what the flood did to it in each run,
// side by side, in the lab's viewer's plain words.
//
// The app composes modules and shows what they return: the site is io-site's,
// the scene, the picks and the water modules/giro3d's, the flood flood's, the
// results query's, the sun sun's. It holds no spatial or simulation logic and
// imports no engine. Nothing here names a layer, a column or a value of a site.
//
// Copied from apps/viewer/src/main.ts: the panel's tables and wording (heading,
// section, the results, what the data says, where it was clicked, roads under
// water), the sun's controls and words, the clock's choice, the flood's words,
// the site list and its confirmation. New: the scene on the engine; ruling 8
// (the scenario's flood steps only when a person turns it on, and turning it on
// after the flood has run asks and starts both runs again); the hooks for drivers.
//
// URL parameters, for drivers; a person needs none:
//   site=<id>          the site to open (default below, or the first listed)
//   selftest=1         expose window.datumTool for a driver
//   sun=<ISO moment>   the sun's moment, in place of today at 14:00 local solar time
//   runfile=<file>     a run file of the site, in place of its first
//   inflow, outflow, rain, simfactor, cap, stabiliserdepth, manning, steps, pace,
//   maxsteps, run, arrival, underwater
//                      as in the lab's viewer: flood.ts and coupling.ts

import { cellIndexAt } from '../../../kernel/frame/index';
import type { FeatureRef } from '../../../kernel/repr/index';
import type { Pace } from '../../../kernel/sim/index';
import { createEngineScene, shareGpu } from '../../../modules/giro3d/index';
import type { EnginePick, EngineScene, EngineSite, SharedGpu, SolidsDeclaration } from '../../../modules/giro3d/index';
import { loadSite } from '../../../modules/io-site/index';
import type { LoadedSite, ManifestLayer, Site } from '../../../modules/io-site/index';
import { localMeanSolarToUtc, siteSun, towardSun, utcToLocalMeanSolar } from '../../../modules/sun/index';
import { clock, composeCoupling, legendItems, loadScenarioInto, resultView, runLabel, underWaterDepthFrom } from './coupling';
import type { Coupling, LoadedScenario } from './coupling';
import { DEFAULT_MAX_STEPS, composeFlood, floodFactorFor, floodRequestFrom, runFileParams } from './flood';
import type { FloodControl, FloodRequest, RunFile } from './flood';
import { PACES, choiceOf, paceOf, paceWords } from './pace';

const params = new URLSearchParams(window.location.search);
// The default is the one site id the app may name (hard rule 14): the pilot, which has a flood and a scenario.
const DEFAULT_SITE = 'paiporta-pilot';
const selfTest = params.get('selftest') === '1';
/** The hour of local mean solar time the sun is set to when nothing else says (the lab's viewer's default). */
const DEFAULT_SOLAR_HOUR = 14;
/** The sun of a place whose data does not say where it is on the globe (the lab's viewer's fixed one). */
const FIXED_SUN = { azimuthGridDeg: 150, elevationDeg: 48 };
/** Drawing choices, the lab's viewer's colours: none is a value of a site. */
const STYLE = { background: '#10141a', ground: '#9aa286', solids: 0xe2dccd, lines: 0x6b6f75, selected: 0xff8a1f, lineWidth: 4, walls: 0xc0392b };

const element = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const sceneElement = element('scene');
const panelElement = element('panel');
const statusText = element('status-text');
const creditsText = element('credits');
const messageElement = element('message');
const siteSelect = element<HTMLSelectElement>('site');
const sunDate = element<HTMLInputElement>('sun-date');
const sunHour = element<HTMLInputElement>('sun-hour');
const sunText = element('sun-text');
const floodSection = element('flood-section');
const floodTitle = element('flood-title');
const floodRun = element<HTMLButtonElement>('flood-run');
const floodReset = element<HTMLButtonElement>('flood-reset');
const floodRoads = element<HTMLButtonElement>('flood-roads');
const scenarioRow = element('scenario-row');
const scenarioToggle = element<HTMLInputElement>('scenario');
const scenarioLabel = element('scenario-label');
const scenarioNote = element('scenario-note');
const floodState = element('flood-state');
const shownRunText = element('shown-run');
const legendElement = element('legend');
const noFlood = element('no-flood');
const clockSection = element('clock-section');
const paceSelect = element<HTMLSelectElement>('pace');
const paceText = element('pace-text');

/** What the dev server lists of a site (vite.config.ts). */
interface SiteEntry {
  readonly siteId: string;
  readonly runs: readonly { readonly file: string; readonly title: string }[];
  readonly scenarios: readonly string[];
  /** Whose data the site is drawn from (data/credits/<site-id>.json); empty when there is no such file. */
  readonly credits: readonly { readonly what: string; readonly credit: string; readonly licence: string; readonly url: string }[];
}

/** The tool's own state: it stays when the site changes. */
const tool = { date: '', hours: DEFAULT_SOLAR_HOUR, fixedUtc: params.get('sun') };
{
  const today = new Date();
  tool.date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
}

/** What is open now. */
interface Open {
  readonly entry: SiteEntry;
  readonly loaded: LoadedSite;
  readonly site: Site;
  readonly scene: EngineScene;
  readonly gpu: SharedGpu;
  readonly scenario: LoadedScenario | null;
  readonly flood: FloodControl | null;
  readonly coupling: Coupling | null;
  readonly runTitle: string | null;
  readonly maxStepsPerFrame: number;
  readonly declared: readonly ManifestLayer[];
  readonly timings: Record<string, number>;
  lastPick: EnginePick | null;
  picks: number;
}
let open: Open | null = null;

const UNKNOWN_DATUM = 'vertical datum unknown';
const heightText = (site: Site, text: string): string => (site.frame.verticalDatum === null ? `${text} (${UNKNOWN_DATUM})` : text);

function addRow(table: HTMLTableElement, label: string, ...values: string[]): HTMLTableRowElement {
  const tr = table.insertRow();
  tr.insertCell().textContent = label;
  for (const value of values) tr.insertCell().textContent = value;
  return tr;
}

function heading(text: string, kind: string): void {
  const h = document.createElement('h2');
  h.textContent = text;
  const p = document.createElement('p');
  p.className = 'kind';
  p.textContent = kind;
  panelElement.append(h, p);
}

function section(title: string): HTMLTableElement {
  const h = document.createElement('h3');
  h.textContent = title;
  const table = document.createElement('table');
  panelElement.append(h, table);
  return table;
}

/** A feature's flood results, the runs shown side by side, in plain words. */
function showResults(feature: FeatureRef): void {
  const coupling = open?.coupling ?? null;
  if (coupling === null) return;
  const view = resultView(coupling, feature);
  const table = section('The flood');
  const head = table.createTHead().insertRow();
  head.insertCell();
  for (const name of view.runs) {
    const th = document.createElement('th');
    th.textContent = name;
    head.append(th);
  }
  const body = table.createTBody();
  for (const row of view.rows) {
    const tr = body.insertRow();
    tr.insertCell().textContent = row.label;
    for (const value of row.values) tr.insertCell().textContent = value;
  }
  for (const sentence of view.change) {
    const p = document.createElement('p');
    p.textContent = sentence;
    panelElement.append(p);
  }
  for (const note of view.notes) {
    const p = document.createElement('p');
    p.className = 'note';
    p.textContent = note;
    panelElement.append(p);
  }
}

/** What a feature is, in a person's words, from what the package and the scenario declare. */
function kindOf(current: Open, feature: FeatureRef): string {
  const { site, scenario } = current;
  const layer = site.manifest.layers.find((declared) => declared.name === feature.layer);
  if (site.manifest.solids.some((declared) => featureLayerOf(site, declared) === feature.layer)) return `a building (layer ${feature.layer})`;
  if (scenario !== null && scenario.file.barriers.some((barrier) => barrier.layer === feature.layer)) return `a barrier of the scenario ${scenario.file.id}`;
  if (layer?.geometry === 'lines') return `a road or path (layer ${feature.layer})`;
  return `a feature of layer ${feature.layer}`;
}

/** A feature, by its reference: the flood's results, then its attributes from the data. */
function showFeature(current: Open, feature: FeatureRef, pick: EnginePick | null): void {
  panelElement.replaceChildren();
  const { site } = current;
  heading(feature.id, kindOf(current, feature));
  showResults(feature);
  const details = document.createElement('details');
  const summary = document.createElement('summary');
  summary.textContent = 'What the data says about it';
  const table = document.createElement('table');
  details.append(summary, table);
  panelElement.append(details);
  const view = current.scenario?.view ?? site.store;
  const layer = view.layer(feature.layer);
  const index = layer.indexOf(feature.id);
  const declaredLayer = current.declared.find((declared) => declared.name === layer.name);
  const relations = declaredLayer?.relations ?? [];
  const unitOf = (name: string): string => {
    const unit = declaredLayer?.columns.find((declared) => declared.name === name)?.unit;
    return unit ? ` ${unit}` : '';
  };
  const heights = new Set(site.manifest.solids.filter((declared) => declared.layer === layer.name).flatMap((declared) => [declared.base, declared.top]));
  for (const name of layer.columnNames) {
    const column = layer.column(name);
    const relation = relations.find((declared) => declared.name === name);
    let text: string;
    if (!column.isPresent(index)) text = relation ? 'none' : 'missing';
    else if (relation && column.kind === 'number') text = view.layer(relation.to).idAt(column.values[index] as number);
    else if (column.kind === 'number' && heights.has(name)) text = heightText(site, `${column.values[index]}${unitOf(name)}`);
    else if (column.kind === 'number') text = `${column.values[index]}${unitOf(name)}`;
    else if (column.kind === 'boolean') text = column.values[index] === 1 ? 'yes' : 'no';
    else text = column.valueAt(index) ?? 'missing';
    addRow(table, name, text);
  }
  if (pick !== null) showPosition(site, pick);
}

/** The ground where it was clicked, and the roads there: those the map holds under the point, and those the flood is read along in that cell. */
function showGround(current: Open, pick: EnginePick): void {
  panelElement.replaceChildren();
  const { site } = current;
  heading('Ground', 'the terrain, where you clicked');
  const table = section('The ground here');
  const cell = cellIndexAt(site.terrain.heights.grid, pick.point.e, pick.point.n);
  const maskClass = cell < 0 ? null : (site.terrain.mask.values[cell] as number);
  const label = site.terrain.maskClasses.find((declared) => declared.value === maskClass)?.label;
  addRow(table, 'Height comes from', maskClass === null ? 'outside the data' : label ? label : `class ${maskClass}`);
  showPosition(site, pick);
  const seen = new Set<string>();
  for (const line of [...pick.linesThere, ...(current.coupling?.linesAtPoint(pick.point.e, pick.point.n) ?? [])]) {
    const key = `${line.layer}\u0000${line.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const h = document.createElement('h3');
    h.textContent = `Road read in this cell: ${line.id}`;
    panelElement.append(h);
    showResults(line);
  }
}

function showPosition(site: Site, pick: EnginePick): void {
  const table = section('Where you clicked');
  addRow(table, 'Clicked point E', pick.point.e.toFixed(3));
  addRow(table, 'Clicked point N', pick.point.n.toFixed(3));
  addRow(table, 'Clicked point height', heightText(site, pick.point.h.toFixed(3)));
  addRow(table, 'Coordinates', `${site.frame.horizontalCrs}, ${site.frame.verticalDatum ?? UNKNOWN_DATUM}`);
}

/** The roads with the most length under water in the shown case; a click shows one. */
function showLinesUnderWater(current: Open): void {
  panelElement.replaceChildren();
  const coupling = current.coupling;
  if (coupling === null) return;
  const shown = coupling.shownRuns();
  const results = shown[shown.length - 1];
  heading('Roads under water', `${results ? runLabel(results) : ''}: the longest stretches under ${Math.round(coupling.underWaterDepth * 100)} cm of water or more`);
  const table = section('Road, and its length under water');
  const lines = coupling.linesUnderWater(25);
  if (lines.length === 0) addRow(table, 'none', shown.some((entry) => entry.table === null) ? 'the results are not read yet: run the flood' : '');
  for (const line of lines) {
    const tr = addRow(table, line.id, `${line.length?.underWater.toFixed(0)} of ${line.length?.read.toFixed(0)} m, up to ${line.largestDepth?.toFixed(2)} m deep`);
    tr.className = 'clickable';
    tr.addEventListener('click', () => {
      current.scene.select({ layer: line.layer, id: line.id });
      showFeature(current, { layer: line.layer, id: line.id }, null);
    });
  }
}

function showPick(current: Open, pick: EnginePick | null): void {
  panelElement.replaceChildren();
  if (pick === null) return;
  if (pick.feature !== null) showFeature(current, pick.feature, pick);
  else showGround(current, pick);
}

// --- the sun ----------------------------------------------------------------------------

const COMPASS = ['north', 'north-north-east', 'north-east', 'east-north-east', 'east', 'east-south-east', 'south-east', 'south-south-east', 'south', 'south-south-west', 'south-west', 'west-south-west', 'west', 'west-north-west', 'north-west', 'north-north-west'];
const hhmm = (hours: number): string => {
  const minutes = Math.round(hours * 60);
  return `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
};

/** modules/sun's direction, with the grid's convergence from the package's `globe`, to the engine's light (ruling 7). */
function applySun(): void {
  if (open === null) return;
  const { scene, site } = open;
  const globe = site.manifest.globe;
  sunDate.value = tool.date;
  sunHour.value = String(tool.hours);
  if (globe === undefined) {
    scene.setSun(towardSun(FIXED_SUN.azimuthGridDeg, FIXED_SUN.elevationDeg));
    sunDate.disabled = true;
    sunHour.disabled = true;
    sunText.textContent = `This place's data does not say where it is on the globe, so the sun is a fixed one (from ${FIXED_SUN.azimuthGridDeg}° of grid north, ${FIXED_SUN.elevationDeg}° high).`;
    return;
  }
  sunDate.disabled = false;
  sunHour.disabled = false;
  let utc = tool.fixedUtc;
  if (utc === null) {
    utc = localMeanSolarToUtc(tool.date, tool.hours, globe.longitudeDeg);
  } else {
    const local = utcToLocalMeanSolar(utc, globe.longitudeDeg);
    tool.date = local.date;
    tool.hours = local.hours;
    sunDate.value = local.date;
    sunHour.value = String(local.hours);
  }
  const sun = siteSun(globe, utc);
  scene.setSun(sun.toward);
  const from = COMPASS[Math.round(sun.position.azimuthTrueDeg / 22.5) % 16] ?? '';
  const when = `${tool.date}, ${hhmm(tool.hours)} local solar time (${utc.slice(11, 16)} UTC)`;
  sunText.textContent = sun.belowHorizon
    ? `${when}. The sun is below the horizon.`
    : `${when}. The sun is ${sun.elevationDeg.toFixed(0)}° high, in the ${from} (${sun.position.azimuthTrueDeg.toFixed(0)}° from true north).` +
      (tool.fixedUtc === null && tool.hours === DEFAULT_SOLAR_HOUR ? ' Today at 14:00 is the default.' : '');
}
sunDate.addEventListener('change', () => {
  if (sunDate.value === '') return;
  tool.date = sunDate.value;
  tool.fixedUtc = null;
  applySun();
});
sunHour.addEventListener('input', () => {
  tool.hours = Number(sunHour.value);
  tool.fixedUtc = null;
  applySun();
});

// --- the flood ----------------------------------------------------------------------------

function legend(): void {
  legendElement.replaceChildren();
  legendElement.append('Highest water at buildings and roads: ');
  for (const item of legendItems()) {
    const swatch = document.createElement('span');
    swatch.style.background = `#${item.color.toString(16).padStart(6, '0')}`;
    legendElement.append(swatch, item.label);
  }
}

function showFloodState(): void {
  if (open === null || open.flood === null) return;
  const state = open.flood.state();
  floodRun.textContent = state.running ? 'Pause' : state.time > 0 ? 'Go on' : 'Run';
  const speed = state.ratio === null ? '' : `, ${state.ratio.toFixed(0)} times faster than real time`;
  floodState.textContent =
    state.stopped !== null
      ? `Stopped at ${clock(state.time)}: the water got deeper than the flood was set up for (${state.stopped.depthCap} m).`
      : state.running
        ? `${clock(state.time)} of the flood so far, running${speed}.`
        : state.time > 0
          ? `${clock(state.time)} of the flood so far, paused.`
          : 'Not started.';
  const scenarioId = open.scenario?.file.id ?? null;
  shownRunText.textContent =
    scenarioId === null
      ? 'On the screen: the water of the flood as the place is.'
      : state.scenarioOn
        ? `On the screen: the water with ${scenarioId}. The barrier is drawn in red. Both cases run, side by side.`
        : `On the screen: the water as the place is, without ${scenarioId}. Only this case runs.`;
  scenarioToggle.checked = state.scenarioOn;
}

/** The scenario on or off by ruling 8: turning it on after the flood has run asks, then starts both runs again together. */
function setScenario(on: boolean): void {
  const current = open;
  if (current?.flood == null || current.scenario === null) return;
  const { flood, scenario } = current;
  if (!on) {
    flood.scenarioOff();
  } else if (flood.scenarioOn() === 'needs a fresh start') {
    const time = clock(flood.state().time);
    const asked = window.confirm(
      `The flood is at ${time}. To compare the place with and without ${scenario.file.id}, both cases must run from the same moment, so turning the scenario on starts the flood again from the beginning, in both cases. Start again with the scenario?`,
    );
    if (!asked) {
      scenarioToggle.checked = false;
      return;
    }
    flood.startBothAgain();
  }
  for (const wall of scenario.walls) wall.setVisible(on);
  scenarioNote.hidden = true;
  if (current.coupling !== null) void current.coupling.read().then(() => current.lastPick !== null && showPick(current, current.lastPick));
  showFloodState();
}
scenarioToggle.addEventListener('change', () => setScenario(scenarioToggle.checked));

floodRun.addEventListener('click', () => {
  const flood = open?.flood;
  if (!flood) return;
  if (flood.state().running) flood.pause();
  else flood.start();
  // A pause stops the frames: the results are read once more from here (ADR-011: read when it is paused).
  open?.coupling?.tick(performance.now(), flood.state().running);
  showFloodState();
});
floodReset.addEventListener('click', () => {
  open?.flood?.reset();
  showFloodState();
});
floodRoads.addEventListener('click', () => {
  const current = open;
  if (current?.coupling == null) return;
  void current.coupling.read().then(() => showLinesUnderWater(current));
});

// --- the clock ----------------------------------------------------------------------------

function showClock(): void {
  const current = open;
  const flood = current?.flood ?? null;
  clockSection.hidden = flood === null;
  if (current === null || flood === null) return;
  const state = flood.state();
  const choice = choiceOf(state.pace, current.maxStepsPerFrame);
  const wanted = choice?.id ?? 'address';
  if (paceSelect.options.length !== PACES.length + (choice === null ? 1 : 0) || paceSelect.value !== wanted) {
    paceSelect.replaceChildren();
    for (const pace of PACES) {
      const option = document.createElement('option');
      option.value = pace.id;
      option.textContent = pace.label;
      paceSelect.append(option);
    }
    if (choice === null) {
      const option = document.createElement('option');
      option.value = 'address';
      option.textContent = 'As the address sets it';
      paceSelect.append(option);
    }
    paceSelect.value = wanted;
  }
  paceText.textContent = paceWords(state.pace, state.timeStep, 'the flood', state.ratio);
}
paceSelect.addEventListener('change', () => {
  const current = open;
  const choice = PACES.find((pace) => pace.id === paceSelect.value);
  if (current?.flood == null || choice === undefined) return;
  current.flood.setPace(paceOf(choice, current.maxStepsPerFrame));
  showClock();
});

// --- the status, for whoever wants the technical details ------------------------------------

function showStatus(): void {
  if (open === null) return;
  const { site, scene, scenario, flood, coupling, loaded, timings } = open;
  const lines = [
    `site: ${site.manifest.siteId}   frame: ${site.frame.horizontalCrs}, ${site.frame.verticalDatum ?? UNKNOWN_DATUM}`,
    `engine: Giro3D, its plain look; the terrain from the package's COG; ${scene.partsDrawn} solids, ${scene.linesDrawn} lines draped; the sun from modules/sun`,
    ...(scenario === null ? [] : [`scenario: ${scenario.file.id}, version ${scenario.changes.version}; ${scenario.walls.map((wall) => `${wall.drawn} barrier drawn`).join(', ')}`]),
    `layers: ${site.store.layerNames.map((name) => `${name} ${site.store.layer(name).count}`).join('; ')}`,
    `load ${loaded.timings.totalMs.toFixed(0)} ms, scene ${timings.scene?.toFixed(0) ?? '?'} ms, flood ${timings.flood?.toFixed(0) ?? '?'} ms, link ${timings.coupling?.toFixed(0) ?? '?'} ms`,
    ...(flood === null ? [] : [flood.statusLine(), `water shown: the ${flood.shownRun} run; on WebGL 2, on the engine's context`]),
    ...(coupling === null
      ? []
      : [`results per feature: ${coupling.runs.map((entry) => `${entry.run.name} ${entry.table === null ? 'not read' : `read at ${entry.table.run.stamp.time.toFixed(0)} s`}${entry.run.raisedCells > 0 ? `, ${entry.run.raisedCells} cells raised by barriers` : ''}; identity ${entry.identity.slice(0, 12)}`).join('; ')}`]),
  ];
  statusText.textContent = lines.join('\n');
}

// --- opening a site ---------------------------------------------------------------------------

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return (await response.json()) as T;
}

/** The layer a solids declaration's solids belong to: its relation's target, or its own layer. */
function featureLayerOf(site: Site, declared: Site['manifest']['solids'][number]): string {
  const layer = site.manifest.layers.find((candidate) => candidate.name === declared.layer);
  return (layer?.relations ?? []).find((candidate) => candidate.name === declared.feature)?.to ?? declared.layer;
}

/** What the engine needs, from the package's declarations: nothing of a site is written here. */
function engineSiteOf(site: Site): EngineSite {
  const declared = (site.manifest as unknown as { terrainCog?: { file: string; crs: { code: string; wkt: string } } }).terrainCog;
  if (declared === undefined) throw new Error(`${site.manifest.siteId}: its package declares no terrain for an engine (terrainCog); rebuild it with tools/build_site.py`);
  let lowest = Infinity;
  let highest = -Infinity;
  for (const value of site.terrain.heights.values) {
    if (value < lowest) lowest = value;
    if (value > highest) highest = value;
  }
  const solids: SolidsDeclaration[] = site.manifest.solids.map((declaration) => ({
    layer: declaration.layer,
    base: declaration.base,
    top: declaration.top,
    ...(declaration.feature === undefined ? {} : { feature: declaration.feature }),
    featureLayer: featureLayerOf(site, declaration),
  }));
  return {
    crs: declared.crs,
    bbox: site.frame.bbox,
    terrain: { url: `/${site.manifest.siteId}/${declared.file}`, lowest, highest },
    solids,
    lines: site.manifest.layers.filter((layer) => layer.geometry === 'lines').map((layer) => layer.name),
  };
}

/** The flood a page builds: the URL's for a driver, the site's first run file for a person. */
async function floodRequestFor(entry: SiteEntry, site: Site, fromUrl: boolean): Promise<{ request: FloodRequest; title: string | null } | null> {
  if (fromUrl) {
    const urlRequest = floodRequestFrom(params);
    if (urlRequest !== null) return { request: urlRequest, title: null };
  }
  const fileName = (fromUrl ? params.get('runfile') : null) ?? entry.runs[0]?.file ?? null;
  if (fileName === null) return null;
  const run = await fetchJson<RunFile>(`/runs/${entry.siteId}/${fileName}`);
  if (run.siteId !== entry.siteId) throw new Error(`the run file ${fileName} is of ${run.siteId}, not ${entry.siteId}`);
  const merged = runFileParams(run, floodFactorFor(site.terrain.heights.grid));
  // A driver's own parameters of pace, arrival, start and grid stay.
  for (const key of ['steps', 'pace', 'maxsteps', 'run', 'arrival', 'simfactor']) {
    const value = fromUrl ? params.get(key) : null;
    if (value !== null) merged.set(key, value);
  }
  const request = floodRequestFrom(merged);
  return request === null ? null : { request, title: run.title ?? fileName };
}

function closeSite(): void {
  if (open === null) return;
  open.flood?.dispose();
  open.gpu.dispose();
  open.scene.dispose();
  sceneElement.replaceChildren();
  panelElement.replaceChildren();
  open = null;
}

let uiTimer: number | null = null;

/** The credits of the site's data, always on the screen. */
function showCredits(entry: SiteEntry): void {
  creditsText.replaceChildren();
  if (entry.credits.length === 0) {
    creditsText.textContent = `No credits are recorded for this site's data (data/credits/${entry.siteId}.json).`;
    return;
  }
  entry.credits.forEach(({ what, credit, licence, url }, index) => {
    const link = document.createElement('a');
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener';
    link.textContent = credit;
    creditsText.append(`${index === 0 ? '' : ' · '}${what}: `, link, ` (${licence})`);
  });
}

async function openSite(entry: SiteEntry, fromUrl: boolean): Promise<void> {
  closeSite();
  showCredits(entry);
  const timings: Record<string, number> = {};
  const timed = async <T>(name: string, work: () => Promise<T>): Promise<T> => {
    const start = performance.now();
    try {
      return await work();
    } finally {
      timings[name] = performance.now() - start;
    }
  };
  messageElement.textContent = `Loading ${entry.siteId}`;
  const loaded = await timed('package', () => loadSite(`/${entry.siteId}`));
  const { site } = loaded;
  messageElement.textContent = `Drawing ${entry.siteId}`;
  const scene = await timed('scene', () => createEngineScene({ container: sceneElement, site: engineSiteOf(site), view: site.store, style: STYLE }));
  const gpu = await shareGpu(scene);
  const bbox = site.frame.bbox;
  scene.setView({ azimuthDeg: 180, elevationDeg: 38, distanceShare: 0.75, target: { e: (bbox.minE + bbox.maxE) / 2, n: (bbox.minN + bbox.maxN) / 2 }, box: bbox });

  const wanted = await floodRequestFor(entry, site, fromUrl);
  // The site's first scenario, where it has a flood; loaded and drawn hidden, its flood made only when turned on (ruling 8).
  const scenarioFile = wanted === null ? null : ((fromUrl ? params.get('scenario') : null) ?? entry.scenarios[0] ?? null);
  const scenario = scenarioFile === null ? null : await loadScenarioInto(scene, site, scenarioFile);
  let flood: FloodControl | null = null;
  let coupling: Coupling | null = null;
  if (wanted !== null) {
    messageElement.textContent = 'Preparing the flood';
    flood = await timed('flood', async () => composeFlood(scene, gpu, site, wanted.request, scenario === null ? null : { view: scenario.view, barriers: scenario.file.barriers }));
    if (wanted.request.inputs.arrivalDepth !== undefined) {
      messageElement.textContent = 'Linking the flood grid to buildings and roads';
      const ready = flood;
      coupling = await timed('coupling', () => composeCoupling(scene, gpu, site, ready, wanted.request, underWaterDepthFrom(params)));
    }
  }
  open = {
    entry,
    loaded,
    site,
    scene,
    gpu,
    scenario,
    flood,
    coupling,
    runTitle: wanted?.title ?? null,
    maxStepsPerFrame: wanted?.request.pace.kind === 'ratio' ? wanted.request.pace.maxStepsPerFrame : DEFAULT_MAX_STEPS,
    declared: [...site.manifest.layers, ...(scenario?.file.layers ?? [])],
    timings,
    lastPick: null,
    picks: 0,
  };
  const current = open;
  applySun();

  floodSection.hidden = flood === null;
  noFlood.hidden = flood !== null;
  noFlood.textContent = flood === null ? 'No flood is set up for this place.' : '';
  floodTitle.textContent = current.runTitle ?? (flood === null ? '' : 'The flood the page was asked for.');
  floodRoads.hidden = coupling === null;
  scenarioRow.hidden = scenario === null;
  scenarioLabel.textContent = scenario === null ? '' : `Compare with the scenario ${scenario.file.id}`;
  scenarioToggle.checked = false;
  if (flood !== null) {
    legend();
    if (wanted?.request.runAtLoad) flood.start();
    showFloodState();
  }
  showClock();
  // The panel's words while the page is open; the results are read through the frames' hook.
  if (uiTimer !== null) window.clearInterval(uiTimer);
  uiTimer = window.setInterval(() => {
    if (open !== current) return;
    showFloodState();
    showClock();
    showStatus();
  }, 250);
  if (coupling !== null) scene.onAfterRender(() => coupling?.tick(performance.now(), flood?.state().running ?? false));

  // A click that is not a drag picks.
  let down: { x: number; y: number } | null = null;
  scene.canvas.addEventListener('pointerdown', (event) => {
    down = event.button === 0 ? { x: event.clientX, y: event.clientY } : null;
  });
  scene.canvas.addEventListener('pointerup', (event) => {
    if (down === null || event.button !== 0) return;
    const moved = Math.hypot(event.clientX - down.x, event.clientY - down.y);
    down = null;
    if (moved > 4) return;
    const rect = scene.canvas.getBoundingClientRect();
    pickAndShow(current, event.clientX - rect.left, event.clientY - rect.top);
  });

  if (selfTest) installTool(current);
  showStatus();
  messageElement.textContent = '';
}

function pickAndShow(current: Open, x: number, y: number): EnginePick | null {
  const pick = current.scene.pickAt(x, y);
  current.lastPick = pick;
  current.picks += 1;
  current.scene.select(pick?.feature ?? null);
  showPick(current, pick);
  // The results of a flood that goes on are read again, and the panel shows them when they come.
  if (pick !== null && current.coupling !== null) {
    void current.coupling.read().then(() => {
      if (current.lastPick === pick) showPick(current, pick);
    });
  }
  return pick;
}

// --- the hooks for drivers (selftest=1) ---------------------------------------------------------

/** For a driving script on a hidden page: what it reads and does. Checks, not the tool. */
function installTool(current: Open): void {
  const { scene, gpu, flood, coupling, site } = current;
  // Reads of the GPU, counted by frame: the flood's own interval reads are the only ones expected (experiment 025).
  const gl = scene.engine.instance.renderer.getContext() as WebGL2RenderingContext;
  let inFrame = false;
  let frame = 0;
  const reads = { inFrames: [] as { frame: number; call: string }[], outside: 0 };
  const originalRead = gl.readPixels.bind(gl);
  const originalSub = gl.getBufferSubData.bind(gl);
  gl.readPixels = ((...args: unknown[]) => {
    if (inFrame) reads.inFrames.push({ frame, call: 'readPixels' });
    else reads.outside += 1;
    return (originalRead as (...a: unknown[]) => void)(...args);
  }) as typeof gl.readPixels;
  gl.getBufferSubData = ((...args: unknown[]) => {
    if (inFrame) reads.inFrames.push({ frame, call: 'getBufferSubData' });
    else reads.outside += 1;
    return (originalSub as (...a: unknown[]) => void)(...args);
  }) as typeof gl.getBufferSubData;
  const frameTimes: number[] = [];
  let recording = false;
  scene.onBeforeRender(() => {
    inFrame = true;
    frame += 1;
  });
  scene.onAfterRender(() => {
    inFrame = false;
    if (recording) frameTimes.push(performance.now());
  });
  const nextFrame = (): Promise<void> =>
    new Promise((done) => {
      const stop = scene.onAfterRender(() => {
        stop();
        done();
      });
      scene.requestFrame();
    });
  const sha = async (values: Float32Array | Uint8Array): Promise<string> =>
    Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(values.buffer, values.byteOffset, values.byteLength).slice())), (b) => b.toString(16).padStart(2, '0')).join('');
  const runOf = (name: string) => {
    const run = flood?.runs.find((candidate) => candidate.name === name);
    if (run === undefined) throw new Error(`no run ${name}`);
    return run;
  };
  const stats = (intervals: number[]) => {
    const sorted = [...intervals].sort((a, b) => a - b);
    const at = (q: number) => (sorted.length ? (sorted[Math.min(sorted.length - 1, Math.floor(q * (sorted.length - 1)))] as number) : null);
    const median = sorted.length ? (sorted.length % 2 ? (sorted[(sorted.length - 1) / 2] as number) : ((sorted[sorted.length / 2 - 1] as number) + (sorted[sorted.length / 2] as number)) / 2) : null;
    return { frames: intervals.length, medianMs: median, meanMs: intervals.length ? intervals.reduce((a, b) => a + b, 0) / intervals.length : null, p90Ms: at(0.9), maxMs: at(1) };
  };
  const tool = {
    ready: true,
    siteId: site.manifest.siteId,
    timings: current.timings,
    loadTimings: current.loaded.timings,
    sites: () => [...siteSelect.options].map((option) => option.value),
    engine: {
      loading: () => scene.loading,
      partsDrawn: scene.partsDrawn,
      linesDrawn: scene.linesDrawn,
      setView: (view: Parameters<EngineScene['setView']>[0]) => scene.setView(view),
      lookAt: (e: number, n: number, h: number, distance: number, azimuthDeg: number, elevationDeg: number) => scene.lookAt(e, n, h, distance, azimuthDeg, elevationDeg),
      project: (e: number, n: number, h: number) => scene.project(e, n, h),
      memory: () => scene.memory(),
      canvas: () => ({ width: scene.canvas.width, height: scene.canvas.height, clientWidth: scene.canvas.clientWidth, clientHeight: scene.canvas.clientHeight, devicePixelRatio: window.devicePixelRatio }),
    },
    /** A pick as a click makes it, with the panel shown: what was hit, and the panel's text. */
    pickAt(x: number, y: number) {
      const pick = pickAndShow(current, x, y);
      return { pick, panel: panelElement.innerText };
    },
    panelText: () => panelElement.innerText,
    screenText: () => ({ floodState: floodState.textContent ?? '', shownRun: shownRunText.textContent ?? '', pace: paceText.textContent ?? '', sun: sunText.textContent ?? '', status: statusText.textContent ?? '' }),
    /** The attributes of a feature from the store, as the panel shows them: for the check against the package's file. */
    attributesOf(layer: string, id: string) {
      const view = site.store.layer(layer);
      const index = view.indexOf(id);
      if (index < 0) return null;
      // A relation's column holds a row of another layer: given as the identity it stands for, as the panel shows it.
      const relations = current.declared.find((declared) => declared.name === layer)?.relations ?? [];
      const out: Record<string, unknown> = {};
      for (const name of view.columnNames) {
        const column = view.column(name);
        const relation = relations.find((declared) => declared.name === name);
        if (!column.isPresent(index)) out[name] = null;
        else if (relation && column.kind === 'number') out[name] = site.store.layer(relation.to).idAt(column.values[index] as number);
        else out[name] = column.kind === 'number' ? column.values[index] : column.kind === 'boolean' ? column.values[index] === 1 : column.valueAt(index);
      }
      return out;
    },
    reads: () => ({ inFrames: reads.inFrames.length, first: reads.inFrames.slice(0, 20), outside: reads.outside, intervalReads: flood?.runs.map((run) => run.flood.intervalReads) ?? [] }),
    flood: flood === null ? null : {
      state: () => flood.state(),
      runs: () => flood.runs.map((run) => ({ name: run.name, ...run.flood.stamp, stopped: run.flood.stopped, raisedCells: run.raisedCells, blocked: run.blocked.reduce((a, b) => a + b, 0) })),
      start: () => flood.start(),
      pause: () => flood.pause(),
      reset: () => flood.reset(),
      setPace: (pace: Pace) => flood.setPace(pace),
      scenarioOn: () => flood.scenarioOn(),
      /** Steps by the engine's own frames, `steps` a frame, up to a step count; resolves when there. */
      async runTo(totalSteps: number, steps: number, maxMs = 600000) {
        const begin = performance.now();
        while (flood.state().steps < totalSteps && flood.state().stopped === null && performance.now() - begin < maxMs) {
          const left = totalSteps - flood.state().steps;
          const stop = scene.onBeforeRender(() => {
            stop();
            flood.advance(Math.min(steps, left));
          });
          await nextFrame();
        }
        return { ...flood.state(), wallMs: performance.now() - begin, frames: frame };
      },
      async fieldsSha256(name: string) {
        const run = runOf(name);
        const reached = await gpu.bracket(() => run.flood.read('reached'));
        return { stamp: reached.stamp, largest: await sha(reached.value.largest.values), arrival: await sha(reached.value.arrival.values), blocked: await sha(run.blocked) };
      },
      /** The depth as the water reads it against the flood's own read of it, cell for cell (outside any frame). */
      async checkMapping(name: string) {
        const run = runOf(name);
        const reading = await gpu.bracket(() => run.flood.read('depth'));
        const drawn = await run.water.depthAsDrawn();
        const own = reading.value.values;
        let differ = 0;
        let wet = 0;
        for (let k = 0; k < own.length; k += 1) {
          if (!Object.is(own[k], drawn[k])) differ += 1;
          if ((own[k] as number) >= 0.01) wet += 1;
        }
        return { stamp: reading.stamp, cells: own.length, differ, wet, glError: gl.getError() };
      },
    },
    coupling: coupling === null ? null : {
      read: async () => {
        await coupling.read();
        return coupling.runs.map((entry) => ({ name: entry.run.name, identity: entry.identity, stamp: entry.table?.run.stamp ?? null, features: entry.table?.features.length ?? 0 }));
      },
      table: (name: string) => coupling.runs.find((entry) => entry.run.name === name)?.table ?? null,
      comparison: () => (coupling.comparison === null ? null : { both: coupling.comparison.both.length }),
      linkMs: () => coupling.linkMs,
    },
    scenario: {
      toggle: () => ({ hidden: scenarioRow.hidden, checked: scenarioToggle.checked, label: scenarioLabel.textContent ?? '' }),
      /** As a person's click does: the box's change event, the question answered by the driver's dialog handler. */
      click: () => scenarioToggle.click(),
    },
    /**
     * The engine's own loop for `seconds` after `skip`, the flood at `steps`
     * steps a frame (0: still, the frames still drawn): the times between
     * frames, experiment 025's cap-off case.
     */
    async loop(skip: number, seconds: number, steps: number) {
      if (flood !== null) {
        flood.setPace({ kind: 'steps', perFrame: steps });
        if (steps > 0) flood.start();
        else flood.pause();
      }
      scene.keepDrawing(true);
      frameTimes.length = 0;
      const stamp0 = flood?.state() ?? null;
      recording = true;
      await new Promise((done) => window.setTimeout(done, (skip + seconds) * 1000));
      recording = false;
      flood?.pause();
      scene.keepDrawing(false);
      const stamp1 = flood?.state() ?? null;
      const from = (frameTimes[0] ?? 0) + skip * 1000;
      const kept = frameTimes.filter((t) => t >= from);
      const intervals = kept.slice(1).map((t, k) => t - (kept[k] as number));
      return { ...stats(intervals), steps: stamp1 && stamp0 ? stamp1.steps - stamp0.steps : 0, simulatedSeconds: stamp1 && stamp0 ? stamp1.time - stamp0.time : 0 };
    },
  };
  (window as unknown as { datumTool: typeof tool }).datumTool = tool;
}

async function main(): Promise<void> {
  const listed = await fetchJson<{ sites: SiteEntry[] }>('/sites.json').catch(() => ({ sites: [] as SiteEntry[] }));
  const wantedId = params.get('site');
  let sites = listed.sites;
  if (wantedId !== null && !sites.some((entry) => entry.siteId === wantedId)) sites = [...sites, { siteId: wantedId, runs: [], scenarios: [], credits: [] }];
  if (sites.length === 0) {
    messageElement.textContent = 'No site is built yet. Build one from the repository root, then reload this page:\n\nuv run --project tools python tools/demo.py';
    return;
  }
  for (const entry of sites) {
    const option = document.createElement('option');
    option.value = entry.siteId;
    option.textContent = entry.siteId + (entry.runs.length > 0 ? ' (with a flood)' : '');
    siteSelect.append(option);
  }
  const first = sites.find((entry) => entry.siteId === (wantedId ?? DEFAULT_SITE)) ?? (sites[0] as SiteEntry);
  siteSelect.value = first.siteId;
  siteSelect.addEventListener('change', () => {
    const entry = sites.find((candidate) => candidate.siteId === siteSelect.value);
    if (entry === undefined || open === null) return;
    const ran = open.flood !== null && open.flood.state().time > 0;
    if (ran && !window.confirm(`The flood on ${open.entry.siteId} is at ${clock(open.flood?.state().time ?? 0)}. Opening ${entry.siteId} ends it. Open ${entry.siteId}?`)) {
      siteSelect.value = open.entry.siteId;
      return;
    }
    // The address says which site is open, and nothing a driver asked for.
    const next = new URLSearchParams({ site: entry.siteId });
    if (selfTest) next.set('selftest', '1');
    window.history.replaceState(null, '', `?${next}`);
    openSite(entry, false).catch(fail);
  });
  await openSite(first, true);
}

function fail(error: unknown): void {
  const text = error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error);
  messageElement.textContent = `Something failed: ${text}`;
  (window as unknown as { datumToolError?: string }).datumToolError = text;
}

main().catch(fail);
