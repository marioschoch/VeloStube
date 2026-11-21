import { describe, expect, it } from 'vitest';
import { decodeTile } from '@/routes/terrain/mvt';
import { settlementOf, townSigns, type En, type Place } from '@/routes/terrain/features';
import { RouteCourse } from '@/routes/course';
import type { ProcessedRoute } from '@/routes/model';
import { townSignD } from '@/world/chunks';
import { encodeTile } from './mvtEncode';

const E0 = 2_600_000;
const N0 = 1_200_000;
/** 6 km due east, 10 m steps. */
const track: En[] = Array.from({ length: 601 }, (_, i) => ({ e: E0 + i * 10, n: N0 }));
/** A built-up box along the track from km a to km b. */
const box = (a: number, b: number) =>
  settlementOf([
    [
      { e: E0 + a * 1000, n: N0 - 200 },
      { e: E0 + b * 1000, n: N0 - 200 },
      { e: E0 + b * 1000, n: N0 + 200 },
      { e: E0 + a * 1000, n: N0 + 200 },
    ],
  ]);
const place = (name: string, km: number, cls = 'village'): Place => ({
  name,
  cls,
  e: E0 + km * 1000,
  n: N0 + 300,
});
const signs = (s: ReturnType<typeof townSigns>) =>
  s.map((t) => `${t.kind} ${t.name} ${(t.d / 1000).toFixed(1)}`);

describe('town signs', () => {
  it('enter and leave a village; small gaps are bridged, tiny built-up bits ignored', () => {
    const s = townSigns(
      track,
      [box(1, 1.4), box(1.5, 2.2), box(4, 4.1)],
      [place('Adorf', 1.6), place('Weiler', 4.05, 'hamlet')],
    );
    expect(signs(s)).toEqual(['enter Adorf 1.0', 'leave Adorf 2.2']);
  });

  it('two places grown together: leave the first and enter the second at the seam', () => {
    const s = townSigns(track, [box(1, 4)], [place('Adorf', 1.5), place('Bstadt', 3.5, 'town')]);
    expect(signs(s)).toEqual(['enter Adorf 1.0', 'leave Adorf 2.5', 'enter Bstadt 2.5', 'leave Bstadt 4.0']);
  });

  it('no sign at a start or finish in town, none without a named place nearby', () => {
    const s = townSigns(track, [box(0, 0.8), box(5.2, 6)], [place('Start', 0.2), place('Ziel', 5.8)]);
    expect(signs(s)).toEqual(['leave Start 0.8', 'enter Ziel 5.2']);
    expect(townSigns(track, [box(2, 3)], [{ ...place('Fern', 2.5), n: N0 + 5000 }])).toEqual([]);
  });

  it('the same place again shortly after: no leave/enter in between', () => {
    const s = townSigns(track, [box(1, 1.6), box(2.1, 2.8)], [place('Adorf', 1.8)]);
    expect(signs(s)).toEqual(['enter Adorf 1.0', 'leave Adorf 2.8']);
  });
});

describe('vector tile decoding', () => {
  it('round-trips layers, properties and polygon rings', () => {
    const ring: [number, number][] = [
      [10, 10],
      [50, 10],
      [50, 60],
      [10, 60],
      [10, 10],
    ];
    const layers = decodeTile(
      encodeTile({
        building: { features: [{ type: 3, props: { class: 'tower', render_height: 31 }, geometry: [ring] }] },
        place: {
          features: [{ type: 1, props: { name: 'Nods', class: 'village' }, geometry: [[[100, 200]]] }],
        },
      }),
      ['building', 'place'],
    );
    expect(layers.building!.extent).toBe(4096);
    expect(layers.building!.features[0]).toEqual({
      type: 3,
      props: { class: 'tower', render_height: 31 },
      geometry: [ring],
    });
    expect(layers.place!.features[0]!.props.name).toBe('Nods');
    expect(layers.place!.features[0]!.geometry).toEqual([[[100, 200]]]);
  });
});

describe('town signs on the course', () => {
  // Course 6 km east with origin at the start; the terrain's track was measured 1 % longer.
  const points = track.map((p, i) => ({ d: i * 10, x: p.e, y: 500, z: p.n, grade: 0, lat: 47, lon: 7 }));
  const route = {
    id: 'r',
    points,
    climbs: [],
    waypoints: [],
    meta: { name: 'r', distanceM: 6000, loop: false, originE: E0, originN: N0 },
  } as unknown as ProcessedRoute;
  const course = new RouteCourse(route);

  it('snaps to the closest course point near its scaled distance', () => {
    const d = townSignD(
      course,
      route,
      { name: 'A', kind: 'enter', e: E0 + 2500, n: N0 + 3, d: 2525 },
      6000 / 6060,
    );
    expect(d).toBeCloseTo(2500, -1);
  });

  it('is dropped when the course does not pass there', () => {
    expect(
      townSignD(course, route, { name: 'A', kind: 'enter', e: E0 + 2500, n: N0 + 300, d: 2500 }, 1),
    ).toBeNull();
  });
});
