/**
 * Life at a distance: traffic coming the other way, birds of prey and paragliders, balloons on calm days, boats on
 * the lakes. Only a handful of objects exist at any time; each is freed as soon as the rider has passed it.
 */
import * as THREE from 'three';
import { createAnimals, type AnimalKind, type FaunaAssets } from './fauna';
import type { PathPose } from './path';
import type { Place } from './place';
import {
  createProps,
  createVehicle,
  type PropAssets,
  type PropKind,
  type Vehicle,
  type VehicleKind,
} from './propkit';
import { rng } from './rng';
import { COVER, type TerrainData } from './terrain/data';
import type { View } from './view';
import type { WeatherState } from './weather';

const TRAFFIC: [VehicleKind, number][] = [
  ['car_white', 0.27],
  ['car_blue', 0.23],
  ['car_red', 0.2],
  ['postbus', 0.12],
  ['motorbike', 0.1],
  ['tractor', 0.08],
];
const SPAWN_M = 420;
const LANE = 1.55;

interface Car {
  v: Vehicle;
  d: number;
  speed: number;
  travelled: number;
}

interface Floater {
  mesh: THREE.InstancedMesh;
  e: number;
  n: number;
  /** Drift (m/s), east and south. */
  vx: number;
  vz: number;
  reach: number;
}

export class Ambient {
  readonly root = new THREE.Group();
  private readonly R: () => number;
  private readonly pose: PathPose = { x: 0, y: 0, z: 0, tx: 1, tz: 0, slope: 0 };
  private cars: Car[] = [];
  private nextCar = 12;
  private floaters: Floater[] = [];
  private nextSky = 1;
  private readonly boats: [number, number][] = [];

  constructor(
    private readonly place: Place,
    data: TerrainData,
    private readonly length: number,
    private readonly loop: boolean,
    seed: number,
    private readonly shadows: boolean,
  ) {
    this.R = rng(seed ^ 0x51ab);
    // moorings: far-grid cells with nothing but water around them
    const g = data.coverFar;
    const step = Math.max(3, Math.round(350 / g.cell));
    const m = Math.max(1, Math.round(150 / g.cell));
    for (let r = m; r < g.rows - m; r += step)
      for (let c = m; c < g.cols - m; c += step) {
        const at = (i: number, j: number) => g.c[(r + j) * g.cols + c + i] === COVER.water;
        if (at(0, 0) && at(m, 0) && at(-m, 0) && at(0, m) && at(0, -m) && this.R() < 0.42)
          this.boats.push([g.e0 + c * g.cell, g.n0 - r * g.cell]);
      }
  }

  setOffset(offset: THREE.Vector3): void {
    this.root.position.set(-offset.x, 0, -offset.z);
  }

  update(
    dt: number,
    v: View,
    d: number,
    dir: 1 | -1,
    speed: number,
    traffic: boolean,
    w: WeatherState,
    assets: { fauna: FaunaAssets | null; props: PropAssets | null },
  ): void {
    this.updateCars(dt, d, dir, speed, traffic, assets.props);
    this.nextSky -= dt;
    if (this.nextSky < 0) {
      this.nextSky = 2.5;
      this.scan(v, w, assets);
    }
    for (const f of this.floaters) {
      f.mesh.position.x += f.vx * dt;
      f.mesh.position.z += f.vz * dt;
    }
  }

  // ---- traffic ----

  private updateCars(
    dt: number,
    d: number,
    dir: 1 | -1,
    speed: number,
    on: boolean,
    props: PropAssets | null,
  ): void {
    this.nextCar -= dt * (speed > 1 ? 1 : 0.4);
    if (on && props && this.nextCar < 0) {
      this.nextCar = 14 + this.R() * 38;
      const at = d + dir * SPAWN_M;
      if (this.loop || (at > 30 && at < this.length - 30)) {
        let r = this.R();
        const kind = (TRAFFIC.find(([, p]) => (r -= p) < 0) ?? TRAFFIC[0]!)[0];
        if (props.kinds.has(kind)) {
          const v = createVehicle(props, kind, this.shadows);
          this.root.add(v.object);
          this.cars.push({
            v,
            d: at,
            speed: kind === 'tractor' ? 7 : 11 + this.R() * 6,
            travelled: this.R() * 100,
          });
        }
      }
    }
    this.cars = this.cars.filter((c) => {
      // they slow down for bends like everybody else
      const bend = Math.abs(this.place.path.curvature(c.d - dir * 12, 10));
      const v = Math.min(c.speed, Math.sqrt(3.2 / Math.max(bend, 1e-4)));
      c.d -= dir * v * dt;
      c.travelled += v * dt;
      let ahead = (c.d - d) * dir;
      if (this.loop)
        ahead = ((((ahead + this.length / 2) % this.length) + this.length) % this.length) - this.length / 2;
      const outside = !this.loop && (c.d < 5 || c.d > this.length - 5);
      if (ahead < -60 || ahead > SPAWN_M + 120 || outside || !on) {
        c.v.object.removeFromParent();
        c.v.dispose();
        return false;
      }
      const p = this.place.path.pose(c.d, this.pose);
      const fx = -p.tx * dir;
      const fz = -p.tz * dir;
      c.v.object.position.set(p.x - fz * LANE, p.y + 0.01, p.z + fx * LANE);
      c.v.object.rotation.set(Math.atan(p.slope * dir), Math.atan2(fx, fz), 0, 'YXZ');
      c.v.roll(c.travelled);
      return true;
    });
  }

  // ---- sky and water ----

  private add(
    mesh: THREE.InstancedMesh,
    e: number,
    n: number,
    y: number,
    reach: number,
    vx = 0,
    vz = 0,
  ): void {
    mesh.position.set(e - this.place.originE, y, this.place.originN - n);
    this.root.add(mesh);
    this.floaters.push({ mesh, e, n, vx, vz, reach });
  }

  private scan(v: View, w: WeatherState, a: { fauna: FaunaAssets | null; props: PropAssets | null }): void {
    this.floaters = this.floaters.filter((f) => {
      const e = f.mesh.position.x + this.place.originE;
      const n = this.place.originN - f.mesh.position.z;
      const de = e - v.e;
      const dn = n - v.n;
      const ahead = de * v.fe + dn * v.fn;
      if (Math.hypot(de, dn) < f.reach * 1.15 && ahead > -120) return true;
      f.mesh.removeFromParent();
      f.mesh.dispose();
      return false;
    });
    const count = (tag: string) => this.floaters.filter((f) => f.mesh.userData.tag === tag).length;
    const R = this.R;
    const one = (kind: PropKind, scale = 1) => {
      const m = createProps(
        a.props!,
        kind,
        [new THREE.Matrix4().makeRotationY(R() * 6.3).scale(new THREE.Vector3(scale, scale, scale))],
        false,
      );
      m.userData.tag = kind;
      return m;
    };
    /** A point r metres ahead, up to `spread` radians to either side. */
    const ahead = (r: number, spread: number): [number, number] => {
      const b = Math.atan2(v.fn, v.fe) + (R() - 0.5) * 2 * spread;
      return [v.e + Math.cos(b) * r, v.n + Math.sin(b) * r];
    };
    const s = this.place.sampler;
    const dry = w.rainfall < 0.2 && w.snowfall < 0.2 && w.mist < 0.002;
    if (a.props) {
      if (dry && w.wind < 0.4 && count('hot_air_balloon') < 3 && a.props.kinds.has('hot_air_balloon')) {
        const [e, n] = ahead(1100 + R() * 2400, 0.7);
        const m = one('hot_air_balloon');
        this.add(m, e, n, s.height(e, n) + 160 + R() * 420, 4600, 1.2, 0.7);
      }
      if (dry && w.wind < 0.6 && count('paraglider') < 3 && a.props.kinds.has('paraglider')) {
        const [e, n] = ahead(350 + R() * 900, 0.6);
        // they need a slope to start from
        const h = s.height(e, n);
        const range = Math.abs(s.height(e + 700, n) - h) + Math.abs(s.height(e, n + 700) - h);
        if (range > 160)
          this.add(one('paraglider'), e, n, h + 110 + R() * 160, 1700, (R() - 0.5) * 9, (R() - 0.5) * 9);
      }
      if (count('boat') < 9)
        for (const [e, n] of this.boats) {
          const de = e - v.e;
          const dn = n - v.n;
          const dist = Math.hypot(de, dn);
          if (dist > 2800 || de * v.fe + dn * v.fn < 0) continue;
          if (this.floaters.some((f) => f.e === e && f.n === n)) continue;
          const r = ((e * 31 + n * 17) % 100) / 100;
          const kind: PropKind = r < 0.12 ? 'lake_steamer' : r < 0.8 ? 'sailboat' : 'rowing_boat';
          if (!a.props.kinds.has(kind)) continue;
          if (kind === 'rowing_boat' && dist > 900) continue;
          const m = one(kind);
          m.userData.tag = 'boat';
          this.add(m, e, n, s.height(e, n), 3200, 0.25, 0.1);
          if (count('boat') >= 9) break;
        }
    }
    if (a.fauna && w.rainfall < 0.5) {
      const flock = (
        kind: AnimalKind,
        tag: string,
        n: number,
        r: number,
        h: number,
        gait: 'soar' | 'fly',
      ) => {
        if (!a.fauna!.kinds.has(kind)) return;
        const [e, north] = ahead(r, 0.5);
        const items = Array.from({ length: n }, () => ({
          matrix: new THREE.Matrix4()
            .makeRotationY(R() * 6.3)
            .setPosition((R() - 0.5) * 14, (R() - 0.5) * 8, (R() - 0.5) * 14),
          gait,
          phase: R(),
          radius: gait === 'soar' ? 24 + R() * 16 : 12 + R() * 16,
        }));
        const m = createAnimals(a.fauna!, kind, items, false);
        m.userData.tag = tag;
        this.add(m, e, north, s.height(e, north) + h, 700, 0.4, 0.2);
      };
      if (count('buzzard') < 1) flock('buzzard', 'buzzard', 2, 260 + R() * 160, 45, 'soar');
      if (count('swallow') < 1 && v.e % 3 < 1.6) flock('swallow', 'swallow', 6, 150 + R() * 120, 10, 'fly');
      if (count('crow') < 1 && v.n % 3 < 1.2) flock('crow', 'crow', 5, 200 + R() * 150, 24, 'fly');
    }
  }

  dispose(): void {
    for (const c of this.cars) c.v.dispose();
    for (const f of this.floaters) f.mesh.dispose();
    this.cars = [];
    this.floaters = [];
    this.root.removeFromParent();
  }
}
