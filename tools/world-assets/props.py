"""Roadside props, boats, aircraft and vehicles -> app/src/world/assets/props.glb (attribute layout: organic.py).

Usage: python props.py [kind ...]   named kinds only: rebuild these, take the rest from the cache.
"""

from __future__ import annotations

import sys

from organic import *  # noqa: F403
from common import out, reset

C = srgb
RNG = np.random.default_rng
WOOD, WOOD_D = 0x8A7A66, 0x5E4E3E
STEEL = 0xA9AEB2


def noise(P, seed, scale):
    r = RNG(seed)
    v = np.zeros(len(P))
    for _ in range(7):
        d = r.normal(size=3)
        d /= np.linalg.norm(d)
        v += np.sin(P @ d * (2 * math.pi / scale) * r.uniform(0.7, 1.9) + r.uniform(0, 6.28)) * 0.3
    return v


def grounded(m, h=0.25, k=0.45):
    """Darken towards the ground: fakes contact occlusion and dirt."""
    return m.shade(lambda P, N: 1 - k * (1 - smoothstep(0.0, h, P[:, 1])))


def log(a, b, r, sides=7, c=WOOD, ring=0xC9A878, seed=0, taper=1.0) -> Mesh:
    m = tube([a, tuple((np.array(a) + b) / 2), b], [r, r * (1 + taper) / 2, r * taper], sides, True, C(c), phase=seed)
    n = sides * 3
    m.C[n:] = C(ring)
    return m


# ---- farm and field ----


def hay(wrapped):
    R, L = 0.62, 1.22
    prof = [(0.0, L / 2), (R * 0.55, L / 2 + 0.012), (R * 0.93, L / 2 - 0.015), (R, L / 2 - 0.09), (R * 1.01, 0), (R, -L / 2 + 0.09), (R * 0.93, -L / 2 + 0.015), (R * 0.55, -L / 2 - 0.012), (0, -L / 2)]
    m = lathe(prof[::-1], 20, deg=50).xform(rot(rz=90))
    m.P[:, 1] = np.where(m.P[:, 1] < -0.55, -0.55 + (m.P[:, 1] + 0.55) * 0.15, m.P[:, 1]) + 0.56
    r = np.linalg.norm(m.P[:, 1:] - [0.56, 0], axis=1)
    if wrapped:
        m.P += m.N * (0.008 * np.sin(np.arctan2(m.P[:, 1] - 0.56, m.P[:, 2]) * 9 + m.P[:, 0] * 14))[:, None]
        m = crease(m, 60)
        m.color(C(0xE4E7E2)).shade(lambda P, N: 0.92 + 0.08 * np.sin(P[:, 0] * 45))
        m.set_gloss(np.full(len(m.P), 0.5))
    else:
        ang = np.arctan2(m.P[:, 1] - 0.56, m.P[:, 2])
        spiral = 0.5 + 0.5 * np.sin(r * 42 + ang)
        end = np.abs(m.N[:, 0]) > 0.7
        c = np.where(end[:, None], mix(C(0xC9A95E), C(0x8E7038), spiral), mix(C(0xD0B26A), C(0xA98A4A), 0.5 + 0.5 * noise(m.P, 3, 0.25)))
        m.C[:] = c
        # tufts sticking out break the clean outline
        g = RNG(4)
        tf = []
        for _ in range(26):
            a, x = g.uniform(0, 2 * math.pi), g.uniform(-0.55, 0.55)
            n = np.array([0, math.sin(a), math.cos(a)])
            p = np.array([x, 0.56, 0]) + n * R * 0.99
            if p[1] < 0.15:
                continue
            t = np.cross(n, [1, 0, 0]) * g.uniform(-1, 1) + np.array([g.uniform(-1, 1), 0, 0])
            tf.append(Mesh([p - t * 0.02, p + t * 0.02, p + n * g.uniform(0.03, 0.07) + t * 0.09], [(0, 1, 2)], C=C(0xD8BE7C)).double())
        m = merge(m, *tf)
    return grounded(m, 0.35), {}


def wooden_fence():
    """Two split rails on a post in the middle; the posts of neighbouring sections share the 3 m rhythm."""
    g = RNG(2)
    ms = [log((0, -0.35, 0), (0.01, 1.13, 0.01), 0.065, 8, 0x7E6E5C, seed=0.3, taper=0.88)]
    top = lathe([(0.057, 1.125), (0.04, 1.165), (0.0, 1.175)], 8, C(0x9A8A74)).xform(t=(0.01, 0, 0.01))
    ms.append(top)
    for y, x, r in ((0.98, 0.075, 0.045), (0.55, 0.072, 0.048)):
        n = 7
        z = np.linspace(-1.5, 1.5, n)
        wob = np.sin(np.linspace(0, 2 * math.pi, n) + y * 7) * 0.012
        pts = np.column_stack([x + wob * 0.6, y + wob, z])
        rr = [(r * (0.72 + 0.06 * math.sin(i * 2.1)), r * (1.15 + 0.08 * math.cos(i * 1.7))) for i in range(n - 1)]
        rail = tube(pts, [*rr, rr[0]], 6, False)
        rail.C = mix(C(0x9A8C78), C(0x6B5C4B), 0.5 + 0.5 * noise(rail.P * [6, 6, 0.8], int(y * 10), 1.0))
        ms.append(rail)
    m = merge(*ms)
    return grounded(m, 0.4, 0.35), {}


def fence_post():
    """Electric fence: slim plastic-capped wooden post with insulator. Wires are drawn by whoever places them."""
    m = merge(log((0, -0.3, 0), (0, 1.05, 0), 0.032, 6, 0x9A8468, taper=0.9),
              tube([(0.03, 0.98, 0), (0.07, 0.98, 0)], 0.016, 5, True, C(0xE8B020)),
              tube([(0.03, 0.62, 0), (0.07, 0.62, 0)], 0.016, 5, True, C(0xE8B020)))
    return grounded(m, 0.3), {}


def stone_wall():
    """Dry stone: irregular stones stand proud of dark joints on both faces, slabs on top. Seamless along z."""
    g = RNG(11)
    ms = []
    levels = [0.0, 0.27, 0.50, 0.68]
    amp = [0.0, 0.035, 0.03, 0.02]
    ph = g.uniform(0, 6.28, 4)
    line = lambda k, z: levels[k] + amp[k] * (np.sin(z * 2 * math.pi / 3 * 2 + ph[k]) + 0.6 * np.sin(z * 2 * math.pi / 3 * 5 + 2 * ph[k])) * 0.6
    half = lambda y: 0.29 - 0.10 * y / 0.7

    def stone(q, out, c, lift):
        """q: 4 corners (counter-clockwise seen from outside), out: outward normal."""
        q = np.array(q)
        cen = q.mean(0)
        size = np.linalg.norm(q - cen, axis=1, keepdims=True)
        inner = q + (cen - q) * (0.05 / size + 0.03) + np.array(out) * lift
        P = np.vstack([q, inner, [inner.mean(0) + np.array(out) * 0.018]])
        F = [f for i in range(4) for f in ((i, (i + 1) % 4, 4 + (i + 1) % 4), (i, 4 + (i + 1) % 4, 4 + i), (4 + i, 4 + (i + 1) % 4, 8))]
        m = crease(Mesh(P, F), 50)
        m.color(c)
        d = np.min(np.linalg.norm(m.P[:, None] - q[None], axis=2), axis=1)
        return m.shade(np.where(d < 1e-6, 0.22, 1.0))

    def tone():
        c = mix(C(0xACA79B), C(0x7A756C), np.array([g.uniform()]))[0]
        return c * np.array(C(0xFFF0DC)) if g.uniform() < 0.3 else c

    for sx in (1, -1):
        for k in range(3):
            n = [5, 6, 7][k]
            cut = (np.arange(n) + 0.5 * (k % 2) + g.uniform(-0.24, 0.24, n)) * 3 / n - 1.5
            tilt = g.uniform(-0.03, 0.03, n)
            cut, tilt = np.append(cut, cut[0] + 3), np.append(tilt, tilt[0])
            for i in range(n):
                p = lambda z, kk: (sx * half(line(kk, z)), line(kk, z), z)
                q = [p(cut[i] - tilt[i], k), p(cut[i + 1] - tilt[i + 1], k), p(cut[i + 1] + tilt[i + 1], k + 1), p(cut[i] + tilt[i], k + 1)]
                ms.append(stone(q if sx < 0 else q[::-1], (sx, 0, 0), tone(), g.uniform(0.025, 0.05)))
    n = 6
    cut = (np.arange(n) + g.uniform(-0.2, 0.2, n)) * 3 / n - 1.5
    cut = np.append(cut, cut[0] + 3)
    for i in range(n):
        z0, z1 = cut[i] + 0.01, cut[i + 1] - 0.01
        h = g.uniform(0.09, 0.13)
        b = bevel_box((g.uniform(-0.01, 0.01), 0.665 + h / 2, (z0 + z1) / 2), (0.50, h, z1 - z0), 0.03, tone(), bottom=False)
        b.C = mix(b.C, C(0x66743A), smoothstep(0.7, 1, b.N[:, 1]) * smoothstep(-0.1, 0.6, noise(b.P, 9, 0.7)) * 0.7)
        ms.append(b.shade(lambda P, N: 0.6 + 0.4 * smoothstep(0.66, 0.74, P[:, 1])))
    return grounded(merge(*ms), 0.2, 0.35), {}


def wood_pile():
    g = RNG(5)
    ms = []
    r = 0.135
    for row in range(5):
        n = 9 - (row % 2)
        for i in range(n):
            z = (i - (n - 1) / 2) * r * 2.02
            y = r + row * r * 1.76
            rr = r * g.uniform(0.86, 1.03)
            a = tube([(-0.5 + g.uniform(-0.03, 0.03), y, z), (0.5 + g.uniform(-0.03, 0.03), y, z)], rr, 5, True, C([0x6E5A46, 0x7D6852, 0x5E4C3C][g.integers(3)]), phase=g.uniform(0, 1))
            a.C[10:] = np.array(C(0xD8B888)) * g.uniform(0.75, 1.0)
            ms.append(a)
    # split tin roof
    roof = bevel_box((0, 1.24, 0), (1.25, 0.03, 2.7), 0.01, C(0x7A5A4A), rot(rz=-5))
    for z in (-1.25, 1.25):
        ms.append(plank((0.42, 0, z), (0.42, 1.2, z), 0.06, 0.06, C(WOOD_D), (1, 0, 0)))
        ms.append(plank((-0.42, 0, z), (-0.42, 1.27, z), 0.06, 0.06, C(WOOD_D), (1, 0, 0)))
    return grounded(merge(*ms, roof), 0.3), {}


# ---- rocks ----


def rock(seed, size, tris, flat=0.35):
    g = RNG(seed)
    sz = np.array(size) / 2
    planes = []
    for _ in range(15):
        d = g.normal(size=3)
        d[1] *= 0.8
        d /= np.linalg.norm(d)
        planes.append((d, g.uniform(0.72, 0.98)))

    class R(Sdf):
        def __call__(self, P, groups=False):
            q = np.asarray(P) / sz
            d = np.linalg.norm(q, axis=1) - 1.02
            for n, o in planes:  # chiselled facets with soft edges
                d = -smin(-d, -(q @ n - o), 0.05)
            return (d + 0.025 * noise(q, seed + 1, 0.7)) * sz.min()

    s = R()
    s.lo, s.hi = -sz * 1.12, sz * 1.12
    s.lo[1] = -sz[1] * flat - 0.05
    m = body(s, tris, max(size) / 45, sym=False, ao=0.5, ao_r=max(size) * 0.12)
    m = paint_body(m, lambda P, N, s_: mix(mix(C(0x9C988E), C(0x6F6C66), 0.5 + 0.5 * noise(P, seed + 3, size[0] * 0.5)), C(0x65703C),
                                           0.75 * smoothstep(0.65, 0.95, N[:, 1]) * smoothstep(-0.2, 0.5, noise(P, seed + 5, size[0] * 0.7))))
    m.P[:, 1] += sz[1] * flat
    m = keep(crease(m, 24), lambda c: c[:, 1] > -0.25 * size[1])
    return grounded(m, size[1] * 0.35, 0.5), {}


# ---- roadside furniture ----


def guardrail():
    """Swiss A-profile beam on Sigma posts every 2 m."""
    prof = np.array([(0.0, 0.155), (0.012, 0.150), (0.075, 0.105), (0.078, 0.055), (0.005, 0.018), (0.005, -0.018), (0.078, -0.055), (0.075, -0.105), (0.012, -0.150), (0.0, -0.155)])
    P = np.vstack([np.column_stack([prof[:, 0] + 0.05, prof[:, 1] + 0.62, np.full(len(prof), z)]) for z in (-2.0, 2.0)])
    n = len(prof)
    F = [f for i in range(n - 1) for f in ((i, i + n + 1, i + 1), (i, i + n, i + n + 1))]
    beam = crease(Mesh(P, F, C=C(STEEL)), 25)
    if beam.N[:, 0].sum() < 0:
        beam.F, beam.N = beam.F[:, ::-1], -beam.N
    beam.double()
    beam.shade(lambda P, N: 0.7 + 0.3 * smoothstep(0.05, 0.12, P[:, 0]))
    ms = [beam]
    for z in (-1.0, 1.0):
        ms.append(bevel_box((0, 0.29, z), (0.055, 0.96, 0.10), 0.01, C(0x8E9498), bottom=False))
        ms.append(bevel_box((0.035, 0.62, z), (0.05, 0.12, 0.12), 0.01, C(0x8E9498)))
    m = grounded(merge(*ms), 0.3)
    return m.set_gloss(np.full(len(m.P), 0.25)), {}


def delineator():
    """Leitpfosten: white, slanted top, black band with reflector towards +z, two small ones behind."""
    poly = np.array([(-0.06, -0.035), (0.06, -0.035), (0.045, 0.02), (0.0, 0.045), (-0.045, 0.02)])
    P, F = [], []
    n = len(poly)
    levels = [-0.2, 0.68, 0.69, 0.90, 0.91, 1.03]
    for i, y in enumerate(levels):
        for x, z in poly:
            P.append((x, y + (0.0 if i < 5 else -0.9 * z + 0.02), z))
    for i in range(len(levels) - 1):
        for j in range(n):
            a, b = i * n + j, i * n + (j + 1) % n
            F += [(a, b + n, b), (a, a + n, b + n)]
    k = (len(levels) - 1) * n
    F += [(k, k + j + 1, k + j) for j in range(1, n - 1)]
    m = Mesh(P, F)
    if (face_normals(m.P, m.F) * (m.P[m.F].mean(1) * [1, 0, 1])).sum() < 0:
        m.F = m.F[:, ::-1]
    m = crease(m, 30)
    m = paint(m, lambda P, N, s: np.where(s[:, :1], C(0x1A1A1C), C(0xEDEDE8)), [lambda P: 0.11 - np.abs(P[:, 1] - 0.795)])
    r = bevel_box((0, 0.795, 0.043), (0.045, 0.15, 0.012), 0.004, C(0xF2F2EC)).set_gloss(np.full(1, 0.8))
    r2 = [bevel_box((0, y, -0.038), (0.05, 0.05, 0.01), 0.004, C(0xF2B030)) for y in (0.76, 0.83)]
    return grounded(merge(m, r, *r2), 0.15, 0.3), {}


def street_lamp():
    pole = tube([(0, -0.1, 0), (0, 0.9, 0), (0, 0.95, 0), (0, 5.3, 0), (0, 5.75, 0.10), (0, 5.98, 0.42), (0, 6.03, 0.95)], [0.085, 0.085, 0.062, 0.05, 0.045, 0.04, 0.035], 8, False, C(0x6E767A))
    head = lathe([(0.0, -0.05), (0.11, -0.045), (0.15, 0.0), (0.12, 0.045), (0.0, 0.07)], 10, C(0x5C6468)).xform(s=(0.85, 1.0, 2.3), t=(0, 6.03, 1.2))
    glass = lathe([(0.0, -0.075), (0.09, -0.06), (0.10, -0.03)], 10, C(0xF4F0DC)).xform(s=(0.85, 1.0, 2.2), t=(0, 6.03, 1.2)).set_gloss(np.full(1, 0.6))
    return grounded(merge(pole, head, glass), 0.4, 0.3).set_gloss(0.2), {}


def bench():
    """Red hiking bench: five planks on two cast supports."""
    red = 0xA02A20
    ms = []
    for i, (y, z, a) in enumerate([(0.45, 0.17, 0), (0.45, 0.03, 0), (0.445, -0.11, 0), (0.64, -0.245, 76), (0.80, -0.285, 76)]):
        ms.append(bevel_box((0, y, z), (1.75, 0.036, 0.125), 0.01, np.array(C(red)) * (1 - 0.06 * (i % 2)), rot(rx=a)))
    for x in (-0.62, 0.62):
        ms.append(tube([(x, 0, 0.2), (x, 0.40, 0.17), (x, 0.42, -0.14), (x, 0.0, -0.24)], (0.03, 0.02), 5, True, C(0x3E4246)))
        ms.append(tube([(x, 0.40, -0.12), (x, 0.60, -0.215), (x, 0.86, -0.28)], (0.03, 0.018), 5, True, C(0x3E4246)))
    return grounded(merge(*ms), 0.2, 0.3), {}


def wayside_cross():
    ms = []
    base = bevel_box((0, 0.22, 0), (0.62, 0.52, 0.5), 0.05, C(0xA39E94), bottom=False)
    base2 = bevel_box((0, 0.56, 0), (0.42, 0.2, 0.34), 0.04, C(0xB3AEA3))
    ms += [base, base2]
    ms.append(plank((0, 0.6, 0), (0, 2.95, 0), 0.15, 0.13, C(0x6A4A32), (0, 0, 1), 0.02))
    ms.append(plank((-0.62, 2.28, 0.0), (0.62, 2.28, 0.0), 0.15, 0.12, C(0x6A4A32), (0, 1, 0), 0.02))
    # little copper roof
    for sx in (-1, 1):
        ms.append(plank((0, 3.06, 0), (sx * 0.74, 2.50, 0), 0.03, 0.34, C(0x5E8274), (0, 1, 0), 0.008))
    # flowers at the foot
    g = RNG(3)
    for i in range(12):
        c = [0xD0282A, 0xE8D24A, 0xF0EEF4, 0xC04A90][i % 4]
        x, z = g.uniform(-0.28, 0.28), g.uniform(0.27, 0.36)
        ms.append(tube([(x, 0.0, z), (x * 1.05, g.uniform(0.18, 0.3), z)], [0.05, 0.015], 4, False, C(0x3E5E2A)))
        q = ms[-1].P[-1]
        ms.append(Mesh(np.array([(1, 0, 0), (-1, 0, 0), (0, 0, 1), (0, 0, -1), (0, 1, 0)]) * 0.045 + q, [(0, 4, 2), (2, 4, 1), (1, 4, 3), (3, 4, 0)], C=C(c)))
        if (ms[-1].N[4][1]) < 0:
            ms[-1].F, ms[-1].N = ms[-1].F[:, ::-1], -ms[-1].N
    return grounded(merge(*ms), 0.3), {}


def fountain():
    """Village fountain: long stone trough, carved stock with an iron spout, geraniums."""
    st, st2 = C(0xB4AEA0), C(0x9C968A)
    L, W, H, t = 2.3, 1.0, 0.72, 0.13
    outer = bevel_box((0, H / 2 - 0.02, 0), (W, H, L), 0.05, st, bottom=False)
    # open top: rim, inner walls, water
    fy = face_normals(outer.P, outer.F)
    fy /= np.linalg.norm(fy, axis=1, keepdims=True)
    outer.F = outer.F[fy[:, 1] < 0.95]
    a, b = W / 2 - 0.05, L / 2 - 0.05
    ia, ib = W / 2 - t, L / 2 - t
    y = H - 0.02
    o = [(-a, y, -b), (a, y, -b), (a, y, b), (-a, y, b)]
    i_ = [(-ia, y, -ib), (ia, y, -ib), (ia, y, ib), (-ia, y, ib)]
    lo = [(x, y - 0.13, z) for x, _, z in i_]
    P = o + i_ + lo
    F = []
    for k in range(4):
        n = (k + 1) % 4
        F += [(k, 4 + n, n), (k, 4 + k, 4 + n), (4 + k, 8 + n, 4 + n), (4 + k, 8 + k, 8 + n)]
    rim = Mesh(P, F)
    if face_normals(rim.P, rim.F)[0][1] < 0:
        rim.F = rim.F[:, ::-1]
    rim = crease(rim, 30).color(st2)
    wat = Mesh(lo, [(0, 2, 1), (0, 3, 2)], [(0, 1, 0)] * 4, C(0x2E5358)).xform(t=(0, 0.06, 0)).set_gloss(np.full(1, 0.96))
    stock = merge(bevel_box((0, 0.85, -L / 2 - 0.16), (0.36, 1.74, 0.34), 0.04, st, bottom=False), bevel_box((0, 1.76, -L / 2 - 0.16), (0.46, 0.12, 0.44), 0.035, st2),
                  lathe([(0.17, 1.81), (0.14, 1.88), (0.18, 1.98), (0.12, 2.1), (0.0, 2.14)], 8, st).xform(t=(0, 0, -L / 2 - 0.16)))
    spout = tube([(0, 1.12, -L / 2), (0, 1.15, -L / 2 + 0.2), (0, 1.12, -L / 2 + 0.38)], 0.022, 6, True, C(0x3A3632))
    jet = tube([(0, 1.11, -L / 2 + 0.38), (0, 1.0, -L / 2 + 0.44), (0, 0.63, -L / 2 + 0.49)], [0.012, 0.011, 0.018], 5, False, C(0xCFE2E8)).set_gloss(np.full(1, 0.8))
    g = RNG(8)
    fl = [bevel_box((0, 1.90 - 0.02, -L / 2 - 0.16), (0.1, 0.1, 0.1), 0.02, st2)]
    for i in range(16):
        q = np.array([g.uniform(-0.3, 0.3), 1.62 + g.uniform(-0.12, 0.10), -L / 2 + 0.05 + g.uniform(0, 0.10)])
        fl.append(eyeblob(q, g.uniform(0.045, 0.075), C([0xC8202A, 0x4A6E2E, 0xD83A4A][i % 3])))
    box = bevel_box((0, 1.52, -L / 2 + 0.08), (0.62, 0.13, 0.16), 0.02, C(0x6A4A32))
    m = grounded(merge(outer, rim, stock, box, *fl), 0.35, 0.5)
    return merge(m, wat, spout, jet), {}


def eyeblob(c, r, col):
    P = np.array([(1, 0, 0), (-1, 0, 0), (0, 1, 0), (0, -1, 0), (0, 0, 1), (0, 0, -1)], float)
    F = [(0, 2, 4), (2, 1, 4), (1, 3, 4), (3, 0, 4), (2, 0, 5), (1, 2, 5), (3, 1, 5), (0, 3, 5)]
    return Mesh(P, F, P, col).xform(t=c, s=np.ones(3) * r)


def hiking_sign():
    """Yellow Wanderweg arrows on a steel post; boards face ±z, white-red-white mountain-path tip on one."""
    ms = [tube([(0, -0.2, 0), (0, 2.55, 0)], 0.03, 8, True, C(0x9AA0A4)).set_gloss(np.full(1, 0.3))]
    yel = C(0xF0B400)

    def arrow(y, side, L=0.62, tip=None):
        h = 0.075
        poly = [(-0.05, -h), (L, -h), (L + 0.075, 0), (L, h), (-0.05, h)]
        if side < 0:
            poly = [(-x, yy) for x, yy in poly][::-1]
        b = extrude(poly, 0.02, yel, None, (0, y, 0.042))
        # border and suggested lettering
        ink = lambda P: np.minimum(0.010 - np.abs(np.abs(P[:, 1] - y) - 0.026), np.minimum(side * P[:, 0] - 0.08, 0.38 + 0.08 * np.sign(P[:, 1] - y) - side * P[:, 0]))
        if tip:
            b = paint(b, lambda P, N, s: np.where(s[:, :1] & (np.abs(P[:, 1:2] - y) < 0.026), C(tip), np.where(s[:, :1], C(0xF2F0EA), yel)), [lambda P: side * P[:, 0] - (L - 0.06), lambda P: np.abs(P[:, 1] - y) - 0.026])
        lines = []
        for dy, l in ((0.028, 0.40), (-0.028, 0.30)):
            lines.append(Mesh([(side * 0.06, y + dy - 0.009, 0.0535), (side * (0.06 + l), y + dy - 0.009, 0.0535), (side * (0.06 + l), y + dy + 0.009, 0.0535), (side * 0.06, y + dy + 0.009, 0.0535)],
                              [(0, 1, 2), (0, 2, 3)] if side > 0 else [(0, 2, 1), (0, 3, 2)], [(0, 0, 1)] * 4, C(0x1A1A18)))
        return merge(b, *lines)

    ms += [arrow(2.36, 1), arrow(2.18, 1, 0.55, 0xC8201C), arrow(2.00, -1), arrow(1.82, -1, 0.5)]
    return grounded(merge(*ms), 0.2, 0.3), {}


def bus_stop():
    """Glass shelter with timber roof and bench, open towards +z, plus the yellow stop sign."""
    tim, dk = C(0x9A7450), C(0x4A5054)
    W, D, H = 3.0, 1.35, 2.35
    ms = []
    for x in (-W / 2 + 0.06, 0, W / 2 - 0.06):
        ms.append(bevel_box((x, H / 2, -D / 2 + 0.06), (0.09, H, 0.09), 0.012, dk, bottom=False))
    for x in (-W / 2 + 0.06, W / 2 - 0.06):
        ms.append(bevel_box((x, H / 2, D / 2 - 0.06), (0.09, H, 0.09), 0.012, dk, bottom=False))
    ms.append(bevel_box((0, H + 0.07, 0.05), (W + 0.4, 0.14, D + 0.5), 0.03, tim, rot(rx=4)))
    ms.append(bevel_box((0, H + 0.155, 0.05), (W + 0.46, 0.03, D + 0.56), 0.01, C(0x6A7276), rot(rx=4)))
    glass = []
    for x0, x1 in ((-W / 2 + 0.11, -0.05), (0.05, W / 2 - 0.11)):
        glass.append(bevel_box(((x0 + x1) / 2, 1.25, -D / 2 + 0.06), (x1 - x0, 1.8, 0.02), 0.004, C(0x7E9CA0)))
    for x in (-W / 2 + 0.06, W / 2 - 0.06):
        glass.append(bevel_box((x, 1.25, 0), (0.02, 1.8, D - 0.22), 0.004, C(0x7E9CA0)))
    gl = merge(*glass).set_gloss(np.full(1, 0.9))
    for i in range(3):
        ms.append(bevel_box((0, 0.46, -0.42 + i * 0.13), (2.3, 0.04, 0.11), 0.01, tim))
    for x in (-0.9, 0.9):
        ms.append(bevel_box((x, 0.22, -0.3), (0.06, 0.44, 0.3), 0.01, dk, bottom=False))
    px = W / 2 + 0.55
    ms.append(tube([(px, 0, 0.5), (px, 2.75, 0.5)], 0.032, 7, True, C(0x8E9498)))
    ms.append(bevel_box((px, 2.5, 0.5), (0.5, 0.5, 0.05), 0.015, C(0xF2B800)))
    ms.append(bevel_box((px, 2.55, 0.529), (0.30, 0.16, 0.012), 0.004, C(0x1C1C1E)))
    ms.append(bevel_box((px, 1.45, 0.5), (0.34, 0.5, 0.04), 0.01, C(0xE8E6E0)))
    return merge(grounded(merge(*ms), 0.3, 0.35), gl), {}


def swiss_flag(L, y0, x0, fine=True):
    """Square flag as a cloth grid (_PART 8, _W along the fly), hoist at x0. Grid lines follow the cross: crisp, cheap."""
    us = np.array([0, 3, 6, 9.5, 13, 16, 19, 22.5, 26, 29, 32] if fine else [0, 6, 13, 19, 26, 32]) / 32
    vs = np.array([0, 6, 13, 19, 26, 32]) / 32
    ms = []
    for red in (True, False):
        P, F = [], []
        for u0, u1 in zip(us[:-1], us[1:]):
            for v0, v1 in zip(vs[:-1], vs[1:]):
                cu, cv = abs((u0 + u1) * 16 - 16), abs((v0 + v1) * 16 - 16)
                white = (cu < 3 and cv < 10) or (cv < 3 and cu < 10)
                if white == red:
                    continue
                k = len(P)
                P += [(x0 + u * L, y0 + v * L, 0) for u, v in ((u0, v0), (u1, v0), (u1, v1), (u0, v1))]
                F += [(k, k + 1, k + 2), (k, k + 2, k + 3)]
        q, inv = np.unique(np.round(np.array(P), 6), axis=0, return_inverse=True)
        ms.append(Mesh(q, inv.ravel()[np.array(F)], C=C(0xD21A12) if red else C(0xF6F4F0)))
    return merge(*ms).double().rig(8, lambda P: (P[:, 0] - x0) / L)


def flag_pole():
    pole = tube([(0, -0.1, 0), (0, 0.5, 0), (0, 7.9, 0)], [0.065, 0.06, 0.035], 8, True, C(0xE6E6E2)).set_gloss(np.full(1, 0.3))
    knob = lathe([(0.0, 7.88), (0.06, 7.93), (0.06, 7.99), (0.0, 8.04)], 8, C(0xD8A93A)).set_gloss(np.full(1, 0.5))
    foot = lathe([(0.22, -0.05), (0.22, 0.10), (0.16, 0.16), (0.0, 0.17)], 10, C(0xA8A49A))
    L = 1.7
    return merge(pole, knob, foot, swiss_flag(L, 6.05, 0.05)), dict(flag=[0, 0, 0], flagLength=L)


# ---- lofts and little people ----


def loft(sec, C0=None, front=True, back=True, deg=35, mirror=True) -> Mesh:
    """Skin half sections (stations, points, xyz; x >= 0, bottom to top) running from +z to -z; mirrored in x."""
    S = np.array(sec, float)
    ns, nr = S.shape[:2]
    P, F = S.reshape(-1, 3), []
    for i in range(ns - 1):
        for j in range(nr - 1):
            a, b = i * nr + j, (i + 1) * nr + j
            F += [(a, b, b + 1), (a, b + 1, a + 1)]
    P = [P]
    k = ns * nr
    for end, on in ((0, front), (ns - 1, back)):
        if not on:
            continue
        c = S[end].mean(0) * [0, 1, 1]
        P.append(c[None])
        loop = [end * nr + j for j in range(nr)]
        for a, b in zip(loop[:-1], loop[1:]):
            F.append((k, a, b) if end == 0 else (k, b, a))
        if S[end][0][0] > 1e-6:  # closed below when the section starts off the centre line
            q = S[end][0] * [0, 1, 1]
            P.append(q[None])
            F.append((k, k + 1, loop[0]) if end == 0 else (k, loop[0], k + 1))
            k += 1
        k += 1
    m = Mesh(np.vstack(P), F, C=C0)
    fn = face_normals(m.P, m.F)
    if (fn[: (ns - 1) * (nr - 1) * 2, 0]).sum() < 0:
        m.F = m.F[:, ::-1]
    return crease(both_sides(m) if mirror else m, deg)


def both_sides(m):
    return merge(m, m.mirror())


def person(o, tris=330) -> Mesh:
    """Small seated or standing figure from joints: pelvis, chest, head, arm (elbow, hand), leg (knee, foot)."""
    pe, ch, hd = (np.array(o[k], float) for k in ("pelvis", "chest", "head"))
    el, ha, kn, ft = (np.array(o[k], float) for k in ("elbow", "hand", "knee", "foot"))
    s = Sdf()
    s.chain([pe, (pe + ch) / 2, ch], [(0.125, 1.25), (0.115, 1.25), (0.105, 1.45)], 0.05)
    sh = ch + [0.18, 0.045, 0]
    s.chain([sh, el, ha], [0.055, 0.044, 0.038], 0.03)
    s.chain([pe + [0.09, 0, 0.02], kn, ft], [0.095, 0.066, 0.045], 0.04)
    toe = np.array(o.get("toe", (0, -0.02, 0.12)), float)
    s.chain([ft + [0, -0.03, -0.02], ft + toe], [0.045, 0.038], 0.03)
    s.chain([ch + [0, 0.06, 0], hd], [0.05, 0.05], 0.03)
    s.ell(hd + [0, 0.05, 0.005], (0.082, 0.112, 0.10), 0.03)
    if o.get("helmet"):
        s.ell(hd + [0, 0.065, 0.0], (0.125, 0.138, 0.14), 0.01)
    m = body(s, tris, 0.022, ao_r=0.08)
    hf = lambda P: np.minimum(P[:, 1] - hd[1] + 0.045, 0.16 - np.abs(P[:, 0]))
    seg = lambda P, a, b: np.linalg.norm(P - a - np.clip((P - a) @ (b - a) / ((b - a) @ (b - a)), 0, 1)[:, None] * (b - a), axis=1)

    def ab(P):
        return np.abs(P) * [1, 0, 0] + P * [0, 1, 1]

    legs = lambda P: np.minimum(np.minimum(seg(ab(P), pe, ch) - 0.03, 1), 0.12 - np.minimum(seg(ab(P), pe + [0.09, 0, 0], kn), seg(ab(P), kn, ft + [0, 0, 0.0])))
    hands = lambda P: 0.075 - np.linalg.norm(ab(P) - ha, axis=1)
    shoes = lambda P: 0.115 - np.linalg.norm((ab(P) - ft - toe * 0.45), axis=1)
    visor = lambda P: np.where(P[:, 2] > hd[2], 0.045 - np.abs(P[:, 1] - hd[1] - 0.06), -0.1) if o.get("helmet") else P[:, 1] - hd[1] - 0.075 - 0.7 * np.maximum(P[:, 2] - hd[2] - 0.02, 0) + 0.5 * np.maximum(hd[2] - P[:, 2], 0)

    def col(P, N, s):
        c = np.where(s[:, 1:2], C(o["pants"]), C(o["top"]))
        c = np.where(s[:, 3:4], C(o.get("shoes", 0x2A2622)), c)
        c = np.where(s[:, 2:3], C(o.get("glove", 0xCE9C80)), c)
        top = np.where(s[:, 4:5], C(0x15181C) if o.get("helmet") else C(o.get("hair", 0x4A3222)), C(o.get("helmet", 0xCE9C80)) if o.get("helmet") else C(0xCE9C80))
        return np.where(s[:, :1], top, c)

    m = paint_body(m, col, [hf, legs, hands, shoes, visor])
    return m.xform(t=o.get("at", (0, 0, 0)))


# ---- vehicles ----


def wheel(i, x, y, z, r, w, sides=14, rim=0xB4B8BC, rim_r=0.66, spokes=True, hub=0x3A3C3E, closed=False):
    """Tyre and rim facing +x at the left side, mirrored for x < 0. _PART 10, _W = wheel index."""
    ty, rc = C(0x1B1B1D), C(rim)
    prof = [(0.0, 0.03), (rim_r * r * 0.28, 0.035), (rim_r * r, 0.012), (rim_r * r * 1.02, w * 0.5 - 0.004), (r * 0.93, w * 0.5), (r, w * 0.36), (r, -w * 0.36), (r * 0.9, -w * 0.5)]
    prof = [(a, b if k > 2 else b + w * 0.22) for k, (a, b) in enumerate(prof)]
    if closed:
        prof.append((0.0, -w * 0.25))
    ang = np.arange(sides) / sides * 2 * math.pi
    ms = []
    for k in range(len(prof) - 1):
        (r0, x0), (r1, x1) = prof[k], prof[k + 1]
        P, F, Cc = [], [], []
        for j in range(sides):
            a, b = ang[j], ang[j] + 2 * math.pi / sides
            q = [(x0, r0 * math.cos(a), r0 * math.sin(a)), (x0, r0 * math.cos(b), r0 * math.sin(b)), (x1, r1 * math.cos(b), r1 * math.sin(b)), (x1, r1 * math.cos(a), r1 * math.sin(a))]
            o = len(P)
            P += q
            F += [(o, o + 2, o + 3)] if r0 == 0 else [(o, o + 1, o + 2)] if r1 == 0 else [(o, o + 1, o + 2), (o, o + 2, o + 3)]
            if k == 0:
                c = C(hub)
            elif k == 1:
                c = np.array(rc) * (1.0 if (j % 2 == 0 or not spokes) else 0.12)
            elif k == 2:
                c = np.array(rc) * 0.5
            else:
                c = ty
            Cc += [c] * 4
        ms.append(Mesh(P, F, C=np.array(Cc)))
    m = merge(*ms)
    if face_normals(m.P, m.F)[0][0] < 0:  # the hub faces outwards, the strip is wound consistently
        m.F = m.F[:, ::-1]
    m = crease(m, 40)
    m.xform(t=(abs(x), y, z))
    if x < 0:
        m = m.mirror()
    return m.rig(10, float(i))


def interp(keys, z):
    """Smooth-ish interpolation of (z, value) keys."""
    k = sorted(keys)
    x, y = np.array([a for a, _ in k]), np.array([b for _, b in k])
    return np.interp(z, x, y)


def car(o):
    """Monocoque from side-view keys. o: L, W, H plus z positions of cowl, roof and tail (front bumper = L/2)."""
    L, W, H = o["L"], o["W"] / 2, o["H"]
    zF, zB = L / 2, -L / 2
    zC, r0, r1, zT = o["cowl"], o["roof0"], o["roof1"], o["tail"]
    yh, yc, yb = o["hood"], o["cowlY"], o["belt"]
    r = o.get("wheel", 0.325)
    zwF, zwR = o["axles"]
    sill = 0.24
    st = []  # z, width factor, sill y, belt y, top y, inset of the glasshouse base, roof half width
    nose = 0.60
    stations = [
        (zF, 0.76, 0.34, nose, nose + 0.05, None), (zF - 0.07, 0.90, 0.24, nose + 0.05, nose + 0.12, None), (zF - 0.22, 0.965, 0.22, yh - 0.05, yh, None),
        (zF - 0.50, 1.0, 0.22, yh, yh + 0.05, None), ((zwF + zC) / 2, 1.0, sill, (yh + yb) / 2, yc - 0.03, None), (zC, 1.0, sill, yb - 0.015, yc, None),
        (r0 + 0.02, 1.0, sill, yb, H - 0.035, 1), ((r0 * 0.6 + r1 * 0.4), 1.0, sill, yb + 0.005, H, 1), ((r0 * 0.15 + r1 * 0.85), 1.0, sill, yb + 0.015, H - 0.01, 1), (r1, 0.995, sill, yb + 0.02, H - 0.045, 1),
        (zT, 0.965, 0.26, yb + 0.02, yb + 0.05, None), (zB + 0.07, 0.93, 0.28, yb - 0.08, yb - 0.01, None), (zB, 0.84, 0.36, yb - 0.16, yb - 0.10, None)]
    rw = o.get("roofW", 0.76)
    sec = []
    for z, wf, ys, ybelt, yt, cab in stations:
        w = W * wf
        base = [(w * 0.90, ys, z), (w * 0.985, ys + 0.10, z), (w, (ys + ybelt) / 2 + 0.05, z), (w * 0.965, ybelt - 0.035, z), (w * 0.915, ybelt, z)]
        if cab:
            wr = W * rw
            m_ = (w * 0.90 + wr) / 2 + 0.03
            top = [(w * 0.895, ybelt + 0.02, z), (m_, (ybelt + yt) / 2, z), (wr, yt - 0.05, z), (wr * 0.90, yt - 0.012, z), (wr * 0.5, yt + 0.012, z), (0, yt + 0.018, z)]
        else:
            top = [(w * 0.86, ybelt + (yt - ybelt) * 0.45, z), (w * 0.80, ybelt + (yt - ybelt) * 0.68, z), (w * 0.72, ybelt + (yt - ybelt) * 0.84, z), (w * 0.62, ybelt + (yt - ybelt) * 0.94, z), (w * 0.35, yt, z), (0, yt + 0.008, z)]
        sec.append(base + top)
    m = loft(sec, deg=38)
    side_out = lambda P: np.abs(P[:, 0]) - 0.45
    arch = o.get("arch", r + 0.055)
    wells = [(lambda P, z=z: arch - np.hypot(P[:, 1] - r, P[:, 2] - z), side_out) for z in (zwF, zwR)]
    # glass borders
    slope0 = (zC - r0) / (yc - H)
    a0 = lambda P: (r0 + 0.02 + (P[:, 1] - H) * slope0) - P[:, 2] - 0.09
    slope1 = (zT - r1) / (yb - H)
    a1 = lambda P: P[:, 2] - (r1 + (P[:, 1] - H) * slope1) - o.get("cpillar", 0.14)
    bp = o["bpillar"]
    lo, hi = lambda P: P[:, 1] - yb - 0.045, lambda P: H - 0.095 - P[:, 1]
    side_f = (side_out, a0, lo, hi, lambda P: P[:, 2] - bp - 0.03)
    side_r = (side_out, a1, lo, hi, lambda P: bp - 0.03 - P[:, 2])

    def screen(z0, z1, m0, m1):
        """Glass between its base (z0) and the roof edge (z1); m0, m1 = margins as fractions."""
        t = lambda P: (P[:, 2] - z0) / (z1 - z0)
        lim = lambda P: W * (0.83 * (1 - t(P)) + rw * 0.93 * t(P)) - 0.06 - np.abs(P[:, 0])
        return (lambda P: t(P) - m0, lambda P: 1 - m1 - t(P), lim, lambda P: P[:, 1] - yb + 0.03)

    ws = screen(zC, r0 + 0.02, 0.05, 0.07)
    rs = screen(zT, r1, 0.12, 0.12)
    lights = (lambda P: P[:, 2] - (zF - 0.30), lambda P: P[:, 1] - nose - 0.005 - 0.20 * (zF - P[:, 2]), lambda P: nose + 0.075 + 0.12 * (zF - P[:, 2]) - P[:, 1], lambda P: np.abs(P[:, 0]) - W * 0.56)
    grille = (lambda P: P[:, 2] - (zF - 0.10), lambda P: P[:, 1] - 0.36, lambda P: 0.52 - P[:, 1], lambda P: W * 0.60 - np.abs(P[:, 0]))
    tail = (lambda P: (zB + 0.24) - P[:, 2], lambda P: P[:, 1] - yb + 0.20, lambda P: yb - 0.05 - P[:, 1], lambda P: np.abs(P[:, 0]) - W * 0.55)
    trim = lambda P: 0.31 - P[:, 1]
    # wheel arches: cut out, then close with a dark well
    m, sd = split(m, wells)
    m.F = m.F[~sd.any(1)]
    body_c = C(o["paint"])

    def col(P, N, s):
        g = np.ones(len(P)) * 0.55
        c = np.ones_like(P) * body_c
        c = c * (0.80 + 0.20 * smoothstep(0.25, 0.7, P[:, 1]))[:, None]
        for i, (cc, gg) in enumerate([(0x26282A, 0.1), (0x17191B, 0.3), (0xB01210, 0.5), (0xE8EEF2, 0.9)] + [(0x10161A, 0.97)] * 4):
            c = np.where(s[:, i : i + 1], C(cc), c)
            g = np.where(s[:, i], gg, g)
        return np.column_stack([c, g])

    m = tidy(paint(m, col, [trim, grille, tail, lights, side_f, side_r, ws, rs]))
    parts = [m]
    n = 9
    for z in (zwF, zwR):
        a = np.linspace(-0.35, math.pi + 0.35, n)
        o_ = np.column_stack([np.full(n, W * 0.985), r + arch * np.sin(a), z + arch * np.cos(a)])
        i_ = o_ * [0, 1, 1] + [W * 0.52, 0, 0]
        P = np.vstack([o_, i_, [[W * 0.52, r, z]]])
        F = [f for k in range(n - 1) for f in ((k, k + 1, n + k + 1), (k, n + k + 1, n + k), (n + k, n + k + 1, 2 * n))]
        well = Mesh(P, F, C=C(0x0C0C0D))
        if face_normals(well.P, well.F)[2][0] < 0:
            well.F = well.F[:, ::-1]
            well.N = -well.N
        parts.append(both_sides(well))
    # floor
    parts.append(Mesh([(-W * 0.9, 0.25, zF - 0.15), (W * 0.9, 0.25, zF - 0.15), (W * 0.9, 0.25, zB + 0.12), (-W * 0.9, 0.25, zB + 0.12)], [(0, 1, 2), (0, 2, 3)], [(0, -1, 0)] * 4, C(0x0E0E0F)))
    mir = eyeblob((W * 1.03, yb + 0.07, zC - 0.42), 1.0, body_c).xform(t=(0, 0, 0))
    mir.P = (mir.P - [W * 1.03, yb + 0.07, zC - 0.42]) * [0.10, 0.075, 0.055] + [W * 1.03, yb + 0.07, zC - 0.42]
    parts.append(both_sides(mir.set_gloss(np.full(1, 0.4))))
    for z, cc in ((zF + 0.004, 0xF0F0EA), (zB - 0.004, 0xF0F0EA)):
        pl = bevel_box((0, 0.47 if z > 0 else 0.60, z), (0.5, 0.11, 0.02), 0.004, C(cc))
        parts.append(pl)
    if o.get("rails"):
        parts.append(both_sides(tube([(W * rw * 0.93, H - 0.01, r0 - 0.15), (W * rw * 0.93, H + 0.045, r0 - 0.3), (W * rw * 0.93, H + 0.045, r1 + 0.35), (W * rw * 0.93, H - 0.02, r1 + 0.2)], 0.014, 4, False, C(0x2A2C2E))))
    wh = [[sx * (W - 0.115), r, z, r] for z in (zwF, zwR) for sx in (1, -1)]
    for i, (x, y, z, rr) in enumerate(wh):
        parts.append(wheel(i, x, y, z, rr, 0.21))
    return merge(*parts), dict(wheels=wh)


COMPACT = dict(L=4.05, W=1.76, H=1.46, cowl=0.98, roof0=0.28, roof1=-1.38, tail=-1.80, hood=0.84, cowlY=0.98, belt=0.95, axles=(1.27, -1.30), bpillar=-0.28)
ESTATE = dict(L=4.66, W=1.80, H=1.46, cowl=1.12, roof0=0.36, roof1=-1.90, tail=-2.20, hood=0.83, cowlY=0.98, belt=0.94, axles=(1.45, -1.33), bpillar=-0.22, rails=True)
SUV = dict(L=4.42, W=1.86, H=1.64, cowl=1.12, roof0=0.44, roof1=-1.62, tail=-2.02, hood=0.98, cowlY=1.12, belt=1.07, axles=(1.38, -1.32), bpillar=-0.20, wheel=0.365, rails=True)


def postbus():
    """PostAuto: yellow with a dark glass band, red flash, 10.4 m, two axles."""
    L, W, H = 10.4, 1.26, 3.05
    zF, zB = L / 2, -L / 2
    r = 0.48
    axles = (zF - 2.65, zB + 3.2)
    sec = []
    around = [(z + d, 1, 0.30, 0) for z in axles for d in (0.56, 0.42, 0.22, 0.0, -0.22, -0.42, -0.56)]  # dense enough to cut arches
    ends = [(zF, 0.80, 0.45, -0.38), (zF - 0.10, 0.93, 0.34, -0.14), (zF - 0.35, 0.99, 0.30, -0.02), (zF - 0.9, 1, 0.30, 0), (zB + 0.6, 1, 0.30, 0), (zB + 0.12, 0.985, 0.34, -0.03), (zB, 0.90, 0.45, -0.18)]
    for z, wf, lo, dh in sorted(ends + around, reverse=True):
        w, h = W * wf, H + dh
        sec.append([(w * 0.95, lo, z), (w, lo + 0.18, z), (w, 1.25, z), (w * 0.985, h - 0.45, z), (w * 0.95, h - 0.16, z), (w * 0.84, h - 0.04, z), (w * 0.5, h, z), (0, h + 0.01, z)])
    m = loft(sec, deg=38)
    arch = r + 0.08
    m, sd = split(m, [(lambda P, z=z: arch - np.hypot(P[:, 1] - r, P[:, 2] - z), lambda P: np.abs(P[:, 0]) - 0.7) for z in axles])
    m.F = m.F[~sd.any(1)]
    yel = C(0xF5B800)
    band = (lambda P: P[:, 1] - 1.30, lambda P: 2.58 - P[:, 1], lambda P: P[:, 2] - zB - 0.55, lambda P: zF - 0.30 - P[:, 2], lambda P: np.abs(P[:, 0]) - W * 0.9)
    front = (lambda P: P[:, 1] - 1.12, lambda P: 2.62 - P[:, 1], lambda P: P[:, 2] - zF + 0.30)
    rear = (lambda P: P[:, 1] - 1.75, lambda P: 2.62 - P[:, 1], lambda P: zB + 0.10 - P[:, 2], lambda P: W * 0.72 - np.abs(P[:, 0]))
    skirt = lambda P: 0.44 - P[:, 1]
    lights = (lambda P: P[:, 2] - zF + 0.22, lambda P: P[:, 1] - 0.74, lambda P: 0.87 - P[:, 1], lambda P: np.abs(P[:, 0]) - W * 0.50)
    tail = (lambda P: zB + 0.08 - P[:, 2], lambda P: P[:, 1] - 0.92, lambda P: 1.28 - P[:, 1], lambda P: np.abs(P[:, 0]) - W * 0.68)
    roof = lambda P: P[:, 1] - 2.90

    def col(P, N, s):
        c = np.ones_like(P) * yel
        g = np.full(len(P), 0.5)
        for i, (cc, gg) in enumerate([(0x2A2A2A, 0.1), (0x0F1519, 0.97), (0x0F1519, 0.97), (0x0F1519, 0.97), (0xEEF2F4, 0.9), (0xB01210, 0.5), (0xE6E4DA, 0.2)]):
            c = np.where(s[:, i : i + 1], C(cc), c)
            g = np.where(s[:, i], gg, g)
        return np.column_stack([c, g])

    m = tidy(paint(m, col, [skirt, band, front, rear, lights, tail, roof]))
    parts = [m]
    # window posts, red flash, destination board, roof pods, mirrors
    for z in np.linspace(zB + 1.9, zF - 1.5, 6):
        parts.append(both_sides(bevel_box((W * 0.992, 1.94, z), (0.02, 1.26, 0.07), 0.006, C(0x202426))))
    fl = [(zB + 0.7, 0.80), (zB + 2.0, 0.80), (zB + 1.75, 1.10), (zB + 0.45, 1.10)]
    q = Mesh([(W + 0.006, y, z) for z, y in fl], [(0, 1, 2), (0, 2, 3)], [(1, 0, 0)] * 4, C(0xC8161A))
    if face_normals(q.P, q.F)[0][0] < 0:
        q.F = q.F[:, ::-1]
    parts.append(both_sides(q))
    parts.append(bevel_box((0, 2.52, zF - 0.075), (1.5, 0.22, 0.05), 0.01, C(0x15120A)))
    parts.append(bevel_box((0, 2.52, zF - 0.048), (1.1, 0.10, 0.012), 0.003, C(0xF0A020)))
    parts.append(bevel_box((0, H + 0.09, -1.6), (1.7, 0.24, 2.4), 0.08, C(0xE6E4DA), bottom=False))
    parts.append(bevel_box((0, H + 0.06, 2.3), (1.5, 0.16, 1.5), 0.06, C(0xE6E4DA), bottom=False))
    parts.append(both_sides(tube([(W * 0.86, 2.75, zF - 0.12), (W * 1.06, 2.72, zF + 0.16), (W * 1.08, 2.45, zF + 0.2)], 0.02, 4, False, C(0x202020))))
    parts.append(both_sides(bevel_box((W * 1.09, 2.22, zF + 0.2), (0.16, 0.42, 0.08), 0.03, C(0x202020))))
    parts.append(bevel_box((0, 0.62, zF + 0.005), (0.55, 0.12, 0.02), 0.004, C(0xF0F0EA)))
    n = 9
    for z in axles:
        a = np.linspace(-0.3, math.pi + 0.3, n)
        o_ = np.column_stack([np.full(n, W * 0.99), r + arch * np.sin(a), z + arch * np.cos(a)])
        i_ = o_ * [0, 1, 1] + [W * 0.6, 0, 0]
        P = np.vstack([o_, i_, [[W * 0.6, r, z]]])
        F = [f for k in range(n - 1) for f in ((k, k + 1, n + k + 1), (k, n + k + 1, n + k), (n + k, n + k + 1, 2 * n))]
        well = Mesh(P, F, C=C(0x0C0C0D))
        if face_normals(well.P, well.F)[2][0] < 0:
            well.F, well.N = well.F[:, ::-1], -well.N
        parts.append(both_sides(well))
    parts.append(Mesh([(-1.1, 0.34, zF - 0.3), (1.1, 0.34, zF - 0.3), (1.1, 0.34, zB + 0.3), (-1.1, 0.34, zB + 0.3)], [(0, 1, 2), (0, 2, 3)], [(0, -1, 0)] * 4, C(0x0E0E0F)))
    wh = [[sx * (W - 0.17), r, z, r] for z in axles for sx in (1, -1)]
    for i, (x, y, z, rr) in enumerate(wh):
        parts.append(wheel(i, x, y, z, rr, 0.29, 16, 0xC4C6C8, 0.60))
    return merge(*parts), dict(wheels=wh)


def tractor():
    """Green tractor with roll bar, canopy and driver."""
    gr, dk, ylw = C(0x2F6E2E), C(0x2A2C2C), C(0xE2B62A)
    parts = []
    sec = []
    for z, w, y0, y1 in ((1.62, 0.22, 0.78, 1.22), (1.56, 0.29, 0.70, 1.33), (1.35, 0.33, 0.66, 1.40), (0.8, 0.345, 0.66, 1.45), (0.18, 0.36, 0.66, 1.47)):
        sec.append([(w * 0.86, y0, z), (w, y0 + 0.10, z), (w, y1 - 0.16, z), (w * 0.88, y1 - 0.04, z), (w * 0.45, y1, z), (0, y1 + 0.01, z)])
    hood = loft(sec, deg=40)
    grille = (lambda P: P[:, 2] - 1.50, lambda P: P[:, 1] - 0.80, lambda P: 1.20 - P[:, 1])
    vent = (lambda P: P[:, 2] - 0.53, lambda P: 1.17 - P[:, 2], lambda P: P[:, 1] - 0.90, lambda P: 1.16 - P[:, 1], lambda P: np.abs(P[:, 0]) - 0.28)
    hood = paint(hood, lambda P, N, s: np.column_stack([np.where(s[:, 0:1] | s[:, 1:2], C(0x1A1C1C), gr), np.full(len(P), 0.35)]), [grille, vent])
    parts.append(hood)
    parts.append(both_sides(eyeblob((0, 0, 0), 1, C(0xF2F0DC)).xform(s=(0.06, 0.05, 0.035), t=(0.19, 1.27, 1.60)).set_gloss(np.full(1, 0.8))))
    parts.append(bevel_box((0, 0.68, 0.3), (0.42, 0.36, 2.5), 0.06, dk))  # engine block and transmission
    parts.append(bevel_box((0, 0.52, 1.18), (1.15, 0.12, 0.14), 0.03, dk))  # front axle
    parts.append(bevel_box((0, 0.80, -0.85), (1.2, 0.2, 0.2), 0.05, dk))
    parts.append(bevel_box((0, 0.86, -0.25), (0.98, 0.06, 0.95), 0.02, dk))  # platform
    parts.append(bevel_box((0, 1.12, -0.72), (0.5, 0.14, 0.45), 0.05, C(0x1C1C1C)))
    parts.append(bevel_box((0, 1.40, -0.95), (0.46, 0.46, 0.10), 0.04, C(0x1C1C1C), rot(rx=-8)))
    # fenders
    a = np.linspace(0.15, 2.75, 9)
    f = grid(lambda u, v: np.column_stack([0.42 + 0.44 * v, 0.82 + 0.93 * np.sin(0.15 + 2.6 * u), -0.85 + 0.93 * np.cos(0.15 + 2.6 * u)]), 8, 1, gr)
    if f.N[4][1] < 0:
        f.F, f.N = f.F[:, ::-1], -f.N
    parts.append(both_sides(f.double()))
    inner = Mesh(np.vstack([np.column_stack([np.full(9, 0.42), 0.82 + 0.93 * np.sin(a), -0.85 + 0.93 * np.cos(a)]), [[0.42, 0.9, -0.85]]]), [(k, k + 1, 9) for k in range(8)], C=np.array(gr) * 0.6)
    parts.append(both_sides(inner.double()))
    # canopy, roll bar, exhaust, steering
    for z in (-1.12, 0.12):
        parts.append(both_sides(tube([(0.50, 0.9, z), (0.50, 2.32, z * 0.96)], 0.028, 5, False, dk)))
    parts.append(bevel_box((0, 2.38, -0.48), (1.24, 0.10, 1.5), 0.045, gr))
    parts.append(tube([(0.22, 1.40, 1.05), (0.22, 2.05, 1.05), (0.22, 2.14, 1.02)], 0.032, 6, True, C(0x3A3632)))
    wh_r = tube([(math.cos(t) * 0.18, 1.52 + math.sin(t) * 0.09, -0.02 - math.sin(t) * 0.155) for t in np.linspace(0, 2 * math.pi, 11)], 0.014, 4, False, C(0x141414))
    parts += [wh_r, tube([(0, 1.52, -0.02), (0, 1.35, 0.17)], 0.02, 5, False, C(0x141414))]
    parts.append(person(dict(pelvis=(0, 1.27, -0.70), chest=(0, 1.66, -0.70), head=(0, 1.86, -0.67), elbow=(0.25, 1.48, -0.50), hand=(0.15, 1.55, -0.12), knee=(0.17, 1.30, -0.25), foot=(0.18, 0.95, -0.08), top=0x9C2F2A, pants=0x3F557E, hair=0x5A4632), 250))
    wh = [[0.62, 0.53, 1.18, 0.53], [-0.62, 0.53, 1.18, 0.53], [0.70, 0.82, -0.85, 0.82], [-0.70, 0.82, -0.85, 0.82]]
    for i, (x, y, z, rr) in enumerate(wh):
        w = 0.28 if i < 2 else 0.44
        parts.append(wheel(i, x, y, z, rr, w, 12, 0xE2B62A, 0.60, False, closed=True))
        # lugs
        n = 10 if i < 2 else 11
        P, F = [], []
        for k in range(n):
            t = k / n * 2 * math.pi
            for s_ in (0, 1):
                c0 = t + (math.pi / n) * s_
                o = len(P)
                x0, x1 = x + (w * 0.02 if s_ else -w * 0.5), x + (w * 0.5 if s_ else -w * 0.02)
                for xx, dt in ((x0, 0.0), (x1, 0.12 * (1 if s_ else -1))):
                    for rr_, h_ in ((rr * 0.985, 0.07), (rr * 1.035, 0.0)):
                        P.append((xx, y + rr_ * math.cos(c0 + dt - h_), z + rr_ * math.sin(c0 + dt - h_)))
                        if h_:
                            P.append((xx, y + rr_ * math.cos(c0 + dt + h_), z + rr_ * math.sin(c0 + dt + h_)))
                # per side: low-, low+, top -> roof-shaped lug
                F += [(o, o + 3, o + 5), (o, o + 5, o + 2), (o + 1, o + 5, o + 4), (o + 1, o + 2, o + 5)]
        lug = Mesh(P, F, C=C(0x202022))
        rad = lug.P[lug.F].mean(1) - [x, y, z]
        bad = (face_normals(lug.P, lug.F) * rad * [0, 1, 1]).sum(1) < 0
        lug.F[bad] = lug.F[bad][:, ::-1]
        parts.append(crease(lug, 20).rig(10, float(i)))
    return merge(*parts), dict(wheels=wh)


def motorbike():
    """Naked touring bike and rider."""
    dk, red = C(0x1E1F21), C(0x9C1C1A)
    parts = []
    s = Sdf()
    s.chain([(0, 0.90, 0.22), (0, 0.93, 0.02)], [(0.15, 0.95), (0.10, 0.9)], 0.05)  # tank
    s.chain([(0, 0.82, -0.05), (0, 0.84, -0.40), (0, 0.93, -0.72)], [(0.09, 1.2), (0.09, 1.3), (0.045, 1.6)], 0.06)
    s.chain([(0, 0.86, 0.50), (0, 0.98, 0.52)], [(0.10, 1.2), (0.09, 1.2)], 0.03)
    m = body(s, 230, 0.02, ao_r=0.1)
    m = paint_body(m, lambda P, N, s: np.column_stack([np.where((P[:, 2:3] < -0.02) & (P[:, 1:2] > 0.84), dk, np.where(P[:, 2:3] > 0.59, C(0xF0F0E4), red)), np.full(len(P), 0.5)]))
    parts.append(m)
    e = Sdf()
    e.box((0, 0.50, 0.08), (0.15, 0.20, 0.24), 0.06).ell((0, 0.68, 0.18), (0.13, 0.12, 0.12), 0.05)
    parts.append(body(e, 110, 0.03).xform().shade(1.0))
    parts[-1].C = parts[-1].C * np.array(C(0x55585C))
    parts.append(both_sides(tube([(0.085, 1.02, 0.44), (0.09, 0.62, 0.62), (0.085, 0.31, 0.74)], 0.024, 5, False, C(0x9A9DA0))))
    parts.append(both_sides(tube([(0.075, 0.45, -0.10), (0.085, 0.32, -0.70)], (0.028, 0.018), 4, False, C(0x3A3C3E))))
    parts.append(tube([(0.13, 0.36, 0.2), (0.16, 0.26, -0.1), (0.17, 0.34, -0.45), (0.18, 0.44, -0.80)], [0.025, 0.03, 0.05, 0.052], 7, True, C(0xA6A9AC)).set_gloss(np.full(1, 0.5)))
    parts.append(tube([(-0.36, 1.10, 0.30), (-0.2, 1.10, 0.40), (0, 1.06, 0.44), (0.2, 1.10, 0.40), (0.36, 1.10, 0.30)], 0.016, 5, True, dk))
    parts.append(both_sides(tube([(0.24, 1.10, 0.38), (0.29, 1.25, 0.40)], 0.008, 4, False, dk)))
    parts.append(both_sides(eyeblob((0, 0, 0), 1, dk).xform(s=(0.06, 0.04, 0.02), t=(0.30, 1.27, 0.40))))
    parts.append(both_sides(bevel_box((0.25, 0.62, -0.62), (0.18, 0.32, 0.42), 0.05, C(0x34373A))))  # panniers
    fd = grid(lambda u, v: np.column_stack([(v - 0.5) * 0.16, 0.32 + 0.35 * np.sin(0.7 + 1.7 * u), 0.76 + 0.35 * np.cos(0.7 + 1.7 * u)]), 5, 2, red)
    parts.append(fd.double())
    parts.append(eyeblob((0, 0, 0), 1, C(0xA01010)).xform(s=(0.07, 0.03, 0.025), t=(0, 0.90, -0.79)))
    parts.append(person(dict(pelvis=(0, 0.98, -0.20), chest=(0, 1.37, -0.02), head=(0, 1.58, 0.05), elbow=(0.31, 1.18, 0.10), hand=(0.31, 1.13, 0.31), knee=(0.21, 0.80, 0.20), foot=(0.19, 0.38, -0.08),
                             top=0x26282C, pants=0x2E3238, glove=0x141414, helmet=0xE8E6E0, shoes=0x141414), 300))
    wh = [[0.0, 0.32, 0.76, 0.32], [0.0, 0.32, -0.74, 0.32]]
    for i, (x, y, z, rr) in enumerate(wh):
        w = wheel(i, 0.0, y, z, rr, 0.14 if i == 0 else 0.18, 12, 0x5A5C5E, 0.74)
        parts += [w, w.mirror().rig(10, float(i))]
    return merge(*parts), dict(wheels=wh)


# ---- in the air ----


def balloon():
    """Envelope of 24 bulging gores, 19 m tall overall; origin under the basket."""
    n = 24
    prof = [(0.75, 4.6), (1.5, 5.6), (2.9, 7.3), (4.5, 9.2), (6.0, 11.3), (7.0, 13.4), (7.35, 15.3), (7.0, 17.1), (5.9, 18.7), (4.2, 19.9), (2.2, 20.6), (0.0, 20.8)]
    cols = [C(0xC8221C), C(0xF2EEE2), C(0xE8A81E), C(0xF2EEE2), C(0x1F4E8C), C(0xF2EEE2)]
    ms = []
    for g in range(n):
        a0, a1 = g / n * 2 * math.pi, (g + 1) / n * 2 * math.pi
        am = (a0 + a1) / 2
        P = []
        for r, y in prof:
            for a, k in ((a0, 1.0), (am, 1.025)):
                P.append((r * k * math.sin(a), y, r * k * math.cos(a)))
            P.append((r * math.sin(a1), y, r * math.cos(a1)))
        F = [f for i in range(len(prof) - 1) for j in range(2) for f in ((i * 3 + j, i * 3 + j + 1, i * 3 + j + 4), (i * 3 + j, i * 3 + j + 4, i * 3 + j + 3))]
        band = lambda P: np.minimum(P[:, 1] - 12.4, 14.4 - P[:, 1])
        m = Mesh(P, F)
        if (face_normals(m.P, m.F)[0] @ [math.sin(am), 0, math.cos(am)]) < 0:
            m.F, m.N = m.F[:, ::-1], -m.N
        c = np.array(cols[(g // 2) % 6])
        m.C[:] = c
        # light through the fabric below, seams darker
        m.shade(lambda P, N: 0.86 + 0.14 * smoothstep(6, 15, P[:, 1]))
        ms.append(m)
    env = merge(*ms)
    skirt = lathe([(0.55, 3.9), (0.78, 4.62)], 12, C(0xC8221C)).double()
    bk = bevel_box((0, 0.58, 0), (1.25, 1.1, 1.05), 0.08, C(0x8A6238))
    bk.shade(lambda P, N: 0.75 + 0.25 * np.sin(P[:, 1] * 40))
    rim = bevel_box((0, 1.14, 0), (1.34, 0.10, 1.14), 0.045, C(0x4A2E1C))
    burner = tube([(0, 2.5, 0), (0, 2.95, 0)], [0.16, 0.12], 7, True, C(0x9AA0A4))
    ropes = []
    for sx in (1, -1):
        for sz in (1, -1):
            ropes.append(tube([(sx * 0.58, 1.1, sz * 0.48), (sx * 0.42, 2.5, sz * 0.36), (sx * 0.52, 4.2, sz * 0.52)], 0.022, 4, False, C(0x3A3632)))
    ppl = []
    for x, z, c in ((-0.28, 0.1, 0x2E6E9A), (0.27, -0.1, 0xC84A2A)):
        ppl.append(tube([(x, 1.0, z), (x, 1.45, z), (x, 1.56, z)], [0.2, 0.17, 0.07], 7, False, C(c)))
        ppl.append(eyeblob((x, 1.70, z), 0.12, C(0xC09078)))
    return merge(env, skirt, bk, rim, burner, *ropes, *ppl), dict(hang=14.0)


def paraglider():
    """Origin at the pilot; canopy 6.6 m above, 9.5 m span."""
    nu, nv = 18, 3
    span, R = 9.6, 6.6

    def wing(low):
        def f(u, v):
            a = (u - 0.5) * span / R
            t = 2 * u - 1
            ch = 2.5 * np.sqrt(np.maximum(1 - (0.94 * t) ** 2, 0)) + 0.15
            v2 = v**1.5
            th = ch * 0.17 * (np.sqrt(np.maximum(v2, 0)) * 1.9 * (1 - v2)) * (1 - 0.4 * t**2) * (0.90 + 0.10 * np.cos(u * nu * math.pi))
            r = R + (th if not low else -0.12 * th)
            return np.column_stack([np.sin(a) * r, np.cos(a) * r, 1.25 * ch / 2.65 - ch * v2 + 0.25])
        m = grid(f, nu, nv)
        up = m.P * [1, 1, 0]
        if ((m.N * up).sum() > 0) == low:
            m.F, m.N = m.F[:, ::-1], -m.N
        t = np.abs(m.P[:, 0]) / (span * 0.45)
        return m

    top, bot = wing(False), wing(True)
    f1, f2 = (lambda P: 0.36 * span / 2 * 0.92 - np.abs(P[:, 0]) - 0.35 * P[:, 2]), (lambda P: 0.72 * span / 2 * 0.92 - np.abs(P[:, 0]) - 0.35 * P[:, 2])
    col = lambda P, N, s: np.where(s[:, :1], C(0xE86A1C), np.where(s[:, 1:2], C(0xF4F2EA), C(0x1E6EB4)))
    wingm = merge(paint(top, col, [f1, f2]), paint(bot, lambda P, N, s: 1.15 * col(P, N, s), [f1, f2]))
    lines = []
    for x in (0.9, 2.2, 3.5):
        a = x / R
        for z in (0.75, -0.45):
            p0, p1 = np.array([0.22, 0.25, 0.0]), np.array([math.sin(a) * R, math.cos(a) * R * 0.995, z * (1 - 0.12 * x)])
            d = 0.009
            lines.append(Mesh([p0 - [d, 0, 0], p0 + [d, 0, 0], p1 + [d, 0, 0], p1 - [d, 0, 0]], [(0, 1, 2), (0, 2, 3)], C=C(0x4A4A50)).double())
    pilot = person(dict(pelvis=(0, -0.42, -0.05), chest=(0, -0.05, -0.18), head=(0, 0.16, -0.12), elbow=(0.30, 0.10, 0.02), hand=(0.24, 0.36, 0.02), knee=(0.12, -0.38, 0.42), foot=(0.11, -0.52, 0.84),
                        top=0x2E5E8E, pants=0x3A3E44, helmet=0xE8D040), 260)
    seat = body(Sdf().ell((0, -0.38, -0.20), (0.24, 0.26, 0.26), 0.05), 60, 0.05, ao=0).color(C(0x26282C))
    return merge(wingm, *(both_sides(l) for l in lines), pilot, seat), dict(hang=6.6)


def gondola():
    """Origin at the haul rope; the cabin hangs below it."""
    sec = []
    for z, w, d in ((0.88, 0.60, 0.16), (0.80, 0.74, 0.06), (0.62, 0.86, 0.0), (0, 0.90, 0), (-0.62, 0.86, 0), (-0.80, 0.74, 0.06), (-0.88, 0.60, 0.16)):
        y0, y1 = -4.1 + d, -2.05 - d
        sec.append([(0, y0, z), (w * 0.8, y0, z), (w, y0 + 0.22, z), (w * 1.03, y0 + 0.9, z), (w * 0.95, y1 - 0.2, z), (w * 0.72, y1, z), (0, y1 + 0.03, z)])
    m = loft(sec, deg=40)
    lo, hi = lambda P: P[:, 1] + 3.30, lambda P: -2.32 - P[:, 1]
    s1 = (lo, hi, lambda P: np.abs(P[:, 0]) - 0.70, lambda P: P[:, 2] - 0.03, lambda P: 0.62 - P[:, 2])
    s2 = (lo, hi, lambda P: np.abs(P[:, 0]) - 0.70, lambda P: -0.03 - P[:, 2], lambda P: P[:, 2] + 0.62)
    s3 = (lo, hi, lambda P: np.abs(P[:, 2]) - 0.78, lambda P: 0.56 - np.abs(P[:, 0]))
    base = lambda P: -3.82 - P[:, 1]
    m = paint(m, lambda P, N, s: np.column_stack([np.where(s[:, 1:].any(1)[:, None], C(0x18242A), np.where(s[:, :1], C(0x34383C), C(0xC4281E))), np.where(s[:, 1:].any(1), 0.97, 0.45)]), [base, s1, s2, s3])
    arm = tube([(0, -2.05, 0), (0, -1.5, 0), (0.05, -0.75, 0), (0.12, -0.10, 0)], (0.05, 0.035), 6, True, C(0x8A9094))
    grip = bevel_box((0.06, -0.03, 0), (0.22, 0.16, 0.42), 0.05, C(0x4A4E52))
    fr = bevel_box((0, -2.0, 0), (0.7, 0.07, 1.1), 0.03, C(0x5A5E62))
    return merge(tidy(m), arm, grip, fr), dict(hang=0.0)


# ---- on the water (origin on the waterline) ----


def hull(L, B, T, fb, bow=0.45, stations=9, sheer=0.15, transom=0.7, rake=0.12):
    """Half sections of a round-bilged hull: draught T below 0, freeboard fb above."""
    sec = []
    for i in range(stations):
        u = i / (stations - 1)  # 0 bow .. 1 stern
        b = B / 2 * min(1.0, math.sin(min(u / bow, 1) * math.pi / 2) ** 0.8 + 0.015) * (1 - (1 - transom) * max((u - 0.55) / 0.45, 0) ** 1.6)
        ys = fb + sheer * (1 - 2 * u) ** 2 * (1.4 if u < 0.5 else 0.6)
        yk = -T * math.sin(min((u + 0.03) / 0.35, 1) * math.pi / 2) * (1 - 0.6 * max((u - 0.6) / 0.4, 0))
        z = L / 2 - u * L
        rk = rake * L * (1 - u) ** 3
        sec.append([(0, yk, z - rk), (b * 0.45, yk * 0.75, z - rk * 0.9), (b * 0.82, yk * 0.25 + 0.0, z - rk * 0.6), (b * 0.96, ys * 0.45, z - rk * 0.35), (b, ys, z)])
    return np.array(sec)


def deck(sec, y_off, col, camber=0.03):
    """Horizontal cover between the sheer lines."""
    e = sec[:, -1]
    n = len(e)
    P = np.vstack([e * [0.97, 1, 1] + [0, y_off, 0], e * [0, 1, 1] + [0, y_off + camber, 0]])
    F = [f for i in range(n - 1) for f in ((i, i + 1, n + i + 1), (i, n + i + 1, n + i))]
    m = Mesh(P, F, C=col)
    if m.N[2][1] < 0:
        m.F, m.N = m.F[:, ::-1], -m.N
    return both_sides(m)


def sailboat():
    sec = hull(6.8, 2.3, 0.35, 0.62, 0.55, 10)
    h = loft(sec, deg=45)
    h = paint(h, lambda P, N, s: np.column_stack([np.where(s[:, :1], C(0x8E2A22), np.where(s[:, 1:2], C(0x1F3F6A), C(0xF2F1EC))), np.full(len(P), 0.4)]), [lambda P: 0.05 - P[:, 1], lambda P: 0.045 - np.abs(P[:, 1] - 0.46)])
    d = deck(sec, -0.02, C(0xC9A878))
    cab = loft([[(w * 0.95, 0.55, z), (w, 0.62 + hh * 0.2, z), (w * 0.88, 0.62 + hh * 0.85, z), (w * 0.5, 0.62 + hh, z), (0, 0.64 + hh, z)] for z, w, hh in ((1.55, 0.35, 0.05), (1.2, 0.55, 0.28), (0.2, 0.72, 0.40), (-0.35, 0.72, 0.42))], deg=40)
    cab = paint(cab, lambda P, N, s: np.where(s[:, :1], C(0x16222A), C(0xF0EFEA)), [(lambda P: P[:, 1] - 0.76, lambda P: 0.90 - P[:, 1], lambda P: 0.85 - P[:, 2], lambda P: P[:, 2] + 0.15, lambda P: np.abs(P[:, 0]) - 0.45)])
    cock = bevel_box((0, 0.66, -1.7), (1.25, 0.05, 1.8), 0.02, C(0x6A4A30))
    ms = [h, d, cab, cock]
    ms.append(tube([(0, 0.6, 0.55), (0, 9.2, 0.45)], [0.055, 0.035], 6, True, C(0xD8DADC)))
    ms.append(tube([(0, 1.55, 0.5), (0.35, 1.5, -2.4)], 0.04, 6, True, C(0xD8DADC)))
    sail = C(0xF4F2EA)

    def main(u, v):  # u along the foot, v up
        w = (1 - v) ** 0.85
        belly = np.sin(u * math.pi) ** 0.8 * w * 0.42 * np.sin((0.15 + 0.85 * v) * math.pi) ** 0.5
        return np.column_stack([0.35 * u * w + belly, 1.62 + 7.3 * v, 0.46 - 2.85 * u * w])

    def jib(u, v):
        w = 1 - v
        belly = np.sin(u * math.pi) * w * 0.35 * np.sin((0.2 + 0.8 * v) * math.pi) ** 0.5
        return np.column_stack([0.42 * u * w + belly, 0.85 + 6.5 * v, 3.15 - 2.6 * v - 2.5 * u * w])

    seam = lambda P, N: 0.94 + 0.06 * np.sin(P[:, 1] * 5)
    ms.append(grid(main, 5, 8, sail).shade(seam).double())
    ms.append(grid(jib, 4, 7, sail).shade(seam).double())
    ms.append(person(dict(pelvis=(0, 0.92, -2.0), chest=(0, 1.30, -2.0), head=(0, 1.50, -1.98), elbow=(0.27, 1.1, -1.95), hand=(0.22, 1.02, -1.75), knee=(0.13, 0.95, -1.58), foot=(0.14, 0.72, -1.55), top=0xC8301E, pants=0x2E3A4E), 220).xform(t=(-0.35, 0, 0)))
    return merge(*ms), {}


def rowing_boat():
    sec = hull(4.2, 1.45, 0.14, 0.36, 0.5, 9, 0.12, 0.72, 0.06)
    wood, red = C(0x8E5A34), C(0x2F6E8E)
    out_ = loft(sec, deg=45)
    out_ = paint(out_, lambda P, N, s: np.where(s[:, :1], C(0xEDE8DC), red), [lambda P: P[:, 1] - 0.27 - 0.05 * np.abs(P[:, 2])])
    ins = sec.copy()
    ins[:, :, 0] *= 0.95
    ins[:, :-1, 1] = np.maximum(ins[:, :-1, 1] + 0.05, -0.05)
    ins[0, :, 2] -= 0.05
    ins[-1, :, 2] += 0.04
    inner = loft(ins, wood, deg=45)
    inner.F, inner.N = inner.F[:, ::-1], -inner.N
    inner.shade(lambda P, N: 0.55 + 0.45 * smoothstep(-0.05, 0.36, P[:, 1]))
    e = sec[:, -1]
    rail = both_sides(tube(e * [0.985, 1, 1] + [0, 0.012, 0], (0.03, 0.02), 4, False, C(0xB07A48)))
    ms = [out_, inner, rail]
    for z, w in ((1.0, 0.98), (-0.15, 1.36), (-1.35, 1.24)):
        ms.append(bevel_box((0, 0.27, z), (w, 0.035, 0.24), 0.01, C(0xB07A48)))
    for sx in (1, -1):
        ms.append(tube([(sx * 0.15, 0.40, -0.45), (sx * 1.0, 0.36, 0.15), (sx * 1.75, 0.10, 0.70)], [0.02, 0.02, 0.018], 5, True, C(0xC49A68)))
        ms.append(tube([(sx * 1.7, 0.12, 0.665), (sx * 1.85, 0.065, 0.775), (sx * 2.1, -0.02, 0.96)], [(0.018, 0.018), (0.065, 0.012), (0.06, 0.01)], 5, True, C(0xD8B078)))
    return merge(*ms), {}


def steamer():
    """Belle-epoque paddle steamer: white, two decks, gold trim, 46 m."""
    L, B = 46.0, 6.6
    wh, tk = C(0xF4F3EE), C(0xB08A5C)
    sec = hull(L, B, 0.8, 1.7, 0.32, 14, 0.75, 0.55, 0.05)
    h = loft(sec, deg=45)
    gold = lambda P: 0.09 - np.abs(P[:, 1] - 1.42 - 0.7 * ((P[:, 2] / 23.0) ** 2) * np.where(P[:, 2] > 0, 1.4, 0.6))
    h = paint(h, lambda P, N, s: np.column_stack([np.where(s[:, :1], C(0x7A1E1A), np.where(s[:, 1:2], C(0xC89A3A), wh)), np.full(len(P), 0.3)]), [lambda P: 0.22 - P[:, 1], gold])
    ms = [h, deck(sec, -0.05, tk, 0.05)]

    def house(z0, z1, w, y0, y1, n, round_=1.4, glass=(0.30, 0.86), open_=False):
        zs = [(z1, 0.55), (z1 - round_ * 0.35, 0.85), (z1 - round_, 1.0), (z0 + round_, 1.0), (z0 + round_ * 0.35, 0.85), (z0, 0.55)]
        m = loft([[(w * k, y0, z), (w * k, y1, z)] for z, k in zs], wh, deg=40)
        hgt = y1 - y0
        pitch = (z1 - z0 - 2.4) / n
        mid = (z0 + z1) / 2
        m = paint(m, lambda P, N, s: np.column_stack([np.where(s[:, :1], C(0x1A262C), wh), np.where(s[:, 0], 0.95, 0.1)]), [(lambda P: P[:, 1] - y0 - hgt * glass[0], lambda P: y0 + hgt * glass[1] - P[:, 1])])
        posts = []
        for i in range(n):
            z = mid + (i - (n - 1) / 2) * pitch
            if abs(z - mid) < (z1 - z0) / 2 - round_:
                P = [(w + 0.012, y0 + hgt * glass[0], z - 0.13), (w + 0.012, y0 + hgt * glass[0], z + 0.13), (w + 0.012, y0 + hgt * glass[1], z + 0.13), (w + 0.012, y0 + hgt * glass[1], z - 0.13)]
                posts.append(both_sides(Mesh(P, [(0, 2, 1), (0, 3, 2)], [(1, 0, 0)] * 4, wh)))
        return merge(m, *posts)

    def slab(z0, z1, w, y, t, c, tip=0.6):
        zs = [(z1, 0.35), (z1 - 0.8, 0.72), (z1 - 2.6, 1.0), (z0 + 2.2, 1.0), (z0 + 0.7, 0.78), (z0, 0.45)]
        return loft([[(0, y, z), (w * k, y, z), (w * k, y + t, z), (0, y + t + 0.05, z)] for z, k in zs], c, deg=30)

    def railing(z0, z1, w, y, step=1.9):
        out_, zs = [], np.arange(z0, z1 + 0.01, step)
        for yy in (0.95, 0.5):
            a = [(w, y + yy + 0.03, z0), (w, y + yy + 0.03, z1), (w, y + yy - 0.03, z1), (w, y + yy - 0.03, z0)]
            out_.append(Mesh(a, [(0, 1, 2), (0, 2, 3)], C=wh).double())
        for z in zs:
            a = [(w, y, z - 0.03), (w, y, z + 0.03), (w, y + 0.97, z + 0.03), (w, y + 0.97, z - 0.03)]
            out_.append(Mesh(a, [(0, 1, 2), (0, 2, 3)], C=wh).double())
        return both_sides(merge(*out_))

    ms.append(house(-15.5, 11.5, 2.75, 1.65, 4.05, 15))
    ms.append(slab(-19.0, 15.0, 3.35, 4.05, 0.16, wh))
    ms.append(slab(-18.9, 14.9, 3.3, 4.22, 0.02, tk))
    ms.append(house(-11.0, 6.5, 2.2, 4.2, 6.35, 9))
    ms.append(slab(-15.5, 9.2, 3.1, 6.35, 0.14, wh))
    ms.append(railing(-16.5, 12.0, 3.3, 4.2, 2.6))
    ms.append(house(3.2, 6.6, 1.5, 6.5, 8.3, 2, 0.8, (0.40, 0.88)))
    ms.append(slab(2.5, 7.4, 1.8, 8.3, 0.1, wh))
    # paddle boxes with fan-shaped vents
    for sx in (1, -1):
        a = np.linspace(0, math.pi, 13)
        n = len(a)
        r = 2.55
        xo, xi = sx * 4.45, sx * 2.6
        rimP = np.vstack([np.column_stack([np.full(n, xo), 1.2 + r * np.sin(a), r * np.cos(a)]), np.column_stack([np.full(n, xi), 1.2 + r * np.sin(a), r * np.cos(a)]), [[xo, 1.2, 0]]])
        F = [f for k in range(n - 1) for f in ((k, k + 1, n + k + 1), (k, n + k + 1, n + k))]
        rim = Mesh(rimP[:-1], F, C=wh)
        if rim.N[n // 2][1] < 0:
            rim.F, rim.N = rim.F[:, ::-1], -rim.N
        ms.append(rim)
        for k in range(n - 1):
            f = Mesh([rimP[k], rimP[k + 1], rimP[-1]], [(0, 1, 2)], [(sx, 0, 0)] * 3, C(0xC89A3A) if k % 2 else wh)
            if face_normals(f.P, f.F)[0][0] * sx < 0:
                f.F = f.F[:, ::-1]
            ms.append(f)
        ms.append(bevel_box((sx * 3.5, 1.0, 0), (1.9, 0.5, 5.4), 0.1, wh))
    # raked funnel, masts, awning
    fun = tube([(0, 6.4, -1.0), (0, 9.2, -1.35), (0, 9.25, -1.36), (0, 10.4, -1.5)], [0.72, 0.68, 0.70, 0.68], 14, True, C(0xE0B030))
    fun.C = np.where(fun.P[:, 1:2] > 9.22, C(0x1A1A1A), fun.C)
    ms.append(fun)
    ms.append(tube([(0, 2.2, 15.5), (0, 11.5, 14.7)], [0.10, 0.05], 6, True, C(0xC8A060)))
    ms.append(tube([(0, 2.4, -21.6), (0, 6.2, -22.6)], [0.05, 0.035], 5, True, C(0xE8E6E0)))
    for z in (-17.5, -14.0, 10.5, 13.0):
        ms.append(both_sides(tube([(2.6, 1.6, z), (2.6, 4.1, z)], 0.05, 4, False, wh)))
    g = RNG(5)
    for z in (-13.5, -12.6, 8.0, 8.8, 10.2):  # passengers on the upper deck
        x = g.uniform(-2, 2)
        c = [0xC8301E, 0x2E5E8E, 0xE8C040, 0x3E7E4E, 0xE8E4DC][g.integers(5)]
        ms.append(tube([(x, 4.25, z), (x, 5.45, z), (x, 5.65, z)], [0.18, 0.21, 0.07], 5, False, C(c)))
        ms.append(eyeblob((x, 5.80, z), 0.12, C(0xC09078)))
    flag = swiss_flag(1.7, 4.45, 0.0)
    flag.P[:, 2] = -22.5
    ms.append(flag)
    return merge(*ms), dict(flag=[0, 0, -22.5], flagLength=1.7)


BUILD = {
    "hay_bale_round": lambda: hay(False), "hay_bale_wrapped": lambda: hay(True), "wooden_fence": wooden_fence, "fence_post": fence_post,
    "stone_wall": stone_wall, "guardrail": guardrail, "delineator": delineator, "street_lamp": street_lamp, "bench": bench,
    "wayside_cross": wayside_cross, "fountain": fountain, "wood_pile": wood_pile, "rock_a": lambda: rock(3, (1.5, 1.2, 1.2), 200),
    "rock_b": lambda: rock(8, (0.9, 0.7, 0.8), 130), "rock_c": lambda: rock(21, (2.6, 2.1, 2.0), 300), "hiking_sign": hiking_sign, "bus_stop": bus_stop, "flag_pole": flag_pole,
}
BUILD.update({
    "car_parked_a": lambda: car(dict(COMPACT, paint=0xC4C8CA)), "car_parked_b": lambda: car(dict(ESTATE, paint=0x3A5648)),
    "car_red": lambda: car(dict(COMPACT, paint=0xA81A16)), "car_blue": lambda: car(dict(ESTATE, paint=0x1F4478)), "car_white": lambda: car(dict(SUV, paint=0xE8E9E6)),
    "postbus": postbus, "tractor": tractor, "motorbike": motorbike, "hot_air_balloon": balloon, "paraglider": paraglider, "gondola": gondola,
    "sailboat": sailboat, "rowing_boat": rowing_boat, "lake_steamer": steamer,
})

if __name__ == "__main__":
    reset()
    build_all(out("props.glb"), BUILD, sys.argv[1:])
