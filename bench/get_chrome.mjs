// Fetches the pinned Chrome for Testing into .lab/chrome-for-testing/<version>/,
// inside the lab folder and git-ignored (ADR-006 amendment 2).
//
// The version, the download address, the size and the SHA-256 of the download are
// in bench/chrome-for-testing.json, which is tracked. This script downloads the
// archive, checks its size and checksum against that file, and unpacks it. It needs
// no package: Node's fetch and crypto, and macOS's own `ditto` to unpack.
//
// Run from the repo root:
//   node bench/get_chrome.mjs            download, verify, unpack (does nothing if already there)
//   node bench/get_chrome.mjs --record   also write the checksum into the tracked file,
//                                        when the file has none yet (first download of a version)
//   node bench/get_chrome.mjs --path     print the path of the executable

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..');
const PIN_FILE = resolve(HERE, 'chrome-for-testing.json');
const ALLOWED_HOST = 'storage.googleapis.com';
const ALLOWED_PATH = '/chrome-for-testing-public/';

export function readPin() {
  return JSON.parse(readFileSync(PIN_FILE, 'utf8'));
}

/** The folder of the pinned version, inside the lab. */
export function chromeFolder(pin = readPin()) {
  return resolve(REPO, '.lab', 'chrome-for-testing', pin.version);
}

/** The executable of the pinned Chrome for Testing. */
export function chromeForTestingPath(pin = readPin()) {
  return resolve(chromeFolder(pin), pin.executable);
}

function sha256Of(file) {
  const hash = createHash('sha256');
  hash.update(readFileSync(file));
  return hash.digest('hex');
}

async function main() {
  const args = process.argv.slice(2);
  const pin = readPin();
  const folder = chromeFolder(pin);
  const executable = chromeForTestingPath(pin);

  if (args.includes('--path')) {
    console.log(executable);
    return;
  }
  if (existsSync(executable)) {
    console.log(`Chrome for Testing ${pin.version} is already at ${executable.slice(REPO.length + 1)}`);
    return;
  }

  const url = new URL(pin.url);
  if (url.protocol !== 'https:' || url.hostname !== ALLOWED_HOST || !url.pathname.startsWith(ALLOWED_PATH)) {
    throw new Error(`the download address must be on https://${ALLOWED_HOST}${ALLOWED_PATH}, and is ${pin.url}`);
  }
  if (process.platform !== 'darwin' || process.arch !== 'arm64' || pin.platform !== 'mac-arm64') {
    throw new Error(`the pin is for ${pin.platform}; this machine is ${process.platform}-${process.arch}`);
  }

  // The archive goes into its own new, empty folder.
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  const archive = resolve(folder, 'download.zip');
  console.log(`downloading ${pin.url}`);
  const response = await fetch(pin.url);
  if (!response.ok || !response.body) throw new Error(`download failed: HTTP ${response.status}`);
  await pipeline(Readable.fromWeb(response.body), createWriteStream(archive));

  const bytes = statSync(archive).size;
  const sha256 = sha256Of(archive);
  console.log(`downloaded ${bytes} bytes, sha256 ${sha256}`);
  if (bytes !== pin.bytes) {
    rmSync(folder, { recursive: true, force: true });
    throw new Error(`the download is ${bytes} bytes, and the pin says ${pin.bytes}`);
  }
  if (pin.sha256 === null) {
    if (!args.includes('--record')) {
      rmSync(folder, { recursive: true, force: true });
      throw new Error('the pin has no checksum yet; run again with --record to write it into bench/chrome-for-testing.json');
    }
    const text = readFileSync(PIN_FILE, 'utf8').replace('"sha256": null', `"sha256": "${sha256}"`);
    writeFileSync(PIN_FILE, text);
    console.log('checksum recorded in bench/chrome-for-testing.json');
  } else if (sha256 !== pin.sha256) {
    rmSync(folder, { recursive: true, force: true });
    throw new Error(`checksum mismatch: the download is ${sha256}, and the pin says ${pin.sha256}`);
  }

  // Unpack into a temporary folder beside it, then move into place.
  const unpacked = resolve(folder, 'unpacking');
  mkdirSync(unpacked);
  execFileSync('/usr/bin/ditto', ['-x', '-k', archive, unpacked]);
  for (const entry of ['chrome-mac-arm64']) renameSync(resolve(unpacked, entry), resolve(folder, entry));
  rmSync(unpacked, { recursive: true, force: true });
  rmSync(archive);
  if (!existsSync(executable)) throw new Error(`unpacked, but ${executable} is not there`);
  console.log(`Chrome for Testing ${pin.version} is at ${executable.slice(REPO.length + 1)}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
