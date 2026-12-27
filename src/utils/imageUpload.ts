import { supabase } from '@/services/supabase';

const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic']);

export type UploadImageAsset = {
  uri: string;
  base64?: string | null;
  fileName?: string | null;
  mimeType?: string | null;
  fileSize?: number | null;
  width?: number | null;
  height?: number | null;
};

const B64_LOOKUP = new Uint8Array(256);
const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
for (let i = 0; i < B64_CHARS.length; i++) {
  B64_LOOKUP[B64_CHARS.charCodeAt(i)] = i;
}

/** Pure JS base64 -> ArrayBuffer decoder (works identically on Hermes, Expo Go, iOS & Web). */
export function base64ToArrayBuffer(raw: string): ArrayBuffer {
  const clean = raw.replace(/^data:[^;]+;base64,/, '').replace(/[^A-Za-z0-9+/=]/g, '');
  const len = clean.length;
  if (len === 0) return new ArrayBuffer(0);

  let padding = 0;
  if (clean.charCodeAt(len - 1) === 61) padding++; // '='
  if (len > 1 && clean.charCodeAt(len - 2) === 61) padding++;

  const outLength = Math.floor((len * 3) / 4) - padding;
  const bytes = new Uint8Array(outLength);

  let p = 0;
  for (let i = 0; i < len; i += 4) {
    const a = B64_LOOKUP[clean.charCodeAt(i)];
    const b = B64_LOOKUP[clean.charCodeAt(i + 1)];
    const c = B64_LOOKUP[clean.charCodeAt(i + 2)];
    const d = B64_LOOKUP[clean.charCodeAt(i + 3)];
    const packed = (a << 18) | (b << 12) | (c << 6) | d;

    if (p < outLength) bytes[p++] = (packed >> 16) & 0xff;
    if (p < outLength) bytes[p++] = (packed >> 8) & 0xff;
    if (p < outLength) bytes[p++] = packed & 0xff;
  }
  return bytes.buffer;
}

function readUriWithXhr(uri: string): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('GET', uri, true);
    xhr.responseType = 'arraybuffer';
    xhr.onload = () => {
      if (xhr.response instanceof ArrayBuffer && xhr.response.byteLength > 0 && (xhr.status === 0 || (xhr.status >= 200 && xhr.status < 300))) {
        resolve(xhr.response);
      } else {
        reject(new Error(`Could not read photo from device (status ${xhr.status}).`));
      }
    };
    xhr.onerror = () => reject(new Error('Could not read photo from device storage.'));
    xhr.send();
  });
}

export function resolveImageMeta(asset: UploadImageAsset): { contentType: string; extension: string } {
  const nameExt = (asset.fileName?.split('.').pop() || asset.uri.split('?')[0].split('.').pop() || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 8);

  let rawMime = (asset.mimeType ?? '').toLowerCase().trim();
  if (rawMime === 'image/jpg' || rawMime === 'image/pjpeg' || rawMime === 'image/*') rawMime = 'image/jpeg';
  if (rawMime === 'image/x-png') rawMime = 'image/png';
  if (rawMime === 'image/heif') rawMime = 'image/heic';

  if (!rawMime || rawMime === 'application/octet-stream') {
    if (nameExt === 'png') rawMime = 'image/png';
    else if (nameExt === 'webp') rawMime = 'image/webp';
    else if (nameExt === 'heic' || nameExt === 'heif') rawMime = 'image/heic';
    else rawMime = 'image/jpeg';
  }

  if (!ALLOWED_MIME_TYPES.has(rawMime)) {
    throw new Error(`Unsupported photo format (${rawMime}). Choose a JPEG, PNG, WebP, or HEIC image.`);
  }

  const extension = nameExt && ['jpg', 'jpeg', 'png', 'webp', 'heic'].includes(nameExt)
    ? (nameExt === 'jpeg' ? 'jpg' : nameExt)
    : rawMime === 'image/png'
      ? 'png'
      : rawMime === 'image/webp'
        ? 'webp'
        : rawMime === 'image/heic'
          ? 'heic'
          : 'jpg';

  return { contentType: rawMime, extension };
}

export async function readImageBytes(asset: UploadImageAsset, maxBytes: number, maxLabel: string): Promise<ArrayBuffer> {
  if (asset.fileSize && asset.fileSize > maxBytes) {
    throw new Error(`Photos must be ${maxLabel} or smaller.`);
  }

  let bytes: ArrayBuffer;
  if (asset.base64 && asset.base64.length > 0) {
    bytes = base64ToArrayBuffer(asset.base64);
  } else {
    bytes = await readUriWithXhr(asset.uri);
  }

  if (!bytes || bytes.byteLength === 0) {
    throw new Error('Selected photo was empty. Please pick another image.');
  }
  if (bytes.byteLength > maxBytes) {
    throw new Error(`Photos must be ${maxLabel} or smaller.`);
  }
  return bytes;
}

function uploadViaXhr(
  endpoint: string,
  accessToken: string,
  anonKey: string,
  contentType: string,
  body: FormData | ArrayBuffer,
  isMultipart: boolean,
): Promise<{ ok: boolean; status: number; text: string }> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', endpoint, true);
    xhr.setRequestHeader('Authorization', `Bearer ${accessToken}`);
    xhr.setRequestHeader('apikey', anonKey);
    xhr.setRequestHeader('x-upsert', 'true');
    if (!isMultipart) {
      xhr.setRequestHeader('Content-Type', contentType);
    }
    xhr.timeout = 30_000;
    xhr.onload = () => {
      resolve({ ok: xhr.status >= 200 && xhr.status < 300, status: xhr.status, text: xhr.responseText || '' });
    };
    xhr.onerror = () => resolve({ ok: false, status: xhr.status, text: 'Network error uploading photo' });
    xhr.ontimeout = () => resolve({ ok: false, status: 0, text: 'Photo upload timed out' });
    xhr.send(body);
  });
}

function parseStorageError(status: number, text: string): string {
  try {
    const parsed = JSON.parse(text) as { message?: string; error?: string };
    const msg = parsed.message || parsed.error;
    if (msg) return `${msg} (HTTP ${status})`;
  } catch {
    // Plain text fallback
  }
  return text ? `${text.slice(0, 120)} (HTTP ${status})` : `Upload failed (HTTP ${status})`;
}

/**
 * 100% reliable Android/iOS Supabase Storage image uploader.
 * Strategy:
 *   1. Native OkHttp FormData upload via XMLHttpRequest (direct file stream, zero Hermes buffer issues).
 *   2. Raw ArrayBuffer upload via XMLHttpRequest (from base64 if URI stream fails).
 *   3. Standard supabase.storage.upload fallback.
 */
export async function uploadImageToBucket(
  bucket: 'avatars' | 'memories',
  path: string,
  asset: UploadImageAsset,
  maxBytes: number,
  maxLabel: string,
): Promise<void> {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { contentType, extension } = resolveImageMeta(asset);
  const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL?.replace(/\/+$/, '');
  const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '';
  const { data: sessionData } = await supabase.auth.getSession();
  const accessToken = sessionData.session?.access_token;

  if (!accessToken) {
    throw new Error('Your session expired. Please sign in again to upload photos.');
  }

  const endpoint = supabaseUrl ? `${supabaseUrl}/storage/v1/object/${bucket}/${path}` : '';
  const errors: string[] = [];

  // 1. Direct OkHttp multipart FormData via XHR (most reliable on Android Release APKs)
  if (endpoint && anonKey && asset.uri) {
    const form = new FormData();
    form.append('cacheControl', '3600');
    form.append('', {
      uri: asset.uri,
      name: `upload.${extension}`,
      type: contentType,
    } as unknown as Blob);

    const res1 = await uploadViaXhr(endpoint, accessToken, anonKey, contentType, form, true);
    if (res1.ok) return;
    errors.push(`multipart: ${parseStorageError(res1.status, res1.text)}`);
  }

  // 2. Raw ArrayBuffer from base64 (or XHR local read) via XHR
  let bytes: ArrayBuffer | null = null;
  try {
    bytes = await readImageBytes(asset, maxBytes, maxLabel);
  } catch (readErr) {
    errors.push(`read: ${readErr instanceof Error ? readErr.message : String(readErr)}`);
  }

  if (bytes && endpoint && anonKey) {
    const res2 = await uploadViaXhr(endpoint, accessToken, anonKey, contentType, bytes, false);
    if (res2.ok) return;
    errors.push(`binary: ${parseStorageError(res2.status, res2.text)}`);
  }

  // 3. Final fallback via supabase-js SDK
  if (bytes) {
    const { error } = await supabase.storage.from(bucket).upload(path, bytes, { contentType, upsert: true });
    if (!error) return;
    errors.push(`sdk: ${error.message}`);
  }

  throw new Error(`Upload failed (${errors.join(' | ') || 'unknown error'})`);
}
