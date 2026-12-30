import { readFileSync } from 'node:fs';
import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import {
  BONES,
  CRANK_LENGTH,
  FOREARM,
  footPitch,
  leanFor,
  MAX_LEAN,
  PEDAL_REST,
  REST,
  RiderPose,
  SHIN,
  Spring,
  THIGH,
  UPPER_ARM,
  WHEEL_RADIUS,
  type RiderMotion,
} from '@/world/rider/pose';

const DEG = Math.PI / 180;
const motion = (m: Partial<RiderMotion> = {}): RiderMotion => ({
  cadence: 88,
  speed: 9,
  gradePct: 0,
  curvature: 0,
  powerW: 200,
  braking: 0,
  ...m,
});
const run = (p: RiderPose, seconds: number, m: Partial<RiderMotion>, fps = 60, each?: () => void) => {
  for (let i = 0; i < Math.round(seconds * fps); i++) {
    p.update(1 / fps, motion(m));
    each?.();
  }
};
const STATES: Record<string, Partial<RiderMotion>> = {
  cruise: {},
  climb: { cadence: 74, speed: 4, gradePct: 7, powerW: 280 },
  stand: { cadence: 60, speed: 3.5, gradePct: 12, powerW: 340 },
  sprint: { cadence: 110, speed: 16, powerW: 900 },
  tuck: { cadence: 0, speed: 18, gradePct: -9, powerW: 0 },
  right: { cadence: 0, speed: 9, curvature: 1 / 14, powerW: 0 },
  left: { cadence: 0, speed: 9, curvature: -1 / 14, powerW: 0 },
  brake: { cadence: 0, speed: 9, braking: 1, powerW: 0 },
  stop: { cadence: 0, speed: 0, powerW: 0 },
};
/** Pedal under the foot, as the shoe sees it. */
const shoeGap = (p: RiderPose, side: 'L' | 'R') => {
  const sole = p.skinned(
    `foot${side}`,
    new Vector3(PEDAL_REST[0] * (side === 'L' ? 1 : -1), PEDAL_REST[1], PEDAL_REST[2]),
  );
  return sole.distanceTo(p.pos[`pedal${side}`]);
};

describe('rider pose', () => {
  it('uses the rig of the model file', () => {
    const b = readFileSync(new URL('../src/world/assets/cyclist.glb', import.meta.url));
    const json = JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString()) as {
      scenes: { extras: { rest: Record<string, number[]> } }[];
    };
    const inFile = json.scenes[0]!.extras.rest;
    expect(Object.keys(inFile)).toEqual(BONES);
    for (const n of BONES) REST[n].forEach((x, i) => expect(inFile[n]![i]).toBeCloseTo(x, 4));
  });

  it('matches the physics: 2.105 m per wheel turn, 172.5 mm cranks', () => {
    expect(2 * Math.PI * WHEEL_RADIUS).toBeCloseTo(2.105, 6);
    const p = new RiderPose();
    run(p, 3, {}, 60, () => {
      const bb = p.pos.crank;
      expect(p.pos.pedalR.clone().setX(0).distanceTo(bb.clone().setX(0))).toBeCloseTo(CRANK_LENGTH, 2);
    });
  });

  it('keeps feet on the pedals, hands on the bars and limbs at their length in every state and transition', () => {
    const p = new RiderPose(0.3);
    const order = [
      'cruise',
      'stand',
      'cruise',
      'sprint',
      'tuck',
      'right',
      'left',
      'brake',
      'climb',
      'tuck',
      'stand',
    ];
    for (const s of order)
      run(p, 4, STATES[s]!, 60, () => {
        for (const side of ['L', 'R'] as const) {
          expect(shoeGap(p, side), `${s} foot ${side}`).toBeLessThan(0.002);
          const { pos } = p;
          const len = (a: Vector3, b: Vector3) => a.distanceTo(b);
          expect(len(pos[`thigh${side}`], pos[`shin${side}`])).toBeCloseTo(THIGH, 4);
          expect(len(pos[`shin${side}`], pos[`foot${side}`]), `${s} shin`).toBeCloseTo(SHIN, 2);
          expect(len(pos[`upper${side}`], pos[`fore${side}`])).toBeCloseTo(UPPER_ARM, 4);
          expect(len(pos[`fore${side}`], pos[`hand${side}`]), `${s} forearm`).toBeCloseTo(FOREARM, 2);
        }
      });
  });

  it('moves without jumps', () => {
    const p = new RiderPose(0.7);
    const last = new Map(BONES.map((b) => [b, p.pos[b].clone()]));
    const names = Object.keys(STATES);
    for (let i = 0; i < names.length * 3; i++)
      run(p, 1.7, STATES[names[(i * 4) % names.length]!]!, 120, () => {
        for (const b of [
          'pelvis',
          'chest',
          'head',
          'handL',
          'handR',
          'shinL',
          'shinR',
          'footL',
          'footR',
        ] as const) {
          // the pedals of a sprint reach 2.1 m/s; nothing on the rider is allowed to be much faster
          expect(
            p.pos[b].distanceTo(last.get(b)!) * 120,
            `${b} in ${names[(i * 4) % names.length]}`,
          ).toBeLessThan(4);
          last.get(b)!.copy(p.pos[b]);
        }
      });
  });

  it('does not depend on the frame rate', () => {
    const a = new RiderPose();
    const b = new RiderPose();
    for (const s of ['cruise', 'tuck', 'right', 'cruise']) {
      run(a, 2, STATES[s]!, 120);
      run(b, 2, STATES[s]!, 30);
    }
    expect(Math.abs(a.crank - b.crank)).toBeLessThan(0.35);
    expect(a.lean).toBeCloseTo(b.lean, 2);
    expect(a.pos.pelvis.distanceTo(b.pos.pelvis)).toBeLessThan(0.01);
  });

  it('turns the cranks with the cadence and rests them level when coasting', () => {
    const p = new RiderPose();
    run(p, 3, { cadence: 90 });
    const c = p.crank;
    run(p, 4, { cadence: 90 });
    expect((p.crank - c) / (2 * Math.PI)).toBeCloseTo(6, 1);
    run(p, 3, { cadence: 0, speed: 7, powerW: 0 });
    expect(Math.abs(Math.sin(p.crank))).toBeGreaterThan(0.999);
  });

  it('leans into bends with v²κ/g and puts the outside pedal down', () => {
    expect(leanFor(10, 1 / 30)).toBeCloseTo(Math.atan(100 / 30 / 9.81), 6);
    expect(leanFor(20, 0.2)).toBe(MAX_LEAN);
    const p = new RiderPose();
    run(p, 4, STATES.right!);
    expect(p.lean).toBeGreaterThan(25 * DEG);
    expect(p.pos.pedalL.y).toBeLessThan(p.pos.pedalR.y - 0.3);
    run(p, 5, STATES.left!);
    expect(p.lean).toBeLessThan(-25 * DEG);
    expect(p.pos.pedalR.y).toBeLessThan(p.pos.pedalL.y - 0.3);
  });

  it('stands up on steep climbs, sits down in between, and stays seated on the flat', () => {
    const p = new RiderPose();
    let standing = 0;
    let changes = 0;
    let was = false;
    run(p, 180, STATES.stand!, 30, () => {
      const now = p.standing.x > 0.5;
      if (now) standing++;
      if (now !== was) changes++;
      was = now;
    });
    expect(standing / (180 * 30)).toBeGreaterThan(0.2);
    expect(standing / (180 * 30)).toBeLessThan(0.7);
    expect(changes).toBeGreaterThan(4);
    expect(changes).toBeLessThan(16);
    run(p, 60, {}, 30);
    expect(p.standing.x).toBeLessThan(0.01);
  });

  it('tucks on fast descents, not while braking', () => {
    const p = new RiderPose();
    const upright = p.pos.head.y;
    run(p, 4, STATES.tuck!);
    expect(p.tucked.x).toBeGreaterThan(0.95);
    expect(p.pos.head.y).toBeLessThan(upright - 0.1);
    run(p, 4, { ...STATES.tuck!, braking: 0.8 });
    expect(p.tucked.x).toBeLessThan(0.05);
  });

  it('puts one foot on the ground when standing still and gets it back on the pedal', () => {
    const p = new RiderPose();
    run(p, 4, STATES.stop!);
    expect(p.pos.footL.y).toBeLessThan(0.11);
    expect(p.pos.footL.x).toBeGreaterThan(0.2);
    expect(shoeGap(p, 'R')).toBeLessThan(0.002);
    run(p, 3, { cadence: 60, speed: 3 });
    expect(shoeGap(p, 'L')).toBeLessThan(0.002);
  });

  it('survives bad input', () => {
    const p = new RiderPose();
    p.update(NaN, { cadence: NaN, speed: NaN, gradePct: NaN, curvature: NaN, powerW: NaN, braking: NaN });
    p.update(10, motion());
    expect([...p.matrices].every(Number.isFinite)).toBe(true);
  });

  it('ankles: heel low in the push, toes down at the back', () => {
    expect(footPitch(90 * DEG)).toBeLessThan(6 * DEG);
    expect(footPitch(255 * DEG)).toBeGreaterThan(25 * DEG);
  });

  it('spring settles without overshoot', () => {
    const s = new Spring(0);
    let max = 0;
    for (let i = 0; i < 300; i++) max = Math.max(max, s.step(1, 5, 1 / 60));
    expect(max).toBeLessThanOrEqual(1);
    expect(s.x).toBeCloseTo(1, 4);
  });
});
