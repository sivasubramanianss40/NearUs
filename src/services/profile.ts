import * as Crypto from 'expo-crypto';
import { supabase } from '@/services/supabase';
import { logSecurityEvent } from '@/services/security';

const MAX_AVATAR_BYTES = 5 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic']);

export async function getAvatarUrl(path: string | null | undefined): Promise<string | null> {
  if (!supabase || !path) return null;
  const { data, error } = await supabase.storage.from('avatars').createSignedUrl(path, 60 * 60);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}

export async function uploadProfileAvatar(
  userId: string,
  previousPath: string | null,
  asset: { uri: string; fileName?: string | null; mimeType?: string | null; fileSize?: number | null },
): Promise<string> {
  if (!supabase) throw new Error('Supabase is not configured.');
  const rawMime = (asset.mimeType ?? 'image/jpeg').toLowerCase();
  const contentType = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
  if (!ALLOWED_MIME_TYPES.has(contentType)) {
    throw new Error('Choose a JPEG, PNG, WebP, or HEIC image.');
  }
  if (asset.fileSize && asset.fileSize > MAX_AVATAR_BYTES) {
    throw new Error('Profile photos must be 5 MB or smaller.');
  }
  const extension = (asset.fileName?.split('.').pop() || 'jpg').replace(/[^a-zA-Z0-9]/g, '').slice(0, 8) || 'jpg';
  const nextPath = `${userId}/${Crypto.randomUUID()}.${extension}`;

  const response = await fetch(asset.uri);
  if (!response.ok) throw new Error('Could not read the selected photo.');
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength > MAX_AVATAR_BYTES) {
    throw new Error('Profile photos must be 5 MB or smaller.');
  }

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
