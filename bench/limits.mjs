// The limits on the owner's machine (hard rule 16, D-047), enforced
// here and not by agreement. Every driver that opens a browser runs inside a
// block:
//
//   - A block is 'visible' (the window in front, for frame-time numbers) or
//     'hidden' (the window minimised, for correctness: it still loads the GPU).
//   - A block has a time limit of at most 10 minutes. At the limit the driver's
//     own handler writes what it has, the browser is closed and the process ends
//     with exit code 3.
//   - A session has a budget for each kind: 20 minutes of visible page, 30
//     minutes of hidden page. A block whose limit does not fit in what is left
//     does not start: the lab stops and asks the owner.
//   - A block measures a fixed list, set beforehand: the list is given when the
//     block starts and is written into the ledger before anything is measured.
//     A driver has no loop that picks its next measurement from a result.
//
// The session and its ledger are one file, .scratch/bench/session.json, started
// with `node bench/session.mjs start NAME`. A block that was started and never
// closed (a crash, a kill) counts as its whole limit.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const SESSION_FILE = resolve(REPO, '.scratch', 'bench', 'session.json');

/** No block of either kind runs longer than this (hard rule 16). */
export const BLOCK_LIMIT_MINUTES = 10;
/** A session's budget for each kind of block, in minutes. */
export const SESSION_BUDGET_MINUTES = { visible: 20, hidden: 30 };
/** The exit code of a driver that was stopped at its block's limit. */
export const EXIT_AT_LIMIT = 3;

export function readSession(file = SESSION_FILE) {
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, 'utf8'));
}

function writeSession(session, file) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(session, null, 1)}\n`);
}

export function startSession(name, file = SESSION_FILE, now = Date.now()) {
  const session = { name, startedAt: new Date(now).toISOString(), budgetMinutes: { ...SESSION_BUDGET_MINUTES }, allowances: [], blocks: [] };
  writeSession(session, file);
  return session;
}

/** More minutes for one kind, after the owner agreed. The note says so. */
export function allow(kind, minutes, note, file = SESSION_FILE, now = Date.now()) {
  const session = readSession(file);
  if (session === null) throw new Error('no session: node bench/session.mjs start NAME');
  if (!(kind in session.budgetMinutes)) throw new Error(`kind must be visible or hidden, got ${kind}`);
  if (!(minutes > 0) || !note) throw new Error('an allowance needs minutes and a note that says who agreed');
  session.budgetMinutes[kind] += minutes;
  session.allowances.push({ kind, minutes, note, at: new Date(now).toISOString() });
  writeSession(session, file);
  return session;
}

/** Seconds a block counts for: its own time when closed, its whole limit when it never was. */
const counted = (block) => block.seconds ?? block.limitMinutes * 60;

/** Seconds used and left of each kind in a session. */
export function totals(session) {
  const out = {};
  for (const kind of Object.keys(session.budgetMinutes)) {
    const used = session.blocks.filter((block) => block.kind === kind).reduce((sum, block) => sum + counted(block), 0);
    out[kind] = { usedSeconds: used, budgetSeconds: session.budgetMinutes[kind] * 60, leftSeconds: session.budgetMinutes[kind] * 60 - used };
  }
  return out;
}

/**
 * Starts a block. Throws, before any browser is opened, when there is no
 * session, when the limit is over 10 minutes, when the list is empty, or when
 * the limit does not fit in what the session has left.
 *
 * options:
 *   name          what the block is, for the ledger
 *   kind          'visible' | 'hidden'
 *   limitMinutes  at most BLOCK_LIMIT_MINUTES
 *   list          what the block measures, fixed beforehand: an array of strings
 *   onLimit       async function called at the limit: write what there is, close the browser
 *   file, now, exit, setTimer, wait, graceMs   for tests
 *
 * Returns { limitMs, startedAt, elapsedMs(), leftMs(), close() }. `close` records
 * the block's time and clears the timer; call it in a `finally`.
 */
export function startBlock(options) {
  const file = options.file ?? SESSION_FILE;
  const clock = options.now ?? (() => Date.now());
  const exit = options.exit ?? ((code) => process.exit(code));
  const setTimer = options.setTimer ?? setTimeout;
  const { name, kind, limitMinutes, list } = options;

  const session = readSession(file);
  if (session === null) throw new Error('no session for the limits of hard rule 16: node bench/session.mjs start NAME');
  if (kind !== 'visible' && kind !== 'hidden') throw new Error(`a block is visible or hidden, got ${kind}`);
  if (!(limitMinutes > 0) || limitMinutes > BLOCK_LIMIT_MINUTES) {
    throw new Error(`a block's limit is at most ${BLOCK_LIMIT_MINUTES} minutes (hard rule 16), got ${limitMinutes}`);
  }
  if (!Array.isArray(list) || list.length === 0 || list.some((item) => typeof item !== 'string')) {
    throw new Error('a block measures a fixed list set beforehand (hard rule 16): give the list');
  }
  const left = totals(session)[kind].leftSeconds;
  if (limitMinutes * 60 > left) {
    throw new Error(
      `this ${kind} block may take ${limitMinutes} minutes and the session "${session.name}" has ${(left / 60).toFixed(1)} minutes of ${kind} page left: ` +
        'stop and ask the owner (hard rule 16)',
    );
  }

  const startedMs = clock();
  const entry = { name, kind, limitMinutes, list, startedAt: new Date(startedMs).toISOString(), seconds: null, stoppedAtLimit: false };
  session.blocks.push(entry);
  writeSession(session, file);
  const index = session.blocks.length - 1;

  let closed = false;
  const record = (stoppedAtLimit) => {
    if (closed) return;
    closed = true;
    // Read again: another block may have been recorded since.
    const current = readSession(file);
    current.blocks[index] = { ...current.blocks[index], seconds: (clock() - startedMs) / 1000, stoppedAtLimit };
    writeSession(current, file);
  };

  // At the limit the block is recorded first, then the driver's handler gets a
  // short time to write what it has and close the browser, and then the process
  // ends whether the handler came back or not: the limit must not depend on a
  // browser that answers.
  const graceMs = options.graceMs ?? 10000;
  const wait = options.wait ?? ((ms) => new Promise((done) => setTimeout(done, ms).unref?.()));
  const timer = setTimer(async () => {
    console.error(`\nthe ${kind} block "${name}" reached its limit of ${limitMinutes} minutes: stopping, writing what there is (hard rule 16)`);
    record(true);
    try {
      const handled = Promise.resolve(options.onLimit?.()).then(() => 'done');
      if ((await Promise.race([handled, wait(graceMs).then(() => 'late')])) === 'late') {
        console.error(`   the driver did not finish stopping within ${graceMs / 1000} s: ending the process anyway`);
      }
    } catch (error) {
      console.error(`   while stopping: ${error?.message ?? error}`);
    }
    exit(EXIT_AT_LIMIT);
  }, limitMinutes * 60000);

  return {
    limitMs: limitMinutes * 60000,
    startedAt: entry.startedAt,
    elapsedMs: () => clock() - startedMs,
    leftMs: () => limitMinutes * 60000 - (clock() - startedMs),
    close() {
      clearTimeout(timer);
      record(false);
    },
  };
}
