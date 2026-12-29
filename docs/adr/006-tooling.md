# ADR-006: Tooling: package manager, testing, dependency check

- **Date:** 2026-11-12
- **Status:** Accepted (2026-11-12, by direction; D-023). Amendment 1 decided by
  direction. Amendment 2 accepted (2026-11-13, by direction; D-034). Amendment 3
  accepted (2026-11-18, by direction; D-059), built in step 3 session 4
- **Step:** 1

Note added on acceptance: two limits listed under "Consequences" were settled by
direction and are no longer open. The modules that may import `render-three` are a
named list, `terrain` and `buildings`, and the dependency check now enforces it
(`.dependency-cruiser.cjs`, proved in experiment 001). `apps` may import `kernel`
directly. The "to change in `docs/ARCHITECTURE.md`" items at the end are done in
architecture 0.2. The text below is kept as it was proposed.

## Amendment 1 (2026-11-12, step 2 session 1): Node types for module tests

Decided by direction (ruling 8 of step 2, session 1); evidence in
`experiments/002-kernel-and-loader/REPORT.md`.

**Why.** `modules/io-site` has a test that reads the real site package (about
21 MB, not committed) and a small test package from disk. That needs `node:fs` in
a test file, and so Node's types. Until now `@types/node` was deliberately not
installed.

**What changed.**

- New dev dependency: `@types/node` 22.20.5, on the 22 line like the Node pin. It
  brings `undici-types` 6.21.0 with it.
- The type check is now three programs, and `npm run typecheck` runs all three:

  | Config | Covers | Node types |
  |---|---|---|
  | `kernel/tsconfig.json` | `kernel/`, tests included | none (unchanged) |
  | `tsconfig.json` | `apps/` and `modules/`, without tests and without `apps/*/vite.config.ts` | none |
  | `tsconfig.node.json` | `modules/**/*.test.ts`, `vitest.config.ts`, `apps/*/vite.config.ts` | `types: ["node"]` |

- New dependency rule `no-node-builtins-in-browser-code`: no file of `modules/` or
  `apps/` imports a Node built-in, except `*.test.ts` files and an app's
  `vite.config.ts`.
- `kernel/` is untouched. Its tests still import the test runner and nothing else,
  and `kernel-tests-only-add-the-test-runner` still forbids a Node built-in there.

**One thing that had to move.** Direction asked for a test-only config. The two
tool config files had to go into it as well. With `@types/node` installed and
`vitest.config.ts` left in `tsconfig.json`, where it was, `process`, `Buffer` and
`import 'node:fs'` type-checked in `modules/` and `apps/` with no error (measured):
the types of `vitest/config` pull Node's types into the whole program. Moving
`vitest.config.ts` and the new `apps/viewer/vite.config.ts` into the Node-side
config closed it. So `tsconfig.node.json` is "what runs in Node": module tests and
the two config files.

**Proof, with temporary files deleted afterwards (measured).**

| Temporary file | Type check | Dependency check |
|---|---|---|
| `kernel/`: `process.cwd()` | error TS2591, `process` | not an import |
| `kernel/`: `import 'node:fs'` | error TS2591 | error `kernel-is-pure` |
| `kernel/*.test.ts`: `import 'node:fs'` | error TS2591 | error `kernel-tests-only-add-the-test-runner` |
| `modules/io-site/`: `process.cwd()` | error TS2591, `process` | not an import |
| `modules/io-site/`: `import 'node:fs'` | error TS2591 | error `no-node-builtins-in-browser-code` |
| `modules/io-site/`: `import 'path'` | error TS2591 | error `no-node-builtins-in-browser-code` |
| `apps/viewer/src/`: `Buffer.from(…)` | error TS2591, `Buffer` | not an import |
| `apps/viewer/src/`: `import 'node:path'` | error TS2591 | error `no-node-builtins-in-browser-code` |
| `modules/io-site/site-package.test.ts`: `import 'node:fs'` (kept) | passes | passes |
| `apps/viewer/vite.config.ts`: `import 'vite'` (kept) | passes | passes |

8 of 8 violations were caught by the type check, 5 of 5 forbidden imports by the
dependency check, and the 2 allowed files pass.

**Also settled here.** Code crosses layers by relative paths
(`../../kernel/frame/index`). The first version of this ADR left the import style
open; no alias is configured, and the dependency rules work on resolved paths.

**Limits.**

- A module's non-test file that a test imports is type-checked twice: without Node
  types under `tsconfig.json`, and with them under `tsconfig.node.json`. The first
  is the one that guards it.
- A test helper that needs Node must itself be a `*.test.ts` file, or the rule has
  to name it.

Official documentation read on 2026-11-12:

- TypeScript, `types`: https://www.typescriptlang.org/tsconfig/types.html ("By
  default `types` is set to `[]`"; "If `types` is specified, only packages listed
  will be included in the global scope"; the option does not affect explicit
  imports).
- dependency-cruiser, rules reference, `dependencyTypes`:
  https://github.com/sverweij/dependency-cruiser/blob/main/doc/rules-reference.md
  (`core`: "a Node.js core module").

## Amendment 3 (2026-11-18, step 3 session 4, task A): a run says what made it

Status: **Accepted** (2026-11-18, by direction; D-059). It was proposed and
built in step 3 session 4, as that session's brief said (D-058).

**Ruling by direction (D-059; the brief of step 3 session 5).**

- The amendment is accepted as built.
- The refusal stays on the major version. An exact pin would stop the lab at
  every update of the owner's Node (D-034).
- **Two results are compared to the last bit only when their `madeBy` Node
  versions are equal; otherwise with a tolerance.**
- The Node is not shown as the cause of experiment 011's difference: no Node 22
  is downloaded. The record now exists, and the next difference will name its
  own cause.
- `Math.pow` stays in the reference. The reference's job is to be right within
  a tolerance; "equal to the last bit" is a claim about one commit on one Node.

The text below is kept as it was proposed.

**Why.** In experiment 011 a repeat of one reference run differed from the first
in 392 cells, by 0.0006 mm at most. The installed Node was 24.18.0 where the pin
said 22, no result file said which Node had made it, and the tool's code had
changed between the two runs: the cause could not be told afterwards (D-058).

**What was found first (measured, 2026-11-18, experiment 013).** The same run
twice, from one commit, on Node 24.18.0: the engine's reference and experiment
009's tool, B.3's run cut to 300 simulated seconds (4,245 steps). In each pair
the largest depth of every cell and the depth and both discharges at the end are
equal to the last bit: the four Float64 files of the two runs have the same
SHA-256 and compare equal byte for byte. So a run is equal to itself on one Node
and one commit, and the difference of experiment 011 is put down to what changed
between its two runs (reasoned, not shown).

**The Nodes of this machine (measured, 2026-11-18).**

| What | Value |
|---|---|
| `node` on PATH | `/opt/homebrew/opt/node@24/bin/node`, then `/opt/homebrew/bin/node`: both are links to `/opt/homebrew/Cellar/node@24/24.18.0/bin/node`, Homebrew's `node@24`, version 24.18.0, installed there on 25 July |
| The Node of amendment 2's inventory, 22.23.1 at `~/.local/bin/node` | not there any more: the file does not exist. When it went was not recorded |
| Any other Node | none found: no other `node*` in Homebrew's cellar, no `~/.nvm`, `~/.volta` or `~/.fnm` |

Neither install was changed or removed by the lab; Node stays the owner's
install (D-034). So there is one Node on this machine now, and it is not the one
the lab was pinned to. Which Node made the runs of 14 November is not recorded
anywhere.

**What the difference of experiment 011 was (measured, then reasoned).** A
fresh run of B.3's tool run, made on 18 November on Node 24.18.0, was compared
with the two kept runs of experiment 011 (experiment 013):

| The fresh run against | Largest depth of a cell | Depth at the end |
|---|---|---|
| the repeat of 17 November | equal in every cell | equal in every cell |
| B.3's run of 14 November | 392 cells differ, by 0.0006 mm at most | 3,063 cells differ, by 0.011 mm at most |

(Measured on the Float32 files those runs kept; the runs of experiment 011 kept
nothing finer.) So the runs of 17 and 18 November are one run, and the run of
14 November is the one that differs, by exactly what experiment 011 reported.
Between 14 and 17 November the tool's solver did not change: the last commit
that touches `scheme64.ts` is of 14 November 12:00, before that run was made
(its files are of 12:27), and the runner gained counters and an option that do
not enter the arithmetic. The package and the bed are of 13 November. What is
left is the Node. The scheme calls `Math.pow(depth, 7/3)` for every wet face,
and that function is not required to round correctly, so two versions of V8
may differ in its last bit. **Reasoned, and not shown:** the Node of 14
November is not recorded and Node 22.23.1 is no longer on the machine. To show
it would take a Node 22 beside the installed one, which is a download the
brief does not name.

**What changed.**

| Item | Now | How |
|---|---|---|
| The pin | Node 24.18.0 | `.node-version`; `engines` in `package.json` is `>=24.18.0 <25`. `npm run check` passed on 24.18.0 before the pin moved (284 tests, measured) and after (290, with this amendment's six) |
| Node's types | `@types/node` 24.19.2, the newest of the 24 line on the day, where it was 22.20.5 | `package.json`; its dependency `undici-types` moves from 6.21.0 to 7.24.6 in the lock file. Named by direction at the go-ahead. The kernel's type check, which sees no Node types, passes as before |
| A wrong Node is refused | A Node whose major version is not the pinned one ends the command with exit code 2, before anything runs, and says both versions and the path of the binary | `requirePinnedNode()` in `bench/provenance.mjs`. It is the first thing `npm run check` does (`node bench/provenance.mjs`), and the first line of every run script listed below. `engine-strict=true` in `.npmrc` already refuses `npm install` |
| A result file says what made it | Under `madeBy`: the Node version and the path of its binary, the pinned version, V8's version, the platform, the system's release and the processor, the commit, whether the tree was clean (with the changed paths, twenty at most, and their count), the time, and the run's options. A page run adds the browser's version | `madeBy(options, more)` in `bench/provenance.mjs` |

**The scripts that have both** (ruling 9 at the go-ahead):

| Script | Kind | Exercised in this session |
|---|---|---|
| `experiments/011-open-rungs-and-channel/node/run.test.ts` | Node | yes: every run of experiment 013 after task A.1 |
| `experiments/009-flood-module/instability/run.ts`, `instability/channel.ts`, `ladder/reference.test.ts`, `diagnostic/largest-change.test.ts` | Node | the refusal only; no run was made with them |
| `bench/verify.mjs`, `experiments/009-flood-module/ladder.mjs`, `experiments/009-flood-module/measure.mjs` | a page, driven from Node | **not exercised**: no page was run in this session. The record is built; its browser field is filled from what the browser reports when it starts |

The scripts of experiments 002 to 008 and 010 stay as they are. Earlier result
files are not rewritten: a result file without `madeBy` was made before this
amendment.

**Checked (measured).** With `.node-version` set to 22.23.1 for the test and set
back after it: `node bench/provenance.mjs` ends with code 2 and the words
"refused: this is Node 24.18.0, and the lab is pinned to Node 22"; `npm run
check` stops there and runs nothing else; experiment 011's runner under Vitest
prints the same and runs nothing. The rule and the record have tests,
`bench/provenance.test.mjs`, run by `npm run test`.

**What it does not do.**

- It compares major versions only, as D-058 asks. Two Nodes of one major version
  are taken to give the same run; that is not tested.
- A tree that is not clean is recorded and not refused: a run's own result file
  makes the next run's tree unclean. The list of changed paths says what it was.
- The Python scripts of `tools/` and of the probes record nothing of this kind;
  uv pins their interpreter and packages.

## Amendment 2 (2026-11-13, step 2 session 2, task A2): the lab's environment inside the folder

Status: **Accepted** (2026-11-13, by direction; D-034). Asked for by direction, on
the owner's rule that everything lives inside this folder (D-012).

**Why.** The lab's commands used two caches in the owner's home folder, shared with
every other project on the machine, and browser checks ran on whatever Google
Chrome was installed, which updates itself.

**Inventory before the change (measured, 2026-11-13).** What the lab's commands
wrote or used outside the folder:

| What | Where | Size | Written by |
|---|---|---|---|
| npm cache | `~/.npm/_cacache` | 3.0 GB, shared with other projects; the lab's share is not separable | `npm install` |
| npm logs | `~/.npm/_logs` | 48 KB (npm keeps the last 10) | every `npm` command |
| uv cache | `~/.cache/uv` | 8.3 GB, shared with other projects | `uv sync`, `uv add`, `uv run` |
| Python 3.14.6 | `/opt/homebrew/Cellar/python@3.14/3.14.6` (Homebrew) | 87 MB | not written; `tools/.venv` points at it. uv does not manage it (`python-preference = "only-system"`) |
| Matplotlib font list | `~/.matplotlib/fontlist-v3.11.0.json` | 291 KB, dated 25 August, so not written by the lab | read by `tools/qa_layers.py`; Matplotlib would write it there if it were missing |
| Google Chrome | `/Applications/Google Chrome.app` | not measured | not written; used for the browser measurements of experiments 002 and 003 |
| Node 22.23.1, uv 0.11.32, git 2.54.0 | `~/.local/bin/node`, `/opt/homebrew/bin/uv`, `/usr/bin/git` | | prerequisites |
| npm user and global config | `~/.npmrc`, `~/.local/etc/npmrc` | | read only |

uv also has Pythons of its own on this machine (3.10, 3.11, 3.13 in
`~/.local/share/uv/python`). The lab does not use them. Already inside the folder:
`node_modules/` (117 MB), `tools/.venv/` (246 MB), Vite's and Vitest's caches
(`node_modules/.vite`), `data/`, `.scratch/`. Nothing outside the folder was
deleted or changed.

**What changed.**

| Item | Now | How |
|---|---|---|
| npm cache and logs | `.lab/npm-cache/` | `cache=.lab/npm-cache` in the project's `.npmrc` |
| uv cache | `.lab/uv-cache/` | `cache-dir = ".lab/uv-cache"` under `[tool.uv]` in `tools/pyproject.toml` |
| Browser for checks and measurements | Chrome for Testing 157.0.8103.38, in `.lab/chrome-for-testing/157.0.8103.38/` | `node bench/get_chrome.mjs`, from the pin in `bench/chrome-for-testing.json` |
| Git | `.lab/` is ignored | `.gitignore` |

- **The pin** (`bench/chrome-for-testing.json`, tracked): version, platform, the
  download address, its size and its SHA-256. `bench/get_chrome.mjs` downloads the
  archive into its own folder, refuses a size or checksum that differs from the
  pin, and unpacks it with macOS's `ditto`. It uses Node's built-ins only; no
  package was added.
- **Which version.** The installed Chrome is 157.0.8103.39. That build is not
  published for Chrome for Testing: the availability data lists 157.0.8103.6, .15,
  .38, .50 and .78, and the Stable channel is at .78 (measured, 2026-11-13). The
  pin is .38, the published build nearest to the installed one.
- **The download** (measured): 196,562,867 bytes, SHA-256
  `3406b38b52b7d341d74450eb7b369be038c9fec9894c8b8a9e9e9f97333caf2f`; 370 MB
  unpacked. Approved by direction under hard rule 13.
- **One launcher.** `bench/browser.mjs` starts either browser in a window, never
  headless, with a fresh profile in `.scratch/` that it deletes afterwards, and
  drives it through the DevTools protocol. `'testing'` is the default; `'installed'`
  is for confirmation runs. Experiment 003's driver uses it and takes
  `--chrome testing|installed`.

**Evidence (measured).**

| Check | Result |
|---|---|
| `npm install`, `npm run check`, `uv sync --project tools`, from the repo root, with the new settings | all pass: 118 tests, 0 dependency violations, 19 Python packages checked |
| Files written under `~/.npm`, `~/.cache/uv`, `~/.cache/node`, `~/.config`, `~/.local/share/uv`, `~/.local/state`, `~/.matplotlib`, the pip cache, during those commands | 0 by the lab. Two npm logs appeared in `~/.npm/_logs` in that time; their content shows another project of the owner's wrote them |
| Files in the system temporary folder with npm, uv, node, vite, vitest, python, tsc or depcruise in the name | 0 |
| A package fetched through each new cache: `@types/stats.js` removed from `node_modules` and reinstalled; `affine` reinstalled with `uv sync --reinstall-package` | both installed; `.lab/npm-cache` is 600 KB and `.lab/uv-cache` 64 KB afterwards |
| Experiment 003, checks 1 to 3, on Chrome for Testing against the installed Chrome | every result identical in all three cases: 1500 of 1500, 20 of 20, the pixel levels, the terrain numbers, 2400 of 2400 rays |
| Experiment 003, capped orbit, on Chrome for Testing | median 16.70 ms in all three cases, as before; 95th percentile 17.60 ms against 18.40 ms; no long frame |

**Limits.**

- **Both cache settings are relative paths, and both tools resolve a relative path
  against the directory the command is run from, not against the file that holds
  the setting** (measured: `uv sync --project ../tools` run from `apps/` created
  `apps/.uvtest`; `npm config get cache` run from `apps/viewer` gave
  `apps/viewer/.lab/npm-cache`). So the settings are right for commands run from
  the repo root, which is what the lab's rules say to do. Run from a subfolder, the
  cache lands in that subfolder: still inside the lab, and ignored by git, but in
  the wrong place. Neither tool offers a project setting that is relative to its
  own file; the alternatives are an absolute path, which names this machine, or an
  environment variable, which is not project configuration.
- **A full install from an empty cache was not run** when this amendment was
  written. It was run after acceptance, in a clone: see "The install from an empty
  cache" below.
- **Chrome for Testing still writes two things outside** (measured):
  `~/Library/Preferences/com.google.chrome.for.testing.plist`, which macOS keeps
  for any app, and a folder with a lock socket in the system temporary folder
  (`$TMPDIR/com.google.chrome.for.testing.*`). Moving the temporary folder into the
  lab is not possible here: a socket path is limited to about 104 characters and
  the lab's path is longer (reasoned).
- **Chrome for Testing is started with `--use-mock-keychain`.** Without it the
  browser asks the macOS keychain for a storage key, and with the screen locked
  that request never returns: no page loads at all, not even a public one
  (measured, 2026-11-13; the installed Chrome is not affected, because its key is
  already approved). With the switch the browser does not touch the owner's
  keychain. The parity run above was made before the switch was added, with the
  screen unlocked.
- **Nothing is drawn while the screen is locked.** Every browser window is then
  hidden: no animation frames, and pointer events sent through the DevTools
  protocol are not delivered (measured). Frame time, pointer checks and
  screenshots need an unlocked screen with the browser window in front. Ray
  checks, control points and canvas reads through the host still run. The drivers
  check the page's visibility and say what they left out.
- **Chrome for Testing shows an information bar**, so its page area is 1400 × 693
  where the installed Chrome gave 1400 × 749 for the same window (measured). A
  canvas of 720 pixels is partly below the fold. The results did not change.
- **The old caches stay where they are.** They belong to the owner's other
  projects as well.
- **Python is a prerequisite outside the folder**, like Node: Homebrew's Python
  3.14, by the choice recorded in this ADR. Ruled by direction (ruling 3 on
  experiment 004); it is listed with its version in `bench/README.md`.
- **The relative cache paths are accepted as they are** (ruling 2 on experiment
  004): commands run from the repo root.

**Matplotlib (added 2026-11-13, ruling 10 on experiment 004).**
`tools/qa_layers.py` sets `MPLCONFIGDIR` to `.lab/matplotlib` before it imports
Matplotlib. Measured: the script wrote its font list there (289,954 bytes) and
`~/.matplotlib` was not touched (its only file is still dated 25 August).

**The install from an empty cache (added 2026-11-13, ruling 4 on experiment 004).**
Run once, in a clone, so the working environment was not touched: `git clone` of
the repo at `aae43c0` into `.scratch/`, with no `.lab/`, no `node_modules/` and no
`tools/.venv/`; then, from the clone's root, `npm ci`, `npm run check` and
`uv sync --project tools`. The clone was deleted afterwards. Chrome for Testing
was left out, as ruled: it is pinned by checksum already. All numbers measured,
except where marked.

| Item | Value |
|---|---|
| `npm ci` | 89 packages added, 0 vulnerabilities reported, 3.9 s |
| Downloaded by npm | 28,019,575 bytes: the 95 files in the content store of the clone's `.lab/npm-cache` (29 MB on disk) |
| `node_modules/` | 106 MB |
| `npm run check` in the clone | type check passes; 174 tests pass and 10 are skipped, of 184; 0 dependency violations (46 modules, 151 dependencies) |
| The 10 skipped tests | the two blocks that read the real package in `data/processed/`, which a clone does not have (reasoned from the test files: both blocks are skipped when `site.json` is absent) |
| `uv sync --project tools` | 19 packages installed, 4.3 s; Python 3.14.6 from Homebrew, not downloaded |
| Downloaded by uv | 76,979,346 bytes: the sum of the sizes that `tools/uv.lock` records for the 19 wheels uv chose (reasoned from the lock file, not counted on the wire) |
| `tools/.venv/` and `.lab/uv-cache/` | 246 MB each as `du` counts them |
| The clone in all | 632 MB, of which `.lab/` 275 MB |
| Import check in the clone's environment | rasterio 1.5.2 with GDAL 3.12.2, pyproj 3.8.0, shapely 2.2.0, numpy 2.5.4 import |
| Files newer than the start of the run under `~/.npm`, `~/.cache/uv`, `~/.cache/node`, `~/.config`, `~/.local/share/uv`, `~/.local/state`, `~/.matplotlib`, `~/Library/Caches/pip`, `~/Library/Caches/node-gyp` | 0 in each |

**Two things were written outside the folder, both in the system temporary
folder** (measured). The earlier check of this amendment did not find them.

- **npm writes Node's compile cache there.** npm 10.9.8 calls
  `module.enableCompileCache()` in its `lib/cli.js`, and Node then keeps compiled
  code in `$TMPDIR/node-compile-cache/<node version>/`. During the run npm added 4
  files, 1,331,736 bytes, to a folder that already held 3,927 files from other
  projects of the owner's. It adds a file only for code it has not compiled
  before: `npm config get cache`, `tsc`, `vitest`, `depcruise` and `vite` asked
  for their versions added none. The folder is a cache of npm's own code, not of
  anything of the lab's. Node's documentation gives two environment variables:
  `NODE_COMPILE_CACHE=dir` moves it and `NODE_DISABLE_COMPILE_CACHE=1` turns it
  off. Neither is project configuration, and the lab found no npm setting for it (not
  verified beyond npm's `cli.js`).
- **uv leaves an empty lock file there**: `$TMPDIR/uv-<hash>.lock`, 0 bytes, one
  per project path. Five older ones from this and other projects were already
  there.

**Ruled by direction (2026-11-13): both are left as they are, as a declared
exception** to "everything lives inside this folder". Neither is lab data: one is
a cache of npm's own compiled code and the other an empty lock. Both sit in the
system temporary folder, which the system clears.

Documentation read on 2026-11-13 for these two additions:

- Matplotlib, environment variables, `MPLCONFIGDIR` ("the directory used to store
  user customizations to Matplotlib, as well as some caches to improve
  performance"; without it, `HOME/.matplotlib` on platforms other than Linux):
  https://matplotlib.org/stable/install/environment_variables_faq.html
- Node.js 22, `node:module`, module compile cache (without a directory, Node uses
  `NODE_COMPILE_CACHE` "if it's set, or defaults to
  `path.join(os.tmpdir(), 'node-compile-cache')` otherwise";
  `NODE_DISABLE_COMPILE_CACHE=1` disables it):
  https://nodejs.org/docs/latest-v22.x/api/module.html

**Prerequisites** that stay outside the folder are listed in `bench/README.md`.

Official documentation read on 2026-11-13:

- npm, config, `cache` ("The location of npm's cache directory", default `~/.npm`)
  and `logs-dir` (default "a directory named `_logs` inside the cache"):
  https://docs.npmjs.com/cli/v10/using-npm/config
- npm, `npmrc` (the per-project file; "Environment variables can be replaced using
  `${VARIABLE_NAME}`"): https://docs.npmjs.com/cli/v10/configuring-npm/npmrc
- uv, settings, `cache-dir` ("Path to the cache directory"; the example is
  `cache-dir = "./.uv_cache"`): https://docs.astral.sh/uv/reference/settings/
- uv, configuration files (project configuration is read from `[tool.uv]` in
  `pyproject.toml`): https://docs.astral.sh/uv/concepts/configuration-files/
- Chrome for Testing availability: https://googlechromelabs.github.io/chrome-for-testing/
  and its data file
  https://googlechromelabs.github.io/chrome-for-testing/known-good-versions-with-downloads.json

Neither the npm page nor the uv page says what a relative path is relative to. That
was found by running them.

## Context

Step 1 needs working tooling before any engine code: a package manager, TypeScript in
strict mode, a dev server for an empty Three.js page, a test runner that runs the
kernel in Node, an automated check of the dependency rules, one local command that
runs all checks, and an isolated Python environment for `tools/`.

Constraints:

- Development device: MacBook Air, Apple M4, macOS (D-013).
- Node v22.23.1 is first on PATH and must be used as it is. A second Node (24, from
  Homebrew) exists on the machine and is not used.
- Nothing is installed system-wide. Everything is local to this folder.
- Tooling stays minimal and conventional, with few dependencies.
- There is no remote and no CI. Checks are local commands.
- The kernel must be provably free of `three`, DOM, WebGPU and Node-only APIs
  (hard rule 2), and dependencies must point one way (hard rule 3).

## Options

### Package manager

| Option | Pros | Cons |
|---|---|---|
| **npm 10.9.8** | Ships with the Node already on PATH. Nothing to install. Lockfile with integrity hashes | Slower installs than pnpm. Flat `node_modules` allows undeclared imports to resolve |
| pnpm 11.17.0 | Fast. Strict `node_modules` | Installed only as part of the Homebrew Node 24, which this project does not use. One more tool version to keep in step |
| yarn | Familiar to some | Not installed; Corepack would download it |
| bun | Fast, bundles a test runner | Not installed; needs a system-wide install. Different runtime from Node |

### Repository layout

| Option | Pros | Cons |
|---|---|---|
| **One root package, layers as folders** | Least ceremony. One lockfile, one install. Dependency rules are enforced by path | "The kernel has no dependencies" is enforced by a check, not by structure |
| npm workspaces, one package per layer or module | Package boundaries are structural. Each package declares its own dependencies | A `package.json` and config per module before any module exists. More to maintain in a lab |

### TypeScript version

| Option | Pros | Cons |
|---|---|---|
| **TypeScript 6.0.3** | Supported by dependency-cruiser. Last release of the JavaScript-based compiler | Not the newest major |
| TypeScript 7.0.2 (npm `latest`) | Newest. Faster type check | dependency-cruiser 18.7.2 supports `>=2.0.0 <7.0.0` only: with 7.0.2 installed it reported `.ts` as unsupported (measured) |
| TypeScript 7 for type check, swc for dependency-cruiser | Keeps the newest compiler | A second parser (`@swc/core`, native binary) only to feed the dependency check |

### Dev server and bundler

| Option | Pros | Cons |
|---|---|---|
| **Vite 8.3.8** | The build tool the Three.js manual recommends. TypeScript without configuration. Dev server and production build in one tool | Brings its own transitive packages |
| esbuild alone | Very small | No dev server with module reload out of the box; more wiring |
| webpack, Parcel | Mature | Heavier configuration or heavier install for the same result |

### Test runner (Node)

| Option | Pros | Cons |
|---|---|---|
| **Vitest 5.1.0** | Runs TypeScript directly, in a plain Node environment. Test files import the runner explicitly, so no ambient globals. Shares Vite's transform. Has a browser mode for the later integration level, not adopted now | A dev dependency with its own transitive packages |
| `node:test`, built into Node 22 | No dependency | Type-checking the tests needs `@types/node` in the kernel's program, which makes `process`, `Buffer` and `node:*` modules type-check inside `kernel/` and weakens the compile-time purity check (reasoned). No path to browser tests |
| Jest | Widely known | Needs a TypeScript transform and ESM configuration |

### Dependency check

| Option | Pros | Cons |
|---|---|---|
| **dependency-cruiser 18.7.2** | One dev dependency and one config file. Rules are regular expressions on resolved paths, with capture groups (needed for "a module may not import a different module"). Sees npm packages, Node built-ins and type-only imports | Needs TypeScript below 7 today |
| ESLint with import-restriction rules | Common in many projects | Brings a whole linter that the brief does not ask for, plus plugins |
| A custom script | No dependency | We would own an import parser and a module resolver |
| TypeScript project references only | No dependency | Catches imports between projects, not imports of npm packages or Node built-ins |

### Python environment for `tools/`

| Option | Pros | Cons |
|---|---|---|
| **uv 0.11.32 with `pyproject.toml` and `uv.lock`** | Already installed. Exact pins plus a lockfile with hashes. Fast, reproducible `uv sync` | A newer tool than pip |
| `python -m venv` with pip and `requirements.txt` | Standard library only | No lockfile with hashes without adding pip-tools |
| conda or mamba | Ships GDAL binaries | Not installed; needs a system-wide install |

## Decision

npm, a single root package, TypeScript 6.0.3 in strict mode, Vite 8.3.8, Vitest 5.1.0,
dependency-cruiser 18.7.2, and uv for Python. Node is pinned to the 22 line the machine
already has.

How the pieces are used:

- **Node pin.** `.node-version` records 22.23.1. `package.json` `engines` requires
  `>=22.23.1 <23`, and `.npmrc` sets `engine-strict=true` so `npm install` refuses
  another major. `.npmrc` also sets `save-exact=true`; every dependency is an exact
  version.
- **Kernel purity has two layers.**
  1. Type check: `kernel/tsconfig.json` has `lib: ["ES2022"]` and `types: []`. There
     is no DOM lib and `@types/node` is not installed, so `document`, `navigator`,
     `process` and `node:*` imports are compile errors in `kernel/`.
  2. Dependency check: `.dependency-cruiser.cjs` forbids any import from `kernel/`
     source to anything outside `kernel/`. Kernel test files (`*.test.ts`) may also
     import `vitest`, and nothing else.
- **One-way dependencies.** The same config forbids `modules` → `apps`, a module
  importing a different module (except `render-three`), and any import between
  `tools/` and the engine code in either direction.
- **Not enforced.** "`modules/flood` must not import `three`" stays open under
  ADR-003.
- **Type check for the rest.** The root `tsconfig.json` covers `apps/` and `modules/`
  with the DOM lib.
- **Tests.** `vitest.config.ts` sets `environment: 'node'` and collects
  `kernel/**/*.test.ts` and `modules/**/*.test.ts`. Tests sit next to the code they
  test.
- **One command.** `npm run check` runs the type check, the tests and the dependency
  check, and fails if any of them fails. There is no git hook.
- **Dev server.** `npm run dev` serves `apps/viewer` on port 5180 with `--strictPort`.
  Port 5173, Vite's default, was held by another project on this machine.
- **Python.** `tools/pyproject.toml` pins exact versions and `tools/uv.lock` locks the
  full set. `python-preference = "only-system"` stops uv from downloading its own
  Python. The environment is `tools/.venv`, git-ignored. Only what the first session
  used is installed (pyproj, shapely); the raster stack is added in the data session.

## Evidence

Experiment: `experiments/000-tooling-setup/REPORT.md`.

| Item | Value | Measured or reasoned |
|---|---|---|
| Node on PATH | v22.23.1 | measured |
| Node range required by Vite 8.3.8 | `^20.19.0 \|\| >=22.12.0` | measured (`npm view`) |
| Node range required by Vitest 5.1.0 | `^22.12.0 \|\| ^24.0.0 \|\| >=26.0.0` | measured (`npm view`) |
| Node range required by dependency-cruiser 18.7.2 | `^22\|\|^24\|\|>=26` | measured (`npm view`) |
| TypeScript range supported by dependency-cruiser 18.7.2 | `>=2.0.0 <7.0.0` | measured (`depcruise --info`) |
| `.ts` support with TypeScript 7.0.2 installed | not available | measured (`depcruise --info`) |
| `.ts` support with TypeScript 6.0.3 installed | available | measured (`depcruise --info`) |
| `node_modules` after install | 82 top-level folders, 107 MB | measured |
| `npm run check` wall time | 3.4 s | measured |
| Deliberate violations caught by the dependency check | 8 of 8 | measured |
| DOM, Node and WebGPU globals in `kernel/` caught by the type check | 4 of 4 | measured |
| pyproj 3.8.0 and shapely 2.2.0 wheels for Python 3.14 on macOS arm64 | available | measured (`uv add`) |

Official documentation read on 2026-11-12:

- Three.js manual, "Installation": https://threejs.org/manual/pages/installation.html
  (recommends npm with Vite).
- Three.js manual, "Creating a Scene":
  https://threejs.org/manual/pages/creating-a-scene.html
- Vite, command line interface: https://vite.dev/guide/cli (the site showed v8.3.7).
- Vite, configuring Vite: https://vite.dev/config/
- Vitest, configuring Vitest: https://vitest.dev/config/ (the site showed v5.1.0).
- dependency-cruiser, rules reference:
  https://github.com/sverweij/dependency-cruiser/blob/main/doc/rules-reference.md

## Consequences

Easier:

- One install command and one check command. A new session can verify the rules in
  about 3 seconds (measured).
- A kernel file that touches the DOM, Node or `three` fails the check with the rule
  named, instead of being caught in review.

Harder, or limits to know about:

- TypeScript stays on 6.x until dependency-cruiser supports 7. This is the one place
  where a tool choice holds back another.
- "Except `render-three` for modules that draw" cannot be checked as written: the
  check lets any module import `render-three`, because "modules that draw" is not a
  list. See the report's questions.
- `apps` may import `kernel` directly. The rules do not say whether that is intended.
- Import style between layers (relative paths or an alias) is not decided here. No
  code crosses a layer yet, and the rules work on resolved paths either way.
- A single package means any file can import any installed npm package. The
  dependency check is what stops the kernel from doing so.
- The exclude patterns in `.dependency-cruiser.cjs` must stay anchored. An unanchored
  `dist/` pattern hid every npm package that resolves into its own `dist/` folder,
  including a violation (measured during setup, then fixed).
- If the raster stack has no wheels for Python 3.14, an older Python must be pinned
  through uv, which conflicts with `python-preference = "only-system"`. That setting
  would then change, with the owner's agreement.

To change in `docs/ARCHITECTURE.md` when this ADR is accepted:

- Section 2: the dependency check is no longer `[open: ADR-006]`.
- Section 11: name the tools (Vitest in a Node environment for the unit and numerical
  levels) and drop `[open: ADR-006]`. The automated-browser level is still not chosen.
