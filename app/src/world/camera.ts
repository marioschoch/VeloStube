import * as THREE from 'three';

export type CameraMode = 'chase' | 'high' | 'first';
export const CAMERA_MODES: CameraMode[] = ['chase', 'high', 'first'];

/** Smoothed chase cam (default), high cam, first-person (SPEC §9.4). */
export class CameraRig {
  mode: CameraMode = 'chase';
  private readonly pos = new THREE.Vector3();
  private readonly look = new THREE.Vector3();
  /** Smoothed heading of the rider: the chase camera swings around them in hairpins and U-turns. */
  private readonly dir = new THREE.Vector3(1, 0, 0);
  private initialised = false;

  constructor(readonly camera: THREE.PerspectiveCamera) {}

  toggle(): CameraMode {
    this.mode = CAMERA_MODES[(CAMERA_MODES.indexOf(this.mode) + 1) % CAMERA_MODES.length]!;
    this.initialised = false;
    return this.mode;
  }

  /** `p` rider position, `fwd` unit forward vector (x/z), `ahead` a point ~15 m further along the road. */
  update(dt: number, p: THREE.Vector3, fwdIn: THREE.Vector3, ahead: THREE.Vector3): void {
    if (!this.initialised || this.mode === 'first') this.dir.copy(fwdIn);
    else {
      // turn by angle (not by moving the camera in a straight line, which would cut through the rider)
      const cur = Math.atan2(this.dir.z, this.dir.x);
      let delta = Math.atan2(fwdIn.z, fwdIn.x) - cur;
      delta = ((((delta + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) - Math.PI;
      const a = cur + delta * (1 - Math.exp(-dt * 8));
      this.dir.set(Math.cos(a), 0, Math.sin(a));
    }
    const fwd = this.dir;
    const targetPos = new THREE.Vector3();
    const targetLook = new THREE.Vector3();
    switch (this.mode) {
      case 'chase':
        targetPos
          .copy(p)
          .addScaledVector(fwd, -6.5)
          .add(new THREE.Vector3(0, 2.4, 0));
        targetLook.copy(ahead).add(new THREE.Vector3(0, 1.0, 0));
        break;
      case 'high':
        targetPos
          .copy(p)
          .addScaledVector(fwd, -22)
          .add(new THREE.Vector3(0, 14, 0));
        targetLook.copy(p).addScaledVector(fwd, 12);
        break;
      case 'first':
        targetPos
          .copy(p)
          .addScaledVector(fwd, 0.35)
          .add(new THREE.Vector3(0, 1.45, 0));
        targetLook.copy(ahead).add(new THREE.Vector3(0, 1.2, 0));
        break;
    }
    const k = this.mode === 'first' ? 1 : 1 - Math.exp(-dt * 4);
    if (!this.initialised) {
      this.pos.copy(targetPos);
      this.look.copy(targetLook);
      this.initialised = true;
    } else {
      this.pos.lerp(targetPos, k);
      this.look.lerp(targetLook, this.mode === 'first' ? 1 : 1 - Math.exp(-dt * 6));
    }
    this.camera.position.copy(this.pos);
    this.camera.lookAt(this.look);
  }
}
