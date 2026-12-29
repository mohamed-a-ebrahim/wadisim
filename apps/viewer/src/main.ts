// The viewer: a site package loaded through modules/io-site and drawn, as its
// manifest declares, on the scene host of modules/render-three, in the look the
// owner accepted (form R with W2, ADR-013). A person opens it with no URL to
// write: picks a place from the sites found in data/processed/, sets the date
// and hour of the sun, the look and the form of the water (ADR-013 amendment
// 1), runs the flood at a pace of the clock they choose (pace.ts), turns the
// place's scenario on and off, and clicks a building, a road or a barrier to
// read what the flood did to it, in each case, side by side.
//
// The app composes modules and shows what they return. It holds no spatial or
// simulation logic: the sun is modules/sun's, the results modules/query's.
// Nothing here names a layer, a column or a value of a site.
//
// URL parameters, for drivers; a person needs none:
//   site=<id>          the site to open (default below, or the first listed)
//   backend=webgl2     force the renderer's WebGL 2 backend
//   factor=<n>         the terrain render grid, n times coarser than the package
//                      grid; without it the rule of ADR-008 part 2 chooses
//   width, height      a fixed canvas size in CSS pixels, for measurements
//   selftest=1         expose window.datumSelfTest, window.datumLook and, with a
//                      flood, window.datumFlood and window.datumCoupling
//                      (selftest.ts). A page with it builds the flood and the
//                      scenario its URL asks for and no other
//   look=L0|L4|R|RW2   the look (looks.ts; default RW2)
//   water=first|second the water's form in the full looks (looks.ts; default second)
//   waterwithout=PARTS the parts of the water's second form left out, a list of
//                      clarity, reflection, marks, far; none for every part drawn
//                      (looks.ts; default marks, the owner's water, D-083)
//   lines=off          no lines draped on the terrain (the step 2 checks)
//   sun=<ISO moment>   the sun's moment, in place of today at 14:00 local solar time
//   aerial=1           the aerial photograph on the ground, where there is one
//   inflow, outflow, rain, simfactor, cap, stabiliserdepth, manning, steps, pace,
//   maxsteps, run, arrival
//                      a flood on the site: see flood.ts
//   runfile=<file>     a run file of the site (data/runs/<site-id>/), as a person gets it
//   scenario, underwater
//                      a scenario of the site, and the depth of a road's length
//                      under water: see coupling.ts
//   traffic, vehicles, seed, trafficpace
//                      the traffic on the site's road network: see traffic.ts

import { localMeanSolarToUtc, siteSun, utcToLocalMeanSolar } from '../../../modules/sun/index';
import { loadSite } from '../../../modules/io-site/index';
import type { LoadedSite, ManifestLayer } from '../../../modules/io-site/index';
import type { GridSpec } from '../../../kernel/frame/index';
import type { FeatureRef, PickResult } from '../../../kernel/repr/index';
import type { StoreView } from '../../../kernel/store/index';
import type { SurfaceImage } from '../../../modules/render-three/index';
import { composeScene } from './composition';
import type { Scene } from './composition';
import { clock, composeCoupling, couplingRequestFrom, legendItems, loadScenarioInto, resultView, runLabel } from './coupling';
import type { Coupling, LoadedScenario } from './coupling';
import { composeFlood, floodFactorFor, floodRequestFrom, runFileParams } from './flood';
import type { FloodControl, FloodRequest, RunFile } from './flood';
import { DEFAULT_LOOK, DEFAULT_WATER, LOOKS, WATER_FORMS, lookOf, settingsWithWater, waterFormOf, waterPartsLeftOut } from './looks';
import type { ViewerLook, WaterFormId } from './looks';
import { DEFAULT_MAX_STEPS } from './flood';
import { PACES, choiceOf, paceOf, paceWords } from './pace';
import type { Pace } from '../../../kernel/sim/index';
import { installClockTest, installCouplingTest, installLookTest, installSelfTest, installTrafficTest } from './selftest';
import { OWN_MAX_STEPS_PER_FRAME, composeTraffic, trafficRequestFrom } from './traffic';
import type { TrafficControl, TrafficRun } from './traffic';
import { TRAFFIC_STEP_SECONDS } from '../../../modules/traffic/index';

const params = new URLSearchParams(window.location.search);
// The default is the one site id the app may name (hard rule 14). The
// dev server serves data/processed/ at its root (vite.config.ts).
const DEFAULT_SITE = 'valkenburg-pilot';
const forceWebGL = params.get('backend') === 'webgl2';
const factorFromUrl = params.get('factor') === null ? null : Number(params.get('factor'));
const fixedWidth = Number(params.get('width') ?? '0');
const fixedHeight = Number(params.get('height') ?? '0');
const selfTest = params.get('selftest') === '1';
const drawLines = params.get('lines') !== 'off';
/** The hour of local mean solar time the sun is set to when nothing else says (a default of step 5). */
const DEFAULT_SOLAR_HOUR = 14;

const element = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const stageElement = element('stage');
const sceneElement = element('scene');
const panelElement = element('panel');
const statusText = element('status-text');
const creditsText = element('credits');
const messageElement = element('message');
const siteSelect = element<HTMLSelectElement>('site');
const lookSelect = element<HTMLSelectElement>('look');
const waterSelect = element<HTMLSelectElement>('water');
const waterNote = element('water-note');
const aerialRow = element('aerial-row');
const aerialToggle = element<HTMLInputElement>('aerial');
const aerialCredit = element('aerial-credit');
const maskToggle = element<HTMLInputElement>('mask-view');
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
const floodState = element('flood-state');
const shownRunText = element('shown-run');
const legendElement = element('legend');
const noFlood = element('no-flood');
const trafficSection = element('traffic-section');
const trafficButtons = element('traffic-buttons');
const trafficRun = element<HTMLButtonElement>('traffic-run');
const trafficReset = element<HTMLButtonElement>('traffic-reset');
const trafficClock = element('traffic-clock');
const trafficState = element('traffic-state');
const clockSection = element('clock-section');
const paceSelect = element<HTMLSelectElement>('pace');
const paceText = element('pace-text');

// With a fixed canvas size the stage takes that size, so the boxes stay on the
// scene and not on the page around it.
if (fixedWidth > 0 && fixedHeight > 0) {
  stageElement.style.inset = '0 auto auto 0';
  stageElement.style.width = `${fixedWidth}px`;
  stageElement.style.height = `${fixedHeight}px`;
}

/** What the dev server lists of a site (vite.config.ts). */
interface SiteEntry {
  readonly siteId: string;
  readonly runs: readonly { readonly file: string; readonly title: string }[];
  readonly scenarios: readonly string[];
  /** Whose data the site is drawn from (data/credits/<site-id>.json); empty when there is no such file. */
  readonly credits: readonly { readonly what: string; readonly credit: string; readonly licence: string; readonly url: string }[];
  readonly aerial: { readonly image: string; readonly box: SurfaceImage['box']; readonly attribution: string } | null;
}

/** The tool's own state: it stays when the site changes. */
const tool = {
  look: lookOf(params.get('look') ?? DEFAULT_LOOK),
  water: waterFormOf(params.get('water')),
  /** Parts of the water's second form left out: the viewer's default (the marks), or a driver's list. */
  waterWithout: waterPartsLeftOut(params.get('waterwithout')),
  date: '',
  hours: DEFAULT_SOLAR_HOUR,
  /** A moment the URL fixed, until the person moves the date or the hour. */
  fixedUtc: params.get('sun'),
  aerial: params.get('aerial') === '1',
  scenarioOn: false,
};
{
  const today = new Date();
  tool.date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
}

/** What is open now. */
interface Open {
  readonly entry: SiteEntry;
  readonly loaded: LoadedSite;
  readonly scene: Scene;
  readonly scenario: LoadedScenario | null;
  readonly flood: FloodControl | null;
  readonly coupling: Coupling | null;
  readonly traffic: TrafficControl | null;
  readonly runTitle: string | null;
  /** The most steps a frame of the shared clock may take: what "as fast as it goes" is. */
  readonly maxStepsPerFrame: number;
  view: StoreView;
  declared: readonly ManifestLayer[];
  lastPick: PickResult | null;
  picks: number;
  shownAt: number;
}
let open: Open | null = null;
/** When the traffic's words were last written. */
let trafficShownAt = 0;

const UNKNOWN_DATUM = 'vertical datum unknown';

/** A height with its datum: with none, the text says so right beside the number. */
function heightText(scene: Scene, text: string): string {
  return scene.site.frame.verticalDatum === null ? `${text} (${UNKNOWN_DATUM})` : text;
}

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

/** A feature's flood results, both cases side by side, in plain words. */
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

/** A traffic run's name for a person, as the flood's runs are named. */
function trafficRunLabel(run: TrafficRun): string {
  const scenarioId = open?.scenario?.file.id ?? null;
  return run.name === 'scenario' && scenarioId !== null ? `With ${scenarioId}` : run.name === 'base' ? 'As it is' : 'Now';
}

/** What the traffic did on a road, in each run side by side, in plain words. */
function showTraffic(feature: FeatureRef): void {
  const traffic = open?.traffic ?? null;
  if (traffic === null) return;
  const views = traffic.roadOf(feature);
  if (views === null) return;
  const table = section('The traffic');
  if (views.length > 1) {
    const head = table.createTHead().insertRow();
    head.insertCell();
    for (const run of traffic.runs) {
      const th = document.createElement('th');
      th.textContent = trafficRunLabel(run);
      head.append(th);
    }
  }
  const body = table.createTBody();
  const row = (label: string, values: readonly string[]): void => {
    const tr = body.insertRow();
    tr.insertCell().textContent = label;
    for (const value of values) tr.insertCell().textContent = value;
  };
  const arrivalDepth = open?.coupling?.runs[0]?.description.arrivalDepth ?? null;
  row('Vehicles that drove on it', views.map((view) => (view.carries ? String(view.vehiclesOn) : 'no vehicles: not a road for them here')));
  row(
    'Closed to vehicles',
    views.map((view) => (!view.carries ? '' : view.closedAt === null ? 'not closed' : `from ${clock(view.closedAt)}, when the water first reached ${arrivalDepth === null ? 'it' : `${Math.round(arrivalDepth * 100)} cm on it`}`)),
  );
  row('Vehicles standing on it', views.map((view) => (view.carries ? String(view.standing) : '')));
  const p = document.createElement('p');
  p.className = 'note';
  p.textContent = traffic.onFloodClock
    ? `The traffic at ${clock(traffic.shown().time)}. It moves only as far as the flood's results have been read, so it runs a little behind the water. A road closes whole, at the first moment the water reaches it anywhere.`
    : `The traffic at ${clock(traffic.shown().time)}.`;
  panelElement.append(p);
}

/** What a feature is, in a person's words, from what the package and the scene know of it. */
function kindOf(scene: Scene, feature: FeatureRef): string {
  if (scene.solids.some((entry) => entry.featureLayer === feature.layer)) return `a building (layer ${feature.layer})`;
  const scenario = open?.scenario ?? null;
  if (scenario !== null && scenario.file.barriers.some((barrier) => barrier.layer === feature.layer)) return `a barrier of the scenario ${scenario.file.id}`;
  if (scene.lines.some((entry) => entry.layer === feature.layer)) return `a road or path (layer ${feature.layer})`;
  return `a feature of layer ${feature.layer}`;
}

/** A feature, by its reference: the flood's results, then its attributes from the data. */
function showFeature(scene: Scene, feature: FeatureRef, pick: PickResult | null): void {
  if (open === null) return;
  panelElement.replaceChildren();
  const { site } = scene;
  heading(feature.id, kindOf(scene, feature));
  showResults(feature);
  showTraffic(feature);
  const details = document.createElement('details');
  const summary = document.createElement('summary');
  summary.textContent = 'What the data says about it';
  const table = document.createElement('table');
  details.append(summary, table);
  panelElement.append(details);
  const layer = open.view.layer(feature.layer);
  const index = layer.indexOf(feature.id);
  // A relation's column holds a row of another layer. A row is internal to the
  // store, so the panel shows the identity it stands for.
  const declaredLayer = open.declared.find((declared) => declared.name === layer.name);
  const relations = declaredLayer?.relations ?? [];
  // The unit a column declares, shown after its number: the package's own wording.
  const unitOf = (name: string): string => {
    const unit = declaredLayer?.columns.find((declared) => declared.name === name)?.unit;
    return unit ? ` ${unit}` : '';
  };
  // The columns the viewer knows to be heights: the base and the top of a solids declaration of this layer.
  const heights = new Set(site.manifest.solids.filter((declared) => declared.layer === layer.name).flatMap((declared) => [declared.base, declared.top]));
  for (const name of layer.columnNames) {
    const column = layer.column(name);
    const relation = relations.find((declared) => declared.name === name);
    let text: string;
    if (!column.isPresent(index)) text = relation ? 'none' : 'missing';
    else if (relation && column.kind === 'number') text = open.view.layer(relation.to).idAt(column.values[index] as number);
    else if (column.kind === 'number' && heights.has(name)) text = heightText(scene, `${column.values[index]}${unitOf(name)}`);
    else if (column.kind === 'number') text = `${column.values[index]}${unitOf(name)}`;
    else if (column.kind === 'boolean') text = column.values[index] === 1 ? 'yes' : 'no';
    else text = column.valueAt(index) ?? 'missing';
    addRow(table, name, text);
  }
  const solids = scene.solidsOf(feature);
  if (solids !== null) addRow(table, 'solids drawn', String(solids));
  if (pick !== null) showPosition(scene, pick);
}

/** The ground where it was clicked, and the roads the flood is read along in that cell. */
function showTerrain(scene: Scene, pick: PickResult): void {
  panelElement.replaceChildren();
  const { site, terrain } = scene;
  heading('Ground', 'the terrain, where you clicked');
  const table = section('The ground here');
  const maskClass = terrain.maskClassAt(pick.position.e, pick.position.n);
  const label = site.terrain.maskClasses.find((declared) => declared.value === maskClass)?.label;
  addRow(table, 'Height comes from', maskClass === null ? 'outside the data' : label ? label : `class ${maskClass}`);
  showPosition(scene, pick);
  for (const line of open?.coupling?.linesAtPoint(pick.position.e, pick.position.n) ?? []) {
    const h = document.createElement('h3');
    h.textContent = `Road read in this cell: ${line.id}`;
    panelElement.append(h);
    showResults(line);
  }
}

function showPosition(scene: Scene, pick: PickResult): void {
  const { site } = scene;
  const table = section('Where you clicked');
  addRow(table, 'Clicked point E', pick.position.e.toFixed(3));
  addRow(table, 'Clicked point N', pick.position.n.toFixed(3));
  addRow(table, 'Clicked point height', heightText(scene, pick.position.h.toFixed(3)));
  addRow(table, 'Coordinates', `${site.frame.horizontalCrs}, ${site.frame.verticalDatum ?? UNKNOWN_DATUM}`);
}

/** The roads with the most length under water in the shown case; a click shows one. */
function showLinesUnderWater(scene: Scene): void {
  panelElement.replaceChildren();
  const coupling = open?.coupling ?? null;
  if (coupling === null) return;
  const shownName = open?.flood?.shownRun ?? 'base';
  const results = coupling.runs.find((entry) => entry.run.name === shownName);
  heading('Roads under water', `${results ? runLabel(results) : ''}: the longest stretches under ${Math.round(coupling.underWaterDepth * 100)} cm of water or more`);
  const table = section('Road, and its length under water');
  const lines = coupling.linesUnderWater(25);
  if (lines.length === 0) addRow(table, 'none', coupling.runs.some((entry) => entry.table === null) ? 'the results are not read yet: run the flood' : '');
  for (const line of lines) {
    const tr = addRow(table, line.id, `${line.length?.underWater.toFixed(0)} of ${line.length?.read.toFixed(0)} m, up to ${line.largestDepth?.toFixed(2)} m deep`);
    tr.className = 'clickable';
    tr.addEventListener('click', () => {
      scene.select({ layer: line.layer, id: line.id });
      showFeature(scene, { layer: line.layer, id: line.id }, null);
    });
  }
}

/** Shows what was picked. Everything shown comes from the store, the frame or a module. */
function showPick(scene: Scene, pick: PickResult | null): void {
  panelElement.replaceChildren();
  if (pick === null) return;
  if (pick.feature !== null) showFeature(scene, pick.feature, pick);
  else showTerrain(scene, pick);
}

function selectEverywhere(feature: FeatureRef | null): void {
  if (open === null) return;
  open.scene.select(feature);
  for (const wall of open.scenario?.walls ?? []) wall.select(feature);
}

// --- the sun --------------------------------------------------------------------------

const COMPASS = ['north', 'north-north-east', 'north-east', 'east-north-east', 'east', 'east-south-east', 'south-east', 'south-south-east', 'south', 'south-south-west', 'south-west', 'west-south-west', 'west', 'west-north-west', 'north-west', 'north-north-west'];
const hhmm = (hours: number): string => {
  const minutes = Math.round(hours * 60);
  return `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
};

function applySun(): void {
  if (open === null) return;
  const { scene } = open;
  const globe = scene.site.manifest.globe;
  sunDate.value = tool.date;
  sunHour.value = String(tool.hours);
  if (globe === undefined) {
    scene.host.setSun(null);
    sunDate.disabled = true;
    sunHour.disabled = true;
    sunText.textContent = "This place's data does not say where it is on the globe, so the sun is a fixed one (from 150° of grid north, 48° high).";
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
  scene.host.setSun(sun.toward);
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

// --- the look --------------------------------------------------------------------------

for (const look of LOOKS) {
  const option = document.createElement('option');
  option.value = look.id;
  option.textContent = look.label;
  lookSelect.append(option);
}
lookSelect.value = tool.look.id;

for (const form of WATER_FORMS) {
  const option = document.createElement('option');
  option.value = form.id;
  option.textContent = form.label;
  waterSelect.append(option);
}
waterSelect.value = tool.water;

/** The look's settings with the water's form the tool has. */
const lookSettings = (look: ViewerLook) => settingsWithWater(look, tool.water, tool.waterWithout);

/** The water's choice: the forms are of the full looks; the plain look draws its water as it always did. */
function showWaterChoice(look: ViewerLook): void {
  waterSelect.value = tool.water;
  const full = look.settings.level === 4;
  waterSelect.disabled = !full;
  waterNote.hidden = full;
  waterNote.textContent = full ? '' : 'The plain look draws the water plainly; its two forms are of the full looks.';
}

async function applyLook(look: ViewerLook): Promise<void> {
  tool.look = look;
  lookSelect.value = look.id;
  showWaterChoice(look);
  if (open === null) return;
  messageElement.textContent = `Preparing the look: ${look.label}`;
  await open.scene.host.setLook(lookSettings(look));
  await open.flood?.setWaterMeshStep(look.waterMeshStep);
  messageElement.textContent = '';
  showStatus();
}
lookSelect.addEventListener('change', () => {
  void applyLook(lookOf(lookSelect.value));
});

async function applyWater(form: WaterFormId): Promise<void> {
  tool.water = form;
  await applyLook(tool.look);
}
waterSelect.addEventListener('change', () => {
  void applyWater(waterFormOf(waterSelect.value));
});

aerialToggle.addEventListener('change', () => {
  tool.aerial = aerialToggle.checked;
  aerialCredit.hidden = !tool.aerial || open?.entry.aerial == null;
  if (open?.scene.terrain.hasImage) open.scene.terrain.setImageShown(tool.aerial);
});
maskToggle.addEventListener('change', () => open?.scene.terrain.setMaskView(maskToggle.checked));

// --- the flood --------------------------------------------------------------------------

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
      : open.flood.shownRun === 'scenario'
        ? `On the screen: the water with ${scenarioId}. The barrier is drawn in red.`
        : `On the screen: the water as the place is, without ${scenarioId}.`;
}

// --- the traffic --------------------------------------------------------------------------

function showTrafficState(): void {
  const traffic = open?.traffic ?? null;
  if (traffic === null) return;
  trafficRun.textContent = traffic.running ? 'Pause' : traffic.shown().time > 0 ? 'Go on' : 'Run';
  const { counts, time } = traffic.shown();
  const standing = counts.standingClosed + counts.standingNoWay;
  const lines = [
    `${counts.vehicles} vehicles at ${clock(time)}: ${counts.moving} driving, ${counts.arrived} arrived, ${standing} standing${standing > 0 ? ` (${counts.standingClosed} where the water closed their road, ${counts.standingNoWay} with no way left)` : ''}, ${counts.waiting} not yet set off.`,
    traffic.onFloodClock ? `Roads closed by the water: ${counts.closedRoads} of the ${counts.vehicleRoads} roads that carry vehicles.` : `No flood here: no road closes. ${counts.vehicleRoads} roads carry vehicles.`,
  ];
  trafficState.textContent = lines.join('\n');
}

// --- the clock ---------------------------------------------------------------------------

/** The shared clock: the flood's when there is one, the traffic's own when there is not. */
function clockNow(current: Open): { pace: Pace; stepSeconds: number; what: string; measured: number | null; set(pace: Pace): void } | null {
  if (current.flood !== null) {
    const flood = current.flood;
    const state = flood.state();
    return { pace: state.pace, stepSeconds: state.timeStep, what: current.traffic === null ? 'the flood' : 'the flood and the traffic', measured: null, set: (pace) => flood.setPace(pace) };
  }
  if (current.traffic !== null) {
    const traffic = current.traffic;
    return { pace: traffic.pace, stepSeconds: TRAFFIC_STEP_SECONDS, what: 'the traffic', measured: traffic.running ? traffic.ratio() : null, set: (pace) => traffic.setPace(pace) };
  }
  return null;
}

/** The pace's choice and its words: the paces of pace.ts, and a pace a driver's URL set when it is none of them. */
function showClock(): void {
  const current = open;
  const clockState = current === null ? null : clockNow(current);
  clockSection.hidden = clockState === null;
  if (current === null || clockState === null) return;
  const choice = choiceOf(clockState.pace, current.maxStepsPerFrame);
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
  paceText.textContent = paceWords(clockState.pace, clockState.stepSeconds, clockState.what, clockState.measured);
}

paceSelect.addEventListener('change', () => {
  const current = open;
  if (current === null) return;
  const choice = PACES.find((pace) => pace.id === paceSelect.value);
  const clockState = clockNow(current);
  if (choice === undefined || clockState === null) return;
  clockState.set(paceOf(choice, current.maxStepsPerFrame));
  showClock();
});

trafficRun.addEventListener('click', () => {
  const traffic = open?.traffic;
  if (!traffic || traffic.onFloodClock) return;
  if (traffic.running) traffic.pause();
  else traffic.start();
  showTrafficState();
});
trafficReset.addEventListener('click', () => {
  open?.traffic?.reset();
  showTrafficState();
});

floodRun.addEventListener('click', () => {
  const flood = open?.flood;
  if (!flood) return;
  if (flood.state().running) flood.pause();
  else flood.start();
  showFloodState();
});
floodReset.addEventListener('click', () => {
  open?.flood?.reset();
  showFloodState();
});
floodRoads.addEventListener('click', () => {
  const current = open;
  if (current?.coupling == null) return;
  void current.coupling.read().then(() => showLinesUnderWater(current.scene));
});

function showScenario(on: boolean): void {
  tool.scenarioOn = on;
  scenarioToggle.checked = on;
  if (open === null || open.flood === null || open.scenario === null) return;
  const name = on ? 'scenario' : 'base';
  open.flood.showRun(name);
  open.coupling?.showRun(name);
  open.traffic?.showRun(name);
  for (const wall of open.scenario.walls) wall.setVisible(on);
  showFloodState();
}
scenarioToggle.addEventListener('change', () => showScenario(scenarioToggle.checked));

// --- the status, for whoever wants the technical details -------------------------------------

function showStatus(): void {
  if (open === null) return;
  const { scene, loaded, scenario, flood, coupling } = open;
  const { site, host, terrain } = scene;
  const description = host.describe();
  const terrainStats = terrain.stats;
  const drawn = new Set(scene.solids.map((entry) => entry.declaration.layer));
  const draped = new Set(scene.lines.map((entry) => entry.layer));
  const kindOfLayer = (name: string): string => site.manifest.layers.find((declared) => declared.name === name)?.geometry ?? '';
  const lines = [
    `site: ${site.manifest.siteId}   frame: ${site.frame.horizontalCrs}, ${site.frame.verticalDatum ?? UNKNOWN_DATUM}`,
    `look: ${description.look.name} (level ${description.look.level}${description.look.upscale ? ', upscaled' : ''}${description.look.water === null ? '' : `, the water's ${description.look.water} form${description.look.water === 'second' && tool.waterWithout.length > 0 ? ` without ${tool.waterWithout.join(', ')}` : ''}`}); sun: ${description.sun === 'given' ? 'at its place for the moment shown' : 'the fixed one'}`,
    ...(scenario === null
      ? []
      : [`scenario: ${scenario.file.id}, version ${scenario.changes.version}: ${scenario.changes.touched.map((touched) => `${touched.kind} ${touched.layer} (${touched.ids.length})`).join(', ')}; ${scenario.walls.map((wall) => `${wall.stats?.walls ?? 0} barrier drawn`).join(', ')}`]),
    `layers: ${site.store.layerNames
      .map((name) => `${name} ${site.store.layer(name).count} ${kindOfLayer(name)}${drawn.has(name) ? ', drawn as solids' : ''}${draped.has(name) ? ', draped' : ''}`)
      .join('; ')}`,
    `renderer: ${description.renderer}, ${description.backend} backend, three r${description.threeRevision}`,
    terrainStats
      ? `terrain: factor ${terrainStats.factor} (${scene.terrainFactor.byRule ? 'by the rule' : 'from the URL'}${scene.terrainFactor.withinBudget ? '' : ', over the budget'}), ` +
        `${scene.terrainFactor.cellSize} m cells, ${terrainStats.vertices} vertices, ${terrainStats.triangles} triangles in ${terrainStats.chunks} chunks`
      : 'terrain: not built',
    ...(scene.solids.length === 0 ? ['solids: none declared'] : []),
    ...scene.solids.map(({ declaration, featureLayer, representation }) => {
      const stats = representation.stats;
      return stats
        ? `solids of ${declaration.layer}: ${stats.solids} for ${stats.features} features of ${featureLayer}, ${stats.triangles} triangles, ${stats.skippedSolids} not drawn`
        : `solids of ${declaration.layer}: not built`;
    }),
    ...scene.lines.map(({ layer, representation }) => `lines of ${layer}: ${representation.stats?.lines ?? 0} draped, ${representation.stats?.triangles ?? 0} triangles, ${representation.stats?.skipped ?? 0} with no length`),
    `load ${loaded.timings.totalMs.toFixed(0)} ms, terrain ${terrainStats?.buildMs.toFixed(0) ?? '?'} ms, solids ${scene.solids.map((entry) => entry.representation.stats?.buildMs.toFixed(0) ?? '?').join(' + ') || '0'} ms`,
    ...(flood === null ? [] : [flood.statusLine(), `water: ${flood.state().waterTriangles} triangles, a vertex every ${flood.state().waterMeshStep} cell(s); shown: the ${flood.shownRun} run`]),
    ...(open.traffic === null
      ? []
      : [
          `traffic: ${open.traffic.runs.map((run) => `${run.name} ${run.traffic.runId} at ${run.traffic.stamp.time.toFixed(1)} s, ${run.traffic.inputs.closures.length} closures known to ${run.covered.toFixed(0)} s`).join('; ')}; ${open.traffic.runs[0]?.traffic.graph.edgeCount ?? 0} edges of ${open.traffic.layer}, ${open.traffic.bodies.stats?.triangles ?? 0} triangles of vehicles`,
        ]),
    ...(coupling === null
      ? []
      : [
          `results per feature: ${coupling.runs
            .map((entry) => `${entry.run.name} ${entry.table === null ? 'not read' : `read at ${entry.table.run.stamp.time.toFixed(0)} s`}${entry.run.raisedCells > 0 ? `, ${entry.run.raisedCells} cells raised by barriers` : ''}; identity ${entry.identity.slice(0, 12)}`)
            .join('; ')}; links ${coupling.linkMs.map((ms) => ms.toFixed(0)).join(' + ')} ms`,
        ]),
  ];
  statusText.textContent = lines.join('\n');
}

// --- opening a site --------------------------------------------------------------------------

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return (await response.json()) as T;
}

/** The flood a page builds: the URL's for a driver, the site's first run file for a person. */
async function floodRequestFor(entry: SiteEntry, grid: GridSpec, backend: 'webgpu' | 'webgl2', fromUrl: boolean): Promise<{ request: FloodRequest; title: string | null } | null> {
  if (fromUrl) {
    const urlRequest = floodRequestFrom(params);
    if (urlRequest !== null) return { request: urlRequest, title: null };
  }
  // A driver gets the run file it names and no other; a person the site's first.
  const named = fromUrl ? params.get('runfile') : null;
  const fileName = named ?? (fromUrl && selfTest ? null : (entry.runs[0]?.file ?? null));
  if (fileName === null) return null;
  const run = await fetchJson<RunFile>(`/runs/${entry.siteId}/${fileName}`);
  if (run.siteId !== entry.siteId) throw new Error(`the run file ${fileName} is of ${run.siteId}, not ${entry.siteId}`);
  const merged = runFileParams(run, floodFactorFor(grid, backend));
  // A driver's own parameters of pace, arrival and start stay.
  for (const key of ['steps', 'pace', 'maxsteps', 'run', 'arrival', 'simfactor']) {
    const value = fromUrl ? params.get(key) : null;
    if (value !== null) merged.set(key, value);
  }
  const request = floodRequestFrom(merged);
  return request === null ? null : { request, title: run.title ?? fileName };
}

async function loadImage(url: string): Promise<ImageBitmap> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return createImageBitmap(await response.blob());
}

/** Frees everything of the open site. */
function closeSite(): void {
  if (open === null) return;
  open.scene.host.stop();
  open.traffic?.dispose();
  open.flood?.dispose();
  open.scene.host.dispose();
  panelElement.replaceChildren();
  open = null;
}

/** Opens a site: its scene in the tool's look and sun, its scenario and its flood. `fromUrl`: as the page's URL asks. */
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
  messageElement.textContent = `Loading ${entry.siteId}`;
  const loaded = await loadSite(`/${entry.siteId}`);
  const { site } = loaded;
  const terrainImage = entry.aerial === null ? undefined : { source: await loadImage(entry.aerial.image), box: entry.aerial.box };
  messageElement.textContent = `Building ${entry.siteId}`;
  const scene = await composeScene(site, {
    container: sceneElement,
    forceWebGL,
    terrainFactor: fromUrl ? factorFromUrl : null,
    drawLines,
    ...(terrainImage ? { terrainImage } : {}),
    ...(fixedWidth > 0 && fixedHeight > 0 ? { size: { width: fixedWidth, height: fixedHeight } } : {}),
  });
  const { host, terrain } = scene;
  if (terrain.hasImage) terrain.setImageShown(tool.aerial);
  aerialRow.hidden = entry.aerial === null;
  // The photograph's credit is shown while the photograph is drawn.
  aerialCredit.hidden = entry.aerial === null || !tool.aerial;
  aerialCredit.textContent = entry.aerial === null ? '' : `Aerial photograph: ${entry.aerial.attribution}. Drawn with the full looks.`;
  aerialToggle.checked = tool.aerial;
  maskToggle.checked = false;

  // A scenario: the URL's for a driver, the site's first for a person when it has a flood.
  const scenarioFile = fromUrl && selfTest ? couplingRequestFrom(params).scenarioFile : fromUrl && params.get('scenario') !== null ? params.get('scenario') : entry.runs.length > 0 ? (entry.scenarios[0] ?? null) : null;
  const backend = host.backend;
  const wanted = await floodRequestFor(entry, site.terrain.heights.grid, backend, fromUrl);
  let scenario: LoadedScenario | null = null;
  if (scenarioFile !== null && wanted !== null) {
    messageElement.textContent = `Loading the scenario ${scenarioFile}`;
    scenario = await loadScenarioInto(scene, scenarioFile);
  }

  // The first view: the whole terrain, obliquely, from the south.
  const bounds = terrain.bounds();
  if (bounds !== null) host.setViewToBox(bounds, 180, 38);

  let flood: FloodControl | null = null;
  let coupling: Coupling | null = null;
  if (wanted !== null) {
    messageElement.textContent = 'Preparing the flood';
    flood = await composeFlood(scene, wanted.request, scenario === null ? null : { view: scenario.view, barriers: scenario.file.barriers }, tool.look.waterMeshStep);
    if (wanted.request.inputs.arrivalDepth !== undefined) {
      messageElement.textContent = 'Linking the flood grid to buildings and roads';
      coupling = await composeCoupling(scene, flood, wanted.request, couplingRequestFrom(params));
    }
  }
  // The traffic, where the package has a network: the URL's for a driver, the defaults for a person.
  const trafficRequest = trafficRequestFrom(fromUrl ? params : new URLSearchParams());
  let traffic: TrafficControl | null = null;
  if (loaded.network !== null && trafficRequest !== null) {
    messageElement.textContent = 'Preparing the traffic';
    traffic = await composeTraffic(scene, loaded.network, flood, coupling, trafficRequest);
  }
  open = {
    entry,
    loaded,
    scene,
    scenario,
    flood,
    coupling,
    traffic,
    runTitle: wanted?.title ?? null,
    maxStepsPerFrame:
      flood !== null ? (wanted?.request.pace.kind === 'ratio' ? wanted.request.pace.maxStepsPerFrame : DEFAULT_MAX_STEPS) : OWN_MAX_STEPS_PER_FRAME,
    view: scenario?.view ?? site.store,
    declared: [...site.manifest.layers, ...(scenario?.file.layers ?? [])],
    lastPick: null,
    picks: 0,
    shownAt: 0,
  };
  const current = open;

  messageElement.textContent = `Preparing the look: ${tool.look.label}`;
  applySun();
  showWaterChoice(tool.look);
  await host.setLook(lookSettings(tool.look));

  // The flood's controls.
  floodSection.hidden = flood === null;
  noFlood.hidden = flood !== null;
  noFlood.textContent = flood === null ? 'No flood is set up for this place.' : '';
  floodTitle.textContent = current.runTitle ?? (flood === null ? '' : 'The flood the page was asked for.');
  floodRoads.hidden = coupling === null;
  scenarioRow.hidden = scenario === null;
  scenarioLabel.textContent = scenario === null ? '' : `Show the scenario ${scenario.file.id}`;
  if (flood !== null) {
    showScenario(scenario !== null && (fromUrl && params.get('scenario') !== null ? true : tool.scenarioOn));
    legend();
    host.onFrame((info) => {
      if (open !== current) return;
      coupling?.tick(info.timeMs, flood.state().running);
      if (info.timeMs - current.shownAt < 250) return;
      current.shownAt = info.timeMs;
      showFloodState();
      showClock();
      showStatus();
    });
    if (wanted?.request.runAtLoad) flood.start();
    showFloodState();
  }

  // The traffic's controls: its own on a site with no flood; the flood's clock otherwise.
  trafficSection.hidden = traffic === null;
  trafficButtons.hidden = traffic === null || traffic.onFloodClock;
  trafficClock.textContent =
    traffic === null
      ? ''
      : traffic.onFloodClock
        ? "On the flood's clock: Run and Pause under Flood move both. Each vehicle takes the quickest way; a road closes when the water reaches it."
        : "On a clock of their own, set under Clock. Each vehicle takes the quickest way at its roads' speeds.";
  if (traffic !== null) {
    host.onFrame((info) => {
      if (open !== current || info.timeMs - trafficShownAt < 250) return;
      trafficShownAt = info.timeMs;
      showTrafficState();
      if (flood === null) {
        showClock();
        showStatus();
      }
    });
    showTrafficState();
  }
  showClock();

  // A click that is not a drag picks.
  let down: { x: number; y: number } | null = null;
  host.canvas.addEventListener('pointerdown', (event) => {
    down = event.button === 0 ? { x: event.clientX, y: event.clientY } : null;
  });
  host.canvas.addEventListener('pointerup', (event) => {
    if (down === null || event.button !== 0) return;
    const moved = Math.hypot(event.clientX - down.x, event.clientY - down.y);
    down = null;
    if (moved > 4) return;
    const pick = host.pickAtClient(event.clientX, event.clientY);
    current.lastPick = pick;
    current.picks += 1;
    selectEverywhere(pick?.feature ?? null);
    showPick(scene, pick);
    // The results of a flood that goes on are read again, and the panel shows them when they come.
    if (pick !== null && coupling !== null) {
      void coupling.read().then(() => {
        if (current.lastPick === pick) showPick(scene, pick);
      });
    }
  });

  if (selfTest) installTests(current);
  showStatus();
  messageElement.textContent = '';
  host.start();
}

/** Whether a flood keeps the largest depth and the arrival (it was given an arrival depth). */
const wantedArrival = (flood: { read(what: 'reached'): Promise<unknown> }): boolean => open?.coupling !== null && flood !== null;

function installTests(current: Open): void {
  const { scene, flood, coupling } = current;
  const { host, terrain } = scene;
  installSelfTest(scene, {
    loadTimings: current.loaded.timings,
    lastPointerPick: () => ({ picks: current.picks, pick: current.lastPick, selected: scene.selected }),
    clearPick: () => {
      current.lastPick = null;
      selectEverywhere(null);
      showPick(scene, null);
    },
    setMaskView: (on: boolean) => {
      maskToggle.checked = on;
      terrain.setMaskView(on);
    },
  });
  installLookTest(scene, {
    setLook: (id: string) => applyLook(lookOf(id)),
    lookId: () => tool.look.id,
    setSun: (utc: string | null) => {
      tool.fixedUtc = utc;
      if (utc === null) tool.hours = DEFAULT_SOLAR_HOUR;
      applySun();
    },
    sunText: () => sunText.textContent ?? '',
    setAerial: (on: boolean) => {
      aerialToggle.checked = on;
      aerialToggle.dispatchEvent(new Event('change'));
    },
    showScenario: (on: boolean) => showScenario(on),
    screenText: () => ({ shownRun: shownRunText.textContent ?? '', floodState: floodState.textContent ?? '', panel: panelElement.innerText }),
  });
  installClockTest(scene, {
    flood,
    traffic: current.traffic,
    coupling,
    paceText: () => paceText.textContent ?? '',
    paceChoices: () => [...paceSelect.options].map((option) => ({ value: option.value, label: option.textContent ?? '' })),
    paceChosen: () => paceSelect.value,
    choosePace: (id: string) => {
      paceSelect.value = id;
      paceSelect.dispatchEvent(new Event('change'));
    },
    waterChoices: () => [...waterSelect.options].map((option) => ({ value: option.value, label: option.textContent ?? '' })),
    waterChosen: () => waterSelect.value,
    waterLeftOut: () => tool.waterWithout,
    chooseWater: async (id: string, without?: readonly string[]) => {
      if (without !== undefined) tool.waterWithout = waterPartsLeftOut(without.join(','));
      waterSelect.value = id;
      await applyWater(waterFormOf(id));
    },
  });
  if (current.traffic !== null) installTrafficTest(scene, current.traffic, flood, coupling, { screenText: () => trafficState.textContent ?? '', clockText: () => trafficClock.textContent ?? '', panelText: () => panelElement.innerText, showPick: (pick: PickResult | null) => {
    current.lastPick = pick;
    selectEverywhere(pick?.feature ?? null);
    showPick(scene, pick);
  } });
  if (flood === null) return;
  // For a driving script: the flood's controls, and the host's loop, which a
  // measurement stops while the machine rests.
  (window as unknown as { datumFlood?: unknown }).datumFlood = {
    ...flood,
    loop: (on: boolean): void => (on ? host.start() : host.stop()),
    // Frames drawn by hand, each after this many steps, and waited for on the
    // GPU: milliseconds a frame. For a hidden page, which has no frames of
    // its own; it is not a frame time of a display.
    drawFrames: async (count: number, stepsEach: number): Promise<number> => {
      const started = performance.now();
      for (let frame = 0; frame < count; frame += 1) {
        if (stepsEach > 0) flood.advance(stepsEach);
        host.renderFrame();
      }
      await flood.finish();
      return (performance.now() - started) / count;
    },
    // The SHA-256 of a run's fields as Float32 bytes: its depth now, and the
    // largest depth and arrival it kept. Two looks are compared by them, to the bit.
    fieldSha256: async (run = 0): Promise<{ stamp: unknown; depth: string; largest: string | null; arrival: string | null }> => {
      const target = flood.runs[run]?.flood;
      if (target === undefined) throw new Error(`no run ${run}`);
      const digest = async (values: Float32Array): Promise<string> =>
        Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(values.buffer, values.byteOffset, values.byteLength).slice())), (byte) => byte.toString(16).padStart(2, '0')).join('');
      const depth = await target.read('depth');
      const kept = wantedArrival(target) ? await target.read('reached') : null;
      return {
        stamp: depth.stamp,
        depth: await digest(depth.value.values),
        largest: kept === null ? null : await digest(kept.value.largest.values),
        arrival: kept === null ? null : await digest(kept.value.arrival.values),
      };
    },
  };
  if (coupling !== null) {
    installCouplingTest(scene, flood, coupling, {
      walls: current.scenario?.walls ?? [],
      panelText: () => panelElement.innerText,
      showPick: (pick: PickResult | null) => {
        current.lastPick = pick;
        selectEverywhere(pick?.feature ?? null);
        showPick(scene, pick);
      },
      showLinesUnderWater: () => showLinesUnderWater(scene),
      clickPanelRow: (index: number) => (panelElement.querySelectorAll('tr.clickable')[index] as HTMLTableRowElement | undefined)?.click(),
    });
  }
}

async function main(): Promise<void> {
  const listed = await fetchJson<{ sites: SiteEntry[] }>('/sites.json').catch(() => ({ sites: [] as SiteEntry[] }));
  const wantedId = params.get('site');
  let sites = listed.sites;
  // A site the URL names is opened even when the server lists nothing.
  if (wantedId !== null && !sites.some((entry) => entry.siteId === wantedId)) sites = [...sites, { siteId: wantedId, runs: [], scenarios: [], credits: [], aerial: null }];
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
    if (ran && !selfTest && !window.confirm(`The flood on ${open.entry.siteId} is at ${clock(open.flood?.state().time ?? 0)}. Opening ${entry.siteId} ends it. Open ${entry.siteId}?`)) {
      siteSelect.value = open.entry.siteId;
      return;
    }
    // The address says which site is open, and nothing a driver asked for.
    const next = new URLSearchParams({ site: entry.siteId });
    if (tool.look.id !== DEFAULT_LOOK) next.set('look', tool.look.id);
    if (tool.water !== DEFAULT_WATER) next.set('water', tool.water);
    window.history.replaceState(null, '', `?${next}`);
    openSite(entry, false).catch(fail);
  });
  await openSite(first, true);
}

function fail(error: unknown): void {
  const text = error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error);
  messageElement.textContent = `Something failed: ${text}`;
  (window as unknown as { datumSelfTestError?: string }).datumSelfTestError = text;
}

main().catch(fail);
