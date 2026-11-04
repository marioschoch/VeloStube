/**
 * Real buildings for detailed terrain (swissTLM3D footprints with heights from the swisstopo base map), merged
 * into one mesh per terrain tile: walls extruded from the footprint with window bands per floor, a gable roof
 * with eaves on simple rectangular houses, flat roofs on everything else.
 */
import * as THREE from 'three';
import { rng } from '../rng';
import { BUILDING_KIND, type Building } from './data';

export interface BuildingFrame {
  /** Ground height (m) at an LV95 point (terrain surface incl. the carved road corridor). */
  ground(e: number, n: number): number;
  /** World x / z of an LV95 E / N. */
  wx(e: number): number;
  wz(n: number): number;
}

const WALLS = [0xefe9dc, 0xe9e2d2, 0xf4f0e7, 0xded5c3, 0xe6ddcc, 0xd8d4cc, 0xeadcc2];
const ROOFS = [0x8b4a33, 0x7c402c, 0x965a3d, 0x5f5b57, 0x6f3b2b, 0x74493a];
const FLAT_ROOFS = [0x8e8b85, 0x7d7a74, 0x969189, 0x6f7a5c];
const WINDOW = new THREE.Color(0x3a4550);
const FLOOR_M = 3;
const EAVES_M = 0.6;

/** Footprint corners within this many degrees of 90° count as rectangular (gets a gable roof). */
const RIGHT_ANGLE_TOL = 12;

export interface BuildingStats {
  buildings: number;
  gable: number;
  triangles: number;
}

class TriangleSink {
  readonly pos: number[] = [];
  readonly col: number[] = [];
  private readonly a = new THREE.Vector3();
  private readonly b = new THREE.Vector3();
  private readonly n = new THREE.Vector3();

  /** One triangle, wound so that its normal points along `want`. */
  tri(p: THREE.Vector3, q: THREE.Vector3, r: THREE.Vector3, want: THREE.Vector3, c: THREE.Color): void {
    this.n.crossVectors(this.a.subVectors(q, p), this.b.subVectors(r, p));
    const [v1, v2] = this.n.dot(want) >= 0 ? [q, r] : [r, q];
    for (const v of [p, v1, v2]) {
      this.pos.push(v.x, v.y, v.z);
      this.col.push(c.r, c.g, c.b);
    }
  }

  quad(
    p: THREE.Vector3,
    q: THREE.Vector3,
    r: THREE.Vector3,
    s: THREE.Vector3,
    want: THREE.Vector3,
    c: THREE.Color,
  ) {
    this.tri(p, q, r, want, c);
    this.tri(p, r, s, want, c);
  }

  get triangles(): number {
    return this.pos.length / 9;
  }
}

/** True if a 4-corner footprint is close to a rectangle (all corners near 90°). */
function rectangle(xs: number[], zs: number[]): boolean {
  if (xs.length !== 4) return false;
  const cosTol = Math.sin((RIGHT_ANGLE_TOL * Math.PI) / 180);
  for (let i = 0; i < 4; i++) {
    const a = (i + 3) % 4;
    const c = (i + 1) % 4;
    const ux = xs[a]! - xs[i]!;
    const uz = zs[a]! - zs[i]!;
    const vx = xs[c]! - xs[i]!;
    const vz = zs[c]! - zs[i]!;
    const cos = (ux * vx + uz * vz) / (Math.hypot(ux, uz) * Math.hypot(vx, vz) || 1);
    if (Math.abs(cos) > cosTol) return false;
  }
  return true;
}

const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** Merged, non-indexed geometry (position, normal, color) for the given buildings. */
export function buildingsGeometry(
  list: readonly Building[],
  f: BuildingFrame,
  seed: number,
  stats?: BuildingStats,
): THREE.BufferGeometry | null {
  const out = new TriangleSink();
  const wall = new THREE.Color();
  const win = new THREE.Color();
  const roofC = new THREE.Color();
  const up = v3(0, 1, 0);
  let gables = 0;
  for (const b of list) {
    const n = b.pts.length / 2;
    if (n < 3) continue;
    const xs: number[] = [];
    const zs: number[] = [];
    let gMin = Infinity;
    let gSum = 0;
    let cx = 0;
    let cz = 0;
    for (let i = 0; i < n; i++) {
      const e = b.pts[i * 2]!;
      const nn = b.pts[i * 2 + 1]!;
      xs.push(f.wx(e));
      zs.push(f.wz(nn));
      const g = f.ground(e, nn);
      gMin = Math.min(gMin, g);
      gSum += g;
      cx += xs[i]!;
      cz += zs[i]!;
    }
    cx /= n;
    cz /= n;
    const gMean = gSum / n;
    // Orientation in x/z: outward normal of edge (dx, dz) is (dz, −dx) for positive area.
    let area2 = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      area2 += xs[i]! * zs[j]! - xs[j]! * zs[i]!;
    }
    const sgn = area2 >= 0 ? 1 : -1;

    const R = rng(
      seed ^ Math.imul(Math.round(cx * 10) | 0, 73856093) ^ Math.imul(Math.round(cz * 10) | 0, 19349663),
    );
    const worship = b.kind === BUILDING_KIND.worship;
    const greenhouse = b.kind === BUILDING_KIND.greenhouse;
    wall.setHex(worship ? 0xf4f1ea : greenhouse ? 0xdfe8e4 : WALLS[Math.floor(R() * WALLS.length)]!);
    win.copy(wall).lerp(WINDOW, 0.62);
    const raised = b.minH > 0.5;
    const base = raised ? gMean + b.minH : gMin - 0.8;
    const top = gMean + b.h;
    if (!(top > base + 1)) continue;

    // Gable roof on simple rectangular houses.
    let roofH = 0;
    let longAxisFirst = true;
    let short = 0;
    if (!raised && !greenhouse && b.h <= 22 && b.kind !== BUILDING_KIND.highRise && rectangle(xs, zs)) {
      const l01 = Math.hypot(xs[1]! - xs[0]!, zs[1]! - zs[0]!);
      const l12 = Math.hypot(xs[2]! - xs[1]!, zs[2]! - zs[1]!);
      longAxisFirst = l01 >= l12;
      short = Math.min(l01, l12);
      if (short <= 18) {
        roofH = Math.min(worship ? 9 : 6.5, Math.max(1.5, short * (worship ? 0.7 : 0.4)));
        roofH = Math.min(roofH, Math.max(0.8, top - base - 2.4));
      }
    }
    const wallTop = top - roofH;

    // Walls, split into floors with a window band each (from the ground up).
    const floors = greenhouse ? 0 : Math.floor((wallTop - gMean) / FLOOR_M);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const ax = xs[i]!;
      const az = zs[i]!;
      const bx = xs[j]!;
      const bz = zs[j]!;
      const want = v3(sgn * (bz - az), 0, -sgn * (bx - ax));
      const len = Math.hypot(bx - ax, bz - az);
      const cuts = [base];
      const colors: THREE.Color[] = [];
      if (len >= 3 && floors > 0) {
        for (let k = 0; k < floors; k++) {
          const y0 = gMean + k * FLOOR_M;
          const w0 = Math.max(base, y0 + 0.9);
          const w1 = Math.min(wallTop, y0 + 2.2);
          if (w1 - w0 < 0.5 || w0 <= cuts[cuts.length - 1]!) continue;
          cuts.push(w0);
          colors.push(wall);
          cuts.push(w1);
          colors.push(win);
        }
      }
      cuts.push(wallTop);
      colors.push(wall);
      for (let k = 0; k < colors.length; k++) {
        const y0 = cuts[k]!;
        const y1 = cuts[k + 1]!;
        if (y1 <= y0) continue;
        out.quad(v3(ax, y0, az), v3(bx, y0, bz), v3(bx, y1, bz), v3(ax, y1, az), want, colors[k]!);
      }
    }

    if (roofH > 0) {
      gables++;
      roofC.setHex(worship ? 0x5a2a20 : ROOFS[Math.floor(R() * ROOFS.length)]!);
      // p0→p1 runs along the ridge.
      const o = longAxisFirst ? 0 : 1;
      const P = [0, 1, 2, 3].map((k) => v3(xs[(k + o) % 4]!, wallTop, zs[(k + o) % 4]!));
      const [p0, p1, p2, p3] = P as [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3];
      const u = p1.clone().sub(p0).normalize();
      const w = p3.clone().sub(p0).normalize();
      const slope = roofH / (short / 2);
      const ridgeY = wallTop + roofH;
      const r0 = p0.clone().add(p3).multiplyScalar(0.5).addScaledVector(u, -EAVES_M).setY(ridgeY);
      const r1 = p1.clone().add(p2).multiplyScalar(0.5).addScaledVector(u, EAVES_M).setY(ridgeY);
      const drop = EAVES_M * slope;
      const eave = (p: THREE.Vector3, du: number, dw: number) =>
        p
          .clone()
          .addScaledVector(u, du * EAVES_M)
          .addScaledVector(w, dw * EAVES_M)
          .setY(wallTop - drop);
      const e0 = eave(p0, -1, -1);
      const e1 = eave(p1, 1, -1);
      const e2 = eave(p2, 1, 1);
      const e3 = eave(p3, -1, 1);
      out.quad(e0, e1, r1, r0, up.clone().addScaledVector(w, -1), roofC);
      out.quad(e3, e2, r1, r0, up.clone().addScaledVector(w, 1), roofC);
      // gable ends
      const g0 = p0.clone().add(p3).multiplyScalar(0.5).setY(ridgeY);
      const g1 = p1.clone().add(p2).multiplyScalar(0.5).setY(ridgeY);
      out.tri(p0, p3, g0, u.clone().negate(), wall);
      out.tri(p1, p2, g1, u, wall);
    } else {
      roofC.setHex(greenhouse ? 0xe8efec : FLAT_ROOFS[Math.floor(R() * FLAT_ROOFS.length)]!);
      const contour = xs.map((x, i) => new THREE.Vector2(x, zs[i]!));
      const tris = THREE.ShapeUtils.triangulateShape(contour, []);
      for (const [a, c, d] of tris) {
        out.tri(v3(xs[a!]!, top, zs[a!]!), v3(xs[c!]!, top, zs[c!]!), v3(xs[d!]!, top, zs[d!]!), up, roofC);
      }
    }
  }
  if (stats) {
    stats.buildings += list.length;
    stats.gable += gables;
    stats.triangles += out.triangles;
  }
  if (!out.pos.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(out.pos), 3));
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(out.col), 3));
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}
