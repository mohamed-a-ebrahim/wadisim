"""Fetching raw inputs into data/raw/: what every site's download script shares.

It names no site. A site's own download script (tools/sites/<site-id>/download.py)
says what to fetch and where it goes.

data/raw/ is read-only once downloaded: an existing file is never overwritten, and
new files are made read-only.
"""

from __future__ import annotations

import hashlib
import json
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent

# The client name every request carries. It holds no personal detail.
USER_AGENT = "site-package-pipeline/0.1"


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def http(url: str, method: str = "GET", data: bytes | None = None, timeout: int = 120,
         headers: dict | None = None):
    """One request, retried with a doubling delay while the server is busy."""
    request = urllib.request.Request(
        url, data=data, method=method, headers={"User-Agent": USER_AGENT, **(headers or {})}
    )
    delay = 5.0
    for attempt in range(6):
        try:
            with urllib.request.urlopen(request, timeout=timeout) as response:
                return dict(response.headers.items()), response.read()
        except urllib.error.HTTPError as error:
            if error.code not in (429, 502, 503, 504) or attempt == 5:
                raise
            time.sleep(delay)
            delay *= 2
    raise RuntimeError("unreachable")


def header(headers: dict, name: str) -> str | None:
    for key, value in headers.items():
        if key.lower() == name.lower():
            return value
    return None


def save_raw(path: Path, content: bytes) -> None:
    if path.exists():
        raise SystemExit(f"{path} exists; data/raw/ is read-only once downloaded")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(content)
    path.chmod(0o444)


def fetch_file(url: str, path: Path) -> dict:
    """Download one published file unchanged. Skip it if it is already there."""
    if path.exists():
        print(f"  kept   {path.relative_to(REPO)}")
        return {"path": str(path.relative_to(REPO)), "url": url, "status": "kept",
                "bytes": path.stat().st_size, "sha256": sha256_file(path)}
    headers, content = http(url)
    save_raw(path, content)
    print(f"  saved  {path.relative_to(REPO)}  {len(content)} bytes")
    return {
        "path": str(path.relative_to(REPO)), "url": url, "status": "downloaded",
        "bytes": len(content), "sha256": hashlib.sha256(content).hexdigest(),
        "etag": header(headers, "ETag"), "last_modified": header(headers, "Last-Modified"),
        "date": header(headers, "Date"),
    }


def fetch_overpass(endpoint: str, key: str, bbox: tuple[float, float, float, float], path: Path) -> dict:
    """The ways tagged `key` inside `bbox` (south, west, north, east, in degrees),
    saved byte for byte with the request that gave them."""
    south, west, north, east = bbox
    query = f'[out:json][timeout:60];way["{key}"]({south},{west},{north},{east});out geom;'
    if path.exists():
        print(f"  kept   {path.relative_to(REPO)}")
        content = path.read_bytes()
        status, headers = "kept", {}
    else:
        headers, content = http(
            endpoint, method="POST",
            data=urllib.parse.urlencode({"data": query}).encode(),
        )
        parsed = json.loads(content)
        assert "elements" in parsed and "remark" not in parsed, parsed.get("remark")
        save_raw(path, content)
        status = "downloaded"
        print(f"  saved  {path.relative_to(REPO)}  {len(content)} bytes")
    parsed = json.loads(content)
    return {
        "path": str(path.relative_to(REPO)), "endpoint": endpoint,
        "query": query, "status": status, "bytes": len(content),
        "sha256": hashlib.sha256(content).hexdigest(),
        "osm_base": parsed["osm3s"]["timestamp_osm_base"],
        "generator": parsed.get("generator"), "copyright": parsed["osm3s"].get("copyright"),
        "ways": sum(1 for element in parsed["elements"] if element["type"] == "way"),
        "date": header(headers, "Date"),
    }
