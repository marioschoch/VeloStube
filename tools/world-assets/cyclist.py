"""Hero cyclist + road bike -> assets/cyclist.glb (two meshes: `hero` and `lod`, both skinned to the rig below).

Everything is modelled directly in the three.js frame (+x = rider's left, +y up, +z forward), so no axis conversion
happens anywhere. The rider's body is a signed distance field (anatomical sweeps and muscles, smoothly blended),
polygonised, decimated with Blender, re-projected onto the field and given the field's normals. The bike is lofted.

GLB vertex layout (read by app/src/world/avatar.ts):
  POSITION, NORMAL   rest pose = seated on the hoods, legs in the middle of the stroke
  COLOR_0            linear RGB incl. baked occlusion; alpha = how much the rider colour multiplies it
  TEXCOORD_0         x = roughness, y = material (0 matt, 0.5 lacquer/lens, 1 metal)
  JOINTS_0/WEIGHTS_0 indices into BONES
The rest positions of the bones are in the scene extras; app/src/world/rider/pose.ts holds the same numbers (tested).
Mesh `spokes`: COLOR_0 alpha = opacity, TEXCOORD_0.x = 0 spokes / 1 blur disc, y = radius (m).

  python cyclist.py [--preview DIR]   # --preview also renders the rest pose with Cycles
"""

from __future__ import annotations

import json
import struct
import sys

import bpy  # isort: skip (bmesh only exists once bpy is loaded)
import bmesh
import numpy as np
from common import *  # noqa: F403
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree

V = lambda *a: np.array(a, dtype=np.float64)  # noqa: E731


def unit(v):
    v = np.asarray(v, dtype=np.float64)
    n = np.linalg.norm(v)
    return v / n if n > 1e-12 else V(0, 1, 0)


# ───────────────────────────── rig (metres) ─────────────────────────────

WHEEL_R = 2.105 / (2 * np.pi)
CRANK = 0.1725
BB = V(0, 0.265, -0.091)
REAR = V(0, WHEEL_R, -0.495)
FRONT = V(0, WHEEL_R, 0.497)
STEER_TOP = V(0, 0.83, 0.299)
STEER_AXIS = unit(V(0, 0.9563, -0.2924))
HIP = V(0.092, 1.045, -0.27)
THIGH = 0.435
SHIN = 0.435
SHOULDER = V(0.190, 1.368, 0.095)
UPPER_ARM = 0.30
FOREARM = 0.265
WRIST = V(0.216, 0.950, 0.402)
PEDAL_X = 0.12
ANKLE_LOCAL = V(-0.006, 0.112, -0.125)  # from the pedal axle, foot level
FOOT_PITCH = np.radians(15)  # rest pose, toes down
PEDAL_REST = V(PEDAL_X, 0.272, -0.085)
ELBOW_POLE = V(0.42, -0.75, -0.5)
KNEE_POLE = V(0.1, 0.25, 1.0)


def ik(a, b, l1, l2, pole):
    d = b - a
    n = np.linalg.norm(d)
    u = d / n
    n = min(n, (l1 + l2) * 0.9995)
    c = (l1 * l1 + n * n - l2 * l2) / (2 * l1 * n)
    p = pole - np.dot(pole, u) * u
    return a + u * (l1 * c) + unit(p) * (l1 * np.sqrt(max(0, 1 - c * c)))


def rot_x(v, a):
    """Rotate about +x; positive pitches the toes (+z) down."""
    x, y, z = v
    return V(x, y * np.cos(a) - z * np.sin(a), y * np.sin(a) + z * np.cos(a))


ANKLE = PEDAL_REST + rot_x(ANKLE_LOCAL, FOOT_PITCH)
KNEE = ik(HIP, ANKLE, THIGH, SHIN, KNEE_POLE)
ELBOW = ik(SHOULDER, WRIST, UPPER_ARM, FOREARM, ELBOW_POLE)
PELVIS = V(0, 1.045, -0.27)
SPINE = V(0, 1.185, -0.165)
CHEST = V(0, 1.305, -0.02)
HEAD = V(0, 1.475, 0.178)

mir = lambda p: V(-p[0], p[1], p[2])  # noqa: E731
REST = {
    "frame": V(0, 0, 0), "steer": STEER_TOP, "wheelF": FRONT, "wheelR": REAR, "crank": BB,
    "pedalL": BB + V(PEDAL_X, 0, 0), "pedalR": BB + V(-PEDAL_X, 0, 0),
    "pelvis": PELVIS, "spine": SPINE, "chest": CHEST, "head": HEAD,
    "upperL": SHOULDER, "upperR": mir(SHOULDER), "foreL": ELBOW, "foreR": mir(ELBOW),
    "handL": WRIST, "handR": mir(WRIST),
    "thighL": HIP, "thighR": mir(HIP), "shinL": KNEE, "shinR": mir(KNEE), "footL": ANKLE, "footR": mir(ANKLE),
}  # fmt: skip
BONES = list(REST)
B = {n: i for i, n in enumerate(BONES)}

# ───────────────────────────── palette (sRGB) ─────────────────────────────
# (colour, rider-colour mask, roughness, material)

SKIN = (0xC98F70, 0, 0.62, 0)
JERSEY = (0xF4F4F4, 1, 0.72, 0)
JERSEY_DK = (0xA8A8A8, 1, 0.72, 0)
CHARCOAL = (0x23262C, 0, 0.78, 0)
WHITE = (0xECEDEE, 0, 0.7, 0)
BIB = (0x1B1D22, 0, 0.8, 0)
GRIPPER = (0xF4F4F4, 1, 0.7, 0)
SOCK = (0xF0F0EE, 0, 0.85, 0)
SHOE = (0xEDEDEB, 0, 0.35, 0.5)
SOLE = (0x17181A, 0, 0.5, 0)
GLOVE = (0x1C1E22, 0, 0.8, 0)
HELMET = (0xF2F2F0, 0, 0.28, 0.5)
HELMET_C = (0xF4F4F4, 1, 0.28, 0.5)
VENT = (0x101114, 0, 0.9, 0)
LENS = (0x0B0F18, 0, 0.06, 0.5)
STRAP = (0x18191B, 0, 0.9, 0)
FRAME = (0x22252B, 0, 0.24, 0.5)
FRAME_C = (0xF4F4F4, 1, 0.24, 0.5)
CARBON = (0x141518, 0, 0.38, 0.5)
RUBBER = (0x131315, 0, 0.88, 0)
TAN = (0x9A7650, 0, 0.9, 0)
TAPE = (0x1A1B1E, 0, 0.92, 0)
STEEL = (0xA9ADB3, 0, 0.32, 1)
STEEL_DK = (0x54575C, 0, 0.36, 1)
CHAIN = (0x6A6A68, 0, 0.45, 1)
BOTTLE = (0xE4E6E8, 0, 0.45, 0)
BOTTLE_C = (0xF4F4F4, 1, 0.45, 0)
SCREEN = (0x07090B, 0, 0.12, 0.5)
LIGHT_RED = (0xFF2A1C, 0, 0.3, 0.5)

# ───────────────────────────── signed distance fields ─────────────────────────────


def smin(a, b, k):
    h = np.clip(k - np.abs(a - b), 0, None) / k
    return np.minimum(a, b) - h * h * k * 0.25


def smax(a, b, k):
    return -smin(-a, -b, k)


def ramp(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def cone(P, a, b, r1, r2):
    """Capsule with two radii."""
    ab = b - a
    t = np.clip(((P - a) @ ab) / (ab @ ab), 0, 1)
    return np.linalg.norm(P - a - t[:, None] * ab, axis=1) - (r1 + (r2 - r1) * t)


def frame_of(t, front):
    """Orthonormal (side, front, along) with `side` towards +x."""
    t = unit(t)
    f = unit(front - np.dot(front, t) * t)
    s = np.cross(f, t)
    if s[0] < 0:
        s = -s
    return np.stack([s, f, t])


def ell(P, c, r, M=None):
    """Ellipsoid; M = rows (side, front, along) the radii refer to."""
    q = P - c
    if M is not None:
        q = q @ M.T
    r = np.asarray(r)
    k0 = np.linalg.norm(q / r, axis=1)
    k1 = np.linalg.norm(q / (r * r), axis=1)
    return k0 * (k0 - 1) / np.maximum(k1, 1e-6)


def catmull(pts, n):
    """Centripetal-ish Catmull-Rom through rows of `pts` (any columns), n samples."""
    p = np.asarray(pts, dtype=np.float64)
    p = np.vstack([2 * p[0] - p[1], p, 2 * p[-1] - p[-2]])
    u = np.linspace(0, len(p) - 3 - 1e-9, n)
    i = u.astype(int)
    t = (u - i)[:, None]
    a, b, c, d = p[i], p[i + 1], p[i + 2], p[i + 3]
    return 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t**2 + (3 * b - a - 3 * c + d) * t**3)


def sweep(P, rows, front, cap=0.03, n=40, margin=0.14):
    """Sculpted limb: rows = (x, y, z, outer half-width, inner half-width, front depth, back depth)."""
    S = catmull(rows, n)
    C = S[:, :3]
    out_d = np.full(len(P), margin, dtype=np.float64)
    lo, hi = C.min(0) - S[:, 3:].max() - margin, C.max(0) + S[:, 3:].max() + margin
    sel = np.where(((P > lo) & (P < hi)).all(1))[0]
    if len(sel) == 0:
        return out_d + 0.2
    Q = P[sel]
    best = np.full(len(Q), 1e9)
    idx = np.zeros(len(Q), int)
    tt = np.zeros(len(Q))
    for i in range(n - 1):
        ab = C[i + 1] - C[i]
        t = ((Q - C[i]) @ ab) / (ab @ ab)
        tc = np.clip(t, 0, 1)
        d = np.sum((Q - C[i] - tc[:, None] * ab) ** 2, axis=1)
        m = d < best
        best[m] = d[m]
        idx[m] = i
        tt[m] = tc[m]
    T = np.gradient(C, axis=0)
    T /= np.linalg.norm(T, axis=1)[:, None]
    lerp = lambda A: A[idx] + (A[idx + 1] - A[idx]) * tt[:, None]  # noqa: E731
    c, tn, rad = lerp(C), lerp(T), lerp(S[:, 3:])
    tn /= np.linalg.norm(tn, axis=1)[:, None]
    f = front - (tn @ front)[:, None] * tn
    f /= np.linalg.norm(f, axis=1)[:, None]
    s = np.cross(f, tn)
    if s[:, 0].mean() < 0:
        s = -s
    rel = Q - c
    u = np.sum(rel * s, 1)
    v = np.sum(rel * f, 1)
    w = np.sum(rel * tn, 1)
    ru = np.where(u > 0, rad[:, 0], rad[:, 1])
    rv = np.where(v > 0, rad[:, 2], rad[:, 3])
    k0 = np.sqrt((u / ru) ** 2 + (v / rv) ** 2 + (w / cap) ** 2)
    k1 = np.sqrt((u / ru**2) ** 2 + (v / rv**2) ** 2 + (w / cap**2) ** 2)
    d = np.where(k1 > 1e-6, k0 * (k0 - 1) / np.maximum(k1, 1e-6), -np.minimum(ru, rv))
    out_d[:] = 0.3
    out_d[sel] = d
    return out_d


FWD = V(0, 0, 1)
UP = V(0, 1, 0)
lp = lambda a, b, t: a + (b - a) * t  # noqa: E731


def along(a, b, t, front, df=0.0, ds=0.0):
    """Point at fraction t from a to b, shifted df to the front and ds to the outside."""
    M = frame_of(b - a, front)
    return lp(a, b, t) + M[1] * df + M[0] * ds


# trunk centreline: x, y, z, half width (outer, inner), belly depth, back depth
TRUNK = [
    (0, 1.035, -0.312, 0.142, 0.142, 0.085, 0.095),
    (0, 1.095, -0.262, 0.149, 0.149, 0.095, 0.104),
    (0, 1.170, -0.190, 0.139, 0.139, 0.096, 0.092),
    (0, 1.243, -0.108, 0.133, 0.133, 0.095, 0.088),
    (0, 1.307, -0.015, 0.148, 0.148, 0.100, 0.096),
    (0, 1.360, 0.066, 0.165, 0.165, 0.102, 0.093),
    (0, 1.402, 0.126, 0.140, 0.140, 0.082, 0.072),
    (0, 1.440, 0.170, 0.074, 0.074, 0.060, 0.056),
]
BELLY = V(0, -0.7, 0.7)

THIGH_F = frame_of(KNEE - HIP, FWD + UP * 0.8)
SHIN_F = frame_of(ANKLE - KNEE, FWD)
ARM_F = frame_of(ELBOW - SHOULDER, FWD)
FORE_F = frame_of(WRIST - ELBOW, UP)


def limb(a, b, front, rows):
    """rows: (t, shift front, shift out, outer, inner, front, back) -> world stations for sweep()."""
    return [(*along(a, b, t, front, df, ds), *r) for t, df, ds, *r in rows]


THIGH_ROWS = limb(HIP, KNEE, FWD + UP * 0.8, [
    (0.00, -0.012, 0.004, 0.086, 0.078, 0.088, 0.092),
    (0.18, -0.006, 0.002, 0.086, 0.080, 0.088, 0.086),
    (0.38, 0.002, 0.000, 0.080, 0.074, 0.084, 0.076),
    (0.60, 0.004, 0.000, 0.069, 0.064, 0.074, 0.065),
    (0.80, 0.002, 0.000, 0.058, 0.056, 0.060, 0.056),
    (1.00, -0.002, 0.000, 0.051, 0.051, 0.050, 0.052),
])  # fmt: skip
SHIN_ROWS = limb(KNEE, ANKLE, FWD, [
    (0.00, -0.004, 0.000, 0.051, 0.051, 0.050, 0.050),
    (0.12, -0.006, 0.000, 0.051, 0.051, 0.046, 0.056),
    (0.30, -0.008, 0.001, 0.053, 0.051, 0.043, 0.064),
    (0.48, -0.006, 0.000, 0.046, 0.045, 0.040, 0.056),
    (0.68, -0.002, 0.000, 0.036, 0.036, 0.036, 0.041),
    (0.86, 0.000, 0.000, 0.031, 0.031, 0.034, 0.037),
    (1.06, 0.000, 0.000, 0.033, 0.033, 0.036, 0.040),
])  # fmt: skip
ARM_ROWS = limb(SHOULDER, ELBOW, FWD, [
    (0.00, 0.000, -0.004, 0.052, 0.050, 0.056, 0.054),
    (0.25, 0.002, 0.000, 0.049, 0.045, 0.053, 0.052),
    (0.55, 0.002, 0.000, 0.042, 0.040, 0.048, 0.047),
    (0.82, 0.000, 0.000, 0.037, 0.037, 0.040, 0.040),
    (1.00, 0.000, 0.000, 0.037, 0.038, 0.036, 0.038),
])  # fmt: skip
FORE_ROWS = limb(ELBOW, WRIST, UP, [
    (0.00, 0.000, 0.000, 0.038, 0.038, 0.036, 0.037),
    (0.18, 0.002, 0.002, 0.043, 0.041, 0.040, 0.040),
    (0.42, 0.001, 0.001, 0.039, 0.037, 0.036, 0.035),
    (0.72, 0.000, 0.000, 0.031, 0.030, 0.026, 0.026),
    (1.06, 0.000, 0.000, 0.028, 0.028, 0.021, 0.021),
])  # fmt: skip


def trunk_dir(t):
    """Centre, tangent and back normal of the trunk at fraction t."""
    S = catmull(TRUNK, 101)[:, :3]
    i = int(round(t * 100))
    T = unit(S[min(100, i + 1)] - S[max(0, i - 1)])
    M = frame_of(T, -BELLY)
    return S[i], T, M


def body_sdf(P):
    P = np.column_stack([np.abs(P[:, 0]), P[:, 1], P[:, 2]]).astype(np.float64)
    x = P[:, 0]
    trunk = sweep(P, TRUNK, BELLY, cap=0.05, n=60)
    # spine groove and the two long back muscles
    for t, amp in ((0.30, 0.010), (0.42, 0.012), (0.55, 0.011), (0.66, 0.009)):
        c, T, M = trunk_dir(t)
        back = np.interp(t, np.linspace(0, 1, 8), [r[6] for r in TRUNK])
        trunk = smin(trunk, ell(P, c + M[1] * (back - 0.026) + V(0.040, 0, 0), (0.036, 0.024 + amp * 0.4, 0.085), M), 0.02)
    c, T, M = trunk_dir(0.70)
    # shoulder blades, lats, chest
    blade = frame_of(unit(T + V(0.28, 0, 0)), -BELLY)
    trunk = smin(trunk, ell(P, c + V(0.088, 0, 0) + M[1] * 0.054, (0.056, 0.034, 0.080), blade), 0.035)
    trunk = smin(trunk, ell(P, trunk_dir(0.58)[0] + V(0.116, 0, 0) + M[1] * 0.012, (0.038, 0.066, 0.115), M), 0.045)
    trunk = smin(trunk, ell(P, trunk_dir(0.76)[0] + V(0.070, 0, 0) - M[1] * 0.060, (0.072, 0.040, 0.062), M), 0.045)
    # trapezius / collar bone, deltoid
    neck = V(0.030, 1.440, 0.135)
    trunk = smin(trunk, cone(P, neck, SHOULDER + V(-0.022, 0.012, -0.006), 0.046, 0.047), 0.05)
    trunk = smin(trunk, ell(P, SHOULDER + V(0.004, -0.004, 0.0), (0.057, 0.062, 0.066), ARM_F), 0.045)
    # glutes: full, with a cleft at x = 0
    gl = ell(P, V(0.076, 1.064, -0.320), (0.076, 0.092, 0.082), frame_of(V(0.1, 0.9, 0.5), V(0, 0.2, -1)))
    trunk = smin(trunk, gl, 0.045)
    trunk = smax(trunk, 0.013 - np.hypot(x, (P[:, 1] - 1.035) * 0.45 + (P[:, 2] + 0.416)), 0.03)
    # jersey: sits on top of the bibs, three filled pockets on the lower back
    hc, hT, _ = trunk_dir(HEM_T)
    trunk = trunk - 0.0035 * ramp(-0.004, 0.004, (P - hc) @ hT)
    pc, pT, PM = trunk_dir(POCKET_T)
    s = (P - pc) @ pT
    b = (P - pc) @ PM[1]
    bag = ramp(0.004, -0.004, s) * ramp(-0.150, -0.085, s) * ramp(0.02, 0.05, b) * ramp(0.112, 0.092, x)
    fill = 0.75 + 0.25 * np.cos(np.clip((x - 0.074) / 0.038, -1, 1) * np.pi)
    trunk = trunk - 0.013 * bag * fill

    leg = sweep(P, THIGH_ROWS, FWD + UP * 0.8, cap=0.05)
    F = THIGH_F
    a = lambda t, df, ds: along(HIP, KNEE, t, FWD + UP * 0.8, df, ds)  # noqa: E731
    leg = smin(leg, ell(P, a(0.52, 0.030, 0.034), (0.038, 0.046, 0.150), F), 0.03)  # vastus lateralis
    leg = smin(leg, ell(P, a(0.46, 0.046, 0.002), (0.040, 0.036, 0.160), F), 0.03)  # rectus femoris
    leg = smin(leg, ell(P, a(0.80, 0.026, -0.034), (0.027, 0.032, 0.060), F), 0.02)  # vastus medialis
    leg = smin(leg, ell(P, a(0.46, -0.042, 0.012), (0.040, 0.036, 0.150), F), 0.03)  # hamstrings
    leg = smin(leg, ell(P, KNEE + SHIN_F[1] * 0.024 + THIGH_F[1] * 0.020, (0.027, 0.024, 0.032), SHIN_F), 0.022)  # kneecap
    shin = sweep(P, SHIN_ROWS, FWD, cap=0.04)
    b = lambda t, df, ds: along(KNEE, ANKLE, t, FWD, df, ds)  # noqa: E731
    shin = smin(shin, ell(P, b(0.27, -0.038, -0.018), (0.029, 0.034, 0.090), SHIN_F), 0.02)  # calf, inner head
    shin = smin(shin, ell(P, b(0.25, -0.034, 0.021), (0.029, 0.033, 0.080), SHIN_F), 0.02)  # calf, outer head
    leg = smin(leg, shin, 0.03)

    arm = sweep(P, ARM_ROWS, FWD, cap=0.04)
    arm = smin(arm, ell(P, along(SHOULDER, ELBOW, 0.45, FWD, -0.022, 0.006), (0.031, 0.031, 0.095), ARM_F), 0.02)  # triceps
    arm = smin(arm, ell(P, along(SHOULDER, ELBOW, 0.52, FWD, 0.024, 0.0), (0.030, 0.027, 0.080), ARM_F), 0.02)  # biceps
    arm = smin(arm, sweep(P, FORE_ROWS, UP, cap=0.03), 0.018)

    d = smin(trunk, arm, 0.035)
    return smin(d, leg, 0.045)


def head_sdf(P):
    P = np.column_stack([np.abs(P[:, 0]), P[:, 1], P[:, 2]]).astype(np.float64)
    neck = sweep(P, [
        (0, 1.425, 0.128, 0.064, 0.064, 0.058, 0.060),
        (0, 1.470, 0.170, 0.057, 0.057, 0.054, 0.054),
        (0, 1.520, 0.214, 0.055, 0.055, 0.052, 0.054),
        (0, 1.570, 0.240, 0.054, 0.054, 0.050, 0.054),
    ], V(0, -0.6, 0.8), cap=0.03)  # fmt: skip
    d = ell(P, V(0, 1.590, 0.262), (0.076, 0.094, 0.097))
    d = smin(d, ell(P, V(0, 1.545, 0.300), (0.060, 0.074, 0.062)), 0.03)
    d = smin(d, ell(P, V(0, 1.499, 0.316), (0.042, 0.030, 0.046)), 0.035)  # jaw
    d = smin(d, ell(P, V(0, 1.484, 0.345), (0.021, 0.017, 0.020)), 0.022)  # chin
    d = smin(d, ell(P, V(0.036, 1.545, 0.330), (0.022, 0.020, 0.022)), 0.02)  # cheekbone
    d = smin(d, neck, 0.03)
    d = smin(d, cone(P, V(0, 1.572, 0.359), V(0, 1.541, 0.378), 0.008, 0.012), 0.012)  # nose
    d = smin(d, ell(P, V(0, 1.513, 0.359), (0.022, 0.0055, 0.009)), 0.006)  # lips
    d = smin(d, ell(P, V(0, 1.503, 0.357), (0.018, 0.0055, 0.008)), 0.006)
    d = smin(d, ell(P, V(0.077, 1.552, 0.250), (0.010, 0.031, 0.019), frame_of(V(0, 1, -0.2), V(0.5, 0, 1))), 0.008)  # ear
    return d


HELM_C = V(0, 1.618, 0.252)
VENTS = [  # x at the crown, half width, z from/to relative to the centre
    (0.000, 0.0085, 0.028, 0.118),
    (0.000, 0.0085, -0.116, 0.004),
    (0.0265, 0.0082, -0.002, 0.114),
    (0.0265, 0.0080, -0.121, -0.026),
    (0.0525, 0.0080, -0.112, 0.012),
    (0.0720, 0.0070, -0.060, 0.070),
]


def helmet_sdf(P, grow=0.0):
    P = np.column_stack([np.abs(P[:, 0]), P[:, 1], P[:, 2]]).astype(np.float64)
    g = grow
    d = ell(P, HELM_C, (0.097 + g, 0.090 + g, 0.136 + g))
    d = smin(d, ell(P, HELM_C + V(0, -0.016, -0.066), (0.078 + g, 0.074 + g, 0.090 + g)), 0.03)
    # lower edge: rises over the temples, drops behind the ears
    z = P[:, 2] - HELM_C[2]
    edge = HELM_C[1] - 0.028 + 0.030 * ramp(-0.02, 0.10, z) - 0.038 * ramp(-0.02, -0.11, z)
    return smax(d, edge - P[:, 1], 0.012)


def vent_cutters():
    """Closed prisms through the shell, one per slot (both sides)."""
    verts, faces = [], []
    n = 3
    for vx, w, z0, z1 in VENTS:
        for side in (1, -1) if vx else (1,):
            zs = np.concatenate([np.linspace(z0 + w, z1 - w, n), np.linspace(z1 - w, z0 + w, n)])
            off = np.concatenate([np.full(n, w), np.full(n, -w)])
            # rounded ends
            cx = lambda z: vx * (1 - 0.20 * ramp(0.02, -0.14, z)) * (1 - 0.22 * ramp(0.03, 0.13, z))  # noqa: E731
            pts = [(cx(z) * side + o, z) for z, o in zip(zs, off)]
            pts.insert(n, (cx(np.array(z1 - w)) * side, z1))
            pts.append((cx(np.array(z0 + w)) * side, z0))
            ring = []
            for x, z in pts:
                # height of the shell above this point, along the direction from its centre line
                o = HELM_C + V(0, -0.02, float(z) * 0.72)
                d = unit(V(float(x), 0.088 * np.sqrt(max(0.05, 1 - (float(x) / 0.097) ** 2)), float(z) * 0.40))
                t = 0.02
                for _ in range(30):
                    t -= helmet_sdf((o + d * t)[None])[0]
                ring.append((o + d * (t - 0.014), o + d * (t + 0.03)))
            b = len(verts)
            m = len(ring)
            verts += [r[0] for r in ring] + [r[1] for r in ring]
            faces += [(b + k, b + (k + 1) % m, b + m + (k + 1) % m, b + m + k) for k in range(m)]
            faces += [tuple(b + k for k in range(m))[::-1], tuple(b + m + k for k in range(m))]
    return np.array(verts), faces


def carve(V_, F_, cv, cf):
    def obj(v, f):
        me = bpy.data.meshes.new("b")
        me.from_pydata([tuple(p) for p in v], [], [tuple(map(int, q)) for q in f])
        bm = bmesh.new()
        bm.from_mesh(me)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(me)
        bm.free()
        o = bpy.data.objects.new("b", me)
        bpy.context.collection.objects.link(o)
        return o

    a, b = obj(V_, F_), obj(cv, cf)
    md = a.modifiers.new("b", "BOOLEAN")
    md.operation, md.object, md.solver = "DIFFERENCE", b, "EXACT"
    md.use_self = True
    a.modifiers.new("t", "TRIANGULATE")
    ev = a.evaluated_get(bpy.context.evaluated_depsgraph_get())
    m = ev.to_mesh()
    bm = bmesh.new()
    bm.from_mesh(m)
    ev.to_mesh_clear()
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0014)  # slivers left by the boolean
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bm.verts.index_update()
    v = np.array([p.co[:] for p in bm.verts])
    f = np.array([[q.index for q in t.verts] for t in bm.faces])
    bm.free()
    for o in (a, b):
        bpy.data.objects.remove(o)
    return v, f


# foot: +z forward, origin on the pedal axle, foot level
def shoe_sdf(L):
    x, y, z = L[:, 0], L[:, 1], L[:, 2]
    rows = [
        (-0.002, 0.052, -0.172, 0.026, 0.026, 0.040, 0.034),
        (-0.003, 0.060, -0.140, 0.034, 0.032, 0.052, 0.044),
        (-0.003, 0.056, -0.085, 0.034, 0.033, 0.050, 0.040),
        (0.000, 0.044, -0.030, 0.041, 0.038, 0.038, 0.030),
        (0.001, 0.036, 0.020, 0.047, 0.043, 0.030, 0.024),
        (-0.002, 0.030, 0.062, 0.043, 0.041, 0.022, 0.018),
        (-0.007, 0.027, 0.094, 0.030, 0.031, 0.014, 0.014),
    ]
    d = sweep(L, rows, UP, cap=0.022, n=40)
    d = smin(d, cone(L, V(-0.005, 0.070, -0.128), V(-0.006, 0.108, -0.124), 0.039, 0.0375), 0.025)
    sole = 0.013 + 0.010 * ramp(0.05, 0.11, z) + 0.004 * ramp(-0.05, -0.09, z)
    d = smax(d, sole - y, 0.006)
    d = smax(d, y - (0.106 - 0.05 * (z + 0.125)), 0.006)
    for zz, yy in ((-0.052, 0.094), (-0.012, 0.078)):  # dials
        d = smin(d, ell(L, V(0.018, yy, zz), (0.011, 0.007, 0.011)), 0.003)
    return d


# grip: hand on the brake hood, given in rest-pose world coordinates (left hand)
HOOD_A = V(0.206, 0.884, 0.430)
HOOD_B = V(0.200, 0.905, 0.512)


def hand_sdf(P):
    d = sweep(P, [
        (*WRIST + V(0.000, 0.002, -0.040), 0.030, 0.030, 0.0235, 0.0235),
        (*WRIST + V(0.000, 0.000, 0.000), 0.030, 0.029, 0.0225, 0.0225),
        (*WRIST + V(0.002, -0.006, 0.034), 0.037, 0.034, 0.0205, 0.022),
        (*WRIST + V(0.004, -0.017, 0.068), 0.041, 0.035, 0.0175, 0.019),
        (*WRIST + V(0.004, -0.026, 0.092), 0.036, 0.030, 0.0135, 0.014),
    ], UP + V(0.35, 0, 0), cap=0.016)  # fmt: skip
    k = WRIST + V(0.004, -0.024, 0.090)
    r = 0.0098
    fingers = [
        (V(-0.026, 0.006, 0.010), V(-0.022, -0.012, 0.050), V(-0.018, -0.046, 0.056), 1.0),
        (V(-0.006, 0.003, 0.009), V(0.004, -0.018, 0.042), V(0.000, -0.050, 0.040), 1.03),
        (V(0.015, -0.004, 0.002), V(0.027, -0.034, 0.020), V(0.010, -0.058, 0.014), 1.0),
        (V(0.031, -0.012, -0.010), V(0.036, -0.042, -0.002), V(0.016, -0.060, -0.006), 0.88),
    ]
    for a, b, c, s in fingers:
        d = smin(d, cone(P, k + a, k + b, r * s * 1.05, r * s), 0.010)
        d = smin(d, cone(P, k + b, k + c, r * s, r * s * 0.85), 0.006)
    a, b, c = WRIST + V(-0.024, -0.006, 0.026), WRIST + V(-0.040, -0.024, 0.060), WRIST + V(-0.036, -0.046, 0.082)
    d = smin(d, cone(P, a, b, 0.0155, 0.0115), 0.014)
    return smin(d, cone(P, b, c, 0.0112, 0.0092), 0.006)


# ───────────────────────────── polygonising ─────────────────────────────


def surface_nets(f, lo, hi, h):
    """Smooth quad mesh of f = 0. Only cells near the surface are evaluated finely."""
    lo, hi = np.asarray(lo, float), np.asarray(hi, float)
    C = 4
    n = (np.ceil((hi - lo) / (h * C)).astype(int)) * C + 1
    ax = [lo[i] + np.arange(n[i]) * h for i in range(3)]
    cax = [a[::C] for a in ax]
    G = np.stack(np.meshgrid(*cax, indexing="ij"), -1)
    cd = f(G.reshape(-1, 3)).reshape(G.shape[:3])
    val = np.repeat(np.repeat(np.repeat(cd, C, 0), C, 1), C, 2)[: n[0], : n[1], : n[2]].copy()
    near = np.abs(cd) < h * C * 2.2
    m = np.repeat(np.repeat(np.repeat(near, C, 0), C, 1), C, 2)[: n[0], : n[1], : n[2]]
    for a in range(3):  # blocks are anchored at their low corner: include the one below as well
        m = m | np.roll(m, -C, a)
    ii = np.argwhere(m)
    pts = np.stack([ax[k][ii[:, k]] for k in range(3)], 1)
    val[m] = np.concatenate([f(q) for q in np.array_split(pts, max(1, len(pts) // 200000))])
    s = val < 0
    cell = np.zeros(tuple(n - 1), bool)
    cnt = sum(s[i : n[0] - 1 + i, j : n[1] - 1 + j, k : n[2] - 1 + k].astype(np.int8)
              for i in (0, 1) for j in (0, 1) for k in (0, 1))  # fmt: skip
    cell = (cnt > 0) & (cnt < 8)
    ci = np.argwhere(cell)
    vid = np.full(cell.shape, -1, int)
    vid[cell] = np.arange(len(ci))
    acc = np.zeros((len(ci), 3))
    num = np.zeros(len(ci))
    corners = [np.array(c) for c in np.ndindex(2, 2, 2)]
    for a in corners:
        for axis in range(3):
            if a[axis]:
                continue
            b = a.copy()
            b[axis] = 1
            va = val[tuple((ci + a).T)]
            vb = val[tuple((ci + b).T)]
            x = (va < 0) != (vb < 0)
            t = va[x] / (va[x] - vb[x])
            acc[x] += (ci[x] + a) + (b - a) * t[:, None]
            num[x] += 1
    V_ = lo + acc / num[:, None] * h
    quads = []
    for axis in range(3):
        o1, o2 = [(1, 2), (2, 0), (0, 1)][axis]
        sl0 = [slice(None)] * 3
        sl1 = [slice(None)] * 3
        sl0[axis], sl1[axis] = slice(0, -1), slice(1, None)
        s0, s1 = s[tuple(sl0)], s[tuple(sl1)]
        e = np.argwhere(s0 != s1)
        e = e[(e[:, o1] > 0) & (e[:, o2] > 0) & (e[:, o1] < n[o1] - 1) & (e[:, o2] < n[o2] - 1)]
        inside = s0[tuple(e.T)]
        u, v = np.zeros(3, int), np.zeros(3, int)
        u[o1], v[o2] = 1, 1
        q = np.stack([vid[tuple((e - u - v).T)], vid[tuple((e - v).T)], vid[tuple(e.T)], vid[tuple((e - u).T)]], 1)
        q[~inside] = q[~inside][:, ::-1]
        quads.append(q)
    return V_, np.vstack(quads)


def gradient(f, P, e=0.0012):
    g = np.stack([f(P + np.eye(3)[i] * e) - f(P - np.eye(3)[i] * e) for i in range(3)], 1)
    return g / np.maximum(np.linalg.norm(g, axis=1), 1e-9)[:, None]


def project(f, P, steps=3):
    P = P.copy()
    for _ in range(steps):
        P -= gradient(f, P) * np.clip(f(P), -0.01, 0.01)[:, None]
    return P


def decimate(V_, F_, target, symmetric=True):
    me = bpy.data.meshes.new("m")
    me.from_pydata(V_.tolist(), [], [list(map(int, q)) for q in F_])
    ob = bpy.data.objects.new("m", me)
    bpy.context.collection.objects.link(ob)
    t = ob.modifiers.new("t", "TRIANGULATE")
    t.quad_method = "BEAUTY"
    d = ob.modifiers.new("d", "DECIMATE")
    tris = sum(len(q) - 2 for q in F_)
    d.ratio = target / tris
    d.use_symmetry = symmetric
    d.symmetry_axis = "X"
    ev = ob.evaluated_get(bpy.context.evaluated_depsgraph_get())
    m2 = ev.to_mesh()
    v = np.array([p.co[:] for p in m2.vertices])
    fc = np.array([p.vertices[:] for p in m2.polygons])
    ev.to_mesh_clear()
    bpy.data.objects.remove(ob)
    bpy.data.meshes.remove(me)
    return v, fc


def cut(V_, F_, planes):
    """Split faces along planes (co, normal, face filter), so colour borders are straight edges."""
    bm = bmesh.new()
    vs = [bm.verts.new(p) for p in V_]
    for t in F_:
        try:
            bm.faces.new([vs[i] for i in t])
        except ValueError:
            pass
    for co, no, sel in planes:
        faces = list(bm.faces)
        c = np.array([f.calc_center_median()[:] for f in faces])
        keep = sel(c)
        fs = [f for f, k in zip(faces, keep) if k]
        geom = set(fs)
        for f in fs:
            geom.update(f.verts)
            geom.update(f.edges)
        bmesh.ops.bisect_plane(bm, geom=list(geom), dist=0.0012, plane_co=Vector(co), plane_no=Vector(no))
    bmesh.ops.triangulate(bm, faces=list(bm.faces))
    bm.verts.index_update()
    v = np.array([p.co[:] for p in bm.verts])
    f = np.array([[q.index for q in t.verts] for t in bm.faces])
    bm.free()
    return v, f


# ───────────────────────────── output accumulator ─────────────────────────────


class Mesh:
    """Triangle soup with per-corner attributes; welded on export."""

    def __init__(self):
        self.parts = []

    def add(self, pos, nor, col, joints, weights):
        if os.environ.get('STATS'):
            import inspect
            f = [q for q in inspect.stack()[1:8] if q.function not in ('emit', 'loft', 'tube', 'lathe')][0]
            print('   ', f.function, f.lineno, len(pos))
        """pos, nor (T,3,3); col (T,3,7) = rgb mask rough mat occlusion; joints/weights (T,3,4)."""
        self.parts.append((pos, nor, col, joints, weights))

    def arrays(self):
        return [np.concatenate([p[i] for p in self.parts]).reshape(-1, self.parts[0][i].shape[-1]) for i in range(5)]

    @property
    def tris(self):
        return sum(len(p[0]) for p in self.parts)


def mat_row(m):
    c, mask, rough, metal = m
    return np.array([*srgb(c), mask, rough, metal, 1.0])


def face_rows(mats, ids):
    """(T,) material ids -> (T,3,7) corner rows."""
    t = np.stack([mat_row(m) for m in mats])
    return np.repeat(t[ids][:, None, :], 3, 1)


def rigid(n, bone):
    j = np.zeros((n, 3, 4), int)
    w = np.zeros((n, 3, 4))
    j[..., 0] = B[bone]
    w[..., 0] = 1
    return j, w


# ───────────────────────────── rider ─────────────────────────────

BODY_BONES = ["pelvis", "spine", "chest", "upperL", "foreL", "handL", "thighL", "shinL", "footL"]


def seg_dist(P, a, b):
    ab = b - a
    t = np.clip(((P - a) @ ab) / (ab @ ab), 0, 1)
    return np.linalg.norm(P - a - t[:, None] * ab, axis=1)


def body_labels(P):
    """Bone (left side naming) each point belongs to, before smoothing."""
    Q = np.column_stack([np.abs(P[:, 0]), P[:, 1], P[:, 2]])
    S = catmull(TRUNK, 60)[:, :3]
    dt = np.min([seg_dist(Q, S[i], S[i + 1]) for i in range(59)], axis=0) - 0.10
    da = np.minimum(seg_dist(Q, SHOULDER, ELBOW), seg_dist(Q, ELBOW, WRIST)) - 0.045
    dl = np.minimum(seg_dist(Q, HIP, KNEE) - 0.075, seg_dist(Q, KNEE, ANKLE) - 0.05)
    part = np.argmin([dt, da, dl], axis=0)
    lab = np.zeros(len(P), int)
    # trunk: planes across the spine
    tdir = lambda c, t: (Q - c) @ unit(t)  # noqa: E731
    lab[:] = 0
    lab[tdir(SPINE, V(0, 0.72, 0.69)) > 0] = 1
    lab[tdir(CHEST, V(0, 0.62, 0.78)) > 0] = 2
    # limbs: bisector planes at the joints
    el = (Q - ELBOW) @ unit(unit(WRIST - ELBOW) + unit(ELBOW - SHOULDER)) > 0
    wr = (Q - WRIST) @ unit(WRIST - ELBOW) > 0
    arm = np.where(wr, 5, np.where(el, 4, 3))
    kn = (Q - KNEE) @ unit(unit(ANKLE - KNEE) + unit(KNEE - HIP)) > 0
    an = (Q - ANKLE) @ unit(ANKLE - KNEE) > 0
    leg = np.where(an, 8, np.where(kn, 7, 6))
    # the thigh starts below the crease between hip and belly / buttock
    hipcut = (Q - (HIP + unit(KNEE - HIP) * 0.015)) @ unit(unit(KNEE - HIP) + V(0, -0.35, 0)) > 0
    leg = np.where((leg == 6) & ~hipcut, 0, leg)
    shcut = (Q - SHOULDER) @ unit(unit(ELBOW - SHOULDER) + V(0.9, 0, 0)) > 0.0
    arm = np.where((arm == 3) & ~shcut, 2, arm)
    lab = np.where(part == 1, arm, np.where(part == 2, leg, lab))
    return lab


def smooth_weights(V_, F_, lab, nb, iters):
    W = np.eye(nb)[lab]
    e = np.vstack([F_[:, [i, (i + 1) % F_.shape[1]]] for i in range(F_.shape[1])])
    e = np.vstack([e, e[:, ::-1]])
    deg = np.bincount(e[:, 0], minlength=len(V_))[:, None]
    # wide blends on the trunk and hips, tighter ones at wrists and ankles
    for _ in range(iters):
        A = np.stack([np.bincount(e[:, 0], weights=W[e[:, 1], k], minlength=len(V_)) for k in range(nb)], 1)
        W = 0.35 * W + 0.65 * A / deg
    return W


def top4(W, x):
    """(N, 9) left-named weights + side -> joint indices/weights of the real skeleton."""
    order = np.argsort(-W, axis=1)[:, :4]
    w = np.take_along_axis(W, order, 1)
    w[w < 0.004] = 0
    w /= w.sum(1, keepdims=True)
    left = np.array([B[n] for n in BODY_BONES])
    right = np.array([B[n[:-1] + "R"] if n.endswith("L") else B[n] for n in BODY_BONES])
    j = np.where((x >= 0)[:, None], left[order], right[order])
    return np.where(w > 0, j, 0), w


def trunk_t(P):
    """Fraction along the trunk centreline (0 crotch … 1 neck)."""
    S = catmull(TRUNK, 101)[:, :3]
    d = np.array([((P[:, 1:] - s[1:]) ** 2).sum(1) for s in S])
    return np.argmin(d, 0) / 100


BODY_MATS = [SKIN, JERSEY, JERSEY_DK, CHARCOAL, WHITE, BIB, GRIPPER, SOCK]
HEM_T, POCKET_T, COLLAR_T = 0.13, 0.36, 0.97
STRIPE = (0.595, 0.617, 0.640, 0.695)
SIDE_X, SIDE_T = 0.117, STRIPE[2]
SEAMS = (0.0345, 0.0368)
PIPING_T = POCKET_T + 0.008
HIP_Y = 1.078
ARMHOLE = (V(0.158, 1.368, 0.095), unit(unit(ELBOW - SHOULDER) + V(1.3, 0, 0)))


def plane_at(t):
    c, T, _ = trunk_dir(t)
    return c, T


def limb_t(P, a, b):
    Q = np.column_stack([np.abs(P[:, 0]), P[:, 1], P[:, 2]])
    ab = b - a
    return ((Q - a) @ ab) / (ab @ ab)


SLEEVE = (0.60, 0.64, 0.70)
SHORTS = (0.60, 0.665)
SOCKS = (0.60, 0.655, 0.69)


def above(P, t):
    c, T = plane_at(t)
    return (P - c) @ T > 0


def in_sleeve(c):
    """Shoulder and arm, up to the arm hole seam."""
    Q = np.column_stack([np.abs(c[:, 0]), c[:, 1:]])
    S = catmull(TRUNK, 60)[:, :3]
    dt = np.min([seg_dist(Q, S[i], S[i + 1]) for i in range(59)], axis=0) - 0.10
    da = np.minimum(seg_dist(Q, SHOULDER, ELBOW), seg_dist(Q, ELBOW, WRIST)) - 0.045
    return (da < dt + 0.045) & ((Q - ARMHOLE[0]) @ ARMHOLE[1] > 0) & ~((da > 0.022) & (dt < da))


def body_faces(c):
    """Face centre -> material id in BODY_MATS."""
    lab = body_labels(c)
    x = np.abs(c[:, 0])
    m = np.full(len(c), 1)
    # trunk
    back = back_side(c)
    pocket = ~above(c, POCKET_T) & back
    m[pocket] = 2
    m[pocket & (x > SEAMS[0]) & (x < SEAMS[1])] = 3
    m[~above(c, PIPING_T) & above(c, POCKET_T) & back] = 3
    s = [above(c, t) for t in STRIPE]
    m[s[0] & ~s[1]] = 4
    m[(x > SIDE_X) & ~above(c, SIDE_T)] = 3
    m[s[2] & ~s[3]] = 3
    m[above(c, COLLAR_T)] = 3
    # arms
    arm = in_sleeve(c)
    ta = limb_t(c, SHOULDER, ELBOW)
    m[arm] = 1
    m[arm & (ta > SLEEVE[0])] = 4
    m[arm & (ta > SLEEVE[1])] = 3
    m[arm & (ta > SLEEVE[2])] = 0
    m[np.isin(lab, (4, 5))] = 0
    # legs
    tt = limb_t(c, HIP, KNEE)
    ts = limb_t(c, KNEE, ANKLE)
    leg = np.isin(lab, (6, 7, 8))
    low = lab >= 7
    m[~arm & (~above(c, HEM_T) | (c[:, 1] < HIP_Y) | leg)] = 5
    m[(lab == 6) & (tt > SHORTS[0])] = 6
    m[(lab == 6) & (tt > SHORTS[1])] = 0
    m[low] = 0
    m[low & (ts > SOCKS[0])] = 7
    m[low & (ts > SOCKS[1])] = 6
    m[low & (ts > SOCKS[2])] = 7
    m[(np.isin(lab, (4, 5)))] = 0
    return m


def back_side(c):
    S = catmull(TRUNK, 101)[:, :3]
    t = (trunk_t(c) * 100).astype(int)
    return (c - S[t]) @ unit(-BELLY) > 0.02


def body_planes(detail):
    trunk = lambda c: ~in_sleeve(c) & (body_labels(c) < 3)  # noqa: E731
    pl = []
    for t in (HEM_T, POCKET_T, PIPING_T, *STRIPE, COLLAR_T) if detail else (HEM_T, STRIPE[2], STRIPE[3]):
        pl.append((*plane_at(t), (lambda c: trunk(c) & back_side(c)) if t in (POCKET_T, PIPING_T) else trunk))
    pl.append((V(0, HIP_Y, 0), UP, lambda c: ~in_sleeve(c)))
    for side in (1, -1):
        mm = (lambda p: p) if side > 0 else mir

        def on(f, s=side):
            return lambda c: f(c) & (c[:, 0] * s > 0)

        near = lambda c: np.linalg.norm(np.column_stack([np.abs(c[:, 0]), c[:, 1:]]) - ARMHOLE[0], axis=1) < 0.13  # noqa: E731
        pl.append((mm(ARMHOLE[0]), mm(ARMHOLE[1]), on(near)))
        pl.append((V(SIDE_X * side, 0, 0), V(1, 0, 0), on(lambda c: trunk(c) & ~above(c, SIDE_T) & above(c, HEM_T))))
        for x in SEAMS if detail else ():
            pl.append((V(x * side, 0, 0), V(1, 0, 0), on(lambda c: trunk(c) & back_side(c) & ~above(c, POCKET_T) & above(c, HEM_T))))
        for a, b, ts, labs in ((SHOULDER, ELBOW, SLEEVE, (3,)), (HIP, KNEE, SHORTS, (6,)), (KNEE, ANKLE, SOCKS, (7, 8))):
            for t in ts if detail else ts[:1]:
                pl.append((mm(lp(a, b, t)), mm(b - a), on(lambda c, q=labs: np.isin(body_labels(c), q))))
    return pl


HI = {}


def high_res(name, f, lo, hi, h):
    if name not in HI:
        HI[name] = surface_nets(f, lo, hi, h)
        print(f"  {name}: {len(HI[name][1])} quads")
    return HI[name]


def build_body(out: Mesh, target, detail=True):
    v, q = high_res("body", body_sdf, (-0.36, 0.30, -0.50), (0.36, 1.52, 0.50), 0.0065)
    if "W" not in HI:
        HI["W"] = smooth_weights(v, q, body_labels(v), len(BODY_BONES), 90)
        kd = KDTree(len(v))
        for i, p in enumerate(v):
            kd.insert(p, i)
        kd.balance()
        HI["kd"] = kd
    dv, df = decimate(v, q, target)
    dv = project(body_sdf, dv)
    dv, df = cut(dv, df, body_planes(detail))
    dv = project(body_sdf, dv, 1)
    nor = gradient(body_sdf, dv, 0.003)
    W = np.stack([
        (lambda r: sum(HI["W"][i] / (d + 1e-4) for _, i, d in r) / sum(1 / (d + 1e-4) for _, i, d in r))(HI["kd"].find_n(p, 4))
        for p in dv
    ])  # fmt: skip
    j, w = top4(W, dv[:, 0])
    c = dv[df].mean(1)
    col = face_rows(BODY_MATS, body_faces(c))
    # what disappears into collar, shoes and gloves is not needed
    ta = limb_t(c, ELBOW, WRIST)
    keep = ~((body_labels(c) == 5) & (ta > 1.03)) & ~((body_labels(c) == 8) & (limb_t(c, KNEE, ANKLE) > 1.05))
    out.add(dv[df][keep], nor[df][keep], col[keep], j[df][keep], w[df][keep])


def build_head(out: Mesh, t_head, t_helmet, detail=True):
    v, q = high_res("head", head_sdf, (-0.10, 1.40, 0.04), (0.10, 1.70, 0.42), 0.0045)
    # everything under the helmet is hidden
    dv, df = decimate(v, q, t_head)
    dv = project(head_sdf, dv)
    df = df[(helmet_sdf(dv) > -0.014)[df].any(1)]
    nor = gradient(head_sdf, dv)
    t = ramp(1.435, 1.505, dv[:, 1] + (dv[:, 2] - 0.18) * 0.6)
    j = np.zeros((len(dv), 4), int)
    w = np.zeros((len(dv), 4))
    j[:, 0], j[:, 1] = B["head"], B["chest"]
    w[:, 0], w[:, 1] = t, 1 - t
    col = np.repeat(mat_row(SKIN)[None], len(dv), 0)
    lips = np.exp(-(((dv[:, 1] - 1.508) / 0.008) ** 2 + (dv[:, 0] / 0.022) ** 2)) * (dv[:, 2] > 0.35)
    col[:, :3] *= 1 - lips[:, None] * np.array([0.25, 0.5, 0.45])
    hair = ramp(0.215, 0.185, dv[:, 2]) * ramp(1.525, 1.55, dv[:, 1])
    col[:, :3] = lp(col[:, :3], np.array(srgb(0x3A2A20)), hair[:, None])
    out.add(dv[df], nor[df], col[df], j[df], w[df])

    v, q = high_res("helmet", helmet_sdf, (-0.12, 1.54, 0.08), (0.12, 1.74, 0.42), 0.0050)
    dv, df = decimate(v, q, t_helmet)
    dv = project(helmet_sdf, dv, 2)
    if detail:
        stripes = [(V(a * s, 0, 0), V(1, 0, 0), lambda c, s=s: c[:, 0] * s > 0)
                   for a in (0.0125, 0.0395) for s in (1, -1)]  # fmt: skip
        dv, df = cut(dv, df, stripes)
        dv = project(helmet_sdf, dv, 1)
        dv, df = carve(dv, df, *vent_cutters())
    c = dv[df].mean(1)
    fn = np.cross(dv[df[:, 1]] - dv[df[:, 0]], dv[df[:, 2]] - dv[df[:, 0]])
    fn /= np.maximum(np.linalg.norm(fn, axis=1), 1e-12)[:, None]
    slot = (helmet_sdf(dv) < -0.005)[df].any(1)
    nor = np.where(slot[:, None, None], fn[:, None], gradient(helmet_sdf, dv, 0.002)[df])
    x = np.abs(c[:, 0])
    red = (x > 0.0125) & (x < 0.0395)
    col = face_rows([HELMET, HELMET_C, VENT], np.where(slot, 2, np.where(red, 1, 0)))
    out.add(dv[df], nor, col, *rigid(len(df), "head"))

    # sunglasses: one wrapped shield + frame edge
    n = 13 if detail else 7
    ang = np.radians(np.linspace(-80, 80, n))
    s = np.abs(np.linspace(-1, 1, n))
    X = np.sin(ang) * 0.0775
    Z = 0.284 + np.cos(ang) * 0.0835 + 0.004 * np.exp(-((np.linspace(-1, 1, n) / 0.18) ** 2))
    top = 1.5845 - 0.006 * s**2
    bot = 1.5845 - 0.047 + 0.012 * np.exp(-((np.linspace(-1, 1, n) / 0.16) ** 2)) + 0.026 * s**3
    rows = [(top + 0.003, 0.0, 0), (top - 0.0035, 0.0035, 0), (lp(top, bot, 0.55), 0.0045, 1), (bot, -0.002, 1)]
    if not detail:
        rows = rows[1:]
    grid = np.stack([np.stack([X * (1 + g / 0.0775), y, Z + g * np.cos(ang)], 1) for y, g, _ in rows])
    loft(out, grid, "head", lambda i, k: STRAP if (detail and i == 0) else LENS, closed=False, flip=True)
    if detail:
        for sx in (1, -1):
            # helmet straps meeting under the chin
            chin = V(0.022 * sx, 1.478, 0.300)
            y_joint = V(0.0665 * sx, 1.522, 0.275)
            for a, b in ((V(0.074 * sx, 1.614, 0.318), y_joint), (V(0.076 * sx, 1.600, 0.225), y_joint), (y_joint, chin)):
                tube(out, [a, b], 0.0045, 0.0018, "head", STRAP, seg=3, cap=False, side=V(0, 0, 1))


def place_foot(out: Mesh, target):
    v, q = high_res("shoe", shoe_sdf, (-0.07, 0.0, -0.22), (0.07, 0.13, 0.13), 0.0045)
    dv, df = decimate(v, q, target, symmetric=False)
    dv = project(shoe_sdf, dv, 2)
    nor = gradient(shoe_sdf, dv, 0.002)
    dv_c = dv[df].mean(1)
    sole = dv_c[:, 1] < 0.0205 + 0.010 * ramp(0.05, 0.11, dv_c[:, 2]) + 0.004 * ramp(-0.05, -0.09, dv_c[:, 2])
    dial = (np.hypot(dv_c[:, 0] - 0.018, dv_c[:, 2] + 0.052) < 0.009) | (np.hypot(dv_c[:, 0] - 0.018, dv_c[:, 2] + 0.012) < 0.009)
    dial &= dv_c[:, 1] > 0.075
    heel = (dv_c[:, 2] < -0.157) & ~sole
    ids = np.where(sole | dial, 1, np.where(heel, 2, 0))
    col = face_rows([SHOE, SOLE, GRIPPER], ids)
    R = np.array([rot_x(e, FOOT_PITCH) for e in np.eye(3)])  # row vectors
    p = dv @ R + PEDAL_REST
    n = nor @ R
    for side in (1, -1):
        fl = np.array([side, 1, 1.0])
        f = df if side > 0 else df[:, ::-1]
        cc = col if side > 0 else col[:, ::-1]
        out.add((p * fl)[f], (n * fl)[f], cc, *rigid(len(f), "footL" if side > 0 else "footR"))


def place_hand(out: Mesh, target):
    lo, hi = WRIST + V(-0.08, -0.11, -0.05), WRIST + V(0.08, 0.05, 0.17)
    v, q = high_res("hand", hand_sdf, lo, hi, 0.0034)
    dv, df = decimate(v, q, target, symmetric=False)
    dv = project(hand_sdf, dv, 2)
    nor = gradient(hand_sdf, dv, 0.0015)
    c = dv[df].mean(1)
    cuff = c[:, 2] < WRIST[2] - 0.026
    col = face_rows([GLOVE, GRIPPER], cuff.astype(int))
    for side in (1, -1):
        fl = np.array([side, 1, 1.0])
        f = df if side > 0 else df[:, ::-1]
        out.add((dv * fl)[f], (nor * fl)[f], col, *rigid(len(f), "handL" if side > 0 else "handR"))


# ───────────────────────────── lofting (bike) ─────────────────────────────


def smooth_normals(P, F, crease=np.radians(38)):
    """Per-corner normals, faces meeting at more than `crease` stay sharp."""
    a, b, c = P[F[:, 0]], P[F[:, 1]], P[F[:, 2]]
    fn = np.cross(b - a, c - a)
    area = np.linalg.norm(fn, axis=1)
    fu = fn / np.maximum(area, 1e-12)[:, None]
    key = {}
    pos = np.round(P / 1e-5).astype(np.int64)
    ids = np.array([key.setdefault(tuple(p), len(key)) for p in pos])
    G = ids[F]
    by = {}
    for t in range(len(F)):
        for k in range(3):
            by.setdefault(G[t, k], []).append(t)
    out = np.zeros((len(F), 3, 3))
    cs = np.cos(crease)
    for t in range(len(F)):
        for k in range(3):
            fs = np.array(by[G[t, k]])
            m = fu[fs] @ fu[t] > cs
            n = fn[fs[m]].sum(0)
            ln = np.linalg.norm(n)
            out[t, k] = n / ln if ln > 1e-12 else fu[t]
    return out


def emit(out: Mesh, P, F, bone, mats, crease=np.radians(38)):
    """mats: one material or a list per face."""
    P, F = np.asarray(P, float), np.asarray(F, int)
    assert np.isfinite(P).all()
    A = np.linalg.norm(np.cross(P[F[:, 1]] - P[F[:, 0]], P[F[:, 2]] - P[F[:, 0]]), axis=1)
    ok = A > 1e-10
    F = F[ok]
    if isinstance(mats, tuple):
        rows = np.repeat(mat_row(mats)[None], len(F), 0)
    else:
        rows = np.stack([mat_row(m) for m, k in zip(mats, ok) if k])
    out.add(P[F], smooth_normals(P, F, crease), np.repeat(rows[:, None], 3, 1), *rigid(len(F), bone))


def loft(out, grid, bone, mat, closed=True, caps=(False, False), crease=np.radians(38), flip=False):
    """grid (rings, points, 3). mat = material or f(ring, point). Closed sections are turned outwards by volume."""
    r, n = grid.shape[:2]
    P = grid.reshape(-1, 3)
    F, M = [], []
    get = mat if callable(mat) else (lambda i, k: mat)
    for i in range(r - 1):
        for k in range(n if closed else n - 1):
            a, b = i * n + k, i * n + (k + 1) % n
            c, d = a + n, b + n
            for t in ((a, b, d), (a, d, c)):
                F.append(t)
                M.append(get(i, k))
    for end, i in ((0, 0), (1, r - 1)):
        if caps[end]:
            idx = [i * n + k for k in range(n)]
            for k in range(1, n - 1):
                t = (idx[0], idx[k + 1], idx[k]) if end == 0 else (idx[0], idx[k], idx[k + 1])
                F.append(t)
                M.append(get(min(i, r - 2), k))
    if closed:
        q = P[np.array(F)] - P.mean(0)
        flip = np.einsum("ij,ij->", q[:, 0], np.cross(q[:, 1], q[:, 2])) < 0
    if flip:
        F = [t[::-1] for t in F]
    emit(out, P, F, bone, M, crease)


Q = {"seg": 1.0}


def tube(out, path, a, b, bone, mat, seg=10, cap=True, side=None, n=None, square=0.0):
    """Tube through `path`; a = half-width along `side` (default x), b = half-depth. a, b scalars or per point."""
    path = np.asarray(path, float)
    if n:
        a = catmull(np.broadcast_to(np.asarray(a, float), (len(path),))[:, None], n)[:, 0]
        b = catmull(np.broadcast_to(np.asarray(b, float), (len(path),))[:, None], n)[:, 0]
        path = catmull(path, n)
    m = len(path)
    a, b = np.broadcast_to(np.asarray(a, float), (m,)), np.broadcast_to(np.asarray(b, float), (m,))
    seg = max(3, int(round(seg * Q["seg"])))
    T = np.gradient(path, axis=0) if m > 2 else np.repeat((path[-1] - path[0])[None], m, 0)
    T = T / np.linalg.norm(T, axis=1)[:, None]
    s0 = V(1, 0, 0) if side is None else np.asarray(side, float)
    rings = []
    for i in range(m):
        s0 = s = unit(s0 - (s0 @ T[i]) * T[i])  # carried along, so the section never twists
        f = np.cross(T[i], s)
        th = np.arange(seg) * 2 * np.pi / seg + np.pi / seg * (seg == 4)
        cx, sy = np.cos(th), np.sin(th)
        if square:
            e = 1 - square
            cx, sy = np.sign(cx) * np.abs(cx) ** e, np.sign(sy) * np.abs(sy) ** e
        rings.append(path[i] + cx[:, None] * a[i] * s + sy[:, None] * b[i] * f)
    loft(out, np.stack(rings), bone, mat, caps=(cap, cap), crease=np.radians(74))


def lathe(out, center, profile, bone, mat, seg):
    """Revolve (radius, x) rows about the x axis. mat = material or f(row, k)."""
    seg = max(8, int(round(seg * Q["seg"])))
    th = np.arange(seg) * 2 * np.pi / seg
    g = np.stack([
        np.stack([np.full(seg, x), np.cos(th) * r, np.sin(th) * r], 1) + center for r, x in profile
    ])  # fmt: skip
    loft(out, g, bone, mat, crease=np.radians(47))


def wheel(out, bone, c, rear, hi=True):
    R = WHEEL_R
    seg = 36
    if hi:
        prof = [(R - 0.050, 0.0), (R - 0.047, 0.0095), (R - 0.0225, 0.0128), (R - 0.012, 0.0142), (R - 0.004, 0.0098), (R, 0.0)]
        mats = [CARBON, CARBON, TAN, RUBBER, RUBBER]
        prof = prof + [(r, -x) for r, x in prof[-2::-1]]
        mats = mats + mats[::-1]
        lathe(out, c, prof, bone, lambda i, k: mats[i], seg)
        # hub: axle barrel and flanges
        w = 0.030
        hub = [(0.0, 0.050), (0.011, 0.049), (0.012, w + 0.004), (0.024, w + 0.002), (0.013, w - 0.006)]
        hub = hub + [(r, -x) for r, x in hub[::-1]]
        lathe(out, c, hub, bone, STEEL_DK, 8)
        if rear:
            cas = []
            for i in range(3):
                r = 0.028 + i * 0.0120
                x = -0.0445 + i * 0.0068
                cas += [(r - 0.001, x), (r, x + 0.0022)]
            lathe(out, c, [(0.010, -0.045), *cas, (0.010, -0.025)], bone, STEEL, 14)
        rot = [(0.070, 0.0395), (0.070, 0.0410), (0.053, 0.0410), (0.053, 0.0395)]
        lathe(out, c, rot + rot[:1], bone, STEEL, 16)
        for k in range(4):
            t = k * np.pi / 2 + 0.4
            d = V(0, np.cos(t), np.sin(t))
            tube(out, [c + V(0.040, 0, 0) + d * 0.012, c + V(0.0405, 0, 0) + d * 0.056], 0.0008, 0.004, bone, CARBON, seg=4,
                 cap=False)  # fmt: skip
    else:
        prof = [(R - 0.050, 0.0), (R - 0.026, 0.0125), (R - 0.012, 0.0135), (R, 0.0)]
        mats = [CARBON, TAN, RUBBER, RUBBER, TAN, CARBON]
        prof = prof + [(r, -x) for r, x in prof[-2::-1]]
        lathe(out, c, prof, bone, lambda i, k: mats[i], 24)
        lathe(out, c, [(0.0, -0.045), (0.045 if rear else 0.02, -0.03), (0.02, 0.03), (0.0, 0.045)], bone, STEEL_DK, 8)


def spokes(out):
    """Transparent layer: bladed spokes and the disc they blur into."""
    pos, col, uv, joints = [], [], [], []
    n = 20
    for bone, c in (("wheelF", FRONT), ("wheelR", REAR)):
        for k in range(n):
            t = 2 * np.pi * k / n
            sx = 1 if k % 2 else -1
            hub_t = t + (0.55 if (k // 2) % 2 else -0.55) * (1 if bone == "wheelR" else 0.0)
            a = c + V(0.028 * sx, np.cos(hub_t) * 0.023, np.sin(hub_t) * 0.023)
            r = WHEEL_R - 0.046
            b = c + V(0.002 * sx, np.cos(t) * r, np.sin(t) * r)
            w = unit(np.cross(b - a, V(1, 0, 0))) * 0.0016
            for tri in ((a - w, a + w, b + w), (a - w, b + w, b - w)):
                pos.append(tri)
                col.append([1.0] * 3)
                uv.append([(0, np.linalg.norm((p - c)[1:])) for p in tri])
                joints.append(B[bone])
        seg = 24
        rr = [0.024, 0.07, 0.15, WHEEL_R - 0.048]
        for i in range(3):
            for k in range(seg):
                q = []
                for r, kk in ((rr[i], k), (rr[i], k + 1), (rr[i + 1], k + 1), (rr[i + 1], k)):
                    t = 2 * np.pi * kk / seg
                    f = (r - rr[0]) / (rr[3] - rr[0])
                    q.append(c + V(0.012 * (1 - f) + 0.001, np.cos(t) * r, np.sin(t) * r))
                rs = (rr[i], rr[i], rr[i + 1], rr[i + 1])
                for tri in ((0, 1, 2), (0, 2, 3)):
                    pos.append([q[t] for t in tri])
                    col.append([1.0] * 3)
                    uv.append([(1, rs[t]) for t in tri])
                    joints.append(B[bone])
    P = np.array(pos, float)
    T = len(P)
    nor = np.zeros_like(P)
    nor[..., 0] = 1
    rows = np.zeros((T, 3, 7))
    rows[..., :3] = srgb(0x2A2C30)
    rows[..., 3] = 1
    rows[..., 4:6] = np.array(uv)
    rows[..., 6] = 1
    j = np.zeros((T, 3, 4), int)
    j[..., 0] = np.array(joints)[:, None]
    w = np.zeros((T, 3, 4))
    w[..., 0] = 1
    out.add(P, nor, rows, j, w)


# bike points
SEAT_DIR = unit(V(0, 0.9588, -0.284))
SEAT_TOP = BB + SEAT_DIR * 0.545
HT_TOP = STEER_TOP
HT_BOT = STEER_TOP - STEER_AXIS * 0.150
BAR = V(0, 0.878, 0.392)


def bike(out: Mesh, hi=True):
    wheel(out, "wheelF", FRONT, False, hi)
    wheel(out, "wheelR", REAR, True, hi)
    sg = 10 if hi else 6
    # frame
    dt_top = HT_BOT + STEER_AXIS * 0.022 + V(0, 0, -0.012)
    accent = lambda i, k: FRAME_C  # noqa: E731
    tube(out, [HT_BOT - STEER_AXIS * 0.004, HT_BOT + STEER_AXIS * 0.03, HT_TOP - STEER_AXIS * 0.03, HT_TOP],
         [0.0225, 0.020, 0.0185, 0.0195], [0.027, 0.028, 0.0255, 0.023], "frame", FRAME, seg=sg, cap=hi)  # fmt: skip
    dn = 7 if hi else 3
    tube(out, [dt_top, lp(dt_top, BB, 0.35), lp(dt_top, BB, 0.72), BB + V(0, 0.006, 0.012)],
         [0.0165, 0.0175, 0.021, 0.030], [0.026, 0.027, 0.026, 0.024], "frame",
         (lambda i, k: FRAME_C if 1 <= i <= 3 else FRAME) if hi else FRAME, seg=sg, n=dn, cap=False)  # fmt: skip
    tt_a = HT_TOP - STEER_AXIS * 0.020 + V(0, 0, -0.010)
    tt_b = SEAT_TOP - SEAT_DIR * 0.018
    tube(out, [tt_a, lp(tt_a, tt_b, 0.5) + V(0, 0.003, 0), tt_b], [0.0165, 0.0145, 0.0125], [0.020, 0.0165, 0.0145], "frame",
         FRAME, seg=sg, n=4 if hi else 2, cap=False)  # fmt: skip
    tube(out, [BB, lp(BB, SEAT_TOP, 0.35), SEAT_TOP], [0.024, 0.0145, 0.0145], [0.022, 0.023, 0.020], "frame", FRAME, seg=sg,
         n=4 if hi else 2, cap=True)  # fmt: skip
    if hi:
        lathe(out, BB, [(0.0, 0.044), (0.022, 0.044), (0.0225, 0.0), (0.022, -0.044), (0.0, -0.044)][::-1], "frame", FRAME, 12)
    for s in (1, -1):
        drop = REAR + V(0.062 * s, 0, 0)
        # chain stay, seat stay (dropped)
        tube(out, [BB + V(0.022 * s, -0.004, -0.012), BB + V(0.036 * s, 0.006, -0.10), lp(BB, REAR, 0.6) + V(0.047 * s, 0, 0), drop],
             [0.010, 0.009, 0.008, 0.007], [0.017, 0.014, 0.012, 0.010], "frame", FRAME, seg=max(6, sg - 2) if hi else 4,
             n=6 if hi else 3, cap=False)  # fmt: skip
        ss = BB + SEAT_DIR * 0.40
        tube(out, [ss + V(0.008 * s, 0, -0.012), ss + V(0.030 * s, -0.035, -0.055), lp(ss, REAR, 0.55) + V(0.044 * s, 0, 0), drop],
             [0.008, 0.0075, 0.007, 0.007], [0.012, 0.011, 0.010, 0.010], "frame", FRAME_C, seg=max(6, sg - 2) if hi else 4,
             n=6 if hi else 3, cap=False)  # fmt: skip
        if hi:
            tube(out, [drop + V(0.006 * s, 0, 0), drop - V(0.008 * s, 0, 0)], 0.013, 0.013, "frame", FRAME, seg=8, side=V(0, 1, 0))
        # fork
        crown = HT_BOT - STEER_AXIS * 0.012
        tip = FRONT + V(0.050 * s, 0, 0)
        mid = lp(crown, tip, 0.45) + V(0.012 * s, 0, -0.006)
        tube(out, [crown + V(0.010 * s, 0.006, 0), crown + V(0.028 * s, -0.030, 0.004), mid, tip],
             [0.013, 0.009, 0.0075, 0.0065], [0.021, 0.022, 0.018, 0.011], "steer",
             (lambda i, k: FRAME_C if i >= 2 else FRAME) if hi else FRAME_C, seg=max(6, sg - 2) if hi else 4,
             n=7 if hi else 3, cap=False)  # fmt: skip
    crown = HT_BOT - STEER_AXIS * 0.012
    tube(out, [crown + V(-0.034, -0.012, 0), crown + V(0, 0.008, 0), crown + V(0.034, -0.012, 0)], [0.022, 0.024, 0.022],
         [0.012, 0.016, 0.012], "steer", FRAME, seg=max(6, sg - 2) if hi else 4, side=V(0, 0, 1))  # fmt: skip

    # seat post, clamp, saddle
    post = BB + SEAT_DIR * 0.700
    tube(out, [SEAT_TOP - SEAT_DIR * 0.02, post], 0.0125, 0.0165, "frame", CARBON, seg=8 if hi else 5, cap=False)
    # length stations: z (from the nose), half width, y drop at the edge, crown height
    nose = V(0, 0.979, -0.155)
    st = [(0.000, 0.010, 0.012, -0.010), (-0.018, 0.018, 0.018, -0.003), (-0.070, 0.022, 0.022, 0.000), (-0.125, 0.032, 0.022, -0.001),
          (-0.175, 0.056, 0.022, -0.001), (-0.215, 0.070, 0.022, 0.003), (-0.245, 0.068, 0.020, 0.007), (-0.262, 0.045, 0.016, 0.006)]  # fmt: skip
    if not hi:
        st = [st[0], st[2], st[4], st[6], st[7]]
    ring = []
    m = 9 if hi else 6
    for dz, w, dp, cy in st:
        u = np.linspace(-1, 1, m)
        top = np.stack([u * w, 0.979 + cy - dp * np.abs(u) ** 2.6, np.full(m, nose[2] + dz)], 1)
        low = np.array([[w * 0.55, 0.979 + cy - dp - 0.012, nose[2] + dz], [-w * 0.55, 0.979 + cy - dp - 0.012, nose[2] + dz]])
        ring.append(np.vstack([top, low]))
    loft(out, np.stack(ring), "frame", CARBON, caps=(True, True), crease=np.radians(55))
    if hi:
        for s in (1, -1):
            tube(out, [V(0.012 * s, 0.958, -0.185), V(0.022 * s, 0.944, -0.235), V(0.022 * s, 0.944, -0.320), V(0.034 * s, 0.962, -0.385)],
                 0.0035, 0.0035, "frame", STEEL, seg=4, cap=False, side=V(1, 0.01, 0))  # fmt: skip
        tube(out, [V(-0.026, 0.944, -0.285), V(0.026, 0.944, -0.285)], 0.014, 0.010, "frame", CARBON, seg=6, side=V(0, 0, 1))
        # rear light under the saddle
        tube(out, [V(0, 0.905, -0.318), V(0, 0.865, -0.306)], 0.012, 0.010, "frame", LIGHT_RED, seg=6)

    # cockpit
    stem_a = STEER_TOP + STEER_AXIS * 0.030
    tube(out, [STEER_TOP - STEER_AXIS * 0.002, STEER_TOP + STEER_AXIS * 0.048], 0.0165, 0.018, "steer", CARBON, seg=8 if hi else 5)
    tube(out, [stem_a, BAR], [0.0165, 0.0165], [0.017, 0.0145], "steer", CARBON, seg=8 if hi else 5, square=0.3)
    for s in (1, -1):
        top = [BAR, BAR + V(0.050 * s, 0, 0), BAR + V(0.150 * s, 0.001, -0.004), BAR + V(0.196 * s, 0.001, 0.010),
               BAR + V(0.205 * s, -0.002, 0.045), BAR + V(0.207 * s, -0.022, 0.080), BAR + V(0.210 * s, -0.062, 0.090),
               BAR + V(0.213 * s, -0.103, 0.066), BAR + V(0.215 * s, -0.122, 0.022), BAR + V(0.217 * s, -0.127, -0.040)]  # fmt: skip
        ra = [0.0158, 0.0150, 0.0135, 0.0135, 0.0135, 0.0130, 0.0128, 0.0128, 0.0128, 0.0128]
        rb = [0.0158, 0.0105, 0.0095, 0.0125, 0.0132, 0.0130, 0.0128, 0.0128, 0.0128, 0.0128]
        tube(out, top, ra, rb, "steer", (lambda i, k: CARBON if i < 4 else TAPE) if hi else TAPE, seg=6 if hi else 4,
             n=16 if hi else 7, side=V(0, 0.35, 1))  # fmt: skip
        # hood and lever
        hx = 0.2055 * s
        tube(out, [V(hx, 0.873, 0.430), V(hx, 0.886, 0.462), V(hx * 0.985, 0.896, 0.500), V(hx * 0.98, 0.916, 0.527), V(hx * 0.98, 0.928, 0.532)],
             [0.013, 0.0155, 0.0155, 0.0135, 0.008], [0.014, 0.018, 0.020, 0.016, 0.010], "steer", CARBON if hi else TAPE,
             seg=7 if hi else 4)  # fmt: skip
        if hi:
            tube(out, [V(hx * 0.98, 0.896, 0.527), V(hx * 0.99, 0.860, 0.535), V(hx * 1.0, 0.818, 0.522), V(hx * 1.02, 0.786, 0.502)],
                 [0.007, 0.0075, 0.0065, 0.005], [0.0055, 0.004, 0.0035, 0.003], "steer", STEEL_DK, seg=5)  # fmt: skip
    if hi:
        # bike computer on an out-front mount
        tube(out, [BAR + V(0.0, 0.006, 0.012), BAR + V(0, 0.014, 0.05)], 0.006, 0.003, "steer", CARBON, seg=4, cap=False)
        c = BAR + V(0, 0.020, 0.070)
        tube(out, [c + V(0, -0.004, -0.040), c + V(0, -0.004, 0.040)], 0.025, 0.007, "steer", CARBON, seg=4, square=0.0)
        p = c + V(0, 0.0014, 0)
        g = np.array([[p + V(sx * 0.0145, 0, sz * 0.031) for sx in (-1, 1)] for sz in (1, -1)])
        loft(out, g, "steer", SCREEN, closed=False)

    # drivetrain (right side = -x)
    arms = [(1, "pedalL"), (-1, "pedalR")]
    for s, ped in arms:
        # rest: left arm forward (-90° from the right one)
        d = V(0, 1, 0) * (1 if s < 0 else -1)
        a = BB + V(0.052 * s, 0, 0)
        b = BB + V(0.074 * s, 0, 0) + d * CRANK
        tube(out, [a - d * 0.012, a + d * 0.02, lp(a, b, 0.55) + V(0.006 * s, 0, 0), b, b + d * 0.013],
             [0.009, 0.010, 0.0075, 0.007, 0.006], [0.017, 0.019, 0.0125, 0.0125, 0.007], "crank", STEEL_DK if hi else CARBON,
             seg=8 if hi else 4)  # fmt: skip
        # pedal: axle origin at crank tip, platform + cleat side; stored at BB (crank angle 0 of the bone)
        o = BB + V(PEDAL_X * s, 0, 0)
        tube(out, [o + V(-0.046 * s, 0, 0), o + V(0.024 * s, 0, 0)], 0.0065, 0.0065, ped, STEEL, seg=6 if hi else 3, side=V(0, 1, 0))
        tube(out, [o + V(0, 0.001, -0.040), o + V(0, 0.002, -0.010), o + V(0, 0.002, 0.030), o + V(0, 0.000, 0.052)],
             [0.024, 0.031, 0.030, 0.018], [0.009, 0.0085, 0.0085, 0.006], ped, CARBON, seg=6 if hi else 4)  # fmt: skip
    ring_x = -0.0445
    if hi:
        for r, x in ((0.104, ring_x - 0.004), (0.080, ring_x + 0.004)):
            prof = [(r - 0.018, x - 0.0014), (r, x - 0.0014), (r, x + 0.0014), (r - 0.018, x + 0.0014)]
            lathe(out, BB, prof + prof[:1], "crank", STEEL if r > 0.1 else STEEL_DK, 28 if r > 0.1 else 16)
        for k in range(4):
            t = np.pi / 4 + k * np.pi / 2
            d = V(0, np.cos(t), np.sin(t))
            tube(out, [BB + V(ring_x - 0.006, 0, 0) + d * 0.010, BB + V(ring_x - 0.004, 0, 0) + d * 0.090], [0.004, 0.003],
                 [0.012, 0.009], "crank", CARBON, seg=5, cap=False)  # fmt: skip
        # chain: upper run, lower run over the two jockey wheels
        rc = 0.037
        cx = -0.040
        up_a, up_b = BB + V(ring_x - 0.004, 0.103, -0.005), REAR + V(cx, rc, -0.004)
        j1, j2 = REAR + V(cx, -0.062, 0.010), REAR + V(cx, -0.108, 0.034)
        wrap = [REAR + V(cx, rc * np.cos(t), -rc * np.sin(t)) for t in np.radians([0, 45, 90, 135, 180])]
        chain = [up_a, *wrap, j1 + V(0, 0.004, 0.012), j1 + V(0, -0.012, 0.004), j2 + V(0, 0.0, -0.013), j2 + V(0, -0.013, 0.004),
                 BB + V(ring_x - 0.004, -0.1035, -0.010)]  # fmt: skip
        tube(out, chain, 0.0032, 0.0045, "frame", CHAIN, seg=4, cap=False)
        wrapf = [BB + V(ring_x - 0.004, 0.1035 * np.cos(t), 0.1035 * np.sin(t)) for t in np.radians(np.linspace(-4, 184, 9))]
        tube(out, wrapf, 0.0032, 0.0045, "frame", CHAIN, seg=4, cap=False)
        for j in (j1, j2):
            lathe(out, j, [(0.0, 0.004), (0.0125, 0.003), (0.0125, -0.003), (0.0, -0.004)][::-1], "frame", CARBON, 8)
        tube(out, [REAR + V(-0.060, -0.004, 0), REAR + V(-0.066, -0.040, 0.004), j1 + V(-0.016, 0.006, 0)], [0.007, 0.012, 0.008],
             [0.010, 0.015, 0.012], "frame", CARBON, seg=6)  # fmt: skip
        tube(out, [j1 + V(-0.009, 0.010, 0), j2 + V(-0.009, -0.010, 0)], 0.002, 0.010, "frame", CARBON, seg=4)
        # front derailleur cage
        tube(out, [BB + V(ring_x - 0.012, 0.100, -0.030), BB + V(ring_x - 0.012, 0.112, 0.012)], 0.0015, 0.010, "frame", STEEL_DK, seg=4)
        # disc calipers
        tube(out, [REAR + V(0.046, 0.030, 0.050), REAR + V(0.046, 0.010, 0.082)], 0.012, 0.014, "frame", CARBON, seg=6)
        tube(out, [FRONT + V(0.044, 0.035, -0.052), FRONT + V(0.044, 0.075, -0.052)], 0.012, 0.014, "steer", CARBON, seg=6)
    else:
        lathe(out, BB, [(0.0, ring_x - 0.006), (0.104, ring_x - 0.004), (0.0, ring_x + 0.004)][::-1], "crank", STEEL_DK, 14)

    # bottles
    dt_dir = unit(BB - dt_top)
    dn_out = unit(np.cross(V(1, 0, 0), dt_dir))
    if dn_out[1] < 0:
        dn_out = -dn_out
    b1 = lp(dt_top, BB, 0.42) + dn_out * 0.066
    st_out = V(0, 0.284, 0.9588)
    b2 = BB + SEAT_DIR * 0.135 + st_out * 0.062
    for base, ax, body, lid in ((b1 + dt_dir * 0.155, -dt_dir, BOTTLE, BOTTLE_C), (b2, SEAT_DIR, BOTTLE_C, BOTTLE)):
        prof = [(0.000, 0.030), (0.006, 0.0360), (0.105, 0.0360), (0.116, 0.0325), (0.126, 0.0355), (0.150, 0.0345), (0.160, 0.022),
                (0.166, 0.010), (0.182, 0.009)]  # fmt: skip
        if not hi:
            prof = [(0, 0.035), (0.14, 0.035), (0.165, 0.015)]
        tube(out, [base + ax * h for h, _ in prof], [r for _, r in prof], [r for _, r in prof], "frame",
             (lambda i, k, b=body, li=lid: b if i < 4 else li) if hi else body, seg=9 if hi else 5)  # fmt: skip
        if hi:
            back = -(dn_out if ax is not SEAT_DIR else st_out)
            for s in (1, -1):
                tube(out, [base + ax * 0.10 + back * 0.036 + V(0.010 * s, 0, 0), base + ax * 0.075 + V(0.0375 * s, 0, 0),
                           base + ax * 0.02 - back * 0.030 + V(0.022 * s, 0, 0), base - ax * 0.002 - back * 0.010 + V(0.012 * s, 0, 0)],
                     0.0022, 0.005, "frame", CARBON, seg=4, n=5, cap=False)  # fmt: skip


# ───────────────────────────── occlusion, export ─────────────────────────────


def bake_occlusion(m: Mesh, strength=0.62, reach=0.22, rays=40):
    pos, nor, col, _, _ = m.arrays()
    key, inv = np.unique(np.round(np.hstack([pos, nor * 0.2]), 4), axis=0, return_inverse=True)
    inv = inv.ravel()
    first = np.zeros(len(key), int)
    first[inv] = np.arange(len(pos))
    tris = np.arange(len(pos)).reshape(-1, 3)
    bvh = BVHTree.FromPolygons([Vector(p) for p in pos], tris.tolist())
    i = np.arange(rays) + 0.5
    ph = np.pi * (1 + 5**0.5) * i
    z = np.sqrt(1 - i / rays)  # cosine weighted
    r = np.sqrt(i / rays)
    dirs = np.stack([r * np.cos(ph), r * np.sin(ph), z], 1)
    ao = np.ones(len(key))
    for n, f in enumerate(first):
        nn = unit(nor[f])
        a = unit(np.cross(nn, V(0, 1, 0) if abs(nn[1]) < 0.9 else V(1, 0, 0)))
        b = np.cross(nn, a)
        D = dirs @ np.stack([a, b, nn])
        o = Vector(pos[f] + nn * 0.004)
        s = 0.0
        for d in D:
            hit = bvh.ray_cast(o, Vector(d), reach)
            if hit[0] is not None:
                s += 1 - (hit[3] / reach) ** 1.0 * 0.8
        ao[n] = 1 - s / rays
    ao = 1 - strength * (1 - np.clip(ao, 0, 1)) ** 0.9
    k = 0
    a = ao[inv].reshape(-1, 3)
    for p in m.parts:
        n = len(p[0])
        p[2][..., :3] *= a[k : k + n, :, None]
        k += n


def glb(path, meshes, extras):
    blob = bytearray()
    views, accs, gm, nodes = [], [], [], []

    def acc(a, ctype, typ, norm=False, target=34962, stride=None, minmax=False):
        while len(blob) % 4:
            blob.append(0)
        o = len(blob)
        blob.extend(a.tobytes())
        v = dict(buffer=0, byteOffset=o, byteLength=a.nbytes, target=target)
        if stride:
            v["byteStride"] = stride
        views.append(v)
        d = dict(bufferView=len(views) - 1, componentType=ctype, count=len(a), type=typ)
        if norm:
            d["normalized"] = True
        if minmax:
            d["min"], d["max"] = a.min(0).tolist(), a.max(0).tolist()
        accs.append(d)
        return len(accs) - 1

    for name, m in meshes:
        pos, nor, col, joints, weights = m.arrays()
        q = lambda a: np.clip(np.round(a * 255), 0, 255).astype(np.uint8)  # noqa: E731
        p = pos.astype(np.float32)
        n8 = np.clip(np.round(nor * 127), -127, 127).astype(np.int8)
        # square-root coding keeps dark tones apart in 8 bits; the shader squares it
        c = col.copy()
        c[:, :3] = np.sqrt(np.clip(c[:, :3], 0, 1))
        c8 = q(c[:, :4])
        uv = np.clip(np.round(col[:, 4:6] * 65535), 0, 65535).astype(np.uint16)
        w8 = np.round(weights * 255).astype(int)
        w8[np.arange(len(w8)), np.argmax(weights, 1)] += 255 - w8.sum(1)
        w8 = w8.astype(np.uint8)
        j8 = np.where(w8 > 0, joints, 0).astype(np.uint8)
        key = np.hstack([np.round(p * 20000).astype(np.int64), n8, c8, uv, j8, w8])
        _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
        order = np.argsort(np.argsort(first))
        first = np.sort(first)
        idx = order[inv.ravel()].astype(np.uint16)
        assert len(first) < 65536
        n4 = np.zeros((len(first), 4), np.int8)
        n4[:, :3] = n8[first]
        prim = dict(
            attributes=dict(
                POSITION=acc(p[first], 5126, "VEC3", minmax=True),
                NORMAL=acc(n4, 5120, "VEC3", True, stride=4),
                COLOR_0=acc(c8[first], 5121, "VEC4", True),
                TEXCOORD_0=acc(uv[first], 5123, "VEC2", True),
                JOINTS_0=acc(j8[first], 5121, "VEC4"),
                WEIGHTS_0=acc(w8[first], 5121, "VEC4", True),
            ),
            indices=acc(idx, 5123, "SCALAR", target=34963),
        )
        nodes.append(dict(name=name, mesh=len(gm)))
        gm.append(dict(name=name, primitives=[prim]))
        print(f"  {name}: {len(idx) // 3} triangles, {len(first)} vertices")
    while len(blob) % 4:
        blob.append(0)
    js = dict(
        asset=dict(version="2.0", generator="VeloStube tools/world-assets/cyclist.py"),
        extensionsUsed=["KHR_mesh_quantization"], extensionsRequired=["KHR_mesh_quantization"],
        scene=0, scenes=[dict(nodes=list(range(len(nodes))), extras=extras)], nodes=nodes, meshes=gm,
        accessors=accs, bufferViews=views, buffers=[dict(byteLength=len(blob))],
    )  # fmt: skip
    j = json.dumps(js, separators=(",", ":")).encode()
    j += b" " * (-len(j) % 4)
    with open(path, "wb") as fh:
        fh.write(struct.pack("<4sII", b"glTF", 2, 12 + 8 + len(j) + 8 + len(blob)))
        fh.write(struct.pack("<I4s", len(j), b"JSON") + j)
        fh.write(struct.pack("<I4s", len(blob), b"BIN\0") + bytes(blob))
    print(f"  {os.path.basename(path)}: {os.path.getsize(path) / 1024:.0f} KB")


def preview(m: Mesh, folder, views):
    pos, nor, col, _, _ = m.arrays()
    me = bpy.data.meshes.new("p")
    me.from_pydata(pos.tolist(), [], np.arange(len(pos)).reshape(-1, 3).tolist())
    at = me.color_attributes.new("c", "FLOAT_COLOR", "CORNER")
    rc = np.array(srgb(0xE63946))
    c = col[:, :3] * (1 - col[:, 3:4] + col[:, 3:4] * rc)
    at.data.foreach_set("color", np.hstack([c, np.ones((len(c), 1))]).astype(np.float32).ravel())
    for p in me.polygons:
        p.use_smooth = True
    me.normals_split_custom_set([tuple(n) for n in nor])
    ob = bpy.data.objects.new("p", me)
    bpy.context.collection.objects.link(ob)
    mt = bpy.data.materials.new("p")
    mt.use_nodes = True
    nt = mt.node_tree
    a = nt.nodes.new("ShaderNodeVertexColor")
    a.layer_name = "c"
    bs = nt.nodes["Principled BSDF"]
    bs.inputs["Roughness"].default_value = 0.55
    nt.links.new(a.outputs["Color"], bs.inputs["Base Color"])
    me.materials.append(mt)
    sc = bpy.context.scene
    setup_cycles(12, transparent=False, threads=2)
    w = bpy.data.worlds.new("w")
    w.use_nodes = True
    w.node_tree.nodes["Background"].inputs[0].default_value = (0.5, 0.65, 0.9, 1)
    w.node_tree.nodes["Background"].inputs[1].default_value = 0.8
    sc.world = w
    sun = bpy.data.objects.new("s", bpy.data.lights.new("s", "SUN"))
    sun.data.energy = 3
    sun.data.angle = 0.05
    sun.rotation_mode = "QUATERNION"
    sun.rotation_quaternion = Vector((-0.5, 0.7, -0.4)).to_track_quat("Z", "Y")
    bpy.context.collection.objects.link(sun)
    cam = bpy.data.objects.new("c", bpy.data.cameras.new("c"))
    bpy.context.collection.objects.link(cam)
    sc.camera = cam
    sc.render.resolution_x, sc.render.resolution_y = 640, 640
    all_views = {
        "back": (V(0.3, 1.9, -4.5), V(0, 0.9, 0), 70),
        "side": (V(-5, 1.2, 0.0), V(0, 0.88, 0), 75),
        "left": (V(5, 1.2, 0.0), V(0, 0.88, 0), 75),
        "front": (V(1.4, 1.5, 4.5), V(0, 0.9, 0), 70),
        "torso": (V(-0.9, 2.1, -1.9), V(0, 1.2, -0.05), 70),
        "legs": (V(-1.8, 0.8, -1.5), V(0, 0.65, -0.15), 70),
        "hands": (V(0.9, 1.35, 1.2), V(0.12, 0.92, 0.42), 80),
        "wheel": (V(-1.3, 0.5, 0.9), V(0, 0.335, 0.497), 80),
        "head": (V(0.7, 1.65, 0.9), V(0, 1.55, 0.25), 80),
        "headback": (V(-0.5, 1.9, -0.7), V(0, 1.58, 0.2), 80),
    }
    for v in views:
        e, t, lens = all_views[v]
        cam.location = e
        z = unit(e - t)
        x = unit(np.cross(UP, z))
        y = np.cross(z, x)
        from mathutils import Matrix

        cam.matrix_world = Matrix([[*(x[i], y[i], z[i]), e[i]] for i in range(3)] + [[0, 0, 0, 1]])
        cam.data.lens = lens
        sc.render.filepath = os.path.join(folder, f"{v}.png")
        bpy.ops.render.render(write_still=True)


def main():
    reset()
    hero = Mesh()
    build_body(hero, 2800)
    build_head(hero, 700, 300)
    place_foot(hero, 300)
    place_hand(hero, 400)
    rider = hero.tris
    bike(hero)
    print(f"  rider {rider}, bike {hero.tris - rider}")
    bake_occlusion(hero)
    if "--preview" in sys.argv:
        i = sys.argv.index("--preview")
        spokes(hero)
        hero.parts[-1][2][..., 3:6] = 0
        k = hero.parts[-1]
        hero.parts[-1] = tuple(a[:40] for a in k)
        preview(hero, sys.argv[i + 1], sys.argv[i + 2].split(",") if len(sys.argv) > i + 2 else ["back", "side"])
        return
    lod = Mesh()
    Q["seg"] = 1.0
    build_body(lod, 640, detail=False)
    build_head(lod, 110, 130, detail=False)
    place_foot(lod, 50)
    place_hand(lod, 50)
    bike(lod, hi=False)
    bake_occlusion(lod, rays=24)
    sp = Mesh()
    spokes(sp)
    rest = {k: [round(float(x), 5) for x in v] for k, v in REST.items()}
    glb(out("cyclist.glb"), [("hero", hero), ("lod", lod), ("spokes", sp)], dict(rest=rest))


main()
