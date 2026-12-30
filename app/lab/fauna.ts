/**
 * Line-up of all animals, people, props and vehicles.
 * ?show=cow_brown,horse  kinds (default all) · ?set=fauna|props · ?gait=walk · ?scene=herd|road|lineup · ?t=3 freezes time
 * ?cam=x,y,z&at=x,y,z&fov=30 · ?row=8 per row · ?gap=3 metres · ?yaw=60 degrees · ?snow=1 ?wet=1
 */
import * as THREE from 'three';
import { worldUniforms } from '../src/world/atmosphere';
import {
  createAnimals,
  loadFauna,
  type AnimalGait,
  type AnimalItem,
  type AnimalKind,
} from '../src/world/fauna';
import { createProps, createVehicle, loadProps, type VehicleKind } from '../src/world/propkit';
import { bench } from './common';

const q = new URLSearchParams(location.search);
const num = (k: string, d: number) => Number(q.get(k) ?? d);
const vec = (k: string, d: string) => (q.get(k) ?? d).split(',').map(Number) as [number, number, number];

const { scene, camera, controls, sun, run } = bench();
sun.shadow.normalBias = 0.02;
worldUniforms.uSnow.value = num('snow', 0);
worldUniforms.uWet.value = num('wet', 0);
camera.fov = num('fov', 40);
camera.updateProjectionMatrix();

const at = (x: number, y: number, z: number, yaw: number, s = 1) =>
  new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(yaw)),
    new THREE.Vector3(s, s, s),
  );

const GAIT: Partial<Record<AnimalKind, AnimalGait>> = {
  spectator_a: 'cheer',
  spectator_b: 'cheer',
  hiker_a: 'walk',
  hiker_b: 'walk',
  swan: 'float',
};

const VEHICLES = new Set<string>(['car_red', 'car_blue', 'car_white', 'postbus', 'tractor', 'motorbike']);

async function main() {
  const fauna = await loadFauna();
  const set = q.get('set') ?? 'fauna';
  const show = q.get('show')?.split(',');
  const yaw = num('yaw', 60);
  const row = num('row', 8);
  const gap = num('gap', 3);
  let cam = '0,2.2,9';
  let target = '0,0.8,0';

  if (q.get('scene') === 'herd') {
    const herd: Record<string, AnimalItem[]> = {};
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 16; i++) {
      const kind = i % 5 === 4 ? 'calf' : (q.get('kind') ?? (i % 2 ? 'cow_brown' : 'cow_spotted'));
      const x = ((i % 4) - 1.5) * 6 + (rnd() - 0.5) * 4;
      const z = -Math.floor(i / 4) * 6 + (rnd() - 0.5) * 4;
      const gait: AnimalGait = i % 7 === 3 ? 'walk' : i % 5 === 2 ? 'stand' : 'graze';
      (herd[kind] ??= []).push({
        matrix: at(x, 0, z, rnd() * 360),
        gait,
        phase: rnd(),
        range: gait === 'walk' ? 8 : 0,
      });
    }
    for (const [k, items] of Object.entries(herd)) {
      if (fauna.kinds.has(k as AnimalKind)) scene.add(createAnimals(fauna, k as AnimalKind, items, true));
    }
    cam = '0,1.7,15';
    target = '0,1,0';
  } else if (set === 'fauna') {
    const kinds = [...fauna.kinds.keys()].filter((k) => !show || show.includes(k));
    kinds.forEach((kind, i) => {
      const x = ((i % row) - (Math.min(row, kinds.length) - 1) / 2) * gap;
      const z = -Math.floor(i / row) * gap;
      const gait = (q.get('gait') as AnimalGait | null) ?? GAIT[kind] ?? 'stand';
      const air = gait === 'fly' || gait === 'soar';
      scene.add(
        createAnimals(
          fauna,
          kind,
          [
            {
              matrix: at(x, air ? 1.2 : 0, z, yaw),
              gait,
              phase: num('phase', 0.1),
              radius: air ? 0.5 : undefined,
            },
          ],
          true,
        ),
      );
    });
  }

  const vehicles: { object: THREE.Object3D; roll(m: number): void }[] = [];
  if (set === 'props') {
    const props = await loadProps();
    const kinds = [...props.kinds.keys()].filter((k) => !show || show.includes(k));
    kinds.forEach((kind, i) => {
      const x = ((i % row) - (Math.min(row, kinds.length) - 1) / 2) * gap;
      const z = -Math.floor(i / row) * gap;
      if (VEHICLES.has(kind)) {
        const v = createVehicle(props, kind as VehicleKind, true);
        v.object.applyMatrix4(at(x, 0, z, yaw));
        scene.add(v.object);
        vehicles.push(v);
      } else {
        const n = num('repeat', 1); // sections in a row along z
        const step = props.kinds.get(kind)!.size.z;
        const ms = Array.from({ length: n }, (_, j) =>
          at(x, num('lift', 0), z, yaw).multiply(at(0, 0, j * step, 0)),
        );
        scene.add(createProps(props, kind, ms, true));
      }
    });
  }

  camera.position.set(...vec('cam', cam));
  controls.target.set(...vec('at', target));
  controls.update();
  const frozen = q.get('t');
  run((_dt, t) => {
    for (const v of vehicles) v.roll(frozen ? Number(frozen) : t * 3);
    if (frozen) worldUniforms.uTime.value = Number(frozen);
  });
}
void main();
