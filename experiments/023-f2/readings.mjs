// Feasibility point F2: the yardstick's readings (D-083), applied to the result
// files of its blocks, so that no reading is made by hand (the brief, task B).
// It runs no page. It reads:
//
//   block 1   bench/frame.mjs's file of the five cases P, L, B, W1, S, two
//             rounds, the cap off (frame-block1.json)
//   judged    bench/frame.mjs's file of each judged run made (--judged p, and
//             --judged l when the yardstick calls for it)
//
// and prints, in the yardstick's words: which case is over the line, which
// case block 2 judges, each judged run's reading, the verdict (with anything
// not settled named, with the one run that would settle it), and the three
// differences from P inside block 1. Every rule below is D-083's as the brief
// copies it; nothing is added.
//
//   - A case is over the line when its median is over 16.0 ms in both rounds
//     (a case that ran once: in that round).
//   - Block 2 is of P, unless P is over the line; then of L, unless L is over
//     the line; then no run is made.
//   - Green: P's judged run is clean, at 60 times real time or more.
//     Amber: P is over the line or its run is not clean, and L's judged run is
//     clean. Red: neither.
//   - If P's judged run is made and is not clean, L's judged run is made only if
//     the session's visible minutes allow it whole; otherwise stop and ask the
//     owner. Until it is made the verdict is "not settled between amber and red".
//   - Load, one-sided: block 1 starts when the 1-minute load average is under
//     2.0; a run whose load before it is over 4.0 is "under load": a pass under
//     load stands; a fail under load is "not settled", is not repeated, and is
//     named with the one run that would settle it.
//   - If S is over the line and P is not, the viewer will stop stepping the
//     scenario's flood until a person turns the scenario on (a later session);
//     it does not change the verdict.
//   - B, W1 and S are reported as differences from P inside the block; no
//     verdict is drawn from them.
//
// Two readings of the words, the script's and said where they apply: "the load
// before" a judged run is read right before its three minutes along the orbit,
// after the rest (the rest is not the run); a case over the line in both rounds
// with a round under load is "not settled" as over the line, so block 2 is of P.
//
// From the repo root:
//   node experiments/023-f2/readings.mjs --block1 experiments/023-f2/results/frame-block1.json --judged experiments/023-f2/results/frame-block2.json
// Options:
//   --block1 FILE     block 1's result file (required)
//   --judged FILES    the judged runs' result files, comma-separated
//   --out FILE        write the readings as JSON
//   --rehearsal       read hidden rehearsal files: the path is exercised, nothing is judged

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { judgeRun } from '../../bench/clean-run.mjs';
import { readSession, totals } from '../../bench/limits.mjs';
import { OptionError, parseOptions } from '../../bench/options.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..');

/** D-083's numbers. */
export const YARDSTICK = {
  lineMs: 16.0,
  startUnder: 2.0,
  underLoad: 4.0,
  greenTimesRealTime: 60,
  cases: ['p', 'l', 'b', 'w1', 's'],
  rounds: 2,
  restSeconds: 180,
  runSeconds: 180,
};

const load1m = (record) => record?.loadAverage1m5m15m?.[0] ?? null;

/** Block 1, case by case: its rounds and whether it is over the line. */
export function readBlock1(block1) {
  const cases = {};
  for (const name of YARDSTICK.cases) {
    const rounds = block1.runs
      .filter((run) => run.name === name && run.frames && Number.isFinite(run.frames.median))
      .map((run) => {
        const load = load1m(run.loadBefore);
        return {
          round: run.round,
          medianMs: run.frames.median,
          meanMs: run.frames.mean,
          frames: run.frames.count,
          timesRealTime: run.flood?.timesRealTime ?? null,
          loadBefore1m: load,
          underLoad: load !== null && load > YARDSTICK.underLoad,
          over: run.frames.median > YARDSTICK.lineMs,
          pageVisibility: run.pageVisibility ?? null,
        };
      });
    let overTheLine;
    if (rounds.length === 0) overTheLine = 'not measured';
    else if (rounds.some((round) => !round.over)) overTheLine = 'no';
    else if (rounds.some((round) => round.underLoad)) overTheLine = 'not settled';
    else overTheLine = 'yes';
    cases[name] = { rounds, overTheLine };
  }
  return cases;
}

/** Which case block 2 judges, by the yardstick: P unless P is over the line, then L unless L is, then none. */
export function block2Case(cases) {
  if (cases.p.overTheLine !== 'yes') return 'p';
  if (cases.l.overTheLine !== 'yes') return 'l';
  return null;
}

/** One judged run's reading, judged again from its own intervals by bench/clean-run.mjs. */
export function readJudged(file) {
  const judged = file.judged;
  if (!judged) throw new Error('not a judged run of bench/frame.mjs (no "judged")');
  const reading = {
    case: judged.name,
    complete: judged.complete === true,
    stoppedBecause: file.stoppedBecause ?? (file.stoppedAtLimit ? 'stopped at its limit' : null),
    error: file.error ? String(file.error).split('\n')[0] : null,
  };
  if (!reading.complete) return { ...reading, result: 'not made' };
  const { run, baseline } = judged;
  const again = judgeRun(run.intervalsMs, baseline.displayIntervalMs);
  const wallSeconds = run.intervalsMs.reduce((sum, value) => sum + value, 0) / 1000;
  const simulatedSeconds = run.flood.last.time - run.flood.first.time;
  const timesRealTime = simulatedSeconds / wallSeconds;
  // What the run would give at the display interval: its simulated seconds a frame do not depend on the frame's time.
  const timesRealTimeAtDisplayInterval = simulatedSeconds / run.intervalsMs.length / (baseline.displayIntervalMs / 1000);
  const load = load1m(judged.loadBefore);
  const underLoad = load !== null && load > YARDSTICK.underLoad;
  let result;
  if (again.clean) result = 'clean';
  else result = underLoad ? 'not settled' : 'not clean';
  return {
    ...reading,
    result,
    clean: again.clean,
    // The driver keeps the intervals to the microsecond, so the median is compared at that precision.
    sameAsDriver: again.clean === run.judged.clean && again.longFrames === run.judged.longFrames && Math.abs(again.medianMs - run.judged.medianMs) < 0.001,
    displayIntervalMs: baseline.displayIntervalMs,
    medianMs: again.medianMs,
    medianIsDisplayInterval: again.medianIsDisplayInterval,
    longFrames: again.longFrames,
    longFramesAllowed: again.longFramesAllowed,
    worstMs: again.worstMs,
    frames: again.frames,
    timesRealTime,
    timesRealTimeAtDisplayInterval,
    loadBefore1m: load,
    loadBeforeRest1m: load1m(judged.loadBeforeRest),
    underLoad,
    restedSeconds: judged.restedSeconds,
    look: judged.lookAsRun?.name ?? null,
    water: judged.waterAsRun ?? null,
  };
}

/**
 * The verdict, from block 1's cases and the judged runs made. Every reading not
 * settled is enumerated both ways; the colours that remain are the verdict.
 */
export function verdict(cases, judgedRuns) {
  const p = judgedRuns.find((run) => run.case === 'p' && run.result !== 'not made') ?? null;
  const l = judgedRuns.find((run) => run.case === 'l' && run.result !== 'not made') ?? null;
  const pOver = cases.p.overTheLine;
  const lOver = cases.l.overTheLine;
  const settle = [];
  const next = [];

  // P's possible outcomes: 'none' (no run, P over the line), 'green' (clean at 60 or more), 'slow' (clean under 60), 'not clean'.
  let pOutcomes;
  if (pOver === 'yes') pOutcomes = ['none'];
  else if (p === null) {
    pOutcomes = ['green', 'slow', 'not clean'];
    next.push("P's judged run (block 2)");
  } else if (p.result === 'clean') pOutcomes = [p.timesRealTime >= YARDSTICK.greenTimesRealTime ? 'green' : 'slow'];
  else if (p.result === 'not clean') pOutcomes = ['not clean'];
  else {
    pOutcomes = [p.timesRealTimeAtDisplayInterval >= YARDSTICK.greenTimesRealTime ? 'green' : 'slow', 'not clean'];
    settle.push(`P's judged run failed under load (a 1-minute load of ${p.loadBefore1m.toFixed(2)} before it, over ${YARDSTICK.underLoad}): not settled; the run that would settle it is P's judged run on a free machine, a load under ${YARDSTICK.underLoad} before it`);
  }
  if (pOver === 'not settled') {
    const loaded = cases.p.rounds.filter((round) => round.underLoad).map((round) => `round ${round.round} (load ${round.loadBefore1m.toFixed(2)})`);
    settle.push(`P is over the line in both rounds with ${loaded.join(' and ')} under load: whether P is over the line is not settled, so block 2 is of P; the run that would settle it is P's cap-off case on a free machine`);
  }

  // Whether L's judged run is called for, and its possible outcomes.
  const lCalledFor = (outcome) => outcome === 'none' || outcome === 'not clean';
  const lOutcomes = () => {
    if (lOver === 'yes') return ['none'];
    if (l === null) return ['clean', 'not clean'];
    if (l.result === 'clean') return ['clean'];
    if (l.result === 'not clean') return ['not clean'];
    return ['clean', 'not clean'];
  };
  if (pOutcomes.some(lCalledFor) && l === null && lOver !== 'yes' && (p !== null || pOver === 'yes')) {
    next.push("L's judged run, made only if the session's visible minutes allow it whole; otherwise stop and ask the owner for the minutes (hard rule 16)");
  }
  if (l !== null && l.result === 'not settled') {
    settle.push(`L's judged run failed under load (a 1-minute load of ${l.loadBefore1m.toFixed(2)} before it): not settled; the run that would settle it is L's judged run on a free machine`);
  }
  if (pOver === 'yes' && lOver === 'not settled') {
    settle.push("L is over the line in both rounds with a round under load: not settled, so block 2 is of L; the run that would settle it is L's cap-off case on a free machine");
  }

  const colours = new Set();
  for (const po of pOutcomes) {
    if (po === 'green') {
      colours.add('green');
      continue;
    }
    // Amber's first clause: P over the line, or its run not clean. A run clean under 60 times real time is neither.
    const firstClause = po === 'none' || po === 'not clean';
    const lList = lCalledFor(po) ? lOutcomes() : ['not called for'];
    for (const lo of lList) colours.add(firstClause && lo === 'clean' ? 'amber' : 'red');
  }
  const order = ['green', 'amber', 'red'];
  const list = order.filter((colour) => colours.has(colour));
  const words = {
    green: "Green: P's judged run is clean, at 60 times real time or more. The engine as a person meets it holds FV's frame with everything added since.",
    amber: "Amber: P is over the line or its run is not clean, and L's judged run is clean. The additions cost the flood's pace and not the look: both pillars and a second simulation share a frame at about half of FV's pace.",
    red: 'Red: neither. The work returns to the owner (D-042) with what B, W1 and S say of where the frame went.',
  };
  const notes = [];
  if (p !== null && p.result === 'clean' && p.timesRealTime < YARDSTICK.greenTimesRealTime) {
    notes.push(
      `P's judged run is clean at ${p.timesRealTime.toFixed(2)} times real time, under ${YARDSTICK.greenTimesRealTime}: green needs ${YARDSTICK.greenTimesRealTime}, and amber's first clause names a P over the line or not clean, which this P is not; by the yardstick's words this is neither. Named for direction: the yardstick does not speak to a clean P under ${YARDSTICK.greenTimesRealTime}.`,
    );
  }
  const statement =
    list.length === 1
      ? words[list[0]]
      : `Not settled between ${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}.`;
  return { colours: list, statement, settle, next, notes, words: list.map((colour) => words[colour]) };
}

/** B, W1 and S as differences from P inside block 1, round by round: medians and means, in milliseconds. */
export function differences(cases) {
  const pairs = [
    { name: 'P less B', what: 'what the engine added since FV (results, lines, traffic)', a: 'p', b: 'b' },
    { name: 'P less W1', what: "what the owner's water costs against the first form", a: 'p', b: 'w1' },
    { name: 'S less P', what: 'what a comparison costs (the scenario flood and its traffic stepping too)', a: 's', b: 'p' },
  ];
  return pairs.map(({ name, what, a, b }) => {
    const rounds = [];
    for (const ra of cases[a].rounds) {
      const rb = cases[b].rounds.find((round) => round.round === ra.round);
      if (!rb) continue;
      rounds.push({ round: ra.round, medianMs: ra.medianMs - rb.medianMs, meanMs: ra.meanMs - rb.meanMs, loads1m: { [a]: ra.loadBefore1m, [b]: rb.loadBefore1m } });
    }
    const mean = (key) => (rounds.length === 0 ? null : rounds.reduce((sum, round) => sum + round[key], 0) / rounds.length);
    return { name, what, rounds, medianMsOverRounds: mean('medianMs'), meanMsOverRounds: mean('meanMs') };
  });
}

/** The files are of the yardstick: what was run is what D-083 fixes. */
export function checkFiles(block1, judgedFiles, rehearsal) {
  const problems = [];
  const visibleWanted = !rehearsal;
  if (Boolean(block1.options?.visible) !== visibleWanted) problems.push(`block 1 is ${block1.options?.visible ? 'visible' : 'hidden'}; ${rehearsal ? 'a rehearsal is hidden' : 'the yardstick asks for a visible page'}`);
  if (block1.options?.cap !== 'off') problems.push('block 1 runs with the cap off');
  if (block1.options?.backend !== 'webgpu') problems.push('block 1 is on WebGPU');
  const names = block1.cases?.cases?.map((entry) => entry.name) ?? [];
  if (names.join(',') !== YARDSTICK.cases.join(',')) problems.push(`block 1's cases are ${YARDSTICK.cases.join(', ')} in that order, got ${names.join(', ')}`);
  if (block1.cases?.rounds !== YARDSTICK.rounds) problems.push(`block 1 has ${YARDSTICK.rounds} rounds`);
  if (block1.cases?.warmUpSeconds !== 3000) problems.push('block 1 warms its flood to 3,000 s');
  const own = JSON.parse(readFileSync(resolve(HERE, 'cases', 'f2.json'), 'utf8'));
  if (JSON.stringify(block1.cases?.cases?.map((entry) => entry.query)) !== JSON.stringify(own.cases.map((entry) => entry.query))) problems.push("block 1's cases are not those of cases/f2.json");
  for (const file of judgedFiles) {
    if (Boolean(file.options?.visible) !== visibleWanted) problems.push(`the judged run of ${file.judged?.name} is ${file.options?.visible ? 'visible' : 'hidden'}`);
    if (!rehearsal && file.options?.cap !== 'on') problems.push(`the judged run of ${file.judged?.name} runs with the cap on`);
    if (file.options?.backend !== 'webgpu') problems.push(`the judged run of ${file.judged?.name} is on WebGPU`);
    if (!rehearsal && Number(file.options?.rest) !== YARDSTICK.restSeconds) problems.push(`the judged run of ${file.judged?.name} rests ${YARDSTICK.restSeconds} s`);
  }
  return problems;
}

/** Everything, from the parsed files. */
export function readAll(block1, judgedFiles, { rehearsal = false } = {}) {
  const problems = checkFiles(block1, judgedFiles, rehearsal);
  const cases = readBlock1(block1);
  const judgeCase = block2Case(cases);
  const judgedRuns = judgedFiles.map(readJudged);
  const outOfRule = [];
  for (const run of judgedRuns) {
    if (run.case === 'p' && judgeCase !== 'p') outOfRule.push("a judged run of P was made, and the yardstick's block 2 is not of P");
    if (run.case === 'l') {
      const pRun = judgedRuns.find((other) => other.case === 'p' && other.result !== 'not made');
      const called = cases.p.overTheLine === 'yes' ? judgeCase === 'l' : pRun !== undefined && pRun.result !== 'clean';
      if (!called) outOfRule.push("a judged run of L was made, and the yardstick does not call for it");
    }
    if (run.case !== 'p' && run.case !== 'l') outOfRule.push(`a judged run of ${run.case}: only P or L is judged`);
  }
  const started = block1.startWait ?? null;
  return {
    rehearsal,
    problems,
    outOfRule,
    block1: {
      startedUnderLoad: started === null ? null : { under: started.under, started: started.started, waitedSeconds: started.waitedSeconds ?? null, loadAtStart1m: load1m(block1.loadAtStart) },
      stoppedAtLimit: block1.stoppedAtLimit === true,
      stoppedBecause: block1.stoppedBecause ?? null,
      error: block1.error ? String(block1.error).split('\n')[0] : null,
      elapsedSeconds: block1.elapsedSeconds ?? null,
      cases,
    },
    block2Case: judgeCase,
    judgedRuns,
    verdict: verdict(cases, judgedRuns),
    sNote:
      cases.s.overTheLine === 'yes' && cases.p.overTheLine === 'no'
        ? "S is over the line and P is not: the viewer will stop stepping the scenario's flood until a person turns the scenario on, a change of the app's default in a later session. It does not change the verdict."
        : null,
    differences: differences(cases),
  };
}

function print(readings, session) {
  const lines = [];
  const say = (text = '') => lines.push(text);
  if (readings.rehearsal) say('A REHEARSAL on the hidden page: the path is exercised; nothing is judged and no verdict is given.');
  for (const problem of readings.problems) say(`NOT OF THE YARDSTICK: ${problem}`);
  for (const problem of readings.outOfRule) say(`OUT OF THE YARDSTICK'S RULE: ${problem}`);
  const b1 = readings.block1;
  say('Block 1, the cap off (a case is over the line when its median is over 16.0 ms in both rounds):');
  if (b1.startedUnderLoad) say(`  started when the 1-minute load was under ${b1.startedUnderLoad.under}: ${b1.startedUnderLoad.started ? `yes, after ${b1.startedUnderLoad.waitedSeconds.toFixed(0)} s of waiting, at ${b1.startedUnderLoad.loadAtStart1m.toFixed(2)}` : 'no: the block did not start'}`);
  if (b1.stoppedBecause || b1.stoppedAtLimit || b1.error) say(`  stopped: ${b1.stoppedBecause ?? (b1.stoppedAtLimit ? 'at its limit' : b1.error)}`);
  say('  case  round  median ms  mean ms  times real time  load before (1 min)');
  for (const [name, entry] of Object.entries(b1.cases)) {
    for (const round of entry.rounds) {
      say(`  ${name.toUpperCase().padEnd(4)}  ${String(round.round).padEnd(5)}  ${round.medianMs.toFixed(2).padStart(9)}  ${round.meanMs.toFixed(2).padStart(7)}  ${round.timesRealTime === null ? '-'.padStart(15) : round.timesRealTime.toFixed(1).padStart(15)}  ${round.loadBefore1m.toFixed(2)}${round.underLoad ? ' (under load)' : ''}`);
    }
  }
  for (const [name, entry] of Object.entries(b1.cases)) say(`  ${name.toUpperCase()} over the line: ${entry.overTheLine}`);
  say();
  say(`Block 2 judges: ${readings.block2Case === null ? 'no case (P and L are over the line): no run is made' : readings.block2Case.toUpperCase()}`);
  for (const run of readings.judgedRuns) {
    if (run.result === 'not made') {
      say(`  ${run.case.toUpperCase()}'s judged run: not made${run.stoppedBecause ? ` (${run.stoppedBecause})` : ''}${run.error ? ` (${run.error})` : ''}`);
      continue;
    }
    say(
      `  ${run.case.toUpperCase()}'s judged run: ${readings.rehearsal ? 'rehearsed' : run.result.toUpperCase()}; median ${run.medianMs.toFixed(3)} ms against the display interval ${run.displayIntervalMs.toFixed(3)} ms (${run.medianIsDisplayInterval ? 'the same' : 'not the same'}); ` +
        `${run.longFrames} frames longer than 1.5 medians of ${run.longFramesAllowed} allowed in ${run.frames}; the worst ${run.worstMs.toFixed(1)} ms; ${run.timesRealTime.toFixed(2)} times real time; ` +
        `load before the run ${run.loadBefore1m.toFixed(2)}${run.underLoad ? ' (under load)' : ''}, before the rest ${run.loadBeforeRest1m === null ? '-' : run.loadBeforeRest1m.toFixed(2)}; the driver's own judgment ${run.sameAsDriver ? 'agrees' : 'DIFFERS'}`,
    );
  }
  say();
  if (readings.rehearsal) say('Verdict: none (a rehearsal). What the readings would print:');
  say(`Verdict: ${readings.verdict.statement}`);
  if (readings.verdict.colours.length > 1) for (const words of readings.verdict.words) say(`  ${words}`);
  for (const text of readings.verdict.settle) say(`  Not settled: ${text}`);
  for (const text of readings.verdict.next) say(`  Still to make: ${text}`);
  for (const text of readings.verdict.notes) say(`  Note: ${text}`);
  if (readings.sNote) say(`  ${readings.sNote}`);
  if (session) say(`  The session's visible page: ${(session.usedSeconds / 60).toFixed(1)} of ${(session.budgetSeconds / 60).toFixed(0)} minutes used, ${(session.leftSeconds / 60).toFixed(1)} left.`);
  say();
  say('The differences from P inside block 1 (no verdict is drawn from them), medians, round by round:');
  for (const difference of readings.differences) {
    say(
      `  ${difference.name} (${difference.what}): ${difference.rounds.map((round) => `round ${round.round} ${round.medianMs >= 0 ? '+' : ''}${round.medianMs.toFixed(2)} ms`).join(', ')}; over the rounds ${difference.medianMsOverRounds === null ? '-' : `${difference.medianMsOverRounds >= 0 ? '+' : ''}${difference.medianMsOverRounds.toFixed(2)} ms`} (means ${difference.meanMsOverRounds === null ? '-' : `${difference.meanMsOverRounds >= 0 ? '+' : ''}${difference.meanMsOverRounds.toFixed(2)} ms`})`,
    );
  }
  return lines.join('\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let options;
  try {
    options = parseOptions(process.argv.slice(2), {
      options: {
        block1: { value: 'FILE', required: true },
        judged: { value: 'FILES' },
        out: { value: 'FILE' },
        rehearsal: {},
      },
    });
  } catch (error) {
    if (!(error instanceof OptionError)) throw error;
    console.log(`node experiments/023-f2/readings.mjs: ${error.message}`);
    process.exit(2);
  }
  const read = (file) => JSON.parse(readFileSync(resolve(REPO, file), 'utf8'));
  const judgedNames = options.judged === null ? [] : options.judged.split(',').filter(Boolean);
  const readings = readAll(read(options.block1), judgedNames.map(read), { rehearsal: options.rehearsal === true });
  readings.files = { block1: options.block1, judged: judgedNames };
  const current = readSession();
  const session = current === null ? null : totals(current).visible;
  readings.sessionVisible = session;
  const text = print(readings, session);
  console.log(text);
  if (options.out !== null) {
    const out = resolve(REPO, options.out);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, `${JSON.stringify({ ...readings, printed: text }, null, 1)}\n`);
  }
}
