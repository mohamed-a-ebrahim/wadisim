"""Read the western part of rows of a stripped LZW TIFF by the start of each strip.

The terrain sheet of this site (ICV, 2015, 1 m, sheet 0722) is one strip per row,
29,360 cells wide, LZW, no predictor, Float32 (its header, read by experiment 025).
GDAL reads a window of it by whole strips: 4,000 rows cost about 289 MB however few
columns are wanted (measured from the strip table). LZW is decoded from the start of
a strip onward, and the codes that give the first K bytes of a row come before the
codes of the rest. So the western cells of a row can be had from the first part of
its strip alone.

This module holds that reader: the TIFF variant of LZW (codes most significant bit
first, Clear 256, End 257, the width growing one code early), decoding until a given
number of bytes is out, and saying how many input bytes it used. It is checked in
the download against GDAL's own decoding of whole strips and against the second
site's existing window, which GDAL wrote.
"""

from __future__ import annotations

CLEAR, END, FIRST_FREE, MAX_BITS = 256, 257, 258, 12


class ShortInput(Exception):
    """The bytes given end before the wanted number of bytes is decoded."""


def decode_prefix(data: bytes, wanted: int) -> tuple[bytes, int]:
    """The first `wanted` bytes that the LZW stream `data` decodes to, and the
    number of input bytes the codes that gave them occupy. Raises ShortInput if
    `data` ends first, and ValueError if the stream ends (End code) first."""
    table: list[bytes] = [bytes([i]) for i in range(256)] + [b"", b""]
    out = bytearray()
    bits = 9
    position = 0  # in bits
    total = len(data) * 8
    padded = data + b"\0\0\0"
    previous: bytes | None = None
    while len(out) < wanted:
        if position + bits > total:
            raise ShortInput(f"{len(out)} of {wanted} bytes decoded from {len(data)} input bytes")
        index = position >> 3
        chunk = (padded[index] << 16) | (padded[index + 1] << 8) | padded[index + 2]
        code = (chunk >> (24 - (position & 7) - bits)) & ((1 << bits) - 1)
        position += bits
        if code == CLEAR:
            del table[FIRST_FREE:]
            bits = 9
            previous = None
            continue
        if code == END:
            raise ValueError(f"the stream ends after {len(out)} of {wanted} bytes")
        if previous is None:
            entry = table[code]
        else:
            if code < len(table):
                entry = table[code]
                table.append(previous + entry[:1])
            elif code == len(table):
                entry = previous + previous[:1]
                table.append(entry)
            else:
                raise ValueError(f"code {code} is past the table ({len(table)})")
            # The width grows when the next free code reaches 2**bits - 1: one code
            # early, as TIFF's LZW does (libtiff's LZWDecode).
            if len(table) >= (1 << bits) - 1 and bits < MAX_BITS:
                bits += 1
        out += entry
        previous = entry
    return bytes(out[:wanted]), (position + 7) // 8
