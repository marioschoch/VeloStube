/** Zone colours (Coggan Z1..Z7), shared by summary, workout charts and HUD. */
export const ZONE_HEX = [
  '#8a96a3',
  '#3a86ff',
  '#2ec27e',
  '#f6c343',
  '#f77f00',
  '#e63946',
  '#9d4edd',
] as const;

export function zoneColor(zone: number): string {
  return ZONE_HEX[Math.max(0, Math.min(6, zone - 1))]!;
}
