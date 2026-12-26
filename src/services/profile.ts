import * as Crypto from 'expo-crypto';
import { supabase } from '@/services/supabase';
import { logSecurityEvent } from '@/services/security';
import { readImageBytes, resolveImageMeta, type UploadImageAsset } from '@/utils/imageUpload';

const MAX_AVATAR_BYTES = 5 * 1024 * 1024;

export async function getAvatarUrl(path: string | null | undefined): Promise<string | null> {
  if (!supabase || !path) return null;
  const { data, error } = await supabase.storage.from('avatars').createSignedUrl(path, 60 * 60);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}

export async function uploadProfileAvatar(
  userId: string,
  previousPath: string | null,
  asset: UploadImageAsset,
): Promise<string> {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { contentType, extension } = resolveImageMeta(asset);
  const bytes = await readImageBytes(asset, MAX_AVATAR_BYTES, '5 MB');
  const nextPath = `${userId}/${Crypto.randomUUID()}.${extension}`;

  const { error: uploadError } = await supabase.storage.from('avatars').upload(nextPath, bytes, { contentType, upsert: false });
  if (uploadError) throw uploadError;

  const { error: profileError } = await supabase.from('profiles').update({ avatar_url: nextPath }).eq('id', userId);
  if (profileError) {
    await supabase.storage.from('avatars').remove([nextPath]).catch(() => undefined);
    throw profileError;
  }

  if (previousPath && previousPath !== nextPath) {
    await supabase.storage.from('avatars').remove([previousPath]).catch(() => undefined);
  }
  await logSecurityEvent('avatar_updated', { action: 'upload' });
  return nextPath;
}

export async function removeProfileAvatar(userId: string, currentPath: string) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { error } = await supabase.from('profiles').update({ avatar_url: null }).eq('id', userId);
  if (error) throw error;
  await supabase.storage.from('avatars').remove([currentPath]).catch(() => undefined);
  await logSecurityEvent('avatar_updated', { action: 'remove' });
}
