"""From a clean clone to a site with a flood: one command.

It takes the site whose sources are open to everyone and small (about 12 MB),
`valkenburg-pilot`, through the steps a person would otherwise run by hand:

  1. fetch its raw data into data/raw/ (a file that is there is kept);
  2. build its site package into data/processed/;
  3. check the package against the format's contract;
  4. write its scenario, three barriers between buildings, into data/scenarios/.

Step 4 is here because a scenario names the package it was written against and
is refused on any other (docs/adr/012-scenario.md, section 2), and
OpenStreetMap, one of the package's inputs, changes every day. Each barrier
stands on the ground between two buildings, so what it needs unchanged is the
terrain and the buildings: those inputs are compared, by their SHA-256, with
the ones it was placed on. If one differs, the scenario is not written, and the
site opens with its flood alone.

Run from the repo root:
  uv run --project tools python tools/demo.py
"""

from __future__ import annotations

import hashlib
import json
import os
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
SITE = "valkenburg-pilot"
TEMPLATE = REPO / "tools" / "sites" / SITE / "street-barriers.json"
PACKAGE = REPO / "data" / "processed" / SITE
SCENARIO = REPO / "data" / "scenarios" / SITE / "street-barriers.json"

# The terrain window and the building tiles the barriers were placed on
# (data/LICENSES.md, rows 1 to 5).
PLACED_ON = {
    "data/raw/ahn4/ahn4_dtm_05m_M_69BN2_window_185800_319000_186800_320000.tif":
        "f653cdae9e96969a991f9ba181d10c06ae6ba291f9136d1ddf0766681db819b9",
    "data/raw/3dbag/v20250903/9-688-48.city.json.gz":
        "1883c0a870ce67cf68431671d39428f1cd5c1e784b5d74174dd2b5077ae71da7",
    "data/raw/3dbag/v20250903/9-688-52.city.json.gz":
        "25b5f739b11ee093445dbb561d39fe9028fc2314e4925e266519afacf090977d",
    "data/raw/3dbag/v20250903/9-692-48.city.json.gz":
        "51505d8e027a974dfcda435cf5a8a5a100318bd784861220a4328ab1a3987417",
    "data/raw/3dbag/v20250903/9-692-52.city.json.gz":
        "2b0d4da6fbc4f45209648054c8fa5940ccdd200b15819aaf66c52c4f837d1411",
}


def step(what: str, *command: str) -> None:
    print(f"\n{what}", flush=True)
    # The steps print their whole record; it is shown only when one fails.
    result = subprocess.run([sys.executable, *command], cwd=REPO, text=True, encoding="utf-8",
                            errors="replace", env={**os.environ, "PYTHONIOENCODING": "utf-8"},
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    if result.returncode != 0:
        print(result.stdout[-4000:])
        sys.exit(f"stopped: {command[0]} ended with exit code {result.returncode}. "
                 "Nothing that was downloaded is lost; run this command again to go on.")
    print("  done")


def write_scenario() -> None:
    print("\n4 of 4  The scenario: three barriers between buildings")
    inputs = json.loads((PACKAGE / "site.json").read_text(encoding="utf-8"))["provenance"]["inputs"]
    have = {entry["path"]: entry["sha256"] for entry in inputs}
    changed = [path for path, digest in PLACED_ON.items() if have.get(path) != digest]
    if changed:
        SCENARIO.unlink(missing_ok=True)
        print("  not written: the terrain or the buildings are not the ones the barriers were placed on:")
        for path in changed:
            print(f"    {path}")
        return
    # The checksum of a package's inputs, as modules/io-site/scenario.ts computes it.
    text = "".join(f"{entry['sha256']}  {entry['path']}\n" for entry in inputs)
    template = json.loads(TEMPLATE.read_text(encoding="utf-8"))
    scenario = {"scenarioVersion": template.pop("scenarioVersion"),
                "scenario": template.pop("scenario"),
                "comment": template.pop("comment"),
                "package": {"siteId": SITE, "inputsSha256": hashlib.sha256(text.encode("utf-8")).hexdigest()},
                **template}
    SCENARIO.parent.mkdir(parents=True, exist_ok=True)
    SCENARIO.write_text(json.dumps(scenario, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"  written to {SCENARIO.relative_to(REPO)}")


def main() -> None:
    step("1 of 4  Fetching the raw data (about 12 MB, from four public services)",
         f"tools/sites/{SITE}/download.py")
    step("2 of 4  Building the site package", "tools/build_site.py", SITE)
    step("3 of 4  Checking the package", "tools/check_site.py", f"data/processed/{SITE}")
    write_scenario()
    print("\nReady. Start the viewer with:  npm run dev\nThen open:  http://localhost:5180")


if __name__ == "__main__":
    main()
