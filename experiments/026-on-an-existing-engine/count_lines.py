"""What step 7 session 1 wrote, in lines: the adapter and the viewer on the engine,
and of the viewer what was copied from the frozen viewer and what is new.

The rule is experiment 024's (count_lines.py): TypeScript and the page's HTML,
tests apart; a line is blank, a comment (it starts with `//`, `/*`, `*` or
`<!--`, or lies inside a `/* */` block) or code. A code line of a new file is
"copied" when it lies in a run of lines equal, after their indentation, to a
run of the file it was copied from (difflib's matching blocks); every other
code line is "new". The adapter is set beside experiment 025's page, which it
was made from, the same way. The driver's hooks in the viewer's main.ts
(`installTool`) are counted apart as checks. Writes results/lines.json.

Run from the repo root:
  uv run --project tools python -I experiments/026-on-an-existing-engine/count_lines.py
"""

from __future__ import annotations

import difflib
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent

PAIRS = [
    ("apps/viewer-giro3d/src/main.ts", "apps/viewer/src/main.ts"),
    ("apps/viewer-giro3d/src/flood.ts", "apps/viewer/src/flood.ts"),
    ("apps/viewer-giro3d/src/coupling.ts", "apps/viewer/src/coupling.ts"),
    ("apps/viewer-giro3d/src/pace.ts", "apps/viewer/src/pace.ts"),
    ("apps/viewer-giro3d/vite.config.ts", "apps/viewer/vite.config.ts"),
    ("apps/viewer-giro3d/index.html", "apps/viewer/index.html"),
    ("modules/giro3d/scene.ts", "experiments/025-extent/page/site.ts"),
    ("modules/giro3d/gpu.ts", "experiments/025-extent/page/flood.ts"),
    ("modules/giro3d/site.ts", None),
    ("modules/giro3d/pins.ts", None),
    ("modules/giro3d/index.ts", None),
]
TESTS = ["modules/giro3d/one-three.test.ts", "modules/giro3d/site.test.ts"]


def classify(lines: list[str]) -> list[str]:
    kinds, in_block = [], False
    for raw in lines:
        line = raw.strip()
        if in_block:
            kinds.append("comment")
            if "*/" in line:
                in_block = False
            continue
        if line == "":
            kinds.append("blank")
        elif line.startswith(("//", "*", "<!--")):
            kinds.append("comment")
        elif line.startswith("/*"):
            kinds.append("comment")
            in_block = "*/" not in line
        else:
            kinds.append("code")
    return kinds


def code_of(path: Path) -> list[str]:
    lines = path.read_text(encoding="utf-8").splitlines()
    return [line.strip() for line, kind in zip(lines, classify(lines)) if kind == "code"]


def count(path: Path) -> dict[str, int]:
    lines = path.read_text(encoding="utf-8").splitlines()
    kinds = classify(lines)
    out = {"lines": len(lines), "blank": kinds.count("blank"), "comment": kinds.count("comment"), "code": kinds.count("code")}
    if path.name == "main.ts" and "installTool" in path.read_text():
        text = lines
        start = next(i for i, l in enumerate(text) if l.startswith("function installTool"))
        end = next(i for i in range(start + 1, len(text)) if text[i] == "}")
        out["checks"] = sum(1 for k in kinds[start:end + 1] if k == "code")
    return out


def main() -> None:
    files = {}
    for new, source in PAIRS:
        entry = count(REPO / new)
        if source is not None:
            mine, theirs = code_of(REPO / new), code_of(REPO / source)
            matcher = difflib.SequenceMatcher(a=mine, b=theirs, autojunk=False)
            copied = sum(block.size for block in matcher.get_matching_blocks())
            entry.update({"from": source, "codeCopied": copied, "codeNew": len(mine) - copied, "sourceCode": len(theirs)})
        else:
            entry.update({"from": None, "codeCopied": 0, "codeNew": entry["code"]})
        files[new] = entry
    tests = {name: count(REPO / name) for name in TESTS}

    def total(prefix: str) -> dict[str, int]:
        keys = ["lines", "blank", "comment", "code", "codeCopied", "codeNew", "checks"]
        return {k: sum(v.get(k, 0) for n, v in files.items() if n.startswith(prefix)) for k in keys}

    result = {"rule": __doc__.split("\n\n")[1].replace("\n", " "), "files": files, "tests": tests,
              "viewer": total("apps/viewer-giro3d"), "adapter": total("modules/giro3d"),
              "frozenViewer": {"code": sum(len(code_of(p)) for p in (REPO / "apps/viewer/src").glob("*.ts"))}}
    (HERE / "results").mkdir(exist_ok=True)
    (HERE / "results" / "lines.json").write_text(json.dumps(result, indent=1) + "\n")
    for name, entry in files.items():
        print(f"{name:42} code {entry['code']:4} (copied {entry['codeCopied']:4}, new {entry['codeNew']:4})  comment {entry['comment']:4}  {'checks ' + str(entry['checks']) if 'checks' in entry else ''}  from {entry['from']}")
    print("viewer:", result["viewer"])
    print("adapter:", result["adapter"])
    print("tests:", {n: v["code"] for n, v in tests.items()}, "frozen viewer's src code:", result["frozenViewer"]["code"])


if __name__ == "__main__":
    main()
