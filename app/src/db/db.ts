import type { TerrainDetail } from '@/world/terrain/data';
import Dexie, { type EntityTable } from 'dexie';
import type { Settings } from '@/store/settingsModel';
import type { Workout } from '@/workouts/model';
import type { PlannedRide } from '@/plan/model';
import type { ProcessedRoute } from '@/routes/model';
import type { ActiveRideSnapshot, RideRecord, RideSample } from '@/ride/model';

export interface SettingsRow {
  key: 'settings';
  value: Settings;
}

export interface RideDataRow {
  rideId: string;
  samples: RideSample[];
  fit?: Uint8Array;
}

/** A picture of the 3D world taken during the ride. */
export interface RideShot {
  /** Moving seconds since start. */
  el: number;
  jpeg: Uint8Array;
}

export interface RideShotsRow {
  rideId: string;
  shots: RideShot[];
}

export interface ElevationCacheRow {
  hash: string;
  elevations: number[];
  createdAt: number;
}

/** Compressed terrain file (same format as the built-in ones) for an imported or public route. */
export interface TerrainRow {
  routeId: string;
  bytes: Uint8Array;
  createdAt: number;
  /** 'high' for terrains with buildings and town signs; missing on older ('standard') ones. */
  detail?: TerrainDetail;
}

/** Cached public route (approved proposal); the route's id is `public-<submission id>`. */
export interface PublicRouteRow {
  id: string;
  route: ProcessedRoute;
  approvedAt: number;
}

export interface KvRow {
  key: string;
  value: unknown;
}

/** Local-first storage (SPEC §13). */
export class VeloStubeDB extends Dexie {
  settings!: EntityTable<SettingsRow, 'key'>;
  workouts!: EntityTable<Workout, 'id'>;
  plans!: EntityTable<PlannedRide, 'id'>;
  routes!: EntityTable<ProcessedRoute, 'id'>;
  rides!: EntityTable<RideRecord, 'id'>;
  rideData!: EntityTable<RideDataRow, 'rideId'>;
  activeRide!: EntityTable<ActiveRideSnapshot, 'key'>;
  elevationCache!: EntityTable<ElevationCacheRow, 'hash'>;
  kv!: EntityTable<KvRow, 'key'>;
  terrains!: EntityTable<TerrainRow, 'routeId'>;
  publicRoutes!: EntityTable<PublicRouteRow, 'id'>;
  rideShots!: EntityTable<RideShotsRow, 'rideId'>;

  constructor(name = 'velostube') {
    super(name);
    this.version(1).stores({
      settings: 'key',
      workouts: 'id, updatedAt',
      plans: 'id, date, workoutId, updatedAt',
      routes: 'id, updatedAt',
      rides: 'id, startedAt, updatedAt',
      rideData: 'rideId',
      activeRide: 'key',
      elevationCache: 'hash',
      kv: 'key',
    });
    this.version(2).stores({
      terrains: 'routeId',
      publicRoutes: 'id',
    });
    this.version(3).stores({
      rideShots: 'rideId',
    });
  }
}

export const db = new VeloStubeDB();
