/** Test bench for single assets: same renderer, lights and haze as the world. Dev only (not part of the build). */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { configureRenderer, worldUniforms } from '../src/world/atmosphere';

export function bench(opts: { ground?: boolean } = {}) {
  document.body.style.cssText = 'margin:0;overflow:hidden;background:#000';
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  configureRenderer(renderer);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.setSize(innerWidth, innerHeight);
  document.body.append(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x9cc4e6);
  scene.add(new THREE.HemisphereLight(0xbcd8ff, 0x6b7a4a, 1.5));
  const sun = new THREE.DirectionalLight(0xfff0d8, 3.4);
  sun.position.copy(worldUniforms.uSunDir.value).multiplyScalar(60);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const c = sun.shadow.camera;
  c.left = c.bottom = -20;
  c.right = c.top = 20;
  c.far = 150;
  scene.add(sun);
  if (opts.ground !== false) {
    const g = new THREE.Mesh(
      new THREE.CircleGeometry(200, 48).rotateX(-Math.PI / 2),
      new THREE.MeshLambertMaterial({ color: 0x6f8f45 }),
    );
    g.receiveShadow = true;
    scene.add(g);
  }
  const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.05, 2000);
  camera.position.set(4, 2.2, 5);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, 1, 0);
  controls.update();
  const run = (cb?: (dt: number, t: number) => void) => {
    let last = performance.now();
    renderer.setAnimationLoop((now) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      worldUniforms.uTime.value = now / 1000;
      cb?.(dt, now / 1000);
      renderer.render(scene, camera);
      (window as unknown as { __labFrames: number }).__labFrames =
        ((window as unknown as { __labFrames?: number }).__labFrames ?? 0) + 1;
    });
  };
  return { renderer, scene, camera, controls, sun, run };
}
