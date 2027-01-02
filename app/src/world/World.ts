/**
 * Three.js world (SPEC §9), driven imperatively by the ride screen.
 * Coordinates: x = E − originE, y = height, z = −(N − originN); re-centred when the rider is > 20 km away.
 *
 * Only what lies ahead exists: every piece (ground, trees, houses, road, roadside, traffic) is built in small steps
 * by one shared job queue and freed as soon as the rider has passed it.
 */
import * as THREE from 'three';
import type { Course } from '@/routes/course';
import type { ProcessedRoute } from '@/routes/model';
import type { QualityPreset, WeatherSetting } from '@/store/settingsModel';
import { Ambient } from './ambient';
import { configureRenderer, worldUniforms } from './atmosphere';
import { Avatar } from './avatar';
import { CameraRig, type CameraMode } from './camera';
import { createAnimals, loadFauna, type AnimalKind } from './fauna';
import { FeatureManager, type FeatureQuality } from './features';
import { loadFacades } from './terrain/buildings';
import { createPlants, createTreeImpostors, createTreeLod0, loadFlora, setFloraMsaa } from './flora';
import { inClearing, type RouteLandmark } from './landmarks/types';
import { Obstacles } from './obstacles';
import { CoursePath, type PathPose } from './path';
import { Place } from './place';
import { Precipitation } from './precipitation';
import { createProps, loadProps } from './propkit';
import { CHUNK_M, lite, QUALITY, RECENTER_M, type QualityConfig } from './quality';
import { Horizon, loadSwissRelief, NoiseRelief } from './relief';
import { analyseCourse, reversalBetween, uTurnPose, type CourseLayout } from './retrace';
import { hashSeed } from './rng';
import { antennaTower, disposeSign, placeLandmarks } from './signs';
import { Sky } from './sky';
import { JobQueue, type Build } from './stream';
import { CourseStrip, type StripAssets, type StripQuality } from './strip';
import type { Building, TerrainData } from './terrain/data';
import { TerrainManager, type TerrainQuality } from './terrain/manager';
import { TerrainSampler } from './terrain/sampler';
import { loadTextures } from './textures';
import type { View } from './view';
import { autoWeather, Weather, type WeatherId } from './weather';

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
  powerW?: number;
  braking?: boolean;
}

const terrainQuality = (q: QualityConfig): TerrainQuality => ({
  groundRadius: q.groundRadius,
  farLod: q.farLod,
  shadows: q.shadowMap > 0,
});
const featureQuality = (q: QualityConfig): FeatureQuality => ({
  radius: q.featureRadius,
  buildingDetail: q.buildingDetail,
  treeLod: q.treeLod,
  trees: q.trees,
  shadows: q.shadowMap > 0,
});
const stripQuality = (q: QualityConfig): StripQuality => ({
  ahead: q.groundRadius,
  farRadius: q.featureRadius * 2,
  plants: q.plants,
  plantFade: q.plantFade,
  shadows: q.shadowMap > 0,
});

/** Shadows are drawn this far (m) around the rider. */
const SHADOW_M = 42;
/** Static shadows are redrawn after this much riding (m). */
const SHADOW_STEP_M = 5;
/** Streaming looks for new pieces every so many seconds or metres. */
const SCAN_SEC = 0.2;
const SCAN_M = 3;
/** Wind at rider height in a storm (m/s); hedges and houses slow it down a lot. */
const WIND_MPS = 3.5;
/** On a very slow machine the ride starts before everything is there. */
const LOADING_MAX_MS = 12_000;

export interface WorldOptions {
  /** The landscape is generated, not surveyed. */
  synthetic?: boolean;
  weather?: WeatherSetting;
  /** Decides the automatic weather. */
  weatherSeed?: number;
  /** Hand-made landmarks of the route. */
  landmarks?: readonly RouteLandmark[];
  /** Start in the emergency gear below "low". */
  lite?: boolean;
}

export class World {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly rig: CameraRig;
  readonly seed: number;
  readonly realTerrain: boolean;
  readonly weather: Weather;
  /** Settles when everything around the rider has been drawn once. */
  readonly ready: Promise<void>;
  private readonly route: ProcessedRoute;
  private readonly jobs = new JobQueue();
  private readonly layout: CourseLayout;
  private readonly path: CoursePath;
  private readonly place: Place;
  private readonly terrain: TerrainManager;
  private readonly features: FeatureManager;
  private readonly strip: CourseStrip;
  private readonly ambient: Ambient;
  private readonly horizon: Horizon;
  private readonly sky = new Sky();
  private readonly rain: Precipitation;
  private readonly hemi = new THREE.HemisphereLight(0xffffff, 0xffffff, 1);
  private readonly sun = new THREE.DirectionalLight(0xffffff, 1);
  private readonly landmarks: THREE.Object3D[] = [];
  private readonly landmarkRoot = new THREE.Group();
  private readonly avatars = new Map<string, Avatar>();
  private readonly assets: StripAssets = { flora: null, fauna: null, props: null };
  private readonly offset = new THREE.Vector3();
  private readonly pose: PathPose = { x: 0, y: 0, z: 0, tx: 1, tz: 0, slope: 0 };
  private readonly velocity = new THREE.Vector3();
  private q: QualityConfig;
  private preset: QualityPreset;
  private isLite: boolean;
  private shadowAt = NaN;
  private shadowPending = true;
  private scale = 1;
  private size = { w: 1, h: 1 };
  private weatherSetting: WeatherSetting;
  private readonly weatherSeed: number;
  private scan = { t: 0, d: NaN };
  private lastD = NaN;
  private avatarReady = false;
  private assetsLoaded = false;
  private markReady!: () => void;
  private isReady = false;
  private frames = 0;
  private time = 0;
  private disposed = false;
  private readonly born = performance.now();

  constructor(
    canvas: HTMLCanvasElement,
    readonly course: Course,
    preset: QualityPreset,
    source: TerrainData,
    opts: WorldOptions = {},
  ) {
    const route = (this.route = course.route as ProcessedRoute);
    this.preset = preset;
    this.isLite = !!opts.lite && preset === 'low';
    this.q = this.isLite ? lite(QUALITY[preset]) : QUALITY[preset];
    const towers = placeLandmarks(source);
    const landmarks = opts.landmarks ?? [];
    const data = replaceBuildings(towers.data, landmarks);
    const clearings = landmarks.map((l) => ({ e: l.e, n: l.n, r: l.clearM ?? l.replaceM ?? 0 }));
    this.realTerrain = !opts.synthetic;
    this.seed = hashSeed(route.id);
    this.ready = new Promise((r) => (this.markReady = r));

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: this.q.antialias,
      powerPreference: 'high-performance',
    });
    configureRenderer(this.renderer);
    setFloraMsaa(this.q.antialias);
    this.renderer.shadowMap.enabled = this.q.shadowMap > 0;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.applyPixelRatio();
    this.camera = new THREE.PerspectiveCamera(56, 16 / 9, 0.25, 40_000);
    this.camera.rotation.order = 'YXZ';
    this.rig = new CameraRig(this.camera);

    this.layout = analyseCourse(route);
    this.path = new CoursePath(course, this.layout);
    const { originE, originN } = route.meta;
    const sampler = new TerrainSampler(data, route);
    this.terrain = new TerrainManager(sampler, data, originE, originN, terrainQuality(this.q), this.jobs);
    this.features = new FeatureManager(
      sampler,
      this.terrain,
      data,
      originE,
      originN,
      featureQuality(this.q),
      this.seed,
      this.jobs,
      clearings,
    );
    this.place = new Place(
      this.path,
      this.layout,
      sampler,
      new Obstacles(data.buildings, clearings),
      (e, n) => this.terrain.surface(e, n),
      originE,
      originN,
      this.seed,
    );
    this.strip = new CourseStrip(course, route, this.place, stripQuality(this.q), this.assets, this.jobs, {
      signs: data.towns,
      trackLengthM: data.trackLengthM,
    });
    this.ambient = new Ambient(this.place, data, course.length, course.loop, this.seed, this.q.shadowMap > 0);
    this.horizon = new Horizon(originE, originN, this.q.horizon);
    this.rain = new Precipitation(this.q.precipitation);

    // The sun stands to one side of the general direction of the course: relief needs light from the side.
    const from = course.sample(0);
    const to = course.sample(course.length / 2);
    const bearing = Math.atan2(to.z - from.z, to.x - from.x);
    // … but in the southern half of the sky (z = south)
    let azimuth = bearing + 1.15;
    if (Math.sin(azimuth) < 0.2) azimuth = bearing - 1.15;
    if (Math.sin(azimuth) < 0.2) azimuth = Math.PI * 0.68;
    this.weatherSetting = opts.weather ?? 'auto';
    this.weatherSeed = opts.weatherSeed ?? this.seed;
    this.weather = new Weather(
      this.wantedWeather(0),
      azimuth,
      this.q.skyWidth,
      ((this.seed >>> 7) % 628) / 100,
    );

    for (const l of towers.at) {
      const tower = antennaTower();
      const x = l.e - originE;
      const z = originN - l.n;
      tower.position.set(x, sampler.height(l.e, l.n) - 0.5, z);
      this.landmarks.push(tower);
      this.landmarkRoot.add(tower);
    }

    landmarks.forEach((l, i) => this.jobs.add(`landmark:${i}`, 300 + i, this.buildLandmark(l)));

    this.sun.castShadow = this.q.shadowMap > 0;
    this.sun.shadow.mapSize.setScalar(this.q.shadowMap || 512);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.04;
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -SHADOW_M;
    sc.right = sc.top = SHADOW_M;
    sc.near = 1;
    sc.far = 320;
    this.scene.add(
      this.sky.mesh,
      this.horizon.mesh,
      this.hemi,
      this.sun,
      this.sun.target,
      this.terrain.root,
      this.features.root,
      this.strip.root,
      this.ambient.root,
      this.landmarkRoot,
      this.rain.mesh,
    );
    this.load(originE, originN, data);
  }

  private *buildLandmark(l: RouteLandmark): Build {
    const { originE, originN } = this.route.meta;
    const o = l.build();
    yield;
    o.position.set(l.e - originE, this.terrain.surface(l.e, l.n) + (l.lift ?? 0), originN - l.n);
    // the front (+z) of the model looks to `facing`: north is −z, east is +x
    o.rotation.y = Math.PI - THREE.MathUtils.degToRad(l.facing);
    const meshes: THREE.Mesh[] = [];
    o.traverse((x) => {
      if (!(x as THREE.Mesh).isMesh) return;
      meshes.push(x as THREE.Mesh);
      x.castShadow = x.receiveShadow = this.q.shadowMap > 0;
    });
    o.userData.name = l.name;
    o.userData.dispose = () => meshes.forEach((m) => m.geometry.dispose());
    this.landmarks.push(o);
    this.landmarkRoot.add(o);
  }

  private load(originE: number, originN: number, data: TerrainData): void {
    const noise = () =>
      new NoiseRelief(this.seed, Math.max(150, this.terrain.sampler.minFarHeight - 60), originE, originN);
    const horizon = (this.realTerrain ? loadSwissRelief() : Promise.reject(new Error('abroad')))
      .then((s) => (s.contains(originE, originN) ? s : noise()))
      .catch(noise)
      .then((s) => this.horizon.setSource(s));
    const flora = loadFlora().then((a) => {
      this.assets.flora = a;
      this.features.setFlora(a);
    });
    const fauna = loadFauna().then((a) => void (this.assets.fauna = a));
    const props = loadProps().then((a) => void (this.assets.props = a));
    const life = Promise.allSettled([fauna, props]).then(() => {
      if (!this.disposed) this.strip.assetsReady();
    });
    const rider = Avatar.preload().then(() => void (this.avatarReady = true));
    void Promise.allSettled([
      horizon,
      flora,
      life,
      rider,
      loadFacades(),
      this.weather.ready(),
      loadTextures(this.q.anisotropy),
    ])
      .then((r) => {
        for (const x of r) if (x.status === 'rejected') console.warn('world: asset failed', x.reason);
        return this.disposed ? undefined : this.warmUp();
      })
      .catch((err: unknown) => console.warn('world: warm-up failed', err))
      .then(() => void (this.assetsLoaded = true));
    void data;
  }

  /** Compile every shader once behind the loading picture, so that nothing stutters when it first appears. */
  private async warmUp(): Promise<void> {
    const { flora, fauna, props } = this.assets;
    const g = new THREE.Group();
    const shadows = this.q.shadowMap > 0;
    const o = new THREE.Vector3();
    const m = new THREE.Matrix4();
    const free: (() => void)[] = [];
    if (flora) {
      const lod0 = createTreeLod0(flora, 'beech', 1, shadows);
      const far = createTreeImpostors(
        flora,
        [{ kind: 'beech', x: 0, y: 0, z: 0, h: 9, w: 1, tint: 1, rot: 0 }],
        o,
      );
      const plants = createPlants(
        flora,
        [{ kind: 'grass_mid', x: 0, y: 0, z: 0, scale: 1, rot: 0, tint: new THREE.Color(1, 1, 1) }],
        o,
      );
      g.add(lod0, far, plants);
      free.push(
        () => lod0.dispose(),
        () => far.geometry.dispose(),
        () => plants.geometry.dispose(),
      );
    }
    if (fauna) {
      const [kind] = fauna.kinds.keys() as Iterable<AnimalKind>;
      for (const tint of [undefined, new THREE.Color(1, 1, 1)]) {
        const a = createAnimals(
          fauna,
          kind!,
          [{ matrix: m, gait: 'stand', phase: 0, ...(tint ? { tint } : {}) }],
          shadows,
        );
        g.add(a);
        free.push(() => a.dispose());
      }
    }
    if (props) {
      const p = createProps(props, 'delineator', [m], shadows);
      g.add(p);
      free.push(() => p.dispose());
    }
    const rain = this.rain.mesh.visible;
    this.rain.mesh.visible = true;
    this.scene.add(g);
    try {
      await this.renderer.compileAsync(this.scene, this.camera);
    } finally {
      this.rain.mesh.visible = rain;
      g.removeFromParent();
      for (const f of free) f();
    }
  }

  // ---- settings ----

  get quality(): QualityPreset {
    return this.preset;
  }

  get loadedChunks(): number[] {
    return this.strip.loaded;
  }

  get terrainTiles(): number {
    return this.terrain.tileCount;
  }

  /** Buildings built so far. */
  get buildings(): number {
    return this.features.stats.buildings;
  }

  get pendingJobs(): number {
    return this.jobs.size;
  }

  /** In the emergency gear below "low". */
  get lite(): boolean {
    return this.isLite;
  }

  setQuality(preset: QualityPreset, emergency = false): void {
    if (preset === this.preset && emergency === this.isLite) return;
    this.preset = preset;
    this.isLite = emergency && preset === 'low';
    this.q = this.isLite ? lite(QUALITY[preset]) : QUALITY[preset];
    this.scale = 1;
    this.applyPixelRatio();
    const shadows = this.q.shadowMap > 0;
    if (this.renderer.shadowMap.enabled !== shadows) {
      this.renderer.shadowMap.enabled = shadows;
      this.sun.castShadow = shadows;
    }
    // riders are built with or without a cast shadow: the next frame makes them anew
    for (const av of this.avatars.values()) av.dispose();
    this.avatars.clear();
    if (shadows) {
      this.sun.shadow.mapSize.setScalar(this.q.shadowMap);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
    this.terrain.setQuality(terrainQuality(this.q));
    this.features.setQuality(featureQuality(this.q));
    this.strip.setQuality(stripQuality(this.q));
    this.scan.d = NaN;
  }

  /** Wind at rider height (m/s, x east, z south) and how wet the road is. */
  get air(): { x: number; z: number; wet: number } {
    const w = worldUniforms.uWind.value;
    const v = w.z * WIND_MPS;
    return { x: w.x * v, z: w.y * v, wet: worldUniforms.uWet.value };
  }

  setWeather(w: WeatherSetting): void {
    this.weatherSetting = w;
  }

  private wantedWeather(sec: number): WeatherId {
    return this.weatherSetting === 'auto' ? autoWeather(this.weatherSeed, sec) : this.weatherSetting;
  }

  /** Render scale of the adaptive resolution. */
  get renderScale(): number {
    return this.scale;
  }

  get minScale(): number {
    return this.q.minScale;
  }

  setRenderScale(s: number): void {
    const next = Math.max(this.q.minScale, Math.min(1, s));
    if (Math.abs(next - this.scale) < 0.01) return;
    this.scale = next;
    this.applyPixelRatio();
  }

  private applyPixelRatio(): void {
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.q.pixelRatioMax) * this.scale);
    this.renderer.setSize(this.size.w, this.size.h, false);
  }

  resize(w: number, h: number): void {
    this.size = { w: Math.max(1, w), h: Math.max(1, h) };
    this.renderer.setSize(this.size.w, this.size.h, false);
    this.camera.aspect = this.size.w / this.size.h;
    this.camera.updateProjectionMatrix();
  }

  toggleCamera(): CameraMode {
    return this.rig.toggle();
  }

  // ---- per frame ----

  /** Position on the road (scene coordinates) at course distance d with a lateral offset, and the way ahead. */
  positionAt(
    d: number,
    lateral: number,
    dir: 1 | -1,
  ): { p: THREE.Vector3; fwd: THREE.Vector3; slope: number } {
    const s = this.path.pose(d, this.pose);
    const w = 3 * Math.max(1, Math.abs(lateral));
    // Through a U-turn the rider rides a half ellipse to the other lane instead of flipping on the spot.
    const r = reversalBetween(this.layout, d - w, d + w);
    const turn = r === null ? null : uTurnPose(r, d, lateral, dir);
    const y = s.y + 0.02;
    const slope = s.slope * dir;
    if (r !== null && turn) {
      const tip = this.course.sample(r);
      const back = this.course.sample(r - 6);
      const t = new THREE.Vector3(tip.x - back.x, 0, tip.z - back.z);
      if (t.lengthSq() < 1e-6) t.set(Math.cos(tip.heading), 0, Math.sin(tip.heading));
      t.normalize();
      const right = new THREE.Vector3(-t.z, 0, t.x);
      // relative to the plain course position, so the pose joins it seamlessly at the edges of the turn
      const c = this.course.sample(d);
      const p = new THREE.Vector3(c.x, y, c.z)
        .sub(this.offset)
        .addScaledVector(t, turn.along + Math.abs(d - r))
        .addScaledVector(right, turn.right);
      const fwd = t.multiplyScalar(turn.fwdAlong).addScaledVector(right, turn.fwdRight).normalize();
      return { p, fwd, slope: 0 };
    }
    const fwd = new THREE.Vector3(s.tx * dir, 0, s.tz * dir);
    const p = new THREE.Vector3(s.x - fwd.z * lateral, y, s.z + fwd.x * lateral).sub(this.offset);
    return { p, fwd, slope };
  }

  private recentre(p: THREE.Vector3): void {
    const shift = new THREE.Vector3(p.x, 0, p.z);
    this.offset.add(shift);
    p.sub(shift);
    worldUniforms.uOffset.value.copy(this.offset);
    for (const m of [this.terrain, this.features, this.strip, this.ambient]) m.setOffset(this.offset);
    this.landmarkRoot.position.set(-this.offset.x, 0, -this.offset.z);
    this.horizon.mesh.position.set(-this.offset.x, 0, -this.offset.z);
  }

  /** Advance and draw one frame. `movingSec` = time ridden, drives the automatic weather. */
  frame(dt: number, self: RiderRender, others: RiderRender[], movingSec = 0): void {
    const start = performance.now();
    this.time = (this.time + dt) % 3600;
    this.frames++;
    worldUniforms.uTime.value = this.time;
    const dir = self.direction;
    const jumped =
      !(Math.abs(self.d - this.lastD) < 60) &&
      !(this.course.loop && Math.abs(self.d - this.lastD) > this.course.length - 60);
    this.lastD = self.d;
    if (jumped) this.rig.reset();
    const me = this.positionAt(self.d, self.lane, dir);
    if (Math.hypot(me.p.x, me.p.z) > RECENTER_M) this.recentre(me.p);

    this.weather.set(this.wantedWeather(movingSec));
    this.weather.update(dt);
    const w = this.weather.state;

    this.stream(dt, self, me, jumped);
    this.updateRiders(dt, self, me, others);

    // Look up the road; just before a U-turn "15 m on" is already on the way back, so look straight ahead.
    const reach = 13 + self.speed * 0.8;
    const aheadD = self.d + reach * dir;
    // Past the end of the course (the portal, or the finish) the view goes on straight.
    const over = this.course.loop ? 0 : Math.max(0, aheadD - this.course.length, -aheadD);
    const end = this.positionAt(aheadD, 0, dir);
    const ahead =
      reversalBetween(this.layout, self.d, aheadD) === null
        ? end.p.addScaledVector(end.fwd, over)
        : me.p.clone().addScaledVector(me.fwd, reach);
    this.rig.update(dt, {
      p: me.p,
      fwd: me.fwd,
      ahead,
      speed: self.speed,
      curvature: this.path.curvature(self.d, 6) * dir,
      ground: (x, z) => this.place.ground(x + this.offset.x, z + this.offset.z),
    });

    this.light(me.p, w.sunStrength);
    this.sky.uniforms.uVeil.value = w.veil;
    this.sky.uniforms.uSunDisc.value = Math.min(1, w.sunStrength / 3);
    worldUniforms.uMist.value.y = me.p.y - 25;
    this.velocity.copy(me.fwd).multiplyScalar(self.speed);
    this.rain.update(dt, w.rainfall, w.snowfall, this.velocity);

    // Building comes last with what is left of the frame; under a loading picture it may take longer.
    const budget =
      !this.isReady || this.covered ? 24 : jumped || !this.terrain.complete ? 10 : this.q.buildMs;
    const now = performance.now();
    this.horizon.update(
      this.route.meta.originE + this.offset.x + me.p.x,
      this.route.meta.originN - this.offset.z - me.p.z,
      now + (this.isReady ? 1 : 8),
    );
    this.jobs.run(Math.max(now + 0.5, Math.min(now + budget, start + budget + 6)));

    this.renderer.render(this.scene, this.camera);
    if (
      !this.isReady &&
      this.assetsLoaded &&
      this.frames > 2 &&
      (this.settled || start - this.born > LOADING_MAX_MS)
    ) {
      this.isReady = true;
      this.markReady();
    }
  }

  /** Something hides the picture for a moment (the way through the portal): build as fast as while loading. */
  covered = false;

  /** Nothing in the immediate surroundings is missing any more. */
  get settled(): boolean {
    return this.assetsLoaded && this.jobs.size === 0 && this.horizon.mesh.visible;
  }

  private stream(
    dt: number,
    self: RiderRender,
    me: { p: THREE.Vector3; fwd: THREE.Vector3 },
    jumped: boolean,
  ): void {
    const dir = self.direction;
    const v: View = {
      e: this.route.meta.originE + this.offset.x + me.p.x,
      n: this.route.meta.originN - this.offset.z - me.p.z,
      fe: me.fwd.x,
      fn: -me.fwd.z,
      ahead: [],
    };
    this.ambient.update(dt, v, self.d, dir, self.speed, !this.crowded, this.weather.state, this.assets);
    this.scan.t += dt;
    if (!jumped && this.scan.t < SCAN_SEC && Math.abs(self.d - this.scan.d) < SCAN_M) return;
    this.scan = { t: 0, d: self.d };
    for (let k = 40; k <= this.q.groundRadius; k += 40) {
      const s = this.course.sample(self.d + k * dir);
      v.ahead.push(this.route.meta.originE + s.x, this.route.meta.originN - s.z);
    }
    this.terrain.update(v);
    this.features.update(v);
    this.strip.update(v, self.d, dir);
  }

  /** Group rides: no cars among the riders. */
  private crowded = false;

  private updateRiders(
    dt: number,
    self: RiderRender,
    me: { p: THREE.Vector3; fwd: THREE.Vector3; slope: number },
    others: RiderRender[],
  ): void {
    this.crowded = others.length > 0;
    if (!this.avatarReady) return;
    const seen = new Set<string>();
    const wind = worldUniforms.uWind.value;
    for (const r of [self, ...others]) {
      const own = r === self;
      const pos = own ? me : this.positionAt(r.d, r.lane, r.direction);
      const dist = own ? 5 : pos.p.distanceTo(this.camera.position);
      if (dist > 700) continue;
      seen.add(r.id);
      let av = this.avatars.get(r.id);
      if (!av) {
        av = new Avatar(r.color, own ? undefined : r.name, this.q.shadowMap > 0 && !this.q.shadowStatic);
        this.avatars.set(r.id, av);
        this.scene.add(av.root);
      }
      av.root.position.copy(pos.p);
      av.root.rotation.y = Math.atan2(pos.fwd.x, pos.fwd.z);
      av.setPitch(Math.atan(pos.slope));
      av.setLod(dist);
      av.update(dt, {
        cadence: r.cadence,
        speed: r.speed,
        gradePct: pos.slope * 100,
        // lean into the bend a moment before it starts
        curvature: this.path.curvature(r.d + r.speed * 0.4 * r.direction, 5) * r.direction,
        powerW: r.powerW ?? (r.cadence > 0 ? 180 : 0),
        braking: r.braking ?? false,
        wind: wind.z * (wind.x * -pos.fwd.x + wind.y * -pos.fwd.z),
      });
      av.setOpacity(own && this.rig.mode === 'first' ? 0 : r.opacity);
    }
    for (const [id, av] of this.avatars) {
      if (seen.has(id)) continue;
      av.dispose();
      this.avatars.delete(id);
    }
  }

  private light(p: THREE.Vector3, strength: number): void {
    const a = this.weather.ambientColor;
    this.hemi.color.copy(a);
    // light bounced off sunlit meadows from below
    this.hemi.groundColor.setRGB(
      a.r * 0.34 + strength * 0.012,
      a.g * 0.36 + strength * 0.014,
      a.b * 0.24 + strength * 0.005,
    );
    this.hemi.intensity = Math.PI;
    this.sun.color.copy(this.weather.sunColor);
    this.sun.intensity = strength;
    const dir = worldUniforms.uSunDir.value;
    if (this.q.shadowMap) {
      // move in whole shadow texels, so edges don't crawl; most of the map lies in front of the rider
      const texel = (2 * SHADOW_M) / this.q.shadowMap;
      const f = this.rig.camera.getWorldDirection(new THREE.Vector3());
      const c = new THREE.Vector3(p.x + f.x * SHADOW_M * 0.6, p.y, p.z + f.z * SHADOW_M * 0.6);
      c.set(
        Math.round(c.x / texel / 8) * texel * 8,
        Math.round(c.y),
        Math.round(c.z / texel / 8) * texel * 8,
      );
      const map = this.renderer.shadowMap;
      map.autoUpdate = !this.q.shadowStatic;
      if (this.q.shadowStatic) {
        // redraw after some riding, and once whatever was being built has arrived
        const moved = !(Math.abs(this.lastD - this.shadowAt) < SHADOW_STEP_M);
        const arrived = this.jobs.size === 0 && this.shadowPending;
        if (this.jobs.size) this.shadowPending = true;
        if (!moved && !arrived && this.frames % 90 !== 0) return;
        if (arrived) this.shadowPending = false;
        this.shadowAt = this.lastD;
        map.needsUpdate = true;
      }
      this.sun.target.position.copy(c);
      this.sun.position.copy(c).addScaledVector(dir, 150);
    } else {
      this.sun.target.position.copy(p);
      this.sun.position.copy(p).addScaledVector(dir, 100);
    }
  }

  info(): {
    calls: number;
    triangles: number;
    geometries: number;
    textures: number;
    programs: number;
    jobs: number;
  } {
    const i = this.renderer.info;
    return {
      calls: i.render.calls,
      triangles: i.render.triangles,
      geometries: i.memory.geometries,
      textures: i.memory.textures,
      programs: i.programs?.length ?? 0,
      jobs: this.jobs.size,
    };
  }

  dispose(): void {
    this.disposed = true;
    this.jobs.clear();
    for (const av of this.avatars.values()) av.dispose();
    this.avatars.clear();
    this.strip.dispose();
    this.features.dispose();
    this.terrain.dispose();
    this.ambient.dispose();
    for (const l of this.landmarks) disposeSign(l);
    this.horizon.dispose();
    this.rain.dispose();
    this.sky.dispose();
    this.weather.dispose();
    this.sun.shadow.map?.dispose();
    this.renderer.dispose();
    // Assets are shared between rides; losing the context frees this ride's copies on the graphics card at once.
    this.renderer.forceContextLoss();
  }
}

/** The map without the buildings that hand-made landmarks take the place of. */
export function replaceBuildings(data: TerrainData, landmarks: readonly RouteLandmark[]): TerrainData {
  const list = landmarks.filter((l) => l.replaceM).map((l) => ({ e: l.e, n: l.n, r: l.replaceM! }));
  if (!list.length) return data;
  const gone = (b: Building) => {
    let e = 0;
    let n = 0;
    for (let k = 0; k < b.pts.length; k += 2) {
      e += (b.pts[k]! * 2) / b.pts.length;
      n += (b.pts[k + 1]! * 2) / b.pts.length;
    }
    return inClearing(list, e, n);
  };
  return { ...data, buildings: data.buildings.filter((b) => !gone(b)) };
}

export { CHUNK_M };
