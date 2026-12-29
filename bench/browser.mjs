// Starts a browser for a check or a measurement and drives it through its DevTools
// protocol, with Node's built-in fetch and WebSocket. No package is needed.
//
// Two browsers (ADR-006 amendment 2):
//   'testing'    the pinned Chrome for Testing inside the lab folder. The default
//                for every check and measurement.
//   'installed'  the Google Chrome the owner installed. Used for confirmation runs.
//
// Always in a window, never headless. The profile is a fresh folder in .scratch/,
// deleted when the browser is closed: no extensions, nothing shared with the
// owner's profile.
//
// Two ways to show the window (hard rule 16):
//   in front   for a visible block: frame-time numbers, after the owner's go.
//   hidden     for everything else: the browser is started without coming to the
//              front and its window is minimised at once, so the owner's screen
//              is not taken. The page is then hidden: no frames, no pointer
//              events. It still uses the GPU.
//
// Two ways to start the process (D-075):
//   as a child   the driver's own child process. Always so for a window in front;
//                for a hidden window with `child: true`, so that a rehearsal takes
//                the visible blocks' path. Its window may show for a moment before
//                it is minimised.
//   by `open`    macOS's LaunchServices, behind the owner's windows: the default
//                for a hidden window on macOS.
//
// Closing waits until the browser has gone: no process names its profile folder
// and nothing answers on its port. That is bounded; past the bound the browser is
// killed, and the closing says so (on stderr and in what `close()` returns).
// Before experiment 018's fault (2026-11-19) it waited 300 ms, and a browser
// started at once on the same port and profile did not answer.

import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromeForTestingPath } from './get_chrome.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const INSTALLED_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

export const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

export async function waitFor(what, attempt, timeoutMs, everyMs = 250) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const value = await attempt();
      if (value !== undefined && value !== null && value !== false) return value;
    } catch {
      // not ready yet
    }
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await sleep(everyMs);
  }
}

export function browserPath(kind) {
  const path = kind === 'installed' ? INSTALLED_CHROME : chromeForTestingPath();
  if (!existsSync(path)) {
    throw new Error(kind === 'installed' ? `Google Chrome is not at ${path}` : `Chrome for Testing is not there; run: node bench/get_chrome.mjs`);
  }
  return path;
}

/** How long closing waits for the browser to go by itself, then after each signal. */
export const CLOSE_WAIT_MS = { itself: 10000, afterSignal: 5000 };

/** The processes whose command line names this profile folder: one browser's own. */
export function processesOfProfile(profile) {
  try {
    const out = execFileSync('/usr/bin/pgrep', ['-f', '--', `--user-data-dir=${profile}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return out.split('\n').filter(Boolean).map(Number);
  } catch {
    return []; // pgrep exits 1 when no process matches
  }
}

/** Whether anything answers on the DevTools port. */
export async function portAnswers(port) {
  try {
    await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1000) });
    return true;
  } catch {
    return false;
  }
}

/**
 * Starts the browser and connects to its first page.
 * options: kind ('testing' | 'installed'), flags (extra command-line flags),
 * profile (folder name in .scratch/), port, windowSize ([width, height]),
 * hidden (true: minimised at once), child (true: the driver's child process
 * even when hidden; a window in front is always a child).
 */
export async function startBrowser(options = {}) {
  const kind = options.kind ?? 'testing';
  const port = options.port ?? 9335;
  const [width, height] = options.windowSize ?? [1400, 1000];
  const hidden = options.hidden === true;
  const asChild = !hidden || options.child === true || process.platform !== 'darwin';
  const profile = resolve(REPO, '.scratch', options.profile ?? `browser-profile-${port}`);
  const flags = [
    `--user-data-dir=${profile}`,
    `--remote-debugging-port=${port}`,
    '--no-first-run',
    '--no-default-browser-check',
    `--window-size=${width},${height}`,
    // Chrome for Testing would otherwise ask the macOS keychain for a storage key.
    // With the screen locked that request never returns and no page loads
    // (measured). The mock keychain keeps the browser away from the owner's
    // keychain altogether; the profile is thrown away after the run anyway.
    ...(kind === 'testing' ? ['--use-mock-keychain'] : []),
    // A hidden page's timers are slowed to one a second, and to one a minute
    // after five minutes; a check that waits on a timer would crawl.
    ...(hidden ? ['--disable-background-timer-throttling', '--disable-renderer-backgrounding'] : []),
    ...(options.flags ?? []),
  ];
  rmSync(profile, { recursive: true, force: true });
  mkdirSync(profile, { recursive: true });
  const binary = browserPath(kind);
  let child = null;
  if (!asChild) {
    // `open -g` does not bring the application to the front and `-j` starts it
    // hidden; `-n` makes it a new instance, apart from any Chrome the owner has open.
    const app = binary.slice(0, binary.indexOf('.app/') + 4);
    execFileSync('/usr/bin/open', ['-n', '-g', '-j', '-a', app, '--args', ...flags, 'about:blank']);
  } else {
    child = spawn(binary, [...flags, 'about:blank'], { stdio: 'ignore' });
  }
  const childRunning = () => child !== null && child.exitCode === null && child.signalCode === null;

  const gone = async () => !childRunning() && processesOfProfile(profile).length === 0 && !(await portAnswers(port));
  const waitGone = async (ms) => {
    const deadline = Date.now() + ms;
    for (;;) {
      if (await gone()) return true;
      if (Date.now() > deadline) return false;
      await sleep(100);
    }
  };
  const signal = (name) => {
    if (childRunning()) child.kill(name);
    // The profile folder is this run's own, so it names the processes: the main
    // one when started through `open`, and any helper left by either way.
    try {
      execFileSync('/usr/bin/pkill', [`-${name.replace('SIG', '')}`, '-f', '--', `--user-data-dir=${profile}`], { stdio: 'ignore' });
    } catch {
      // no process matched
    }
  };
  /**
   * Waits until the browser has gone (bounded), then kills what is left and says
   * so. `now`: the browser was not asked to close (a start that failed), so it is
   * signalled at once.
   */
  const close = async (now = false) => {
    const started = Date.now();
    const signals = [];
    const wentItself = !now && (await waitGone(CLOSE_WAIT_MS.itself));
    if (!wentItself) {
      for (const name of ['SIGTERM', 'SIGKILL']) {
        signal(name);
        signals.push(name);
        if (await waitGone(CLOSE_WAIT_MS.afterSignal)) break;
      }
    }
    const left = { processes: processesOfProfile(profile), portAnswers: await portAnswers(port) };
    const record = { launchedAs: asChild ? 'child' : 'open', wentItself, signals, waitedMs: Date.now() - started, left };
    if (!now && signals.length > 0) {
      console.error(`bench/browser.mjs: the browser on port ${port} had not gone ${CLOSE_WAIT_MS.itself / 1000} s after it was closed: sent ${signals.join(', then ')}`);
    }
    if (left.processes.length > 0 || left.portAnswers) {
      console.error(`bench/browser.mjs: after closing, ${left.processes.length} process(es) still name the profile folder and the port ${left.portAnswers ? 'still answers' : 'is free'}`);
    }
    rmSync(profile, { recursive: true, force: true });
    return record;
  };

  try {
    const version = await waitFor('the browser to start', async () => (await fetch(`http://127.0.0.1:${port}/json/version`)).json(), 20000);
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const page = targets.find((target) => target.type === 'page');
    if (!page) throw new Error('the browser has no page to drive');

    const socket = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((done, fail) => {
      socket.addEventListener('open', done, { once: true });
      socket.addEventListener('error', fail, { once: true });
    });
    let nextId = 1;
    const pending = new Map();
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      const waiter = pending.get(message.id);
      if (!waiter) return;
      pending.delete(message.id);
      if (message.error) waiter.fail(new Error(message.error.message));
      else waiter.done(message.result);
    });
    const send = (method, params = {}) =>
      new Promise((done, fail) => {
        const id = nextId++;
        pending.set(id, { done, fail });
        socket.send(JSON.stringify({ id, method, params }));
      });
    const evaluate = async (expression) => {
      const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
      return result.result.value;
    };
    await send('Page.enable');
    if (hidden) {
      const { windowId } = await send('Browser.getWindowForTarget');
      await send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'minimized' } });
      await waitFor('the page to be hidden', async () => (await evaluate('document.visibilityState')) === 'hidden', 10000);
    } else {
      await send('Page.bringToFront');
    }

    return {
      kind,
      hidden,
      launchedAs: asChild ? 'child' : 'open',
      browser: version.Browser,
      flags: flags.map((flag) => flag.replace(REPO, '<repo>')),
      send,
      evaluate,
      async navigate(url) {
        await send('Page.navigate', { url });
      },
      async screenshot() {
        return Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64');
      },
      async close() {
        // The browser may never answer its own closing: a call that was pending
        // when it went can leave this one unanswered (measured: a run stopped at
        // its time limit waited here for good). Two seconds, then the process is
        // killed whatever it said. Returns how it went (see close above).
        await Promise.race([send('Browser.close').catch(() => {}), sleep(2000)]);
        socket.close();
        return close();
      },
    };
  } catch (error) {
    await close(true);
    throw error;
  }
}
