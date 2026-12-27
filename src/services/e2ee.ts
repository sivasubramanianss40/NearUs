import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import nacl from 'tweetnacl';

const PREFIX = 'e2ee:v1:';
const STORE_KEY = (coupleId: string) => `nearus.e2ee.key.${coupleId}`;
const DERIVE_ROUNDS = 1000;

export type CoupleE2EEKey = {
  keyB64: string;
  keyBytes: Uint8Array;
};

// In-memory cache so decrypting lists of notes/memories stays instant on 60fps scrolls.
const memCache = new Map<string, CoupleE2EEKey | null>();

function bytesToBase64(bytes: Uint8Array): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    out += chars[(triple >> 18) & 63];
    out += chars[(triple >> 12) & 63];
    out += i + 1 < bytes.length ? chars[(triple >> 6) & 63] : '=';
    out += i + 2 < bytes.length ? chars[triple & 63] : '=';
  }
  return out;
}

function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/[^A-Za-z0-9+/=]/g, '');
  const lookup = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const pad = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  const len = (clean.length * 3) / 4 - pad;
  const out = new Uint8Array(Math.max(0, Math.floor(len)));
  let idx = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const a = lookup.indexOf(clean[i]);
    const b = lookup.indexOf(clean[i + 1]);
    const c = clean[i + 2] === '=' ? 0 : lookup.indexOf(clean[i + 2]);
    const d = clean[i + 3] === '=' ? 0 : lookup.indexOf(clean[i + 3]);
    const triple = (a << 18) | (b << 12) | (c << 6) | d;
    if (idx < out.length) out[idx++] = (triple >> 16) & 255;
    if (idx < out.length) out[idx++] = (triple >> 8) & 255;
    if (idx < out.length) out[idx++] = triple & 255;
  }
  return out;
}

function utf8ToBytes(text: string): Uint8Array {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text);
  const encoded = unescape(encodeURIComponent(text));
  const out = new Uint8Array(encoded.length);
  for (let i = 0; i < encoded.length; i++) out[i] = encoded.charCodeAt(i);
  return out;
}

function bytesToUtf8(bytes: Uint8Array): string {
  if (typeof TextDecoder !== 'undefined') return new TextDecoder().decode(bytes);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return decodeURIComponent(escape(bin));
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/** Generates a human-friendly 12-character random shared passphrase (XXXX-XXXX-XXXX). */
export function generateCouplePassphrase(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = Crypto.getRandomBytes(12);
  let raw = '';
  for (let i = 0; i < 12; i++) {
    raw += alphabet[bytes[i] % alphabet.length];
  }
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
}

/**
 * Derives a deterministic 256-bit key locally from the shared passphrase + coupleId
 * using 1,000 iterated SHA-256 rounds. Never sends the passphrase to any server.
 */
async function deriveKeyFromPassphrase(coupleId: string, passphrase: string): Promise<Uint8Array> {
  const normalized = passphrase.trim().toLowerCase();
  let digest = await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    `nearus:e2ee:v1:${coupleId}:${normalized}`,
  );
  for (let i = 0; i < DERIVE_ROUNDS - 1; i++) {
    digest = await Crypto.digestStringAsync(
      Crypto.CryptoDigestAlgorithm.SHA256,
      `${digest}:${coupleId}:${i}`,
    );
  }
  return hexToBytes(digest);
}

export async function setCoupleE2EEPassphrase(coupleId: string, passphrase: string): Promise<CoupleE2EEKey> {
  const clean = passphrase.trim();
  if (clean.length < 6) {
    throw new Error('Use a shared passphrase of at least 6 characters.');
  }
  const keyBytes = await deriveKeyFromPassphrase(coupleId, clean);
  const keyB64 = bytesToBase64(keyBytes);
  await SecureStore.setItemAsync(STORE_KEY(coupleId), keyB64);
  const entry = { keyB64, keyBytes };
  memCache.set(coupleId, entry);
  return entry;
}

export async function getCoupleE2EEKey(coupleId: string | null | undefined): Promise<CoupleE2EEKey | null> {
  if (!coupleId) return null;
  if (memCache.has(coupleId)) return memCache.get(coupleId) ?? null;
  try {
    const stored = await SecureStore.getItemAsync(STORE_KEY(coupleId));
    if (!stored) {
      memCache.set(coupleId, null);
      return null;
    }
    const keyBytes = base64ToBytes(stored);
    if (keyBytes.length !== nacl.secretbox.keyLength) {
      memCache.set(coupleId, null);
      return null;
    }
    const entry = { keyB64: stored, keyBytes };
    memCache.set(coupleId, entry);
    return entry;
  } catch {
    return null;
  }
}

export async function clearCoupleE2EEKey(coupleId: string | null | undefined): Promise<void> {
  if (!coupleId) return;
  memCache.set(coupleId, null);
  await SecureStore.deleteItemAsync(STORE_KEY(coupleId)).catch(() => undefined);
}

export function isEncryptedPayload(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.startsWith(PREFIX);
}

/**
 * Encrypts plaintext using XSalsa20-Poly1305 authenticated encryption with a
 * fresh 24-byte CSPRNG nonce. Passes through unchanged if E2EE is not enabled.
 */
export async function encryptForCouple(coupleId: string | null | undefined, plaintext: string): Promise<string> {
  if (!plaintext) return plaintext;
  const key = await getCoupleE2EEKey(coupleId);
  if (!key) return plaintext;
  const nonce = Crypto.getRandomBytes(nacl.secretbox.nonceLength);
  const cipher = nacl.secretbox(utf8ToBytes(plaintext), nonce, key.keyBytes);
  return `${PREFIX}${bytesToBase64(nonce)}:${bytesToBase64(cipher)}`;
}

/**
 * Decrypts `e2ee:v1:` ciphertext using the device's hardware-stored Couple Key.
 * Legacy plaintext rows pass through untouched for 100% backward compatibility.
 */
export async function decryptForCouple(
  coupleId: string | null | undefined,
  value: string | null | undefined,
): Promise<string> {
  if (typeof value !== 'string') return '';
  if (!value.startsWith(PREFIX)) return value;
  const key = await getCoupleE2EEKey(coupleId);
  if (!key) return 'Encrypted message · add your shared E2EE key in Settings';
  try {
    const rest = value.slice(PREFIX.length);
    const sep = rest.indexOf(':');
    if (sep <= 0) return 'Encrypted message (invalid format)';
    const nonce = base64ToBytes(rest.slice(0, sep));
    const cipher = base64ToBytes(rest.slice(sep + 1));
    const plain = nacl.secretbox.open(cipher, nonce, key.keyBytes);
    if (!plain) return 'Encrypted message · check your shared E2EE key';
    return bytesToUtf8(plain);
  } catch {
    return 'Encrypted message · could not decrypt';
  }
}
