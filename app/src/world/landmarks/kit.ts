/**
 * Parts for landmarks. Every function returns a geometry with a baked colour; `model` merges them into one mesh with
 * the shared painted material (one draw call). Sizes in metres; boxes and columns stand on y = 0 until moved with
 * `.translate(x, y, z)` / `.rotateY(rad)`.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { worldMaterial } from '../atmosphere';

type Geo = THREE.BufferGeometry;
type Colour = THREE.ColorRepresentation;

/** Common paints (sRGB), a little darker than in reality: the sun of the world is bright. */
export const PAINT = {
  white: 0xe4e1d8,
  plaster: 0xd9d0bb,
  ochre: 0xc9a862,
  sandstone: 0xb0a184,
  limestone: 0xb9b5a8,
  granite: 0x85837e,
  concrete: 0xa3a29c,
  brick: 0x9a5138,
  tile: 0x8f4a31,
  slate: 0x4b4f54,
  copper: 0x6fa08c,
  gold: 0xc9a13a,
  wood: 0x6b4a2f,
  darkWood: 0x40291a,
  silverWood: 0x8c8376,
  steel: 0x8c9196,
  glass: 0x2c3a44,
  red: 0xb81c12,
  green: 0x3f6d3a,
} as const;

/** Bakes a colour into a geometry (and makes it mergeable: no index, no uv). */
export function paint(g: Geo, colour: Colour): Geo {
  const out = g.index ? g.toNonIndexed() : g;
  if (out !== g) g.dispose();
  for (const k of Object.keys(out.attributes)) if (k !== 'position' && k !== 'normal') out.deleteAttribute(k);
  const c = new THREE.Color(colour);
  const n = out.getAttribute('position').count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  out.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return out;
}

/** Box on the ground: width (x), height (y), depth (z). */
export const box = (w: number, h: number, d: number, colour: Colour): Geo =>
  paint(new THREE.BoxGeometry(w, h, d).translate(0, h / 2, 0), colour);

/** Column, tower or cone on the ground: radius below, radius on top (0 = pointed). */
export const column = (r0: number, r1: number, h: number, colour: Colour, sides = 16): Geo =>
  paint(new THREE.CylinderGeometry(r1, r0, h, sides).translate(0, h / 2, 0), colour);

/** Body of revolution from [radius, height] pairs, from the bottom up: onion domes, vases, towers. */
export const turned = (profile: readonly (readonly [number, number])[], colour: Colour, sides = 24): Geo =>
  paint(
    new THREE.LatheGeometry(
      profile.map(([r, y]) => new THREE.Vector2(r, y)),
      sides,
    ),
    colour,
  );

/** Outline in the x/y plane (counter-clockwise, optional holes) pulled `depth` towards −z; its front is at z = 0. */
export function slab(
  outline: readonly (readonly [number, number])[],
  depth: number,
  colour: Colour,
  holes: readonly (readonly (readonly [number, number])[])[] = [],
): Geo {
  const vec = (l: readonly (readonly [number, number])[]) => l.map(([x, y]) => new THREE.Vector2(x, y));
  const s = new THREE.Shape(vec(outline));
  for (const h of holes) s.holes.push(new THREE.Path(vec(h)));
  return paint(new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false }).translate(0, 0, -depth), colour);
}

/** Gable roof with its lower edge at y = 0, ridge along x, overhang included in w / d. */
export function gable(w: number, rise: number, d: number, colour: Colour): Geo {
  const g = new THREE.ExtrudeGeometry(
    new THREE.Shape([new THREE.Vector2(-d / 2, 0), new THREE.Vector2(d / 2, 0), new THREE.Vector2(0, rise)]),
    { depth: w, bevelEnabled: false },
  );
  return paint(g.translate(0, 0, -w / 2).rotateY(Math.PI / 2), colour);
}

/** Hipped or pyramid roof: lower edge w × d at y = 0, ridge of length `ridge` along x (0 = pyramid). */
export function hip(w: number, rise: number, d: number, ridge: number, colour: Colour): Geo {
  const [x, z, r] = [w / 2, d / 2, ridge / 2];
  const A = [-x, 0, z];
  const B = [x, 0, z];
  const C = [x, 0, -z];
  const D = [-x, 0, -z];
  const P = [-r, rise, 0];
  const Q = [r, rise, 0];
  const tri = [A, B, Q, A, Q, P, C, D, P, C, P, Q, B, C, Q, D, A, P, A, D, C, A, C, B];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(tri.flat()), 3));
  g.computeVertexNormals();
  return paint(g, colour);
}

/** Round bar between two points: cables, railings, masts, spokes. */
export function bar(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  r: number,
  colour: Colour,
  sides = 6,
): Geo {
  const p = new THREE.Vector3(...a);
  const v = new THREE.Vector3(...b).sub(p);
  const g = new THREE.CylinderGeometry(r, r, v.length(), sides).translate(0, v.length() / 2, 0);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), v.normalize()));
  return paint(g.translate(p.x, p.y, p.z), colour);
}

/** The same part several times: `repeat(5, (i) => box(1, 2, 0.1, PAINT.glass).translate(i * 3, 1, 4))`. */
export const repeat = (n: number, part: (i: number) => Geo | Geo[]): Geo[] =>
  Array.from({ length: n }, (_, i) => part(i)).flat();

let material: THREE.MeshLambertMaterial | null = null;

/** Merges the parts into one mesh; give them in any order, they are freed. */
export function model(parts: readonly Geo[]): THREE.Mesh {
  const g = mergeGeometries([...parts])!;
  for (const p of parts) p.dispose();
  g.computeBoundingSphere();
  material ??= worldMaterial(
    new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }),
    'landmark',
  );
  return new THREE.Mesh(g, material);
}
