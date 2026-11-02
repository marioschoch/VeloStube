import { createCipheriv, randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fromHex, toHex } from '@/ble/bytes';
import { ccmDecrypt, ccmEncrypt } from '@/devices/click/ccm';
import {
  decryptPacket,
  deriveSessionKeys,
  encryptPacket,
  generateKeyPair,
  hkdfSha256,
  sharedSecret,
} from '@/devices/click/crypto';
import {
  buildEncryptedHandshake,
  buildPlainHandshake,
  encodeBattery,
  encodeRideButtons,
  isLockedResponse,
  parseHandshakeResponse,
  parseMessage,
} from '@/devices/click/protocol';
import { ButtonInput } from '@/devices/click/buttons';
import { ZwiftClick } from '@/devices/click/ZwiftClick';
import { SimClickDevice } from '@/devices/sim/SimClickDevice';

describe('AES-CCM (NIST SP 800-38C)', () => {
  it('Appendix C example 1 (4-byte tag, 7-byte nonce)', () => {
    const c = ccmEncrypt(
      fromHex('404142434445464748494a4b4c4d4e4f'),
      fromHex('10111213141516'),
      fromHex('20212223'),
      4,
      fromHex('0001020304050607'),
    );
    expect(toHex(c, '')).toBe('7162015b4dac255d');
  });
  it('Appendix C example 2 (6-byte tag, 8-byte nonce)', () => {
    const c = ccmEncrypt(
      fromHex('404142434445464748494a4b4c4d4e4f'),
      fromHex('1011121314151617'),
      fromHex('202122232425262728292a2b2c2d2e2f'),
      6,
      fromHex('000102030405060708090a0b0c0d0e0f'),
    );
    expect(toHex(c, '')).toBe('d2a1f0e051ea5f62081a7792073d593d1fc64fbfaccd');
  });
  it('matches OpenSSL aes-256-ccm (8-byte nonce, 4-byte tag, no AAD) on random vectors — the Zwift parameters', () => {
    for (let i = 0; i < 50; i++) {
      const key = new Uint8Array(randomBytes(32));
      const nonce = new Uint8Array(randomBytes(8));
      const pt = new Uint8Array(randomBytes(1 + (i % 40)));
      const ref = createCipheriv('aes-256-ccm', key, nonce, { authTagLength: 4 });
      const ct = Buffer.concat([ref.update(pt), ref.final(), ref.getAuthTag()]);
      expect(toHex(ccmEncrypt(key, nonce, pt, 4), '')).toBe(ct.toString('hex'));
      expect(toHex(ccmDecrypt(key, nonce, new Uint8Array(ct), 4), '')).toBe(toHex(pt, ''));
    }
  });
  it('rejects tampered input', () => {
    const key = new Uint8Array(32).fill(7);
    const nonce = new Uint8Array(8).fill(1);
    const c = ccmEncrypt(key, nonce, fromHex('3708001001'));
    c[0]! ^= 1;
    expect(() => ccmDecrypt(key, nonce, c)).toThrow(/authentication/);
  });
});

describe('HKDF-SHA256 (RFC 5869)', () => {
  it('test case 1', async () => {
    const okm = await hkdfSha256(
      new Uint8Array(22).fill(0x0b),
      fromHex('000102030405060708090a0b0c'),
      fromHex('f0f1f2f3f4f5f6f7f8f9'),
      42,
    );
    expect(toHex(okm, '')).toBe(
      '3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865',
    );
  });
  it('test case 3 (empty salt and info, as for Zwift info)', async () => {
    const okm = await hkdfSha256(new Uint8Array(22).fill(0x0b), new Uint8Array(0), new Uint8Array(0), 42);
    expect(toHex(okm, '')).toBe(
      '8da4e775a563c18f715f802a063c5a31b8a11f5c5ee1879ec3454e5f3c738d2d9d201395faa4b61a96c8',
    );
  });
});

describe('Zwift ECDH session', () => {
  it('both sides derive the same 32+4 byte key material; packets round-trip', async () => {
    const app = await generateKeyPair();
    const dev = await generateKeyPair();
    expect(app.publicRaw).toHaveLength(64);
    const kApp = await deriveSessionKeys(
      await sharedSecret(app.privateKey, dev.publicRaw),
      dev.publicRaw,
      app.publicRaw,
    );
    const kDev = await deriveSessionKeys(
      await sharedSecret(dev.privateKey, app.publicRaw),
      dev.publicRaw,
      app.publicRaw,
    );
    expect(toHex(kApp.key)).toBe(toHex(kDev.key));
    expect(kApp.key).toHaveLength(32);
    expect(kApp.noncePrefix).toHaveLength(4);
    const pkt = encryptPacket(kDev, 0x01, fromHex('3708001001'));
    expect(toHex(pkt.slice(0, 4))).toBe('01 00 00 00'); // little-endian counter, as in the captures
    expect(pkt).toHaveLength(4 + 5 + 4);
    expect(toHex(decryptPacket(kApp, pkt).plain)).toBe('37 08 00 10 01');
  });
});

describe('Zwift message protocol (BikeControl / zwiftplay vectors)', () => {
  it('handshakes', () => {
    expect(toHex(buildPlainHandshake())).toBe('52 69 64 65 4f 6e');
    const enc = buildEncryptedHandshake(new Uint8Array(64).fill(0xaa));
    expect(toHex(enc.slice(0, 8))).toBe('52 69 64 65 4f 6e 01 02');
    expect(enc).toHaveLength(72);
  });
  it('responses identify the device generation', () => {
    expect(parseHandshakeResponse(fromHex('52696465 4f6e 0103'))?.variant).toBe('click-v1');
    expect(parseHandshakeResponse(fromHex('52696465 4f6e 0104'))?.variant).toBe('play');
    expect(parseHandshakeResponse(fromHex('52696465 4f6e 0203'))?.variant).toBe('click-v2');
    const withKey = parseHandshakeResponse(
      new Uint8Array([...fromHex('526964654f6e0103'), ...new Uint8Array(64).fill(1)]),
    );
    expect(withKey?.devicePublicKey).toHaveLength(64);
    expect(isLockedResponse(fromHex('ff 05 00 ea 05'))).toBe(true);
    expect(isLockedResponse(fromHex('ff 05 00 fa 05'))).toBe(true);
  });
  it('Click 0x37 frames: 0 = pressed, 1 = released', () => {
    expect(parseMessage(fromHex('37 08 01 10 01'))).toEqual({
      type: 'buttons',
      states: { 'click.plus': false, 'click.minus': false },
    });
    expect(parseMessage(fromHex('37 08 00 10 01'))).toEqual({
      type: 'buttons',
      states: { 'click.plus': true, 'click.minus': false },
    });
    expect(parseMessage(fromHex('37 08 01 10 00'))).toEqual({
      type: 'buttons',
      states: { 'click.plus': false, 'click.minus': true },
    });
  });
  it('Ride/Click V2 0x23 bitmap: cleared bit = pressed', () => {
    const m = parseMessage(encodeRideButtons(['shiftUpR', 'a']));
    expect(m.type).toBe('buttons');
    if (m.type === 'buttons') {
      expect(m.states['ride.shiftUpR']).toBe(true);
      expect(m.states['ride.a']).toBe(true);
      expect(m.states['ride.shiftDnR']).toBe(false);
    }
  });
  it('battery and idle', () => {
    expect(parseMessage(encodeBattery(76))).toEqual({ type: 'battery', percent: 76 });
    expect(toHex(encodeBattery(76))).toBe('19 08 4c');
    expect(parseMessage(fromHex('15 10 01'))).toEqual({ type: 'idle' });
  });
});

describe('ZwiftClick against the simulated Click', () => {
  for (const encrypted of [false, true]) {
    it(`${encrypted ? 'encrypted' : 'plain'} handshake → button events`, async () => {
      const dev = new SimClickDevice(`click-${encrypted}`);
      const c = new ZwiftClick(dev, { encrypted, handshakeTimeoutMs: 2000 });
      const events: string[] = [];
      c.onButton((e) => events.push(`${e.button}:${e.pressed ? 'down' : 'up'}`));
      await c.connect();
      expect(c.variant).toContain('Click v1');
      expect(c.variant).toContain(encrypted ? 'verschlüsselt' : 'unverschlüsselt');
      await new Promise((r) => setTimeout(r, 30));
      dev.press('plus', true);
      dev.press('plus', false);
      dev.press('minus', true);
      dev.press('minus', false);
      await new Promise((r) => setTimeout(r, 10));
      expect(events).toEqual(['click.plus:down', 'click.plus:up', 'click.minus:down', 'click.minus:up']);
      expect(c.batteryPct).toBe(76);
      await c.disconnect();
    });
  }
});

describe('button debounce + auto-repeat (SPEC §5.1)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  it('debounces 30 ms and repeats after 400 ms, then every 150 ms', () => {
    const fired: string[] = [];
    const b = new ButtonInput((btn, rep) => fired.push(`${btn}${rep ? '+' : ''}`));
    const t0 = Date.now();
    b.set('x', true, t0);
    b.set('x', false, t0 + 10); // bounce …
    b.set('x', true, t0 + 15); // … settles back to pressed
    vi.advanceTimersByTime(399);
    expect(fired).toEqual(['x']);
    vi.advanceTimersByTime(1);
    expect(fired).toEqual(['x', 'x+']);
    vi.advanceTimersByTime(300);
    expect(fired).toEqual(['x', 'x+', 'x+', 'x+']);
    b.set('x', false, Date.now());
    vi.advanceTimersByTime(1000);
    expect(fired).toHaveLength(4);
  });
  it('a fast tap (release within the debounce window) is not left stuck', () => {
    const fired: string[] = [];
    const b = new ButtonInput((btn, rep) => fired.push(`${btn}${rep ? '+' : ''}`));
    b.set('tap', true, Date.now());
    b.set('tap', false, Date.now() + 5);
    vi.advanceTimersByTime(2000);
    expect(fired).toEqual(['tap']);
    expect(b.isDown('tap')).toBe(false);
  });
  it('non-repeatable buttons fire once', () => {
    const fired: string[] = [];
    const b = new ButtonInput(
      (btn) => fired.push(btn),
      () => false,
    );
    b.set('lap', true, 0);
    vi.advanceTimersByTime(2000);
    expect(fired).toEqual(['lap']);
  });
});
