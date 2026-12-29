"""The benchmark's three raw files into data/raw/benchmark-ea2d/ (experiment 014, task C.1).

The three files are named in the brief of step 3 session 5, so hard rule 13 is
met for them:

  Benchmarking_Model_Data.zip   copied from .lab/docs-012/data/, where experiment
                                012's probe left it; its SHA-256 is checked
                                against the probe's record; not fetched again.
  lisflood-fp-8.0/ea4.zip       from Zenodo record 4661888, whole (16.8 MB).
  lisflood-fp-8.0/ea5.zip       from the same record, whole (73.7 MB).

Each has its row in data/LICENSES.md. A file that is there is never overwritten;
a file that was written is made read-only. Every file's size and SHA-256 goes
into results/downloads.json. An archive's bytes are saved and hashed here and
are not opened: prepare.py reads them.

Run from the repo root (needs network for the two Zenodo files):
  uv run --project tools python -I experiments/014-benchmark/download.py
"""

from __future__ import annotations

import hashlib
import json
import shutil
import sys
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent.parent
RAW = REPO / "data" / "raw" / "benchmark-ea2d"
RESULTS = Path(__file__).resolve().parent / "results" / "downloads.json"
# A generic client name. No personal detail goes into a request.
USER_AGENT = "wadisim-download/0.1"

EA_SHA256 = "388c2789570e5975fe909033e34bedbe5d7bde5e6d7f9b7d7c1eaf04e58bc732"
FILES = [
    {
        "path": "Benchmarking_Model_Data.zip",
        "copyFrom": ".lab/docs-012/data/Benchmarking_Model_Data.zip",
        "url": "https://assets.publishing.service.gov.uk/media/6033a9bbd3bf7f72182e99ca/Benchmarking_Model_Data.zip",
        "sha256": EA_SHA256,
        "bytes": 52_456_734,
    },
    {
        "path": "lisflood-fp-8.0/ea4.zip",
        "url": "https://zenodo.org/api/records/4661888/files/ea4.zip/content",
        "mostBytes": 18_000_000,
    },
    {
        "path": "lisflood-fp-8.0/ea5.zip",
        "url": "https://zenodo.org/api/records/4661888/files/ea5.zip/content",
        "mostBytes": 76_000_000,
    },
]


def sha256_of(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def main() -> int:
    records = []
    for item in FILES:
        target = RAW / item["path"]
        record = {"path": f"data/raw/benchmark-ea2d/{item['path']}", "url": item["url"]}
        if target.exists():
            record["how"] = "already there, not overwritten"
        elif "copyFrom" in item:
            source = REPO / item["copyFrom"]
            found = sha256_of(source)
            if found != item["sha256"]:
                print(f"refused: {source} has SHA-256 {found}, the probe recorded {item['sha256']}")
                return 1
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source, target)
            record["how"] = f"copied from {item['copyFrom']}, SHA-256 checked first"
        else:
            target.parent.mkdir(parents=True, exist_ok=True)
            request = urllib.request.Request(item["url"], headers={"User-Agent": USER_AGENT})
            partial = target.with_suffix(target.suffix + ".part")
            with urllib.request.urlopen(request, timeout=300) as response:
                stated = response.headers.get("Content-Length")
                if stated is not None and int(stated) > item["mostBytes"]:
                    print(f"refused: {item['url']} states {stated} bytes, over the {item['mostBytes']} expected")
                    return 1
                taken = 0
                with partial.open("wb") as handle:
                    for block in iter(lambda: response.read(1 << 20), b""):
                        taken += len(block)
                        if taken > item["mostBytes"]:
                            partial.unlink()
                            print(f"refused: {item['url']} is over the {item['mostBytes']} bytes expected")
                            return 1
                        handle.write(block)
                record["status"] = response.status
            partial.rename(target)
            record["how"] = "fetched whole"
            record["fetchedAt"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
        target.chmod(0o444)
        record["bytes"] = target.stat().st_size
        record["sha256"] = sha256_of(target)
        if "sha256" in item and record["sha256"] != item["sha256"]:
            print(f"refused: {target} has SHA-256 {record['sha256']}, expected {item['sha256']}")
            return 1
        print(f"{record['path']}: {record['bytes']} bytes, {record['sha256']} ({record['how']})")
        records.append(record)
    RESULTS.parent.mkdir(parents=True, exist_ok=True)
    previous = json.loads(RESULTS.read_text()) if RESULTS.exists() else {"files": []}
    kept = {entry["path"]: entry for entry in previous["files"]}
    for record in records:
        # A file that was already there keeps the record of how it first came.
        if record["how"].startswith("already") and record["path"] in kept and kept[record["path"]]["sha256"] == record["sha256"]:
            continue
        kept[record["path"]] = record
    RESULTS.write_text(json.dumps({"what": "experiment 014, task C.1: the benchmark's raw files", "files": list(kept.values())}, indent=1) + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
