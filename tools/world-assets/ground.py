"""
Ground detail textures, packed one surface per channel so the terrain shader needs a single fetch per scale:
  ground.webp  R meadow, G forest floor, B rock, A gravel/soil   (luminance detail, mean 0.5; Poly Haven, CC0)
  road.webp    R asphalt aggregate, G cracks/tar seams, B broad stains
  noise.webp   R fractal noise, G second fractal noise, B/A water surface slope x/z (all tileable)
"""

import urllib.request

from common import *

def fetch(asset: str) -> np.ndarray:
    path = os.path.join(CACHE, f"{asset}_diff_1k.jpg")
    if not os.path.exists(path):
        url = f"https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/{asset}/{asset}_diff_1k.jpg"
        req = urllib.request.Request(url, headers={"User-Agent": "world-assets-build"})
        with urllib.request.urlopen(req) as r, open(path, "wb") as f:
            f.write(r.read())
    return load_rgba(path)[..., :3]


def blur_wrap(a: np.ndarray, sigma: float) -> np.ndarray:
    """Tileable Gaussian blur."""
    fy = np.fft.fftfreq(a.shape[0])[:, None]
    fx = np.fft.fftfreq(a.shape[1])[None]
    k = np.exp(-2 * (np.pi * sigma) ** 2 * (fx**2 + fy**2))
    return np.fft.ifft2(np.fft.fft2(a) * k).real


def detail(asset: str, contrast: float, sigma: float = 90) -> np.ndarray:
    """Luminance with the large-scale brightness removed (hides the repeat), mean 0.5."""
    a = fetch(asset) @ np.array([0.2126, 0.7152, 0.0722])
    a = a - blur_wrap(a, sigma)
    a = a / (a.std() + 1e-6) * contrast
    return np.clip(0.5 + a, 0.02, 0.98)


def tile_noise(n: int, freq: int, octaves: int, seed: int, slope: float = 2.0) -> np.ndarray:
    """Tileable fractal noise from filtered white noise, 0..1."""
    r = np.random.default_rng(seed)
    f = np.hypot(np.fft.fftfreq(n)[:, None], np.fft.fftfreq(n)[None]) * n
    amp = np.where(f > 0, 1 / np.maximum(f, freq) ** (slope / 2 + 0.5), 0)
    amp[f > freq * 2**octaves] = 0
    a = np.fft.ifft2(np.fft.fft2(r.standard_normal((n, n))) * amp).real
    lo, hi = np.quantile(a, [0.01, 0.99])
    return np.clip((a - lo) / (hi - lo), 0, 1)


def cracks(n: int) -> np.ndarray:
    """Tar-filled seams: thin iso-lines of noise, broken up by a second noise."""
    a = tile_noise(n, 3, 4, 11, 2.6)
    line = np.exp(-((np.abs(a - 0.5) / 0.006) ** 2))
    b = tile_noise(n, 2, 3, 12)
    seam = blur_wrap(line * (b > 0.62), 0.8)
    c = tile_noise(n, 8, 4, 13, 2.2)
    hair = np.exp(-((np.abs(c - 0.5) / 0.004) ** 2)) * (tile_noise(n, 2, 3, 14) > 0.7) * 0.5
    return np.clip(seam * 1.3 + hair, 0, 1)


def main() -> None:
    reset()
    g = np.stack(
        [
            detail("leafy_grass", 0.17),
            detail("forest_floor", 0.17),
            detail("rock_face_03", 0.17, 160),
            detail("gravel_floor_02", 0.17),
        ],
        axis=-1,
    )
    g[..., 3] = np.round(g[..., 3] * 15) / 15  # alpha is stored losslessly: few levels keep the file small
    save_image(out("ground.webp"), g, quality=76)

    n = 1024
    asphalt = detail("clean_asphalt", 0.15, 40)
    save_image(out("road.webp"), np.stack([asphalt, cracks(n), tile_noise(n, 2, 5, 21)], axis=-1), quality=84)

    n = 512
    h = tile_noise(n, 5, 5, 31, 2.6)
    dx = np.roll(h, -1, 1) - np.roll(h, 1, 1)
    dy = np.roll(h, -1, 0) - np.roll(h, 1, 0)
    k = 0.22 / max(dx.std(), dy.std())
    save_image(
        out("noise.webp"),
        np.stack(
            [tile_noise(n, 3, 6, 32), tile_noise(n, 6, 5, 33), np.clip(0.5 + dx * k, 0, 1), np.clip(0.5 + dy * k, 0, 1)],
            axis=-1,
        ),
        quality=88,
    )


main()
