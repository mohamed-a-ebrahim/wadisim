# Measurements

A performance number without a recorded run environment does not count.

## Recorded with every measurement

- Device: model, CPU, GPU, memory.
- Browser and version, and whether WebGPU or WebGL.
- Three.js version.
- Dataset and its size (number of buildings, grid dimensions).
- Screen resolution.

## Core metrics

- Time to first meaningful scene.
- Average frame time and P95.
- Simulation step time.
- Memory use.
- Picking and query correctness (error count).

## Measurement devices

| Role | Device | CPU and GPU | Memory | Status |
|---|---|---|---|---|
| Primary (development and measurement) | MacBook Air, macOS | Apple M4, integrated GPU | 24 GB | Accepted (D-013) |
| Minimum | Not chosen | | | Open question 1 |

The primary device is not the minimum. A number measured on it is not called "minimal
hardware" until it is repeated on the minimum device.

## Run environment

Everything the lab needs lives inside this folder, except the prerequisites below
(D-012; `docs/adr/006-tooling.md`, amendment 2).

### Prerequisites the owner installed, outside the folder

| Prerequisite | Version on the primary device | Where | Used for |
|---|---|---|---|
| Node | 24.18.0 (pinned in `.node-version`), Homebrew's `node@24` | `/opt/homebrew/opt/node@24/bin/node`, first on PATH; `/opt/homebrew/bin/node` is a link to the same binary. The Node 22.23.1 that was at `~/.local/bin/node` on 13 November is not there any more, and no other Node was found (looked on 2026-11-18) | npm, the type check, tests, Vite, the scripts in `bench/` |
| uv | 0.11.32 | `/opt/homebrew/bin/uv` | the Python environment of `tools/` |
| Python | 3.14.6, from Homebrew | `/opt/homebrew/opt/python@3.14` | the interpreter `tools/.venv` points at; uv is told not to download its own |
| git | 2.54.0 | `/usr/bin/git` | version control |
| Google Chrome | 157.0.8103.39 when last used | `/Applications/Google Chrome.app` | confirmation runs only |
| macOS tools | as shipped | `/usr/bin` | `ditto` to unpack Chrome for Testing |

### Inside the folder, git-ignored

| What | Where | Rebuilt by |
|---|---|---|
| JavaScript packages | `node_modules/` | `npm install` |
| npm cache and logs | `.lab/npm-cache/` | npm |
| Python environment | `tools/.venv/` | `uv sync --project tools` |
| uv cache | `.lab/uv-cache/` | uv |
| Chrome for Testing, pinned | `.lab/chrome-for-testing/<version>/` | `node bench/get_chrome.mjs` |
| Matplotlib configuration and font list | `.lab/matplotlib/` | a site's `qa_layers.py` in `tools/sites/<site-id>/`, which sets `MPLCONFIGDIR` before importing Matplotlib |
| Browser profiles, screenshots, temporary files | `.scratch/` | the scripts; profiles are deleted after each run |

Two things still land in the system temporary folder (measured, 2026-11-13;
`docs/adr/006-tooling.md`, amendment 2): npm keeps Node's compile cache of its own
code in `$TMPDIR/node-compile-cache/`, and uv leaves an empty `uv-<hash>.lock`.

Run every command from the repo root: the two cache settings are relative paths,
and npm and uv resolve them against the current directory.

### The browser

- Every browser check and measurement runs on **Chrome for Testing** at the version
  pinned in `bench/chrome-for-testing.json`, in a window, not headless, with a
  fresh profile in `.scratch/`. `bench/browser.mjs` starts it.
- The installed Google Chrome is used only to confirm gate numbers once.
- A result records which browser and version produced it.
- Closing waits until the browser has gone: no process names its profile folder
  and its port is free, within 10 s; past that it is killed and the closing says
  so. `node bench/browser-check.mjs` checks it (D-073, D-075).

### Limits on the owner's machine

The owner's machine is not the lab's to hold (hard rule 16, D-047).
`bench/limits.mjs` enforces it, and every driver that opens a browser runs inside
one of its blocks.

| Rule | How it is enforced |
|---|---|
| A block is visible (the window in front) or hidden (the window minimised) | `bench/browser.mjs` starts a hidden browser behind the owner's windows and minimises it; it refuses to go on if the page is not hidden |
| A block runs for at most 10 minutes | The driver gives its limit when the block starts; over 10 is refused. At the limit the block is recorded, the driver writes what it has and closes the browser, and the process ends with exit code 3, within 10 s whether the browser answers or not |
| A session has 20 minutes of visible page and 30 minutes of hidden page | The session's ledger is `.scratch/bench/session.json`. A block whose limit does not fit in what is left does not start. A block that was never closed counts as its whole limit |
| A block measures a fixed list, never a search | The list is given when the block starts and written into the ledger before anything is measured |
| Visible blocks start only after the owner says go | Not in the code: the lab's to keep |

`node bench/session.mjs start NAME` starts a session, `node bench/session.mjs`
shows what it has used, and `node bench/session.mjs allow KIND MINUTES NOTE` adds
minutes after the owner agreed.

Only frame-time numbers need a visible page. A hidden page draws no frames and
takes no pointer events; everything else runs there (measured, 2026-11-13: a
minimised Chrome for Testing reports `hidden`, draws 0 frames in 2 s, and with
the two flags the starter adds its timers are not slowed).

**A clean run** (`bench/clean-run.mjs`, D-047): the median frame interval is
within 0.5 ms of the display interval, measured in the same block over a few
seconds without steps; at most 0.1 % of the frames are longer than 1.5 medians;
and no frame is longer than 100 ms. A speed number is taken after three minutes
of rest, over one run of three minutes.

The two rules have tests in Node, `bench/limits.test.mjs`, run by `npm run test`.

### What made a run

D-058, `docs/adr/006-tooling.md` amendment 3. The same run twice on one Node and
one commit is equal to the last bit (measured, experiment 013), so a result is
only as good as the record of what made it.

- `bench/provenance.mjs` has `requirePinnedNode()`, which ends a script with code
  2 when the running Node's major version is not the one `.node-version` pins,
  and `madeBy(options)`, the record a result file carries: the Node version and
  the path of its binary, the platform, the commit and whether the tree was
  clean, and the run's options; a page run adds its browser.
- `npm run check` starts with `node bench/provenance.mjs`, which refuses a wrong
  Node and prints the record's first line.
- Scripts that have both: `bench/verify.mjs`; `ladder.mjs`, `measure.mjs`,
  `instability/run.ts`, `instability/channel.ts`, `ladder/reference.test.ts` and
  `diagnostic/largest-change.test.ts` of `experiments/009-flood-module/`; and
  `experiments/011-open-rungs-and-channel/node/run.test.ts`. A new script that
  writes a result file does the same.
- A result file without `madeBy` was made before 18 November 2026. The tests are
  in `bench/provenance.test.mjs`.

### The options of a script that runs for a while

Direction's rule of 2026-11-14, after two overruns in step 3 session 2 (a
script that ran 80 minutes on its defaults because its options reached it as
one word, and blocks that ran past what was announced):

- A script refuses an option it does not know, and ends before anything runs.
- Its first lines say what it runs with and its own time limit.
- A Node run expected to pass 10 minutes is announced with its bound.

`bench/options.mjs` does the first two: a script declares its options once with
`readOptions`, and gets back the values or an exit with code 2. `holdToLimit`
ends a Node run at its limit with code 3, after it wrote what it has; a loop
that never gives the event loop a turn checks the clock itself. The tests are in
`bench/options.test.mjs`. Scripts that use it: `experiments/009-flood-module/`
`ladder.mjs`, `measure.mjs` and `instability/run.ts`. `bench/verify.mjs` predates
the rule and still takes its options the old way.

A hidden page has no animation frames. The WebGL 2 backend of Three.js waits for
a readback in one, so a read there never returns on a hidden page (measured;
`WebGLUtils.js`, `_clientWaitAsync`, revision 187). A driver that reads on a
hidden page makes a frame request a timer there, in the page it drives and
nowhere else (`experiments/009-flood-module/measure.mjs`, `ladder/page.ts`).

### The verification driver

`bench/verify.mjs` runs the checks of step 2 on any site: picking by ray and by
pointer, control points on the terrain and on solids, the selection read from the
canvas, the wording of the vertical datum, the time of one pick, the frame time on
a fixed orbit, and the review screenshots. It names no site. A site's expected
values are in `bench/expected/<site-id>.json`, given with `--expected`;
`bench/expected.mjs` derives the rest from the package files without importing
engine code. (Until step 2b session 2 the driver was experiment 004's `run.mjs`.)

Without `--require-visible` it is a hidden block: picking by ray, the control
points, the selection read from the canvas and the time of one pick are checked;
picking by pointer, the frame time and the screenshots are reported as not run.
With `--require-visible` it is a visible block.
