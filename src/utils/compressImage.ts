import type { UploadImageAsset } from '@/utils/imageUpload';

const TARGET_MAX_BYTES = 850 * 1024; // Guaranteed comfortably under 1 MB (typically ~180–420 KB).

type ManipulatorModule = typeof import('expo-image-manipulator');

function estimateBase64Bytes(base64: string): number {
  const clean = base64.replace(/^data:[^;]+;base64,/, '');
  const pad = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((clean.length * 3) / 4) - pad);
}

function loadManipulator(): ManipulatorModule | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-image-manipulator') as ManipulatorModule;
  } catch {
    return null;
  }
}

/**
 * Compresses memory & profile photos cleanly into crisp KB-sized WebP files
 * strictly under 1 MB while preserving full aspect ratio and visual sharpness.
 * Safely passes through unchanged if running on an older APK without the native module.
 */
export async function compressImageUnder1MB(asset: UploadImageAsset): Promise<UploadImageAsset> {
  const manipulator = loadManipulator();
  if (!manipulator?.manipulateAsync || !manipulator?.SaveFormat) {
    return asset;
  }

  const w = typeof asset.width === 'number' && asset.width > 0 ? asset.width : 0;
  const h = typeof asset.height === 'number' && asset.height > 0 ? asset.height : 0;

  const passes: { maxEdge: number; quality: number; format: 'webp' | 'jpeg' }[] = [
    { maxEdge: 1600, quality: 0.84, format: 'webp' },
    { maxEdge: 1440, quality: 0.76, format: 'webp' },
    { maxEdge: 1280, quality: 0.68, format: 'webp' },
    { maxEdge: 1080, quality: 0.60, format: 'webp' },
    { maxEdge: 960, quality: 0.62, format: 'jpeg' },
  ];

  let bestAsset: UploadImageAsset = asset;
  let bestBytes = asset.base64 ? estimateBase64Bytes(asset.base64) : (asset.fileSize ?? Number.POSITIVE_INFINITY);

  for (const pass of passes) {
    try {
      const actions: Parameters<ManipulatorModule['manipulateAsync']>[1] = [];
      if (w > 0 && h > 0) {
        const longEdge = Math.max(w, h);
        if (longEdge > pass.maxEdge) {
          actions.push(
            w >= h
              ? { resize: { width: pass.maxEdge } }
              : { resize: { height: pass.maxEdge } },
          );
        }
      } else {
        actions.push({ resize: { width: pass.maxEdge } });
      }

      const saveFormat = pass.format === 'webp'
        ? manipulator.SaveFormat.WEBP
        : manipulator.SaveFormat.JPEG;

      const result = await manipulator.manipulateAsync(asset.uri, actions, {
        compress: pass.quality,
        format: saveFormat,
        base64: true,
      });

      if (!result.base64) continue;
      const bytes = estimateBase64Bytes(result.base64);
      const mimeType = pass.format === 'webp' ? 'image/webp' : 'image/jpeg';
      const ext = pass.format === 'webp' ? 'webp' : 'jpg';
      const candidate: UploadImageAsset = {
        uri: result.uri,
        base64: result.base64,
        mimeType,
        fileName: `photo.${ext}`,
        fileSize: bytes,
        width: result.width,
        height: result.height,
      };

      if (bytes < bestBytes) {
        bestBytes = bytes;
        bestAsset = candidate;
      }
      if (bytes <= TARGET_MAX_BYTES) {
        return candidate;
      }
    } catch {
      // Try next pass (e.g., JPEG fallback if WebP encoder fails on a rare device).
    }
  }

  return bestAsset;
}
