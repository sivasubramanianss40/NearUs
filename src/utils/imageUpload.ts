const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic']);

export type UploadImageAsset = {
  uri: string;
  base64?: string | null;
  fileName?: string | null;
  mimeType?: string | null;
  fileSize?: number | null;
};

const B64_LOOKUP = new Uint8Array(256);
const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
for (let i = 0; i < B64_CHARS.length; i++) {
  B64_LOOKUP[B64_CHARS.charCodeAt(i)] = i;
}

/** Pure JS base64 → ArrayBuffer decoder (works identically on Hermes, Expo Go, iOS & Web). */
export function base64ToArrayBuffer(raw: string): ArrayBuffer {
  const clean = raw.replace(/^data:[^;]+;base64,/, '').replace(/[^A-Za-z0-9+/=]/g, '');
  let len = clean.length;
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
      if (xhr.status >= 200 && xhr.status < 300 && xhr.response instanceof ArrayBuffer) {
        resolve(xhr.response);
      } else if (xhr.status === 0 && xhr.response instanceof ArrayBuffer && xhr.response.byteLength > 0) {
        // Android file:// and content:// URIs often report status 0 on local reads.
        resolve(xhr.response);
      } else {
        reject(new Error('Could not read the selected photo from device storage.'));
      }
    };
    xhr.onerror = () => reject(new Error('Could not read the selected photo from device storage.'));
    xhr.send();
  });
}

export function resolveImageMeta(asset: UploadImageAsset): { contentType: string; extension: string } {
  const nameExt = (asset.fileName?.split('.').pop() || asset.uri.split('?')[0].split('.').pop() || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 8);

  let rawMime = (asset.mimeType ?? '').toLowerCase().trim();
  if (rawMime === 'image/jpg') rawMime = 'image/jpeg';
  if (rawMime === 'image/heif') rawMime = 'image/heic';

  if (!rawMime || rawMime === 'application/octet-stream') {
    if (nameExt === 'png') rawMime = 'image/png';
    else if (nameExt === 'webp') rawMime = 'image/webp';
    else if (nameExt === 'heic' || nameExt === 'heif') rawMime = 'image/heic';
    else rawMime = 'image/jpeg';
  }

  if (!ALLOWED_MIME_TYPES.has(rawMime)) {
    throw new Error('Choose a JPEG, PNG, WebP, or HEIC image.');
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
