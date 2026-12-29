"""Build a site package from data/raw/ into data/processed/<site-id>/.

This script names no site and no source. Everything that reads one site's
sources lives in tools/sites/<site-id>/. This script loads that folder's
pipeline.py, asks it for a Package, and has tools/package.py write it as site
package version 1 (docs/adr/008-site-package-version-1.md).

Run from the repo root:
  uv run --project tools python tools/build_site.py SITE_ID
Options:
  --out DIR   write the package into DIR/<site-id>/ instead of data/processed/
"""

from __future__ import annotations

import argparse
import importlib
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))  # tools/, also when Python is run with -I

import package  # noqa: E402

REPO = Path(__file__).resolve().parent.parent
PROCESSED = REPO / "data" / "processed"
SITES = Path(__file__).resolve().parent / "sites"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("site", help="the site id, for example the folder name under data/processed/")
    parser.add_argument("--out", type=Path, default=PROCESSED, help="directory that receives <site-id>/")
    args = parser.parse_args()
    if not re.fullmatch(r"[a-z0-9]+(-[a-z0-9]+)*", args.site):
        sys.exit("a site id is lower-case words joined by hyphens")
    out_root = args.out.resolve()
    if REPO not in out_root.parents and out_root != REPO:
        sys.exit("the output directory must be inside the lab folder")
    folder = SITES / args.site
    if not (folder / "pipeline.py").is_file():
        sys.exit(f"no pipeline for site {args.site!r}: tools/sites/{args.site}/pipeline.py does not exist")
    # The site's folder comes first on the path, so its pipeline finds its own
    # files beside it; the shared modules of tools/ stay importable after it.
    sys.path.insert(0, str(folder))
    site = importlib.import_module("pipeline")

    built = site.build()
    if built.site_id != args.site:
        sys.exit(f"the pipeline returned site {built.site_id!r}")
    out = out_root / built.site_id
    checksums = package.write(built, out)
    print(f"site package written to {out.relative_to(REPO)}")
    for name, digest in checksums.items():
        print(f"  {digest}  {(out / name).stat().st_size:>10}  {name}")


if __name__ == "__main__":
    main()
