import * as THREE from 'three';

export type CameraMode = 'chase' | 'high' | 'first';
export const CAMERA_MODES: CameraMode[] = ['chase', 'high', 'first'];

export interface CameraInput {
  /** Rider position and unit forward vector (x/z). */
  p: THREE.Vector3;
  fwd: THREE.Vector3;
  /** A point on the road some way ahead. */
  ahead: THREE.Vector3;
  speed: number;
  /** Signed curvature of the ridden line (1/m, + = right). */
  curvature: number;
  /** Height of the ground in scene coordinates. */
  ground: (x: number, z: number) => number;
}

interface Preset {
  back: number;
  up: number;
  /** Height of the look-at point above the road ahead. */
  look: number;
  /** Share of the look-at point taken from the road ahead (0 = at the rider). */
  lead: number;
  fov: number;
}

const PRESETS: Record<CameraMode, Preset> = {
  chase: { back: 5.4, up: 2.15, look: 1.15, lead: 1, fov: 56 },
  high: { back: 19, up: 12.5, look: 0, lead: 0.8, fov: 52 },
  first: { back: -0.28, up: 1.5, look: 1.25, lead: 1, fov: 68 },
};

/**
 * Chase cam (default), high cam, first-person (SPEC §9.4). The camera sits rigidly behind the rider in a smoothed
 * frame of reference: it swings around them in bends and widens its view with speed, but never lags or jitters.
 */
export class CameraRig {
  mode: CameraMode = 'chase';
  /** Smoothed heading (rad, atan2(z, x)), height of the rider and offset of the look-at point. */
  private heading = 0;
  private y = 0;
  private readonly look = new THREE.Vector3();
  private roll = 0;
  private fov = 60;
  private lift = 0;
  private time = 0;
  private fresh = true;
  private readonly target = new THREE.Vector3();

  constructor(readonly camera: THREE.PerspectiveCamera) {}

  toggle(): CameraMode {
    this.mode = CAMERA_MODES[(CAMERA_MODES.indexOf(this.mode) + 1) % CAMERA_MODES.length]!;
    this.fresh = true;
    return this.mode;
  }

  /** Forget the smoothed state (after a jump along the course). */
  reset(): void {
    this.fresh = true;
  }

  update(dt: number, c: CameraInput): void {
    const m = PRESETS[this.mode];
    const first = this.mode === 'first';
    const { p } = c;
    this.time += dt;
    const want = Math.atan2(c.fwd.z, c.fwd.x);
    const lx = c.ahead.x - p.x;
    const ly = c.ahead.y - p.y;
    const lz = c.ahead.z - p.z;
    const wide = Math.min(1, Math.max(0, (c.speed - 5) / 14));
    const lean = -Math.max(-0.5, Math.min(0.5, (c.curvature * c.speed * c.speed) / 9.81));
    if (this.fresh) {
      this.heading = want;
      this.y = p.y;
      this.look.set(lx, ly, lz);
      this.fov = m.fov + wide * 12;
      this.roll = 0;
      this.lift = 0;
      this.fresh = false;
    } else {
      let delta = (want - this.heading) % (2 * Math.PI);
      if (delta > Math.PI) delta -= 2 * Math.PI;
      if (delta < -Math.PI) delta += 2 * Math.PI;
      this.heading += delta * (1 - Math.exp(-dt * (first ? 14 : 4.5)));
      this.y += (p.y - this.y) * (1 - Math.exp(-dt * (first ? 30 : 9)));
      const k = 1 - Math.exp(-dt * (first ? 10 : 5));
      this.look.x += (lx - this.look.x) * k;
      this.look.y += (ly - this.look.y) * k;
      this.look.z += (lz - this.look.z) * k;
      this.fov += (m.fov + wide * 12 - this.fov) * (1 - Math.exp(-dt * 1.2));
      this.roll += (lean * (first ? 0.45 : 0.14) - this.roll) * (1 - Math.exp(-dt * 3));
    }
    const fx = Math.cos(this.heading);
    const fz = Math.sin(this.heading);
    const back = m.back + (first ? 0 : wide * 0.8);
    const pos = this.camera.position;
    pos.set(p.x - fx * back, this.y + m.up, p.z - fz * back);
    if (first) {
      // the body rocks gently with every pedal stroke
      const s = Math.min(1, c.speed / 6);
      pos.y += Math.sin(this.time * 8.6) * 0.008 * s;
      pos.x += -fz * Math.sin(this.time * 4.3) * 0.012 * s;
      pos.z += fx * Math.sin(this.time * 4.3) * 0.012 * s;
    } else {
      // stay above banks and walls behind the rider
      const free = c.ground(pos.x, pos.z) + 0.9;
      const need = Math.max(0, free - pos.y);
      this.lift += (need - this.lift) * (1 - Math.exp(-dt * (need > this.lift ? 12 : 2)));
      pos.y += Math.max(this.lift, need * 0.8);
    }
    this.target.set(
      p.x + this.look.x * m.lead,
      this.y + this.look.y * m.lead + m.look,
      p.z + this.look.z * m.lead,
    );
    this.camera.lookAt(this.target);
    this.camera.rotateZ(this.roll);
    if (Math.abs(this.camera.fov - this.fov) > 0.02) {
      this.camera.fov = this.fov;
      this.camera.updateProjectionMatrix();
    }
  }
}
