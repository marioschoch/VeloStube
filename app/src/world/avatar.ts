import * as THREE from 'three';

/**
 * Low-poly cyclist from primitives (SPEC §9.4): pedal animation driven by cadence, rider colour, name tag.
 * Local frame: +z = forward, +y = up.
 */
export class Avatar {
  readonly root = new THREE.Group();
  private readonly crank = new THREE.Group();
  private readonly legs: { thigh: THREE.Mesh; shin: THREE.Mesh; side: 1 | -1 }[] = [];
  private readonly wheels: THREE.Mesh[] = [];
  private angle = 0;
  private tag: THREE.Sprite | null = null;
  private readonly materials: THREE.Material[] = [];
  opacity = 1;

  constructor(color: string, name?: string) {
    const jersey = this.mat(new THREE.MeshLambertMaterial({ color }));
    const dark = this.mat(new THREE.MeshLambertMaterial({ color: 0x1d1f22 }));
    const skin = this.mat(new THREE.MeshLambertMaterial({ color: 0xe0b394 }));
    const frame = this.mat(new THREE.MeshLambertMaterial({ color: 0xd8d8d8 }));
    const helmet = this.mat(new THREE.MeshLambertMaterial({ color: 0xffffff }));

    const wheelGeo = new THREE.TorusGeometry(0.34, 0.025, 6, 20);
    for (const z of [-0.52, 0.52]) {
      const w = new THREE.Mesh(wheelGeo, dark);
      w.rotation.y = Math.PI / 2;
      w.position.set(0, 0.34, z);
      this.root.add(w);
      this.wheels.push(w);
    }
    const tube = (len: number, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, len, 5), frame);
      const a = new THREE.Vector3(x0, y0, z0);
      const b = new THREE.Vector3(x1, y1, z1);
      m.position.copy(a.clone().add(b).multiplyScalar(0.5));
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
      this.root.add(m);
    };
    const bb = new THREE.Vector3(0, 0.3, 0);
    tube(0.6, 0, 0.3, 0, 0, 0.82, -0.12); // seat tube
    tube(0.7, 0, 0.82, -0.12, 0, 0.8, 0.45); // top tube
    tube(0.75, 0, 0.3, 0, 0, 0.8, 0.45); // down tube
    tube(0.55, 0, 0.3, 0, 0, 0.34, -0.52); // chain stay
    tube(0.6, 0, 0.82, -0.12, 0, 0.34, -0.52); // seat stay
    tube(0.5, 0, 0.8, 0.45, 0, 0.34, 0.52); // fork
    this.crank.position.copy(bb);
    this.root.add(this.crank);

    // Rider
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.2, 0.62), jersey);
    torso.position.set(0, 1.12, 0.12);
    torso.rotation.x = -0.55;
    this.root.add(torso);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 6), skin);
    head.position.set(0, 1.36, 0.46);
    this.root.add(head);
    const hel = new THREE.Mesh(new THREE.SphereGeometry(0.125, 8, 6, 0, Math.PI * 2, 0, Math.PI / 2), helmet);
    hel.position.set(0, 1.39, 0.45);
    this.root.add(hel);
    for (const s of [-1, 1] as const) {
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.035, 0.5, 5), jersey);
      arm.position.set(0.16 * s, 1.05, 0.48);
      arm.rotation.x = 0.9;
      this.root.add(arm);
      const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.05, 0.42, 6), dark);
      const shin = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.04, 0.42, 6), skin);
      this.root.add(thigh, shin);
      this.legs.push({ thigh, shin, side: s });
    }
    if (name) this.setName(name);
    this.updateLegs();
  }

  private mat<T extends THREE.Material>(m: T): T {
    this.materials.push(m);
    return m;
  }

  setName(name: string): void {
    if (this.tag) {
      this.root.remove(this.tag);
      (this.tag.material as THREE.SpriteMaterial).map?.dispose();
      this.tag.material.dispose();
    }
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 64;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = 'rgba(10,14,20,0.7)';
    ctx.fillRect(0, 0, 256, 64);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 34px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(name, 128, 34, 240);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sm = new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true });
    this.tag = new THREE.Sprite(sm);
    this.tag.scale.set(1.6, 0.4, 1);
    this.tag.position.set(0, 2.0, 0);
    this.tag.renderOrder = 10;
    this.root.add(this.tag);
  }

  /** Advance the pedal animation. */
  update(dt: number, cadenceRpm: number, speedMps: number): void {
    this.angle += (cadenceRpm / 60) * Math.PI * 2 * dt;
    for (const w of this.wheels) w.rotation.x -= (speedMps / 0.34) * dt;
    this.updateLegs();
  }

  setOpacity(o: number): void {
    if (Math.abs(o - this.opacity) < 0.01) return;
    this.opacity = o;
    for (const m of this.materials) {
      m.transparent = o < 1;
      m.opacity = o;
    }
    this.root.visible = o > 0.02;
  }

  private updateLegs(): void {
    const hip = new THREE.Vector3(0, 0.88, -0.1);
    for (const leg of this.legs) {
      const a = this.angle + (leg.side === 1 ? 0 : Math.PI);
      const pedal = new THREE.Vector3(0.1 * leg.side, 0.3 + Math.sin(a) * 0.17, Math.cos(a) * 0.17);
      const hipS = hip.clone().setX(0.1 * leg.side);
      // simple 2-bone IK in the y/z plane
      const L1 = 0.42;
      const L2 = 0.42;
      const dir = pedal.clone().sub(hipS);
      const dist = Math.min(L1 + L2 - 0.001, dir.length());
      const base = Math.atan2(dir.z, -dir.y);
      const cosK = (L1 * L1 + dist * dist - L2 * L2) / (2 * L1 * dist);
      const kneeAng = base + Math.acos(Math.max(-1, Math.min(1, cosK)));
      const knee = hipS.clone().add(new THREE.Vector3(0, -Math.cos(kneeAng) * L1, Math.sin(kneeAng) * L1));
      place(leg.thigh, hipS, knee);
      place(leg.shin, knee, pedal);
    }
  }

  dispose(): void {
    this.root.removeFromParent();
    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.geometry.dispose();
    });
    for (const m of this.materials) m.dispose();
    if (this.tag) {
      (this.tag.material as THREE.SpriteMaterial).map?.dispose();
      this.tag.material.dispose();
    }
  }
}

function place(m: THREE.Mesh, a: THREE.Vector3, b: THREE.Vector3): void {
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
}
