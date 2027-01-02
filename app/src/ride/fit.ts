/**
 * FIT activity export (SPEC §10.3) with the Garmin FIT SDK.
 * file_id.manufacturer = "development" (255) — VeloStube never spoofs Garmin.
 * Messages: file_id, developer_data_id + field_description (VS debug), device_info, event start/stop,
 * record (1 Hz), lap, session (cycling / virtual_activity), activity.
 */
import { Decoder, Encoder, Profile, Stream, type Mesg } from '@garmin/fitsdk';
import { riddenAltitudes } from './metrics';
import type { Lap, RideRecord, RideSample } from './model';

/** The SDK types enums as numbers but accepts the profile's string names (see SDK README). */
type Loose = Record<string, unknown>;
const m = (x: Loose): Mesg => x as unknown as Mesg;

const SEMICIRCLES = 2 ** 31 / 180;
const VELOSTUBE_APP_ID = [
  0x53, 0x77, 0x69, 0x7a, 0x74, 0x2d, 0x76, 0x73, 0x2d, 0x64, 0x65, 0x62, 0x75, 0x67, 0x00, 0x01,
];

function mesgNum(name: string): number {
  const n = (Profile.MesgNum as Record<string, number | undefined>)[name];
  if (n === undefined) throw new Error(`FIT profile has no message ${name}`);
  return n;
}

const M = {
  FILE_ID: mesgNum('FILE_ID'),
  DEVELOPER_DATA_ID: mesgNum('DEVELOPER_DATA_ID'),
  FIELD_DESCRIPTION: mesgNum('FIELD_DESCRIPTION'),
  DEVICE_INFO: mesgNum('DEVICE_INFO'),
  EVENT: mesgNum('EVENT'),
  RECORD: mesgNum('RECORD'),
  LAP: mesgNum('LAP'),
  SESSION: mesgNum('SESSION'),
  ACTIVITY: mesgNum('ACTIVITY'),
} as const;

/** Developer field keys (developer data index 0). */
export const DEV_FIELD = { gear: 0, gradeSent: 1, powerRequired: 2 } as const;

const LAP_TRIGGER: Record<Lap['trigger'], string> = {
  manual: 'manual',
  interval: 'time',
  route: 'positionLap',
  session_end: 'sessionEnd',
};

function lapStats(samples: RideSample[]) {
  const n = samples.length || 1;
  const power = samples.map((s) => s.power);
  const hr = samples.map((s) => s.hr).filter((h) => h > 0);
  const cad = samples.map((s) => s.cadence).filter((c) => c > 0);
  let ascent = 0;
  const alt = riddenAltitudes(samples);
  for (let i = 1; i < alt.length; i++) ascent += Math.max(0, alt[i]! - alt[i - 1]!);
  return {
    avgPower: Math.round(power.reduce((a, b) => a + b, 0) / n),
    maxPower: Math.round(power.reduce((a, b) => Math.max(a, b), 0)),
    avgHeartRate: hr.length ? Math.round(hr.reduce((a, b) => a + b, 0) / hr.length) : undefined,
    maxHeartRate: hr.length ? Math.round(Math.max(...hr)) : undefined,
    avgCadence: cad.length ? Math.round(cad.reduce((a, b) => a + b, 0) / cad.length) : undefined,
    avgSpeed: samples.reduce((a, s) => a + s.speed, 0) / n,
    maxSpeed: samples.reduce((a, s) => Math.max(a, s.speed), 0),
    totalAscent: Math.round(ascent),
    totalWork: Math.round(power.reduce((a, b) => a + b, 0)),
  };
}

function strip<T extends Loose>(o: T): T {
  for (const k of Object.keys(o)) if (o[k] === undefined || Number.isNaN(o[k])) delete o[k];
  return o;
}

export function encodeRideFit(ride: RideRecord, samples: RideSample[]): Uint8Array {
  const start = new Date(ride.startedAt);
  const end = new Date(Math.max(ride.endedAt, samples[samples.length - 1]?.t ?? ride.startedAt));

  const developerDataIdMesg = m({
    developerDataIndex: 0,
    applicationId: VELOSTUBE_APP_ID,
    applicationVersion: 1,
  });
  const fieldDescriptions = {
    [DEV_FIELD.gear]: {
      developerDataIdMesg,
      fieldDescriptionMesg: m({
        developerDataIndex: 0,
        fieldDefinitionNumber: 0,
        fitBaseTypeId: 0x02,
        fieldName: 'virtual_gear',
        units: 'gear',
      }),
    },
    [DEV_FIELD.gradeSent]: {
      developerDataIdMesg,
      fieldDescriptionMesg: m({
        developerDataIndex: 0,
        fieldDefinitionNumber: 1,
        fitBaseTypeId: 0x88,
        fieldName: 'vs_grade_sent',
        units: '%',
      }),
    },
    [DEV_FIELD.powerRequired]: {
      developerDataIdMesg,
      fieldDescriptionMesg: m({
        developerDataIndex: 0,
        fieldDefinitionNumber: 2,
        fitBaseTypeId: 0x84,
        fieldName: 'vs_power_required',
        units: 'W',
      }),
    },
  };
  const enc = new Encoder();

  enc.onMesg(
    M.FILE_ID,
    m({
      type: 'activity',
      manufacturer: 'development',
      product: 1,
      timeCreated: start,
      serialNumber: 0x53575a54,
    }),
  );
  enc.onMesg(M.DEVELOPER_DATA_ID, developerDataIdMesg);
  for (const fd of Object.values(fieldDescriptions)) enc.onMesg(M.FIELD_DESCRIPTION, fd.fieldDescriptionMesg);
  for (const [key, fd] of Object.entries(fieldDescriptions)) {
    enc.addDeveloperField(Number(key), fd.developerDataIdMesg, fd.fieldDescriptionMesg);
  }
  enc.onMesg(
    M.DEVICE_INFO,
    m({
      timestamp: start,
      deviceIndex: 'creator',
      manufacturer: 'development',
      product: 1,
      productName: 'VeloStube',
      softwareVersion: 0.1,
    }),
  );
  enc.onMesg(M.EVENT, m({ timestamp: start, event: 'timer', eventType: 'start', eventGroup: 0 }));

  let prevT: number | null = null;
  for (const s of samples) {
    if (prevT !== null && s.t - prevT > 2500) {
      // Gap = pause: timer stop at the last sample, start at the next one.
      enc.onMesg(
        M.EVENT,
        m({ timestamp: new Date(prevT), event: 'timer', eventType: 'stopAll', eventGroup: 0 }),
      );
      enc.onMesg(M.EVENT, m({ timestamp: new Date(s.t), event: 'timer', eventType: 'start', eventGroup: 0 }));
    }
    prevT = s.t;
    const dev: Record<number, number> = {};
    if (s.gear) dev[DEV_FIELD.gear] = s.gear;
    if (s.gSend !== undefined) dev[DEV_FIELD.gradeSent] = s.gSend;
    if (s.pReq !== undefined) dev[DEV_FIELD.powerRequired] = Math.round(s.pReq);
    const rec: Loose = strip({
      timestamp: new Date(s.t),
      positionLat: Math.round(s.lat * SEMICIRCLES),
      positionLong: Math.round(s.lon * SEMICIRCLES),
      altitude: s.alt,
      heartRate: s.hr > 0 ? Math.round(s.hr) : undefined,
      cadence: Math.round(s.cadence),
      distance: s.dist,
      speed: s.speed,
      power: Math.round(s.power),
      grade: s.grade,
    });
    if (Object.keys(dev).length) rec.developerFields = dev;
    enc.onMesg(M.RECORD, m(rec));
  }
  enc.onMesg(M.EVENT, m({ timestamp: end, event: 'timer', eventType: 'stopAll', eventGroup: 0 }));

  const laps = ride.laps.length
    ? ride.laps
    : [
        {
          startT: ride.startedAt,
          endT: end.getTime(),
          startDist: 0,
          endDist: ride.summary.distanceM,
          startEl: 0,
          endEl: ride.summary.durationSec,
          trigger: 'session_end' as const,
        },
      ];
  laps.forEach((lap, i) => {
    const ls = samples.filter((s) => s.t >= lap.startT && s.t <= lap.endT);
    const st = lapStats(ls);
    enc.onMesg(
      M.LAP,
      m(
        strip({
          messageIndex: i,
          timestamp: new Date(lap.endT),
          startTime: new Date(lap.startT),
          totalElapsedTime: Math.max(0, (lap.endT - lap.startT) / 1000),
          totalTimerTime: Math.max(0, lap.endEl - lap.startEl),
          totalDistance: Math.max(0, lap.endDist - lap.startDist),
          event: 'lap',
          eventType: 'stop',
          lapTrigger: LAP_TRIGGER[lap.trigger],
          sport: 'cycling',
          subSport: 'virtualActivity',
          ...st,
        }),
      ),
    );
  });

  const sm = ride.summary;
  const all = lapStats(samples);
  enc.onMesg(
    M.SESSION,
    m(
      strip({
        messageIndex: 0,
        timestamp: end,
        startTime: start,
        totalElapsedTime: (end.getTime() - start.getTime()) / 1000,
        totalTimerTime: sm.durationSec,
        totalDistance: sm.distanceM,
        sport: 'cycling',
        subSport: 'virtualActivity',
        event: 'session',
        eventType: 'stop',
        trigger: 'activityEnd',
        firstLapIndex: 0,
        numLaps: laps.length,
        avgPower: Math.round(sm.avgPower),
        maxPower: Math.round(sm.maxPower),
        normalizedPower: Math.round(sm.np),
        trainingStressScore: Math.round(sm.tss * 10) / 10,
        intensityFactor: Math.round(sm.if * 1000) / 1000,
        thresholdPower: sm.ftp,
        avgHeartRate: sm.avgHr > 0 ? Math.round(sm.avgHr) : undefined,
        maxHeartRate: sm.maxHr > 0 ? Math.round(sm.maxHr) : undefined,
        avgCadence: sm.avgCadence > 0 ? Math.round(sm.avgCadence) : undefined,
        totalAscent: Math.round(sm.elevationGainM),
        totalWork: Math.round(sm.kj * 1000),
        avgSpeed: all.avgSpeed,
        maxSpeed: all.maxSpeed,
      }),
    ),
  );
  const tzOffsetSec = -end.getTimezoneOffset() * 60;
  enc.onMesg(
    M.ACTIVITY,
    m({
      timestamp: end,
      totalTimerTime: sm.durationSec,
      numSessions: 1,
      type: 'manual',
      event: 'activity',
      eventType: 'stop',
      localTimestamp: Math.round((end.getTime() - Date.UTC(1989, 11, 31)) / 1000 + tzOffsetSec),
    }),
  );
  return enc.close();
}

export interface DecodedFit {
  ok: boolean;
  errors: Error[];
  messages: Record<string, Loose[]>;
}

export function decodeFit(bytes: Uint8Array): DecodedFit {
  const stream = Stream.fromByteArray(bytes);
  const decoder = new Decoder(stream);
  const ok = decoder.isFIT() && decoder.checkIntegrity();
  const { messages, errors } = decoder.read();
  return { ok, errors, messages: messages as unknown as Record<string, Loose[]> };
}

export function fitFileName(ride: RideRecord): string {
  const d = new Date(ride.startedAt);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `velostube-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.fit`;
}
