import { routeKind, type RouteKind } from '@/routes/geometry';
import type { MessageKey } from '@/ui/i18n';

/** Label of a route's kind: Rundkurs, Einweg mit Portal, Hin und zurück, Einweg. */
export const ROUTE_KIND: Record<RouteKind, MessageKey> = {
  loop: 'routes.loop',
  portal: 'routes.portal',
  outAndBack: 'routes.outAndBack',
  oneWay: 'routes.oneWay',
};

export { routeKind };
