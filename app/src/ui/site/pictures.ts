/**
 * Pictures of the 3D world for the landing page and the hub. They are real renders of the routes at the highest
 * quality, made by `node scripts/build-site-pictures.mjs`.
 */
const MEDIA = import.meta.glob<string>('../media/*.webp', { eager: true, query: '?url', import: 'default' });

export interface Picture {
  large: string;
  small: string;
}

function picture(name: string): Picture | null {
  const large = MEDIA[`../media/${name}.webp`];
  const small = MEDIA[`../media/${name}-small.webp`];
  return large && small ? { large, small } : null;
}

/** A built-in route's own picture; imported and public routes share one of a generated landscape. */
export function pictureOf(routeId: string): Picture {
  return picture(routeId.replace(/^builtin-/, '')) ?? picture('own')!;
}
