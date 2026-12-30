"""Animals and people -> app/src/world/assets/fauna.glb (see organic.py for the attribute layout).

Usage: python fauna.py [kind ...]   named kinds only: rebuild these, take the rest from the cache.
"""

from __future__ import annotations

import sys

from organic import *  # noqa: F403
from common import out, reset


def C(h):
    """Linear colour, slightly greyed: warm sun and filmic tone mapping push fur towards orange."""
    c = np.array(srgb(h))
    return tuple(c + (c @ [0.3, 0.6, 0.1] - c) * 0.20)


def noise(P, seed, scale, octaves=2):
    """Cheap smooth noise in about -1..1 (sum of random plane waves)."""
    r = np.random.default_rng(seed)
    v = np.zeros(len(P))
    for o in range(octaves):
        for _ in range(6):
            d = r.normal(size=3)
            d /= np.linalg.norm(d)
            v += np.sin(P @ d * (2 * math.pi / scale) * (1.8**o) + r.uniform(0, 6.28)) * 0.3 / (1.5**o)
    return v


def blobs(P, centers):
    """> 0 inside a union of ellipsoid spots (c, r)."""
    d = np.full(len(P), 9.0)
    for c, r in centers:
        q = (P - np.array(c)) / np.array(r)
        d = smin(d, np.linalg.norm(q, axis=1) - 1, 0.25)
    return -d


def neck_w(A, B, soft=0.10):
    """0..1 along the neck A -> B, then 1..2 where the head takes over."""
    A, B = np.array(A), np.array(B)
    L = np.linalg.norm(B - A)
    d = (B - A) / L

    def w(P):
        t = (P - A) @ d
        return smoothstep(0, L, t) * 0.4 + np.clip(t / L, 0, 1) * 0.6 + smoothstep(L - soft * 0.5, L + soft, t)

    return w


def leg_w(hip, knee, soft_hip, soft_knee):
    return lambda P: smoothstep(hip, hip - soft_hip, P[:, 1]) + smoothstep(knee + soft_knee, knee - soft_knee, P[:, 1])


def ear(base, tip, width, C0, C1, part=7, cup=0.25, facing=(0, -0.2, 1)):
    """Cupped leaf-shaped ear, 14 triangles incl. back; C0 outside, C1 inside. Left side (+x)."""
    base, tip = np.array(base, float), np.array(tip, float)
    d = tip - base
    L = np.linalg.norm(d)
    d /= L
    f = np.array(facing, float)
    f -= d * (f @ d)
    f /= np.linalg.norm(f)
    s = np.cross(d, f)
    pts = [base - s * width * 0.28, base + s * width * 0.28]
    pts += [base + d * L * 0.45 - s * width * 0.5, base + d * L * 0.45 + s * width * 0.5]
    pts += [base + d * L * 0.4 - f * width * cup * 1.5, tip + f * width * 0.1]
    F = [(0, 1, 4), (0, 4, 2), (1, 3, 4), (2, 4, 5), (4, 3, 5)]
    m = Mesh(pts, F)
    if (face_normals(m.P, m.F) @ f).sum() < 0:
        m.F = m.F[:, ::-1]
        m.N = -m.N
    n = len(m.P)
    m.double()
    m.C[:n], m.C[n:] = C1, C0
    m.C[[0, 1]] *= 0.6
    m.part[:] = part
    m.w = np.tile(np.clip((np.array(pts) - base) @ d / L, 0, 1), 2)
    return m


def eye(c, r, part=1, w=2.0, col=0x0A0706):
    """Dark almond, 8 triangles. Left side."""
    P = np.array([(1, 0, 0), (-1, 0, 0), (0, 1, 0), (0, -1, 0), (0, 0, 1), (0, 0, -1)], float)
    F = [(0, 2, 4), (2, 1, 4), (1, 3, 4), (3, 0, 4), (2, 0, 5), (1, 2, 5), (3, 1, 5), (0, 3, 5)]
    m = Mesh(P, F, P, srgb(col), part, w)
    return m.xform(t=c, s=np.ones(3) * r)


def both(m, parts=None):
    return merge(m, m.mirror(parts))


def solve_graze(p, pitch=72.0, ground=0.02):
    """Neck and head angles (radians, + = down) that bring the muzzle to the grass with the head at `pitch`."""
    A, B, M = (np.array(p[k][1:], float) for k in ("neck", "poll", "muzzle"))

    def turn(v, a):
        return np.array([v[0] * math.cos(a) - v[1] * math.sin(a), v[0] * math.sin(a) + v[1] * math.cos(a)])

    rest = math.atan2(-(M - B)[0], (M - B)[1])
    best = None
    for a in np.linspace(0, 2.4, 481):
        h = math.radians(pitch) - rest - a
        y = (A + turn(B - A, a) + turn(M - B, a + h))[0]
        if best is None or abs(y - ground) < best[0]:
            best = (abs(y - ground), a, h)
    return [best[1], best[2]]


# ---- cattle ----


def cow_sdf(udder=True, stock=1.0):
    s = Sdf()
    s.floor = 0.0
    s.ell((0, 1.03, 0.20), (0.29, 0.39, 0.60), 0.08)  # ribcage
    s.ell((0, 0.95, -0.12), (0.355, 0.345, 0.56), 0.14)  # barrel
    s.chain([(0, 1.30, 0.62), (0, 1.335, 0.42), (0, 1.30, 0.0), (0, 1.335, -0.45), (0, 1.29, -0.82)],
            [0.075, 0.075, 0.07, 0.075, 0.06], 0.16)  # topline
    s.ell((0, 1.10, -0.58), (0.235, 0.26, 0.31), 0.10)  # rump
    s.ell((0.215, 1.275, -0.45), (0.055, 0.05, 0.09), 0.10)  # hip bones
    s.ell((0.105, 1.225, -0.84), (0.05, 0.055, 0.05), 0.09)  # pin bones
    s.ell((0.17, 1.02, 0.50), (0.125, 0.32, 0.20), 0.12)  # shoulder
    s.ell((0, 0.82, 0.64), (0.15, 0.19, 0.20), 0.14)  # brisket
    s.ell((0.41, 1.17, -0.22), (0.12, 0.10, 0.12), 0.14, op="sub")  # flank hollow
    if udder:
        s.ell((0, 0.66, -0.43), (0.145, 0.15, 0.18), 0.05, part=20)
        s.chain([(0.065, 0.56, -0.36), (0.07, 0.475, -0.355)], [0.028, 0.016], 0.03, part=20)
        s.chain([(0.065, 0.56, -0.50), (0.07, 0.48, -0.505)], [0.028, 0.016], 0.03, part=20)
    # neck and head
    s.chain([(0, 1.06, 0.60), (0, 1.22, 0.86), (0, 1.37, 1.12)], [(0.27, 0.68), (0.20, 0.68), (0.135, 0.8)], 0.14, part=1)
    s.chain([(0, 0.78, 0.74), (0, 0.94, 0.94), (0, 1.14, 1.12), (0, 1.22, 1.24)],
            [(0.10, 0.45), (0.09, 0.32), (0.07, 0.3), (0.04, 0.4)], 0.09, part=1)  # dewlap
    s.chain([(0, 1.45, 1.20), (0, 1.375, 1.33), (0, 1.25, 1.49), (0, 1.185, 1.575)],
            [(0.108, 1.0), (0.108, 0.98), (0.075, 0.95), (0.066, 1.12)], 0.05, part=1)
    s.chain([(0.028, 1.32, 1.21), (0.02, 1.215, 1.38), (0.012, 1.135, 1.53)], [0.075, 0.056, 0.04], 0.05, part=1)  # jaw
    s.ell((0, 1.175, 1.585), (0.082, 0.062, 0.055), 0.03, part=1)  # muzzle
    s.ell((0.078, 1.425, 1.315), (0.034, 0.036, 0.05), 0.04, part=1)  # brow
    s.ell((0, 1.535, 1.175), (0.075, 0.045, 0.05), 0.05, part=1)  # poll
    # legs
    s.chain([(0.17, 0.98, 0.50), (0.175, 0.76, 0.47), (0.165, 0.44, 0.52), (0.16, 0.36, 0.515), (0.16, 0.13, 0.50), (0.16, 0.05, 0.535)],
            [(0.15, 0.8), (0.092, 0.95), (0.058, 1), (0.041, 1), (0.047, 1), (0.056, 1)], 0.09, part=3)
    s.chain([(0.165, 1.02, -0.58), (0.19, 0.80, -0.50), (0.17, 0.60, -0.69), (0.165, 0.50, -0.745), (0.16, 0.38, -0.71), (0.16, 0.13, -0.66), (0.16, 0.05, -0.62)],
            [(0.235, 0.72), (0.165, 0.68), (0.074, 0.8), (0.062, 0.8), (0.042, 1), (0.047, 1), (0.056, 1)], 0.09, part=5)
    return s


COW_PIV = dict(
    neck=[0, 1.10, 0.62], poll=[0, 1.42, 1.17], tail=[0, 1.29, -0.86], ear=[0.085, 1.475, 1.17],
    fhip=[0.17, 0.98, 0.50], fknee=[0.165, 0.42, 0.52], bhip=[0.17, 1.02, -0.56], bknee=[0.165, 0.50, -0.73],
    muzzle=[0, 1.13, 1.60],
)


def cow(kind):
    spotted = kind == "cow_spotted"
    p = COW_PIV
    sdf = cow_sdf()
    m = body(
        sdf, 880 if spotted else 1080, res=0.022,
        rig={1: neck_w(p["neck"], p["poll"]), 3: leg_w(0.98, 0.42, 0.35, 0.08), 5: leg_w(1.0, 0.50, 0.4, 0.1), 0: lambda P: 0, 20: lambda P: 0},
    )
    m.part[m.part == 20] = 0
    pink = np.array(C(0xD9A595))
    nose = lambda P: 0.062 - np.linalg.norm((P - np.array([0, 1.165, 1.625])) * [0.75, 0.9, 1.0], axis=1) + 0.03
    hoof = lambda P: 0.075 - P[:, 1]
    udder = lambda P: np.minimum(np.minimum(0.70 - P[:, 1], 0.15 - np.abs(P[:, 0])), 0.19 - np.abs(P[:, 2] + 0.425))
    if spotted:
        # Simmental: white head and legs, large red-brown areas with clean borders
        left = [((0.3, 1.10, 0.50), (0.32, 0.36, 0.27)), ((0.1, 1.24, 0.80), (0.22, 0.24, 0.22)), ((0.3, 1.10, -0.50), (0.34, 0.33, 0.30)), ((0.25, 1.30, -0.15), (0.3, 0.17, 0.22))]
        right = [((-0.3, 1.14, 0.14), (0.32, 0.34, 0.40)), ((-0.25, 1.05, -0.68), (0.26, 0.33, 0.20)), ((-0.12, 1.20, 0.80), (0.2, 0.22, 0.24))]

        def patch(P):
            f = np.where(P[:, 0] > 0, blobs(P, left), blobs(P, right))
            both_ = np.maximum(blobs(P, left), blobs(P, right))
            t = smoothstep(0.02, 0.10, np.abs(P[:, 0]))
            return (f * t + both_ * (1 - t)) + noise(P, 4, 0.45) * 0.22

        def col(P, N, s):
            c = np.where(s[:, :1], C(0x7C4229), C(0xEFE6D6))
            c = c * (1 + 0.10 * noise(P, 7, 0.25))[:, None]
            c = c * (0.84 + 0.16 * smoothstep(0.1, 0.9, P[:, 1]))[:, None]
            c = np.where(s[:, 1:2], C(0xD8A796), c)
            c = np.where(s[:, 2:3], C(0x4A3B2E), c)
            return np.where(s[:, 3:4], pink, c)

        m = paint_body(m, col, [patch, nose, hoof, udder])
        ear_out, ear_in, horn = C(0x7C4229), C(0xD9B09A), 0xE6DCC4
    else:
        # Braunvieh: grey-brown, darker front and legs, pale muzzle ring, udder and belly
        def col(P, N, s):
            t = noise(P, 3, 0.7) * 0.25 + 0.5
            c = mix(C(0x8B7359), C(0x6E5842), np.clip(t, 0, 1))
            c = mix(c, C(0x54422F), 0.55 * smoothstep(0.5, 1.0, P[:, 2]) * smoothstep(1.35, 0.9, P[:, 1]))
            c = mix(c, C(0xA99379), 0.5 * smoothstep(0.35, 0.95, N[:, 1]))  # sun-bleached back
            c = mix(c, C(0xB7A184), 0.65 * smoothstep(0.85, 0.62, P[:, 1]) * smoothstep(0.25, 0.1, np.abs(P[:, 0])))
            c = mix(c, C(0x8F7C66), 0.6 * smoothstep(0.45, 0.15, P[:, 1]))
            ring = np.linalg.norm((P - np.array([0, 1.165, 1.60])) * [0.8, 0.9, 1.0], axis=1)
            c = mix(c, C(0xE4D8C4), smoothstep(0.20, 0.10, ring) * (P[:, 2] > 1.3))
            c = np.where(s[:, 0:1], C(0x1E1A19), c)
            c = np.where(s[:, 1:2], C(0x1F1B18), c)
            return np.where(s[:, 2:3], C(0xD3AE98), c)

        m = paint_body(m, col, [nose, hoof, udder])
        ear_out, ear_in, horn = C(0x5F4C39), C(0xCDBBA2), 0xD9CDB4
    parts = [m]
    parts.append(both(ear((0.085, 1.475, 1.17), (0.315, 1.44, 1.15), 0.135, ear_out, ear_in)))
    parts.append(both(eye((0.103, 1.415, 1.335), (0.020, 0.022, 0.03))))
    h = tube([(0.055, 1.54, 1.165), (0.13, 1.575, 1.16), (0.185, 1.635, 1.185), (0.195, 1.71, 1.225)], [0.026, 0.022, 0.015, 0.0], 5, False, C(horn), 1, 2.0)
    h.C = mix(h.C, C(0x3A322B), smoothstep(1.62, 1.70, h.P[:, 1]))
    parts.append(both(h))
    # tail: bone plus switch
    tl = [(0, 1.295, -0.84), (0, 1.29, -0.90), (0, 1.17, -0.945), (0, 0.95, -0.94), (0, 0.72, -0.925), (0, 0.60, -0.93), (0, 0.42, -0.94)]
    t = tube(tl, [0.032, 0.032, 0.024, 0.018, 0.02, 0.042, 0.0], 5, False, None, 2, [0, 0.03, 0.2, 0.45, 0.7, 0.85, 1.0])
    base = C(0xEFE6D6) if spotted else C(0x5E4B38)
    t.C = mix(base, C(0xE8DCC8) if spotted else C(0x2A211A), smoothstep(0.78, 0.6, t.P[:, 1]))
    parts.append(t)
    if spotted:
        # bell on a leather collar
        ang = np.linspace(0, 2 * math.pi, 13)
        cen, ax = np.array([0, 1.20, 0.90]), np.array([0, 0.62, 0.78])
        up = np.cross(ax, [1, 0, 0])
        ring_r, P = [], []
        for a in ang:
            d = np.cos(a) * np.array([1.0, 0, 0]) + np.sin(a) * up
            r = 0.05
            while sdf((cen + d * r)[None])[0] < 0.004:
                r += 0.004
            P.append(cen + d * r)
        P = np.array(P)
        q = np.stack([P - ax * 0.028, P + ax * 0.028], 1).reshape(-1, 3)
        q = np.vstack([q])
        F = [f for i in range(12) for f in ((2 * i, 2 * i + 2, 2 * i + 3), (2 * i, 2 * i + 3, 2 * i + 1))]
        band = Mesh(q, F, C=C(0x5A2F1A))
        nn = q - cen
        band.N = (nn - np.outer(nn @ ax, ax)) / np.linalg.norm(nn - np.outer(nn @ ax, ax), axis=1, keepdims=True)
        if (face_normals(band.P, band.F) * band.N[band.F[:, 0]]).sum() < 0:
            band.F = band.F[:, ::-1]
        band.rig(1, neck_w(p["neck"], p["poll"]))
        low = P[np.argmin(P[:, 1])]
        bell = lathe([(0.0, 0.15), (0.04, 0.145), (0.052, 0.10), (0.062, 0.03), (0.082, 0.0), (0.0, 0.012)], 8, C(0xB98A3A))
        bell.xform(t=low + np.array([0, -0.165, 0.0])).rig(1, float(neck_w(p["neck"], p["poll"])(low[None])[0]))
        parts += [band, bell]
    return merge(*parts), dict(p, height=1.45, graze=solve_graze(p))


# ---- other four-legged animals ----


def quadruped(q) -> Sdf:
    """Generic body plan; every number is metres. See the callers for the meaning in practice."""
    s = Sdf()
    s.floor = 0.0
    H, R, Bk, ch, be = q["withers"], q["rump"], q["back"], q["chest"], q["belly"]
    zs, zh = q["zs"], q["zh"]
    wc, wb, wh = q["w"]
    L = zs - zh
    k = q.get("k", H * 0.09)
    s.ell((0, (H + ch) / 2, zs - 0.2 * L), (wc, (H - ch) / 2, L * 0.48), k)
    s.ell((0, (Bk + be) / 2, zs - 0.55 * L), (wb, (Bk - be) / 2, L * 0.5), k)
    s.ell((0, R - (R - be) * 0.45, zh), (wh, (R - be) * 0.45, L * 0.27), k)
    r = H * 0.05
    s.chain([(0, H - r, zs), (0, Bk - r, zs - 0.5 * L), (0, R - r, zh), (0, R - r * 1.8, zh - 0.19 * L)], [r, r, r, r * 0.9], k * 1.4)
    s.ell((wc * 0.6, (H + ch) / 2, zs), (wc * 0.45, (H - ch) * 0.42, L * 0.17), k)
    s.chain(*zip(*q["neck"]), k * 1.3, 1)
    s.chain(*zip(*q["head"]), q.get("khead", H * 0.035), 1)
    for c, rr in q.get("lumps", []):
        s.ell(c, rr, q.get("khead", H * 0.035), 1)
    fx, hx = q["fx"], q["hx"]
    t = q["leg"]  # cannon radius; everything else follows
    ky, hy = q["knee"], q["hock"]
    m = q.get("muscle", 1.0)
    s.chain([(fx, ch + (H - ch) * 0.35, zs), (fx, ch * 1.0, zs - 0.03 * L), (fx * 0.95, ky, zs + 0.01 * L), (fx * 0.92, ky * 0.3, zs), (fx * 0.92, t * 1.0, zs + t * 0.8)],
            [(t * 3.4 * m, 0.75), (t * 2.1 * m, 0.9), t * 1.4, t, t * 1.35], k, 3)
    s.chain([(hx, be + (R - be) * 0.45, zh + 0.03 * L), (hx * 1.08, be * 1.02, zh + 0.09 * L), (hx, hy * 1.12, zh - 0.10 * L), (hx * 0.95, hy * 0.92, zh - 0.115 * L), (hx * 0.92, hy * 0.28, zh - 0.05 * L), (hx * 0.92, t, zh - 0.05 * L + t * 0.8)],
            [(t * 5.0 * m, 0.7), (t * 3.4 * m, 0.7), (t * 1.6, 0.85), (t * 1.4, 0.9), t, t * 1.35], k, 5)
    return s


def quad_piv(q, ear_base):
    H, R, ch, be, zs, zh = (q[k] for k in ("withers", "rump", "chest", "belly", "zs", "zh"))
    L = zs - zh
    p = dict(
        neck=list(q["neck"][0][0]), poll=list(q["head"][0][0]), muzzle=list(q["head"][-1][0]), ear=list(ear_base),
        tail=[0, R - H * 0.05, zh - 0.2 * L],
        fhip=[q["fx"], ch + (H - ch) * 0.35, zs], fknee=[q["fx"], q["knee"], zs],
        bhip=[q["hx"], be + (R - be) * 0.45, zh], bknee=[q["hx"], q["hock"], zh - 0.11 * L],
    )
    p["height"] = H
    p["graze"] = solve_graze(p, q.get("pitch", 72.0), q.get("ground", 0.02))
    return p


def quad_rig(p):
    f, h = p["fhip"][1], p["bhip"][1]
    fk, bk = p["fknee"][1], p["bknee"][1]
    return {0: lambda P: 0, 1: neck_w(p["neck"], p["poll"], p["height"] * 0.07),
            3: leg_w(f, fk, (f - fk) * 0.65, fk * 0.2), 5: leg_w(h, bk, (h - bk) * 0.7, bk * 0.2)}


def horse():
    q = dict(withers=1.53, rump=1.54, back=1.44, chest=0.80, belly=0.88, zs=0.50, zh=-0.62, w=(0.26, 0.30, 0.285),
             neck=[((0, 1.18, 0.56), (0.29, 0.62)), ((0, 1.50, 0.86), (0.20, 0.55)), ((0, 1.76, 1.08), (0.125, 0.6))],
             head=[((0, 1.80, 1.15), (0.105, 0.85)), ((0, 1.70, 1.29), (0.115, 0.75)), ((0, 1.53, 1.44), (0.075, 0.85)), ((0, 1.41, 1.53), (0.066, 0.95))],
             fx=0.155, hx=0.16, leg=0.041, knee=0.48, hock=0.56, muscle=1.12, pitch=66)
    p = quad_piv(q, (0.055, 1.90, 1.12))
    s = quadruped(q)
    s.chain([(0.02, 1.68, 1.12), (0.015, 1.50, 1.33)], [0.10, 0.045], 0.05, 1)
    for sg in (3, 5):  # feathered fetlocks
        z = 0.49 if sg == 3 else -0.67
        s.ell((0.145, 0.10, z), (0.062, 0.08, 0.066), 0.04, sg)
    m = body(s, 1000, 0.022, rig=quad_rig(p))
    hoof = lambda P: 0.065 - P[:, 1]
    blaze = lambda P: np.where((P[:, 2] > 1.2) & (P[:, 1] > 1.42), 0.022 + 0.012 * smoothstep(1.55, 1.8, P[:, 1]) - np.abs(P[:, 0]), -0.05)

    def col(P, N, s):
        c = mix(C(0x7A4224), C(0x5E301A), 0.5 + 0.5 * noise(P, 5, 0.8))
        c = mix(c, C(0x9A6238), 0.5 * smoothstep(0.4, 1, N[:, 1]))
        c = mix(c, C(0xD8C3A0), smoothstep(0.30, 0.12, P[:, 1]))
        c = mix(c, C(0x4A3228), smoothstep(1.44, 1.56, P[:, 2]) * 0.8)
        c = np.where(s[:, 1:2], C(0xF0E8DC), c)
        return np.where(s[:, :1], C(0x3A3029), c)

    m = paint_body(m, col, [hoof, blaze])
    flax = C(0xD0B083)
    nw = neck_w(p["neck"], p["poll"], 0.1)
    # mane: a wavy sheet falling to the left, tail: thick hair
    def mane(u, v):
        t = u
        crest = np.column_stack([np.zeros(len(t)), 1.565 + 0.40 * t - 0.035 * (t - 0.5) ** 2 * 4, 0.42 + 0.66 * t])
        wave = 0.03 * np.sin(t * 19) * v
        return crest + np.column_stack([0.02 + 0.13 * np.sqrt(v), 0.02 - 0.24 * v + wave, -0.05 * v + wave])
    mn = both(grid(mane, 7, 2, flax).double())
    mn.rig(1, nw)
    mn.shade(lambda P, N: 0.8 + 0.2 * np.sin(P[:, 2] * 60))
    lock = tube([(0, 1.93, 1.09), (0.01, 1.88, 1.21), (0.02, 1.74, 1.31)], [0.03, 0.035, 0.0], 5, False, flax, 1, 2.0)
    tl = tube([(0, 1.44, -0.86), (0, 1.43, -0.94), (0, 1.22, -1.02), (0, 0.90, -1.00), (0, 0.62, -0.96), (0, 0.40, -0.97)],
              [0.04, 0.05, 0.075, 0.085, 0.06, 0.0], 6, False, flax, 2, [0, 0.05, 0.3, 0.6, 0.85, 1.0])
    tl.shade(lambda P, N: 0.75 + 0.25 * smoothstep(0.4, 1.3, P[:, 1]))
    parts = [m, mn, lock, tl, both(ear((0.05, 1.885, 1.13), (0.075, 2.03, 1.15), 0.075, C(0x7A4224), C(0x3E2418), facing=(0.35, 0, 1)))]
    parts.append(both(eye((0.081, 1.745, 1.27), (0.018, 0.022, 0.026))))
    return merge(*parts), p


def calf():
    q = dict(withers=0.88, rump=0.90, back=0.86, chest=0.47, belly=0.50, zs=0.30, zh=-0.36, w=(0.15, 0.175, 0.16),
             neck=[((0, 0.72, 0.33), (0.15, 0.65)), ((0, 0.87, 0.52), (0.105, 0.7)), ((0, 0.98, 0.66), (0.08, 0.8))],
             head=[((0, 1.02, 0.72), (0.08, 1.0)), ((0, 0.965, 0.82), (0.077, 0.95)), ((0, 0.875, 0.93), (0.052, 1.0)), ((0, 0.845, 0.965), (0.048, 1.15))],
             fx=0.095, hx=0.10, leg=0.027, knee=0.29, hock=0.35, pitch=68)
    p = quad_piv(q, (0.065, 1.03, 0.70))
    m = body(quadruped(q), 720, 0.016, rig=quad_rig(p))
    nose = lambda P: 0.055 - np.linalg.norm((P - np.array([0, 0.835, 1.0])) * [0.8, 0.9, 1], axis=1)
    hoof = lambda P: 0.045 - P[:, 1]

    def col(P, N, s):
        c = mix(C(0xA08463), C(0x86694C), 0.5 + 0.5 * noise(P, 9, 0.5))
        c = mix(c, C(0xC7B08E), 0.6 * smoothstep(0.60, 0.46, P[:, 1]))
        ring = np.linalg.norm(P - np.array([0, 0.84, 0.98]), axis=1)
        c = mix(c, C(0xE8DCC8), smoothstep(0.13, 0.06, ring))
        return np.where(s.any(1)[:, None], C(0x2A2320), c)

    m = paint_body(m, col, [nose, hoof])
    tl = tube([(0, 0.86, -0.49), (0, 0.84, -0.525), (0, 0.66, -0.54), (0, 0.50, -0.53), (0, 0.36, -0.535)], [0.02, 0.02, 0.013, 0.02, 0.0], 5, False, C(0x7A6046), 2, [0, 0.05, 0.4, 0.75, 1])
    return merge(m, tl, both(ear((0.062, 1.045, 0.70), (0.225, 1.03, 0.67), 0.10, C(0x7A6046), C(0xD8BFA6))), both(eye((0.069, 0.99, 0.815), (0.015, 0.018, 0.021)))), p


def sheep():
    q = dict(withers=0.70, rump=0.71, back=0.71, chest=0.30, belly=0.32, zs=0.23, zh=-0.27, w=(0.17, 0.21, 0.185),
             neck=[((0, 0.58, 0.24), (0.16, 0.8)), ((0, 0.70, 0.40), (0.115, 0.85)), ((0, 0.76, 0.46), (0.085, 0.9))],
             head=[((0, 0.80, 0.50), (0.066, 0.9)), ((0, 0.765, 0.58), (0.060, 0.85)), ((0, 0.685, 0.67), (0.038, 0.95))],
             fx=0.09, hx=0.095, leg=0.021, knee=0.21, hock=0.25, muscle=0.8, pitch=66)
    p = quad_piv(q, (0.055, 0.80, 0.485))
    s = quadruped(q)
    s.ell((0, 0.52, -0.02), (0.235, 0.235, 0.43), 0.05)
    s.ell((0, 0.835, 0.475), (0.06, 0.035, 0.05), 0.03, 1)  # topknot
    base = s.__call__

    class Wool(Sdf):
        def __call__(self, P, groups=False):
            r = base(P, groups)
            d = r[0] if groups else r
            A = np.abs(P[:, 0])
            wool = smoothstep(0.24, 0.32, P[:, 1]) * smoothstep(0.52, 0.42, P[:, 2] + 0.35 * np.maximum(0.6 - P[:, 1], 0))
            d = d - wool * 0.0075 * (np.sin(A * 44) + np.sin(P[:, 1] * 47 + 1) + np.sin(P[:, 2] * 41 + 6 * A))
            return (d, r[1]) if groups else d

    w = Wool()
    w.prims, w.lo, w.hi, w.floor = s.prims, s.lo - 0.03, s.hi + 0.03, 0.0
    m = body(w, 980, 0.013, rig=quad_rig(p), ao_r=0.07, ao=0.7)
    face = lambda P: P[:, 2] - 0.505 + 0.4 * (P[:, 1] - 0.76)
    legs = lambda P: 0.26 - P[:, 1]

    def col(P, N, s):
        c = mix(C(0xEDE3CF), C(0xCDBFA4), 0.5 + 0.5 * noise(P, 2, 0.3))
        c = c * (0.72 + 0.28 * smoothstep(0.25, 0.55, P[:, 1]))[:, None]
        skin = mix(C(0x4A4038), C(0x2C2623), smoothstep(0.1, 0.0, P[:, 1]) + smoothstep(0.62, 0.7, P[:, 2]))
        return np.where(s.any(1)[:, None], skin, c)

    m = paint_body(m, col, [face, legs])
    tl = tube([(0, 0.66, -0.42), (0, 0.63, -0.46), (0, 0.50, -0.47), (0, 0.40, -0.455)], [0.03, 0.04, 0.035, 0.0], 5, False, C(0xD8CCB4), 2, [0, 0.1, 0.5, 1])
    return merge(m, tl, both(ear((0.05, 0.80, 0.50), (0.165, 0.775, 0.49), 0.062, C(0x4A4038), C(0x7A6558))), both(eye((0.05, 0.775, 0.575), (0.010, 0.013, 0.014), col=0x050403))), p


def goat():
    q = dict(withers=0.74, rump=0.76, back=0.72, chest=0.40, belly=0.36, zs=0.25, zh=-0.29, w=(0.115, 0.165, 0.125),
             neck=[((0, 0.62, 0.27), (0.12, 0.6)), ((0, 0.80, 0.42), (0.078, 0.65)), ((0, 0.92, 0.51), (0.062, 0.75))],
             head=[((0, 0.96, 0.55), (0.062, 0.85)), ((0, 0.92, 0.64), (0.054, 0.85)), ((0, 0.845, 0.74), (0.036, 0.95))],
             fx=0.075, hx=0.08, leg=0.019, knee=0.24, hock=0.29, pitch=66)
    p = quad_piv(q, (0.05, 0.965, 0.535))
    m = body(quadruped(q), 700, 0.013, rig=quad_rig(p), ao_r=0.08)
    stripe = lambda P: np.where(P[:, 2] < 0.42, 0.030 - np.abs(P[:, 0]) - 5 * np.maximum(0.66 - P[:, 1], 0), -0.05)
    legs = lambda P: 0.23 + 0.05 * np.sin(P[:, 2] * 9) - P[:, 1]

    def col(P, N, s):
        c = mix(C(0x9A6238), C(0x7C4A2A), 0.5 + 0.5 * noise(P, 6, 0.4))
        c = mix(c, C(0xB98A5C), 0.5 * smoothstep(0.45, 0.34, P[:, 1]) * (P[:, 1] > 0.25))
        face = smoothstep(0.55, 0.62, P[:, 2]) * smoothstep(0.030, 0.018, np.abs(P[:, 0]))
        c = mix(c, C(0x2A1E17), np.maximum(face, smoothstep(0.72, 0.75, P[:, 2])) * 0.9)
        return np.where(s.any(1)[:, None], C(0x241B16), c)

    m = paint_body(m, col, [stripe, legs])
    hr = tube([(0.028, 1.005, 0.545), (0.040, 1.09, 0.52), (0.062, 1.17, 0.45), (0.088, 1.20, 0.35), (0.11, 1.17, 0.27)], [(0.021, 0.015), (0.02, 0.013), (0.016, 0.011), (0.011, 0.008), 0.0], 5, False, C(0x6B5D4C), 1, 2.0)
    beard = tube([(0, 0.845, 0.68), (0, 0.79, 0.675), (0, 0.70, 0.66)], [0.018, 0.022, 0.0], 4, False, C(0x2A1E17), 1, 2.0)
    tl = tube([(0, 0.725, -0.40), (0, 0.76, -0.45), (0, 0.83, -0.47)], [0.02, 0.026, 0.0], 5, False, C(0x3A281D), 2, [0, 0.4, 1])
    return merge(m, both(hr), beard, tl, both(ear((0.048, 0.965, 0.535), (0.165, 0.985, 0.55), 0.055, C(0x7C4A2A), C(0xC9A58A))), both(eye((0.046, 0.935, 0.632), (0.010, 0.012, 0.014)))), p


def deer():
    q = dict(withers=0.70, rump=0.75, back=0.70, chest=0.42, belly=0.45, zs=0.24, zh=-0.29, w=(0.095, 0.115, 0.115),
             neck=[((0, 0.62, 0.26), (0.115, 0.6)), ((0, 0.82, 0.37), (0.062, 0.75)), ((0, 0.97, 0.44), (0.05, 0.85))],
             head=[((0, 1.02, 0.47), (0.056, 0.9)), ((0, 0.99, 0.55), (0.050, 0.88)), ((0, 0.93, 0.645), (0.027, 1.0))],
             fx=0.062, hx=0.068, leg=0.014, knee=0.26, hock=0.33, pitch=64, muscle=1.15)
    p = quad_piv(q, (0.04, 1.055, 0.455))
    m = body(quadruped(q), 700, 0.0115, rig=quad_rig(p), ao_r=0.07)
    rump = lambda P: 0.085 - np.linalg.norm((P - np.array([0, 0.65, -0.455])) * [1, 0.8, 0.7], axis=1)

    def col(P, N, s):
        c = mix(C(0x9A5C34), C(0x7E4727), 0.5 + 0.5 * noise(P, 8, 0.4))
        c = mix(c, C(0xC7A27A), 0.75 * smoothstep(0.0, -0.8, N[:, 1]) * (P[:, 1] > 0.38))
        c = mix(c, C(0xC7A27A), 0.6 * smoothstep(0.30, 0.1, P[:, 1]))
        c = mix(c, C(0x6A5342), smoothstep(0.54, 0.6, P[:, 2]) * (P[:, 1] > 0.9) * 0.7)
        c = mix(c, C(0x17120F), smoothstep(0.645, 0.665, P[:, 2]))
        c = mix(c, C(0x17120F), smoothstep(0.03, 0.02, P[:, 1]))
        return np.where(s[:, :1], C(0xF2EADC), c)

    m = paint_body(m, col, [rump])
    an = [tube([(0.022, 1.065, 0.465), (0.040, 1.15, 0.45), (0.055, 1.24, 0.465)], [0.011, 0.009, 0.0], 4, False, C(0x5A4636), 1, 2.0),
          tube([(0.038, 1.14, 0.452), (0.045, 1.17, 0.50)], [0.008, 0.0], 4, False, C(0x8A7660), 1, 2.0)]
    return merge(m, *(both(a) for a in an), both(ear((0.038, 1.06, 0.45), (0.115, 1.165, 0.43), 0.07, C(0x7E4727), C(0xD9C3A8), facing=(0.3, 0, 1))), both(eye((0.046, 1.005, 0.545), (0.011, 0.014, 0.016)))), p


def fox():
    q = dict(withers=0.38, rump=0.38, back=0.37, chest=0.21, belly=0.235, zs=0.17, zh=-0.20, w=(0.066, 0.064, 0.066),
             neck=[((0, 0.33, 0.18), (0.075, 0.85)), ((0, 0.40, 0.27), (0.062, 0.9)), ((0, 0.43, 0.31), (0.055, 0.95))],
             head=[((0, 0.45, 0.335), (0.052, 1.15)), ((0, 0.43, 0.39), (0.038, 1.1)), ((0, 0.405, 0.475), (0.015, 1.1))],
             fx=0.040, hx=0.042, leg=0.0125, knee=0.13, hock=0.15, pitch=58)
    p = quad_piv(q, (0.032, 0.49, 0.32))
    m = body(quadruped(q), 430, 0.008, rig=quad_rig(p), ao_r=0.04)

    def col(P, N, s):
        c = mix(C(0xB4581F), C(0x8E4419), 0.5 + 0.5 * noise(P, 8, 0.3))
        c = mix(c, C(0xF0E6D8), smoothstep(0.15, -0.35, N[:, 1]) * smoothstep(0.20, 0.27, P[:, 1]) * smoothstep(0.1, 0.2, P[:, 2]))
        c = mix(c, C(0x1E1613), smoothstep(0.19, 0.13, P[:, 1]))
        return mix(c, C(0x120D0B), smoothstep(0.468, 0.48, P[:, 2]))

    m = paint_body(m, col)
    tl = tube([(0, 0.355, -0.27), (0, 0.34, -0.32), (0, 0.27, -0.42), (0, 0.22, -0.54), (0, 0.225, -0.63), (0, 0.24, -0.71)], [0.02, 0.028, 0.05, 0.058, 0.042, 0.0], 6, False, None, 2, [0, 0.1, 0.35, 0.65, 0.85, 1.0])
    tl.C = mix(C(0xA9531F), C(0xF4ECE0), smoothstep(-0.57, -0.64, tl.P[:, 2]))
    return merge(m, tl, both(ear((0.032, 0.485, 0.325), (0.052, 0.565, 0.325), 0.055, C(0x2A1B14), C(0xE0CDB8), facing=(0.25, 0, 1))), both(eye((0.036, 0.448, 0.385), (0.007, 0.008, 0.009)))), p


def cat():
    q = dict(withers=0.255, rump=0.265, back=0.25, chest=0.145, belly=0.145, zs=0.12, zh=-0.14, w=(0.050, 0.055, 0.052),
             neck=[((0, 0.225, 0.13), (0.052, 0.9)), ((0, 0.265, 0.18), (0.042, 0.95)), ((0, 0.28, 0.20), (0.04, 1))],
             head=[((0, 0.30, 0.215), (0.046, 1.08)), ((0, 0.292, 0.235), (0.043, 1.0)), ((0, 0.277, 0.268), (0.021, 1.2))],
             fx=0.032, hx=0.034, leg=0.0115, knee=0.085, hock=0.095, pitch=58)
    p = quad_piv(q, (0.026, 0.34, 0.21))
    m = body(quadruped(q), 400, 0.0065, rig=quad_rig(p), ao_r=0.03)

    def col(P, N, s):
        st = np.sin(P[:, 2] * 105 + 2.5 * np.sin(P[:, 1] * 20)) * smoothstep(0.12, 0.2, P[:, 1])
        c = mix(C(0xC08A52), C(0x8A5426), smoothstep(-0.2, 0.5, st))
        c = mix(c, C(0xF4EEE4), smoothstep(-0.1, -0.6, N[:, 1]) * (P[:, 2] > 0.05) + smoothstep(0.06, 0.03, P[:, 1]) + smoothstep(0.262, 0.275, P[:, 2]) * smoothstep(0.30, 0.285, P[:, 1]))
        return c

    m = paint_body(m, col)
    tl = tube([(0, 0.245, -0.195), (0, 0.27, -0.235), (0, 0.35, -0.255), (0, 0.43, -0.245), (0, 0.475, -0.215)], [0.014, 0.016, 0.0155, 0.014, 0.0], 5, False, C(0xB07A44), 2, [0, 0.1, 0.45, 0.8, 1])
    return merge(m, tl, both(ear((0.027, 0.335, 0.213), (0.038, 0.383, 0.215), 0.036, C(0xA9713C), C(0xD8A890), facing=(0.2, 0, 1))), both(eye((0.021, 0.307, 0.268), (0.008, 0.009, 0.007), col=0x1C2408))), p


def dog():
    q = dict(withers=0.66, rump=0.65, back=0.63, chest=0.33, belly=0.36, zs=0.24, zh=-0.27, w=(0.125, 0.13, 0.125),
             neck=[((0, 0.56, 0.26), (0.145, 0.8)), ((0, 0.69, 0.38), (0.105, 0.9)), ((0, 0.75, 0.43), (0.09, 0.95))],
             head=[((0, 0.80, 0.46), (0.088, 1.05)), ((0, 0.775, 0.53), (0.078, 1.0)), ((0, 0.725, 0.66), (0.044, 1.05))],
             fx=0.082, hx=0.085, leg=0.029, knee=0.22, hock=0.24, pitch=55)
    p = quad_piv(q, (0.075, 0.84, 0.46))
    m = body(quadruped(q), 640, 0.0125, rig=quad_rig(p), ao_r=0.08)
    chest = lambda P: np.where(P[:, 2] > 0.2, 0.085 - np.abs(P[:, 0]) - 1.2 * np.maximum(P[:, 1] - 0.62, 0) - 2 * np.maximum(0.38 - P[:, 1], 0) + 0.4 * np.minimum(P[:, 2] - 0.33, 0), -0.05)
    blaze = lambda P: np.where((P[:, 2] > 0.47) & (P[:, 1] > 0.68), 0.016 + 0.05 * smoothstep(0.58, 0.68, P[:, 2]) - np.abs(P[:, 0]), -0.05)
    tan = lambda P: 0.27 - P[:, 1]
    paw = lambda P: 0.075 - P[:, 1]

    def col(P, N, s):
        c = mix(C(0x1C1918), C(0x2A2522), 0.5 + 0.5 * noise(P, 8, 0.4))
        cheek = smoothstep(0.055, 0.02, np.linalg.norm(np.abs(P) * [1, 1, 1] - [0.075, 0.74, 0.55], axis=1))
        c = mix(c, C(0x9A5424), cheek)
        c = np.where(s[:, 2:3], C(0x9A5424), c)
        c = np.where(s[:, 0:1] | s[:, 1:2] | s[:, 3:4], C(0xF4EFE6), c)
        return mix(c, C(0x0E0C0B), smoothstep(0.685, 0.70, P[:, 2]) * smoothstep(0.715, 0.74, P[:, 1]))

    m = paint_body(m, col, [chest, blaze, tan, paw])
    tl = tube([(0, 0.60, -0.37), (0, 0.61, -0.43), (0, 0.60, -0.53), (0, 0.65, -0.63), (0, 0.72, -0.68)], [0.03, 0.04, 0.052, 0.045, 0.0], 6, False, None, 2, [0, 0.1, 0.4, 0.8, 1])
    tl.C = mix(C(0x1C1918), C(0xF4EFE6), smoothstep(-0.6, -0.66, tl.P[:, 2]))
    fl = ear((0.070, 0.855, 0.45), (0.125, 0.70, 0.475), 0.10, C(0x171413), C(0x2A2320), facing=(-0.8, -0.2, 0.2))
    return merge(m, tl, both(fl), both(eye((0.052, 0.805, 0.578), (0.011, 0.012, 0.012), col=0x120805))), p


def marmot():
    """Sentry pose: upright on its haunches."""
    s = Sdf()
    s.floor = 0.0
    s.ell((0, 0.15, -0.02), (0.105, 0.15, 0.10), 0.05)
    s.ell((0, 0.27, 0.0), (0.082, 0.13, 0.075), 0.05)
    s.chain([(0, 0.36, 0.0), (0, 0.42, 0.012)], [0.062, 0.055], 0.04, 1)
    s.chain([(0, 0.45, 0.015), (0, 0.445, 0.05), (0, 0.43, 0.085)], [(0.052, 1.05), (0.045, 1.05), (0.028, 1.2)], 0.02, 1)
    s.chain([(0.065, 0.33, 0.03), (0.075, 0.25, 0.075), (0.045, 0.235, 0.11)], [0.027, 0.02, 0.014], 0.02, 3)
    s.ell((0.075, 0.075, 0.03), (0.045, 0.07, 0.08), 0.03, 5)
    s.chain([(0.07, 0.018, 0.03), (0.07, 0.016, 0.12)], [0.02, 0.017], 0.02, 5)
    p = dict(neck=[0, 0.34, 0], poll=[0, 0.44, 0.015], ear=[0.045, 0.485, 0.0], tail=[0, 0.05, -0.09], fhip=[0.065, 0.33, 0.03], fknee=[0.075, 0.25, 0.075],
             bhip=[0.07, 0.1, 0], bknee=[0.07, 0.04, 0.0], height=0.5, graze=[0.5, 0.2])
    m = body(s, 420, 0.0085, rig={0: lambda P: 0, 1: neck_w(p["neck"], p["poll"], 0.04), 3: lambda P: smoothstep(0.34, 0.26, P[:, 1]), 5: lambda P: 0}, ao_r=0.05)

    def col(P, N, s):
        c = mix(C(0x9A7A50), C(0x6E5436), 0.5 + 0.5 * noise(P, 8, 0.15))
        c = mix(c, C(0x4A3C30), smoothstep(0.44, 0.47, P[:, 1]))
        c = mix(c, C(0xC4A87E), smoothstep(0.3, 0.8, N[:, 2]) * smoothstep(0.40, 0.34, P[:, 1]))
        c = mix(c, C(0xD8CBB4), smoothstep(0.085, 0.10, P[:, 2]) * (P[:, 1] > 0.4))
        c = mix(c, C(0x1A1412), smoothstep(0.107, 0.113, P[:, 2]) * (P[:, 1] > 0.4))
        return c

    m = paint_body(m, col)
    tl = tube([(0, 0.05, -0.10), (0, 0.035, -0.17), (0, 0.04, -0.25), (0, 0.05, -0.30)], [0.025, 0.032, 0.027, 0.0], 5, False, C(0x3A2E25), 2, [0, 0.3, 0.8, 1])
    return merge(m, tl, both(ear((0.043, 0.48, 0.0), (0.058, 0.512, 0.0), 0.034, C(0x5E4833), C(0x8E745A), facing=(0.3, 0, 1))), both(eye((0.043, 0.462, 0.055), (0.008, 0.009, 0.009)))), p


# ---- birds ----


def wing(stations, col, wrist, camber=0.05, tip_notch=0.0):
    """Left wing from (x, y, z leading, z trailing) stations; 2 chord segments, both sides. Folds away when not flying."""
    S = np.array(stations, float)
    n = len(S)
    x0, x1 = S[0, 0], S[-1, 0]
    P, cf = [], []
    for x, y, zl, zt in S:
        c = zl - zt
        for f in (0.0, 0.35, 1.0):
            P.append((x, y + camber * c * (1 - (2 * f - 0.7) ** 2), zl - f * c))
            cf.append((f, (x - x0) / (x1 - x0)))
    F = []
    for i in range(n - 1):
        for j in range(2):
            a, b = i * 3 + j, (i + 1) * 3 + j
            F += [(a, b, b + 1), (a, b + 1, a + 1)]
    m = Mesh(P, F)
    if m.N[:, 1].sum() < 0:
        m.F = m.F[:, ::-1]
        m.N = -m.N
    P, cf = m.P, np.array(cf)
    m.C = np.array(col(cf[:, 0], cf[:, 1], True), float)
    k = len(P)
    m.double()
    m.C[k:] = np.array(col(cf[:, 0], cf[:, 1], False), float)
    m.part[:] = 3
    span = x1 - x0
    m.w = np.clip((m.P[:, 0] - x0) / (0.12 * span), 0, 1) + smoothstep(wrist - 0.15, wrist + 0.2, (m.P[:, 0] - x0) / span)
    return both(m, {3: 4})


def fan(z0, z1, w0, w1, y, col, fork=0.0, dy=0.0):
    """Tail feathers, both sides."""
    P = [(-w0, y, z0), (w0, y, z0), (-w1, y + dy, z1 - fork), (-w1 * 0.35, y + dy * 0.8, z1), (w1 * 0.35, y + dy * 0.8, z1), (w1, y + dy, z1 - fork)]
    F = [(0, 2, 3), (0, 3, 4), (0, 4, 1), (1, 4, 5)]
    m = Mesh(P, F)
    if m.N[:, 1].sum() < 0:
        m.F, m.N = m.F[:, ::-1], -m.N
    m.C[:] = col
    return m.double().rig(2, lambda P: np.clip((P[:, 2] - z0) / (z1 - z0), 0, 1))


def flyer(length, sdf, tris, res, col, wst, wcol, wrist, tail, piv, legs=None, extra=(), ao=0.3):
    p = dict(neck=[0, 0, length * 0.25], poll=[0, 0, length * 0.35], tail=[0, 0, -length * 0.3],
             fhip=[wst[0][0], wst[0][1], (wst[0][2] + wst[0][3]) / 2], height=length)
    p["fknee"] = [wst[0][0] + (wst[-1][0] - wst[0][0]) * wrist, wst[0][1], 0]
    p.update(piv)
    m = body(sdf, tris, res, rig={0: lambda P: 0, 1: neck_w(p["neck"], p["poll"], length * 0.1)} if len({q[2] for q in sdf.prims}) > 1 else None, ao=ao, ao_r=length * 0.08)
    m = paint_body(m, col)
    parts = [m, tail, *extra]
    if wst:
        parts.append(wing(wst, wcol, wrist))
    return merge(*parts), p


def lerp3(a, b, t):
    return mix(np.array(a), np.array(b), np.clip(t, 0, 1))


def buzzard():
    s = Sdf()
    s.chain([(0, 0, 0.20), (0, -0.01, 0.08), (0, 0, -0.10), (0, 0.005, -0.20)], [0.042, 0.068, 0.058, 0.03], 0.02)
    s.ell((0, 0.012, 0.225), (0.036, 0.036, 0.042), 0.02)
    st = [(0.03, 0.03, 0.12, -0.10), (0.22, 0.045, 0.165, -0.12), (0.40, 0.05, 0.15, -0.11), (0.54, 0.05, 0.09, -0.085), (0.66, 0.055, -0.02, -0.07)]
    dk, md, lt = C(0x3E2E22), C(0x6A4F38), C(0xCDBDA2)

    def wc(f, u, top):
        if top:
            return lerp3(md, dk, f * 0.8 + 0.3 * u)
        c = lerp3(md, lt, smoothstep(0.2, 0.5, f))
        return lerp3(c, C(0x241B15), smoothstep(0.75, 0.95, u) + smoothstep(0.93, 1, f) * 0.7)

    def col(P, N, s):
        return mix(C(0x4E3A2A), C(0xB8A487), smoothstep(0.2, -0.6, N[:, 1]) * (0.5 + 0.5 * np.sin(P[:, 2] * 70)))

    beak = tube([(0, 0.012, 0.255), (0, 0.004, 0.285), (0, -0.012, 0.295)], [0.014, 0.01, 0.0], 4, False, C(0x2A2622))
    m, p = flyer(0.52, s, 80, 0.012, col, st, wc, 0.5, fan(-0.17, -0.33, 0.028, 0.10, 0.005, C(0x7A6248), 0.02), {}, extra=[beak])
    # splayed primaries
    f = []
    for i, (z, l) in enumerate([(0.05, 0.13), (0.015, 0.15), (-0.02, 0.14), (-0.05, 0.10)]):
        a = np.array([0.58 + 0.025 * i, 0.055, z])
        b = a + np.array([l, 0.02, -0.02 - 0.022 * i])
        f.append(Mesh([a + [0, 0, 0.018], a - [0, 0, 0.018], b], [(0, 2, 1)], C=C(0x241B15)).double())
    f = merge(*f)
    if f.N[0, 1] < 0:
        pass
    f.rig(3, 2.0)
    return merge(m, both(f, {3: 4})), p


def crow():
    s = Sdf()
    s.floor = None
    s.chain([(0, 0.215, 0.09), (0, 0.18, 0.02), (0, 0.155, -0.08), (0, 0.15, -0.14)], [0.045, 0.062, 0.05, 0.028], 0.02)
    s.ell((0, 0.262, 0.125), (0.034, 0.034, 0.04), 0.03, 1)
    blk = C(0x232329)
    st = [(0.03, 0.20, 0.09, -0.08), (0.17, 0.205, 0.12, -0.08), (0.30, 0.205, 0.10, -0.075), (0.43, 0.205, 0.0, -0.06)]
    beak = tube([(0, 0.262, 0.155), (0, 0.255, 0.215)], [0.013, 0.0], 4, False, C(0x202020), 1, 2.0)
    lg = both(tube([(0.022, 0.14, -0.01), (0.025, 0.06, 0.0), (0.025, 0.012, 0.0), (0.025, 0.006, 0.045)], [0.012, 0.006, 0.006, 0.004], 4, False, C(0x1C1C1C), 5, [0, 0.6, 1, 1]), {5: 6})
    m, p = flyer(0.42, s, 90, 0.01, lambda P, N, s: mix(blk, C(0x34364A), 0.6 * smoothstep(0.3, 1, N[:, 1])), st, lambda f, u, t: lerp3(blk, C(0x2A2B36), f), 0.45,
                 fan(-0.12, -0.25, 0.02, 0.055, 0.15, blk, dy=-0.02), dict(neck=[0, 0.21, 0.06], poll=[0, 0.25, 0.11], tail=[0, 0.15, -0.12], bhip=[0.022, 0.14, -0.01], bknee=[0.025, 0.06, 0], height=0.3, graze=[1.0, 0.9]), extra=[beak, lg])
    return m, p


def swallow():
    s = Sdf()
    s.chain([(0, 0.004, 0.075), (0, 0, 0.03), (0, 0, -0.04), (0, 0.003, -0.075)], [0.02, 0.026, 0.02, 0.01], 0.01)
    st = [(0.012, 0.012, 0.045, -0.02), (0.07, 0.016, 0.062, -0.018), (0.14, 0.016, 0.03, -0.018), (0.215, 0.014, -0.065, -0.075)]
    bl = C(0x1B2440)
    tail = []
    for sg in (1, -1):
        t = Mesh([(sg * 0.002, 0.003, -0.065), (sg * 0.014, 0.003, -0.06), (sg * 0.03, 0.003, -0.185)], [(0, 1, 2)], C=bl)
        if t.N[0, 1] < 0:
            t.F, t.N = t.F[:, ::-1], -t.N
        tail.append(t.double().rig(2, 0.0))
    beak = tube([(0, 0.003, 0.092), (0, 0, 0.105)], [0.006, 0.0], 3, False, C(0x151515))
    return flyer(0.2, s, 60, 0.005, lambda P, N, s: np.where((N[:, 1:2] < -0.1), C(0xF1E8DA), bl) * np.where((P[:, 2:3] > 0.066) & (N[:, 1:2] < 0.2), [0.9, 0.3, 0.15], 1),
                 st, lambda f, u, t: lerp3(bl, C(0x3A3F55), f), 0.45, merge(*tail), {}, extra=[beak])


def stork():
    s = Sdf()
    s.chain([(0, 0.72, 0.16), (0, 0.66, 0.04), (0, 0.63, -0.12), (0, 0.60, -0.24)], [0.085, 0.118, 0.10, 0.045], 0.05)
    s.chain([(0, 0.74, 0.17), (0, 0.84, 0.245), (0, 0.94, 0.235), (0, 1.02, 0.25)], [0.062, 0.040, 0.033, 0.036], 0.05, 1)
    s.ell((0, 1.045, 0.275), (0.040, 0.040, 0.055), 0.02, 1)
    red, wh, bk = C(0xC8331E), C(0xF4F0E8), C(0x1A1A1E)
    st = [(0.05, 0.71, 0.17, -0.12), (0.34, 0.74, 0.24, -0.12), (0.64, 0.75, 0.20, -0.12), (0.88, 0.75, 0.10, -0.10), (1.05, 0.755, -0.04, -0.10)]
    beak = tube([(0, 1.04, 0.315), (0, 1.015, 0.42), (0, 0.99, 0.51)], [0.019, 0.012, 0.0], 5, False, red, 1, 2.0)
    lg = both(tube([(0.04, 0.60, -0.02), (0.042, 0.33, -0.015), (0.042, 0.012, 0.0), (0.045, 0.008, 0.085)], [0.024, 0.0125, 0.011, 0.007], 5, False, red, 5, [0, 0.6, 1, 1]), {5: 6})
    ey = both(eye((0.036, 1.055, 0.285), (0.008, 0.009, 0.012)))

    def col(P, N, s):
        back = smoothstep(0.02, -0.06, P[:, 2]) * smoothstep(0.60, 0.65, P[:, 1] - 0.25 * P[:, 2] - 0.03)
        return mix(wh, bk, np.maximum(back, smoothstep(-0.2, -0.26, P[:, 2])))

    p = dict(neck=[0, 0.76, 0.17], poll=[0, 1.02, 0.25], tail=[0, 0.6, -0.22], bhip=[0.04, 0.60, -0.02], bknee=[0.042, 0.33, 0], height=1.0, muzzle=[0, 0.99, 0.51])
    p["graze"] = [1.75, -0.15]
    m, p2 = flyer(1.0, s, 190, 0.017, col, st, lambda f, u, t: np.where((smoothstep(0.42, 0.55, f + 0.35 * u) > 0.5)[:, None], bk, wh), 0.45, fan(-0.22, -0.33, 0.03, 0.06, 0.60, wh), p, extra=[beak, lg, ey])
    return m, p2


def chicken():
    s = Sdf()
    s.chain([(0, 0.24, 0.07), (0, 0.20, 0.0), (0, 0.24, -0.09)], [0.072, 0.092, 0.05], 0.04)
    s.chain([(0, 0.27, 0.085), (0, 0.36, 0.115), (0, 0.395, 0.12)], [0.05, 0.032, 0.030], 0.03, 1)
    br = lambda P, N, s: mix(mix(C(0xA05A2C), C(0x6E3A1E), 0.5 + 0.5 * np.sin(P[:, 2] * 90 + P[:, 1] * 60)), C(0xC98A48), smoothstep(0.27, 0.34, P[:, 1]) * (P[:, 2] > 0.05))
    red, yl = C(0xC4201A), C(0xD9A030)
    comb = Mesh([(0, 0.415, 0.145), (0, 0.415, 0.095), (0, 0.452, 0.145), (0, 0.46, 0.118), (0, 0.445, 0.09)], [(0, 2, 3), (0, 3, 1), (1, 3, 4)], C=red).double().rig(1, 2.0)
    wat = tube([(0, 0.375, 0.145), (0, 0.345, 0.145)], [0.011, 0.0], 4, False, red, 1, 2.0)
    beak = tube([(0, 0.393, 0.145), (0, 0.385, 0.178)], [0.011, 0.0], 4, False, yl, 1, 2.0)
    tl = []
    for i, (y, z) in enumerate([(0.40, -0.13), (0.385, -0.17), (0.34, -0.19)]):
        tl.append(Mesh([(0.02 - 0.012 * i, 0.25, -0.07), (-0.02 + 0.012 * i, 0.25, -0.12), (0, y, z)], [(0, 1, 2)], C=C(0x3A2418)).double())
    lg = both(tube([(0.03, 0.14, 0.0), (0.033, 0.07, 0.0), (0.033, 0.01, 0.0), (0.035, 0.006, 0.05)], [0.022, 0.009, 0.008, 0.006], 4, False, yl, 5, [0, 0.6, 1, 1]), {5: 6})
    fold = both(Mesh([(0.080, 0.245, 0.055), (0.098, 0.205, 0.0), (0.066, 0.255, -0.105), (0.09, 0.17, -0.03)], [(0, 1, 2), (1, 3, 2)], C=C(0x7C431F)))
    if fold.N[0, 0] < 0:
        fold.F, fold.N = fold.F[:, ::-1], -fold.N
    p = dict(neck=[0, 0.25, 0.07], poll=[0, 0.38, 0.115], bhip=[0.03, 0.14, 0], bknee=[0.033, 0.07, 0], tail=[0, 0.25, -0.1], height=0.42, muzzle=[0, 0.385, 0.178])
    p["graze"] = solve_graze(p, 95, 0.01)
    m = paint_body(body(s, 210, 0.0125, rig={0: lambda P: 0, 1: neck_w(p["neck"], p["poll"], 0.04)}, ao_r=0.05), br)
    return merge(m, comb, wat, beak, *tl, lg, fold, both(eye((0.027, 0.402, 0.132), (0.006, 0.007, 0.007)))), p


def swan():
    s = Sdf()
    s.chain([(0, 0.10, 0.30), (0, 0.12, 0.08), (0, 0.13, -0.20), (0, 0.20, -0.42)], [(0.11, 1.15), (0.175, 1.2), (0.16, 1.2), (0.03, 1.3)], 0.05)
    s.ell((0.12, 0.22, -0.10), (0.085, 0.10, 0.27), 0.05)  # folded wings, slightly raised
    s.chain([(0, 0.18, 0.34), (0, 0.33, 0.42), (0, 0.48, 0.36), (0, 0.63, 0.32), (0, 0.735, 0.36)], [0.078, 0.046, 0.037, 0.034, 0.036], 0.05, 1)
    s.chain([(0, 0.745, 0.385), (0, 0.72, 0.45)], [0.042, 0.026], 0.02, 1)
    p = dict(neck=[0, 0.22, 0.34], poll=[0, 0.70, 0.34], tail=[0, 0.2, -0.4], height=0.75, graze=[1.9, 0.0])
    m = body(s, 380, 0.018, rig={0: lambda P: 0, 1: neck_w(p["neck"], p["poll"], 0.05)}, ao_r=0.1, ao=0.35)
    m = paint_body(m, lambda P, N, s: mix(C(0xF6F4EE), C(0xD8D6CE), smoothstep(0.10, -0.05, P[:, 1])))
    bill = tube([(0, 0.722, 0.455), (0, 0.705, 0.50), (0, 0.69, 0.545)], [(0.021, 0.018), (0.02, 0.013), 0.006], 5, True, C(0xD9702A), 1, 2.0)
    mask = both(eye((0.026, 0.735, 0.445), (0.010, 0.014, 0.022)))
    return merge(m, bill, mask), p


def butterfly():
    """Pale wings with dark rims so that instance tints give brimstones, blues and fritillaries. 9 cm span."""
    parts = []
    dark = np.array([0.06, 0.04, 0.03])
    for up in (True, False):
        P = [(0.002, 0.006, 0.008 if up else 0.0), (0.044, 0.006, 0.032), (0.048, 0.006, 0.010), (0.026, 0.006, -0.002)] if up else \
            [(0.002, 0.005, 0.002), (0.030, 0.005, -0.002), (0.034, 0.005, -0.020), (0.012, 0.005, -0.030)]
        m = Mesh(P, [(0, 1, 2), (0, 2, 3)])
        if m.N[0, 1] < 0:
            m.F, m.N = m.F[:, ::-1], -m.N
        m.C = np.array([[0.95] * 3, [0.4] * 3, [0.4] * 3, [0.9] * 3]) if up else np.array([[0.95] * 3, [0.9] * 3, [0.55] * 3, [0.8] * 3])
        parts.append(m.double().rig(3, 1.0))
    b = tube([(0, 0.006, 0.018), (0, 0.006, 0.0), (0, 0.005, -0.022)], [0.002, 0.003, 0.0], 4, True, dark)
    return merge(both(merge(*parts), {3: 4}), b), dict(neck=[0, 0, 0], poll=[0, 0, 0], fhip=[0.001, 0.006, 0], fknee=[0.03, 0.006, 0], height=0.05)


# ---- people ----


def human(o):
    """o: colours and gear, see the callers. 1.76 m, arms from `arm` points (shoulder, elbow, hand)."""
    W = o.get("build", 1.0)
    s = Sdf()
    s.floor = 0.0
    f = o.get("female", False)
    hip = 0.155 if f else 0.142
    s.chain([(0, 1.40, -0.01), (0, 1.27, 0.0), (0, 1.10, 0.005), (0, 0.98, -0.005)], [(0.095, 1.35), (0.118 * W, 1.32), (0.100 * W, 1.28), (0.108 * W, 1.32)], 0.05)
    s.ell((0.095, 1.425, -0.01), (0.09, 0.05, 0.065), 0.05)
    s.ell((0, 0.93, -0.01), (hip * W * 1.06, 0.10, 0.112), 0.05)
    if f:
        s.ell((0.062, 1.285, 0.085), (0.058, 0.055, 0.05), 0.04)
    s.chain([(0, 1.45, -0.012), (0, 1.55, 0.008)], [0.052, 0.047], 0.03, 1)
    # head: skull, jaw, nose
    s.ell((0, 1.665, 0.0), (0.076, 0.098, 0.096), 0.02, 1)
    s.ell((0, 1.60, 0.028), (0.054, 0.062, 0.064), 0.03, 1)
    s.ell((0, 1.632, 0.099), (0.012, 0.022, 0.018), 0.018, 1)
    if o.get("hair") == "bun":
        s.ell((0, 1.70, -0.105), (0.042, 0.042, 0.04), 0.015, 1)
    if o.get("hair") == "long":
        s.ell((0, 1.60, -0.055), (0.085, 0.13, 0.06), 0.03, 1)
    s.ell((0, 1.688, -0.012), (0.083, 0.090, 0.099), 0.012, 1)  # hair volume
    arms = o["arms"]
    for side, (a, b, c) in arms.items():
        mirror = side == "both"
        s.chain([a, tuple(np.array(a) * 0.5 + np.array(b) * 0.5), b, tuple(np.array(b) * 0.6 + np.array(c) * 0.4), c], [0.054 * W, 0.046 * W, 0.038, 0.037, 0.028], 0.03, 3, mirror)
        d = np.array(c) - np.array(b)
        d /= np.linalg.norm(d)
        s.ell(np.array(c) + d * 0.045, (0.032, 0.042, 0.036), 0.02, 3, mirror)
    # legs and shoes
    s.chain([(0.082, 0.90, -0.005), (0.088, 0.70, 0.01), (0.09, 0.49, 0.012), (0.09, 0.34, -0.012), (0.09, 0.10, -0.018)], [0.098 * W, 0.082 * W, 0.060, 0.058, 0.044], 0.035, 5)
    s.chain([(0.092, 0.055, -0.045), (0.098, 0.050, 0.05), (0.102, 0.038, 0.135)], [0.050, 0.047, 0.038], 0.03, 5)
    if "pack" in o:
        s.box((0, 1.24, -0.205), (0.145, 0.235, 0.095), 0.07, 0.015)
        s.box((0, 1.475, -0.20), (0.13, 0.045, 0.085), 0.04, 0.02)
        s.ell((0.145, 1.13, -0.20), (0.04, 0.09, 0.06), 0.02)
    a0 = arms.get("both") or arms["left"]
    p = dict(neck=[0, 1.47, 0], poll=[0, 1.56, 0], fhip=list(a0[0]), fknee=list(a0[1]), bhip=[0.085, 0.92, 0], bknee=[0.09, 0.49, 0.0], tail=[0, 1, 0], height=1.76)
    up = a0[2][1] > a0[0][1]
    A, B, H = (np.array(x) for x in a0)

    def arm_w(P):
        M = P.copy()
        M[:, 0] = np.abs(M[:, 0])
        L = np.linalg.norm(B - A)
        t = (M - A) @ (B - A) / L
        dA = np.linalg.norm(M - A, axis=1)
        return smoothstep(0.02, 0.12, np.where(t > 0, dA, 0)) + smoothstep(L - 0.05, L + 0.05, t if not up else np.maximum(t, np.where(M[:, 1] > B[1], dA, 0)))

    rig = {0: lambda P: 0, 1: lambda P: smoothstep(1.46, 1.58, P[:, 1]), 3: arm_w, 5: leg_w(0.93, 0.49, 0.30, 0.09)}
    if "right" in arms:  # one-sided arms: weights per side
        A2, B2 = np.array(arms["right"][0]), np.array(arms["right"][1])
    m = body(s, o.get("tris", 640), 0.0135, sym=set(arms) == {"both"}, rig=rig, ao_r=0.08)
    # colour borders
    seg = lambda P, a, b: np.linalg.norm(P - a - np.clip((P - a) @ (b - a) / ((b - a) @ (b - a)), 0, 1)[:, None] * (b - a), axis=1)
    sleeve = o.get("sleeve", 0.35)  # 0 = at the shoulder, 0.5 = elbow, 1 = wrist

    def bare_arm(P):
        best = np.full(len(P), -1.0)
        for side, (a, b, c) in arms.items():
            for sx in ((1, -1) if side == "both" else (1,)):
                a_, b_, c_ = (np.array(x) * [sx, 1, 1] for x in (a, b, c))
                c_ = c_ + (c_ - b_) * 0.45
                if sleeve < 0.5:
                    st = a_ + (b_ - a_) * sleeve * 2
                    d = np.minimum((P - st) @ (b_ - a_) / np.linalg.norm(b_ - a_), 0.075 - seg(P, st, b_))
                    d = np.maximum(d, 0.075 - seg(P, b_, c_))
                else:
                    st = b_ + (np.array(c) * [sx, 1, 1] - b_) * (sleeve - 0.5) * 2
                    d = np.minimum((P - st) @ (c_ - b_) / np.linalg.norm(c_ - b_), 0.075 - seg(P, st, c_))
                best = np.maximum(best, d)
        return best

    trouser = o.get("trouser", 0.13)  # hem height: shorts ~ 0.55
    belt = o.get("belt", 1.02)
    pack = lambda P: np.where(P[:, 1] > 0.95, -0.118 - P[:, 2] + 0.0 * P[:, 0], -1) if "pack" in o else np.full(len(P), -1.0)
    hair = lambda P: np.minimum(np.where(P[:, 1] > 1.5, 1.0, -1.0) * 0.2, 0.055 - P[:, 2] - 1.4 * np.maximum(1.70 - P[:, 1], 0) + 0.8 * np.maximum(P[:, 1] - 1.70, 0)) \
        if o.get("hair") != "long" else np.minimum(np.where(P[:, 1] > 1.46, 1.0, -1.0) * 0.2, 0.05 - P[:, 2] - 0.5 * np.maximum(1.70 - P[:, 1], 0) + 0.8 * np.maximum(P[:, 1] - 1.70, 0))
    fields = [lambda P: np.minimum(P[:, 1] - 1.492 + 0.25 * P[:, 2], 0.13 - np.abs(P[:, 0])), lambda P: belt - P[:, 1], lambda P: trouser - P[:, 1], lambda P: 0.115 - P[:, 1], bare_arm, pack, hair]
    skin = C(o.get("skin", 0xD2A285))

    def col(P, N, s):
        neck, low, bare, shoe, arm, pk, hr = (s[:, i : i + 1] for i in range(7))
        c = np.ones_like(P) * C(o["top"])
        if "top2" in o:
            c = np.where((np.abs(P[:, 1:2] - 1.29) < 0.05) & (np.abs(N[:, 2:3]) > 0.2) & ~arm, C(o["top2"]), c)
        c = np.where(low, C(o["pants"]), c)
        c = np.where(low & bare, C(o["socks"]) if "socks" in o else skin, c)
        if "socks" in o:
            c = np.where(low & bare & (P[:, 1:2] > 0.33), skin, c)
        c = np.where(shoe, C(o["shoes"]), c)
        c = np.where(arm, skin, c)
        c = np.where(pk & ~neck, C(o.get("pack", 0)), c)
        c = np.where(neck, skin, c)
        cheeks = smoothstep(0.03, 0.0, np.linalg.norm(np.abs(P) - [0.042, 1.615, 0.075], axis=1)) * 0.35
        c = np.where(neck, mix(c, C(0xC06A58), cheeks), c)
        c = np.where(neck & hr, C(o.get("haircol", 0x4A3222)), c)
        return c

    m = paint_body(m, col, fields)
    parts = [m, both(eye((0.030, 1.655, 0.090), (0.0085, 0.0095, 0.006)))]
    if o.get("hat") == "cap":
        cap = lathe([(0.097, 1.70), (0.094, 1.735), (0.074, 1.775), (0.035, 1.797), (0.0, 1.80)], 12, C(o["hatcol"])).xform(t=(0, 0, -0.008))
        peak = grid(lambda u, v: np.column_stack([(u - 0.5) * 0.15 * (1 - 0.25 * v**2), 1.708 - 0.02 * v - 0.05 * (u - 0.5) ** 2 * 4 * 0.3, 0.082 + 0.085 * v * (1 - (2 * u - 1) ** 2 * 0.45) - 0.05 * (2 * u - 1) ** 2]), 4, 1, C(o["hatcol"])).double()
        parts += [m2.rig(1, 1.0) for m2 in (cap, peak)]
    if o.get("hat") == "brim":
        parts.append(lathe([(0.10, 1.700), (0.175, 1.692), (0.178, 1.700), (0.10, 1.716), (0.094, 1.765), (0.078, 1.803), (0.03, 1.812), (0.0, 1.808)], 14, C(o["hatcol"])).xform(t=(0, 0, -0.006)).rig(1, 1.0))
        parts.append(lathe([(0.1035, 1.712), (0.1015, 1.735)], 14, C(o.get("band", 0x5A2A20))).xform(t=(0, 0, -0.006)).rig(1, 1.0))
    if "pack" in o:
        strap = [(0.085, 1.455, -0.10), (0.09, 1.492, -0.02), (0.092, 1.44, 0.075), (0.095, 1.33, 0.125), (0.115, 1.20, 0.105), (0.142, 1.13, 0.0), (0.13, 1.11, -0.12)]
        sp = []
        for q in strap[1:-1]:  # sit on the chest
            q = np.array(q)
            for _ in range(4):
                q = q - s.normal(q[None])[0] * (s(q[None])[0] - 0.006)
            sp.append(q)
        parts.append(both(tube([strap[0], *sp, strap[-1]], (0.022, 0.008), 4, False, C(o.get("strap", 0x2A2A2E)))))
        mat = tube([(-0.16, 1.00, -0.20), (0.16, 1.00, -0.20)], 0.05, 8, True, C(o.get("mat", 0x3E6E8A)))
        parts.append(mat)
    return m, parts, p, arms


def hiker_a():
    arms = {"both": ((0.185, 1.425, -0.01), (0.225, 1.17, -0.05), (0.215, 1.085, 0.165))}
    m, parts, p, _ = human(dict(top=0xB8382C, pants=0x54503F, shoes=0x4E3524, pack=0x2F6E8F, arms=arms, sleeve=0.4, trouser=0.14, hat="cap", hatcol=0xD8D0BE, haircol=0x4A3222))
    pole = tube([(0.215, 1.15, 0.215), (0.225, 0.02, 0.36)], [0.0095, 0.007], 5, True, C(0x9AA0A6), 3, 2.0)
    grip = tube([(0.213, 1.20, 0.208), (0.217, 1.04, 0.228)], 0.017, 5, True, C(0x222222), 3, 2.0)
    return merge(*parts, both(merge(pole, grip), {3: 4})), p


def hiker_b():
    arms = {"both": ((0.17, 1.42, -0.01), (0.21, 1.17, -0.04), (0.20, 1.085, 0.165))}
    m, parts, p, _ = human(dict(top=0x3E8E86, pants=0x3A4150, shoes=0x6A4A30, socks=0xC9BFA8, pack=0xD9822B, arms=arms, sleeve=0.3, trouser=0.56, hat="brim", hatcol=0xCDB588, hair="bun",
                             haircol=0x8A5A30, female=True, build=0.92, mat=0x7A3E5A))
    pole = tube([(0.20, 1.15, 0.215), (0.21, 0.02, 0.36)], [0.0095, 0.007], 5, True, C(0x9AA0A6), 3, 2.0)
    grip = tube([(0.198, 1.20, 0.208), (0.202, 1.04, 0.228)], 0.017, 5, True, C(0x222222), 3, 2.0)
    return merge(*parts, both(merge(pole, grip), {3: 4})), p


def farmer():
    arms = {"both": ((0.195, 1.425, -0.01), (0.235, 1.17, -0.05), (0.225, 1.06, 0.16))}
    m, parts, p, _ = human(dict(top=0x3F5F9A, pants=0x37507E, shoes=0x2E2A24, arms=arms, sleeve=0.55, trouser=0.10, belt=1.03, hat="brim", hatcol=0xD2B26C, haircol=0x8A8078, build=1.12, skin=0xC98F70, tris=620))
    # pitchfork carried upright in the right hand
    fk = [tube([(-0.225, 0.62, 0.205), (-0.225, 1.95, 0.205)], 0.015, 6, True, C(0x9A7A50))]
    for dx in (-0.075, -0.025, 0.025, 0.075):
        fk.append(tube([(-0.225, 1.94, 0.205), (-0.225 + dx, 2.0, 0.21), (-0.225 + dx * 1.05, 2.24, 0.235)], [0.008, 0.008, 0.0], 4, False, C(0x50545A)))
    return merge(*parts, *(x.rig(4, 2.0) for x in fk)), p


def spectator(kind):
    arms = {"both": ((0.18, 1.43, -0.005), (0.315, 1.63, 0.035), (0.285, 1.86, 0.06))}
    if kind == "a":
        o = dict(top=0xC8201C, pants=0x35507A, shoes=0xE6E2DA, arms=arms, sleeve=0.25, trouser=0.12, hat="cap", hatcol=0xC8201C, haircol=0x3A281C)
    else:
        o = dict(top=0xF0C23A, pants=0x6A7484, shoes=0xD8D4CC, arms=arms, sleeve=0.22, trouser=0.58, haircol=0xB98A4E, hair="long", female=True, build=0.92)
    m, parts, p, _ = human(o)
    if kind == "a":  # big cowbell held by its strap, scarf held high
        bell = lathe([(0.0, 0.20), (0.05, 0.19), (0.07, 0.13), (0.075, 0.06), (0.10, 0.0), (0.0, 0.02)], 10, C(0xC29440)).xform(s=(1, 1, 0.8), t=(0.27, 1.70, 0.16))
        strap = tube([(0.27, 1.895, 0.16), (0.28, 1.93, 0.13), (0.283, 1.91, 0.09)], (0.022, 0.007), 4, False, C(0x6A2A1A))
        parts += [bell.rig(3, 2.0), strap.rig(3, 2.0)]
    else:  # paper flag on a stick
        st = tube([(0.28, 1.84, 0.075), (0.30, 2.28, 0.115)], 0.0075, 5, True, C(0xC9A878))
        us = np.array([0, 6, 13, 19, 26, 32]) / 32
        cells = []
        for i in range(5):
            for j in range(5):
                white = (i == 2 and 0 < j < 4) or (j == 2 and 0 < i < 4)
                q = [(0.30 + 0.012 * math.sin(u * 5), 2.02 + 0.24 * v, 0.115 - 0.24 * u) for u, v in ((us[i], us[j]), (us[i + 1], us[j]), (us[i + 1], us[j + 1]), (us[i], us[j + 1]))]
                cells.append(Mesh(q, [(0, 1, 2), (0, 2, 3)], C=C(0xF6F4F0) if white else C(0xD02018)))
        fl = crease(merge(*cells), 60).double()
        parts += [st.rig(3, 2.0), fl.rig(3, 2.0)]
    return merge(*parts), p


BUILD = {k: (lambda k=k: cow(k)) for k in ("cow_brown", "cow_spotted")}
BUILD.update(calf=calf, sheep=sheep, goat=goat, horse=horse, deer=deer, marmot=marmot, fox=fox, cat=cat, dog=dog)
BUILD.update(chicken=chicken, stork=stork, buzzard=buzzard, crow=crow, swallow=swallow, swan=swan, butterfly=butterfly)
BUILD.update(hiker_a=hiker_a, hiker_b=hiker_b, farmer=farmer, spectator_a=lambda: spectator("a"), spectator_b=lambda: spectator("b"))

if __name__ == "__main__":
    reset()
    build_all(out("fauna.glb"), BUILD, sys.argv[1:])
