"""Modelling kit for fauna.py and props.py: smooth-union SDF bodies -> surface nets -> decimated low-poly meshes with
SDF normals, crisp colour borders cut along iso-lines, small hard-surface helpers and a compact GLB writer.

Everything here works in the three.js frame (metres, +x = the model's left, +y up, +z forward).
Attributes: COLOR_0 (linear), _PART (which bone), _W (0..1 = first joint, 1..2 = second joint, see fauna.ts) and
optionally _GLOSS (0..1 clear coat).
"""

from __future__ import annotations

import json
import math
import struct

import bpy
import numpy as np

from common import srgb

V3 = np.ndarray


def smoothstep(a: float, b: float, x):
    t = np.clip((np.asarray(x, float) - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def mix(a, b, t):
    t = np.asarray(t)
    if t.ndim == 1:
        t = t[:, None]
    return np.asarray(a) * (1 - t) + np.asarray(b) * t


def rot(rx=0.0, ry=0.0, rz=0.0) -> np.ndarray:
    """Degrees, applied z then y then x -> column-vector matrix."""
    rx, ry, rz = map(math.radians, (rx, ry, rz))
    cx, sx, cy, sy, cz, sz = math.cos(rx), math.sin(rx), math.cos(ry), math.sin(ry), math.cos(rz), math.sin(rz)
    X = np.array([[1, 0, 0], [0, cx, -sx], [0, sx, cx]])
    Y = np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]])
    Z = np.array([[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]])
    return X @ Y @ Z


def smin(a, b, k):
    if k <= 0:
        return np.minimum(a, b)
    h = np.maximum(k - np.abs(a - b), 0) / k
    return np.minimum(a, b) - h * h * k * 0.25


# ---- SDF bodies ----


class Sdf:
    """Blend of primitives. `mirror` primitives exist on both sides (evaluated on |x|)."""

    def __init__(self):
        self.prims = []
        self.lo = np.full(3, 1e9)
        self.hi = np.full(3, -1e9)

    def _add(self, f, pts, r, k, part, mirror, op):
        self.prims.append((f, k, part, mirror, op))
        if op == "sub":
            return
        pts = np.atleast_2d(pts)
        lo, hi = pts.min(0) - r, pts.max(0) + r
        if mirror:
            m = max(abs(lo[0]), abs(hi[0]))
            lo[0], hi[0] = -m, m
        self.lo, self.hi = np.minimum(self.lo, lo), np.maximum(self.hi, hi)

    def ell(self, c, r, k=0.06, part=0, mirror=True, r3=None, op="add"):
        c, r = np.array(c, float), np.array(r, float) * np.ones(3)
        R = r3 if r3 is not None else np.eye(3)

        def f(P):
            q = (P - c) @ R
            k0 = np.linalg.norm(q / r, axis=1)
            k1 = np.linalg.norm(q / (r * r), axis=1)
            return k0 * (k0 - 1) / np.maximum(k1, 1e-9)

        self._add(f, c, r.max(), k, part, mirror, op)
        return self

    def chain(self, pts, radii, k=0.06, part=0, mirror=True, op="add", kin=0.02):
        """Tapered limb through points; a radius is r or (r, sx) with sx = lateral (x) squash."""
        pts = np.array(pts, float)
        rs = np.array([(x, 1.0) if np.isscalar(x) else x for x in radii], float)

        def f(P):
            d = None
            for a, b, ra, rb in zip(pts[:-1], pts[1:], rs[:-1], rs[1:]):
                ba = b - a
                h = np.clip((P - a) @ ba / (ba @ ba), 0, 1)
                q = P - a - h[:, None] * ba
                sx = ra[1] + (rb[1] - ra[1]) * h
                q[:, 0] /= sx
                di = (np.linalg.norm(q, axis=1) - (ra[0] + (rb[0] - ra[0]) * h)) * np.minimum(sx, 1)
                d = di if d is None else smin(d, di, kin)
            return d

        self._add(f, pts, (rs[:, 0] * np.maximum(rs[:, 1], 1)).max(), k, part, mirror, op)
        return self

    def box(self, c, half, round_=0.02, k=0.02, part=0, mirror=True, r3=None, op="add"):
        c, half = np.array(c, float), np.array(half, float)
        R = r3 if r3 is not None else np.eye(3)

        def f(P):
            q = np.abs((P - c) @ R) - (half - round_)
            return np.linalg.norm(np.maximum(q, 0), axis=1) + np.minimum(q.max(1), 0) - round_

        self._add(f, c, np.linalg.norm(half), k, part, mirror, op)
        return self

    def __call__(self, P, groups=False):
        P = np.asarray(P, float)
        M = P.copy()
        M[:, 0] = np.abs(M[:, 0])
        d = np.full(len(P), 1e3)
        by = {}
        for f, k, part, mirror, op in self.prims:
            di = f(M if mirror else P)
            if op == "sub":
                d = -smin(-d, di, k)
                continue
            d = smin(d, di, k)
            if groups:
                by[part] = np.minimum(by.get(part, 1e3), di)
        d = np.maximum(d, -P[:, 1] + self.floor) if self.floor is not None else d
        return (d, by) if groups else d

    floor = None

    def normal(self, P, e=0.004):
        n = np.empty_like(P)
        for i in range(3):
            o = np.zeros(3)
            o[i] = e
            n[:, i] = self(P + o) - self(P - o)
        return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)

    def part(self, P):
        _, by = self(P, groups=True)
        keys = list(by)
        return np.array(keys)[np.argmin(np.stack([by[k] for k in keys]), 0)]


def surface_nets(f, lo, hi, res):
    """Quad mesh of f = 0, symmetric in x when the box is."""
    n = np.maximum(np.ceil((hi - lo) / res).astype(int) + 3, 4)
    n[0] += n[0] % 2  # even: one layer of cells sits exactly on the symmetry plane
    c = (lo + hi) / 2
    ax = [c[i] + (np.arange(n[i]) - (n[i] - 1) / 2) * res for i in range(3)]
    D = np.empty(tuple(n), np.float32)
    Y, Z = np.meshgrid(ax[1], ax[2], indexing="ij")
    flat = np.stack([np.zeros(Y.size), Y.ravel(), Z.ravel()], 1)
    for i, x in enumerate(ax[0]):
        flat[:, 0] = x
        D[i] = f(flat).reshape(n[1], n[2])
    S = D < 0
    corners = [(a, b, c) for a in (0, 1) for b in (0, 1) for c in (0, 1)]
    cell = lambda A, o: A[o[0] : n[0] - 1 + o[0], o[1] : n[1] - 1 + o[1], o[2] : n[2] - 1 + o[2]]
    cnt = sum(cell(S, o).astype(np.int8) for o in corners)
    act = (cnt > 0) & (cnt < 8)
    idx = np.full(act.shape, -1)
    idx[act] = np.arange(act.sum())
    I = np.stack(np.nonzero(act), 1)
    acc, num = np.zeros((len(I), 3)), np.zeros(len(I))
    for a in range(8):
        for b in range(a + 1, 8):
            oa, ob = np.array(corners[a]), np.array(corners[b])
            if np.abs(oa - ob).sum() != 1:
                continue
            da, db = D[tuple((I + oa).T)], D[tuple((I + ob).T)]
            m = (da < 0) != (db < 0)
            t = np.where(m, da / np.where(m, da - db, 1), 0)
            acc += (oa + (ob - oa) * t[:, None]) * m[:, None]
            num += m
    V = np.stack([ax[i][0] for i in range(3)]) + (I + acc / num[:, None]) * res
    quads = []
    for axis in range(3):
        o = [0, 0, 0]
        o[axis] = 1
        a = S[: n[0] - o[0], : n[1] - o[1], : n[2] - o[2]]
        b = S[o[0] :, o[1] :, o[2] :]
        e = np.stack(np.nonzero(a != b), 1)
        u, v = (axis + 1) % 3, (axis + 2) % 3
        e = e[(e[:, u] > 0) & (e[:, v] > 0) & (e[:, u] < n[u] - 1) & (e[:, v] < n[v] - 1)]
        du, dv = np.eye(3, dtype=int)[u], np.eye(3, dtype=int)[v]
        q = np.stack([idx[tuple((e - du - dv).T)], idx[tuple((e - dv).T)], idx[tuple(e.T)], idx[tuple((e - du).T)]], 1)
        flip = ~a[tuple(e.T)]
        q[flip] = q[flip][:, ::-1]
        quads.append(q)
    return V, np.concatenate(quads)


def _bl_mesh(V, F):
    me = bpy.data.meshes.new("m")
    me.from_pydata(V.tolist(), [], F.tolist())
    ob = bpy.data.objects.new("m", me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def _bl_read(ob):
    dg = bpy.context.evaluated_depsgraph_get()
    dg.update()
    ev = ob.evaluated_get(dg)
    me = ev.to_mesh()
    me.calc_loop_triangles()
    V = np.empty(len(me.vertices) * 3)
    me.vertices.foreach_get("co", V)
    F = np.empty(len(me.loop_triangles) * 3, int)
    me.loop_triangles.foreach_get("vertices", F)
    ev.to_mesh_clear()
    me0 = ob.data
    bpy.data.objects.remove(ob)
    bpy.data.meshes.remove(me0)
    return V.reshape(-1, 3), F.reshape(-1, 3)


def _collapse(V, F, tris):
    ob = _bl_mesh(V, F)
    m = ob.modifiers.new("d", "DECIMATE")
    m.ratio = min(1.0, tris / (len(F) * (2 if F.shape[1] == 4 else 1)))
    m.use_collapse_triangulate = True
    return _bl_read(ob)


def decimate(V, F, tris, sym=True):
    """Quadric collapse. Symmetric bodies: one half is reduced and mirrored (the modifier's own option gets stuck)."""
    if not sym:
        return _collapse(V, F, tris)
    eps = 1e-5
    F = F[(V[F][:, :, 0] > -eps).all(1)]
    used, inv = np.unique(F, return_inverse=True)
    V, F = V[used], inv.reshape(F.shape)
    P, T = _collapse(V, F, tris // 2)
    # rim back onto the symmetry plane
    e = np.sort(np.vstack([T[:, [0, 1]], T[:, [1, 2]], T[:, [2, 0]]]), 1)
    u, c = np.unique(e, axis=0, return_counts=True)
    rim = np.unique(u[c == 1])
    P[rim, 0] = 0
    P[:, 0] = np.maximum(P[:, 0], 0)
    n = len(P)
    other = np.arange(n) + n
    other[rim] = rim
    P2 = np.vstack([P, P * [-1, 1, 1]])
    T2 = np.vstack([T, other[T][:, ::-1]])
    used, inv = np.unique(T2, return_inverse=True)
    return P2[used], inv.reshape(-1, 3)


# ---- meshes ----


class Mesh:
    """Triangle soup with shared vertices: P, N, C (linear rgb), part, w; F indexes them."""

    def __init__(self, P, F, N=None, C=None, part=0, w=0.0):
        self.P = np.asarray(P, float).reshape(-1, 3)
        self.F = np.asarray(F, int).reshape(-1, 3)
        n = len(self.P)
        self.N = np.asarray(N, float) if N is not None else vertex_normals(self.P, self.F)
        self.C = np.ones((n, 3)) * (np.asarray(C, float) if C is not None else 1.0)
        self.part = np.ones(n) * part
        self.w = np.ones(n) * w

    @property
    def tris(self):
        return len(self.F)

    def xform(self, R=None, t=(0, 0, 0), s=1.0):
        R = np.eye(3) if R is None else R
        s = np.ones(3) * s
        self.P = (self.P * s) @ R.T + np.asarray(t, float)
        self.N = (self.N / s) @ R.T
        self.N /= np.maximum(np.linalg.norm(self.N, axis=1, keepdims=True), 1e-9)
        if np.prod(s) < 0:
            self.F = self.F[:, ::-1]
        return self

    def copy(self):
        m = Mesh(self.P.copy(), self.F.copy(), self.N.copy(), self.C.copy())
        m.part, m.w = self.part.copy(), self.w.copy()
        return m

    def mirror(self, parts=None):
        """Copy on the other side; `parts` maps part ids (left -> right)."""
        m = self.copy().xform(s=(-1, 1, 1))
        for a, b in (parts or {}).items():
            sel = np.floor(self.part) == a
            m.part[sel] += b - a
        return m

    def rig(self, part, w=0.0):
        self.part = self.part - np.floor(self.part) + part
        self.w = np.asarray(w(self.P) if callable(w) else np.ones(len(self.P)) * w, float)
        return self

    def set_gloss(self, g):
        """Clear-coat strength 0..1; travels in the fraction of `part` until the GLB is written."""
        self.part = np.floor(self.part) + 0.499 * np.clip(g, 0, 1)
        return self

    def color(self, c):
        self.C = np.ones_like(self.P) * (np.asarray(c(self.P, self.N)) if callable(c) else np.asarray(c))
        return self

    def shade(self, f):
        self.C = self.C * np.asarray(f(self.P, self.N) if callable(f) else f).reshape(-1, 1)
        return self

    def double(self):
        """Add back faces with flipped normals (thin sheets under a front-sided material)."""
        n = len(self.P)
        b = self.copy()
        self.P, self.N = np.vstack([self.P, b.P]), np.vstack([self.N, -b.N])
        self.C, self.F = np.vstack([self.C, b.C]), np.vstack([self.F, b.F[:, ::-1] + n])
        self.part, self.w = np.tile(self.part, 2), np.tile(self.w, 2)
        return self


def merge(*ms) -> Mesh:
    ms = [m for m in ms if m is not None]
    out = Mesh(np.vstack([m.P for m in ms]), np.zeros((0, 3), int), np.vstack([m.N for m in ms]))
    out.C = np.vstack([m.C for m in ms])
    out.part = np.concatenate([m.part for m in ms])
    out.w = np.concatenate([m.w for m in ms])
    off = np.cumsum([0] + [len(m.P) for m in ms[:-1]])
    out.F = np.vstack([m.F + o for m, o in zip(ms, off)])
    return out


def face_normals(P, F):
    return np.cross(P[F[:, 1]] - P[F[:, 0]], P[F[:, 2]] - P[F[:, 0]])


def vertex_normals(P, F):
    n = np.zeros_like(P)
    fn = face_normals(P, F)
    for i in range(3):
        np.add.at(n, F[:, i], fn)
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)


def crease(m: Mesh, deg=35.0) -> Mesh:
    """Smooth normals that break at edges sharper than `deg`; vertices are welded by position first."""
    key = np.round(m.P * 1e5).astype(np.int64)
    _, weld = np.unique(key, axis=0, return_inverse=True)
    weld = weld.ravel()
    fn = face_normals(m.P, m.F)
    ln = np.linalg.norm(fn, axis=1)
    keep = ln > 1e-10
    F, fn, ln = m.F[keep], fn[keep], ln[keep]
    un = fn / ln[:, None]
    corner_v = F.ravel()
    corner_f = np.repeat(np.arange(len(F)), 3)
    order = np.argsort(weld[corner_v], kind="stable")
    N = np.empty((len(corner_v), 3))
    w = weld[corner_v][order]
    st = np.flatnonzero(np.r_[True, w[1:] != w[:-1]])
    en = np.r_[st[1:], len(w)]
    # angle weights: long thin triangles do not pull the normal
    a, b, c = m.P[F[:, 0]], m.P[F[:, 1]], m.P[F[:, 2]]

    def ang(p, q, r):
        u, v = q - p, r - p
        cs = (u * v).sum(1) / np.maximum(np.linalg.norm(u, axis=1) * np.linalg.norm(v, axis=1), 1e-12)
        return np.arccos(np.clip(cs, -1, 1))

    aw = np.stack([ang(a, b, c), ang(b, c, a), ang(c, a, b)], 1).ravel()
    lim = math.cos(math.radians(deg))
    for s, e in zip(st, en):
        cs = order[s:e]
        u = un[corner_f[cs]]
        ok = (u @ u.T) >= lim - 1e-6
        n = (ok * aw[cs][None]) @ u
        N[cs] = n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)
    full = np.column_stack([m.P[corner_v], N, m.C[corner_v], m.part[corner_v], m.w[corner_v]])
    _, first, inv = np.unique(np.round(full * 1e4), axis=0, return_index=True, return_inverse=True)
    full = full[first]
    out = Mesh(full[:, :3], inv.reshape(-1, 3), full[:, 3:6], full[:, 6:9])
    out.part, out.w = full[:, 9], full[:, 10]
    return out


def split(m: Mesh, fields):
    """Cut triangles along f = 0 for every field; returns (mesh, sides) with sides (tris, fields) bool: f > 0.

    A field may also be a tuple of functions: the region where all are > 0, with straight edges and true corners even
    when it is smaller than the triangles it crosses (windows, lamps).
    """
    flat, owner = [], []
    for i, f in enumerate(fields):
        for g in f if isinstance(f, tuple) else (f,):
            flat.append(g)
            owner.append((i, isinstance(f, tuple)))
    P, F, N, extra = m.P, m.F, m.N, np.column_stack([m.C, m.part, m.w])
    vals = np.stack([np.asarray(f(P), float) for f in flat], 1)
    for k in range(len(flat)):
        mates = [j for j in range(len(flat)) if j != k and owner[j][0] == owner[k][0]]
        near = 0.03 if owner[k][1] else 0.18
        v = vals[:, k].copy()
        # snap borders to nearby vertices: avoids slivers
        E = np.vstack([F[:, [0, 1]], F[:, [1, 2]], F[:, [2, 0]]])
        cross = (v[E[:, 0]] > 0) != (v[E[:, 1]] > 0)
        a, b = E[cross, 0], E[cross, 1]
        t = v[a] / (v[a] - v[b])
        v[a[np.abs(t) < near]] = 0
        v[b[np.abs(1 - t) < near]] = 0
        # a triangle may not collapse to all-zero corners
        zero = (v[F] == 0).all(1)
        if zero.any():
            v[F[zero, 0]] = vals[F[zero, 0], k]
        vals[:, k] = v
        cache, newP, tris, rest = {}, [], [], []
        base = len(P)

        def mid(i, j):
            key = (min(i, j), max(i, j))
            if key not in cache:
                a, b = key
                cache[key] = base + len(newP)
                newP.append((a, b, v[a] / (v[a] - v[b])))
            return cache[key]

        sg = np.sign(v)
        live = np.ones(len(F), bool)
        for j in mates:  # only triangles that can touch the region
            live &= vals[F, j].max(1) > 0
        for tri, on in zip(F, live):
            s = sg[tri]
            if not on:
                rest.append(tri)
                continue
            if not ((s > 0).any() and (s < 0).any()):
                tris.append(tri)
                continue
            i, j, l = tri
            if (s == 0).any():
                while sg[i] != 0:
                    i, j, l = j, l, i
                q = mid(j, l)
                tris += [(i, j, q), (i, q, l)]
            else:
                while not (sg[i] != sg[j] and sg[i] != sg[l]):
                    i, j, l = j, l, i
                p, q = mid(i, j), mid(i, l)
                tris += [(i, p, q), (p, j, l), (p, l, q)]
        for i, j, l in rest:  # neighbours outside the region take over new edge points: no hairline cracks
            for _ in range(3):
                if (min(i, j), max(i, j)) in cache:
                    break
                i, j, l = j, l, i
            q = cache.get((min(i, j), max(i, j)))
            if q is None:
                tris.append((i, j, l))
                continue
            for a, b in ((l, i), (j, l)):
                q2 = cache.get((min(a, b), max(a, b)))
                other = j if (a, b) == (l, i) else i
                if q2 is None:
                    tris.append((l, i, q) if other == j else (j, l, q))
                else:
                    tris += [(a, q2, q), (q2, b, q)]
        F = np.array(tris, int)
        if newP:
            a, b, t = (np.array(x) for x in zip(*newP))
            t = t[:, None]
            P = np.vstack([P, P[a] * (1 - t) + P[b] * t])
            nn = N[a] * (1 - t) + N[b] * t
            N = np.vstack([N, nn / np.linalg.norm(nn, axis=1, keepdims=True)])
            ne = extra[a] * (1 - t) + extra[b] * t
            other = np.floor(extra[a, 3]) != np.floor(extra[b, 3])  # bones do not blend: take the nearer end
            near = np.where((t[:, 0] < 0.5)[:, None], extra[a], extra[b])
            ne[other] = near[other]
            extra = np.vstack([extra, ne])
            nv = vals[a] * (1 - t) + vals[b] * t
            nv[:, k] = 0
            vals = np.vstack([vals, nv])
    out = Mesh(P, F, N, extra[:, :3])
    out.part, out.w = extra[:, 3], extra[:, 4]
    each = vals[F].sum(1) > 0
    return out, np.stack([each[:, [k for k, o in enumerate(owner) if o[0] == i]].all(1) for i in range(len(fields))], 1)


def paint(m: Mesh, color, fields=()) -> Mesh:
    """Vertex colours with crisp borders: color(P, N, s) where s[:, i] says on which side of fields[i] we are."""
    if fields:
        m, side = split(m, fields)
        corner = np.column_stack([m.F.ravel(), np.repeat(side, 3, axis=0)])
        u, inv = np.unique(corner, axis=0, return_inverse=True)
        v, s = u[:, 0], u[:, 1:].astype(bool)
        out = Mesh(m.P[v], inv.reshape(-1, 3), m.N[v])
        out.part, out.w = m.part[v], m.w[v]
        out.region = side @ (1 << np.arange(side.shape[1]))
    else:
        out, s = m, np.zeros((len(m.P), 0), bool)
    c = np.asarray(color(out.P, out.N, s))
    if c.ndim == 2 and c.shape[1] == 4:
        out.set_gloss(c[:, 3])
        c = c[:, :3]
    out.C = np.ones_like(out.P) * c
    return out


def keep(m: Mesh, mask_fn) -> Mesh:
    """Drop triangles whose centroid fails the mask."""
    c = m.P[m.F].mean(1)
    m = m.copy()
    m.F = m.F[mask_fn(c)]
    return m


def body(sdf: Sdf, tris: int, res=0.02, sym=True, rig=None, ao=0.55, ao_r=0.12) -> Mesh:
    """SDF -> decimated mesh with SDF normals and ambient occlusion in C; rig: {part: w(P)}."""
    V, Q = surface_nets(sdf, sdf.lo - 2 * res, sdf.hi + 2 * res, res)
    V, F = decimate(V, Q, tris, sym)
    for _ in range(3):  # back onto the surface
        V = V - sdf.normal(V) * np.clip(sdf(V), -res, res)[:, None]
    m = Mesh(V, F, sdf.normal(V, e=res * 0.5))
    fn = face_normals(m.P, m.F)
    # SDF normals across a crease can point away from a face: fall back to geometric ones there
    gn = vertex_normals(m.P, m.F)
    bad = (gn * m.N).sum(1) < 0.4
    m.N[bad] = gn[bad]
    assert (fn * m.N[m.F[:, 0]]).sum(1).mean() > 0, "inside out"
    if rig:
        part = sdf.part(V)
        m.part[:] = 0
        for p, w in rig.items():
            sel = part == p
            if p in (3, 5):
                r = sel & (V[:, 0] < 0)
                m.part[r] = p + 1
                m.part[sel & ~r] = p
            else:
                m.part[sel] = p
            m.w[sel] = w(V[sel])
    if ao:
        occ = np.zeros(len(V))
        for d in (0.25, 0.5, 1.0):
            occ += np.clip(sdf(V + m.N * ao_r * d) / (ao_r * d), 0, 1) / 3
        m.C = m.C * (1 - ao * (1 - occ))[:, None]
    m.ao = m.C[:, :1].copy()
    m.sdf = sdf
    return m


def tidy(m: Mesh, deg=4.0) -> Mesh:
    """Remove the edges that paint() left inside flat single-colour areas; borders, colours and normals stay."""
    key = np.round(m.P * 2e4).astype(np.int64)
    _, first, weld = np.unique(key, axis=0, return_index=True, return_inverse=True)
    weld = weld.ravel()
    F = weld[m.F]
    ok = (F[:, 0] != F[:, 1]) & (F[:, 1] != F[:, 2]) & (F[:, 0] != F[:, 2])
    F, src, region = F[ok], m.F[ok], np.unique(m.region[ok], return_inverse=True)[1].ravel()
    ob = _bl_mesh(m.P[first], F)
    for i in range(region.max() + 1):
        ob.data.materials.append(bpy.data.materials.new(f"r{i}"))
    ob.data.polygons.foreach_set("material_index", region)
    d = ob.modifiers.new("d", "DECIMATE")
    d.decimate_type = "DISSOLVE"
    d.angle_limit = math.radians(deg)
    d.delimit = {"MATERIAL"}
    ev = ob.evaluated_get(bpy.context.evaluated_depsgraph_get())
    me = ev.to_mesh()
    me.calc_loop_triangles()
    P = np.array([v.co[:] for v in me.vertices])
    T = np.array([t.vertices[:] for t in me.loop_triangles])
    TM = np.array([t.material_index for t in me.loop_triangles])
    ev.to_mesh_clear()
    bpy.data.objects.remove(ob)
    from scipy.spatial import cKDTree

    back = cKDTree(m.P[first]).query(P)[1]
    # original vertices per (welded vertex, region): pick the one whose normal suits the new face
    table = {}
    for f, s_, r in zip(F, src, region):
        for a, b in zip(f, s_):
            table.setdefault((a, r), set()).add(b)
    fn = face_normals(P, T)
    keep_ = np.linalg.norm(fn, axis=1) > 1e-9
    out_ = []
    for t, r, n in zip(T[keep_], TM[keep_], fn[keep_]):
        out_.append([max(table[(back[v], r)], key=lambda b: m.N[b] @ n) for v in t])
    used, inv = np.unique(np.array(out_), return_inverse=True)
    o = Mesh(m.P[used], inv.reshape(-1, 3), m.N[used], m.C[used])
    o.part, o.w = m.part[used], m.w[used]
    return o


def paint_body(m: Mesh, color, fields=()) -> Mesh:
    """paint() that keeps the baked occlusion of body()."""
    from scipy.spatial import cKDTree

    P0, ao0 = m.P, m.ao
    out = paint(m, color, fields)
    d, i = cKDTree(P0).query(out.P, k=2)
    w = 1 / np.maximum(d, 1e-6)
    out.C = out.C * ((ao0[i, 0] * w).sum(1) / w.sum(1))[:, None]
    return out


# ---- hard-surface helpers ----


def frames(pts):
    pts = np.asarray(pts, float)
    t = np.gradient(pts, axis=0)
    t /= np.linalg.norm(t, axis=1, keepdims=True)
    up = np.array([1.0, 0, 0]) if abs(t[0][0]) < 0.9 else np.array([0, 1.0, 0])
    out = []
    u = up - t[0] * (up @ t[0])
    for ti in t:
        u = u - ti * (u @ ti)
        u /= np.linalg.norm(u)
        out.append((u, np.cross(ti, u)))
    return pts, t, out


def tube(pts, radii, sides=6, cap=True, C=None, part=0, w=0.0, phase=0.0) -> Mesh:
    """Smooth tube; radii per point r or (ru, rv); r = 0 closes to a tip. w may be per point."""
    pts, t, fr = frames(pts)
    n = len(pts)
    radii = [radii] * n if np.isscalar(radii) or isinstance(radii, tuple) else list(radii)
    ang = phase + np.arange(sides) / sides * 2 * math.pi
    P, N = [], []
    rr = [np.array([r, r]) if np.isscalar(r) else np.array(r, float) for r in radii]
    for i in range(n):
        u, v = fr[i]
        ca, sa = np.cos(ang)[:, None], np.sin(ang)[:, None]
        P.append(pts[i] + ca * u * rr[i][0] + sa * v * rr[i][1])
        a, b = max(rr[i][0], 1e-6), max(rr[i][1], 1e-6)
        nn = ca * u / a + sa * v / b
        nn /= np.linalg.norm(nn, axis=1, keepdims=True)
        i0, i1 = max(i - 1, 0), min(i + 1, n - 1)
        slope = (rr[i1].mean() - rr[i0].mean()) / max(np.linalg.norm(pts[i1] - pts[i0]), 1e-9)
        nn = nn - t[i] * slope
        N.append(nn / np.linalg.norm(nn, axis=1, keepdims=True))
    F = []
    for i in range(n - 1):
        for j in range(sides):
            a, b = i * sides + j, i * sides + (j + 1) % sides
            c, d = a + sides, b + sides
            if rr[i].max() > 1e-6:
                F.append((a, b, d))
            if rr[i + 1].max() > 1e-6:
                F.append((a, d, c))
    P, N = np.vstack(P), np.vstack(N)
    W = np.repeat(np.ones(n) * w, sides)
    if cap:
        for i, s in ((0, -1), (n - 1, 1)):
            if rr[i].max() <= 1e-6:
                continue
            o = len(P)
            P = np.vstack([P, P[i * sides : (i + 1) * sides]])
            N = np.vstack([N, np.tile(t[i] * s, (sides, 1))])
            W = np.concatenate([W, W[i * sides : (i + 1) * sides]])
            for j in range(1, sides - 1):
                F.append((o, o + j, o + j + 1) if s > 0 else (o, o + j + 1, o + j))
    m = Mesh(P, F, N, C, part)
    m.w = W
    if (face_normals(m.P, m.F) * m.N[m.F[:, 0]]).sum() < 0:
        m.F = m.F[:, ::-1]
    return m


def lathe(profile, sides=12, C=None, deg=40.0) -> Mesh:
    """Revolve (r, y) points around y, bottom to top outside."""
    prof = np.array(profile, float)
    ang = np.arange(sides) / sides * 2 * math.pi
    P = np.vstack([np.column_stack([r * np.sin(ang), np.full(sides, y), r * np.cos(ang)]) for r, y in prof])
    F = []
    for i in range(len(prof) - 1):
        for j in range(sides):
            a, b = i * sides + j, i * sides + (j + 1) % sides
            F += [(a, b, b + sides), (a, b + sides, a + sides)]
    return crease(Mesh(P, F, C=C), deg)


def grid(f, nu, nv, C=None, closed_u=False) -> Mesh:
    """Patch f(u, v) with u, v in 0..1 (arrays) -> (.., 3). Normal = du x dv."""
    u = np.linspace(0, 1, nu + 1)
    v = np.linspace(0, 1, nv + 1)
    U, W = np.meshgrid(u, v, indexing="ij")
    P = np.asarray(f(U.ravel(), W.ravel()), float)
    F = []
    for i in range(nu):
        for j in range(nv):
            a = i * (nv + 1) + j
            b = a + nv + 1
            F += [(a, b, b + 1), (a, b + 1, a + 1)]
    return Mesh(P, F, C=C)


def bevel_box(c, size, b=0.02, C=None, r3=None, bottom=True) -> Mesh:
    """Chamfered box with shaded edges: 44 triangles, reads as a real edge under light."""
    h = np.array(size, float) / 2
    b = min(b, h.min() * 0.95)
    P, F = [], []
    idx = {}
    for sx in (-1, 1):
        for sy in (-1, 1):
            for sz in (-1, 1):
                s = np.array([sx, sy, sz])
                for a in range(3):
                    p = s * (h - b)
                    p[a] = s[a] * h[a]
                    idx[(sx, sy, sz, a)] = len(P)
                    P.append(p)
                F.append([idx[(sx, sy, sz, 0)], idx[(sx, sy, sz, 1)], idx[(sx, sy, sz, 2)]])
    for a in range(3):
        u, v = (a + 1) % 3, (a + 2) % 3
        for s in (-1, 1):
            q = []
            for su, sv in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
                k = [0, 0, 0]
                k[a], k[u], k[v] = s, su, sv
                q.append(idx[(*k, a)])
            F += [[q[0], q[1], q[2]], [q[0], q[2], q[3]]]
        for su in (-1, 1):
            for sv in (-1, 1):
                k0, k1 = [0, 0, 0], [0, 0, 0]
                k0[a], k1[a] = -1, 1
                k0[u] = k1[u] = su
                k0[v] = k1[v] = sv
                q = [idx[(*k0, u)], idx[(*k1, u)], idx[(*k1, v)], idx[(*k0, v)]]
                F += [[q[0], q[1], q[2]], [q[0], q[2], q[3]]]
    P, F = np.array(P), np.array(F)
    fn = face_normals(P, F)
    bad = (fn * P[F].mean(1)).sum(1) < 0
    F[bad] = F[bad][:, ::-1]
    m = Mesh(P, F, C=C)
    if not bottom:
        fy = face_normals(P, F)
        fy /= np.linalg.norm(fy, axis=1, keepdims=True)
        m.F = m.F[fy[:, 1] > -0.9]
    m = crease(m, 30)
    return m.xform(r3, c)


def plank(a, b, w, t, C=None, up=(0, 1, 0), bv=0.008, ends=True) -> Mesh:
    """Chamfered bar from a to b, w along `up`, t across."""
    a, b = np.array(a, float), np.array(b, float)
    z = b - a
    L = np.linalg.norm(z)
    z /= L
    y = np.array(up, float)
    y -= z * (y @ z)
    y /= np.linalg.norm(y)
    x = np.cross(y, z)
    return bevel_box((0, 0, 0), (t, w, L), bv, C).xform(np.column_stack([x, y, z]), (a + b) / 2)


def extrude(poly, depth, C=None, r3=None, c=(0, 0, 0)) -> Mesh:
    """Convex or star-shaped polygon (x, y, counter-clockwise) extruded along z, centred."""
    poly = np.array(poly, float)
    n = len(poly)
    d = depth / 2
    front = np.column_stack([poly, np.full(n, d)])
    back = np.column_stack([poly, np.full(n, -d)])
    cen = poly.mean(0)
    P = np.vstack([front, back, [[*cen, d]], [[*cen, -d]]])
    F = []
    for i in range(n):
        j = (i + 1) % n
        F += [(2 * n, i, j), (2 * n + 1, j + n, i + n), (i, i + n, j + n), (i, j + n, j)]
    return crease(Mesh(P, F, C=C), 25).xform(r3, c)


# ---- GLB ----


def write_glb(path: str, items: dict[str, tuple[Mesh, dict]]) -> None:
    """One node = one mesh = one primitive, no materials. Normals int8, colours uint16 (KHR_mesh_quantization)."""
    buf = bytearray()
    views, accs, meshes, nodes = [], [], [], []

    def add(a: np.ndarray, comp: int, typ: str, norm=False, target=34962, stride=None, mm=False):
        while len(buf) % 4:
            buf.append(0)
        raw = a.tobytes()
        v = dict(buffer=0, byteOffset=len(buf), byteLength=len(raw), target=target)
        if stride:
            v["byteStride"] = stride
        views.append(v)
        buf.extend(raw)
        acc = dict(bufferView=len(views) - 1, componentType=comp, count=len(a), type=typ)
        if norm:
            acc["normalized"] = True
        if mm:
            acc["min"], acc["max"] = a.min(0).tolist(), a.max(0).tolist()
        accs.append(acc)
        return len(accs) - 1

    for name, (m, extras) in items.items():
        n = len(m.P)
        assert n < 65536
        nor = np.zeros((n, 4), np.int8)
        nor[:, :3] = np.round(m.N * 127)
        col = np.zeros((n, 4), np.uint16)
        col[:, :3] = np.round(np.clip(m.C, 0, 1) * 65535)
        attrs = dict(
            POSITION=add(m.P.astype(np.float32), 5126, "VEC3", mm=True),
            NORMAL=add(nor, 5120, "VEC3", True, stride=4),
            COLOR_0=add(col, 5123, "VEC3", True, stride=8),
            _PART=add(np.floor(m.part + 1e-6).astype(np.float32), 5126, "SCALAR"),
            _W=add(m.w.astype(np.float32), 5126, "SCALAR"),
        )
        gloss = (m.part - np.floor(m.part + 1e-6)) / 0.499
        if gloss.max() > 0.01:
            attrs["_GLOSS"] = add(gloss.astype(np.float32), 5126, "SCALAR")
        ix = add(m.F.astype(np.uint16).ravel(), 5123, "SCALAR", target=34963)
        meshes.append(dict(name=name, primitives=[dict(attributes=attrs, indices=ix)]))
        nodes.append(dict(name=name, mesh=len(meshes) - 1, extras=extras))
        s = m.P.max(0) - m.P.min(0)
        print(f"  {name:16s} {m.tris:5d} tris {n:5d} verts  {s[0]:.2f} x {s[1]:.2f} x {s[2]:.2f} m")
    while len(buf) % 4:
        buf.append(0)
    doc = dict(
        asset=dict(version="2.0", generator="VeloStube organic.py"),
        extensionsUsed=["KHR_mesh_quantization"],
        extensionsRequired=["KHR_mesh_quantization"],
        scene=0,
        scenes=[dict(nodes=list(range(len(nodes))))],
        nodes=nodes,
        meshes=meshes,
        accessors=accs,
        bufferViews=views,
        buffers=[dict(byteLength=len(buf))],
    )
    js = json.dumps(doc, separators=(",", ":")).encode()
    js += b" " * (-len(js) % 4)
    with open(path, "wb") as fh:
        fh.write(struct.pack("<4sII", b"glTF", 2, 12 + 8 + len(js) + 8 + len(buf)))
        fh.write(struct.pack("<II", len(js), 0x4E4F534A) + js)
        fh.write(struct.pack("<II", len(buf), 0x004E4942) + bytes(buf))
    print(f"  {path.rsplit('/', 1)[-1]}: {(28 + len(js) + len(buf)) / 1024:.0f} KB, {sum(m.tris for m, _ in items.values())} tris")


def build_all(path: str, builders: dict, only=()) -> None:
    """Build every item (or only the named ones, the rest from the pickle cache) and write one GLB."""
    import os
    import pickle
    import time

    from common import CACHE

    items = {}
    for name, fn in builders.items():
        pk = os.path.join(CACHE, f"{os.path.basename(path)}.{name}.pkl")
        if only and name not in only and os.path.exists(pk):
            with open(pk, "rb") as fh:
                P, F, N, C, part, w, extras = pickle.load(fh)
            m = Mesh(P, F, N, C)
            m.part, m.w = part, w
        else:
            t = time.time()
            m, extras = fn()
            with open(pk, "wb") as fh:
                pickle.dump((m.P, m.F, m.N, m.C, m.part, m.w, extras), fh)
            print(f"  built {name} in {time.time() - t:.1f} s")
        items[name] = (m, extras)
    write_glb(path, items)


__all__ = [n for n in dir() if not n.startswith("_")] + ["srgb"]
