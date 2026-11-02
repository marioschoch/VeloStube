/**
 * AES-CCM (NIST SP 800-38C) built on the audited AES block primitive of @noble/ciphers.
 * WebCrypto has no AES-CCM (SPEC §5.1). Verified against SP 800-38C examples and Node/OpenSSL in tests.
 */
import { ecb } from '@noble/ciphers/aes.js';

function aesBlock(key: Uint8Array, block: Uint8Array): Uint8Array {
  return ecb(key, { disablePadding: true }).encrypt(block);
}

function xor16(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(16);
  for (let i = 0; i < 16; i++) out[i] = a[i]! ^ b[i]!;
  return out;
}

function checkParams(nonce: Uint8Array, tagLen: number): number {
  if (nonce.length < 7 || nonce.length > 13) throw new Error('CCM: nonce must be 7..13 bytes');
  if (tagLen < 4 || tagLen > 16 || tagLen % 2) throw new Error('CCM: tag length must be 4..16 and even');
  return 15 - nonce.length; // q
}

function ctrBlock(nonce: Uint8Array, q: number, j: number): Uint8Array {
  const b = new Uint8Array(16);
  b[0] = q - 1;
  b.set(nonce, 1);
  let x = j;
  for (let i = 15; i > 15 - q; i--) {
    b[i] = x & 0xff;
    x = Math.floor(x / 256);
  }
  return b;
}

function cbcMac(
  key: Uint8Array,
  nonce: Uint8Array,
  aad: Uint8Array,
  payload: Uint8Array,
  tagLen: number,
  q: number,
): Uint8Array {
  const b0 = new Uint8Array(16);
  b0[0] = (aad.length > 0 ? 0x40 : 0) | (((tagLen - 2) / 2) << 3) | (q - 1);
  b0.set(nonce, 1);
  let len = payload.length;
  for (let i = 15; i > 15 - q; i--) {
    b0[i] = len & 0xff;
    len = Math.floor(len / 256);
  }
  let y = aesBlock(key, b0);
  const absorb = (data: Uint8Array) => {
    for (let off = 0; off < data.length; off += 16) {
      const blk = new Uint8Array(16);
      blk.set(data.subarray(off, Math.min(off + 16, data.length)));
      y = aesBlock(key, xor16(y, blk));
    }
  };
  if (aad.length > 0) {
    if (aad.length >= 0xff00) throw new Error('CCM: long AAD not supported');
    const a = new Uint8Array(2 + aad.length);
    a[0] = aad.length >> 8;
    a[1] = aad.length & 0xff;
    a.set(aad, 2);
    absorb(a);
  }
  absorb(payload);
  return y.subarray(0, tagLen);
}

function ctrXor(key: Uint8Array, nonce: Uint8Array, q: number, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(data.length);
  for (let off = 0, j = 1; off < data.length; off += 16, j++) {
    const s = aesBlock(key, ctrBlock(nonce, q, j));
    for (let i = 0; i < 16 && off + i < data.length; i++) out[off + i] = data[off + i]! ^ s[i]!;
  }
  return out;
}

/** Returns ciphertext ‖ tag. */
export function ccmEncrypt(
  key: Uint8Array,
  nonce: Uint8Array,
  plaintext: Uint8Array,
  tagLen = 4,
  aad = new Uint8Array(0),
): Uint8Array {
  const q = checkParams(nonce, tagLen);
  const tag = cbcMac(key, nonce, aad, plaintext, tagLen, q);
  const s0 = aesBlock(key, ctrBlock(nonce, q, 0));
  const out = new Uint8Array(plaintext.length + tagLen);
  out.set(ctrXor(key, nonce, q, plaintext), 0);
  for (let i = 0; i < tagLen; i++) out[plaintext.length + i] = tag[i]! ^ s0[i]!;
  return out;
}

/** Input ciphertext ‖ tag. Throws on authentication failure. */
export function ccmDecrypt(
  key: Uint8Array,
  nonce: Uint8Array,
  sealed: Uint8Array,
  tagLen = 4,
  aad = new Uint8Array(0),
): Uint8Array {
  const q = checkParams(nonce, tagLen);
  if (sealed.length < tagLen) throw new Error('CCM: input too short');
  const ct = sealed.subarray(0, sealed.length - tagLen);
  const plain = ctrXor(key, nonce, q, ct);
  const s0 = aesBlock(key, ctrBlock(nonce, q, 0));
  const expected = cbcMac(key, nonce, aad, plain, tagLen, q);
  let diff = 0;
  for (let i = 0; i < tagLen; i++) diff |= sealed[ct.length + i]! ^ s0[i]! ^ expected[i]!;
  if (diff !== 0) throw new Error('CCM: authentication failed');
  return plain;
}
