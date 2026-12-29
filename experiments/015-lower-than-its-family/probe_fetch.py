"""One request of the benchmark probe (experiment 015, task A), saved with its record.

Every request of the probe goes through this script, so the probe has one log
and its allowance is kept by a program. It is experiment 014's probe_fetch.py
with one folder and one allowance (the brief of step 3 session 6, task A):
25 MB in all, into .lab/docs-015/ (git-ignored). Never into data/raw/: a probe
is not a download.

For each request the log experiments/015-lower-than-its-family/results/requests.jsonl
gets one line: the URL, the time in UTC, the HTTP status, the content type, the
byte count and the SHA-256 of the body. A request that would pass the allowance
is refused before its body is read, when the server states a length, and cut
off with an error when it does not.

Run from the repo root:
  uv run --project tools python -I experiments/015-lower-than-its-family/probe_fetch.py \
      URL OUT [--range FIRST-LAST] [--header 'Name: value'] [--first BYTES]

OUT is a path relative to .lab/docs-015/. An existing file is not overwritten.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent.parent
FOLDERS = {"document": REPO / ".lab" / "docs-015"}
BUDGETS = {"document": 25 * 1000 * 1000}
LOG = Path(__file__).resolve().parent / "results" / "requests.jsonl"
# A generic client name. No personal detail goes into a request.
USER_AGENT = "wadisim-probe/0.5"


def spent(kind: str) -> int:
    if not LOG.exists():
        return 0
    records = [json.loads(line) for line in LOG.read_text().splitlines() if line.strip()]
    return sum(record["bytes"] for record in records if record["kind"] == kind)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("url")
    parser.add_argument("out")
    parser.add_argument("--data", help="request body; makes the request a POST")
    parser.add_argument("--range", dest="byte_range", help="FIRST-LAST, an HTTP byte range")
    parser.add_argument("--header", action="append", default=[], help="'Name: value'")
    parser.add_argument("--timeout", type=float, default=120)
    parser.add_argument("--first", type=int, help="read only this many bytes of the body, then close: a look at a response too large to take")
    args = parser.parse_args()
    args.kind = "document"

    PROBE = FOLDERS[args.kind]
    BUDGET_BYTES = BUDGETS[args.kind]
    out = (PROBE / args.out).resolve()
    if PROBE.resolve() not in out.parents:
        raise SystemExit(f"{args.out} is outside {PROBE}")
    if out.exists():
        raise SystemExit(f"{out} exists; the probe does not overwrite a response")
    out.parent.mkdir(parents=True, exist_ok=True)

    already = spent(args.kind)
    left = BUDGET_BYTES - already
    if left <= 0:
        raise SystemExit(f"the probe budget of {BUDGET_BYTES} bytes is spent ({already})")

    headers = {"User-Agent": USER_AGENT}
    if args.byte_range:
        headers["Range"] = f"bytes={args.byte_range}"
    for header in args.header:
        name, _, value = header.partition(":")
        headers[name.strip()] = value.strip()
    body = args.data.encode("utf-8") if args.data is not None else None
    request = urllib.request.Request(args.url, data=body, headers=headers, method="POST" if body else "GET")

    when = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    try:
        response = urllib.request.urlopen(request, timeout=args.timeout)  # noqa: S310
    except urllib.error.HTTPError as error:
        response = error  # an error response is a result of the probe too

    with response:
        status = response.status
        content_type = response.headers.get("Content-Type")
        stated = response.headers.get("Content-Length")
        if stated is not None and int(stated) > left:
            raise SystemExit(
                f"refused: the server states {stated} bytes and the probe has {left} bytes left of its budget"
            )
        digest = hashlib.sha256()
        count = 0
        with out.open("wb") as file:
            while True:
                if args.first is not None and count >= args.first:
                    break
                block = response.read(1 << 16 if args.first is None else min(1 << 16, args.first - count))
                if not block:
                    break
                count += len(block)
                if count > left:
                    file.close()
                    out.unlink()
                    raise SystemExit(f"cut off: the response passed the {left} bytes left of the probe budget")
                digest.update(block)
                file.write(block)
        final_url = response.url

    record = {
        "kind": args.kind,
        "time": when,
        "method": "POST" if body else "GET",
        "url": args.url,
        "finalUrl": final_url,
        "data": args.data,
        "range": args.byte_range,
        "status": status,
        "contentType": content_type,
        "bytes": count,
        # True: only the first bytes were read, and the hash is of those bytes.
        "partial": args.first is not None,
        "sha256": digest.hexdigest(),
        "file": str(out.relative_to(PROBE)),
    }
    LOG.parent.mkdir(parents=True, exist_ok=True)
    with LOG.open("a") as log:
        log.write(json.dumps(record) + "\n")
    print(f"{status} {count} bytes {content_type} -> {record['file']}   ({args.kind} total {already + count} of {BUDGET_BYTES})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
