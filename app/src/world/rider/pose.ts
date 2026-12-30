/**
 * Riding animation of the cyclist: turns physics (cadence, speed, grade, curvature, power, braking) into one
 * skinning matrix per bone. Pure maths, no scene objects.
 *
 * Frame: metres, +y up, +z forward, +x = the rider's LEFT, tyre contact on y = 0. Everything is expressed in "lean
 * space": the caller rolls the whole thing by `lean` about the contact line and pitches it with the road.
 * Every state change runs through critically damped springs with exact integration, so the motion has no jumps and
 * does not depend on the frame rate.
 */
import { Matrix4, Quaternion, Vector3 } from 'three';

export interface RiderMotion {
  /** rpm */
  cadence: number;
  /** m/s */
  speed: number;
  gradePct: number;
  /** 1/m, + = right-hand turn */
  curvature: number;
  powerW: number;
  /** 0..1 */
  braking: number | boolean;
  /** Headwind -1..1 (strength of the world's wind against the rider): the jersey flutters more. */
  wind?: number;
}

export const WHEEL_RADIUS = 2.105 / (2 * Math.PI);
export const CRANK_LENGTH = 0.1725;
export const THIGH = 0.435;
export const SHIN = 0.435;
export const UPPER_ARM = 0.3;
export const FOREARM = 0.265;
const WHEELBASE = 0.992;
const PEDAL_X = 0.12;
const G = 9.81;
const DEG = Math.PI / 180;
export const MAX_LEAN = 40 * DEG;

/** Rest pose of the model (joint positions); the same numbers as in tools/world-assets/cyclist.py. */
export const REST = {
  frame: [0, 0, 0],
  steer: [0, 0.83, 0.299],
  wheelF: [0, 0.33502, 0.497],
  wheelR: [0, 0.33502, -0.495],
  crank: [0, 0.265, -0.091],
  pedalL: [0.12, 0.265, -0.091],
  pedalR: [-0.12, 0.265, -0.091],
  pelvis: [0, 1.045, -0.27],
  spine: [0, 1.185, -0.165],
  chest: [0, 1.305, -0.02],
  head: [0, 1.475, 0.178],
  upperL: [0.19, 1.368, 0.095],
  upperR: [-0.19, 1.368, 0.095],
  foreL: [0.25172, 1.08626, 0.17754],
  foreR: [-0.25172, 1.08626, 0.17754],
  handL: [0.216, 0.95, 0.402],
  handR: [-0.216, 0.95, 0.402],
  thighL: [0.092, 1.045, -0.27],
  thighR: [-0.092, 1.045, -0.27],
  shinL: [0.13256, 0.77256, 0.06669],
  shinR: [-0.13256, 0.77256, 0.06669],
  footL: [0.114, 0.41254, -0.17675],
  footR: [-0.114, 0.41254, -0.17675],
} as const satisfies Record<string, readonly [number, number, number]>;
export type BoneName = keyof typeof REST;
export const BONES = Object.keys(REST) as BoneName[];
const BONE_INDEX = Object.fromEntries(BONES.map((b, i) => [b, i])) as Record<BoneName, number>;

/** Pedal axle in the rest pose of the left foot, and the foot's pitch there. */
export const PEDAL_REST: readonly [number, number, number] = [PEDAL_X, 0.272, -0.085];
const REST_FOOT_PITCH = 15 * DEG;
/** Ankle seen from the pedal axle, foot level (left foot). */
const ANKLE = new Vector3(-0.006, 0.112, -0.125);
const KNEE_POLE = new Vector3(0.1, 0.25, 1);
const ELBOW_POLE = new Vector3(0.42, -0.75, -0.5);
const STEER_AXIS = new Vector3(0, 0.9563, -0.2924).normalize();
/** What the closed hand holds, seen from the wrist (rest pose, left). */
const GRIP = new Vector3(0, -0.05, 0.106);
/** Hooks of the drops, and the hand's roll there. */
const DROPS = new Vector3(0.212, 0.776, 0.466);
const DROPS_ROLL = -62 * DEG;

/** Critically damped spring, integrated exactly (stable for every dt). */
export class Spring {
  v = 0;
  constructor(public x = 0) {}
  step(target: number, omega: number, dt: number): number {
    const d = this.x - target;
    const k = (this.v + omega * d) * dt;
    const e = Math.exp(-omega * dt);
    this.v = (this.v - omega * k) * e;
    this.x = target + (d + k) * e;
    return this.x;
  }
}

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const TAU = Math.PI * 2;
const X = new Vector3(1, 0, 0);
const Y = new Vector3(0, 1, 0);
const Z = new Vector3(0, 0, 1);
const rest = (b: BoneName) => new Vector3(...REST[b]);

/**
 * Toe-down angle of the foot (rad) over the stroke: heel lowest during the push, toes pointing down through the
 * back of the circle. `crank` = this leg's crank angle, 0 = top, growing forwards.
 */
export function footPitch(crank: number, climbing = 0): number {
  return (16 - 6 * climbing - 12 * Math.cos(crank - 75 * DEG)) * DEG;
}

export function leanFor(speed: number, curvature: number): number {
  return clamp(Math.atan((speed * speed * curvature) / G), -MAX_LEAN, MAX_LEAN);
}

/** Rotation that takes the frame (u, n) of a limb at rest to the posed one; n is the hinge axis of the joint. */
class LimbFrame {
  private readonly inv = new Matrix4();
  constructor(u: Vector3, n: Vector3) {
    basis(this.inv, u, n);
    this.inv.transpose();
  }
  rotation(out: Quaternion, u: Vector3, n: Vector3): Quaternion {
    basis(m1, u, n);
    return out.setFromRotationMatrix(m1.multiply(this.inv));
  }
}
const m1 = new Matrix4();
const b0 = new Vector3();
const b1 = new Vector3();
const b2 = new Vector3();
function basis(m: Matrix4, u: Vector3, n: Vector3): void {
  b0.copy(u).normalize();
  b1.copy(n).addScaledVector(b0, -n.dot(b0)).normalize();
  b2.crossVectors(b0, b1);
  m.makeBasis(b0, b1, b2);
}

const ikU = new Vector3();
const ikP = new Vector3();
/** Two-bone IK: joint position into `joint`, hinge axis into `hinge`. The end must be within reach. */
function solveIk(
  a: Vector3,
  b: Vector3,
  l1: number,
  l2: number,
  pole: Vector3,
  joint: Vector3,
  hinge: Vector3,
): void {
  ikU.subVectors(b, a);
  const n = Math.min(ikU.length(), (l1 + l2) * 0.9999);
  ikU.normalize();
  const c = clamp((l1 * l1 + n * n - l2 * l2) / (2 * l1 * n), -1, 1);
  ikP.copy(pole).addScaledVector(ikU, -pole.dot(ikU)).normalize();
  joint
    .copy(a)
    .addScaledVector(ikU, l1 * c)
    .addScaledVector(ikP, l1 * Math.sqrt(1 - c * c));
  hinge.crossVectors(ikU, ikP);
}

interface Leg {
  side: 1 | -1;
  thigh: BoneName;
  shin: BoneName;
  foot: BoneName;
  pedal: BoneName;
  fThigh: LimbFrame;
  fShin: LimbFrame;
  ankle: Vector3;
  footQ: Quaternion;
  pedalPos: Vector3;
  pedalQ: Quaternion;
}
interface Arm {
  side: 1 | -1;
  upper: BoneName;
  fore: BoneName;
  hand: BoneName;
  fUpper: LimbFrame;
  fFore: LimbFrame;
  wrist: Vector3;
  handQ: Quaternion;
}

function limbFrames(a: BoneName, j: BoneName, e: BoneName, pole: Vector3): [LimbFrame, LimbFrame] {
  const joint = new Vector3();
  const hinge = new Vector3();
  const [pa, pj, pe] = [rest(a), rest(j), rest(e)];
  solveIk(pa, pe, pa.distanceTo(pj), pj.distanceTo(pe), pole, joint, hinge);
  return [new LimbFrame(pj.clone().sub(pa), hinge), new LimbFrame(pe.clone().sub(pj), hinge)];
}

const v0 = new Vector3();
const v1 = new Vector3();
const v2 = new Vector3();
const q0 = new Quaternion();
const q1 = new Quaternion();
const joint = new Vector3();
const hinge = new Vector3();
const pole = new Vector3();
const ONE = new Vector3(1, 1, 1);

export class RiderPose {
  /** Column-major 4×4 skinning matrices (rest pose → pose), one per entry of BONES. */
  readonly matrices = new Float32Array(BONES.length * 16);
  /** Posed joint positions and orientations. */
  readonly pos: Record<BoneName, Vector3>;
  readonly rot: Record<BoneName, Quaternion>;
  /** Roll of bike and rider about the contact line (rotation.z), + = to the right. */
  lean = 0;
  /** Crank angle of the right leg, rad, 0 = top, growing in riding direction. */
  crank = 1.2;
  /** 0 = single spokes … 1 = blurred disc. */
  spokeBlur = 0;
  /** 0 … 1: how much the jersey flutters. */
  flutter = 0;

  /** Smoothed state, 0..1 each. */
  readonly standing = new Spring();
  readonly tucked = new Spring();
  readonly braking = new Spring();
  readonly stopped = new Spring();
  readonly pedalling = new Spring();
  readonly inDrops = new Spring();
  private readonly footDown = new Spring();
  private readonly corner = new Spring();
  private readonly leanS = new Spring();
  private readonly kappa = new Spring();
  private readonly power = new Spring();
  private readonly grade = new Spring();
  private readonly cadence = new Spring();
  private readonly headYaw = new Spring();

  private crankVel = 0;
  private wheel = 0;
  private time: number;
  private coastMode: '' | 'level' | 'right up' | 'left up' | 'waiting' = '';
  private coastTarget = 0;
  private breathPhase: number;
  private isPedalling = false;
  private isStanding = false;
  private isTucked = false;
  private stillFor = 0;
  private isGrinding = false;
  /** On a climb: out of the saddle in this spell, and the seconds left of it. */
  private climbStand = false;
  private spell = 0;
  private spellNo: number;

  private readonly legs: [Leg, Leg];
  private readonly arms: [Arm, Arm];
  private readonly restPos: Record<BoneName, Vector3>;
  private readonly bikeQ = new Quaternion();
  private readonly steerQ = new Quaternion();

  /** `seed` keeps riders in a group from moving in step. */
  constructor(seed = 0) {
    this.time = seed * 7.31;
    this.breathPhase = seed * 5;
    this.spellNo = Math.floor(seed * 13);
    this.crank = 1.2 + seed * 2.4;
    this.pos = {} as Record<BoneName, Vector3>;
    this.rot = {} as Record<BoneName, Quaternion>;
    this.restPos = {} as Record<BoneName, Vector3>;
    for (const b of BONES) {
      this.pos[b] = rest(b);
      this.restPos[b] = rest(b);
      this.rot[b] = new Quaternion();
    }
    const leg = (s: 'L' | 'R', side: 1 | -1): Leg => {
      const p = KNEE_POLE.clone().setX(KNEE_POLE.x * side);
      const [fThigh, fShin] = limbFrames(`thigh${s}`, `shin${s}`, `foot${s}`, p);
      return {
        side,
        thigh: `thigh${s}`,
        shin: `shin${s}`,
        foot: `foot${s}`,
        pedal: `pedal${s}`,
        fThigh,
        fShin,
        ankle: new Vector3(),
        footQ: new Quaternion(),
        pedalPos: new Vector3(),
        pedalQ: new Quaternion(),
      };
    };
    const arm = (s: 'L' | 'R', side: 1 | -1): Arm => {
      const p = ELBOW_POLE.clone().setX(ELBOW_POLE.x * side);
      const [fUpper, fFore] = limbFrames(`upper${s}`, `fore${s}`, `hand${s}`, p);
      return {
        side,
        upper: `upper${s}`,
        fore: `fore${s}`,
        hand: `hand${s}`,
        fUpper,
        fFore,
        wrist: new Vector3(),
        handQ: new Quaternion(),
      };
    };
    this.legs = [leg('L', 1), leg('R', -1)];
    this.arms = [arm('L', 1), arm('R', -1)];
    this.solve();
  }

  update(dtIn: number, m: RiderMotion): void {
    const dt = clamp(Number.isFinite(dtIn) ? dtIn : 0, 0, 0.5);
    const speed = Math.max(0, m.speed || 0);
    this.time += dt;
    this.decide(dt, m, speed);

    const cadence = this.cadence.step(this.isPedalling ? m.cadence : 0, 8, dt);
    this.pedalling.step(this.isPedalling ? 1 : 0, 6, dt);
    this.standing.step(this.isStanding ? 1 : 0, 5, dt);
    this.tucked.step(this.isTucked ? 1 : 0, 3.2, dt);
    this.braking.step(clamp(Number(m.braking) || 0, 0, 1), 7, dt);
    const stop = this.stillFor > 0.35;
    this.stopped.step(stop ? 1 : 0, stop ? 5 : 7, dt);
    this.footDown.step(stop ? 1 : 0, stop ? 6 : 9, dt);
    const wkg = this.power.x / 75;
    const sprint = this.isStanding && wkg > 7.5;
    this.inDrops.step(this.isTucked || sprint ? 1 : 0, 5, dt);
    this.grade.step(m.gradePct || 0, 2, dt);

    // Cornering: balance lean, and the bars that go with it.
    const kappa = this.kappa.step(clamp(m.curvature || 0, -0.4, 0.4), 6, dt);
    this.leanS.step(leanFor(speed, m.curvature || 0), 4.5, dt);
    this.lean = clamp(this.leanS.x + this.wobble(speed) * (1 - this.stopped.x), -MAX_LEAN, MAX_LEAN);
    this.corner.step(
      smooth(10 * DEG, 22 * DEG, Math.abs(this.leanS.x)) *
        Math.sign(this.leanS.x) *
        (this.isPedalling ? 0.15 : 1),
      4,
      dt,
    );
    const lookAhead = clamp(kappa * Math.max(6, speed * 1.4), -0.6, 0.6);
    this.headYaw.step(lookAhead + this.idleLook(), 4, dt);

    this.breathPhase += mix(1.7, 4.6, smooth(1, 6, wkg)) * dt;
    this.wheel = (this.wheel + (speed / WHEEL_RADIUS) * dt) % TAU;
    this.spokeBlur = smooth(2, 6.5, speed);
    this.flutter = smooth(6, 20, speed + 12 * (m.wind ?? 0));
    this.turnCranks(dt, cadence);
    this.solve();
  }

  /** Discrete decisions with hysteresis; everything downstream is smoothed. */
  private decide(dt: number, m: RiderMotion, speed: number): void {
    const cad = m.cadence || 0;
    this.isPedalling = cad > (this.isPedalling ? 5 : 10);
    const wkg = this.power.step(Math.max(0, m.powerW || 0), 1.8, dt) / 75;
    const grade = m.gradePct || 0;

    // Out of the saddle: grinding up something steep, in turns with sitting down again; or sprinting.
    this.isGrinding = this.isGrinding ? grade > 5.5 && cad < 78 : grade > 7 && cad < 70;
    this.spell -= dt;
    if (!this.isGrinding) {
      this.climbStand = false;
      this.spell = 0;
    } else if (this.spell <= 0) {
      this.climbStand = !this.climbStand;
      const r = Math.abs(Math.sin(++this.spellNo * 12.9898) * 43758.5453) % 1;
      this.spell = this.climbStand ? 11 + 9 * r : 18 + 20 * r;
    }
    const sprinting = wkg > (this.isStanding ? 4.7 : 5.5);
    this.isStanding = this.isPedalling && speed > 0.8 && (sprinting || this.climbStand);

    this.isTucked =
      !this.isPedalling &&
      speed > (this.isTucked ? 11 : 12.5) &&
      (Number(m.braking) || 0) < 0.15 &&
      Math.abs(this.leanS.x) < (this.isTucked ? 24 : 18) * DEG;

    this.stillFor = speed < 0.35 && !this.isPedalling ? this.stillFor + dt : 0;
  }

  private turnCranks(dt: number, cadence: number): void {
    if (this.isPedalling) {
      this.coastMode = '';
      const w = (cadence / 60) * TAU;
      const k = 9;
      const e = Math.exp(-k * dt);
      this.crank += w * dt + ((this.crankVel - w) * (1 - e)) / k;
      this.crankVel = w + (this.crankVel - w) * e;
      if (this.crank > TAU * 64) this.crank -= TAU * 64;
      return;
    }
    // Freewheeling: level cranks; outside pedal down in a bend; ready to push off when standing.
    const omega = 4.5;
    const bend = this.corner.x * (this.coastMode.endsWith('up') ? 1.3 : 1);
    const mode =
      this.stillFor > 0.2 ? 'waiting' : bend > 0.5 ? 'right up' : bend < -0.5 ? 'left up' : 'level';
    if (mode !== this.coastMode) {
      this.coastMode = mode;
      const phase = { waiting: 65 * DEG, 'right up': 0, 'left up': Math.PI, level: Math.PI / 2 }[mode];
      const period = mode === 'level' ? Math.PI : TAU;
      const comesToRest = this.crank + this.crankVel / omega;
      this.coastTarget = phase + Math.round((comesToRest - phase) / period) * period;
    }
    crankSpring.x = this.crank;
    crankSpring.v = this.crankVel;
    this.crank = crankSpring.step(this.coastTarget, omega, dt);
    this.crankVel = crankSpring.v;
  }

  /** Nobody rides on rails: a few tenths of a degree, more when slow. */
  private wobble(speed: number): number {
    const a = mix(1.1, 0.25, smooth(2, 9, speed)) * DEG * smooth(0.3, 2, speed);
    return a * (Math.sin(this.time * 1.31) * 0.6 + Math.sin(this.time * 2.17 + 1.3) * 0.4);
  }

  private idleLook(): number {
    const t = this.time;
    const calm = Math.sin(t * 0.43) * Math.sin(t * 0.171 + 2);
    return calm * mix(0.05, 0.45, this.stopped.x);
  }

  private solve(): void {
    const { pos, rot, restPos } = this;
    const stand = clamp(this.standing.x, 0, 1);
    const tuck = clamp(this.tucked.x, 0, 1);
    const brake = clamp(this.braking.x, 0, 1) * (1 - this.stopped.x);
    const stop = clamp(this.stopped.x, 0, 1);
    const ped = clamp(this.pedalling.x, 0, 1);
    const c = this.crank;
    const wkg = this.power.x / 75;
    const effort = smooth(1, 6, wkg);
    const cadN = clamp(this.cadence.x / 90, 0, 1.4);
    const climb = smooth(3, 9, this.grade.x);

    // ── bike ── (sways under a standing rider: away from the pushing leg; leans over when stopped)
    const swayAmp = mix(6.5, 9, smooth(4, 9, wkg)) * DEG;
    const sway =
      -Math.sin(c) * swayAmp * stand * ped - Math.sin(c) * 0.35 * DEG * ped * (1 - stand) * (1 + effort);
    this.bikeQ.setFromAxisAngle(Z, sway - 6 * DEG * stop);
    const steer =
      clamp(-Math.atan(WHEELBASE * this.kappa.x) * 1.15, -0.6, 0.6) -
      sway * 0.22 +
      this.leanS.v * 0.035 * (1 - stop) +
      0.16 * stop;
    this.steerQ.setFromAxisAngle(STEER_AXIS, steer).premultiply(this.bikeQ);
    pos.frame.set(0, 0, 0);
    rot.frame.copy(this.bikeQ);
    this.onBike('steer', pos.steer);
    rot.steer.copy(this.steerQ);
    this.onSteer(v0.copy(restPos.wheelF), pos.wheelF);
    rot.wheelF.copy(this.steerQ).multiply(q0.setFromAxisAngle(X, this.wheel));
    this.onBike('wheelR', pos.wheelR);
    rot.wheelR.copy(this.bikeQ).multiply(q0.setFromAxisAngle(X, this.wheel));
    this.onBike('crank', pos.crank);
    rot.crank.copy(this.bikeQ).multiply(q0.setFromAxisAngle(X, c));

    // ── feet ──
    const down = clamp(this.footDown.x, 0, 1);
    for (const leg of this.legs) {
      const a = leg.side === 1 ? c + Math.PI : c;
      const coastPitch = 9 * DEG;
      const pitch = mix(coastPitch, footPitch(a, climb * (1 - stand) - 0.8 * stand), ped);
      v0.set(PEDAL_X * leg.side, Math.cos(a) * CRANK_LENGTH, Math.sin(a) * CRANK_LENGTH).add(restPos.crank);
      leg.pedalPos.copy(v0).applyQuaternion(this.bikeQ);
      leg.pedalQ.copy(this.bikeQ).multiply(q0.setFromAxisAngle(X, pitch));
      leg.footQ.copy(leg.pedalQ);
      leg.ankle.copy(ANKLE);
      leg.ankle.x *= leg.side;
      leg.ankle.applyQuaternion(leg.footQ).add(leg.pedalPos);
      if (leg.side === 1 && down > 0) {
        // left foot on the ground, a step out and in front of the pedal; lifted over an arc in between
        v1.set(0.27, 0.0985, 0.03);
        q1.setFromAxisAngle(Y, 12 * DEG);
        leg.ankle.lerp(v1, down);
        leg.ankle.y += Math.sin(Math.PI * down) * 0.04;
        leg.ankle.x += Math.sin(Math.PI * down) * 0.05;
        leg.footQ.slerp(q1, down);
        leg.pedalQ.copy(this.bikeQ).multiply(q0.setFromAxisAngle(X, mix(pitch, 0, down)));
      }
      pos[leg.pedal].copy(leg.pedalPos);
      rot[leg.pedal].copy(leg.pedalQ);
    }

    // ── hands ──
    const drops = clamp(this.inDrops.x, 0, 1);
    for (const arm of this.arms) {
      const s = arm.side;
      q0.setFromAxisAngle(Z, DROPS_ROLL * s * drops);
      q1.setFromAxisAngle(X, 4 * DEG * drops - 5 * DEG * brake);
      arm.handQ.copy(q0).multiply(q1);
      v0.copy(GRIP).add(v1.set(...REST.handL)); // held point on the hood
      v0.lerp(DROPS, drops);
      v0.x += Math.sin(Math.PI * drops) * 0.03;
      v0.x *= s;
      v1.copy(GRIP);
      v1.x *= s;
      v0.sub(v1.applyQuaternion(arm.handQ));
      this.onSteer(v0, arm.wrist);
      arm.handQ.premultiply(this.steerQ);
    }

    // ── trunk ──
    const beat = Math.sin(2 * c - 0.6);
    const breath = Math.sin(this.breathPhase) * mix(0.35, 0.8, effort) * DEG;
    // the hip of the extending leg drops (right leg extends towards c = π)
    const rock = -Math.cos(c - 0.35) * ped * mix(1.3, 2.6, effort) * mix(0.7, 1.2, cadN) * DEG;
    const inside = this.leanS.x;

    const px = -Math.sin(c) * 0.004 * ped - inside * 0.035 - Math.sin(c) * 0.016 * stand * ped + 0.035 * stop;
    let py = beat * 0.0022 * ped * (0.5 + effort);
    let pz = 0;
    // blend of the postures, relative to sitting on the hoods
    py += stand * (0.026 + beat * 0.012) - tuck * 0.004 - stop * 0.062 + brake * 0.002;
    pz += stand * 0.2 - tuck * 0.03 - brake * 0.022 + stop * 0.285 + climb * (1 - stand) * 0.008;
    const relaxed = (1 - ped) * (1 - tuck) * (1 - stop) * (1 - brake);
    let pelvisPitch =
      tuck * 13 +
      stand * -4 -
      brake * 3 -
      stop * 22 +
      effort * (1 - stand) * 3 -
      relaxed * 1.5 -
      climb * (1 - stand) * 1;
    const spinePitch = tuck * 5 + effort * 1.5 * (1 - stand) - stand * 3 + stop * 4 - brake * 1;
    const chestPitch = tuck * 3 + effort * 1.5 - stand * 2 + stop * 4;

    const pelvisRoll = rock + inside * 0.06 + stand * -sway * 0.25 - stop * 2.5 * DEG;
    const chestRoll = -rock * 0.65 + inside * 0.14 + stand * sway * 0.2 + stop * 1.5 * DEG;
    const twist = -Math.sin(c) * ped * mix(0.8, 1.6, effort) * DEG;

    const place = () => {
      pos.pelvis.set(restPos.pelvis.x + px, restPos.pelvis.y + py, restPos.pelvis.z + pz);
      euler(rot.pelvis, pelvisPitch * DEG, twist, pelvisRoll);
      this.child('spine', 'pelvis');
      euler(
        rot.spine,
        (pelvisPitch + spinePitch) * DEG + breath * 0.3,
        twist * 0.2,
        (pelvisRoll + chestRoll) / 2,
      );
      this.child('chest', 'spine');
      euler(
        rot.chest,
        (pelvisPitch + spinePitch + chestPitch) * DEG + breath,
        -twist * 0.8 - this.headYaw.x * 0.14,
        chestRoll,
      );
      this.child('head', 'chest');
      for (const leg of this.legs) this.child(leg.thigh, 'pelvis');
      for (const arm of this.arms) this.child(arm.upper, 'chest');
    };
    place();
    // Hands and feet stay where they belong: give way with the trunk when a limb would have to stretch.
    for (let i = 0; i < 4; i++) {
      let moved = false;
      for (const leg of this.legs) {
        const over = pos[leg.thigh].distanceTo(leg.ankle) - (THIGH + SHIN) * 0.992;
        if (over > 1e-4) {
          v0.subVectors(leg.ankle, pos[leg.thigh]).normalize();
          py += v0.y * over * 1.05;
          pz += v0.z * over * 1.05;
          moved = true;
        }
      }
      for (const arm of this.arms) {
        const over = pos[arm.upper].distanceTo(arm.wrist) - (UPPER_ARM + FOREARM) * 0.99;
        if (over > 1e-4) {
          pelvisPitch += (over / 0.42 / DEG) * 1.15;
          moved = true;
        }
      }
      if (!moved) break;
      place();
    }

    // ── head ── level with the horizon, looking into the bend
    const nod = Math.sin(c * 2 + 0.8) * 0.5 * DEG * ped * (0.3 + effort);
    const headPitch = (tuck * 9 + effort * 4 + stand * 3 - brake * 2 - stop * 3) * DEG + nod;
    q0.setFromAxisAngle(Z, -this.lean * 0.78 + chestRoll * 0.3);
    q1.setFromAxisAngle(Y, -this.headYaw.x);
    rot.head.copy(q0).multiply(q1).multiply(q2.setFromAxisAngle(X, headPitch));

    // ── limbs ──
    for (const leg of this.legs) {
      const s = leg.side;
      // the inside knee opens when coasting through a tight bend (right-hand bend: right leg)
      const open = clamp(-this.corner.x * s, 0, 1) * (1 - ped * 0.8);
      pole.copy(KNEE_POLE);
      pole.x = (pole.x + open * 0.75 + stop * (s === 1 ? 0.18 : 0.12) - tuck * 0.09) * s;
      solveIk(pos[leg.thigh], leg.ankle, THIGH, SHIN, pole, joint, hinge);
      pos[leg.shin].copy(joint);
      pos[leg.foot].copy(leg.ankle);
      leg.fThigh.rotation(rot[leg.thigh], v0.subVectors(joint, pos[leg.thigh]), hinge);
      leg.fShin.rotation(rot[leg.shin], v0.subVectors(leg.ankle, joint), hinge);
      rot[leg.foot].copy(leg.footQ).multiply(q0.setFromAxisAngle(X, -REST_FOOT_PITCH));
    }
    for (const arm of this.arms) {
      const s = arm.side;
      pole.copy(ELBOW_POLE);
      pole.x = (pole.x + stand * 0.35 + drops * 0.45 + tuck * -0.35 + effort * 0.1 - brake * 0.1) * s;
      solveIk(pos[arm.upper], arm.wrist, UPPER_ARM, FOREARM, pole, joint, hinge);
      pos[arm.fore].copy(joint);
      pos[arm.hand].copy(arm.wrist);
      arm.fUpper.rotation(rot[arm.upper], v0.subVectors(joint, pos[arm.upper]), hinge);
      v0.subVectors(arm.wrist, joint).normalize();
      arm.fFore.rotation(rot[arm.fore], v0, hinge);
      // spread the turn of the hand over the forearm
      rot[arm.fore].premultiply(q0.setFromAxisAngle(v0, DROPS_ROLL * s * drops * 0.45));
      rot[arm.hand].copy(arm.handQ);
    }

    for (let i = 0; i < BONES.length; i++) {
      const b = BONES[i]!;
      m1.compose(pos[b], rot[b], ONE);
      v0.copy(restPos[b]).negate().applyMatrix4(m1);
      m1.setPosition(v0);
      m1.toArray(this.matrices, i * 16);
    }
  }

  private onBike(b: BoneName, out: Vector3): void {
    out.copy(this.restPos[b]).applyQuaternion(this.bikeQ);
  }

  private onSteer(p: Vector3, out: Vector3): void {
    const o = this.restPos.steer;
    v2.copy(o).applyQuaternion(this.bikeQ);
    out.copy(p).sub(o).applyQuaternion(this.steerQ).add(v2);
  }

  private child(b: BoneName, parent: BoneName): void {
    this.pos[b]
      .subVectors(this.restPos[b], this.restPos[parent])
      .applyQuaternion(this.rot[parent])
      .add(this.pos[parent]);
  }

  /** A point of the rest-pose model in the current pose (lean space). */
  skinned(b: BoneName, p: Vector3): Vector3 {
    return p.applyMatrix4(m1.fromArray(this.matrices, BONE_INDEX[b] * 16));
  }
}

const crankSpring = new Spring();
const q2 = new Quaternion();
const qe = new Quaternion();
/** Roll · yaw · pitch (pitch first). */
function euler(out: Quaternion, pitch: number, yaw: number, roll: number): Quaternion {
  return out
    .setFromAxisAngle(Z, roll)
    .multiply(qe.setFromAxisAngle(Y, yaw))
    .multiply(qe.setFromAxisAngle(X, pitch));
}
