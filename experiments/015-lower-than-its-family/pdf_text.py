"""Experiment 015 (as experiment 012's): the text of the probe's PDFs, page by page, for searching.

The paper of LISFLOOD-FP 8.0 and the user manual inside its source archive
are PDFs under .lab/docs-015/. This writes each page's text to
.scratch/probe-015/text/NAME/page-NNN.txt. It needs pypdf, which is not a
dependency of the lab: it is taken for this probe only, as in experiment 010.

Run from the repo root:
  uv run --project tools --with pypdf==6.1.1 python -I experiments/015-lower-than-its-family/pdf_text.py
"""

from pathlib import Path

from pypdf import PdfReader

REPO = Path(__file__).resolve().parents[2]
DOCS = REPO / ".lab" / "docs-015"
OUT = REPO / ".scratch" / "probe-015" / "text"

for pdf in sorted(DOCS.rglob("*.pdf")):
    reader = PdfReader(pdf)
    folder = OUT / pdf.stem.replace(" ", "_")
    folder.mkdir(parents=True, exist_ok=True)
    empty = 0
    for number, page in enumerate(reader.pages, start=1):
        text = page.extract_text() or ""
        if not text.strip():
            empty += 1
        (folder / f"page-{number:03d}.txt").write_text(text)
    print(f"{pdf.name}: {len(reader.pages)} pages, {empty} with no text; metadata {dict(reader.metadata or {})}")
