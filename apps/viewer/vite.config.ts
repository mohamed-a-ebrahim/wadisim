// Vite config of the viewer. It runs in Node, not in the browser, so it is
// type-checked under tsconfig.node.json (docs/adr/006-tooling.md, amendment 1).

import { readFile, readdir, stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import type { Plugin, ViteDevServer } from 'vite';

const HERE = dirname(fileURLToPath(import.meta.url));
const DATA = resolve(HERE, '../../data');
const PROCESSED = resolve(DATA, 'processed');
const SCENARIOS = resolve(DATA, 'scenarios');
const RUNS = resolve(DATA, 'runs');
/** Whose data a site is drawn from: `<site-id>.json`, in the words of data/LICENSES.md. */
const CREDITS = resolve(DATA, 'credits');
/** The aerial photographs prepared in experiment 018 (rows A1 and A2 of data/LICENSES.md). */
const AERIAL = resolve(PROCESSED, 'aerial-018');
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

async function jsonFilesIn(folder: string): Promise<string[]> {
  try {
    return (await readdir(folder)).filter((name) => NAME.test(name) && name.endsWith('.json')).sort();
  } catch {
    return [];
  }
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

/** A file of a site's folder under `root`, served read-only at `/<mount>/<site-id>/<file>.json`. */
function serveSiteFiles(server: ViteDevServer, mount: string, root: string): void {
  server.middlewares.use(mount, (request, response, next) => {
    const parts = (request.url ?? '').split('?')[0]?.split('/').filter((part) => part !== '') ?? [];
    if (parts.length !== 2 || !parts.every((part) => NAME.test(part)) || !parts[1]?.endsWith('.json')) {
      next();
      return;
    }
    readFile(resolve(root, parts[0] as string, parts[1] as string), 'utf8').then(
      (text) => {
        response.setHeader('Content-Type', 'application/json');
        response.end(text);
      },
      () => {
        response.statusCode = 404;
        response.end();
      },
    );
  });
}

/**
 * What the viewer finds with no URL (step 5), with each site's credits (data/credits/): the sites of data/processed/
 * (every folder with a site.json), and for each its runs (data/runs/<site-id>/),
 * its scenarios (data/scenarios/<site-id>/, ADR-012 section 2) and its aerial
 * photograph where experiment 018 prepared one. Served at /sites.json. The
 * scenarios and the runs are served read-only at /scenarios/ and /runs/; a
 * name that is not a plain file name is not served. Nothing of a site is
 * written here: the folders are listed.
 */
function siteFiles(): Plugin {
  return {
    name: 'datum-site-files',
    configureServer(server) {
      serveSiteFiles(server, '/scenarios', SCENARIOS);
      serveSiteFiles(server, '/runs', RUNS);
      server.middlewares.use('/sites.json', (_request, response) => {
        void (async () => {
          const sites = [];
          for (const name of (await readdir(PROCESSED)).sort()) {
            if (!NAME.test(name) || !(await isFile(resolve(PROCESSED, name, 'site.json')))) continue;
            const runs = [];
            for (const file of await jsonFilesIn(resolve(RUNS, name))) {
              const run = JSON.parse(await readFile(resolve(RUNS, name, file), 'utf8')) as { title?: string };
              runs.push({ file, title: run.title ?? file });
            }
            const scenarios = await jsonFilesIn(resolve(SCENARIOS, name));
            const creditsFile = resolve(CREDITS, `${name}.json`);
            const credits = (await isFile(creditsFile)) ? (JSON.parse(await readFile(creditsFile, 'utf8')) as { credits: unknown }).credits : [];
            let aerial: unknown = null;
            const aerialRecord = resolve(AERIAL, `${name}.json`);
            if (await isFile(aerialRecord)) {
              const record = JSON.parse(await readFile(aerialRecord, 'utf8')) as { image: string; box: unknown; attribution: string };
              if (NAME.test(record.image)) aerial = { image: `/aerial-018/${record.image}`, box: record.box, attribution: record.attribution };
            }
            sites.push({ siteId: name, runs, scenarios, credits, aerial });
          }
          response.setHeader('Content-Type', 'application/json');
          response.end(JSON.stringify({ sites }));
        })().catch((error: unknown) => {
          response.statusCode = 500;
          response.end(String(error));
        });
      });
    },
  };
}

export default defineConfig({
  // The dev server serves data/processed/ at its root, so the viewer fetches a
  // site package from /<site-id>/site.json. The folder is served where it is:
  // nothing is copied into the repository. The path is relative to this app.
  publicDir: '../../data/processed',
  plugins: [siteFiles()],
  build: {
    // A production build does not copy the site packages into dist/. They are
    // about 21 MB, they are not committed, and no build is published.
    copyPublicDir: false,
  },
});
