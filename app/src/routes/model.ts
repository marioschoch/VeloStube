/** Processed route (SPEC §8.1 step 7). */
export interface RoutePoint {
  /** Distance along the route (m). */
  d: number;
  /** LV95 easting (m) — world x before origin shift. */
  x: number;
  /** Elevation (m). */
  y: number;
  /** LV95 northing (m) — world z = −(N − originN). */
  z: number;
  /** Grade in percent. */
  grade: number;
  lat: number;
  lon: number;
}

export interface Climb {
  startD: number;
  endD: number;
  lengthM: number;
  avgGradePct: number;
  gainM: number;
}

export interface Waypoint {
  name: string;
  d: number;
  lat: number;
  lon: number;
}

export type ElevationSource = 'swisstopo' | 'gpx' | 'synthetic';

export interface RouteMeta {
  name: string;
  distanceM: number;
  ascentM: number;
  loop: boolean;
  /** One-way route with a portal at the finish that leads back to the start: ridden in laps like a loop. */
  portal?: boolean;
  /** The track follows OpenStreetMap roads (credited on the map). */
  osmTrack?: boolean;
  elevationSource: ElevationSource;
  /** LV95 of the first point (world origin). */
  originE: number;
  originN: number;
  createdAt: number;
  builtin?: boolean;
  /** Approved by the admin for everyone (SPEC §8.5). */
  public?: boolean;
  /** Public routes: id of the proposer's own route it came from (that copy is hidden and cannot be deleted). */
  sourceRouteId?: string;
}

export interface ProcessedRoute {
  /** Content hash; also the storage key. */
  id: string;
  points: RoutePoint[];
  climbs: Climb[];
  waypoints: Waypoint[];
  meta: RouteMeta;
  updatedAt: number;
  deleted?: boolean;
  /** R2 key once uploaded. */
  remoteKey?: string;
}
