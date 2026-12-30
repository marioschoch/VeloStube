"""Shared helpers for the headless Blender (bpy) asset scripts. Run through scripts/build-world-assets.mjs."""

from __future__ import annotations

import math
import os
import sys

import bpy
import numpy as np

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
OUT = os.path.join(ROOT, "app", "src", "world", "assets")
CACHE = os.path.join(ROOT, "node_modules", ".cache", "world-assets")
os.makedirs(OUT, exist_ok=True)
os.makedirs(CACHE, exist_ok=True)


def out(name: str) -> str:
    return os.path.join(OUT, name)


def reset() -> None:
    """Empty scene, metric, deterministic."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.unit_settings.system = "METRIC"


def srgb(hex_or_rgb) -> tuple[float, float, float]:
    """0xRRGGBB (sRGB) -> linear RGB floats, as Blender and glTF COLOR_0 expect."""
    if isinstance(hex_or_rgb, int):
        c = [((hex_or_rgb >> s) & 255) / 255 for s in (16, 8, 0)]
    else:
        c = list(hex_or_rgb)
    return tuple(x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c)  # type: ignore[return-value]


def export_glb(path: str, objects=None, **kw) -> None:
    """glTF binary, +Y up (Blender -Y forward becomes +Z forward in three.js)."""
    if objects is not None:
        bpy.ops.object.select_all(action="DESELECT")
        for o in objects:
            o.select_set(True)
    args = dict(
        filepath=path,
        export_format="GLB",
        use_selection=objects is not None,
        export_yup=True,
        export_apply=True,
        export_attributes=True,
        export_extras=True,
        export_animations=False,
        export_materials="EXPORT",
        export_image_format="NONE",
    )
    args.update(kw)
    bpy.ops.export_scene.gltf(**args)
    print(f"  {os.path.basename(path)}: {os.path.getsize(path) / 1024:.0f} KB")


def setup_cycles(samples: int = 32, transparent: bool = True, threads: int = 0) -> None:
    s = bpy.context.scene
    s.render.engine = "CYCLES"
    s.cycles.device = "CPU"
    s.cycles.samples = samples
    s.cycles.use_denoising = True
    s.render.film_transparent = transparent
    s.view_settings.view_transform = "Standard"
    s.cycles.seed = 1
    if threads:
        s.render.threads_mode = "FIXED"
        s.render.threads = threads


def load_rgba(path: str) -> np.ndarray:
    """Image file -> float array (h, w, 4), top row first, values as stored (no colour management)."""
    img = bpy.data.images.load(path, check_existing=False)
    img.colorspace_settings.name = "Non-Color"
    w, h = img.size
    a = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(a)
    bpy.data.images.remove(img)
    return a.reshape(h, w, 4)[::-1].copy()


def save_image(path: str, a: np.ndarray, quality: int = 85) -> None:
    """Float array (h, w, 3|4), top row first, display-referred values 0..1 -> .webp / .png by extension."""
    h, w = a.shape[:2]
    if a.ndim == 2:
        a = np.repeat(a[..., None], 3, axis=2)
    alpha = a.shape[2] == 4
    rgba = np.ones((h, w, 4), dtype=np.float32)
    rgba[..., : a.shape[2]] = np.clip(a, 0, 1)
    img = bpy.data.images.new("out", w, h, alpha=alpha, float_buffer=False)
    img.colorspace_settings.name = "Non-Color"
    img.alpha_mode = "CHANNEL_PACKED"  # keep RGB under transparent pixels
    img.pixels.foreach_set(rgba[::-1].ravel())
    img.file_format = "WEBP" if path.endswith(".webp") else "PNG"
    img.filepath_raw = path
    img.save(quality=quality)
    bpy.data.images.remove(img)
    print(f"  {os.path.basename(path)}: {w}x{h}, {os.path.getsize(path) / 1024:.0f} KB")


def dilate_rgb(a: np.ndarray, steps: int = 16) -> np.ndarray:
    """Bleed colour into transparent pixels so mip-mapped alpha cut-outs get no dark fringes."""
    rgb = a[..., :3].copy()
    known = a[..., 3] > 0.02
    for _ in range(steps):
        if known.all():
            break
        acc = np.zeros_like(rgb)
        cnt = np.zeros(known.shape, dtype=np.float32)
        for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0)):
            k = np.roll(known, (dy, dx), (0, 1))
            acc += np.roll(rgb, (dy, dx), (0, 1)) * k[..., None]
            cnt += k
        new = (~known) & (cnt > 0)
        rgb[new] = acc[new] / cnt[new][:, None]
        known |= new
    if known.any():
        rgb[~known] = rgb[known].mean(axis=0)
    r = a.copy()
    r[..., :3] = rgb
    return r


__all__ = [n for n in dir() if not n.startswith("_")]
