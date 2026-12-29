"""Experiment 015 (as experiment 012's): a few small members of a large ZIP on Zenodo, without the ZIP.

The probe may not take a whole archive when a look at its form is enough. The
end of the archive (fetched with probe_fetch.py --range) holds its directory;
this reads the directory, fetches each asked member by its own byte range
through probe_fetch.py, so that every request is logged and counted, and
inflates it beside the range.

Run from the repo root:
  uv run --project tools python -I experiments/015-lower-than-its-family/zip_members.py \
      URL TOTAL_BYTES TAIL_FILE OUT_FOLDER MEMBER [MEMBER ...]

TAIL_FILE and OUT_FOLDER are relative to .lab/docs-015/. With no MEMBER it
lists the directory.
"""

from __future__ import annotations

import struct
import subprocess
import sys
import zlib
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
DOCS = REPO / ".lab" / "docs-015"
FETCH = Path(__file__).resolve().parent / "probe_fetch.py"

url, total, tail_name, out_name, *members = sys.argv[1:]
total = int(total)
tail = (DOCS / tail_name).read_bytes()
end = tail.rfind(b"PK\x05\x06")
count, size, offset = struct.unpack("<HII", tail[end + 10 : end + 20])
at = offset - (total - len(tail))
if at < 0:
    raise SystemExit("the tail does not hold the whole directory")
directory = {}
for _ in range(count):
    if tail[at : at + 4] != b"PK\x01\x02":
        raise SystemExit("not a directory entry")
    method = struct.unpack("<H", tail[at + 10 : at + 12])[0]
    packed, unpacked, name_len, extra_len, comment_len = struct.unpack("<IIHHH", tail[at + 20 : at + 34])
    local = struct.unpack("<I", tail[at + 42 : at + 46])[0]
    name = tail[at + 46 : at + 46 + name_len].decode()
    directory[name] = (local, packed, unpacked, method)
    at += 46 + name_len + extra_len + comment_len

if not members:
    for name, (local, packed, unpacked, method) in sorted(directory.items()):
        print(f"{unpacked:>10} {packed:>10} {name}")
    raise SystemExit(0)

for name in members:
    local, packed, unpacked, method = directory[name]
    # The local header: 30 bytes, the name, and an extra field whose length it states itself.
    last = min(total - 1, local + 30 + len(name) + 256 + packed)
    part = Path(out_name) / (name.replace("/", "__") + ".range")
    subprocess.run([sys.executable, "-I", str(FETCH), url, str(part), "--range", f"{local}-{last}"], check=True)
    raw = (DOCS / part).read_bytes()
    if raw[:4] != b"PK\x03\x04":
        raise SystemExit(f"{name}: not a local header")
    name_len, extra_len = struct.unpack("<HH", raw[26:30])
    body = raw[30 + name_len + extra_len : 30 + name_len + extra_len + packed]
    data = body if method == 0 else zlib.decompress(body, -15)
    if len(data) != unpacked:
        raise SystemExit(f"{name}: {len(data)} bytes where the directory says {unpacked}")
    (DOCS / out_name / name.replace("/", "__")).write_bytes(data)
    print(f"{name}: {unpacked} bytes")
