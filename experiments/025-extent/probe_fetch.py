"""One request of experiment 025 (a test of extent), saved with its record.

Every request of the experiment goes through this script, so it has one log
and its allowance is kept by a program. It is experiment 024's probe_fetch.py
with two kinds:

- document: the documents of Giro3D and three.js, 25 MB in all (hard rule 13),
  into .lab/docs-025/ (git-ignored).
- source: small probes of the second site's own three sources over the larger
  box (the Cadastre's feeds, the terrain sheet's header), into
  .scratch/probe-025/ (git-ignored). They count toward the brief's 300 MB of
  downloads with what the site's download script fetches; the allowance here
  is 25 MB.

For each request the log experiments/025-extent/results/requests.jsonl
gets one line: the kind, the URL, the time in UTC, the HTTP status, the content
type, the byte count and the SHA-256 of the body. A request that would pass its
allowance is refused before its body is read when the server states a length,
and cut off with an error when it does not.

Run from the repo root:
  uv run --project tools python -I experiments/025-extent/probe_fetch.py \
      KIND URL OUT [--range FIRST-LAST] [--header 'Name: value'] [--first BYTES]

KIND is `document` or `source`. OUT is a path relative to the kind's folder. An existing file is not overwritten.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent.parent
MB = 1000 * 1000
FOLDERS = {
    "document": REPO / ".lab" / "docs-025",
    "source": REPO / ".scratch" / "probe-025",
}
BUDGETS = {
    "document": 25 * MB,
    "source": 25 * MB,
}
LOG = Path(__file__).resolve().parent / "results" / "requests.jsonl"
# A generic client name. No personal detail goes into a request.
USER_AGENT = "wadisim-probe/0.4"


def spent(kind: str) -> int:
    if not LOG.exists():
        return 0
    records = [json.loads(line) for line in LOG.read_text().splitlines() if line.strip()]
    return sum(record["bytes"] for record in records if record["kind"] == kind)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("kind", choices=sorted(FOLDERS))
    parser.add_argument("url")
    parser.add_argument("out")
    parser.add_argument("--data", help="request body; makes the request a POST")
    parser.add_argument("--range", dest="byte_range", help="FIRST-LAST, an HTTP byte range")
    parser.add_argument("--header", action="append", default=[], help="'Name: value'")
    parser.add_argument("--timeout", type=float, default=120)
    parser.add_argument("--first", type=int, help="read only this many bytes of the body, then close")
    parser.add_argument("--head", action="store_true", help="a HEAD request: the headers only, saved as JSON")
    args = parser.parse_args()

    folder = FOLDERS[args.kind]
    budget = BUDGETS[args.kind]
    out = (folder / args.out).resolve()
    if folder.resolve() not in out.parents:
        raise SystemExit(f"{args.out} is outside {folder}")
    if out.exists():
        raise SystemExit(f"{out} exists; a response is not overwritten")
    out.parent.mkdir(parents=True, exist_ok=True)

    already = spent(args.kind)
    left = budget - already
    if left <= 0:
        raise SystemExit(f"the allowance of {budget} bytes for {args.kind} is spent ({already})")

    headers = {"User-Agent": USER_AGENT}
    if args.byte_range:
        headers["Range"] = f"bytes={args.byte_range}"
    for header in args.header:
        name, _, value = header.partition(":")
        headers[name.strip()] = value.strip()
    body = args.data.encode("utf-8") if args.data is not None else None
    method = "HEAD" if args.head else ("POST" if body else "GET")
    request = urllib.request.Request(args.url, data=body, headers=headers, method=method)

    when = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    try:
        response = urllib.request.urlopen(request, timeout=args.timeout)  # noqa: S310
    except urllib.error.HTTPError as error:
        response = error  # an error response is a result too

    with response:
        status = response.status
        content_type = response.headers.get("Content-Type")
        stated = response.headers.get("Content-Length")
        if stated is not None and int(stated) > left:
            raise SystemExit(f"refused: the server states {stated} bytes and {args.kind} has {left} bytes left")
        digest = hashlib.sha256()
        count = 0
        if args.head:
            out.write_text(json.dumps(dict(response.headers.items()), indent=1) + "\n")
        with (open(os.devnull, "wb") if args.head else out.open("wb")) as file:
            while True:
                if args.first is not None and count >= args.first:
                    break
                block = b"" if args.head else response.read(1 << 16 if args.first is None else min(1 << 16, args.first - count))
                if not block:
                    break
                count += len(block)
                if count > left:
                    file.close()
                    out.unlink()
                    raise SystemExit(f"cut off: the response passed the {left} bytes left of {args.kind}")
                digest.update(block)
                file.write(block)
        final_url = response.url

    record = {
        "kind": args.kind,
        "time": when,
        "method": method,
        "url": args.url,
        "finalUrl": final_url,
        "data": args.data,
        "range": args.byte_range,
        "status": status,
        "contentType": content_type,
        "bytes": count,
        "partial": args.first is not None,
        "sha256": digest.hexdigest(),
        "file": str(out.relative_to(folder)),
    }
    LOG.parent.mkdir(parents=True, exist_ok=True)
    with LOG.open("a") as log:
        log.write(json.dumps(record) + "\n")
    print(f"{status} {count} bytes {content_type} -> {record['file']}   ({args.kind} total {already + count} of {budget})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
