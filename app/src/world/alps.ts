import * as THREE from 'three';
import { fbm } from './rng';

/** Static low-poly Alps silhouette ring in the far distance (SPEC §9.2). Follows the camera. */
export function createAlpsRing(seed: number, radius = 7000): THREE.Mesh {
  const segs = 360;
  const pos: number[] = [];
  const col: number[] = [];
  const rock = new THREE.Color(0x6d7f95);
  const far = new THREE.Color(0x8fa3bb);
  const snow = new THREE.Color(0xf4f7fb);
  // Ridged noise → sharp, irregular peaks.
  const peak = (i: number) => {
    // Sample noise on a circle so the ring is seamless.
    const ang = (i / segs) * Math.PI * 2;
    const cx = Math.cos(ang);
    const sz = Math.sin(ang);
    const ridge = 1 - Math.abs(2 * fbm(cx * 2 + 5, sz * 2 + 5, seed) - 1);
    const big = fbm(cx * 0.5 + 9, sz * 0.5 + 9, seed + 2);
    const jag = (fbm(cx * 9 + 20, sz * 9 + 20, seed + 1) - 0.5) * 220;
    return Math.max(90, 160 + 900 * ridge ** 2.2 * (0.45 + big) + jag * 0.6);
  };
  const heights = Array.from({ length: segs + 1 }, (_, i) => peak(i % segs));
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2;
    const a1 = ((i + 1) / segs) * Math.PI * 2;
    const h0 = heights[i]!;
    const h1 = heights[i + 1]!;
    const p = (a: number, h: number): [number, number, number] => [
      Math.cos(a) * radius,
      h,
      Math.sin(a) * radius,
    ];
    const b0 = p(a0, -200);
    const b1 = p(a1, -200);
    const t0 = p(a0, h0);
    const t1 = p(a1, h1);
    const mid0 = p(a0, h0 * 0.86);
    const mid1 = p(a1, h1 * 0.86);
    // lower rock band
    pos.push(...b0, ...mid0, ...b1, ...b1, ...mid0, ...mid1);
    for (let k = 0; k < 6; k++) col.push(far.r, far.g, far.b);
    // upper band: snow on high peaks
    pos.push(...mid0, ...t0, ...mid1, ...mid1, ...t0, ...t1);
    const c0 = h0 > 620 ? snow : rock;
    const c1 = h1 > 620 ? snow : rock;
    col.push(
      rock.r,
      rock.g,
      rock.b,
      c0.r,
      c0.g,
      c0.b,
      rock.r,
      rock.g,
      rock.b,
      rock.r,
      rock.g,
      rock.b,
      c0.r,
      c0.g,
      c0.b,
      c1.r,
      c1.g,
      c1.b,
    );
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const m = new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(g, m);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  return mesh;
}

/** Large ground disc under the terrain strips so gaps between chunks are never see-through. */
export function createGround(): THREE.Mesh {
  const g = new THREE.CircleGeometry(9000, 48);
  g.rotateX(-Math.PI / 2);
  const m = new THREE.MeshLambertMaterial({ color: 0x4e8a39 });
  const mesh = new THREE.Mesh(g, m);
  mesh.frustumCulled = false;
  return mesh;
}
