"""All vegetation: near-tree meshes (trees.glb), foliage atlas (leaves.webp), tree impostors and ground-cover cards.

Everything grows from code: leaves/needles -> twigs (sprays, boughs) -> trees. The same sprays are rendered as the
cards of the near trees and instanced thousands of times in the high-detail trees behind the impostors, so the two
levels of detail match; a last step measures both and evens out what is left.

Stages (default all, in this order; the intermediate files of earlier stages are kept): atlas trees plants
Bark photos: Poly Haven (CC0) pine_bark, bark_willow_02.
"""

from __future__ import annotations

import json
import math
import os
import struct
import sys
import urllib.request

import bpy
import numpy as np
from mathutils import Matrix

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import CACHE, dilate_rgb, load_rgba, out, reset, save_image, setup_cycles, srgb  # noqa: E402

TMP = os.path.join(CACHE, "flora")
os.makedirs(TMP, exist_ok=True)
THREADS = int(os.environ.get("FLORA_THREADS", "2"))
SAMPLES = int(os.environ.get("FLORA_SAMPLES", "48"))
TAU = 2 * math.pi


# ------------------------------------------------------------------------------------------------ small maths


def norm(v):
    v = np.asarray(v, float)
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)


def frames(d, up):
    """(n,3,3) matrices with columns side, direction d, normal (closest to up)."""
    d = norm(np.atleast_2d(d))
    up = np.broadcast_to(np.asarray(up, float), d.shape)
    s = np.cross(d, up)
    bad = np.linalg.norm(s, axis=1) < 1e-4
    if bad.any():
        s[bad] = np.cross(d[bad], np.array([0.3, 1.0, 0.1]))
    s = norm(s)
    n = np.cross(s, d)
    return np.stack([s, d, n], axis=2)


def smooth(a, b, x):
    t = np.clip((np.asarray(x, float) - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def rot_axis(v, axis, ang):
    """Rotate vectors v (n,3) about unit axes (n,3) by ang (n)."""
    axis = norm(axis)
    c, s = np.cos(ang)[:, None], np.sin(ang)[:, None]
    return v * c + np.cross(axis, v) * s + axis * (np.sum(axis * v, axis=1)[:, None]) * (1 - c)


class Geo:
    """Triangle soup with a linear colour per vertex."""

    def __init__(self):
        self.v, self.f, self.c, self.n = [], [], [], 0

    def add(self, v, f, c):
        v = np.asarray(v, float).reshape(-1, 3)
        c = np.broadcast_to(np.asarray(c, float), v.shape)
        self.v.append(v)
        self.f.append(np.asarray(f, int) + self.n)
        self.c.append(c)
        self.n += len(v)

    def instances(self, tpl, pos, fr, scale, col, shade=None):
        """Copies of a template (v, f[, per-vertex shade]) at pos with frames fr, scale (n) or (n,3), colours (n,3)."""
        tv, tf = tpl[0], tpl[1]
        sh = tpl[2] if len(tpl) > 2 else np.ones(len(tv))
        n, k = len(pos), len(tv)
        if n == 0:
            return
        scale = np.asarray(scale, float)
        scale = np.broadcast_to(scale[:, None] if scale.ndim == 1 else scale, (n, 3))
        loc = tv[None] * scale[:, None, :]
        v = np.einsum("nij,nkj->nki", fr, loc) + np.asarray(pos)[:, None, :]
        f = tf[None] + (np.arange(n) * k)[:, None, None]
        c = np.broadcast_to(np.asarray(col, float), (n, 3))[:, None, :] * sh[None, :, None]
        self.add(v.reshape(-1, 3), f.reshape(-1, 3), c.reshape(-1, 3))

    def tube(self, pts, radii, col, sides=4):
        pts = np.asarray(pts, float)
        n = len(pts)
        d = norm(np.gradient(pts, axis=0))
        fr = frames(d, [0.13, 0.21, 0.97])
        a = np.arange(sides) / sides * TAU
        ring = np.cos(a)[None, :, None] * fr[:, None, :, 0] + np.sin(a)[None, :, None] * fr[:, None, :, 2]
        v = pts[:, None] + ring * np.asarray(radii, float)[:, None, None]
        f = []
        for i in range(n - 1):
            for j in range(sides):
                p, q = i * sides + j, i * sides + (j + 1) % sides
                f += [(p, q, p + sides), (q, q + sides, p + sides)]
        self.add(v.reshape(-1, 3), f, col)

    def segments(self, a, b, ra, rb, col, sides=3):
        """Many independent tapered prisms."""
        n = len(a)
        fr = frames(b - a, [0.13, 0.21, 0.97])
        ang = np.arange(sides) / sides * TAU
        ring = np.cos(ang)[None, :, None] * fr[:, None, :, 0] + np.sin(ang)[None, :, None] * fr[:, None, :, 2]
        va = a[:, None] + ring * np.asarray(ra)[:, None, None]
        vb = b[:, None] + ring * np.asarray(rb)[:, None, None]
        v = np.concatenate([va, vb], axis=1)
        f = []
        for j in range(sides):
            q = (j + 1) % sides
            f += [(j, q, j + sides), (q, q + sides, j + sides)]
        f = np.array(f)[None] + (np.arange(n) * 2 * sides)[:, None, None]
        col = np.asarray(col, float)
        c = np.repeat(np.broadcast_to(col, (n, 3)), 2 * sides, axis=0)
        self.add(v.reshape(-1, 3), f.reshape(-1, 3), c)

    def arrays(self):
        return np.concatenate(self.v), np.concatenate(self.f), np.concatenate(self.c)


# ------------------------------------------------------------------------------------------------ Blender side


def make_mesh(name, geo: Geo, mat):
    v, f, c = geo.arrays()
    me = bpy.data.meshes.new(name)
    me.vertices.add(len(v))
    me.vertices.foreach_set("co", v.astype(np.float32).ravel())
    me.loops.add(len(f) * 3)
    me.loops.foreach_set("vertex_index", f.astype(np.int32).ravel())
    me.polygons.add(len(f))
    me.polygons.foreach_set("loop_start", np.arange(0, len(f) * 3, 3, dtype=np.int32))
    at = me.attributes.new("Col", "FLOAT_COLOR", "POINT")
    at.data.foreach_set("color", np.concatenate([c, np.ones((len(c), 1))], axis=1).astype(np.float32).ravel())
    me.materials.append(mat)
    me.update()
    return me


def add_obj(me, m3=None, pos=(0, 0, 0), scale=1.0, colour=(0.5, 0.5, 0.5, 1)):
    o = bpy.data.objects.new(me.name, me)
    if m3 is not None:
        m = np.eye(4)
        m[:3, :3] = np.asarray(m3) * scale
        m[:3, 3] = pos
        o.matrix_world = Matrix(m.tolist())
    o.color = colour
    bpy.context.scene.collection.objects.link(o)
    return o


def clear_objects():
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o)


class Nodes:
    def __init__(self, name):
        self.mat = bpy.data.materials.new(name)
        self.mat.use_nodes = True
        self.t = self.mat.node_tree
        self.t.nodes.clear()

    def n(self, kind, **kw):
        x = self.t.nodes.new(kind)
        for k, v in kw.items():
            setattr(x, k, v)
        return x

    def link(self, a, b):
        self.t.links.new(a, b)

    def _in(self, node, i, v):
        if isinstance(v, (int, float, tuple, list)):
            node.inputs[i].default_value = v
        else:
            self.link(v, node.inputs[i])

    def vec(self, op, a, b=None, c=None, scale=None):
        x = self.n("ShaderNodeVectorMath", operation=op)
        self._in(x, 0, a)
        if b is not None:
            self._in(x, 1, b)
        if c is not None:
            self._in(x, 2, c)
        if scale is not None:
            self._in(x, 3, scale)
        return x.outputs[1] if op in ("LENGTH", "DOT_PRODUCT", "DISTANCE") else x.outputs[0]

    def m(self, op, a, b=0.0, c=0.0):
        x = self.n("ShaderNodeMath", operation=op)
        self._in(x, 0, a)
        self._in(x, 1, b)
        self._in(x, 2, c)
        return x.outputs[0]

    def emit(self, colour):
        e = self.n("ShaderNodeEmission")
        self.link(colour, e.inputs[0])
        o = self.n("ShaderNodeOutputMaterial")
        self.link(e.outputs[0], o.inputs[0])
        return self.mat


def albedo_material(name, ao_dist, ao_floor=0.35, ao_pow=1.0, var=0.12):
    """Unlit albedo x ambient occlusion; objects vary in brightness."""
    N = Nodes(name)
    a = N.n("ShaderNodeAttribute", attribute_name="Col")
    ao = N.n("ShaderNodeAmbientOcclusion", samples=6)
    ao.inputs["Distance"].default_value = ao_dist
    k = N.m("POWER", ao.outputs["AO"], ao_pow)
    k = N.m("MULTIPLY_ADD", k, 1 - ao_floor, ao_floor)
    rnd = N.n("ShaderNodeObjectInfo").outputs["Random"]
    k = N.m("MULTIPLY", k, N.m("MULTIPLY_ADD", rnd, 2 * var, 1 - var))
    return N.emit(N.vec("SCALE", a.outputs["Color"], scale=k))


def render(path, w, h, view, samples=None, raw=False):
    """view: ('top', cx, cy, width) looks down -Z with +Y up; ('front', cx, z0, width) looks along +Y."""
    s = bpy.context.scene
    setup_cycles(samples or SAMPLES, True, THREADS)
    s.cycles.use_denoising = False
    s.cycles.max_bounces = 0
    s.cycles.transparent_max_bounces = 64
    s.cycles.pixel_filter_type = "BLACKMAN_HARRIS"
    s.cycles.filter_width = 1.2
    s.view_settings.view_transform = "Raw" if raw else "Standard"
    s.render.dither_intensity = 0
    s.render.resolution_x, s.render.resolution_y, s.render.resolution_percentage = w, h, 100
    s.render.image_settings.file_format = "PNG"
    s.render.image_settings.color_mode = "RGBA"
    s.render.image_settings.color_depth = "16"
    cam = bpy.data.cameras.new("cam")
    cam.type = "ORTHO"
    kind, cx, c1, width = view
    cam.ortho_scale = width * max(1.0, h / w)
    cam.clip_end = 500
    o = bpy.data.objects.new("cam", cam)
    s.collection.objects.link(o)
    if kind == "top":
        o.location = (cx, c1, 100)
    else:
        o.location = (cx, -200, c1 + width * h / w / 2)
        o.rotation_euler = (math.pi / 2, 0, 0)
    s.camera = o
    s.render.filepath = path
    bpy.ops.render.render(write_still=True)
    bpy.data.objects.remove(o)
    return load_rgba(path)


def to_lin(a):
    return np.where(a <= 0.04045, a / 12.92, ((np.maximum(a, 0) + 0.055) / 1.055) ** 2.4)


def to_srgb(a):
    a = np.maximum(a, 0)
    return np.where(a <= 0.0031308, a * 12.92, 1.055 * a ** (1 / 2.4) - 0.055)


def finish(a, steps=48):
    """Dilated colour; alpha never quite 0, or the WebP encoder throws the colour underneath away."""
    a = dilate_rgb(a, steps)
    a[..., 3] = np.maximum(a[..., 3], 2.1 / 255)
    return a


# ------------------------------------------------------------------------------------------------ leaves


def leaf(widths, fold=0.25, curl=0.25, stem=0.12):
    """Leaf of length 1 along +Y, normal +Z: half widths at even steps, folded up along the midrib, drooping tip."""
    w = np.array([0.012, *widths, 0.0])
    t = np.concatenate([[0.0], np.linspace(stem, 1, len(w) - 1)])
    z = -curl * t**2
    mid = np.stack([0 * t, t, z], 1)
    lf = np.stack([-w * math.cos(fold), t, z + w * math.sin(fold)], 1)
    rt = lf * [-1, 1, 1]
    n = len(t)
    f = []
    for i in range(n - 1):
        f += [(i, i + 1, n + i), (i + 1, n + i + 1, n + i)]
        f += [(i, 2 * n + i, i + 1), (i + 1, 2 * n + i, 2 * n + i + 1)]
    shade = np.concatenate([np.full(n, 1.22), np.full(n, 0.93), np.full(n, 0.97)])
    return np.concatenate([mid, lf, rt]), np.array(f), shade


LEAF = {
    "beech": leaf([0.17, 0.28, 0.32, 0.29, 0.18]),
    "oak": leaf([0.05, 0.13, 0.10, 0.2, 0.14, 0.27, 0.19, 0.29, 0.2, 0.18, 0.12], fold=0.15, stem=0.05),
    "fruit": leaf([0.2, 0.3, 0.29, 0.15], fold=0.4),
    "birch": leaf([0.33, 0.36, 0.22, 0.09], fold=0.15, stem=0.25),
    "bush": leaf([0.3, 0.41, 0.42, 0.3], fold=0.2),
}


def sphere(n=6, m=4):
    v, f = [], []
    for i in range(m + 1):
        for j in range(n):
            a, b = i / m * math.pi, j / n * TAU
            v.append((math.sin(a) * math.cos(b), math.sin(a) * math.sin(b), math.cos(a)))
    for i in range(m):
        for j in range(n):
            p, q = i * n + j, i * n + (j + 1) % n
            f += [(p, p + n, q), (q, p + n, q + n)]
    v = np.array(v)
    return v, np.array(f), 0.8 + 0.2 * v[:, 2]


BALL = sphere()

BROAD = {
    # leaf size (m), spacing along the twig, colours (young / old leaf), twig colour
    "beech": dict(size=0.105, gap=0.05, a=0x6F9438, b=0x4A7029, twig=0x6B6458, tilt=0.42, hang=0.12),
    "oak": dict(size=0.135, gap=0.055, a=0x67843A, b=0x456127, twig=0x5C5142, tilt=0.6, hang=0.05),
    "fruit": dict(size=0.095, gap=0.05, a=0x76933F, b=0x506F2D, twig=0x5E5244, tilt=0.65, hang=0.12),
    "birch": dict(size=0.075, gap=0.05, a=0x86A148, b=0x5D7B34, twig=0x5B4636, tilt=0.7, hang=0.0),
    "bush": dict(size=0.105, gap=0.055, a=0x6F9240, b=0x486A2B, twig=0x6B5B45, tilt=0.5, hang=0.15),
}


def leaf_colours(rng, sp, n, spread=0.16):
    a, b = np.array(srgb(sp["a"])), np.array(srgb(sp["b"]))
    t = rng.beta(1.6, 2.0, n)[:, None]
    c = a * t + b * (1 - t)
    c = c * (1 + rng.normal(0, spread, n)[:, None])
    c[:, 0] *= 1 + rng.normal(0, 0.09, n)
    return np.clip(c, 0.004, 1)


def leaves_along(geo, rng, kind, pts, fruit=0.0):
    """Alternate leaves along a polyline."""
    sp = BROAD[kind]
    seg = np.linalg.norm(np.diff(pts, axis=0), axis=1)
    cum = np.concatenate([[0], np.cumsum(seg)])
    L = cum[-1]
    n = max(2, int(L / sp["gap"]))
    s = np.linspace(L * 0.08, L, n) + rng.normal(0, sp["gap"] * 0.2, n)
    p = np.stack([np.interp(s, cum, pts[:, k]) for k in range(3)], 1)
    d = norm(np.stack([np.interp(s + 0.02, cum, pts[:, k]) - np.interp(s - 0.03, cum, pts[:, k]) for k in range(3)], 1))
    side = np.where(np.arange(n) % 2 == 0, 1.0, -1.0)
    ang = rng.normal(0.95, 0.2, n) * side
    ang[-1] *= 0.15
    up = np.tile([0.0, 0.0, 1.0], (n, 1))
    ld = rot_axis(d, up, ang)
    ld[:, 2] -= rng.uniform(0, 0.35, n)
    nrm = norm(up + rng.normal(0, sp["tilt"], (n, 3)))
    size = sp["size"] * rng.uniform(0.72, 1.15, n) * (1 - 0.25 * (s / L) ** 4)
    geo.instances(LEAF[kind], p, frames(ld, nrm), size, leaf_colours(rng, sp, n))
    if fruit:
        k = rng.random(n) < fruit
        m = int(k.sum())
        if m:
            red = np.array([srgb(0xB5402A)] * m) * rng.uniform(0.75, 1.2, (m, 1))
            yl = np.array([srgb(0xB79A3C)] * m)
            mixv = rng.random((m, 1)) ** 2
            q = p[k] + [0, 0, 0.02] + rng.normal(0, 0.02, (m, 3))
            geo.instances(BALL, q, np.tile(np.eye(3), (m, 1, 1)), np.full(m, 0.036), red * (1 - mixv) + yl * mixv)


def curve(rng, p0, d, L, n=7, wander=0.05, sag=0.0):
    d = norm(d)
    p = [np.array(p0, float)]
    for i in range(n - 1):
        d = norm(d + rng.normal(0, wander, 3) + [0, 0, -sag / n])
        p.append(p[-1] + d * L / (n - 1))
    return np.array(p)


def broad_spray(rng, kind, L=1.25):
    """A leafy twig lying in the XY plane, growing along +Y from the origin."""
    sp = BROAD[kind]
    g = Geo()
    tw = np.array(srgb(sp["twig"]))
    fruit = 0.05 if kind == "fruit" else 0.0
    main = curve(rng, (0, 0, 0), (0, 1, 0), L, 8, 0.07, sp["hang"] * 2)
    g.tube(main, np.linspace(0.011, 0.003, 8), tw, 3)
    leaves_along(g, rng, kind, main, fruit)
    n = 9
    for i in range(n):
        t = 0.1 + 0.82 * i / n + rng.normal(0, 0.02)
        p = main[0] + (np.array([np.interp(t * 7, range(8), main[:, k]) for k in range(3)]) - main[0])
        side = 1 if i % 2 else -1
        a = rng.normal(0.88, 0.12)
        d = np.array([side * math.sin(a), math.cos(a), rng.normal(0, 0.12)])
        l = L * 0.62 * (1 - t) ** 0.6 * (0.55 + 0.45 * smooth(0, 0.25, t)) * rng.uniform(0.8, 1.15)
        c = curve(rng, p, d, max(l, 0.12), 6, 0.09, sp["hang"] * 2)
        g.tube(c, np.linspace(0.006, 0.002, 6), tw, 3)
        leaves_along(g, rng, kind, c, fruit)
        if l > 0.42:
            for j in range(2):
                q = c[2 + j]
                s2 = side * (1 if j else -1)
                d2 = rot_axis(norm(d)[None], np.array([[0, 0, 1.0]]), np.array([s2 * 0.85]))[0]
                c2 = curve(rng, q, d2, l * 0.42, 5, 0.09, sp["hang"])
                leaves_along(g, rng, kind, c2, fruit)
    return g


def birch_spray(rng, L=1.7):
    """Pendulous birch twigs: hang along -Y (which becomes down) from a short arching branch at the top."""
    sp = BROAD["birch"]
    g = Geo()
    tw = np.array(srgb(sp["twig"]))
    n = 15
    for i in range(n):
        x = (i / (n - 1) - 0.5) * 1.0 + rng.normal(0, 0.04)
        l = L * rng.uniform(0.62, 1.0) * (1 - 0.8 * abs(x) ** 1.6)
        top = np.array([x * 0.9, 0.1 - 0.5 * x * x, rng.normal(0, 0.12)])
        c = curve(rng, top, (x * 0.35, -1, rng.normal(0, 0.1)), l, 9, 0.06)
        g.tube(c, np.linspace(0.005, 0.0015, 9), tw, 3)
        leaves_along(g, rng, "birch", c)
        for j in range(5):
            q = c[j]
            sd = 1 if (i + j) % 2 else -1
            c2 = curve(rng, q, (sd * 0.75, -0.8, rng.normal(0, 0.3)), l * 0.32, 5, 0.08)
            leaves_along(g, rng, "birch", c2)
    return g


# ------------------------------------------------------------------------------------------------ conifers

SPRUCE = dict(a=srgb(0x708A54), b=srgb(0x405B3A), twig=srgb(0x54432F))
LARCH = dict(a=srgb(0x90A650), b=srgb(0x65833C), twig=srgb(0x6A5238))


def needles(g, rng, pts, dens, ln, wd, pal, tip0=0.0, flat=0.0, cone=0.9):
    """Single-triangle needles all round a twig polyline."""
    seg = np.linalg.norm(np.diff(pts, axis=0), axis=1)
    cum = np.concatenate([[0], np.cumsum(seg)])
    n = max(4, int(cum[-1] * dens))
    s = rng.uniform(0, cum[-1], n)
    p = np.stack([np.interp(s, cum, pts[:, k]) for k in range(3)], 1)
    d = norm(pts[-1] - pts[0])
    r = rng.normal(0, 1, (n, 3)) * [1, 1, 1 - flat]
    r = norm(r - d * (r @ d)[:, None])
    dr = norm(d[None] * cone + r * rng.uniform(0.6, 1.1, n)[:, None])
    side = norm(np.cross(dr, rng.normal(0, 1, (n, 3))))
    l = ln * rng.uniform(0.75, 1.15, n)[:, None]
    v = np.stack([p - side * wd / 2, p + side * wd / 2, p + dr * l], 1)
    t = np.clip(tip0 + 0.75 * (s / cum[-1]) ** 2.2 * rng.uniform(0.3, 1.0, n), 0, 1)[:, None]
    c = np.asarray(pal["b"]) * (1 - t) + np.asarray(pal["a"]) * t
    c = c * rng.uniform(0.75, 1.25, (n, 1))
    g.add(v.reshape(-1, 3), np.arange(n * 3).reshape(-1, 3), np.repeat(c, 3, axis=0))


def bough_axis(t, L):
    """Side view of a spruce bough: sags, then lifts its tip."""
    return np.stack([0 * t, t * L, L * (-0.16 * t**1.4 + 0.09 * t**5)], 1)


def spruce_bough(rng, L=3.0, dens=300):
    """Along +Y, flat side up. Side twigs hang, more so further out."""
    g = Geo()
    T = np.linspace(0, 1, 12)
    ax = bough_axis(T, L)
    g.tube(ax, np.linspace(0.028, 0.004, 12), SPRUCE["twig"], 4)
    needles(g, rng, ax[1:], dens, 0.045, 0.012, SPRUCE, 0.1)
    n = 27
    for i in range(n * 2):
        t = 0.03 + 0.95 * (i / (n * 2)) + rng.normal(0, 0.006)
        side = 1 if i % 2 else -1
        p = bough_axis(np.array([t]), L)[0]
        prof = (0.30 + 0.70 * smooth(0.02, 0.35, t)) * (1 - smooth(0.4, 1.12, t)) ** 0.85
        l = L * 0.36 * prof * rng.uniform(0.62, 1.22) + 0.06
        a = 1.05 - 0.45 * t + rng.normal(0, 0.07)
        d = np.array([side * math.sin(a), math.cos(a), rng.normal(-0.15, 0.13)])
        c = curve(rng, p, d, l, 7, 0.035, 1.15)
        g.tube(c, np.linspace(0.007, 0.002, 7), SPRUCE["twig"], 3)
        needles(g, rng, c, dens, 0.046, 0.013, SPRUCE, 0.15 * t)
        m = int(l / 0.058)
        for j in range(m):
            u = 0.12 + 0.8 * j / max(m, 1)
            q = np.array([np.interp(u * 6, range(7), c[:, k]) for k in range(3)])
            s2 = 1 if j % 2 else -1
            d2 = rot_axis(norm(c[-1] - c[0])[None], np.array([[0, 0, 1.0]]), np.array([s2 * 0.8]))[0]
            l2 = l * 0.4 * (1 - u) ** 0.6 * rng.uniform(0.6, 1.25) + 0.04
            c2 = curve(rng, q, d2 + [0, 0, -0.45], l2, 4, 0.04, 0.9)
            needles(g, rng, c2, dens, 0.04, 0.012, SPRUCE, 0.2 * t + 0.08)
    return g


def larch_bough(rng, L=2.8):
    """Airy: long thin twigs with tufts of soft needles."""
    g = Geo()
    T = np.linspace(0, 1, 10)
    ax = np.stack([0 * T, T * L, L * (-0.10 * T + 0.12 * T**3)], 1)
    g.tube(ax, np.linspace(0.022, 0.003, 10), LARCH["twig"], 4)

    def tufts(c, gap=0.036):
        seg = np.linalg.norm(np.diff(c, axis=0), axis=1)
        cum = np.concatenate([[0], np.cumsum(seg)])
        k = max(2, int(cum[-1] / gap))
        s = np.linspace(0.03, cum[-1], k)
        p = np.stack([np.interp(s, cum, c[:, j]) for j in range(3)], 1)
        m = 16
        dr = norm(rng.normal(0, 1, (k * m, 3)) + [0, 0, 0.35])
        q = np.repeat(p, m, axis=0)
        sd = norm(np.cross(dr, rng.normal(0, 1, (k * m, 3)))) * 0.006
        l = 0.044 * rng.uniform(0.7, 1.2, (k * m, 1))
        v = np.stack([q - sd, q + sd, q + dr * l], 1)
        t = np.repeat(rng.beta(2, 1.6, (k, 1)), m, axis=0)
        col = np.array(LARCH["b"]) * (1 - t) + np.array(LARCH["a"]) * t
        col = col * rng.uniform(0.8, 1.2, (k * m, 1))
        g.add(v.reshape(-1, 3), np.arange(k * m * 3).reshape(-1, 3), np.repeat(col, 3, axis=0))

    tufts(ax[1:])
    n = 46
    for i in range(n):
        t = 0.05 + 0.88 * i / n + rng.normal(0, 0.012)
        side = 1 if i % 2 else -1
        p = np.array([0, t * L, L * (-0.10 * t + 0.12 * t**3)])
        l = L * 0.36 * (0.45 + 0.55 * smooth(0, 0.3, t)) * (1 - t) ** 0.55 * rng.uniform(0.6, 1.2) + 0.08
        a = rng.normal(0.95 - 0.35 * t, 0.14)
        c = curve(rng, p, (side * math.sin(a), math.cos(a), -0.2), l, 7, 0.07, 1.0)
        g.tube(c, np.linspace(0.005, 0.0015, 7), LARCH["twig"], 3)
        tufts(c)
        for j in range(int(l / 0.11)):
            q = c[1 + (j * 2) % 5]
            s2 = 1 if j % 2 else -1
            d2 = rot_axis(norm(c[-1] - c[0])[None], np.array([[0, 0, 1.0]]), np.array([s2 * 0.75]))[0]
            tufts(curve(rng, q, d2, l * 0.35, 5, 0.08, 0.9))
    return g


# ------------------------------------------------------------------------------------------------ leaves.webp

ATLAS = 1024
# x, y (top left), w, h in pixels; metres across the cell; pivot (fraction from left, from bottom)
CELLS = {
    "spruce0": (0, 0, 256, 512),
    "spruce1": (256, 0, 256, 512),
    "larch": (512, 0, 256, 512),
    "birch": (768, 0, 256, 512),
    "beech": (0, 512, 384, 384),
    "oak": (384, 512, 384, 384),
    "fruit": (768, 512, 256, 256),
    "bush": (768, 768, 256, 256),
    "bark_beech": (0, 896, 256, 128),
    "bark_spruce": (256, 896, 256, 128),
    "bark_birch": (512, 896, 256, 128),
}
PAD = 6  # transparent pixels round each cell, keeps the first mips apart


def fan_card(rng, kind, mats, R=1.5, n=15):
    """A branch of about 2R across, seen from its leafy side: sprays on a fan of side branches."""
    sprays = [make_mesh(f"{kind}{i}", broad_spray(rng, kind), mats) for i in range(3)]
    g = Geo()
    base = np.array([0, -R * 0.85, -0.25])
    tw = np.array(srgb(BROAD[kind]["twig"]))
    main = curve(rng, base, (0.05, 1, 0.05), R * 1.35, 8, 0.05)
    g.tube(main, np.linspace(0.035, 0.01, 8), tw, 5)
    for i in range(n):
        # sunflower-seed distribution keeps the disc evenly filled, edges ragged
        r = R * 0.80 * math.sqrt((i + 0.6) / n)
        a = i * 2.39996 + 0.5
        tip = np.array([r * math.cos(a), r * math.sin(a) + 0.02 * R, rng.normal(0, 0.16)])
        out_d = norm(tip - [0, -R * 1.0, 0]) * 0.75 + norm(tip + [0, 1e-3, 0]) * 0.5
        out_d = norm(out_d + rng.normal(0, 0.2, 3) * [1, 1, 0.5])
        s = R * rng.uniform(0.44, 0.58)
        start = tip - out_d * s * 0.62
        fr = frames(out_d[None], norm(np.array([0, 0, 1.0]) + rng.normal(0, 0.22, 3)))[0]
        add_obj(sprays[i % 3], fr, start, s / 1.05)
        j = int(np.argmin(np.linalg.norm(main - start, axis=1) + 0.4 * (main[:, 1] > start[1])))
        g.tube(np.array([main[j], (main[j] + start) / 2 + rng.normal(0, 0.04, 3), start]), [0.013, 0.009, 0.006], tw, 3)
    add_obj(make_mesh("wood", g, mats))


def fetch(url, name):
    p = os.path.join(CACHE, name)
    if not os.path.exists(p):
        req = urllib.request.Request(url, headers={"User-Agent": "asset-build"})
        with urllib.request.urlopen(req) as r, open(p, "wb") as f:
            f.write(r.read())
    return p


def resize_box(a, w, h):
    ys = np.linspace(0, a.shape[0], h + 1).astype(int)
    xs = np.linspace(0, a.shape[1], w + 1).astype(int)
    b = np.add.reduceat(a, ys[:-1], axis=0) / np.diff(ys)[:, None, None]
    return np.add.reduceat(b, xs[:-1], axis=1) / np.diff(xs)[None, :, None]


def value_noise(rng, w, h, fx, fy, octaves=4):
    r = np.zeros((h, w))
    amp = 1.0
    for _ in range(octaves):
        g = rng.random((fy + 2, fx + 2))
        y, x = np.linspace(0, fy, h, endpoint=False), np.linspace(0, fx, w, endpoint=False)
        iy, ix = y.astype(int), x.astype(int)
        ty, tx = smooth(0, 1, y - iy)[:, None], smooth(0, 1, x - ix)[None]
        r += amp * (
            (g[iy][:, ix] * (1 - tx) + g[iy][:, ix + 1] * tx) * (1 - ty)
            + (g[iy + 1][:, ix] * (1 - tx) + g[iy + 1][:, ix + 1] * tx) * ty
        )
        amp *= 0.55
        fx, fy = fx * 2, fy * 2
    return (r - r.min()) / (r.max() - r.min())


def bark_patches():
    """Linear RGB 256x128 patches; the trunk runs along x."""
    base = "https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k"
    res = {}
    for key, tex, target in (("bark_spruce", "pine_bark", 0x6A625B), ("bark_beech", "bark_willow_02", 0x7F7A70)):
        a = to_lin(load_rgba(fetch(f"{base}/{tex}/{tex}_diff_1k.jpg", f"{tex}_diff_1k.jpg"))[..., :3].astype(float))
        a = np.transpose(a, (1, 0, 2))[:512]
        a = resize_box(a, 256, 128)
        lum = a.mean(axis=2, keepdims=True)
        a = (0.25 * a + 0.75 * lum) / lum.mean()
        c = 0.55 if key == "bark_beech" else 0.9
        res[key] = np.array(srgb(target)) * np.clip(1 + (a - 1) * c, 0.25, 2)
    rng = np.random.default_rng(5)
    w = np.array(srgb(0xD3CDBF)) * (0.78 + 0.3 * value_noise(rng, 256, 128, 10, 4))[..., None]
    lent = value_noise(rng, 256, 128, 60, 3, 2) > 0.80  # short dark lines across the trunk
    blotch = value_noise(rng, 256, 128, 18, 5, 3) > 0.80
    dark = np.array(srgb(0x3A332C))
    w[lent] = w[lent] * 0.45 + dark * 0.3
    w[blotch] = dark
    res["bark_birch"] = w
    return res


def stage_atlas():
    atlas = np.zeros((ATLAS, ATLAS, 4), dtype=np.float32)
    meta = {}

    def shoot(key, cx, cy, width):
        x, y, w, h = CELLS[key]
        iw, ih = w - 2 * PAD, h - 2 * PAD
        a = render(os.path.join(TMP, f"card_{key}.png"), iw, ih, ("top", cx, cy, width))
        ys, xs = np.nonzero(a[..., 3] > 0.35)
        # rectangle of the visible content, so cards stay tight
        x0, x1, y0, y1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
        m = width / iw
        meta[key] = dict(
            uv=[(x + PAD + x0) / ATLAS, (y + PAD + y0) / ATLAS, (x + PAD + x1) / ATLAS, (y + PAD + y1) / ATLAS],
            # metres: left, right, bottom, top relative to the origin of the generator
            box=[cx + (x0 - iw / 2) * m, cx + (x1 - iw / 2) * m, cy + (ih / 2 - y1) * m, cy + (ih / 2 - y0) * m],
            cover=float((a[y0:y1, x0:x1, 3] > 0.5).mean()),
        )
        print(f"  {key}: box {np.round(meta[key]['box'], 2)} cover {meta[key]['cover']:.2f}")
        atlas[y : y + h, x : x + w] = finish(np.pad(a, ((PAD, PAD), (PAD, PAD), (0, 0))), 24)
        clear_objects()

    reset()
    for i in range(2):
        mat = albedo_material("n", 0.25, 0.3, 1.2)
        g = spruce_bough(np.random.default_rng(10 + i))
        if i:  # the second card is the side view: up is +X
            v, f, c = g.arrays()
            g = Geo()
            g.add(np.stack([v[:, 2], v[:, 1], -v[:, 0]], 1), f, c)
        add_obj(make_mesh("b", g, mat))
        shoot(f"spruce{i}", -0.35 if i else 0, 1.53, 1.68)
    reset()
    add_obj(make_mesh("b", larch_bough(np.random.default_rng(20)), albedo_material("n", 0.2, 0.45, 1.0)))
    shoot("larch", 0, 1.45, 1.6)
    reset()
    add_obj(make_mesh("b", birch_spray(np.random.default_rng(30)), albedo_material("n", 0.2, 0.45, 1.0)))
    shoot("birch", 0, -0.72, 1.36)
    for i, kind in enumerate(("beech", "oak", "fruit", "bush")):
        reset()
        R = 1.5 if kind in ("beech", "oak") else 0.95
        fan_card(np.random.default_rng(40 + i), kind, albedo_material("n", 0.35, 0.3, 1.1), R, 24 if R > 1 else 18)
        shoot(kind, 0, 0.06 * R, 2 * R * 1.06)
    for key, a in bark_patches().items():
        x, y, w, h = CELLS[key]
        atlas[y : y + h, x : x + w, :3] = to_srgb(a)
        atlas[y : y + h, x : x + w, 3] = 1
        meta[key] = dict(uv=[(x + 3) / ATLAS, (y + 3) / ATLAS, (x + w - 3) / ATLAS, (y + h - 3) / ATLAS])
    save_image(out("leaves.webp"), atlas, 82)
    np.save(os.path.join(TMP, "atlas.npy"), atlas)
    json.dump(meta, open(os.path.join(TMP, "cards.json"), "w"))


# ------------------------------------------------------------------------------------------------ trees

# H height, R crown radius, z0 crown base (m, natural size)
TREES = {
    "spruce_a": dict(H=28.0, R=3.7, z0=2.2, conifer="spruce", bark="bark_spruce", trunk=0.30),
    "spruce_b": dict(H=17.0, R=3.7, z0=0.35, conifer="spruce", bark="bark_spruce", trunk=0.24),
    "larch": dict(H=24.0, R=3.9, z0=3.4, conifer="larch", bark="bark_spruce", trunk=0.27),
    "beech": dict(H=21.0, R=7.2, z0=3.2, bark="bark_beech", trunk=0.36, lobes=34, lobe_r=(1.7, 2.5), n=1500, cards=150, card=1.45),
    "oak": dict(H=18.0, R=7.7, z0=3.0, bark="bark_beech", trunk=0.48, lobes=30, lobe_r=(1.8, 2.7), n=1500, cards=150, card=1.5),
    "fruit": dict(H=6.5, R=3.0, z0=1.6, bark="bark_beech", trunk=0.15, lobes=16, lobe_r=(0.75, 1.15), n=420, cards=120, card=0.9),
    "birch": dict(H=17.0, R=3.3, z0=2.6, bark="bark_birch", trunk=0.17, lobes=26, lobe_r=(0.9, 1.4), n=620, cards=140, card=1.2),
    "bush": dict(H=3.6, R=2.12, z0=0.15, bark="bark_beech", trunk=0.05, lobes=13, lobe_r=(0.6, 0.9), n=300, cards=45, card=1.0),
}
KINDS = list(TREES)


def profile(kind, u):
    """Crown radius over R at relative crown height u (0 bottom, 1 top) for the broad-leaved types."""
    pts = {
        "beech": ((0, 0.50), (0.15, 0.86), (0.35, 1.0), (0.6, 0.90), (0.8, 0.64), (0.93, 0.34), (1, 0.1)),
        "oak": ((0, 0.48), (0.15, 0.92), (0.38, 1.0), (0.62, 0.92), (0.82, 0.68), (0.94, 0.38), (1, 0.1)),
        "fruit": ((0, 0.5), (0.2, 0.92), (0.45, 1.0), (0.7, 0.86), (0.9, 0.5), (1, 0.15)),
        "birch": ((0, 0.52), (0.15, 0.86), (0.35, 1.0), (0.6, 0.80), (0.8, 0.52), (0.92, 0.28), (1, 0.06)),
        "bush": ((0, 0.70), (0.25, 1.0), (0.55, 0.95), (0.8, 0.68), (1, 0.2)),
    }[kind]
    return np.interp(u, [p[0] for p in pts], [p[1] for p in pts])


def cone_r(t, z):
    """Crown radius of a conifer at height z (m)."""
    u = np.clip((np.asarray(z, float) - t["z0"]) / (t["H"] - t["z0"]), 0, 1)
    if t["conifer"] == "larch":
        return t["R"] * ((1 - u) ** 0.8 * (0.62 + 0.38 * smooth(0, 0.22, u)) + 0.02)
    return t["R"] * ((1 - u) ** 0.84 * (0.72 + 0.28 * smooth(0, 0.14, u)) + 0.02)


def crown_normal(kind, p, lobe=None):
    """Soft shading normal at points p (n,3): away from the crown axis/centre, bulging per lobe."""
    t = TREES[kind]
    if "conifer" in t:
        r = np.maximum(cone_r(t, p[:, 2]), 0.25)
        n = np.stack([p[:, 0] / r, p[:, 1] / r, np.full(len(p), 0.5)], 1)
        k = np.linalg.norm(n[:, :2], axis=1, keepdims=True)
        n[:, :2] *= np.minimum(1, 1.0 / np.maximum(k, 1e-6))
        return norm(n)
    c = np.array([0, 0, t["z0"] + 0.42 * (t["H"] - t["z0"])])
    a = (p - c) / np.array([t["R"], t["R"], 0.58 * (t["H"] - t["z0"])])
    b = (p - lobe) / t["lobe_r"][1]
    return norm(a * 0.75 + b * 0.4 + [0, 0, 0.22])


def conifer_boughs(kind, rng, n, dense=0.38):
    """(pos, dir, up, length) of n boughs on a spiral; the uneven outline depends on the type only, not on n."""
    t = TREES[kind]
    sh = np.random.default_rng(77 + KINDS.index(kind))
    grid = sh.normal(0, 1, (18, 9))
    H, z0 = t["H"], t["z0"]
    P, D, U, L = [], [], [], []
    q = (np.arange(n) + 0.5) / n
    for i, ui in enumerate(((1 - dense) * q + dense * q**2) * 0.955):  # denser at the bottom, where the crown is wide
        a = i * 2.39996 + rng.normal(0, 0.22)
        ui = float(np.clip(ui + rng.normal(0, 0.012), 0, 0.96))
        z = z0 + (H - z0) * ui
        g = grid[int(ui * 17.99), int((a % TAU) / TAU * 8.99)]
        r = float(cone_r(t, z)) * (1 + (0.10 if t["conifer"] == "spruce" else 0.17) * g) * rng.uniform(0.86, 1.08)
        if t["conifer"] == "spruce":
            pitch = np.interp(ui, [0, 0.35, 0.65, 0.85, 1], [-0.45, -0.25, 0.08, 0.55, 1.05])
        else:
            pitch = np.interp(ui, [0, 0.4, 0.75, 1], [-0.18, 0.02, 0.4, 1.0])
        pitch += rng.normal(0, 0.07)
        d = np.array([math.cos(a) * math.cos(pitch), math.sin(a) * math.cos(pitch), math.sin(pitch)])
        P.append((0, 0, z))
        D.append(d)
        U.append((0, 0, 1))
        L.append(max(r / max(math.cos(pitch), 0.6), 0.032 * H))
    return np.array(P), np.array(D), np.array(U, float), np.array(L)


def crown(kind):
    """Lobes and leaf spray positions of a broad-leaved tree: (lobe centres, radii, points, lobe of point)."""
    t = TREES[kind]
    rng = np.random.default_rng(100 + KINDS.index(kind))
    H, z0, R = t["H"], t["z0"], t["R"]
    C, S = [], []
    n = t["lobes"]
    for i in range(n):
        u = ((i + 0.5) / n) ** 0.85
        a = i * 2.39996 + rng.normal(0, 0.3)
        s = rng.uniform(*t["lobe_r"]) * (1 - 0.32 * u)
        rr = max(0.0, float(profile(kind, u)) * R * rng.uniform(0.88, 1.08) - s * 0.92)
        z = z0 + s * 0.65 + (H - z0 - s * 1.55) * u
        C.append((rr * math.cos(a), rr * math.sin(a), z))
        S.append(s)
    m = n // 4  # fill the inside so that one does not look through the tree
    for i in range(m):
        u = (i + 0.5) / m
        a = i * 2.4
        rr = float(profile(kind, u)) * R * 0.32
        C.append((rr * math.cos(a), rr * math.sin(a), z0 + (H - z0) * (0.12 + 0.68 * u)))
        S.append(t["lobe_r"][1])
    C, S = np.array(C), np.array(S)
    pts, own = [], []
    w = S**2 / np.sum(S**2)
    while len(pts) < t["n"]:
        k = rng.choice(len(C), p=w)
        d = norm(rng.normal(0, 1, 3))
        if d[2] < -0.35 and rng.random() < 0.75:
            continue
        p = C[k] + d * S[k] * rng.uniform(0.72, 1.0)
        if p[2] < z0 * 0.8 or p[2] > H - 0.15:
            continue
        depth = np.max(1 - np.linalg.norm(p - C, axis=1) / S)
        if depth > 0.45 and rng.random() < 0.8:
            continue
        pts.append(p)
        own.append(k)
    return C, S, np.array(pts), np.array(own)


def grow(kind, targets, rng):
    """Space colonisation: nodes (n,3), parent index, radius."""
    t = TREES[kind]
    H, z0 = t["H"], t["z0"]
    step = H * 0.022
    top = z0 + (H - z0) * {"beech": 0.42, "oak": 0.18, "fruit": 0.1, "birch": 0.8, "bush": 0.05}[kind]
    k = max(3, int(top / step))
    lean = rng.normal(0, 0.012, 2)
    z = np.linspace(0, top, k)
    bend = rng.normal(0, 0.004 * H, 2)
    P = [np.array([lean[0] * q + bend[0] * math.sin(q / top * 5), lean[1] * q + bend[1] * math.sin(q / top * 4), q]) for q in z]
    par = [-1, *range(k - 1)]
    A = targets.copy()
    for _ in range(140):
        if len(A) == 0:
            break
        N = np.array(P)
        d = np.linalg.norm(A[:, None] - N[None], axis=2)
        # leave the trunk upwards: nodes far below a target are a bad place to branch off
        d2 = d + 0.55 * np.maximum(0, (A[:, None, 2] - N[None, :, 2]) - 0.75 * d)
        near = np.argmin(d2, axis=1)
        grown = False
        for q in np.unique(near):
            v = norm(A[near == q] - N[q]).sum(axis=0) + rng.normal(0, 0.25, 3)
            if par[q] >= 0:
                v = norm(v) + 0.5 * norm(N[q] - N[par[q]])
            new = N[q] + norm(v) * step
            if np.min(np.linalg.norm(N - new, axis=1)) < step * 0.4:
                continue
            P.append(new)
            par.append(int(q))
            grown = True
        N = np.array(P)
        A = A[np.min(np.linalg.norm(A[:, None] - N[None], axis=2), axis=1) > step * 1.4]
        if not grown:
            break
    P, par = np.array(P), np.array(par)
    e = 2.3
    acc = np.full(len(P), 0.0)
    kids = np.bincount(par[par >= 0], minlength=len(P))
    acc[kids == 0] = 1
    for i in range(len(P) - 1, 0, -1):
        acc[par[i]] += acc[i]
    r = acc ** (1 / e)
    r = r / r[0] * t["trunk"]
    r[P[:, 2] < z0 * 0.4] *= 1.0
    foot = smooth(0.05 * H, 0, P[:, 2]) * (np.arange(len(P)) < k)
    return P, par, r * (1 + 0.45 * foot)


def tree_data(kind):
    """Everything both levels of detail are built from."""
    t = TREES[kind]
    rng = np.random.default_rng(200 + KINDS.index(kind))
    if "conifer" in t:
        z = np.linspace(-0.02 * t["H"], t["H"] * 0.985, 14)
        r = t["trunk"] * (1 - np.clip(z / t["H"], 0, 1)) ** 0.9 * (1 + 0.5 * smooth(0.05 * t["H"], 0, z)) + 0.012
        w = np.stack([0.03 * np.sin(z * 0.35), 0.03 * np.cos(z * 0.3) - 0.03, z], 1)
        dens = dict(spruce_a=400, spruce_b=300, larch=250)[kind]
        return dict(trunk=(w, r), boughs=conifer_boughs(kind, rng, dens))
    C, S, pts, own = crown(kind)
    sub = pts[rng.permutation(len(pts))[:420]]
    P, par, r = grow(kind, sub, rng)
    P[0, 2] = -0.02 * t["H"]
    return dict(lobes=(C, S), pts=pts, own=own, wood=(P, par, r))


def turn(a, ang):
    c, s = math.cos(ang), math.sin(ang)
    return np.asarray(a) @ np.array([[c, s, 0], [-s, c, 0], [0, 0, 1.0]])


def tree_material(name, kind, normals, wood=False):
    """Unlit albedo with occlusion, or the view-aligned shading normal (x right, y up, z to the viewer) x0.5+0.5."""
    t = TREES[kind]
    H = t["H"]
    if not normals:
        N = Nodes(name)
        a = N.n("ShaderNodeAttribute", attribute_name="Col")
        ao = N.n("ShaderNodeAmbientOcclusion", samples=8)
        ao.inputs["Distance"].default_value = 0.09 * H if "conifer" not in t else 0.05 * H
        k = N.m("POWER", ao.outputs["AO"], 1.1)
        k = N.m("MULTIPLY_ADD", k, 0.76, 0.24)
        z = N.n("ShaderNodeSeparateXYZ")
        N.link(N.n("ShaderNodeNewGeometry").outputs["Position"], z.inputs[0])
        g = N.m("MULTIPLY_ADD", N.m("MINIMUM", N.m("MAXIMUM", N.m("DIVIDE", z.outputs[2], H), 0.0), 1.0), 0.3, 0.76)
        k = N.m("MULTIPLY", k, g)
        rnd = N.n("ShaderNodeObjectInfo").outputs["Random"]
        k = N.m("MULTIPLY", k, N.m("MULTIPLY_ADD", rnd, 0.3, 0.85))
        return N.emit(N.vec("SCALE", a.outputs["Color"], scale=k))
    N = Nodes(name)
    geo = N.n("ShaderNodeNewGeometry")
    p = geo.outputs["Position"]
    if wood:
        n = geo.outputs["Normal"]
    elif "conifer" in t:
        sep = N.n("ShaderNodeSeparateXYZ")
        N.link(p, sep.inputs[0])
        ramp = N.n("ShaderNodeFloatCurve")  # crown radius over height, sampled from cone_r
        cv = ramp.mapping.curves[0]
        zs = np.linspace(0, 1, 9)
        rs = np.maximum(cone_r(t, zs * H), 0.25) / 5
        cv.points[0].location, cv.points[1].location = (0, rs[0]), (1, rs[-1])
        for a, b in list(zip(zs, rs))[1:-1]:
            cv.points.new(a, b)
        ramp.mapping.update()
        N.link(N.m("DIVIDE", sep.outputs[2], H), ramp.inputs[1])
        inv = N.m("DIVIDE", 0.2, ramp.outputs[0])
        xy = N.vec("SCALE", N.vec("MULTIPLY", p, (1, 1, 0)), scale=inv)
        ln = N.vec("LENGTH", xy)
        xy = N.vec("SCALE", xy, scale=N.m("DIVIDE", 1.0, N.m("MAXIMUM", ln, 1.0)))
        n = N.vec("NORMALIZE", N.vec("ADD", xy, (0, 0, 0.5)))
    else:
        zc = t["z0"] + 0.42 * (H - t["z0"])
        q = 0.58 * (H - t["z0"])
        a = N.vec("MULTIPLY", N.vec("SUBTRACT", p, (0, 0, zc)), (0.75 / t["R"], 0.75 / t["R"], 0.75 / q))
        # lobe centre travels in the object colour, 1/64 m units round 0.5
        col = N.n("ShaderNodeObjectInfo").outputs["Color"]
        lobe = N.vec("SCALE", N.vec("SUBTRACT", col, (0.5, 0.5, 0.5)), scale=64.0)
        b = N.vec("SCALE", N.vec("SUBTRACT", p, lobe), scale=0.4 / t["lobe_r"][1])
        n = N.vec("NORMALIZE", N.vec("ADD", N.vec("ADD", a, b), (0, 0, 0.22)))
    if not wood:
        n = N.vec("NORMALIZE", N.vec("ADD", N.vec("SCALE", n, scale=0.78), N.vec("SCALE", geo.outputs["Normal"], scale=0.22)))
    s = N.n("ShaderNodeSeparateXYZ")
    N.link(n, s.inputs[0])
    cmb = N.n("ShaderNodeCombineXYZ")
    N.link(s.outputs[0], cmb.inputs[0])
    N.link(s.outputs[2], cmb.inputs[1])
    N.link(N.m("MULTIPLY", s.outputs[1], -1.0), cmb.inputs[2])
    return N.emit(N.vec("MULTIPLY_ADD", cmb.outputs[0], (0.5, 0.5, 0.5), (0.5, 0.5, 0.5)))


def spray_geos(kind):
    t = TREES[kind]
    if t.get("conifer") == "spruce":
        return [spruce_bough(np.random.default_rng(10 + i), dens=170) for i in range(2)], 3.08
    if t.get("conifer") == "larch":
        return [larch_bough(np.random.default_rng(20 + i)) for i in range(2)], 2.83
    if kind == "birch":
        return [birch_spray(np.random.default_rng(30 + i)) for i in range(3)], 1.0
    return [broad_spray(np.random.default_rng(300 + i), kind) for i in range(3)], 1.0


def build_high(kind, data, ang, mat, wood_mat):
    """High-detail tree turned by ang about its axis."""
    t = TREES[kind]
    geos, unit = spray_geos(kind)
    meshes = [make_mesh(f"s{i}", g, mat) for i, g in enumerate(geos)]
    rng = np.random.default_rng(400 + KINDS.index(kind))
    wood = Geo()
    bark = np.array(srgb({"bark_spruce": 0x5E554E, "bark_beech": 0x77726A, "bark_birch": 0xC9C3B6}[t["bark"]]))
    if "conifer" in t:
        w, r = data["trunk"]
        wood.tube(turn(w, ang), r, bark, 8)
        P, D, U, L = data["boughs"]
        fr = frames(turn(D, ang), U)
        # roll a little about the bough axis, thinner boughs near the top
        for i in range(len(P)):
            rl = rng.normal(0, 0.3)
            f = fr[i] @ np.array([[math.cos(rl), 0, math.sin(rl)], [0, 1, 0], [-math.sin(rl), 0, math.cos(rl)]])
            wd = min(1.25, max(1.0, 1.25 - 0.1 * L[i]))
            add_obj(meshes[i % 2], f @ np.diag([wd, 1, 1]), P[i], L[i] / unit)
        # leader
        add_obj(meshes[0], frames([[0.02, 0, 1]], [0, -1, 0])[0], (0, 0, t["H"] - 1.5), 1.5 / unit)
    else:
        P, par, r = data["wood"]
        P = turn(P, ang)
        k = par >= 0
        col = np.tile(bark, (k.sum(), 1))
        thin = r[k] < (0.03 if kind == "birch" else 0)
        col[thin] = srgb(0x55463A)
        wood.segments(P[par[k]], P[k], np.maximum(r[par[k]], 0.008), np.maximum(r[k], 0.006), col, 6)
        C, S = data["lobes"]
        C = turn(C, ang)
        pts = turn(data["pts"], ang)
        own = data["own"]
        size = {"fruit": 0.72, "bush": 0.62, "birch": 1.0}.get(kind, 1.12)
        for i, p in enumerate(pts):
            o = C[own[i]]
            out_d = norm(p - o)
            colr = (*(o / 64 + 0.5), 1)
            s = size * rng.uniform(0.8, 1.2)
            if kind == "birch":
                a = math.atan2(out_d[1], out_d[0]) + rng.normal(0, 0.8)
                f = frames([[0.12 * math.cos(a), 0.12 * math.sin(a), 1]], [math.cos(a), math.sin(a), 0])[0]
                add_obj(meshes[i % 3], f, p + [0, 0, 0.45 * s], s, colr)
                continue
            d = norm(out_d * 0.8 + norm(p * [1, 1, 0]) * 0.35 + rng.normal(0, 0.38, 3) + [0, 0, 0.12])
            u = norm(out_d * 0.75 + np.array([0, 0, 0.7]) + rng.normal(0, 0.35, 3))
            f = frames(d[None], u)[0]
            add_obj(meshes[i % 3], f, p - d * 0.7 * s, s, colr)
    add_obj(make_mesh("wood", wood, wood_mat))


# ---------------------------------------------------------------- impostor atlas

IMP_W, IMP_H = 2048, 1024
# cell sizes in px (two views each); rows are packed left to right
IMP_CELLS = {
    "spruce_a": (180, 512), "spruce_b": (268, 512), "larch": (218, 512), "birch": (256, 512),
    "beech": (384, 512), "oak": (440, 460), "fruit": (190, 200), "bush": (190, 142),
}
IMP_PAD = 6


def pack_impostors():
    pos, x = {}, 0
    for k in ("spruce_a", "spruce_b", "larch", "birch"):
        for v in range(2):
            pos[(k, v)] = (x, 0)
            x += IMP_CELLS[k][0]
    x = 0
    for k in ("beech", "oak"):
        for v in range(2):
            pos[(k, v)] = (x, 512)
            x += IMP_CELLS[k][0]
    for v in range(2):
        pos[("fruit", v)] = (x + 200 * v, 512)
        pos[("bush", v)] = (x + 200 * v, 512 + 210)
    return pos


def cell_metres(kind):
    """Metres shown across a cell (inner width, inner height) and its bottom height."""
    w, h = IMP_CELLS[kind]
    H = TREES[kind]["H"]
    ih = H * 1.045
    iw = ih * (w - 2 * IMP_PAD) / (h - IMP_PAD)
    return iw, ih, -0.02 * H


def stage_trees():
    only = os.environ.get("FLORA_KINDS")
    kinds = only.split(",") if only else KINDS
    cards = json.load(open(os.path.join(TMP, "cards.json")))
    pos = pack_impostors()
    path_a, path_n = os.path.join(TMP, "imp.npy"), os.path.join(TMP, "impn.npy")
    if only and os.path.exists(path_a):
        A, B = np.load(path_a), np.load(path_n)
        lods = np.load(os.path.join(TMP, "lods.npy"), allow_pickle=True).item()
    else:
        A = np.zeros((IMP_H, IMP_W, 4), np.float32)
        B = np.zeros((IMP_H, IMP_W, 4), np.float32)
        lods = {}
    reset()
    info = {}
    for kind in kinds:
        data = tree_data(kind)
        iw, ih, zb = cell_metres(kind)
        w, h = IMP_CELLS[kind]
        pw, ph = w - 2 * IMP_PAD, h - IMP_PAD
        views = []
        for v in range(2):
            x, y = pos[(kind, v)]
            for normals in (False, True):
                mat = tree_material("m", kind, normals)
                build_high(kind, data, v * math.pi / 2, mat, tree_material("w", kind, True, True) if normals else mat)
                img = render(os.path.join(TMP, f"imp_{kind}_{v}{'n' if normals else ''}.png"), pw, ph,
                             ("front", 0, zb, iw), 24 if normals else SAMPLES, raw=normals)
                clear_objects()
                bpy.ops.outliner.orphans_purge(do_recursive=True)
                if normals:
                    img[..., 3] = views[-1][..., 3]
                    img[img[..., 3] < 0.02, :3] = (0.5, 0.75, 0.9)
                    B[y : y + h, x : x + w] = finish(np.pad(img, ((IMP_PAD, 0), (IMP_PAD, IMP_PAD), (0, 0))), 24)
                else:
                    views.append(img)
                    A[y : y + h, x : x + w] = finish(np.pad(img, ((IMP_PAD, 0), (IMP_PAD, IMP_PAD), (0, 0))), 24)
        a = views[0][..., 3] > 0.5
        xs = np.nonzero(a.any(axis=0))[0]
        print(f"  {kind}: covers px {xs.min()}..{xs.max()} of {pw}, top row {np.nonzero(a.any(axis=1))[0].min()}")
        lods[kind] = lod0(kind, data, cards, views)
    np.save(path_a, A)
    np.save(path_n, B)
    np.save(os.path.join(TMP, "lods.npy"), lods, allow_pickle=True)
    save_image(out("tree-impostors.webp"), A, 84)
    save_image(out("tree-impostors-n.webp"), B[..., :3], 84)
    write_glb(out("trees.glb"), {k: lods[k] for k in KINDS if k in lods})
    meta = {}
    for kind in KINDS:
        w, h = IMP_CELLS[kind]
        iw, ih, zb = cell_metres(kind)
        H = TREES[kind]["H"]
        cells = []
        for v in range(2):
            x, y = pos[(kind, v)]
            cells.append([(x + IMP_PAD) / IMP_W, (y + IMP_PAD) / IMP_H, (x + w - IMP_PAD) / IMP_W, (y + h) / IMP_H])
        meta[kind] = dict(cells=[[round(q, 6) for q in c] for c in cells], w=round(iw / H, 5), y0=-0.02, y1=1.025,
                          height=H, radius=round(TREES[kind]["R"] / H, 4))
    merge_json("trees", meta)


def merge_json(key, value):
    p = out("flora.json")
    j = json.load(open(p)) if os.path.exists(p) else {}
    j[key] = value
    with open(p, "w") as f:
        json.dump(j, f, indent=1, sort_keys=True)
        f.write("\n")


# ---------------------------------------------------------------- LOD0


class Lod:
    """Indexed mesh in metres (Blender axes): position, uv, normal, occlusion/tint, flexibility."""

    def __init__(self):
        self.p, self.uv, self.n, self.ao, self.fx, self.i, self.k = [], [], [], [], [], [], 0
        self.leafy = []

    def add(self, p, uv, n, ao, fx, idx, leafy):
        m = len(p)
        for dst, v in ((self.p, p), (self.uv, uv), (self.n, n)):
            dst.append(np.asarray(v, float))
        self.ao.append(np.broadcast_to(np.asarray(ao, float), (m,)))
        self.fx.append(np.broadcast_to(np.asarray(fx, float), (m,)))
        self.leafy.append(np.full(m, leafy))
        self.i.append(np.asarray(idx, int) + self.k)
        self.k += m

    def tube(self, pts, r, sides, uv, ao, fx):
        pts = np.asarray(pts, float)
        d = norm(np.gradient(pts, axis=0))
        fr = frames(d, [0.13, 0.97, 0.21])
        a = np.arange(sides + 1) / sides * TAU
        ring = np.cos(a)[None, :, None] * fr[:, None, :, 0] + np.sin(a)[None, :, None] * fr[:, None, :, 2]
        v = pts[:, None] + ring * np.asarray(r)[:, None, None]
        m = len(pts)
        u = np.where(np.arange(m) % 2 == 0, uv[0], uv[2])[:, None].repeat(sides + 1, 1)
        w = (uv[1] + (uv[3] - uv[1]) * np.abs(2 * np.arange(sides + 1) / sides - 1))[None].repeat(m, 0)
        idx = []
        for i in range(m - 1):
            for j in range(sides):
                p, q = i * (sides + 1) + j, (i + 1) * (sides + 1) + j
                idx += [(p, p + 1, q), (p + 1, q + 1, q)]
        one = np.ones(sides + 1)
        self.add(v.reshape(-1, 3), np.stack([u, w], -1).reshape(-1, 2), ring.reshape(-1, 3),
                 (np.broadcast_to(ao, (m,))[:, None] * one).ravel(), (np.broadcast_to(fx, (m,))[:, None] * one).ravel(), idx, False)

    def arrays(self):
        return dict(p=np.concatenate(self.p), uv=np.concatenate(self.uv), n=np.concatenate(self.n), ao=np.concatenate(self.ao),
                    fx=np.concatenate(self.fx), i=np.concatenate(self.i), leafy=np.concatenate(self.leafy))


def lod0(kind, data, cards, views):
    t = TREES[kind]
    H = t["H"]
    rng = np.random.default_rng(500 + KINDS.index(kind))
    L = Lod()
    bark = cards[t["bark"]]["uv"]
    if "conifer" in t:
        w, r = data["trunk"]
        k = [0, 2, 8, 13]
        L.tube(w[k], r[k], 5, bark, [0.75, 0.4, 0.3, 0.3], [0, 0, 0, 0])
        conf = dict(spruce_a=103, spruce_b=96, larch=96)[kind]
        P, D, U, Ln = conifer_boughs(kind, rng, conf, 0.12)
        fr = frames(D, U)
        for i in range(len(P)):
            spruce = t["conifer"] == "spruce"
            u = np.clip((P[i][2] - t["z0"]) / (H - t["z0"]), 0, 1)
            inner = 0.42 + 0.2 * u
            # side view on a plane through the trunk axis, top view tilted down like a roof tile
            for side in (True, False):
                c = cards[("spruce1" if side else "spruce0") if spruce else "larch"]
                x0, x1, y0, y1 = c["box"]
                k = Ln[i] * 1.04 / (y1 - y0)
                uv = c["uv"]
                f = fr[i]
                if side:
                    ax, sc = f[:, 2], 1.75 if spruce else 1.15
                    dr = f[:, 1]
                else:
                    ax, sc = f[:, 0], 1.55 if spruce else 1.4
                    tilt = 0.42 if u < 0.75 else 0.15
                    dr = f[:, 1] * math.cos(tilt) - f[:, 2] * math.sin(tilt)
                    if rng.random() < 0.5:
                        uv = [uv[2], uv[1], uv[0], uv[3]]
                sc = max(sc * k, 0.05 * H / (x1 - x0) * (1 - 0.3 * u))
                p = np.array([P[i] + ax * x * sc + dr * y * k for y in (max(y0, 0), y1) for x in (x0, x1)])
                L.add(p, [(uv[0], uv[3]), (uv[2], uv[3]), (uv[0], uv[1]), (uv[2], uv[1])], crown_normal(kind, p),
                      [inner, inner, 1.0, 1.0], [0.1, 0.1, 0.9, 0.9], [(0, 1, 2), (1, 3, 2)], True)
        c = cards["spruce0" if t["conifer"] == "spruce" else "larch"]
        x0, x1, y0, y1 = c["box"]
        ln = 1.6
        for a in (0.3, 0.3 + math.pi / 2):
            d = np.array([math.cos(a), math.sin(a), 0]) * (x1 - x0) / 2 * ln / (y1 - y0) * 0.9
            b = np.array([0, 0, H - ln])
            p = np.array([b - d, b + d, b - d + [0, 0, ln], b + d + [0, 0, ln]])
            uv = c["uv"]
            L.add(p, [(uv[0], uv[3]), (uv[2], uv[3]), (uv[0], uv[1]), (uv[2], uv[1])], crown_normal(kind, p), 0.95, [0.1, 0.1, 0.4, 0.4],
                  [(0, 1, 2), (1, 3, 2)], True)
    else:
        lod0_wood(kind, data, L, bark)
        C, S = data["lobes"]
        pts, own = data["pts"], data["own"]
        n = t["cards"]
        # farthest-point subset of the leaf sprays, then centres of what is nearest to each
        pick = [int(np.argmax(pts[:, 2]))]
        dist = np.linalg.norm(pts - pts[pick[0]], axis=1)
        while len(pick) < n:
            pick.append(int(np.argmax(dist)))
            dist = np.minimum(dist, np.linalg.norm(pts - pts[pick[-1]], axis=1))
        near = np.argmin(np.linalg.norm(pts[:, None] - pts[pick][None], axis=2), axis=1)
        c = cards[kind]
        x0, x1, y0, y1 = c["box"]
        asp = (x1 - x0) / (y1 - y0)
        ctr = np.array([0, 0, t["z0"] + 0.4 * (H - t["z0"])])
        for j in range(n):
            q = pts[near == j].mean(axis=0) * 0.5 + pts[pick[j]] * 0.5
            lobe = C[own[pick[j]]]
            o = norm(norm(q - lobe) + 0.7 * norm(q - ctr))
            half = t["card"] * rng.uniform(0.88, 1.15)
            q = q - o * half * 0.3
            if kind == "birch":
                a = math.atan2(o[1], o[0]) + math.pi / 2 + rng.normal(0, 0.75)
                sx = np.array([math.cos(a), math.sin(a), 0])
                sy = norm(np.array([0, 0, 1.0]) + 0.18 * np.array([-q[0], -q[1], 0]) / t["R"])
            else:
                nrm = norm(o + rng.normal(0, 0.55, 3))
                if j % 3 == 0:  # some stand on edge, so the outline is leafy too
                    nrm = norm(np.cross(o, rng.normal(0, 1, 3)))
                    q = q - o * half * 0.35
                f = frames(np.cross(nrm, rng.normal(0, 1, 3))[None], nrm)[0]
                sy = f[:, 1]
                if sy[2] < -0.2:
                    sy = -sy
                sx = norm(np.cross(sy, nrm))
            if rng.random() < 0.5:
                sx = -sx
            hx, hy = half * min(1, asp), half * min(1, 1 / asp)
            if kind == "birch":
                hx, hy = half * 0.85, half * 0.95
            p = np.array([q - sx * hx - sy * hy, q + sx * hx - sy * hy, q - sx * hx + sy * hy, q + sx * hx + sy * hy])
            p[:, 2] = np.maximum(p[:, 2], 0.05)
            uv = c["uv"]
            depth = np.linalg.norm((p - ctr) / [t["R"], t["R"], 0.6 * (H - t["z0"])], axis=1)
            ld = np.linalg.norm(p - lobe, axis=1) / t["lobe_r"][1]
            up = np.clip((p[:, 2] - lobe[2]) / t["lobe_r"][1], -1, 1)
            ao = (0.45 + 0.55 * smooth(0.35, 1.0, depth)) * (0.7 + 0.3 * smooth(0.3, 1.1, ld)) * (0.88 + 0.17 * up)
            fx = np.array([0.75, 0.75, 1, 1]) if kind != "birch" else np.array([1.0, 1.0, 0.25, 0.25])
            L.add(p, [(uv[0], uv[3]), (uv[2], uv[3]), (uv[0], uv[1]), (uv[2], uv[1])], crown_normal(kind, p, lobe), ao, fx,
                  [(0, 1, 2), (1, 3, 2)], True)
    m = L.arrays()
    calibrate(kind, m, views[0])
    m["p"] = m["p"] / H
    return m


def lod0_wood(kind, data, L, bark):
    """Trunk along the thickest path and the biggest side limbs, from the grown skeleton."""
    P, par, r = data["wood"]
    H = TREES[kind]["H"]
    kids = [[] for _ in P]
    for i, q in enumerate(par):
        if q >= 0:
            kids[q].append(i)

    def path(i):
        p = [i]
        while kids[p[-1]]:
            p.append(max(kids[p[-1]], key=lambda k: r[k]))
        return p

    trunk = path(0)
    nt = dict(beech=5, oak=5, fruit=4, birch=6, bush=0)[kind]
    limbs = dict(beech=6, oak=6, fruit=5, birch=2, bush=5)[kind]
    used = set(trunk)
    if nt:
        cut = [i for i in trunk if P[i][2] < H * 0.82]
        sel = [cut[int(round(k))] for k in np.linspace(0, len(cut) - 1, nt) ** 1.0]
        L.tube(P[sel], np.maximum(r[sel], 0.03), 5, bark, np.linspace(0.8, 0.5, nt), 0.0)
    starts = sorted((i for q in trunk for i in kids[q] if i not in used), key=lambda i: -r[i])[:limbs]
    for s in starts:
        p = [int(par[s])] + path(s)
        p = p[: max(3, int(len(p) * 0.72))]
        sel = [p[0], p[len(p) // 2], p[-1]]
        L.tube(P[sel], np.maximum(r[[s, sel[1], sel[2]]], 0.012), 3, bark, [0.55, 0.55, 0.5], [0, 0.05, 0.1])


def calibrate(kind, m, view):
    """Scales the vertex tint, band by band, until the mesh has the colours of the high-detail render."""
    t = TREES[kind]
    iw, ih, zb = cell_metres(kind)
    hh, ww = view.shape[:2]
    z = m["p"][:, 2]
    zs = np.linspace(0.04, 0.96, 7) * t["H"]
    gain = np.ones((7, 3))
    tint = np.repeat(m["ao"][:, None], 3, axis=1)
    rows = (zb + ih * (1 - (np.arange(hh) + 0.5) / hh))

    def bands(img, leafy_only=True):
        a = img[..., 3] > 0.5
        lin = to_lin(img[..., :3])
        res, cov = [], []
        for q in zs:
            w = np.exp(-(((rows - q) / (0.09 * t["H"])) ** 2))[:, None] * a
            s = w.sum()
            res.append((lin * w[..., None]).sum(axis=(0, 1)) / max(s, 1e-6) if s > 5 else [np.nan] * 3)
            cov.append(s)
        return np.array(res), np.array(cov), a

    want, cw, aw = bands(view)
    bark_gain = 1.0
    for it in range(3):
        g = np.stack([np.interp(z, zs, gain[:, k]) for k in range(3)], 1)
        cur = tint * np.where(m["leafy"][:, None], g, bark_gain)
        me = lod_mesh(m, cur)
        add_obj(me)
        img = render(os.path.join(TMP, f"lod_{kind}.png"), ww, hh, ("front", 0, zb, iw), 16)
        clear_objects()
        got, cg, ag = bands(img)
        if it < 2:
            k = np.where(np.isfinite(want) & np.isfinite(got), want / np.maximum(got, 1e-5), 1)
            gain = np.clip(gain * k, 0.3, 2.4)
            if TREES[kind]["z0"] > 1:
                bark_gain = float(np.clip(bark_gain * k[0].mean(), 0.5, 1.3))
    err = np.nanmean(got / want, axis=1)
    print(f"  {kind}: {len(m['i'])} tris, {len(m['p'])} verts; coverage lod/high {ag.sum() / aw.sum():.2f}, overlap "
          f"{(ag & aw).sum() / (ag | aw).sum():.2f}; brightness by height {np.round(err, 2)} gain {np.round(gain.mean(axis=1), 2)}")
    m["tint"] = cur


def lod_mesh(m, tint):
    """The LOD0 mesh as an unlit Blender object with the foliage atlas."""
    me = bpy.data.meshes.new("lod")
    me.from_pydata(m["p"].tolist(), [], m["i"].tolist())
    uv = me.uv_layers.new(name="uv")
    q = m["uv"][m["i"].ravel()]
    uv.data.foreach_set("uv", np.stack([q[:, 0], 1 - q[:, 1]], 1).astype(np.float32).ravel())
    at = me.attributes.new("Col", "FLOAT_COLOR", "POINT")
    at.data.foreach_set("color", np.concatenate([tint, np.ones((len(tint), 1))], 1).astype(np.float32).ravel())
    N = Nodes("atlas")
    img = bpy.data.images.get("leaves.webp")
    if img is None:
        img = bpy.data.images.load(out("leaves.webp"))
    img.alpha_mode = "CHANNEL_PACKED"
    tx = N.n("ShaderNodeTexImage", image=img)
    uvn = N.n("ShaderNodeUVMap", uv_map="uv").outputs[0]
    N.link(uvn, tx.inputs[0])
    a = N.n("ShaderNodeAttribute", attribute_name="Col")
    e = N.n("ShaderNodeEmission")
    N.link(N.vec("MULTIPLY", tx.outputs[0], a.outputs["Color"]), e.inputs[0])
    mix = N.n("ShaderNodeMixShader")
    # cards seen edge-on are slivers; the app's shader fades them out in the same way
    face = N.m("ABSOLUTE", N.vec("DOT_PRODUCT", N.n("ShaderNodeNewGeometry").outputs["True Normal"], (0, 1, 0)))
    sep = N.n("ShaderNodeSeparateXYZ")
    N.link(uvn, sep.inputs[0])
    is_bark = N.m("MULTIPLY", N.m("LESS_THAN", sep.outputs[1], 0.125), N.m("LESS_THAN", sep.outputs[0], 0.75))
    keep = N.m("MAXIMUM", N.m("GREATER_THAN", face, 0.22), is_bark)
    N.link(N.m("MULTIPLY", N.m("GREATER_THAN", tx.outputs[1], 0.5), keep), mix.inputs[0])
    N.link(N.n("ShaderNodeBsdfTransparent").outputs[0], mix.inputs[1])
    N.link(e.outputs[0], mix.inputs[2])
    o = N.n("ShaderNodeOutputMaterial")
    N.link(mix.outputs[0], o.inputs[0])
    me.materials.append(N.mat)
    return me


def write_glb(path, lods):
    """Hand-written GLB: position f32, normal i8, uv u16, COLOR_0 u8 = (tint rgb / 2, flexibility)."""
    buf = bytearray()
    views, acc, meshes, nodes = [], [], [], []

    def put(a, ctype, kind, normalized, target, **extra):
        while len(buf) % 4:
            buf.append(0)
        views.append(dict(buffer=0, byteOffset=len(buf), byteLength=a.nbytes, target=target,
                          **({"byteStride": a.nbytes // len(a)} if target == 34962 else {})))
        buf.extend(a.tobytes())
        acc.append(dict(bufferView=len(views) - 1, componentType=ctype, count=len(a), type=kind,
                        **({"normalized": True} if normalized else {}), **extra))
        return len(acc) - 1

    for name, m in lods.items():
        yup = lambda v: np.stack([v[:, 0], v[:, 2], -v[:, 1]], 1)  # noqa: E731
        p = yup(m["p"]).astype("<f4")
        n = np.round(norm(yup(m["n"])) * 127).astype("i1")
        n = np.concatenate([n, np.zeros((len(n), 1), "i1")], 1)
        uv = np.round(np.clip(m["uv"], 0, 1) * 65535).astype("<u2")
        col = np.concatenate([m["tint"] / 2, m["fx"][:, None]], 1)
        col = np.round(np.clip(col, 0, 1) * 255).astype("u1")
        at = dict(
            POSITION=put(p, 5126, "VEC3", False, 34962, min=p.min(0).tolist(), max=p.max(0).tolist()),
            NORMAL=put(n, 5120, "VEC3", True, 34962),
            TEXCOORD_0=put(uv, 5123, "VEC2", True, 34962),
            COLOR_0=put(col, 5121, "VEC4", True, 34962),
        )
        idx = put(m["i"].astype("<u2").reshape(-1), 5123, "SCALAR", False, 34963)
        meshes.append(dict(name=name, primitives=[dict(attributes=at, indices=idx, mode=4)]))
        nodes.append(dict(name=name, mesh=len(meshes) - 1))
    while len(buf) % 4:
        buf.append(0)
    j = dict(asset=dict(version="2.0", generator="VeloStube flora.py"), extensionsUsed=["KHR_mesh_quantization"],
             extensionsRequired=["KHR_mesh_quantization"], scene=0, scenes=[dict(nodes=list(range(len(nodes))))], nodes=nodes,
             meshes=meshes, accessors=acc, bufferViews=views, buffers=[dict(byteLength=len(buf))])
    js = json.dumps(j, separators=(",", ":")).encode()
    js += b" " * (-len(js) % 4)
    with open(path, "wb") as f:
        f.write(struct.pack("<4sII", b"glTF", 2, 12 + 8 + len(js) + 8 + len(buf)))
        f.write(struct.pack("<I4s", len(js), b"JSON") + js + struct.pack("<I4s", len(buf), b"BIN\0") + bytes(buf))
    print(f"  {os.path.basename(path)}: {os.path.getsize(path) / 1024:.0f} KB")


# ------------------------------------------------------------------------------------------------ ground cover


def ramp(t, *stops):
    """Colour gradient over t from (position, 0xRRGGBB) stops, linear RGB."""
    x = [q[0] for q in stops]
    c = np.array([srgb(q[1]) for q in stops])
    return np.stack([np.interp(t, x, c[:, k]) for k in range(3)], -1)


GREEN = ((0, 0x4A6129), (0.45, 0x6A8B3A), (1, 0x93AE55))
FRESH = ((0, 0x48662B), (0.45, 0x65903A), (1, 0x8CB352))
ALPINE = ((0, 0x59653A), (0.5, 0x7B8A48), (1, 0xA3A462))
STRAW = ((0, 0x8E7F4C), (0.5, 0xB7A163), (1, 0xD2BE86))


def blades(g, rng, n, width, h, sd, w, stops, lean=0.35, droop=0.25, taper=0.7, depth=0.12, ns=7, edge=0.6, x=None, y=None, var=0.14):
    """Curved strips standing on the ground; returns their centre lines (n, ns, 3)."""
    if x is None:
        x = (rng.beta(1.7, 1.7, n) - 0.5) * width
    if y is None:
        y = rng.uniform(-depth, depth, n)
    n = len(x)
    hh = h * np.clip(rng.normal(1, sd, n), 0.35, 1.5) * (1 - edge * np.abs(2 * x / width) ** 2.5)
    t = np.linspace(0, 1, ns)
    a = rng.uniform(0, TAU, n)
    ln = np.abs(rng.normal(0, lean, n)) + 0.03
    # tufts open outwards
    lx, ly = np.cos(a) * ln + 0.5 * lean * 2 * x / width, np.sin(a) * ln * 0.6
    dz = np.abs(rng.normal(0, droop, n))
    pts = np.stack([x[:, None] + lx[:, None] * hh[:, None] * t**1.9, y[:, None] + ly[:, None] * hh[:, None] * t**1.9,
                    hh[:, None] * (t - dz[:, None] * t**3)], -1)
    yaw = rng.normal(0, 0.75, n)
    side = np.stack([np.cos(yaw), np.sin(yaw), np.zeros(n)], 1)[:, None]
    ww = (w * rng.uniform(0.7, 1.25, n))[:, None] * np.maximum((1 - t) ** taper, 0.05) * np.minimum(1, 0.6 + 1.5 * t)
    l, r = pts - side * ww[..., None] / 2, pts + side * ww[..., None] / 2
    v = np.stack([l, r], 2).reshape(-1, 3)
    f = []
    for i in range(ns - 1):
        f += [(2 * i, 2 * i + 1, 2 * i + 2), (2 * i + 1, 2 * i + 3, 2 * i + 2)]
    f = (np.array(f)[None] + (np.arange(n) * 2 * ns)[:, None, None]).reshape(-1, 3)
    c = np.broadcast_to(ramp(t, *stops)[None], (n, ns, 3)) * np.clip(rng.normal(1, var, (n, 1, 1)), 0.5, 1.6)
    c = c * np.stack([rng.normal(1, 0.07, n), np.ones(n), rng.normal(1, 0.1, n)], -1)[:, None]
    g.add(v, f, np.repeat(c.reshape(-1, 3), 2, axis=0))
    return pts


def stems(g, rng, x, h, w, stops, lean=0.12, y=None, sd=0.08):
    n = len(x)
    return blades(g, rng, n, 1.0, h, sd, w, stops, lean, 0.0, 0.12, x=np.asarray(x, float), edge=0,
                  y=np.asarray(y, float) if y is not None else rng.uniform(-0.1, 0.1, n))


PETAL = leaf([0.14, 0.26, 0.32, 0.3, 0.2], fold=0.1, curl=0.1, stem=0.08)
WIDE = leaf([0.2, 0.42, 0.55, 0.56, 0.42], fold=0.18, curl=-0.25, stem=0.08)
STRAP = leaf([0.09, 0.12, 0.13, 0.12, 0.09], fold=0.05, curl=0.12, stem=0.05)
HERB = leaf([0.16, 0.27, 0.3, 0.24, 0.13], fold=0.2, curl=0.3)


def heads(g, rng, c, axis, petal, n, ln, cup, col, disc=0.0, disc_col=0, var=0.1, wide=1.0):
    """Flowers at c (m,3) facing axis (m,3): n petals of length ln, raised by cup (rad) out of the flower plane."""
    m = len(c)
    fr = frames(np.cross(axis, rng.normal(0, 1, (m, 3))), axis)
    col = np.atleast_2d(np.array(srgb(col)))
    for k in range(n):
        a = TAU * k / n + rng.normal(0, 0.08, m)
        d = fr[:, :, 0] * np.cos(a)[:, None] + fr[:, :, 1] * np.sin(a)[:, None]
        q = rng.normal(cup, 0.1, m)[:, None]
        dd = d * np.cos(q) + fr[:, :, 2] * np.sin(q)
        nn = fr[:, :, 2] * np.cos(q) - d * np.sin(q)
        s = ln * rng.uniform(0.85, 1.1, m)
        g.instances(petal, c + d * disc * 0.5, frames(dd, nn), np.stack([s * wide, s, s], 1), col * rng.normal(1, var, (m, 1)))
    if disc:
        sc = np.stack([np.full(m, disc), np.full(m, disc), np.full(m, disc * 0.55)], 1)
        g.instances(BALL, c, fr, sc, np.array([srgb(disc_col)]) * rng.normal(1, 0.08, (m, 1)))


def look(rng, m, up=0.6, face=0.7, jit=0.35):
    """Flower axes: up and towards the viewer (-Y)."""
    return norm(np.array([0, -face, up]) + rng.normal(0, jit, (m, 3)))


def herbs(g, rng, pts, n, ln, stops, lo=0.05, hi=0.8, wide=1.0):
    """Leaves along stems (m, ns, 3)."""
    m, ns = pts.shape[:2]
    i = rng.integers(0, m, n)
    t = rng.uniform(lo, hi, n)
    k = np.minimum((t * (ns - 1)).astype(int), ns - 2)
    fr_ = (t * (ns - 1) - k)[:, None]
    p = pts[i, k] * (1 - fr_) + pts[i, k + 1] * fr_
    a = rng.uniform(0, TAU, n)
    d = norm(np.stack([np.cos(a), np.sin(a) * 0.6, rng.uniform(0.1, 0.9, n)], 1))
    nn = norm(np.array([0, -0.5, 1.0]) + rng.normal(0, 0.3, (n, 3)))
    s = ln * rng.uniform(0.6, 1.15, n) * (1.1 - 0.6 * t)
    g.instances(HERB, p, frames(d, nn), np.stack([s * wide, s, s], 1), ramp(t, *stops) * rng.normal(1, 0.13, (n, 1)))


def spread(rng, n, w):
    """n stem positions over the width w, evenly jittered."""
    return ((np.arange(n) + 0.5) / n - 0.5 + rng.normal(0, 0.22 / n, n)) * w


def ears(g, rng, tips, dirs, ln, r, rows, col, awn=0.0, awn_col=None):
    """Cereal ears: rows of kernels, optionally with awns."""
    m = len(tips)
    fr = frames(dirs, look(rng, m, 0.1, 1, 0.3))
    for j in range(rows):
        for sd in (-1, 1):
            p = tips + fr[:, :, 1] * (ln * (j + 0.5 * (sd > 0)) / rows)
            q = p + fr[:, :, 0] * sd * r * 0.55
            d = norm(fr[:, :, 1] + fr[:, :, 0] * sd * 0.35)
            k = 1 - 0.45 * (j / rows) ** 2
            sc = np.stack([np.full(m, r * 0.62 * k), np.full(m, ln / rows * 0.95), np.full(m, r * 0.6 * k)], 1)
            c = np.array([srgb(col)]) * rng.normal(1, 0.12, (m, 1))
            f = np.stack([norm(np.cross(d, fr[:, :, 2])), d, fr[:, :, 2]], 2)
            g.instances(BALL, q, f, sc, c)
            if awn:
                e = q + norm(d + fr[:, :, 1] * 1.2 + rng.normal(0, 0.06, (m, 3))) * awn * (1 - 0.5 * j / rows)
                sidev = fr[:, :, 0] * 0.0011
                v = np.stack([q - sidev, q + sidev, e], 1).reshape(-1, 3)
                g.add(v, np.arange(m * 3).reshape(-1, 3), np.repeat(np.array([srgb(awn_col)]) * rng.normal(1, 0.1, (m, 1)), 3, 0))


def tip_dir(pts):
    return pts[:, -1], norm(pts[:, -1] - pts[:, -3])


def p_grass_short(g, rng):
    blades(g, rng, 230, 0.6, 0.17, 0.25, 0.0075, FRESH, 0.5, 0.3, edge=0.5)
    blades(g, rng, 80, 0.56, 0.10, 0.25, 0.010, GREEN, 0.8, 0.5, edge=0.3)


def p_grass_mid(g, rng):
    blades(g, rng, 220, 0.66, 0.37, 0.24, 0.0092, FRESH, 0.36, 0.3)
    blades(g, rng, 120, 0.64, 0.2, 0.3, 0.011, GREEN, 0.6, 0.4)


def panicles(g, rng, pts, ln, col, n=26, r=0.03):
    """Loose grass seed heads on stems."""
    tip, d = tip_dir(pts)
    for i in range(n):
        t = i / n
        a = rng.uniform(0, TAU, len(tip))
        o = np.stack([np.cos(a), np.sin(a), np.zeros(len(tip))], 1) * r * (1 - t) ** 0.6 * rng.uniform(0.2, 1, len(tip))[:, None]
        p = tip + d * (ln * (t - 0.35)) + o
        c = np.array([srgb(col)]) * rng.normal(1, 0.15, (len(tip), 1))
        dd = norm(d * 1.0 + o / r * 0.5)
        g.instances(BALL, p, frames(dd, look(rng, len(tip), 0.2, 1)), np.tile([0.0032, 0.0075, 0.0026], (len(tip), 1)), c)


def p_grass_seed(g, rng):
    blades(g, rng, 200, 0.66, 0.4, 0.26, 0.0092, FRESH, 0.36, 0.3)
    blades(g, rng, 60, 0.6, 0.2, 0.3, 0.011, GREEN, 0.6, 0.4)
    s = stems(g, rng, spread(rng, 40, 0.6), 0.58, 0.0036, ((0, 0x65813A), (0.6, 0x8FA057), (1, 0xA9A268)), 0.16, sd=0.14)
    panicles(g, rng, s[::2], 0.12, 0xA5A070)
    panicles(g, rng, s[1::2], 0.09, 0x948A66, 34, 0.008)


def p_grass_dry(g, rng):
    blades(g, rng, 220, 0.66, 0.46, 0.28, 0.008, STRAW, 0.38, 0.35)
    blades(g, rng, 80, 0.6, 0.25, 0.28, 0.01, ALPINE, 0.5, 0.35)
    s = stems(g, rng, spread(rng, 38, 0.6), 0.6, 0.0036, STRAW, 0.18, sd=0.13)
    panicles(g, rng, s, 0.13, 0xBBA06C)


def p_clover(g, rng):
    n = 95
    x = (rng.beta(1.5, 1.5, n) - 0.5) * 0.48
    s = stems(g, rng, x, 0.105, 0.0022, FRESH, 0.25, sd=0.3)
    tip = s[:, -1]
    ax = look(rng, n, 1.0, 0.7, 0.3)
    heads(g, rng, tip, ax, WIDE, 3, 0.021, 0.15, 0x5C8A3B, var=0.16, wide=0.85)
    blades(g, rng, 40, 0.5, 0.11, 0.3, 0.005, FRESH, 0.5, 0.3)
    q = stems(g, rng, spread(rng, 6, 0.36), 0.15, 0.0022, FRESH, 0.1)
    for col, pick in ((0xDDCBC8, slice(0, 6, 2)), (0xB3668A, slice(1, 6, 2))):
        c = q[pick, -1]
        for k in range(26):
            d = norm(rng.normal(0, 1, (len(c), 3)) + [0, 0, 0.3])
            g.instances(PETAL, c, frames(d, rng.normal(0, 1, (len(c), 3))), np.full(len(c), 0.0125), np.array([srgb(col)]) * rng.normal(1, 0.12, (len(c), 1)))


def meadow_base(g, rng, w, h, n=70):
    blades(g, rng, int(n * 1.7), w, h, 0.28, 0.0082, FRESH, 0.38, 0.3)
    blades(g, rng, n, w * 0.95, h * 0.5, 0.28, 0.0095, GREEN, 0.5, 0.35)


def p_poppy(g, rng):
    meadow_base(g, rng, 0.48, 0.3, 70)
    s = stems(g, rng, spread(rng, 7, 0.36), 0.47, 0.003, GREEN, 0.16, sd=0.14)
    herbs(g, rng, s, 40, 0.06, GREEN, 0.02, 0.45, 0.6)
    c, _ = tip_dir(s)
    ax = look(rng, 7, 0.75, 0.6, 0.35)
    heads(g, rng, c, ax, WIDE, 4, 0.042, 0.5, 0xC3281A, 0.007, 0x231C1B, 0.12, 1.25)
    b = stems(g, rng, spread(rng, 4, 0.3), 0.36, 0.0025, GREEN, 0.3)
    g.instances(BALL, b[:, -1], np.tile(np.eye(3), (4, 1, 1)), np.tile([0.006, 0.006, 0.011], (4, 1)), np.array([srgb(0x6F8A4E)] * 4))


def p_cornflower(g, rng):
    meadow_base(g, rng, 0.46, 0.32, 60)
    s = stems(g, rng, spread(rng, 9, 0.36), 0.49, 0.0028, ((0, 0x5D7548), (1, 0x87997A)), 0.16, sd=0.13)
    herbs(g, rng, s, 60, 0.08, ((0, 0x5D7548), (1, 0x87997A)), 0.05, 0.8, 0.3)
    c, _ = tip_dir(s)
    ax = look(rng, 9, 0.8, 0.6, 0.35)
    heads(g, rng, c, ax, WIDE, 9, 0.024, 0.45, 0x3D55C4, 0.009, 0x4A3A8E, 0.14, 0.7)


def p_daisy(g, rng):
    meadow_base(g, rng, 0.48, 0.28, 70)
    s = stems(g, rng, spread(rng, 10, 0.4), 0.42, 0.0028, GREEN, 0.14, sd=0.15)
    herbs(g, rng, s, 30, 0.05, GREEN, 0.02, 0.5, 0.5)
    c, _ = tip_dir(s)
    ax = look(rng, 10, 0.75, 0.65, 0.3)
    heads(g, rng, c, ax, STRAP, 15, 0.028, 0.08, 0xE9E8DF, 0.0095, 0xD9A41C, 0.05, 1.3)


def p_dandelion(g, rng):
    n = 26
    a = rng.uniform(-1, 1, n)
    x = rng.normal(0, 0.05, n)
    d = norm(np.stack([a, rng.uniform(-0.8, 0.8, n), rng.uniform(0.25, 1.0, n)], 1))
    g.instances(leaf([0.05, 0.09, 0.05, 0.12, 0.07, 0.14, 0.07], fold=0.2, curl=0.45), np.stack([x, 0 * x, 0 * x], 1), frames(d, [0, -0.15, 1]),
                rng.uniform(0.08, 0.13, n), ramp(rng.random(n), (0, 0x4E7A2E), (1, 0x78A045)))
    blades(g, rng, 130, 0.38, 0.13, 0.3, 0.0075, FRESH, 0.45, 0.3)
    s = stems(g, rng, spread(rng, 6, 0.26), 0.2, 0.0035, ((0, 0x7B9455), (1, 0xA0A56C)), 0.16, sd=0.18)
    c, _ = tip_dir(s)
    ax = look(rng, 6, 0.8, 0.6, 0.3)
    for ln, cup in ((0.022, 0.15), (0.018, 0.5), (0.013, 0.85)):
        heads(g, rng, c, ax, STRAP, 15, ln, cup, 0xE5B50E, var=0.08, wide=1.3)


def p_buttercup(g, rng):
    meadow_base(g, rng, 0.48, 0.3, 65)
    s = stems(g, rng, spread(rng, 14, 0.42), 0.43, 0.0022, GREEN, 0.2, sd=0.16)
    herbs(g, rng, s, 40, 0.05, GREEN, 0.02, 0.5, 0.7)
    c, _ = tip_dir(s)
    heads(g, rng, c, look(rng, 14, 0.8, 0.6, 0.35), WIDE, 5, 0.0145, 0.45, 0xE6BF0C, 0.004, 0xB9A018, 0.07, 1.15)


def p_sage(g, rng):
    meadow_base(g, rng, 0.46, 0.28, 60)
    s = stems(g, rng, spread(rng, 7, 0.34), 0.5, 0.0035, ((0, 0x5C6E3C), (1, 0x6A5470)), 0.1, sd=0.12)
    herbs(g, rng, s, 26, 0.085, GREEN, 0.0, 0.3, 0.9)
    for j in range(17):
        t = 0.42 + 0.58 * j / 16
        k = min(int(t * 6), 5)
        p = s[:, k] + (s[:, k + 1] - s[:, k]) * (t * 6 - k)
        for q in range(6):
            a = q / 6 * TAU + j + rng.normal(0, 0.2, len(p))
            d = norm(np.stack([np.cos(a), np.sin(a), rng.uniform(0.1, 0.9, len(p))], 1))
            g.instances(PETAL, p, frames(d, look(rng, len(p), 0.2, 1, 0.5)), np.stack([np.full(len(p), 0.022), np.full(len(p), 0.025 * (1.25 - 0.8 * t)), np.full(len(p), 0.02)], 1),
                        np.array([srgb(0x5A4AA0)]) * rng.normal(1, 0.16, (len(p), 1)))


def p_gentian(g, rng):
    blades(g, rng, 170, 0.32, 0.085, 0.3, 0.006, ALPINE, 0.5, 0.35)
    s = stems(g, rng, spread(rng, 7, 0.24), 0.075, 0.003, GREEN, 0.15, sd=0.2)
    herbs(g, rng, s, 40, 0.032, GREEN, 0.0, 0.5, 0.9)
    c, _ = tip_dir(s)
    ax = look(rng, 7, 1.0, 0.75, 0.25)
    heads(g, rng, c, ax, WIDE, 5, 0.021, 0.35, 0x2036B4, 0.004, 0x8FA0D8, 0.1, 0.9)
    heads(g, rng, c - ax * 0.012, ax, PETAL, 5, 0.02, 1.25, 0x1C2C80, var=0.1, wide=1.1)


def p_alpenrose(g, rng):
    n = 46
    x = rng.normal(0, 0.1, n)
    s = blades(g, rng, n, 0.7, 0.36, 0.16, 0.006, ((0, 0x54442F), (1, 0x6B5A3A)), 0.42, 0.12, 0.3, x=x, edge=0)
    m = 2300
    i, t = rng.integers(0, n, m), rng.uniform(0.12, 1.0, m)
    k = np.minimum((t * 6).astype(int), 5)
    p = s[i, k] + (s[i, k + 1] - s[i, k]) * (t * 6 - k)[:, None] + rng.normal(0, 0.022, (m, 3))
    d = norm(rng.normal(0, 1, (m, 3)) + [0, -0.2, 0.7])
    g.instances(HERB, p, frames(d, look(rng, m, 1, 0.5, 0.4)), np.full(m, 0.032), ramp(rng.random(m) * t, (0, 0x3A562D), (1, 0x6F8C47)))
    c = s[::2, -1]
    for q in range(8):
        o = c + norm(rng.normal(0, 1, (len(c), 3)) + [0, -0.6, 0.6]) * 0.021
        heads(g, rng, o, norm(o - c + [0, -0.01, 0]), WIDE, 5, 0.0125, 0.6, 0xC63D62, var=0.14)


def p_edelweiss(g, rng):
    blades(g, rng, 170, 0.34, 0.1, 0.3, 0.006, ALPINE, 0.5, 0.35)
    s = stems(g, rng, spread(rng, 7, 0.27), 0.12, 0.0035, ((0, 0x7F8C68), (1, 0xB9BFA2)), 0.14, sd=0.2)
    herbs(g, rng, s, 34, 0.035, ((0, 0x7F8C68), (1, 0xAAB394)), 0.0, 0.7, 0.45)
    c, _ = tip_dir(s)
    ax = look(rng, 7, 0.85, 0.7, 0.25)
    heads(g, rng, c, ax, PETAL, 7, 0.026, 0.05, 0xE4E4D4, var=0.05, wide=0.75)
    heads(g, rng, c + ax * 0.003, ax, PETAL, 6, 0.016, 0.3, 0xECECDD, 0.0065, 0xC9B469, 0.05, 0.8)


def cereal(g, rng, h, stem, leafc, ear, awn, nstem=78, w=0.7):
    x = spread(rng, nstem, w)
    s = blades(g, rng, nstem, 1, h, 0.06, 0.0052, stem, 0.07, 0.0, 0.1, x=x, edge=0, y=rng.uniform(-0.14, 0.14, nstem))
    m = 150
    k = rng.integers(0, nstem, m)
    t = rng.integers(1, 5, m)
    base = s[k, t]
    lb = Geo()
    q = blades(lb, rng, m, 1, 0.24, 0.2, 0.012, leafc, 0.8, 0.75, x=np.zeros(m), edge=0, y=np.zeros(m))
    v, f, c = lb.arrays()
    ns = q.shape[1] * 2
    g.add(v + np.repeat(base, ns, axis=0), f, c)
    tip, d = tip_dir(s)
    d = norm(d + rng.normal(0, 0.28, (nstem, 3)) + [0.12, 0, -0.25])
    ears(g, rng, tip, d, 0.09, 0.0088, 8, ear, awn, ear)


def p_wheat(g, rng):
    cereal(g, rng, 0.82, ((0, 0x8E7A40), (0.5, 0xB49C5C), (1, 0xC8AE6C)), ((0, 0xA08E54), (1, 0xCBB57C)), 0xC5A562, 0.022)


def p_barley(g, rng):
    cereal(g, rng, 0.72, ((0, 0x4F6E33), (0.6, 0x7D994E), (1, 0x9DAE66)), ((0, 0x5B7F3B), (1, 0x84A55A)), 0xA3B26A, 0.12)


def p_maize(g, rng):
    for x, y, k in ((-0.27, 0.12, 0.93), (0.02, -0.12, 1.0), (0.3, 0.1, 0.9)):
        one = Geo()
        maize_plant(one, rng)
        v, f, c = one.arrays()
        g.add(v * k + [x, y, 0], f, c * rng.uniform(0.88, 1.1))


def maize_plant(g, rng):
    H = 2.15
    st = np.stack([0.02 * np.sin(np.linspace(0, 3, 9)), np.zeros(9), np.linspace(0, H * 0.9, 9)], 1)
    g.tube(st, np.linspace(0.016, 0.006, 9), srgb(0x6C8B42), 6)
    n = 13
    for i in range(n):
        t = 0.06 + 0.8 * i / n
        side = 1 if i % 2 else -1
        ln = (0.4 + 0.36 * math.sin(math.pi * min(1, t * 1.15))) * rng.uniform(0.85, 1.1)
        u = np.linspace(0, 1, 10)
        az = rng.normal(0, 0.45)
        up = 0.75 + 0.3 * t
        r = ln * (u * 0.78)
        z = H * 0.9 * t + ln * (up * u - (up + 0.45 - 0.35 * t) * u**2.3)
        w = 0.05 * np.sin(np.pi * np.clip(u * 0.92 + 0.12, 0, 1)) ** 0.7
        mid = np.stack([side * r * math.cos(az), r * math.sin(az), z], 1)
        wdir = norm(np.array([0.25 * side, -0.8, 0.55]))
        v = np.concatenate([mid - wdir * w[:, None], mid + np.array([0, 0, -0.012]), mid + wdir * w[:, None]])
        f = []
        for a in range(9):
            f += [(a, a + 1, 10 + a), (a + 1, 11 + a, 10 + a), (10 + a, 11 + a, 20 + a), (11 + a, 21 + a, 20 + a)]
        c = ramp(u, (0, 0x54793A), (0.6, 0x62893C), (1, 0x86A352)) * rng.uniform(0.85, 1.15)
        g.add(v, f, np.concatenate([c * 0.92, c * 1.35, c]))
    for i in range(11):
        a = rng.normal(0, 0.5)
        c = curve(rng, st[-1], (math.sin(a), rng.normal(0, 0.3), math.cos(a)), 0.24, 6, 0.05, 0.4)
        g.tube(c, np.linspace(0.005, 0.0025, 6), srgb(0xB9A468), 4)
    g.instances(BALL, np.array([[0.035, -0.02, 1.02]]), np.eye(3)[None], np.array([[0.026, 0.026, 0.11]]), np.array([srgb(0x91A957)]))
    g.instances(BALL, np.array([[0.04, -0.02, 1.13]]), np.eye(3)[None], np.array([[0.012, 0.012, 0.03]]), np.array([srgb(0x8A5A38)]))


def p_sunflower(g, rng):
    H = 1.6
    st = np.stack([0.03 * np.sin(np.linspace(0, 2.5, 9)), np.zeros(9), np.linspace(0, H, 9)], 1)
    g.tube(st, np.linspace(0.015, 0.009, 9), srgb(0x6D8B48), 6)
    heart = leaf([0.36, 0.45, 0.42, 0.3, 0.14], fold=0.15, curl=0.35, stem=0.15)
    n = 24
    for i in range(n):
        t = 0.12 + 0.8 * i / n
        a = i * 2.4 + rng.normal(0, 0.2)
        d = norm([math.cos(a), math.sin(a) * 0.7 - 0.15, rng.uniform(-0.1, 0.35)])
        p = np.array([np.interp(t * 8, range(9), st[:, k]) for k in range(3)])
        q = p + d * 0.1
        g.tube(np.array([p, q]), [0.005, 0.004], srgb(0x6D8B48), 4)
        s = 0.33 * (1.0 - 0.45 * abs(t - 0.45)) * rng.uniform(0.85, 1.1)
        g.instances(heart, q[None], frames(d[None], [0, -0.55, 0.9]), np.array([s]), np.array([srgb(0x5C8036)]) * rng.uniform(0.85, 1.15))
    c, ax = np.array([[0.02, -0.05, H + 0.02]]), norm(np.array([[0.12, -1.0, 0.12]]))
    for ln, cup, k in ((0.092, 0.12, 21), (0.075, 0.3, 17)):
        heads(g, rng, c + ax * 0.012, ax, PETAL, k, ln, cup, 0xE8A80E, 0.075, 0x3A2614, 0.08, 0.75)
    g.instances(BALL, c - ax * 0.02, np.eye(3)[None], np.array([[0.08, 0.02, 0.08]]), np.array([srgb(0x66843F)]))


def p_rapeseed(g, rng):
    w = 0.74
    s = stems(g, rng, spread(rng, 15, w), 0.98, 0.0055, ((0, 0x67804A), (1, 0x93A85A)), 0.09, y=rng.uniform(-0.15, 0.15, 15), sd=0.07)
    herbs(g, rng, s, 190, 0.13, ((0, 0x57764A), (1, 0x7D9A58)), 0.05, 0.62, 0.8)
    tops = [s[:, -1]]
    for j in range(5):
        k = 3 + j % 3
        b = s[:, k]
        a = rng.uniform(0, TAU, len(b))
        e = b + np.stack([np.cos(a) * 0.09, np.sin(a) * 0.08, (s[:, -1, 2] - b[:, 2]) * rng.uniform(0.6, 0.95, len(b))], 1)
        g.segments(b, e, np.full(len(b), 0.002), np.full(len(b), 0.0015), srgb(0x8AA256))
        tops.append(e)
    c = np.concatenate(tops)
    for j in range(17):
        o = rng.normal(0, 1, (len(c), 3)) * [0.017, 0.017, 0.028] + [0, 0, -0.012]
        heads(g, rng, c + o, look(rng, len(c), 0.6, 0.6, 0.6), WIDE, 4, 0.0115, 0.25, 0xE2C60F, var=0.1)


def p_reed(g, rng):
    n = 30
    s = stems(g, rng, spread(rng, n, 0.72), 2.05, 0.009, ((0, 0x8A8250), (0.5, 0x7E9150), (1, 0xA39A66)), 0.08, y=rng.uniform(-0.15, 0.15, n), sd=0.12)
    m = 300
    k, t = rng.integers(0, n, m), rng.integers(1, 6, m)
    lb = Geo()
    q = blades(lb, rng, m, 1, 0.52, 0.2, 0.026, ((0, 0x66803C), (0.5, 0x7D9A4A), (1, 0xA5AC6B)), 0.62, 0.45, x=np.zeros(m), edge=0, y=np.zeros(m))
    v, f, c = lb.arrays()
    g.add(v + np.repeat(s[k, t], q.shape[1] * 2, axis=0), f, c)
    tip, d = tip_dir(s[: n - 12])
    for i in range(80):
        u = i / 80
        a = rng.uniform(0, TAU, len(tip))
        o = np.stack([np.cos(a), np.sin(a), np.zeros(len(tip))], 1) * 0.045 * math.sin(math.pi * min(1, u * 0.9 + 0.12)) * rng.random((len(tip), 1))
        dd = norm(d + o * 8 + [0.25, 0, -0.1])
        g.instances(BALL, tip + d * 0.27 * (u - 0.2) + o, frames(dd, [0, -1, 0]), np.tile([0.0045, 0.02, 0.004], (len(tip), 1)),
                    np.array([srgb(0x8B7257)]) * rng.normal(1, 0.18, (len(tip), 1)))


def p_fern(g, rng):
    pin = leaf([0.13, 0.17, 0.15, 0.1], fold=0.1, curl=0.15)
    n = 17
    for i in range(n):
        a = i / n * TAU + rng.normal(0, 0.2)
        ln = rng.uniform(0.55, 0.72)
        u = np.linspace(0, 1, 26)
        o = np.array([math.cos(a), math.sin(a) * 0.75, 0])
        mid = o * (ln * 0.8 * u**1.15)[:, None] + np.stack([0 * u, 0 * u, ln * (rng.uniform(0.7, 1.15) * u - 0.72 * u**2.2)], 1)
        g.tube(mid, np.linspace(0.004, 0.001, 26), srgb(0x6E7B3C), 3)
        d = norm(np.gradient(mid, axis=0))
        sidev = norm(np.cross(d, [0, 0, 1.0]))
        up = np.cross(sidev, d)
        for sd in (-1, 1):
            w = 0.155 * np.sin(np.pi * np.clip(u[3:] * 0.86 + 0.12, 0, 1)) ** 0.9 * (1.05 - 0.5 * u[3:]) + 0.01
            c = ramp(u[3:], (0, 0x4B7230), (1, 0x7FA449)) * rng.normal(1, 0.08, (23, 1)) * rng.uniform(0.85, 1.12)
            g.instances(pin, mid[3:], frames(norm(sidev[3:] * sd + d[3:] * 0.35), up[3:]), np.stack([np.full(23, 0.11), w, w], 1), c)


# category, flexibility, px per metre, render window (m)
PLANTS = {
    "grass_short": ("grass", 0.5, 420, 0.9, 0.3), "grass_mid": ("grass", 0.8, 350, 1.1, 0.6), "grass_seed": ("grass", 0.9, 330, 1.1, 0.9),
    "grass_dry": ("grass", 0.9, 310, 1.1, 0.9), "clover": ("grass", 0.3, 480, 0.7, 0.3), "poppy": ("flower", 0.8, 400, 0.8, 0.7),
    "cornflower": ("flower", 0.8, 400, 0.8, 0.7), "daisy": ("flower", 0.8, 400, 0.8, 0.7), "dandelion": ("flower", 0.5, 480, 0.6, 0.4),
    "buttercup": ("flower", 0.8, 400, 0.8, 0.7), "sage": ("flower", 0.6, 400, 0.8, 0.8), "gentian": ("alpine", 0.3, 560, 0.5, 0.25),
    "alpenrose": ("alpine", 0.25, 330, 1.1, 0.6), "edelweiss": ("alpine", 0.4, 560, 0.5, 0.3), "wheat": ("crop", 0.55, 280, 1.1, 1.1),
    "barley": ("crop", 0.6, 280, 1.1, 1.1), "maize": ("crop", 0.3, 140, 1.7, 2.6), "sunflower": ("crop", 0.25, 160, 1.0, 1.9),
    "rapeseed": ("crop", 0.4, 260, 1.1, 1.2), "reed": ("shore", 0.5, 125, 1.6, 2.8), "fern": ("forest", 0.5, 260, 1.5, 0.8),
}


RES = 0.86  # overall resolution, so that everything fits 1024 x 1024


def stage_plants():
    only = os.environ.get("FLORA_KINDS")
    pics = {}
    reset()
    for i, (kind, (cat, flex, res, w, h)) in enumerate(PLANTS.items()):
        res *= RES
        path = os.path.join(TMP, f"plant_{kind}.npy")
        if only and kind not in only.split(",") and os.path.exists(path):
            pics[kind] = np.load(path)
            continue
        g = Geo()
        globals()[f"p_{kind}"](g, np.random.default_rng(700 + i))
        add_obj(make_mesh(kind, g, albedo_material("p", 0.05 if h < 1.5 else 0.12, 0.3, 1.0, 0.0)))
        a = render(os.path.join(TMP, f"plant_{kind}.png"), int(w * res), int(h * res), ("front", 0, 0, w), SAMPLES)
        clear_objects()
        bpy.ops.outliner.orphans_purge(do_recursive=True)
        ys, xs = np.nonzero(a[..., 3] > 0.3)
        x0, x1 = np.percentile(xs, 0.15), np.percentile(xs, 99.85)
        a = a[max(0, int(np.percentile(ys, 0.05)) - 1) :, int(x0) : int(x1) + 2]
        np.save(path, a)
        pics[kind] = a
        print(f"  {kind}: {len(g.arrays()[1])} tris, {a.shape[1]}x{a.shape[0]} px, cover {(a[..., 3] > 0.5).mean():.2f}")
    # skyline packing, tallest first: each card goes where it ends up lowest
    size = 1024
    atlas = np.zeros((size, size, 4), np.float32)
    sky = np.zeros(size, int)
    pad = 5
    meta = {}
    for kind in sorted(pics, key=lambda k: -pics[k].shape[0]):
        a = pics[kind]
        ch, cw = a.shape[0] + pad, a.shape[1] + 2 * pad
        x = min(range(0, size - cw + 1), key=lambda q: (sky[q : q + cw].max(), q))
        y = int(sky[x : x + cw].max())
        assert y + ch <= size, f"flora.webp is full at {kind}"
        atlas[y : y + ch, x : x + cw] = finish(np.pad(a, ((pad, 0), (pad, pad), (0, 0))), 24)
        cat, flex, res, _, _ = PLANTS[kind]
        res *= RES
        meta[kind] = dict(uv=[round(q / size, 6) for q in (x + pad, y + pad, x + cw - pad, y + ch - 0.5)], w=round(a.shape[1] / res, 4),
                          h=round(a.shape[0] / res, 4), category=cat, flex=flex)
        sky[x : x + cw] = y + ch
    print(f"  atlas filled to {sky.max()} of {size}")
    atlas[..., 3] = np.maximum(atlas[..., 3], 2.1 / 255)
    save_image(out("flora.webp"), atlas, 84)
    merge_json("plants", meta)


STAGES = {"atlas": stage_atlas, "trees": stage_trees, "plants": stage_plants}


if __name__ == "__main__":
    todo = sys.argv[1:] or list(STAGES)
    for name in todo:
        print(f"[{name}]")
        STAGES[name]()
