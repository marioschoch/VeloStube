/**
 * Zwift "RideOn" encryption (PROTOCOLS.md §6.2): ECDH P-256 (WebCrypto) → HKDF-SHA256 (WebCrypto,
 * salt = devicePub ‖ appPub, empty info, 36 bytes) → AES-256-CCM key (32 B) + nonce prefix (4 B).
 * Packets: counter(4) ‖ ciphertext ‖ MIC(4); nonce = prefix(4) ‖ counter(4).
 */
import { ccmDecrypt, ccmEncrypt } from './ccm';

const subtle = (): SubtleCrypto => {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error('WebCrypto not available');
  return s;
};

export interface EcdhKeyPair {
  privateKey: CryptoKey;
  /** Raw uncompressed public key without the 0x04 prefix (64 bytes: X ‖ Y). */
  publicRaw: Uint8Array;
}

export async function generateKeyPair(): Promise<EcdhKeyPair> {
  const kp = (await subtle().generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits',
  ])) as CryptoKeyPair;
  const raw = new Uint8Array(await subtle().exportKey('raw', kp.publicKey));
  if (raw.length !== 65 || raw[0] !== 0x04) throw new Error('Unexpected public key format');
  return { privateKey: kp.privateKey, publicRaw: raw.slice(1) };
}

export async function sharedSecret(privateKey: CryptoKey, peerPublicRaw64: Uint8Array): Promise<Uint8Array> {
  if (peerPublicRaw64.length !== 64) throw new Error('Peer public key must be 64 bytes');
  const full = new Uint8Array(65);
  full[0] = 0x04;
  full.set(peerPublicRaw64, 1);
  const peer = await subtle().importKey('raw', full, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  return new Uint8Array(await subtle().deriveBits({ name: 'ECDH', public: peer }, privateKey, 256));
}

export async function hkdfSha256(
  ikm: Uint8Array,
  salt: Uint8Array,
  info: Uint8Array,
  length: number,
): Promise<Uint8Array> {
  const key = await subtle().importKey('raw', new Uint8Array(ikm), 'HKDF', false, ['deriveBits']);
  return new Uint8Array(
    await subtle().deriveBits(
      { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(salt), info: new Uint8Array(info) },
      key,
      length * 8,
    ),
  );
}

export interface SessionKeys {
  key: Uint8Array;
  noncePrefix: Uint8Array;
}

export async function deriveSessionKeys(
  secret: Uint8Array,
  devicePub: Uint8Array,
  appPub: Uint8Array,
): Promise<SessionKeys> {
  const salt = new Uint8Array(128);
  salt.set(devicePub, 0);
  salt.set(appPub, 64);
  const okm = await hkdfSha256(secret, salt, new Uint8Array(0), 36);
  return { key: okm.slice(0, 32), noncePrefix: okm.slice(32, 36) };
}

export const MIC_LEN = 4;

/** Decrypt an encrypted Zwift packet (counter ‖ ciphertext ‖ MIC). */
export function decryptPacket(
  keys: SessionKeys,
  packet: Uint8Array,
): { counter: Uint8Array; plain: Uint8Array } {
  if (packet.length < 4 + MIC_LEN) throw new Error('Packet too short');
  const counter = packet.slice(0, 4);
  const nonce = new Uint8Array(8);
  nonce.set(keys.noncePrefix, 0);
  nonce.set(counter, 4);
  return { counter, plain: ccmDecrypt(keys.key, nonce, packet.subarray(4), MIC_LEN) };
}

export function encryptPacket(keys: SessionKeys, counterValue: number, plain: Uint8Array): Uint8Array {
  const counter = new Uint8Array(4);
  new DataView(counter.buffer).setUint32(0, counterValue >>> 0, true);
  const nonce = new Uint8Array(8);
  nonce.set(keys.noncePrefix, 0);
  nonce.set(counter, 4);
  const sealed = ccmEncrypt(keys.key, nonce, plain, MIC_LEN);
  const out = new Uint8Array(4 + sealed.length);
  out.set(counter, 0);
  out.set(sealed, 4);
  return out;
}
