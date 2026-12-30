import { useMemo, type CSSProperties } from 'react';
import { profilePaths } from './profile';

/** The elevation profile of a route as the lower edge of a picture: page white below, the road in red on top. */
export function ProfileEdge({ profile }: { profile: readonly number[] }) {
  const { line, area } = useMemo(() => profilePaths(profile), [profile]);
  // `d` is set as a style too: browsers that support it then morph from one route's outline to the next.
  return (
    <svg className="profile-edge" viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden>
      <path className="profile-area" d={area} style={{ d: `path("${area}")` } as CSSProperties} />
      <path
        className="profile-line"
        d={line}
        style={{ d: `path("${line}")` } as CSSProperties}
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
