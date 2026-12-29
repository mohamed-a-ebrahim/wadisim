// The cases of a frame block (bench/frame.mjs; the brief of the session before
// F2, task E): what a cases file holds, checked before anything runs, and the
// order the cases run in. Pure functions, tested in Node (frame-cases.test.mjs).
//
// A cases file is JSON:
//
//   {
//     "what": "what the block is for, in words",
//     "page": "http://localhost:5180/",            the viewer
//     "canvas": { "width": 1280, "height": 720 },  CSS pixels (D-070's canvas)
//     "rounds": 2,                                 every case this many times, interleaved
//     "leftOutSeconds": 3,                         frames left out before a case is recorded
//     "seconds": 6,                                frames recorded
//     "warmUpSeconds": 3000,                       the flood taken to this simulated time first
//     "shared": null,                              or { "query": { ... } }: see below
//     "cases": [
//       { "name": "first", "what": "...", "query": { "site": "...", ... }, "steps": 15 },
//       ...
//     ]
//   }
//
// A case on a page of its own has `query`, the viewer's URL parameters (the
// driver adds selftest=1, the canvas and the backend), and `steps`, the
// flood's steps a frame, 0 for the flood held still with its water drawn. Its
// page is opened afresh and its flood warmed for every run of the case.
//
// With `shared`, every case runs on one page, opened and warmed once: a case
// then has no query, and sets what it changes through the page, `look`,
// `water` and `waterWithout` (the parts of the water's second form left out);
// its flood is held still (steps 0), so that the state does not move from one
// case to the next.
//
// The order is interleaved: with cases A and B and two rounds, A B A B.

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

export class CasesError extends Error {}

function positive(value, what) {
  if (typeof value !== 'number' || !Number.isFinite(value) || !(value > 0)) throw new CasesError(`${what} must be a number above zero, got ${JSON.stringify(value)}`);
  return value;
}

function whole(value, what, least) {
  if (!Number.isInteger(value) || value < least) throw new CasesError(`${what} must be a whole number, ${least} or more, got ${JSON.stringify(value)}`);
  return value;
}

/** The cases of a file, checked: throws CasesError naming what is wrong. */
export function readCases(spec) {
  if (!isObject(spec)) throw new CasesError('a cases file holds one JSON object');
  const known = ['what', 'page', 'canvas', 'rounds', 'leftOutSeconds', 'seconds', 'warmUpSeconds', 'shared', 'cases'];
  for (const key of Object.keys(spec)) if (!known.includes(key)) throw new CasesError(`unknown field "${key}"; the fields are ${known.join(', ')}`);
  if (typeof spec.what !== 'string' || spec.what === '') throw new CasesError('"what" says in words what the block is for');
  if (typeof spec.page !== 'string' || !/^https?:\/\//.test(spec.page)) throw new CasesError('"page" is the viewer\'s address');
  if (!isObject(spec.canvas)) throw new CasesError('"canvas" is { "width", "height" } in CSS pixels');
  const canvas = { width: whole(spec.canvas.width, 'canvas.width', 1), height: whole(spec.canvas.height, 'canvas.height', 1) };
  const rounds = whole(spec.rounds, 'rounds', 1);
  const leftOutSeconds = positive(spec.leftOutSeconds, 'leftOutSeconds');
  const seconds = positive(spec.seconds, 'seconds');
  if (typeof spec.warmUpSeconds !== 'number' || !(spec.warmUpSeconds >= 0)) throw new CasesError('"warmUpSeconds" is the simulated time the flood is taken to first, zero or more');
  const shared = spec.shared ?? null;
  if (shared !== null && !(isObject(shared) && isObject(shared.query))) throw new CasesError('"shared" is null or { "query": { ... } }');
  if (!Array.isArray(spec.cases) || spec.cases.length === 0) throw new CasesError('"cases" is a list of one case or more');
  const names = new Set();
  const cases = spec.cases.map((entry, index) => {
    if (!isObject(entry)) throw new CasesError(`case ${index + 1} is an object`);
    if (typeof entry.name !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(entry.name)) throw new CasesError(`case ${index + 1}: "name" is lower case letters, digits and hyphens`);
    if (names.has(entry.name)) throw new CasesError(`two cases are named "${entry.name}"`);
    names.add(entry.name);
    const steps = whole(entry.steps ?? 0, `case "${entry.name}": steps`, 0);
    const caseKnown = ['name', 'what', 'query', 'steps', 'look', 'water', 'waterWithout'];
    for (const key of Object.keys(entry)) if (!caseKnown.includes(key)) throw new CasesError(`case "${entry.name}": unknown field "${key}"; the fields are ${caseKnown.join(', ')}`);
    if (shared === null) {
      if (!isObject(entry.query)) throw new CasesError(`case "${entry.name}": a case on a page of its own has a "query"`);
      for (const key of ['look', 'water', 'waterWithout']) if (key in entry) throw new CasesError(`case "${entry.name}": "${key}" is for a shared page; on a page of its own it goes in the query`);
    } else {
      if ('query' in entry) throw new CasesError(`case "${entry.name}": on a shared page a case has no query`);
      if (steps !== 0) throw new CasesError(`case "${entry.name}": on a shared page the flood is held still (steps 0), so that its state does not move from case to case`);
      if (entry.waterWithout !== undefined && !(Array.isArray(entry.waterWithout) && entry.waterWithout.every((part) => typeof part === 'string'))) {
        throw new CasesError(`case "${entry.name}": "waterWithout" is a list of parts`);
      }
    }
    return {
      name: entry.name,
      what: typeof entry.what === 'string' ? entry.what : entry.name,
      query: shared === null ? { ...entry.query } : null,
      steps,
      look: entry.look ?? null,
      water: entry.water ?? null,
      waterWithout: entry.waterWithout ?? [],
    };
  });
  return { what: spec.what, page: spec.page, canvas, rounds, leftOutSeconds, seconds, warmUpSeconds: spec.warmUpSeconds, shared: shared === null ? null : { query: { ...shared.query } }, cases };
}

/** The runs of a block in their order: every case once a round, rounds one after the other (A B A B). */
export function runOrder(cases, rounds) {
  const order = [];
  for (let round = 1; round <= rounds; round += 1) for (const entry of cases) order.push({ case: entry, round });
  return order;
}

/** The block's fixed list, as bench/limits.mjs writes it into the ledger before anything is measured. */
export function blockList(spec) {
  return runOrder(spec.cases, spec.rounds).map(({ case: entry, round }) => `${entry.name} (round ${round}): ${entry.what}${entry.steps > 0 ? `, ${entry.steps} steps a frame` : ', the flood held still'}`);
}
