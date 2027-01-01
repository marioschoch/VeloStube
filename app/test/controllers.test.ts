import { describe, expect, it } from 'vitest';
import { platformOf } from '@/env';
import { UUID } from '@/ble/uuids';
import { buildRideHandshake, parseMessage, writeVarint } from '@/devices/click/protocol';
import { createController } from '@/devices/controllers/createController';
import { gamepadButtons } from '@/devices/controllers/gamepads';
import {
  cycplusParser,
  openBikeControlAppInfo,
  parseOpenBikeControl,
  parseSquare,
  parseThinkRider,
} from '@/devices/controllers/profiles';
import { FakeDevice } from '@/devices/sim/fakeGatt';
import { parseWahooButton } from '@/devices/wahoo/shifters';
import type { ButtonEvent } from '@/devices/click/types';
import { toHex } from '@/ble/bytes';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const pressed = (p: unknown) =>
  Object.entries((p as { states: Record<string, boolean> }).states)
    .filter(([, v]) => v)
    .map(([k]) => k);

describe('controller protocols', () => {
  it('Zwift Play: halves, buttons and paddles', () => {
    const msg = (fields: [number, number][]) =>
      Uint8Array.from([0x07, ...fields.flatMap(([f, v]) => [f << 3, ...writeVarint(v)])]);
    const keys = (b: Uint8Array) => pressed({ states: (parseMessage(b) as { states: object }).states });
    const idle: [number, number][] = [2, 3, 4, 5, 6, 7].map((f) => [f, 1]);
    expect(keys(msg([[1, 0], ...idle]))).toEqual([]);
    expect(keys(msg([[1, 0], ...idle.map(([f, v]): [number, number] => [f, f === 6 ? 0 : v])]))).toEqual([
      'play.shiftR',
    ]);
    expect(keys(msg([[1, 1], ...idle, [8, 199]]))).toEqual(['play.paddleL']); // zigzag 199 = −100
    expect(keys(msg([[1, 0], ...idle, [8, 200]]))).toEqual(['play.paddleR']);
    expect(toHex(buildRideHandshake())).toBe('52 69 64 65 4f 6e 02 03');
  });

  it('Elite Square bit map', () => {
    const b = (v: number) => Uint8Array.of(0, 0, 0, v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255, 0);
    expect(pressed(parseSquare(b(0x00010000)))).toEqual(['square.rightShift2']);
    expect(pressed(parseSquare(b(0x80000002))).sort()).toEqual([
      'square.leftShift1',
      'square.rightCampagnolo',
    ]);
    expect(pressed(parseSquare(b(0)))).toEqual([]);
    expect(parseSquare(Uint8Array.of(1, 2))).toBeNull();
  });

  it('OpenBikeControl', () => {
    expect(parseOpenBikeControl(Uint8Array.of(1, 1, 1, 2, 0))).toEqual({
      states: { 'obc.shiftUp': true, 'obc.shiftDown': false },
    });
    expect(parseOpenBikeControl(Uint8Array.of(2, 1, 1))).toBeNull();
    const info = openBikeControlAppInfo();
    expect([...info.slice(0, 3)]).toEqual([4, 1, 9]);
    expect(info.length).toBe(3 + 9 + 1 + 3 + 1 + info[16]!);
  });

  it('Cycplus BC2 reacts only when a counter moves', () => {
    const p = cycplusParser();
    const b = (up: number, dn: number, cu: number, cd: number) =>
      Uint8Array.of(0, 0, 0, 0, 0, 0, up, dn, cu, cd);
    expect(pressed(p(b(1, 0, 5, 9)))).toEqual(['cycplus.plus']);
    expect(p(b(1, 0, 5, 9))).toEqual({ states: {} });
    expect(p(b(0, 4, 6, 10))).toEqual({ states: { 'cycplus.plus': false, 'cycplus.minus': true } });
  });

  it('ThinkRider VS200', () => {
    expect(parseThinkRider(Uint8Array.of(0xf3, 5, 3, 1, 0xfc))).toEqual({ tap: 'thinkrider.plus' });
    expect(parseThinkRider(Uint8Array.of(0xf3, 5, 3, 0, 0xfb))).toEqual({ tap: 'thinkrider.minus' });
    expect(parseThinkRider(Uint8Array.of(1, 2, 3))).toBeNull();
  });

  it('Wahoo KICKR BIKE', () => {
    expect(parseWahooButton(Uint8Array.of(0, 4, 0x81))).toEqual({
      button: 'wahoo.rightShiftUp',
      pressed: true,
    });
    expect(parseWahooButton(Uint8Array.of(0x10, 0, 0x01))).toEqual({
      button: 'wahoo.leftShiftUp',
      pressed: false,
    });
  });

  it('gamepads: standard names, and numbers for the rest', () => {
    const buttons = Array.from({ length: 19 }, (_, i) => ({ pressed: i === 5 || i === 18 }));
    const pad = { buttons } as unknown as Gamepad;
    expect([...gamepadButtons([null, pad])]).toEqual(['pad.r1', 'pad.b18']);
  });
});

describe('controllers over Bluetooth', () => {
  it('recognises a shifter by its services and sends each press once', async () => {
    const dev = new FakeDevice('v', 'VS200');
    const ch = dev
      .addService(UUID.THINKRIDER_SHIFTER)
      .addChar(UUID.THINKRIDER_BUTTONS, { props: { notify: true } });
    const c = await createController(dev);
    const seen: ButtonEvent[] = [];
    c.onButton((e) => seen.push(e));
    await c.connect();
    ch.push([0xf3, 5, 3, 1, 0xfc]);
    await wait(100);
    expect(seen).toEqual([
      { button: 'thinkrider.plus', pressed: true },
      { button: 'thinkrider.plus', pressed: false },
    ]);
  });

  it('releases held buttons when the connection drops', async () => {
    const dev = new FakeDevice('o', 'OBC');
    const svc = dev.addService(UUID.OPEN_BIKE_CONTROL);
    const ch = svc.addChar(UUID.OBC_BUTTONS, { props: { notify: true } });
    svc.addChar(UUID.OBC_APP_INFO, { props: { write: true } });
    const c = await createController(dev);
    const seen: ButtonEvent[] = [];
    c.onButton((e) => seen.push(e));
    await c.connect();
    expect(dev.writes).toHaveLength(1);
    ch.push([1, 1, 1]);
    dev.simulateDisconnect();
    expect(seen.map((e) => e.pressed)).toEqual([true, false]);
  });

  it('refuses a device that is no controller', async () => {
    const dev = new FakeDevice('h', 'HR');
    dev.addService(UUID.HRS);
    await expect(createController(dev)).rejects.toThrow('no-controller');
  });
});

describe('platform for the Bluetooth instructions', () => {
  const mac =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15';
  it('tells an iPad from a Mac by its touch screen', () => {
    expect(platformOf({ userAgent: mac, maxTouchPoints: 5 })).toBe('ios');
    expect(platformOf({ userAgent: mac, maxTouchPoints: 0 })).toBe('mac');
  });
  it('knows iPhone, Android and Windows', () => {
    const of = (userAgent: string) => platformOf({ userAgent, maxTouchPoints: 5 });
    expect(of('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)')).toBe('ios');
    expect(of('Mozilla/5.0 (Linux; Android 15; Pixel 9)')).toBe('android');
    expect(of('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe('windows');
  });
});
