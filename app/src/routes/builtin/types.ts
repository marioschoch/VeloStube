/** Raw built-in route as produced by scripts/build-routes.mjs. */
export interface BuiltinRouteData {
  id: string;
  name: string;
  source: 'swisstopo';
  /** [lat, lon, elevation m] every ≤ 10 m along the track. */
  points: [number, number, number][];
  waypoints: { name: string; lat: number; lon: number }[];
}

export interface BuiltinRouteDef {
  id: string;
  name: string;
  load: () => Promise<BuiltinRouteData>;
  /** URL of the compressed terrain file (elevation grids + land cover) for the 3D world. */
  terrainUrl: string;
}
