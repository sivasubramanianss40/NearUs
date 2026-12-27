import * as Crypto from 'expo-crypto';
import { supabase } from '@/services/supabase';
import { logSecurityEvent } from '@/services/security';
import { compressImageUnder1MB } from '@/utils/compressImage';
import { resolveImageMeta, uploadImageToBucket, type UploadImageAsset } from '@/utils/imageUpload';
import { getCachedSignedUrl, invalidateSignedUrl, setCachedSignedUrl } from '@/utils/signedUrlCache';

const MAX_AVATAR_BYTES = 5 * 1024 * 1024;

export async function getAvatarUrl(path: string | null | undefined): Promise<string | null> {
  if (!supabase || !path) return null;
  const cached = await getCachedSignedUrl('avatars', path);
  if (cached) return cached;
  const { data, error } = await supabase.storage.from('avatars').createSignedUrl(path, 60 * 60);
  if (error || !data?.signedUrl) {
    console.warn('getAvatarUrl failed for', path, error?.message);
    return null;
  }
  setCachedSignedUrl('avatars', path, data.signedUrl);
  return data.signedUrl;
}

export async function uploadProfileAvatar(
  userId: string,
  previousPath: string | null,
  asset: UploadImageAsset,
): Promise<string> {
  if (!supabase) throw new Error('Supabase is not configured.');
  const optimized = await compressImageUnder1MB(asset);
  const { extension } = resolveImageMeta(optimized);
  const nextPath = `${userId}/${Crypto.randomUUID()}.${extension}`;

  await uploadImageToBucket('avatars', nextPath, optimized, MAX_AVATAR_BYTES, '5 MB');

  const { error: profileError } = await supabase.from('profiles').update({ avatar_url: nextPath }).eq('id', userId);
  if (profileError) {
    await supabase.storage.from('avatars').remove([nextPath]).catch(() => undefined);
    throw new Error(`Photo uploaded, but saving profile failed: ${profileError.message}`);
  }

  if (previousPath && previousPath !== nextPath) {
    invalidateSignedUrl('avatars', previousPath);
    await supabase.storage.from('avatars').remove([previousPath]).catch(() => undefined);
  }
  await logSecurityEvent('avatar_updated', { action: 'upload' });
  return nextPath;
}

export async function removeProfileAvatar(userId: string, currentPath: string) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { error } = await supabase.from('profiles').update({ avatar_url: null }).eq('id', userId);
  if (error) throw error;
  invalidateSignedUrl('avatars', currentPath);
  await supabase.storage.from('avatars').remove([currentPath]).catch(() => undefined);
  await logSecurityEvent('avatar_updated', { action: 'remove' });
}
