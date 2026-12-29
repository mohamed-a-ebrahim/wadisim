"""Experiment 028: the frames capture.mjs kept, made into the files of
docs/pictures/public/, each with its caption drawn on it: the site, the run, the
simulated moment, the clip's speed, and the credits its data asks for.

  uv run --project tools python experiments/028-opening/captions.py town
  uv run --project tools python experiments/028-opening/captions.py pair
  uv run --project tools python experiments/028-opening/captions.py page

The frames are what the viewer drew: they are scaled, cropped and put side by
side, and nothing in them is retouched.
"""

import json
import sys
from pathlib import Path

import matplotlib
from PIL import Image, ImageDraw, ImageFont

REPO = Path(__file__).resolve().parents[2]
KEPT = REPO / ".scratch" / "028" / "capture"
OUT = REPO / "docs" / "pictures" / "public"
FONTS = Path(matplotlib.get_data_path()) / "fonts" / "ttf"
SPEED = 450  # times real time, in both clips
WHERE = "Valkenburg aan de Geul, NL. Illustrative run, 50 m³/s: not a past flood, not a forecast."
CREDITS = "Buildings © 3DBAG by tudelft3d and 3DGI (CC BY 4.0). Roads © OpenStreetMap contributors (ODbL). Terrain: AHN4, Rijkswaterstaat (CC0)."
INK, PAPER, MUTED = (227, 233, 239), (16, 20, 26), (160, 174, 190)


def font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(str(FONTS / ("DejaVuSans-Bold.ttf" if bold else "DejaVuSans.ttf")), size)


def captioned(picture: Image.Image, title: str, right: str) -> Image.Image:
    """The picture with a band under it: title and moment, then place and credits."""
    band = 58
    out = Image.new("RGB", (picture.width, picture.height + band), PAPER)
    out.paste(picture, (0, 0))
    draw = ImageDraw.Draw(out)
    y = picture.height
    draw.text((10, y + 6), title, font=font(13, True), fill=INK)
    draw.text((picture.width - 10, y + 6), right, font=font(13, True), fill=INK, anchor="ra")
    draw.text((10, y + 25), WHERE, font=font(11), fill=MUTED)
    draw.text((10, y + 40), CREDITS, font=font(10), fill=MUTED)
    return out


def label(picture: Image.Image, text: str) -> None:
    draw = ImageDraw.Draw(picture)
    box = draw.textbbox((10, 8), text, font=font(13, True))
    draw.rectangle((box[0] - 6, box[1] - 4, box[2] + 6, box[3] + 4), fill=PAPER)
    draw.text((10, 8), text, font=font(13, True), fill=INK)


def minutes(seconds: float) -> str:
    return f"{int(seconds) // 60:02d} min {int(seconds) % 60:02d} s"


def save_clip(frames: list[Image.Image], name: str, every_seconds: float) -> None:
    durations = [round(every_seconds * 1000 / SPEED)] * len(frames)
    durations[-1] = 2000
    path = OUT / name
    frames[0].save(path, save_all=True, append_images=frames[1:], duration=durations, loop=0, quality=62, method=6)
    print(f"  {path.relative_to(REPO)}: {frames[0].size}, {len(frames)} frames, {path.stat().st_size / 1e6:.2f} MB")


def moments(kind: str):
    """The kept record of a clip, and each moment's number and words."""
    record = json.loads((KEPT / kind / "record.json").read_text())
    return record["everySeconds"], [(f"{m['frame']:03d}", f"{minutes(m['time'])} of the flood, shown {SPEED} times faster") for m in record["moments"]]


def town() -> None:
    every, kept = moments("town")
    frames = []
    for n, right in kept:
        picture = Image.open(KEPT / "town" / f"base-{n}.png").convert("RGB").resize((960, 540), Image.Resampling.LANCZOS)
        frames.append(captioned(picture, "The river leaves its banks. Blue: reached by water. Red: cars held up.", right))
    save_clip(frames, "flood.webp", every)
    frames[-1].save(OUT / "flood.jpg", quality=85)


def pair() -> None:
    every, kept = moments("pair")
    frames = []
    for n, right in kept:
        both = Image.new("RGB", (962, 360), PAPER)
        for x, case, words in ((0, "base", "As it is"), (482, "barriers", "With three barriers (red lines)")):
            whole = Image.open(KEPT / "pair" / f"{case}-{n}.png").convert("RGB")
            side = (whole.width - whole.height * 4 // 3) // 2
            half = whole.crop((side, 0, whole.width - side, whole.height)).resize((480, 360), Image.Resampling.LANCZOS)
            label(half, words)
            both.paste(half, (x, 0))
        frames.append(captioned(both, "The same flood, without and with barriers.", right))
    save_clip(frames, "barriers.webp", every)
    frames[-1].save(OUT / "barriers.jpg", quality=85)


def page() -> None:
    record = json.loads((KEPT / "page" / "record.json").read_text())
    for name, title, right in (
        ("page-road", "The viewer, a road closed by the water clicked.", "20 min 00 s of the flood"),
        ("page-building", "The viewer, a building clicked: the barriers make its flood deeper.", "45 min 00 s of the flood"),
    ):
        picture = Image.open(KEPT / "page" / f"{name}.png").convert("RGB")
        scale = picture.width / 1440
        picture = picture.crop((0, 0, round(1400 * scale), round(740 * scale))).resize((1400, 740), Image.Resampling.LANCZOS)
        captioned(picture, title, right).save(OUT / f"{name}.jpg", quality=85)
        print(f"  {name}.jpg: {(OUT / f'{name}.jpg').stat().st_size / 1e3:.0f} KB")
    print(f"  made at {record['madeBy'].get('commit', '?')}")


OUT.mkdir(parents=True, exist_ok=True)
{"town": town, "pair": pair, "page": page}[sys.argv[1]]()
