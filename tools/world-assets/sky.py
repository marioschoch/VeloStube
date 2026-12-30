"""
Skies: Poly Haven "pure sky" HDRIs (CC0) -> one WebP per weather + sky.json with the light that belongs to it.

The strip covers elevation -4..90 deg (top row = zenith), u = azimuth with the sun in the middle (u = 0.5).
Stored value = (L * gain / RANGE) ** (1 / 2.2), so the shader can decode to scene-linear light and share the tone
curve and the haze with the landscape. The sun disc itself is drawn by the shader.
"""

import json
import urllib.request

from common import *

RANGE = 3.0
EL_MIN = -4.0
W, H = 4096, 1024

# name -> asset, mean sky luminance to normalise to, sun strength/colour, optional desaturation
SKIES = {
    "fair": dict(asset="kloofendal_48d_partly_cloudy_puresky", mean=0.62, sat=0.86, sun=(3.5, 0xFFF1DC)),
    "clear": dict(asset="table_mountain_1_puresky", mean=0.6, sat=0.9, sun=(3.4, 0xFFEBCF)),
    "golden": dict(asset="wasteland_clouds_puresky", mean=0.42, sat=0.95, sun=(2.7, 0xFFB876)),
    "overcast": dict(asset="kloofendal_overcast_puresky", mean=0.62, sat=0.8, sun=(0.9, 0xF4F1EA)),
    "rain": dict(asset="overcast_soil_puresky", mean=0.42, sat=0.7, sun=(0.35, 0xDDE4EA)),
    "mist": dict(asset="kloofendal_misty_morning_puresky", mean=0.72, sat=0.8, sun=(1.1, 0xFFF0DD)),
}


def fetch(asset: str) -> str:
    path = os.path.join(CACHE, f"{asset}_4k.hdr")
    if not os.path.exists(path):
        url = f"https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/4k/{asset}_4k.hdr"
        req = urllib.request.Request(url, headers={"User-Agent": "world-assets-build"})
        with urllib.request.urlopen(req) as r, open(path + ".part", "wb") as f:
            f.write(r.read())
        os.replace(path + ".part", path)
    return path


def resample_rows(a: np.ndarray, rows: np.ndarray) -> np.ndarray:
    lo = np.clip(np.floor(rows).astype(int), 0, a.shape[0] - 1)
    hi = np.clip(lo + 1, 0, a.shape[0] - 1)
    f = (rows - np.floor(rows))[:, None, None].astype(np.float32)
    return a[lo] * (1 - f) + a[hi] * f


def lum(a: np.ndarray) -> np.ndarray:
    return a[..., 0] * 0.2126 + a[..., 1] * 0.7152 + a[..., 2] * 0.0722


def main() -> None:
    reset()
    meta = {"range": RANGE, "elMin": EL_MIN, "skies": {}}
    for name, s in SKIES.items():
        hdr = load_rgba(fetch(s["asset"]))[..., :3]
        h, w = hdr.shape[:2]
        up = hdr[: h // 2]
        # sun = centroid of the brightest pixels
        blur = lum(up)[: h // 2].copy()
        thr = np.quantile(blur, 0.9998)
        ys, xs = np.nonzero(blur >= thr)
        ang = xs / w * 2 * np.pi
        az = np.arctan2(np.sin(ang).mean(), np.cos(ang).mean())
        sun_x = (az / (2 * np.pi) * w) % w
        sun_el = 90 - np.median(ys) / h * 180
        hdr = np.roll(hdr, int(round(w / 2 - sun_x)), axis=1)
        el = 90 - (np.arange(h) + 0.5) / h * 180

        weight = np.clip(np.sin(np.radians(el[: h // 2])), 0, None) * np.cos(np.radians(el[: h // 2]))
        capped = np.minimum(hdr[: h // 2], np.quantile(lum(hdr[: h // 2]), 0.995))
        g = lum(capped).mean(axis=1)
        mean = float((g * weight).sum() / weight.sum())
        hdr = hdr * (s["mean"] / mean)
        grey = lum(hdr)[..., None]
        hdr = grey + (hdr - grey) * s["sat"]
        hdr = np.maximum(hdr, 0)

        rows = (90 - (90 - EL_MIN) * (np.arange(H) + 0.5) / H)
        strip = resample_rows(hdr, (90 - rows) / 180 * h - 0.5)
        if strip.shape[1] != W:
            strip = strip.reshape(H, W, strip.shape[1] // W, 3).mean(axis=2)
        # soft shoulder instead of hard clipping around the sun
        x = strip / RANGE
        x = np.where(x > 0.7, 0.7 + 0.3 * (1 - np.exp(-(x - 0.7) / 0.3)), x)
        save_image(out(f"sky-{name}.webp"), x ** (1 / 2.2), quality=93)

        # light for the scene
        capped = np.minimum(hdr[: h // 2], RANGE)
        ambient = (capped.mean(axis=1) * weight[:, None]).sum(axis=0) / weight.sum()
        band = hdr[(el > 0.5) & (el < 5)].mean(axis=0)
        band = np.minimum(band, RANGE)
        side = np.abs(np.arange(w) - w / 2) / w * 360
        away = band[side > 60].mean(axis=0)
        near = band[side < 18].mean(axis=0)
        strength, colour = s["sun"]
        meta["skies"][name] = {
            "sunElevation": round(float(sun_el), 1),
            "sunStrength": strength,
            "sunColor": [round(c, 4) for c in srgb(colour)],
            "ambient": [round(float(c), 4) for c in ambient],
            "haze": [round(float(c), 4) for c in away],
            "hazeSun": [round(float(c), 4) for c in near],
        }
        print("  ", name, meta["skies"][name])
    with open(out("sky.json"), "w") as f:
        json.dump(meta, f, indent=2)
        f.write("\n")


main()
