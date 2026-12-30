"""
Facade and roof modules for the buildings (app/src/world/terrain/buildings.ts): 24 tileable 3 x 3 m modules, modelled
with real depth and rendered in Cycles, stacked into two vertical strips of 256 px tiles (first layer on top):

  facades.webp       colour (sRGB). Paintable surfaces are neutral at PAINT_ALBEDO, multiplied by the vertex colour.
  facades-mask.webp  R: 0 = glass, 0.5 = keep colour, 1 = paint with the vertex colour. G: accent colour (shutters, doors).

    python facades.py            all layers
    python facades.py --only 1,7 --preview /tmp/x   single layers as PNG, strips untouched
"""

from __future__ import annotations

import random

from common import *  # noqa: F403

SIZE = 256
SS = 2  # supersampling
M = 3.0  # module size (m)
PAINT = 0.68  # linear albedo of paintable surfaces (keep in sync with PAINT_ALBEDO in buildings.ts)

GLASS, KEEP, TINT = 0.0, 0.5, 1.0

LAYERS = [
    "plaster", "win_shutter", "win_flowers", "win_stone", "win_modern", "glazing", "timber", "win_timber",
    "boards", "riegel", "win_riegel", "stone", "door", "shop", "garage", "barn_door",
    "curtain_wall", "corrugated", "win_church", "clay", "shingle", "metal", "gravel", "trim",
]  # fmt: skip


# ---------------------------------------------------------------- tileable detail images


def noise(rs: np.random.RandomState, n: int, fx: float, fy: float, slope: float) -> np.ndarray:
    """Periodic filtered noise, 0..1; fx, fy: cut-off frequency per tile (low = stretched), slope: spectrum."""
    f = np.fft.fft2(rs.standard_normal((n, n)))
    ky = np.fft.fftfreq(n)[:, None] * n / fy
    kx = np.fft.fftfreq(n)[None, :] * n / fx
    k = np.sqrt(kx * kx + ky * ky)
    f *= 1.0 / (1.0 + k) ** slope
    f[0, 0] = 0
    a = np.real(np.fft.ifft2(f))
    return np.clip(0.5 + a / (a.std() * 5), 0, 1)


def detail_images() -> dict[str, bpy.types.Image]:
    rs = np.random.RandomState(7)
    n = 1024
    arr = {
        "plaster": 0.45 * noise(rs, n, 5, 5, 1.6) + 0.55 * noise(rs, n, 90, 90, 2.2),
        "grain_h": 0.75 * noise(rs, n, 5, 170, 2.4) + 0.25 * noise(rs, n, 3, 14, 2),
        "grain_v": 0.75 * noise(rs, n, 170, 5, 2.4) + 0.25 * noise(rs, n, 14, 3, 2),
        "stone": 0.5 * noise(rs, n, 20, 20, 1.5) + 0.5 * noise(rs, n, 110, 110, 1.6),
        "fine": 0.35 * noise(rs, n, 4, 4, 2.2) + 0.65 * noise(rs, n, 200, 200, 2),
        "metal": 0.8 * noise(rs, n, 6, 2, 2.4) + 0.2 * noise(rs, n, 200, 20, 2),
    }
    res = {}
    for k, a in arr.items():
        a = (a - a.mean()) / (a.std() * 5) + 0.5
        img = bpy.data.images.new(k, n, n, float_buffer=True)
        img.colorspace_settings.name = "Non-Color"
        img.pixels.foreach_set(np.stack([a, a, a, np.ones_like(a)], -1).astype(np.float32).ravel())
        img.pack()
        res[k] = img
    return res


# ---------------------------------------------------------------- materials

# kind: (detail image, colour contrast, bump distance m)
KINDS = {
    "plaster": ("plaster", 0.12, 0.007),
    "wood_h": ("grain_h", 1.0, 0.008),
    "wood_v": ("grain_v", 1.0, 0.008),
    "stone": ("stone", 0.42, 0.02),
    "clay": ("fine", 0.6, 0.006),
    "metal": ("metal", 0.30, 0.004),
    "flat": ("fine", 0.12, 0.0),
}


def make_materials(images) -> dict[str, bpy.types.Material]:
    mats = {}
    for kind, (img, contrast, bump) in KINDS.items():
        m = bpy.data.materials.new(kind)
        m.use_nodes = True
        t = m.node_tree
        t.nodes.clear()

        def add(typ, **kw):
            x = t.nodes.new(typ)
            for k, v in kw.items():
                setattr(x, k, v)
            return x

        geo = add("ShaderNodeNewGeometry")
        sep = add("ShaderNodeSeparateXYZ")
        t.links.new(geo.outputs["Position"], sep.inputs[0])
        comb = add("ShaderNodeCombineXYZ")
        t.links.new(sep.outputs["X"], comb.inputs["X"])
        t.links.new(sep.outputs["Z"], comb.inputs["Y"])
        scale = add("ShaderNodeVectorMath", operation="SCALE")
        scale.inputs["Scale"].default_value = 1 / M
        t.links.new(comb.outputs[0], scale.inputs[0])
        off = add("ShaderNodeAttribute", attribute_name="off")
        plus = add("ShaderNodeVectorMath", operation="ADD")
        t.links.new(scale.outputs[0], plus.inputs[0])
        t.links.new(off.outputs["Vector"], plus.inputs[1])
        tex = add("ShaderNodeTexImage", image=images[img], extension="REPEAT", interpolation="Cubic")
        t.links.new(plus.outputs[0], tex.inputs["Vector"])
        # colour * (1 + contrast * (noise - 0.5) * 2)
        mad = add("ShaderNodeMath", operation="MULTIPLY_ADD")
        mad.inputs[1].default_value = 2 * contrast
        mad.inputs[2].default_value = 1 - contrast
        t.links.new(tex.outputs["Color"], mad.inputs[0])
        col = add("ShaderNodeAttribute", attribute_name="col")
        mul = add("ShaderNodeVectorMath", operation="SCALE")
        t.links.new(col.outputs["Vector"], mul.inputs[0])
        t.links.new(mad.outputs[0], mul.inputs["Scale"])
        bsdf = add("ShaderNodeBsdfDiffuse")
        t.links.new(mul.outputs[0], bsdf.inputs["Color"])
        if bump:
            b = add("ShaderNodeBump")
            b.inputs["Distance"].default_value = bump
            b.inputs["Strength"].default_value = 0.8
            t.links.new(tex.outputs["Color"], b.inputs["Height"])
            t.links.new(b.outputs[0], bsdf.inputs["Normal"])
        msk = add("ShaderNodeAttribute", attribute_name="msk")
        em = add("ShaderNodeEmission")
        t.links.new(msk.outputs["Vector"], em.inputs["Color"])
        o = add("ShaderNodeOutputMaterial")
        t.links.new(bsdf.outputs[0], o.inputs["Surface"])
        m["bsdf"], m["em"], m["out"] = bsdf.name, em.name, o.name
        mats[kind] = m
    return mats


def show(mats, which: str) -> None:
    for m in mats.values():
        t = m.node_tree
        t.links.new(t.nodes[m[which]].outputs[0], t.nodes[m["out"]].inputs["Surface"])


# ---------------------------------------------------------------- modelling


def grey(v: float, tint=(1.0, 1.0, 1.0)):
    return tuple(v * c for c in tint)


class Module:
    """Collects faces; x right, z up (0..3), wall face at y = 0, towards the viewer = negative y."""

    def __init__(self, seed: int):
        self.r = random.Random(seed)
        self.v: list = []
        self.f: list = []
        self.kind: list = []
        self.col: list = []
        self.msk: list = []
        self.off: list = []

    def faces(self, verts, faces, kind, col, mask=TINT, accent=0.0, off=None):
        b = len(self.v)
        self.v += verts
        off = off or (0.0, 0.0, 0.0)
        for f in faces:
            self.f.append(tuple(b + i for i in f))
            self.kind.append(kind)
            self.col.append(col)
            self.msk.append((KEEP if accent else mask, accent, 0.0))
            self.off.append(off)

    def rnd_off(self):
        return (self.r.random(), self.r.random(), 0.0)

    def box(self, x0, x1, z0, z1, y0, y1, kind="plaster", col=None, mask=TINT, accent=0.0, off=None, ch=0.0):
        """Box from y0 (front) to y1 (back), front edges chamfered by ch."""
        col = col or grey(PAINT)
        through = x0 < 0 and x1 > M  # runs on in the neighbouring module: no overlap, no chamfered ends
        if through:
            x0, x1 = 0.0, M
        if ch <= 0:
            v = [(x0, y0, z0), (x1, y0, z0), (x1, y0, z1), (x0, y0, z1),
                 (x0, y1, z0), (x1, y1, z0), (x1, y1, z1), (x0, y1, z1)]  # fmt: skip
            f = [(0, 1, 2, 3), (1, 5, 6, 2), (4, 0, 3, 7), (3, 2, 6, 7), (4, 5, 1, 0)]
        else:
            c = min(ch, (x1 - x0) / 2.5, (z1 - z0) / 2.5)
            e = 0.0 if through else c
            v = [(x0 + e, y0, z0 + c), (x1 - e, y0, z0 + c), (x1 - e, y0, z1 - c), (x0 + e, y0, z1 - c),
                 (x0, y0 + c, z0), (x1, y0 + c, z0), (x1, y0 + c, z1), (x0, y0 + c, z1),
                 (x0, y1, z0), (x1, y1, z0), (x1, y1, z1), (x0, y1, z1)]  # fmt: skip
            f = [(0, 1, 2, 3)]
            for i in range(4):
                j = (i + 1) % 4
                f += [(4 + i, 4 + j, j, i), (8 + i, 8 + j, 4 + j, 4 + i)]
        self.faces(v, f, kind, col, mask, accent, off)

    def beam(self, x0, z0, x1, z1, w, y0, y1, **kw):
        """Straight timber between two points, width w."""
        d = math.hypot(x1 - x0, z1 - z0)
        nx, nz = -(z1 - z0) / d * w / 2, (x1 - x0) / d * w / 2
        p = [(x0 - nx, z0 - nz), (x1 - nx, z1 - nz), (x1 + nx, z1 + nz), (x0 + nx, z0 + nz)]
        # screen x right, z up: counter-clockwise seen from -y
        self.prism(p, y0, y1, **kw)

    def prism(self, p, y0, y1, kind="plaster", col=None, mask=TINT, accent=0.0, off=None):
        n = len(p)
        v = [(x, y0, z) for x, z in p] + [(x, y1, z) for x, z in p]
        f = [tuple(range(n))] + [(i + n, (i + 1) % n + n, (i + 1) % n, i) for i in range(n)]
        self.faces(v, f, kind, col or grey(PAINT), mask, accent, off)

    def ball(self, x, y, z, r, col, mask=KEEP, squash=1.0):
        a = 0.525731 * r
        b = 0.850651 * r
        v = [(-a, 0, b), (a, 0, b), (-a, 0, -b), (a, 0, -b), (0, b, a), (0, b, -a), (0, -b, a), (0, -b, -a),
             (b, a, 0), (-b, a, 0), (b, -a, 0), (-b, -a, 0)]  # fmt: skip
        f = [(0, 1, 4), (0, 4, 9), (9, 4, 5), (4, 8, 5), (4, 1, 8), (8, 1, 10), (8, 10, 3), (5, 8, 3), (5, 3, 2),
             (2, 3, 7), (7, 3, 10), (7, 10, 6), (7, 6, 11), (11, 6, 0), (0, 6, 1), (6, 10, 1), (9, 11, 0),
             (9, 2, 11), (9, 5, 2), (7, 11, 2)]  # fmt: skip
        t = self.r.random() * 6.28
        c, s = math.cos(t), math.sin(t)
        v = [(x + p[0] * c - p[2] * s, y + p[1], z + (p[0] * s + p[2] * c) * squash) for p in v]
        self.faces(v, f, "flat", col, mask)

    # -- building blocks

    def wall(self, holes=(), kind="plaster", col=None, mask=TINT, thick=0.3, accent=0.0):
        """Flat wall with rectangular holes (x0, x1, z0, z1), split into boxes on the hole grid."""
        xs = sorted({0.0, M, *(h[0] for h in holes), *(h[1] for h in holes)})
        zs = sorted({0.0, M, *(h[2] for h in holes), *(h[3] for h in holes)})
        for i in range(len(xs) - 1):
            for j in range(len(zs) - 1):
                cx, cz = (xs[i] + xs[i + 1]) / 2, (zs[j] + zs[j + 1]) / 2
                if any(h[0] < cx < h[1] and h[2] < cz < h[3] for h in holes):
                    continue
                self.box(xs[i], xs[i + 1], zs[j], zs[j + 1], 0, thick, kind, col, mask, accent)

    def room(self, x0, x1, z0, z1, y=0.75, tone=0.05, curtain="sides"):
        """Dark interior with curtains behind the glass."""
        self.box(x0 - 0.4, x1 + 0.4, z0 - 0.4, z1 + 0.4, y, y + 0.05, "flat", (tone, tone * 1.15, tone * 1.35), GLASS)
        # soft reflection of the opposite horizon, painted: brighter towards the top
        w = x1 - x0
        if curtain == "none":
            return
        cy = 0.24
        n = 26
        def cloth(xa, xb, za, zb, col, sag=0.0):
            v, f = [], []
            for i in range(n + 1):
                t = i / n
                x = xa + (xb - xa) * t
                y_ = cy + 0.022 * math.sin(t * (xb - xa) * 55) + 0.01 * math.sin(t * 17)
                zl = za + sag * math.sin(math.pi * t)
                v += [(x, y_, zl), (x, y_, zb)]
            for i in range(n):
                f.append((2 * i, 2 * i + 2, 2 * i + 3, 2 * i + 1))
            self.faces(v, f, "flat", col, 0.16)
        c = (0.62, 0.58, 0.52)
        if curtain in ("sides", "both"):
            cloth(x0, x0 + w * 0.2, z0, z1, c)
            cloth(x1 - w * 0.2, x1, z0, z1, c)
        if curtain in ("top", "both"):
            cloth(x0, x1, z1 - (z1 - z0) * 0.3, z1, (0.7, 0.68, 0.64), sag=0.12)
        if curtain == "sheer":
            cloth(x0, x1, z0, z1, (0.34, 0.33, 0.32))

    def sash(self, x0, x1, z0, z1, cols=2, rows=3, y=0.1, w=0.055, bar=0.022, col=(0.74, 0.73, 0.7), mask=KEEP,
             kind="flat"):  # fmt: skip
        """Window frame with glazing bars."""
        def b(a0, a1, b0, b1, yy, d=0.05):
            self.box(a0, a1, b0, b1, yy, yy + d, kind, col, mask, ch=0.006)
        b(x0, x1, z0, z0 + w, y)
        b(x0, x1, z1 - w, z1, y)
        b(x0, x0 + w, z0 + w, z1 - w, y)
        b(x1 - w, x1, z0 + w, z1 - w, y)
        cw = (x1 - x0) / cols
        for i in range(1, cols):
            b(x0 + cw * i - w * 0.7, x0 + cw * i + w * 0.7, z0 + w, z1 - w, y - 0.012)
        for j in range(1, rows):
            z = z0 + (z1 - z0) * j / rows
            b(x0 + w, x1 - w, z - bar / 2, z + bar / 2, y + 0.012, 0.03)

    def surround(self, x0, x1, z0, z1, w=0.12, y=-0.03, kind="stone", col=(0.52, 0.49, 0.43), mask=KEEP, sill=True):
        self.box(x0 - w, x0, z0, z1 + w, y, 0.2, kind, col, mask, ch=0.012)
        self.box(x1, x1 + w, z0, z1 + w, y, 0.2, kind, col, mask, ch=0.012)
        self.box(x0, x1, z1, z1 + w, y, 0.2, kind, col, mask, ch=0.012)
        if sill:
            self.box(x0 - w - 0.05, x1 + w + 0.05, z0 - 0.09, z0, y - 0.09, 0.2, kind, col, mask, ch=0.015)

    def shutter(self, x0, x1, z0, z1, y=-0.055, louvre=True, accent=1.0, col=None, mask=KEEP):
        col = col or grey(PAINT)
        kw = dict(kind="flat", col=col, mask=mask, accent=accent)
        w = 0.06
        self.box(x0, x0 + w, z0, z1, y, -0.005, ch=0.008, **kw)
        self.box(x1 - w, x1, z0, z1, y, -0.005, ch=0.008, **kw)
        zm = z0 + (z1 - z0) * 0.42
        for z in (z0, zm, z1 - 0.07):
            self.box(x0 + w, x1 - w, z, z + 0.07, y, -0.005, ch=0.008, **kw)
        dark = grey(col[0] * 0.8)
        if louvre:
            for a, b in ((z0 + 0.07, zm), (zm + 0.07, z1 - 0.07)):
                n = max(1, round((b - a) / 0.052))
                h = (b - a) / n
                for i in range(n):
                    z = a + i * h
                    # slat leaning outwards at the bottom
                    self.faces([(x0 + w, y + 0.006, z), (x1 - w, y + 0.006, z), (x1 - w, -0.012, z + h * 1.1),
                                (x0 + w, -0.012, z + h * 1.1), (x0 + w, -0.004, z), (x1 - w, -0.004, z)],
                               [(0, 1, 2, 3), (4, 5, 1, 0)], "flat", col, mask, accent)  # fmt: skip
        else:
            n = max(2, round((x1 - x0 - 2 * w) / 0.1))
            bw = (x1 - x0 - 2 * w) / n
            for i in range(n):
                self.box(x0 + w + i * bw, x0 + w + (i + 1) * bw - 0.008, z0 + 0.07, z1 - 0.07, y + 0.02, -0.005,
                         "wood_v", col if i % 2 else dark, mask, accent, self.rnd_off())  # fmt: skip

    def flowers(self, x0, x1, z, y=-0.2, box=True, dense=1.0, reds=True):
        """Flower box with geraniums hanging over its edge."""
        r = self.r
        if box:
            self.box(x0, x1, z - 0.02, z + 0.15, y - 0.08, y + 0.1, "wood_h", (0.17, 0.09, 0.05), KEEP, ch=0.01)
        n = int((x1 - x0) * 75 * dense)
        for _ in range(n):
            x = r.uniform(x0 + 0.01, x1 - 0.01)
            g = r.uniform(0.6, 1.25)
            self.ball(x, y + r.uniform(-0.12, 0.05), z + r.uniform(0.04, 0.27), r.uniform(0.025, 0.05),
                      (0.07 * g, 0.17 * g, 0.045 * g), squash=0.7)  # fmt: skip
        pal = [(0.72, 0.03, 0.03), (0.62, 0.02, 0.05), (0.8, 0.08, 0.07), (0.75, 0.16, 0.24)]
        if not reds:
            pal = [(0.7, 0.2, 0.42), (0.8, 0.72, 0.7), (0.72, 0.1, 0.2)]
        for _ in range(int((x1 - x0) * 62 * dense)):
            x = r.uniform(x0, x1)
            zz = z + r.choice((r.uniform(0.12, 0.3), r.uniform(-0.03, 0.2)))
            self.ball(x, y - 0.1 + r.uniform(-0.06, 0.05), zz, r.uniform(0.022, 0.042), r.choice(pal))

    def planks_h(self, holes=(), h=0.2, x_joint=True, y=0.0):
        """Horizontal timber planks (tiling), cut around the holes."""
        n = round(M / h)
        for i in range(n):
            z0, z1 = i * h, (i + 1) * h
            cuts = [0.0, M]
            spans = [(0.0, M)]
            for hx0, hx1, hz0, hz1 in holes:
                if hz0 < z1 - 0.01 and hz1 > z0 + 0.01:
                    spans = [s for a, b in spans for s in ((a, min(b, hx0)), (max(a, hx1), b)) if s[1] - s[0] > 0.01]
            del cuts
            tone = PAINT * self.r.uniform(0.72, 1.16)
            hue = (1.0, self.r.uniform(0.93, 1.02), self.r.uniform(0.84, 1.0))
            off = self.rnd_off()
            for a, b in spans:
                self.box(a - 0.01 if (a, b) == (0.0, M) else a, b + 0.01 if (a, b) == (0.0, M) else b, z0 + 0.004, z1 - 0.006, y, 0.3,
                         "wood_h", grey(tone, hue), off=off, ch=0.018)  # fmt: skip
        self.box(-0.1, M + 0.1, 0, M, 0.05, 0.3, "flat", grey(0.05)) if not holes else None

    def boards_v(self, w=0.2, holes=(), batten=True, z0=0.0, z1=M, x0=0.0, x1=M, y=0.0, weather=0.3):
        n = round((x1 - x0) / w)
        w = (x1 - x0) / n
        for i in range(n):
            a, b = x0 + i * w, x0 + (i + 1) * w
            spans = [(z0, z1)]
            for hx0, hx1, hz0, hz1 in holes:
                if hx0 < b - 0.01 and hx1 > a + 0.01:
                    spans = [s for p, q in spans for s in ((p, min(q, hz0)), (max(p, hz1), q)) if s[1] - s[0] > 0.01]
            tone = PAINT * self.r.uniform(1 - weather, 1 + weather * 0.45)
            hue = (1.0, self.r.uniform(0.94, 1.03), self.r.uniform(0.86, 1.04))
            off = self.rnd_off()
            for p, q in spans:
                self.box(a + 0.004, b - 0.004, p, q, y + self.r.uniform(0, 0.006), y + 0.1, "wood_v", grey(tone, hue),
                         off=off, ch=0.004)  # fmt: skip
                if batten:
                    self.box(a - 0.022, a + 0.022, p, q, y - 0.022, y + 0.05, "wood_v", grey(tone * 0.95, hue), off=off,
                             ch=0.006)  # fmt: skip

    def stones(self, rows=9, holes=(), y=0.0, x0=0.0, x1=M, tone=(0.72, 1.15)):
        """Coursed rubble with recessed mortar."""
        r = self.r
        self.box(x0, x1, 0, M, 0.035, 0.3, "plaster", grey(PAINT * 0.8, (1, 0.97, 0.9)))
        hs = [r.uniform(0.7, 1.3) for _ in range(rows)]
        s = sum(hs)
        z = 0.0
        for h in hs:
            h = h / s * M
            ws = []
            while sum(ws) < x1 - x0:
                ws.append(r.uniform(0.22, 0.62))
            k = (x1 - x0) / sum(ws)
            x = x0 + (r.uniform(-0.2, 0.2) if x1 - x0 == M else 0)
            for w in ws:
                w *= k
                j = lambda: r.uniform(0.0, 0.028)  # noqa: E731
                xa, xb, za, zb = x + 0.01, x + w - 0.01, z + 0.01, z + h - 0.01
                p = [(xa + j(), za + j()), (xb - j(), za + j()), (xb - j(), zb - j()), (xa + j(), zb - j())]
                t = PAINT * r.uniform(*tone)
                hue = (1.0, r.uniform(0.95, 1.0), r.uniform(0.84, 1.0))
                off = self.rnd_off()
                d = y - r.uniform(0, 0.03)
                c = 0.025
                cx, cz = (xa + xb) / 2, (za + zb) / 2
                inner = [(a + (c if a < cx else -c), b + (c if b < cz else -c)) for a, b in p]
                v = [(a, d, b) for a, b in inner] + [(a, 0.0, b) for a, b in p] + [(a, 0.05, b) for a, b in p]
                f = [(0, 1, 2, 3)]
                for i in range(4):
                    q = (i + 1) % 4
                    f += [(4 + i, 4 + q, q, i), (8 + i, 8 + q, 4 + q, 4 + i)]
                self.faces(v, f, "stone", grey(t, hue), off=off)
                x += w
            z += h

    # -- finished object: 3 x 3 copies so shadows and occlusion tile

    def build(self, mats) -> bpy.types.Object:
        kinds = list(KINDS)
        nv = len(self.v)
        v = np.array(self.v, dtype=np.float32)
        allv, faces = [], []
        for dx in (-M, 0, M):
            for dz in (-M, 0, M):
                b = len(allv) * nv
                allv.append(v + np.array([dx, 0, dz], dtype=np.float32))
                faces += [tuple(b + i for i in f) for f in self.f]
        me = bpy.data.meshes.new("module")
        me.from_pydata(np.concatenate(allv).tolist(), [], faces)
        for k in kinds:
            me.materials.append(mats[k])
        me.polygons.foreach_set("material_index", np.array([kinds.index(k) for k in self.kind] * 9, dtype=np.int32))
        for name, data in (("col", self.col), ("msk", self.msk), ("off", self.off)):
            at = me.attributes.new(name, "FLOAT_VECTOR", "FACE")
            at.data.foreach_set("vector", np.array(data * 9, dtype=np.float32).ravel())
        me.update()
        ob = bpy.data.objects.new("module", me)
        bpy.context.collection.objects.link(ob)
        return ob


# ---------------------------------------------------------------- the modules

WHITE = (0.74, 0.73, 0.7)
OAK = (0.26, 0.15, 0.08)
ANTHRACITE = (0.055, 0.06, 0.065)
CONCRETE = (0.42, 0.41, 0.385)


def plaster(m: Module):
    m.wall()


def house_window(m: Module, flowers: bool):
    x0, x1, z0, z1 = 1.0, 2.0, 0.95, 2.35
    m.wall([(x0, x1, z0, z1)])
    m.room(x0, x1, z0, z1, curtain="both" if flowers else "sides")
    m.surround(x0, x1, z0, z1)
    m.sash(x0, x1, z0, z1)
    for a, b in ((x0 - 0.65, x0 - 0.13), (x1 + 0.13, x1 + 0.65)):
        m.shutter(a, b, z0 + 0.0, z1 + 0.03)
    if flowers:
        m.flowers(x0 - 0.08, x1 + 0.08, z0 - 0.02)


def win_shutter(m):
    house_window(m, False)


def win_flowers(m):
    house_window(m, True)


def win_stone(m: Module):
    """Tall town-house window: moulded stone surround with a cornice, string course at the floor line."""
    x0, x1, z0, z1 = 0.97, 2.03, 0.8, 2.45
    m.wall([(x0, x1, z0, z1)])
    m.room(x0, x1, z0, z1, curtain="both")
    m.surround(x0, x1, z0, z1, w=0.17, y=-0.045)
    m.box(x0 - 0.25, x1 + 0.25, z1 + 0.17, z1 + 0.27, -0.13, 0.1, "stone", (0.55, 0.52, 0.46), KEEP, ch=0.03)
    m.box(x0 - 0.2, x1 + 0.2, z1 + 0.12, z1 + 0.18, -0.08, 0.1, "stone", (0.5, 0.47, 0.41), KEEP, ch=0.02)
    m.sash(x0, x1, z0, z1, 2, 1)
    m.box(x0, x1, z0 + 1.08, z0 + 1.15, 0.085, 0.15, "flat", WHITE, KEEP, ch=0.01)
    m.box(-0.1, M + 0.1, 0.0, 0.14, -0.045, 0.1, "stone", (0.5, 0.47, 0.41), KEEP, ch=0.02)


def win_modern(m: Module):
    x0, x1, z0, z1 = 0.6, 2.4, 0.7, 2.45
    m.wall([(x0, x1, z0, z1)])
    m.room(x0, x1, z0, z1, tone=0.06, curtain="sheer")
    fr = dict(col=ANTHRACITE, mask=KEEP)
    m.sash(x0, x1, z0, z1, 1, 1, w=0.06, y=0.13, **fr)
    m.box(1.72, 1.8, z0, z1, 0.115, 0.18, "flat", ANTHRACITE, KEEP, ch=0.008)
    m.box(x0 - 0.03, x1 + 0.03, z0 - 0.04, z0 + 0.005, -0.05, 0.14, "metal", (0.5, 0.5, 0.49), KEEP, ch=0.006)
    # external blinds, a third down
    for i in range(9):
        z = z1 - 0.05 - i * 0.062
        m.faces([(x0 + 0.02, 0.035, z - 0.035), (x1 - 0.02, 0.035, z - 0.035), (x1 - 0.02, 0.09, z + 0.02),
                 (x0 + 0.02, 0.09, z + 0.02)], [(0, 1, 2, 3)], "metal", (0.55, 0.55, 0.53), KEEP)  # fmt: skip
    m.box(x0 + 0.02, x1 - 0.02, z1 - 0.63, z1 - 0.59, 0.03, 0.08, "metal", (0.5, 0.5, 0.48), KEEP, ch=0.006)


def glazing(m: Module):
    """Floor-to-ceiling windows between slab edges (balcony doors, villas)."""
    x0, x1, z0, z1 = 0.14, 2.86, 0.12, 2.62
    m.wall([(x0, x1, z0, z1)])
    m.room(x0, x1, z0, z1, y=1.4, tone=0.07, curtain="none")
    m.room(x0, x0 + 1.0, z0, z1, y=1.4, tone=0.07, curtain="sheer")
    # furniture silhouettes and a floor
    m.box(x0, x1, 0.0, z0, 0.2, 1.4, "wood_h", (0.2, 0.14, 0.09), 0.1)
    m.box(1.5, 2.5, z0, z0 + 0.45, 0.8, 1.2, "flat", (0.24, 0.23, 0.22), 0.05, ch=0.05)
    m.box(1.45, 2.55, z0 + 0.4, z0 + 0.75, 1.1, 1.3, "flat", (0.24, 0.23, 0.22), 0.05, ch=0.05)
    m.sash(x0, x1, z0, z1, 3, 1, y=0.12, w=0.05, col=ANTHRACITE)
    m.box(-0.1, M + 0.1, 2.72, 2.8, -0.03, 0.1, "metal", (0.45, 0.45, 0.44), KEEP, ch=0.008)


def timber(m: Module):
    m.planks_h()


def win_timber(m: Module):
    x0, x1, z0, z1 = 1.02, 1.98, 0.95, 2.2
    m.planks_h([(x0, x1, z0, z1)])
    m.room(x0, x1, z0, z1, curtain="both")
    # carved surround
    kw = dict(kind="wood_h", col=(0.62, 0.55, 0.45), mask=KEEP)
    m.surround(x0, x1, z0, z1, w=0.1, y=-0.035, **kw)
    n = 7
    w = (x1 - x0 + 0.3) / n
    for i in range(n):
        a = x0 - 0.15 + i * w
        m.prism([(a, z1 + 0.1), (a + w, z1 + 0.1), (a + w, z1 + 0.2), (a + w / 2, z1 + 0.27), (a, z1 + 0.2)], -0.055, 0.0,
                **kw)  # fmt: skip
    m.sash(x0, x1, z0, z1, 2, 2)
    for a, b in ((x0 - 0.62, x0 - 0.11), (x1 + 0.11, x1 + 0.62)):
        m.shutter(a, b, z0, z1 + 0.02, louvre=False)
    m.flowers(x0 - 0.12, x1 + 0.12, z0 - 0.04, dense=1.15)


def boards(m: Module):
    m.boards_v()


def riegel_frame(m: Module, holes, braces: str):
    kw = dict(kind="wood_h", accent=1.0, y0=-0.018, y1=0.1)
    kv = dict(kw, kind="wood_v")
    c = lambda: grey(PAINT * m.r.uniform(0.75, 1.05))  # noqa: E731
    m.wall(holes)
    m.box(-0.1, M + 0.1, 0.0, 0.19, col=c(), ch=0.01, **kw)
    m.box(-0.1, M + 0.1, 2.83, 3.0, col=c(), ch=0.01, **kw)
    m.box(-0.09, 0.09, 0.19, 2.83, col=c(), ch=0.01, **kv)
    m.box(M - 0.09, M + 0.09, 0.19, 2.83, col=grey(0), ch=0.01, **kv) if False else None
    b = dict(kv, y0=-0.014)
    if braces == "plain":
        m.box(1.42, 1.58, 0.19, 2.83, col=c(), ch=0.01, **kv)
        m.beam(0.12, 0.2, 1.42, 2.8, 0.15, col=c(), **b)
        m.beam(2.88, 0.2, 1.58, 2.8, 0.15, col=c(), **b)
        m.box(0.09, 1.42, 1.42, 1.56, col=c(), ch=0.01, **dict(kw, y0=-0.012))
        m.box(1.58, 2.91, 1.42, 1.56, col=c(), ch=0.01, **dict(kw, y0=-0.012))
    else:
        for a in (0.78, 2.22):
            m.box(a - 0.075, a + 0.075, 0.19, 2.83, col=c(), ch=0.01, **kv)
        m.box(0.09, M - 0.09, 0.82, 0.96, col=c(), ch=0.01, **kw)
        m.box(0.85, 2.15, 2.3, 2.44, col=c(), ch=0.01, **kw)
        m.beam(0.85, 0.2, 2.15, 0.82, 0.12, col=c(), **b)
        m.beam(2.15, 0.2, 0.85, 0.82, 0.12, col=c(), **b)
        m.beam(0.1, 1.0, 0.72, 2.8, 0.12, col=c(), **b)
        m.beam(2.9, 1.0, 2.28, 2.8, 0.12, col=c(), **b)


def riegel(m):
    riegel_frame(m, (), "plain")


def win_riegel(m: Module):
    x0, x1, z0, z1 = 0.99, 2.01, 0.98, 2.3
    riegel_frame(m, [(x0, x1, z0, z1)], "window")
    m.room(x0, x1, z0, z1, curtain="both")
    m.surround(x0, x1, z0, z1, w=0.06, y=-0.03, kind="wood_h", col=WHITE)
    m.sash(x0, x1, z0, z1, 2, 3)
    for a, b in ((x0 - 0.56, x0 - 0.07), (x1 + 0.07, x1 + 0.56)):
        m.shutter(a, b, z0, z1 + 0.02, y=-0.075, accent=0.0, col=(0.05, 0.13, 0.075), mask=KEEP)
    m.flowers(x0 - 0.06, x1 + 0.06, z0 - 0.04, dense=0.9)


def stone(m: Module):
    m.stones()


def door(m: Module):
    x0, x1, z0, z1 = 0.95, 2.05, 0.0, 2.45
    m.wall([(x0, x1, z0, z1), (2.42, 2.82, 1.25, 2.05)])
    m.surround(x0, x1, z0, z1, w=0.15, y=-0.04, sill=False)
    m.box(x0 - 0.22, x1 + 0.22, z1 + 0.15, z1 + 0.24, -0.12, 0.1, "stone", (0.55, 0.52, 0.46), KEEP, ch=0.03)
    # leaf with panels, glazed transom above
    m.box(x0, x1, 0.12, 2.08, 0.14, 0.2, "wood_v", grey(PAINT), accent=1.0)
    for a in (x0 + 0.12, 1.55):
        for b0, b1 in ((0.28, 0.95), (1.1, 1.9)):
            m.box(a, a + 0.38, b0, b1, 0.115, 0.15, "wood_v", grey(PAINT * 0.92), accent=1.0, ch=0.02)
    m.box(1.0, 1.06, 1.02, 1.1, 0.07, 0.14, "flat", (0.6, 0.45, 0.2), KEEP)
    m.box(x0, x1, 2.08, 2.15, 0.1, 0.2, "wood_h", grey(PAINT), accent=1.0, ch=0.01)
    m.room(x0, x1, 2.15, z1, curtain="none")
    m.sash(x0, x1, 2.15, z1, 3, 1, w=0.035)
    m.box(x0 - 0.25, x1 + 0.25, 0.0, 0.12, -0.2, 0.2, "stone", CONCRETE, KEEP, ch=0.015)
    # little window, lamp, letter box
    m.room(2.42, 2.82, 1.25, 2.05, curtain="sheer")
    m.surround(2.42, 2.82, 1.25, 2.05, w=0.08)
    m.sash(2.42, 2.82, 1.25, 2.05, 1, 2, w=0.04)
    m.box(0.6, 0.72, 1.9, 2.12, -0.12, 0.0, "flat", (0.85, 0.7, 0.42), KEEP, ch=0.02)
    m.box(0.58, 0.74, 2.12, 2.16, -0.14, 0.0, "flat", ANTHRACITE, KEEP)
    m.box(0.36, 0.66, 1.05, 1.33, -0.09, 0.0, "metal", (0.35, 0.35, 0.34), KEEP, ch=0.01)


def shop(m: Module):
    x0, x1, z0, z1 = 0.22, 2.78, 0.45, 2.35
    m.wall([(x0, x1, z0, z1)], "stone", (0.5, 0.47, 0.42), KEEP)
    m.room(x0, x1, z0, z1, y=1.3, tone=0.09, curtain="none")
    # display: shelf with goods, warm lit back wall
    m.box(x0, x1, z0 - 0.1, z0 + 0.03, 0.2, 1.2, "wood_h", (0.42, 0.3, 0.18), 0.2)
    m.box(x0, x1, z0 + 0.03, z1, 1.2, 1.25, "plaster", (0.34, 0.25, 0.15), 0.1)
    for sh in (0.52, 1.02, 1.5):
        if sh > 0.6:
            m.box(x0 + 0.1, x1 - 0.1, sh - 0.03, sh, 0.7, 1.15, "wood_h", (0.3, 0.2, 0.12), 0.15)
        x = x0 + 0.15
        while x < x1 - 0.3:
            w = m.r.uniform(0.08, 0.26)
            h = m.r.uniform(0.1, 0.36)
            c = m.r.choice([(0.5, 0.1, 0.07), (0.55, 0.42, 0.16), (0.12, 0.26, 0.34), (0.6, 0.55, 0.46), (0.16, 0.3, 0.12),
                            (0.45, 0.24, 0.1)])  # fmt: skip
            m.box(x, x + w, sh, sh + h, 0.75, 1.0, "flat", c, 0.3, ch=0.02)
            x += w + m.r.uniform(0.03, 0.16)
    m.sash(x0, x1, z0, z1, 2, 1, y=0.08, w=0.07, col=OAK, kind="wood_h")
    m.box(x0, x1, 2.0, 2.05, 0.09, 0.15, "wood_h", OAK, KEEP, ch=0.01)
    m.box(x0 - 0.12, x1 + 0.12, z1 + 0.05, z1 + 0.5, -0.06, 0.1, "wood_h", grey(PAINT), accent=1.0, ch=0.02)
    m.box(x0 - 0.18, x1 + 0.18, z1 + 0.5, z1 + 0.57, -0.12, 0.1, "wood_h", grey(PAINT * 0.9), accent=1.0, ch=0.02)
    # gilded sign strokes
    x = 0.95
    while x < 2.05:
        w = m.r.uniform(0.05, 0.13)
        m.box(x, x + w, z1 + 0.18, z1 + 0.18 + m.r.choice((0.14, 0.14, 0.2)), -0.075, -0.05, "flat", (0.8, 0.66, 0.36),
              KEEP)  # fmt: skip
        x += w + 0.035
    m.box(-0.1, M + 0.1, 0.0, 0.3, -0.03, 0.1, "stone", (0.34, 0.32, 0.29), KEEP, ch=0.02)


def garage(m: Module):
    x0, x1, z0, z1 = 0.22, 2.78, 0.0, 2.3
    m.wall([(x0, x1, z0, z1)])
    n = 5
    h = (z1 - z0) / n
    for i in range(n):
        a = z0 + i * h
        m.box(x0, x1, a + 0.004, a + h - 0.006, 0.14, 0.25, "metal", grey(PAINT * 0.98), accent=1.0, ch=0.014)
        for j in range(1, 4):
            m.box(x0, x1, a + h * j / 4 - 0.006, a + h * j / 4 + 0.006, 0.133, 0.15, "metal", grey(PAINT * 0.8), accent=1.0)
    for i in range(4):
        a = x0 + 0.2 + i * 0.58
        m.box(a, a + 0.42, z0 + 3 * h + 0.12, z0 + 3 * h + 0.36, 0.13, 0.15, "flat", (0.05, 0.06, 0.07), GLASS)
    m.box(1.4, 1.6, 0.9, 0.93, 0.1, 0.15, "metal", (0.3, 0.3, 0.3), KEEP)
    m.surround(x0, x1, z0, z1, w=0.09, y=-0.012, kind="plaster", col=CONCRETE, sill=False)


def barn_door(m: Module):
    """Round-arched double gate of a hay barn."""
    cx, r_, spring = 1.5, 1.28, 1.42
    arch = [(cx + r_ * math.cos(t), spring + (2.82 - spring) * math.sin(t)) for t in np.linspace(0, math.pi, 17)]
    # boarded wall above the arch: boards end at the curve
    n = 15
    w = M / n
    for i in range(n):
        a, b = i * w, (i + 1) * w
        xm = (a + b) / 2
        d = abs(xm - cx) / r_
        z = 0.0 if d >= 1 else spring + (2.82 - spring) * math.sqrt(1 - d * d)
        tone = PAINT * m.r.uniform(0.72, 1.12)
        m.box(a + 0.004, b - 0.004, z, M, 0, 0.12, "wood_v", grey(tone), off=m.rnd_off(), ch=0.004)
    # timber arch
    outer = [(cx + (r_ + 0.14) * math.cos(t), spring + (2.82 - spring + 0.12) * math.sin(t)) for t in np.linspace(0, math.pi, 17)]
    for i in range(16):
        m.prism([arch[i], outer[i], outer[i + 1], arch[i + 1]], -0.05, 0.14, "wood_h", grey(PAINT * 0.55), off=m.rnd_off())
    for s in (-1, 1):
        a, b = sorted((cx + s * r_, cx + s * (r_ + 0.14)))
        m.box(a, b, 0, spring, -0.05, 0.14, "wood_v", grey(PAINT * 0.55), ch=0.01)
    # door leaves
    m.boards_v(0.16, batten=False, x0=cx - r_, x1=cx + r_, y=0.09, weather=0.22, z1=2.84)
    for s in (-1, 1):
        a, b = sorted((cx + s * 0.03, cx + s * (r_ - 0.05)))
        for z in (0.35, 1.45):
            m.box(a, b, z, z + 0.14, 0.05, 0.1, "wood_h", grey(PAINT * 0.75), ch=0.01)
        m.beam(a if s > 0 else b, 0.45 if True else 0, b if s > 0 else a, 1.48, 0.12, 0.055, 0.1, kind="wood_h",
               col=grey(PAINT * 0.72))  # fmt: skip
        for z in (0.39, 1.49):
            m.box(*sorted((cx + s * (r_ - 0.6), cx + s * (r_ - 0.02))), z, z + 0.05, 0.03, 0.06, "flat", (0.04, 0.04, 0.04), KEEP)
    m.box(cx - 0.012, cx + 0.012, 0, 2.8, 0.06, 0.12, "flat", grey(0.06), KEEP)


def curtain_wall(m: Module):
    fr = dict(kind="metal", col=(0.36, 0.37, 0.38), mask=KEEP)
    m.box(0, M, 0, 0.62, 0.06, 0.3, "metal", grey(PAINT), TINT)
    m.box(-0.1, M + 0.1, 0.6, M, 0.9, 1.0, "flat", (0.075, 0.09, 0.105), GLASS)
    m.box(-0.1, M + 0.1, 2.8, M, 0.1, 0.9, "flat", (0.4, 0.4, 0.38), 0.05)  # ceiling
    for x in (0.3, 1.3, 2.3):
        m.box(x, x + 0.5, 2.77, 2.8, 0.3, 0.8, "flat", (1.6, 1.5, 1.3), 0.05)
    # blinds in one bay
    for i in range(14):
        z = 2.85 - i * 0.07
        m.box(1.03, 1.97, z, z + 0.045, 0.2, 0.22, "metal", (0.42, 0.42, 0.41), 0.2)
    for x in (0.0, 1.0, 2.0, 3.0):
        m.box(x - 0.03, x + 0.03, 0, M, -0.05, 0.12, ch=0.006, **fr)
    for z in (0.03, 0.62, 2.9):
        m.box(-0.1, M + 0.1, z - 0.03, z + 0.03, -0.02, 0.12, ch=0.006, **fr)


def corrugated(m: Module):
    n = 20
    k = 8
    v, f = [], []
    for i in range(n * k + 1):
        x = M * i / (n * k)
        t = (i % k) / k
        y = -0.03 * min(1, max(0, 2.2 * (0.5 - abs(2 * abs(t - 0.5) - 0.5)) if False else 1.6 * math.sin(2 * math.pi * t)))
        v += [(x, y, 0.0), (x, y, M)]
    for i in range(n * k):
        f.append((2 * i, 2 * i + 2, 2 * i + 3, 2 * i + 1))
    m.faces(v, f, "metal", grey(PAINT))
    m.box(-0.1, M + 0.1, 0.0, 0.03, -0.045, 0.0, "metal", grey(PAINT * 0.8))
    for i in range(0, n, 2):
        for z in (0.35, 1.5, 2.65):
            m.ball(M * (i + 0.25) / n, -0.03, z, 0.014, grey(0.3), KEEP)


def win_church(m: Module):
    """Round-arched church window; the module is stretched to twice its height or more on the wall."""
    cx, hw, z0, spring, top = 1.5, 0.55, 0.62, 2.2, 2.5
    ts = np.linspace(0, math.pi, 17)
    arch = [(cx + hw * math.cos(t), spring + (top - spring) * math.sin(t)) for t in ts]
    wall_top = [(cx + hw * math.cos(t), M) for t in ts]
    m.box(0, cx - hw, 0, M, 0, 0.3)
    m.box(cx + hw, M, 0, M, 0, 0.3)
    m.box(cx - hw, cx + hw, 0, z0, 0, 0.3)
    for i in range(16):
        m.prism([arch[i], wall_top[i], wall_top[i + 1], arch[i + 1]], 0, 0.3)
    outer = [(cx + (hw + 0.14) * math.cos(t), spring + (top - spring + 0.07) * math.sin(t)) for t in ts]
    st = dict(kind="stone", col=(0.52, 0.48, 0.41), mask=KEEP)
    for i in range(16):
        m.prism([arch[i], outer[i], outer[i + 1], arch[i + 1]], -0.035, 0.3, **st)
    m.box(cx - hw - 0.14, cx - hw, z0, spring, -0.035, 0.3, ch=0.01, **st)
    m.box(cx + hw, cx + hw + 0.14, z0, spring, -0.035, 0.3, ch=0.01, **st)
    m.box(cx - hw - 0.2, cx + hw + 0.2, z0 - 0.06, z0, -0.1, 0.3, ch=0.015, **st)
    # leaded, faintly coloured panes
    nx, nz = 6, 12
    for i in range(nx):
        for j in range(nz):
            c = m.r.choice([(0.07, 0.09, 0.11), (0.09, 0.11, 0.12), (0.06, 0.08, 0.12), (0.12, 0.1, 0.07), (0.1, 0.05, 0.05)])
            xa = cx - hw + 2 * hw * i / nx
            za = z0 + (top - z0) * j / nz
            m.box(xa + 0.008, xa + 2 * hw / nx - 0.008, za + 0.004, za + (top - z0) / nz - 0.004, 0.2, 0.22, "flat", c, GLASS)
    m.box(cx - hw, cx + hw, z0, top, 0.22, 0.26, "flat", (0.02, 0.02, 0.02), KEEP)
    m.box(cx - 0.03, cx + 0.03, z0, top, 0.15, 0.25, "stone", (0.45, 0.42, 0.36), KEEP)


def roof_tiles(m: Module, nx: int, nz: int, rounded: bool, vary: float, kind="clay", lift=0.05):
    w, h = M / nx, M / nz
    for j in range(nz):
        sh = 0.5 * w if j % 2 else 0.0
        for i in range(nx):
            x = i * w + sh
            z = j * h
            g = 0.006
            t = PAINT * m.r.uniform(1 - vary, 1 + vary * 0.5)
            hue = (1.0, m.r.uniform(0.9, 1.04), m.r.uniform(0.85, 1.05))
            y0 = -lift + m.r.uniform(-0.006, 0.006)
            if rounded:
                p = [(x + g, z + 0.3 * h), (x + 0.2 * w, z + 0.08 * h), (x + 0.5 * w, z), (x + 0.8 * w, z + 0.08 * h),
                     (x + w - g, z + 0.3 * h)]  # fmt: skip
            else:
                p = [(x + g, z + m.r.uniform(0, 0.05) * h), (x + w - g, z + m.r.uniform(0, 0.05) * h)]
            # the front edge stands proud, the back dips under the next course
            v = [(a, y0, b) for a, b in p] + [(x + w - g, 0.0, z + 1.25 * h), (x + g, 0.0, z + 1.25 * h)]
            n = len(p)
            v += [(a, y0 + 0.03, b) for a, b in p]
            f = [tuple(range(n + 2))] + [(n + 2 + q, n + 3 + q, q + 1, q) for q in range(n - 1)]
            m.faces(v, f, kind, grey(t, hue), off=m.rnd_off())
    m.box(-0.1, M + 0.1, 0, M, 0.0, 0.05, "flat", grey(0.1))


def clay(m):
    roof_tiles(m, 16, 18, True, 0.3)


def shingle(m):
    roof_tiles(m, 10, 16, False, 0.26, "stone", 0.035)


def metal(m: Module):
    m.box(-0.1, M + 0.1, 0, M, 0, 0.1, "metal", grey(PAINT))
    for i in range(6):
        x = 0.25 + i * 0.5
        m.box(x - 0.018, x + 0.018, 0, M, -0.05, 0, "metal", grey(PAINT * 1.02), ch=0.008)
    m.box(-0.1, M + 0.1, 0.0, 0.02, -0.012, 0.0, "metal", grey(PAINT * 0.9))


def gravel(m: Module):
    m.box(-0.1, M + 0.1, 0, M, 0, 0.1, "stone", (0.3, 0.29, 0.27), KEEP)
    r = m.r
    for _ in range(5200):
        t = r.uniform(0.22, 0.52)
        m.ball(r.uniform(0, M), r.uniform(-0.01, 0.0), r.uniform(0, M), r.uniform(0.016, 0.034), grey(t, (1, 0.97, 0.91)))
    for _ in range(26):  # sedum patches
        cx, cz, rad = r.uniform(0, M), r.uniform(0, M), r.uniform(0.08, 0.32)
        for _ in range(int(260 * rad)):
            a, d = r.uniform(0, 6.28), rad * math.sqrt(r.random())
            g = r.uniform(0.6, 1.2)
            m.ball((cx + d * math.cos(a)) % M, -0.02, (cz + d * math.sin(a)) % M, r.uniform(0.02, 0.045),
                   (0.15 * g, 0.17 * g, 0.07 * g))  # fmt: skip


def trim(m: Module):
    """Strips tiling in x only: 0-1.15 m carved balustrade with geraniums, 1.25-2.2 m metal railing, 2.3-3 m solar."""
    # carved boards
    m.box(-0.1, M + 0.1, -0.02, 1.2, 0.06, 0.1, "flat", grey(0.05))
    n = 20
    w = M / n
    for i in range(n):
        a, b = i * w + 0.004, (i + 1) * w - 0.004
        c = (a + b) / 2
        t = grey(PAINT * m.r.uniform(0.78, 1.1), (1, 0.97, 0.92))
        s = 0.032
        # both edges are cut so that neighbours form a diamond and a tear
        left = [(a, 0.0), (a, 0.2), (a + s, 0.28), (a, 0.36), (a, 0.46), (a + s * 0.9, 0.54), (a + s * 0.6, 0.62), (a, 0.68), (a, 0.86)]
        right = [(2 * c - x, z) for x, z in reversed(left)]
        off = m.rnd_off()
        for k in range(len(left) - 1):
            l0, l1 = left[k], left[k + 1]
            r0, r1 = right[-1 - k], right[-2 - k]
            m.prism([l0, r0, r1, l1], 0.0, 0.03, "wood_v", t, off=off)
    m.box(-0.1, M + 0.1, 0.0, 0.09, -0.03, 0.03, "wood_h", grey(PAINT * 0.8), ch=0.012)
    m.box(-0.1, M + 0.1, 0.8, 0.9, -0.05, 0.03, "wood_h", grey(PAINT * 0.85), ch=0.015)
    m.box(-0.1, M + 0.1, 0.9, 1.2, 0.0, 0.05, "flat", (0.05, 0.11, 0.03), KEEP)
    m.flowers(-0.02, M + 0.02, 0.86, y=-0.1, box=False, dense=1.5)
    # metal railing before a matt panel
    m.box(-0.1, M + 0.1, 1.22, 2.24, 0.06, 0.1, "metal", grey(PAINT * 0.8))
    for i in range(30):
        x = 0.05 + i * 0.1
        m.box(x - 0.009, x + 0.009, 1.22, 2.18, -0.01, 0.01, "metal", (0.16, 0.165, 0.17), KEEP)
    for z in (1.3, 2.14):
        m.box(-0.1, M + 0.1, z, z + 0.045, -0.03, 0.02, "metal", (0.2, 0.2, 0.205), KEEP, ch=0.008)
    # photovoltaic panels
    m.box(-0.1, M + 0.1, 2.28, 3.05, 0.0, 0.05, "metal", (0.35, 0.36, 0.37), KEEP)
    for i in range(3):
        for a in range(6):
            for b in range(6):
                x = i + 0.02 + a * 0.16
                z = 2.315 + b * 0.112
                t = m.r.uniform(0.9, 1.1)
                m.box(x + 0.003, x + 0.157, z + 0.002, z + 0.110, -0.006, 0.0, "flat", (0.012 * t, 0.018 * t, 0.045 * t), 0.3)


# ---------------------------------------------------------------- rendering


def scene_setup():
    s = bpy.context.scene
    setup_cycles(48, transparent=False, threads=2)
    s.cycles.max_bounces = 4
    s.cycles.diffuse_bounces = 3
    s.render.resolution_x = s.render.resolution_y = SIZE * SS
    s.render.image_settings.file_format = "PNG"
    s.render.image_settings.color_depth = "16"
    s.render.image_settings.color_mode = "RGB"
    s.cycles.pixel_filter_type = "BLACKMAN_HARRIS"
    cam = bpy.data.cameras.new("cam")
    cam.type = "ORTHO"
    cam.ortho_scale = M
    co = bpy.data.objects.new("cam", cam)
    co.location = (M / 2, -10, M / 2)
    co.rotation_euler = (math.pi / 2, 0, 0)
    bpy.context.collection.objects.link(co)
    s.camera = co
    w = bpy.data.worlds.new("w")
    s.world = w
    w.use_nodes = True
    w.node_tree.nodes["Background"].inputs["Color"].default_value = (1, 1, 1, 1)
    sun = bpy.data.lights.new("sun", "SUN")
    sun.angle = math.radians(12)
    so = bpy.data.objects.new("sun", sun)
    # from the upper left, in front of the wall
    so.rotation_euler = (math.radians(42), 0, math.radians(-24))
    bpy.context.collection.objects.link(so)
    return w, sun


def flat_level(w, sun, mats, tmp) -> float:
    """Radiance of a flat white-ish wall under the lamps, to normalise the renders to albedo."""
    m = Module(0)
    m.box(0, M, 0, M, 0, 0.1, "flat", grey(0.5))
    a = shoot(m, mats, tmp)
    return float(a.mean()) / 0.5


def shoot(m: Module, mats, tmp) -> np.ndarray:
    s = bpy.context.scene
    ob = m.build(mats)
    s.view_settings.view_transform = "Raw"
    s.render.filepath = tmp
    bpy.ops.render.render(write_still=True)
    a = load_rgba(tmp)[..., :3]
    me = ob.data
    bpy.data.objects.remove(ob)
    bpy.data.meshes.remove(me)
    return a


def down(a: np.ndarray) -> np.ndarray:
    return a.reshape(SIZE, SS, SIZE, SS, -1).mean((1, 3))


def to_srgb(a: np.ndarray) -> np.ndarray:
    a = np.clip(a, 0, 1)
    return np.where(a <= 0.0031308, a * 12.92, 1.055 * a ** (1 / 2.4) - 0.055)


def main() -> None:
    argv = sys.argv[1:]
    only = [int(x) for x in argv[argv.index("--only") + 1].split(",")] if "--only" in argv else None
    preview = argv[argv.index("--preview") + 1] if "--preview" in argv else None
    reset()
    mats = make_materials(detail_images())
    w, sun = scene_setup()
    bg = w.node_tree.nodes["Background"]
    s = bpy.context.scene
    tmp = os.path.join(preview or CACHE, "facade-tmp.png")
    if preview:
        os.makedirs(preview, exist_ok=True)

    LIGHT, SUN = 0.42, 1.0  # kept below 1 so that highlights do not clip in the PNG
    bg.inputs["Strength"].default_value, sun.energy = LIGHT, SUN
    level = flat_level(w, sun, mats, tmp)
    rgb, mask = [], []
    for i, name in enumerate(LAYERS):
        if only and i not in only:
            continue
        m = Module(100 + i)
        globals()[name](m)
        bg.inputs["Strength"].default_value, sun.energy = LIGHT, SUN
        s.cycles.samples, s.cycles.use_denoising = 40, True
        show(mats, "bsdf")
        c = to_srgb(down(shoot(m, mats, tmp)) / level)
        show(mats, "em")
        bg.inputs["Strength"].default_value, sun.energy = 0, 0
        s.cycles.samples, s.cycles.use_denoising = 12, False
        k = down(shoot(m, mats, tmp))
        show(mats, "bsdf")
        k[..., 2] = 0
        rgb.append(c)
        mask.append(k)
        print(f"  {i:2d} {name}: {len(m.f)} faces, mean {c.mean((0, 1)).round(2)}", flush=True)
        if preview:
            save_image(os.path.join(preview, f"{i:02d}-{name}.png"), np.concatenate([np.concatenate([c, c], 1), np.concatenate([k, k], 1)], 0))
    if not only:
        # mask as grey + accent in separate halves: chroma subsampling would blur a coloured image
        save_image(out("facades.webp"), np.concatenate(rgb), 88)
        ks = np.concatenate(mask)
        save_image(out("facades-mask.webp"), np.concatenate([ks[..., 0], ks[..., 1]], 1), 80)
    if os.path.exists(tmp):
        os.remove(tmp)


main()
