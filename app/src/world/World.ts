/**
 * Three.js world (SPEC §9), driven imperatively by the ride screen.
 * Coordinates: x = E − originE, y = height, z = −(N − originN); re-centred when the rider is > 20 km away.
 */
import * as THREE from 'three';
import type { Course } from '@/routes/course';
import type { ProcessedRoute } from '@/routes/model';
import type { QualityPreset } from '@/store/settingsModel';
import { createAlpsRing, createGround } from './alps';
import { Avatar } from './avatar';
import { CameraRig, type CameraMode } from './camera';
import { ChunkManager, createMaterials, ROAD_HALF_WIDTH, type WorldMaterials } from './chunks';
import { QUALITY, RECENTER_M, type QualityConfig } from './quality';
import { hashSeed } from './rng';
import { analyseCourse, reversalBetween, uTurnPose, type CourseLayout } from './retrace';
import type { TerrainData, TownSign } from './terrain/data';
import { TerrainSampler } from './terrain/sampler';
import { TerrainManager, type TerrainQuality } from './terrain/manager';

export interface RiderRender {
  id: string;
  name: string;
  color: string;
  /** Course distance (wrapped for loops). */
  d: number;
  /** Lateral lane offset (m, + = right). */
  lane: number;
  cadence: number;
  speed: number;
  direction: 1 | -1;
  opacity: number;
}

const SKY = 0xa9cbe8;
/** Haze for real terrain: ~95 % clear at 2 km, ~45 % at 10 km — the view from a summit reaches the lakes. */
const TERRAIN_FOG_DENSITY = 0.00009;

function terrainQuality(q: QualityConfig): TerrainQuality {
  return { radius: q.terrainRadius, trees: q.forestDensity, shadows: q.shadows };
}

export class World {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly rig: CameraRig;
  private chunks: ChunkManager;
  private readonly mats: WorldMaterials;
  private readonly alps: THREE.Mesh;
  private readonly ground: THREE.Mesh;
  private readonly sun: THREE.DirectionalLight;
  private readonly avatars = new Map<string, Avatar>();
  private readonly offset = new THREE.Vector3();
  private q: QualityConfig;
  private preset: QualityPreset;
  readonly seed: number;
  private minAlt: number;
  /** Real terrain (built-in routes with a terrain file), else the generated strip world. */
  private readonly terrain: TerrainManager | null = null;
  private readonly sampler: TerrainSampler | null = null;
  /** Repeated road and U-turns of the course (out-and-back routes). */
  private readonly layout: CourseLayout;
  /** Town signs of the real terrain. */
  private readonly towns: { signs: TownSign[]; trackLengthM: number } | undefined;

  constructor(
    canvas: HTMLCanvasElement,
    readonly course: Course,
    preset: QualityPreset,
    terrainData: TerrainData | null = null,
  ) {
    const route = course.route as ProcessedRoute;
    this.preset = preset;
    this.q = QUALITY[preset];
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: this.q.antialias,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.q.pixelRatioMax));
    this.renderer.setClearColor(SKY);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = this.q.shadows;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    const real = !!terrainData && terrainData.routeId === route.id;
    this.camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.3, real ? 45_000 : 9500);
    this.rig = new CameraRig(this.camera);
    this.seed = hashSeed(route.id);
    this.layout = analyseCourse(route);
    this.minAlt = route.points.reduce((m, p) => Math.min(m, p.y), Infinity);
    if (real) {
      this.towns = { signs: terrainData.towns, trackLengthM: terrainData.trackLengthM };
      this.sampler = new TerrainSampler(terrainData, route);
      this.minAlt = Math.min(this.minAlt, this.sampler.minFarHeight);
    }

    this.scene.fog = real
      ? new THREE.FogExp2(SKY, TERRAIN_FOG_DENSITY)
      : new THREE.Fog(SKY, this.q.fogNear, this.q.drawDistance);
    this.scene.add(new THREE.HemisphereLight(0xcfe4ff, 0x4a6b33, 1.1));
    // Fixed pleasant afternoon sun from the south-west
    this.sun = new THREE.DirectionalLight(0xfff1d6, 1.6);
    this.sun.position.set(-60, 80, 40);
    this.sun.castShadow = this.q.shadows;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera;
    sc.left = -60;
    sc.right = 60;
    sc.top = 60;
    sc.bottom = -60;
    sc.far = 300;
    this.scene.add(this.sun, this.sun.target);

    this.alps = real
      ? createAlpsRing(this.seed, 30_000, { scale: 2.6, southEast: true, depth: 2500 })
      : createAlpsRing(this.seed);
    this.scene.add(this.alps);
    this.ground = createGround(real ? 42_000 : 9000);
    this.scene.add(this.ground);

    this.mats = createMaterials({ distanceBias: real });
    this.chunks = this.makeChunks();
    this.scene.add(this.chunks.root);
    if (this.sampler && terrainData) {
      this.terrain = new TerrainManager(
        this.sampler,
        terrainData,
        route.meta.originE,
        route.meta.originN,
        terrainQuality(this.q),
        this.seed,
      );
      this.scene.add(this.terrain.root);
    }
  }

  /** True when the world shows the real swisstopo terrain. */
  get realTerrain(): boolean {
    return !!this.terrain;
  }

  get terrainTiles(): number {
    return this.terrain?.tileCount ?? 0;
  }

  /** Real buildings built so far (detailed terrain only). */
  get buildings(): number {
    return this.terrain?.buildingStats.buildings ?? 0;
  }

  private makeChunks(): ChunkManager {
    const m = new ChunkManager({
      course: this.course,
      route: this.course.route as ProcessedRoute,
      seed: this.seed,
      quality: this.q,
      mats: this.mats,
      offset: this.offset.clone(),
      terrain: this.sampler,
      layout: this.layout,
      ...(this.towns ? { towns: this.towns } : {}),
    });
    return m;
  }

  get quality(): QualityPreset {
    return this.preset;
  }

  get loadedChunks(): number[] {
    return this.chunks.loaded;
  }

  get worldOffset(): THREE.Vector3 {
    return this.offset.clone();
  }

  setQuality(preset: QualityPreset): void {
    if (preset === this.preset) return;
    this.preset = preset;
    this.q = QUALITY[preset];
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.q.pixelRatioMax));
    this.renderer.shadowMap.enabled = this.q.shadows;
    this.sun.castShadow = this.q.shadows;
    if (this.scene.fog instanceof THREE.Fog) {
      this.scene.fog.near = this.q.fogNear;
      this.scene.fog.far = this.q.drawDistance;
    }
    this.chunks.setQuality(this.q);
    this.chunks.setOffset(this.offset);
    this.terrain?.setQuality(terrainQuality(this.q));
  }

  resize(w: number, h: number): void {
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
  }

  toggleCamera(): CameraMode {
    return this.rig.toggle();
  }

  /** World position on the road at course distance d with a lateral offset. */
  positionAt(d: number, lateral: number, dir: 1 | -1): { p: THREE.Vector3; fwd: THREE.Vector3 } {
    const c = this.course;
    const s = c.sample(d);
    // Through a U-turn the rider rides a half ellipse to the other lane instead of flipping on the spot.
    const r = reversalBetween(
      this.layout,
      d - 3 * Math.max(1, Math.abs(lateral)),
      d + 3 * Math.max(1, Math.abs(lateral)),
    );
    const turn = r === null ? null : uTurnPose(r, d, lateral, dir);
    if (r !== null && turn) {
      const tip = c.sample(r);
      const back = c.sample(r - 6);
      const t = new THREE.Vector3(tip.x - back.x, 0, tip.z - back.z);
      if (t.lengthSq() < 1e-6) t.set(Math.cos(tip.heading), 0, Math.sin(tip.heading));
      t.normalize();
      const right = new THREE.Vector3(-t.z, 0, t.x);
      // relative to the plain course position, so the pose joins it seamlessly at the edges of the turn
      const p = new THREE.Vector3(s.x, s.y + 0.02, s.z)
        .sub(this.offset)
        .addScaledVector(t, turn.along + Math.abs(d - r))
        .addScaledVector(right, turn.right);
      const fwd = t.clone().multiplyScalar(turn.fwdAlong).addScaledVector(right, turn.fwdRight).normalize();
      return { p, fwd };
    }
    const a = c.sample(d - 2);
    const b = c.sample(d + 2);
    const fwd = new THREE.Vector3(b.x - a.x, 0, b.z - a.z);
    if (fwd.lengthSq() < 1e-6) fwd.set(Math.cos(s.heading), 0, Math.sin(s.heading));
    fwd.normalize().multiplyScalar(dir);
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
    const p = new THREE.Vector3(s.x, s.y + 0.02, s.z).sub(this.offset).addScaledVector(right, lateral);
    return { p, fwd };
  }

  /** Advance and draw one frame. */
  frame(dt: number, self: RiderRender, others: RiderRender[]): void {
    const me = this.positionAt(self.d, self.lane, self.direction);
    // Re-centre the origin far from it (SPEC §9.1)
    if (Math.hypot(me.p.x, me.p.z) > RECENTER_M) {
      const shift = new THREE.Vector3(me.p.x, 0, me.p.z);
      this.offset.add(shift);
      this.chunks.setOffset(this.offset);
      this.terrain?.setOffset(this.offset);
      me.p.sub(shift);
    }
    this.chunks.update(self.d, 1);
    if (this.terrain) {
      const route = this.course.route as ProcessedRoute;
      this.terrain.update(
        route.meta.originE + this.offset.x + me.p.x,
        route.meta.originN - (this.offset.z + me.p.z),
        2,
      );
    }

    const seen = new Set<string>();
    for (const r of [self, ...others]) {
      seen.add(r.id);
      let av = this.avatars.get(r.id);
      if (!av) {
        av = new Avatar(r.color, r.id === self.id ? undefined : r.name);
        this.avatars.set(r.id, av);
        this.scene.add(av.root);
      }
      const pos = r.id === self.id ? me : this.positionAt(r.d, r.lane, r.direction);
      av.root.position.copy(pos.p);
      av.root.rotation.y = Math.atan2(pos.fwd.x, pos.fwd.z);
      av.root.castShadow = this.q.shadows;
      av.update(dt, r.cadence, r.speed);
      av.setOpacity(r.opacity);
    }
    for (const [id, av] of this.avatars) {
      if (!seen.has(id)) {
        av.dispose();
        this.avatars.delete(id);
      }
    }

    // Look up the road; just before a U-turn "15 m on" is already on the way back, so look straight ahead.
    const aheadD = self.d + 15 * self.direction;
    const ahead =
      reversalBetween(this.layout, self.d, aheadD) === null
        ? this.positionAt(aheadD, 0, self.direction).p
        : me.p.clone().addScaledVector(me.fwd, 15);
    this.rig.update(dt, me.p, me.fwd, ahead);
    const cam = this.camera.position;
    this.alps.position.set(cam.x, this.minAlt - this.offset.y - 150, cam.z);
    this.ground.position.set(cam.x, this.minAlt - (this.terrain ? 80 : 30), cam.z);
    this.sun.position.set(me.p.x - 60, me.p.y + 80, me.p.z + 40);
    this.sun.target.position.copy(me.p);
    this.renderer.render(this.scene, this.camera);
  }

  info(): { calls: number; triangles: number; geometries: number } {
    const i = this.renderer.info;
    return { calls: i.render.calls, triangles: i.render.triangles, geometries: i.memory.geometries };
  }

  dispose(): void {
    for (const av of this.avatars.values()) av.dispose();
    this.avatars.clear();
    this.chunks.dispose();
    this.terrain?.dispose();
    this.alps.geometry.dispose();
    (this.alps.material as THREE.Material).dispose();
    this.ground.geometry.dispose();
    (this.ground.material as THREE.Material).dispose();
    for (const m of Object.values(this.mats)) m.dispose();
    this.renderer.dispose();
  }
}

export { ROAD_HALF_WIDTH };
