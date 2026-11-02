// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { parseZwo, toZwo } from '@/workouts/zwo';
import { flatten } from '@/workouts/flatten';
import { TEMPLATES } from '@/workouts/templates';

const SAMPLE = `<workout_file>
  <author>Coach</author>
  <name>Test &amp; Co</name>
  <description>Beschreibung</description>
  <sportType>bike</sportType>
  <tags><tag name="Sweet Spot"/></tags>
  <workout>
    <Warmup Duration="600" PowerLow="0.40" PowerHigh="0.75"/>
    <SteadyState Duration="300" Power="0.88" Cadence="92">
      <textevent timeoffset="10" message="Los!"/>
    </SteadyState>
    <IntervalsT Repeat="3" OnDuration="60" OffDuration="120" OnPower="1.2" OffPower="0.5" Cadence="100" CadenceResting="85"/>
    <Ramp Duration="120" PowerLow="0.6" PowerHigh="0.9"/>
    <MaxEffort Duration="30"/>
    <FreeRide Duration="300" FlatRoad="1"/>
    <SteadyState Duration="60" Power="200"/>
    <Cooldown Duration="300" PowerLow="0.7" PowerHigh="0.35"/>
  </workout>
</workout_file>`;

describe('.zwo import/export', () => {
  it('maps the supported elements and warns about the rest', () => {
    const r = parseZwo(SAMPLE);
    expect(r.workout.name).toBe('Test & Co');
    expect(r.workout.tags).toEqual(['Sweet Spot']);
    const s = r.workout.steps;
    expect(s[0]).toEqual({
      kind: 'ramp',
      durationSec: 600,
      from: { type: 'ftp', pct: 40 },
      to: { type: 'ftp', pct: 75 },
      label: 'Aufwärmen',
    });
    expect(s[1]).toEqual({ kind: 'steady', durationSec: 300, target: { type: 'ftp', pct: 88 }, cadence: 92 });
    expect(s[2]).toMatchObject({ kind: 'repeat', times: 3 });
    expect(flatten([s[2]!]).map((x) => x.durationSec)).toEqual([60, 120, 60, 120, 60, 120]);
    expect(s[3]).toMatchObject({ kind: 'ramp', from: { pct: 60 }, to: { pct: 90 } });
    expect(s[4]).toEqual({ kind: 'free', durationSec: 300 });
    expect(s[5]).toEqual({ kind: 'steady', durationSec: 60, target: { type: 'watts', w: 200 } });
    // Cooldown: PowerLow is the start, PowerHigh the end (descending ramp)
    expect(s[6]).toMatchObject({ kind: 'ramp', from: { pct: 70 }, to: { pct: 35 } });
    expect(r.unsupported.sort()).toEqual(['MaxEffort', 'textevent']);
    expect(r.warnings.join(' ')).toContain('MaxEffort');
  });

  it('round-trips templates through export and import', () => {
    for (const t of TEMPLATES.slice(2)) {
      const back = parseZwo(toZwo(t, 250)).workout;
      const a = flatten(t.steps).map((x) => [
        x.durationSec,
        x.kind,
        x.from && 'pct' in x.from ? x.from.pct : null,
      ]);
      const b = flatten(back.steps).map((x) => [
        x.durationSec,
        x.kind,
        x.from && 'pct' in x.from ? x.from.pct : null,
      ]);
      expect(b).toEqual(a);
      expect(back.name).toBe(t.name);
    }
  });

  it('exports fixed watts as FTP fractions', () => {
    const xml = toZwo(
      {
        id: 'x',
        name: 'W',
        tags: [],
        updatedAt: 0,
        steps: [{ kind: 'steady', durationSec: 60, target: { type: 'watts', w: 125 } }],
      },
      250,
    );
    expect(xml).toContain('Power="0.5"');
  });

  it('rejects non-zwo XML', () => {
    expect(() => parseZwo('<foo/>')).toThrow();
  });
});
