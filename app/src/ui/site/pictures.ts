/**
 * Pictures of the 3D world for the landing page and the hub. They are real renders of the routes at the highest
 * quality, made by `node scripts/build-site-pictures.mjs`.
 */
import zugersee from '@/ui/media/zugersee.webp';
import zugerseeSmall from '@/ui/media/zugersee-small.webp';
import chasseral from '@/ui/media/chasseral.webp';
import chasseralSmall from '@/ui/media/chasseral-small.webp';
import own from '@/ui/media/own.webp';
import ownSmall from '@/ui/media/own-small.webp';

export interface Picture {
  large: string;
  small: string;
}

const BY_ROUTE: Record<string, Picture> = {
  'builtin-zugersee': { large: zugersee, small: zugerseeSmall },
  'builtin-chasseral': { large: chasseral, small: chasseralSmall },
};

/** Imported and public routes share one picture of a generated landscape. */
export function pictureOf(routeId: string): Picture {
  return BY_ROUTE[routeId] ?? { large: own, small: ownSmall };
}
