// What made a run (D-058; docs/adr/006-tooling.md, amendment 3).
//
// Two things, for every script of the lab that writes a result file:
//
//   requirePinnedNode()   ends the script with exit code 2 when the Node that
//                         runs it has another major version than `.node-version`
//                         pins. Called first, before anything runs.
//   madeBy(options)       the record a result file carries under `madeBy`: the
//                         Node version and the path of its binary, the platform,
//                         the commit and whether the tree was clean, and the
//                         run's options. A page run adds its browser:
//                         madeBy(options, { browser: 'Chrome/157.0...' }).
//
// `node bench/provenance.mjs` checks the Node and prints the record; it is the
// first thing `npm run check` does.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { arch, cpus, platform, release } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// At most this many changed paths are listed in a record.
const CHANGED_LISTED = 20;

/** The major version of a version string: '24.18.0' and 'v24.18.0' give 24. NaN when it has none. */
export function majorOf(version) {
  const match = /^\s*v?(\d+)(?:\.|\s|$)/.exec(String(version));
  return match === null ? Number.NaN : Number(match[1]);
}

/** Null when the running Node has the pinned major version; otherwise what is wrong, in words. */
export function nodeProblem(pinned, running) {
  const want = majorOf(pinned);
  const have = majorOf(running);
  if (Number.isNaN(want)) return `.node-version does not hold a version: "${String(pinned).trim()}"`;
  if (Number.isNaN(have)) return `the running Node does not state a version: "${running}"`;
  if (want !== have) return `this is Node ${String(running).replace(/^v/, '')}, and the lab is pinned to Node ${want} (.node-version: ${String(pinned).trim()})`;
  return null;
}

export function pinnedNode() {
  return readFileSync(resolve(REPO, '.node-version'), 'utf8').trim();
}

/** Ends the process with exit code 2 when the running Node is not of the pinned major version. */
export function requirePinnedNode() {
  const problem = nodeProblem(pinnedNode(), process.versions.node);
  if (problem !== null) {
    console.error(`refused: ${problem}. The binary is ${process.execPath}.`);
    process.exit(2);
  }
}

const git = (...args) => {
  try {
    return execFileSync('git', args, { cwd: REPO, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return null;
  }
};

/** The commit and the state of the tree, or nulls where git does not answer. */
export function commitRecord() {
  const head = git('rev-parse', 'HEAD');
  const status = git('status', '--porcelain');
  const changed = status === null ? null : status.split('\n').filter((line) => line.trim() !== '');
  return {
    commit: head === null ? null : head.trim(),
    // True: nothing tracked was changed and nothing untracked was there. A run's own
    // result file makes the tree of the next run unclean; the list says what it was.
    treeClean: changed === null ? null : changed.length === 0,
    changed: changed === null ? null : changed.slice(0, CHANGED_LISTED),
    changedCount: changed === null ? null : changed.length,
  };
}

/** The record a result file carries. `more` is spread into it: a page run gives its browser. */
export function madeBy(options, more = {}) {
  return {
    recordedAt: new Date().toISOString(),
    node: process.versions.node,
    nodePath: process.execPath,
    nodePinned: pinnedNode(),
    v8: process.versions.v8,
    platform: `${platform()} ${arch()}`,
    osRelease: release(),
    cpu: cpus()[0]?.model ?? null,
    ...commitRecord(),
    ...more,
    options,
  };
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  requirePinnedNode();
  const { options: _none, ...record } = madeBy(null);
  console.log(`Node ${record.node} at ${record.nodePath}, pinned ${record.nodePinned}; ${record.platform}; commit ${record.commit}${record.treeClean ? '' : ` with ${record.changedCount} changed paths`}`);
}
