"""
Horizon relief: the swisstopo DHM25/200 m height model of all Switzerland (open data, source: swisstopo) as a compact
binary. The app builds the far panorama from it, so every Swiss route shows the real Alps from where the rider is.

Layout (deflate-raw): u32 header length, JSON header, then int8 row deltas in STEP metres (escape -128 -> i16 follows
in a second stream).
"""

import io
import json
import struct
import urllib.request
import zipfile
import zlib

from common import *

STEP = 6
URL = "https://data.geo.admin.ch/ch.swisstopo.digitales-hoehenmodell_25/data.zip"


def main() -> None:
    path = os.path.join(CACHE, "dhm200.zip")
    if not os.path.exists(path):
        urllib.request.urlretrieve(URL, path + ".part")
        os.replace(path + ".part", path)
    text = zipfile.ZipFile(path).read("DHM200.asc").decode("ascii")
    head, body = {}, None
    lines = io.StringIO(text)
    for _ in range(6):
        k, v = lines.readline().split()
        head[k.upper()] = float(v)
    a = np.array(lines.read().split(), dtype=np.float32).reshape(int(head["NROWS"]), int(head["NCOLS"]))
    a[a < 0] = 0  # no data
    q = np.round(a / STEP).astype(np.int32)
    prev = np.zeros_like(q)
    prev[:, 1:] = q[:, :-1]
    prev[1:, 0] = q[:-1, 0]
    # second-order prediction from the row above keeps the residuals small
    pred = prev.copy()
    pred[1:, 1:] = q[1:, :-1] + q[:-1, 1:] - q[:-1, :-1]
    d = q - pred
    small = np.abs(d) < 127
    i8 = np.where(small, d, -128).astype(np.int8)
    esc = d[~small].astype(np.int16)
    rows, cols = q.shape
    header = {
        "format": "velostube-relief",
        "version": 1,
        "source": "swisstopo DHM25/200",
        "e0": 2_000_000 + head["XLLCORNER"],
        "n0": 1_000_000 + head["YLLCORNER"] + (rows - 1) * head["CELLSIZE"],
        "cell": head["CELLSIZE"],
        "cols": cols,
        "rows": rows,
        "step": STEP,
        "escapes": int(esc.size),
    }
    hj = json.dumps(header, separators=(",", ":")).encode()
    hj += b" " * (-(len(hj) + 4) % 4)
    raw = struct.pack("<I", len(hj)) + hj + esc.astype("<i2").tobytes() + i8.tobytes()
    c = zlib.compressobj(9, zlib.DEFLATED, -15)
    data = c.compress(raw) + c.flush()
    with open(out("relief-ch.bin"), "wb") as f:
        f.write(data)
    print(f"  relief-ch.bin: {cols}x{rows}, {len(data) / 1024:.0f} KB, {esc.size} escapes")


main()
