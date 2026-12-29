"""Hard rule 14 on this session's code: is any value of a site written in the
adapter (modules/giro3d) or the viewer on the engine (apps/viewer-giro3d)?

Experiment 007's search (experiments/007-second-site/rule14_search.py), its
terms and its rules reused as they are, over the two new folders, for the three
packages on disk: the two of 007, and the event domain with terms written here
the same way (its box, its counts, its grid, its run's inflow). Tests are
counted apart, as in 007; the viewer's default site id is the one exception the
rule allows. Writes results/rule14.json and prints the hits in code.

Run from the repo root:
  uv run --project tools python -I experiments/026-on-an-existing-engine/rule14_search.py
"""

from __future__ import annotations

import importlib.util
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent
spec = importlib.util.spec_from_file_location("search007", REPO / "experiments/007-second-site/rule14_search.py")
search007 = importlib.util.module_from_spec(spec)
spec.loader.exec_module(search007)

FOLDERS = ("modules/giro3d", "apps/viewer-giro3d")
SITES = ("valkenburg-pilot", "paiporta-pilot", "paiporta-domain")
BY_HAND = {
    **search007.BY_HAND,
    "paiporta-domain": {
        "site id": ["paiporta"],
        "source field names and identities": search007.BY_HAND["paiporta-pilot"]["source field names and identities"],
        "CRS and datum codes": ["25830", "UTM", "ETRS89", "EGM08"],
        "coordinates and box": ["717000", "723000", "4365500", "4369500", "720000", "4367500", "4368547", "4368577"],
        "feature counts and grid": ["8972", "36231", "36029", "5816", "14788", "6000", "4000", "1200", "960000", "10750"],
        "mask and terrain constants": search007.BY_HAND["paiporta-pilot"]["mask and terrain constants"],
    },
}


def main() -> None:
    files = [path for folder in FOLDERS for path in sorted((REPO / folder).rglob("*"))
             if path.is_file() and "dist" not in path.parts and path.suffix in {".ts", ".html", ".json", ".js"}]
    texts = {path: path.read_text(encoding="utf-8").splitlines() for path in files}
    result: dict = {"folders": FOLDERS, "files": [str(p.relative_to(REPO)) for p in files], "sites": {}}
    for site in SITES:
        groups: dict[str, list[str]] = {}
        for source in (search007.from_manifest(site), BY_HAND[site]):
            for group, terms in source.items():
                groups.setdefault(group, []).extend(term for term in terms if term not in groups.get(group, []))
        report = {}
        for group, terms in groups.items():
            hits, in_tests = [], 0
            for term in terms:
                mode = "quoted" if term in search007.ORDINARY else "anywhere"
                regex = search007.pattern(term, mode)
                for path, lines in texts.items():
                    for number, line in enumerate(lines, start=1):
                        if regex.search(line):
                            if search007.is_test(path):
                                in_tests += 1
                            else:
                                hits.append({"term": term, "where": f"{path.relative_to(REPO)}:{number}", "line": line.strip()[:160]})
            report[group] = {"terms": terms, "inCode": hits, "inTests": in_tests}
        result["sites"][site] = report
    (HERE / "results").mkdir(exist_ok=True)
    (HERE / "results" / "rule14.json").write_text(json.dumps(result, indent=1, ensure_ascii=False) + "\n")
    print(f"{len(files)} files")
    for site, report in result["sites"].items():
        for group, entry in report.items():
            for hit in entry["inCode"]:
                print(f"{site} / {group}: {hit['term']!r} at {hit['where']}: {hit['line']}")


if __name__ == "__main__":
    main()
