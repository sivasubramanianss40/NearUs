import * as Crypto from 'expo-crypto';
import { supabase } from '@/services/supabase';
import { sendHeartbeat } from '@/services/pairing';
import { resolveImageMeta, uploadImageToBucket, type UploadImageAsset } from '@/utils/imageUpload';
import { getCachedSignedUrl, invalidateSignedUrl, setCachedSignedUrl } from '@/utils/signedUrlCache';

export type Memory = {
  id: string;
  uploaded_by: string;
  media_path: string | null;
  caption: string;
  memory_date: string | null;
  created_at: string;
};

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

export async function loadMemories(coupleId: string) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase
    .from('memories')
    .select('id,uploaded_by,media_path,caption,memory_date,created_at')
    .eq('couple_id', coupleId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (data ?? []) as Memory[];
}

export async function saveMemory(
  userId: string,
  coupleId: string,
  caption: string,
  date: string | null,
  asset?: UploadImageAsset,
) {
  if (!supabase) throw new Error('Supabase is not configured.');
  let path: string | null = null;
  if (asset) {
    const { extension } = resolveImageMeta(asset);
    path = `${coupleId}/${userId}/${Crypto.randomUUID()}.${extension}`;
    await uploadImageToBucket('memories', path, asset, MAX_IMAGE_BYTES, '10 MB');
  }
  const { error } = await supabase.rpc('create_memory', { caption_text: caption.trim(), object_path: path, for_date: date });
  if (error) {
    if (path) await supabase.storage.from('memories').remove([path]).catch(() => undefined);
    throw error;
  }

  // Notify partner immediately so they get a push and can tap straight into Memories.
  const cleanCaption = caption.trim();
  const shortCaption = cleanCaption.length > 90 ? `${cleanCaption.slice(0, 87)}…` : cleanCaption;
  const friendlyDate = date
    ? (() => {
        const d = new Date(date);
        if (Number.isNaN(d.getTime())) return date;
        return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
      })()
    : null;

  let notifyText: string;
  if (!asset && friendlyDate) {
    notifyText = shortCaption
      ? `Special date added: “${shortCaption}” (${friendlyDate}) — tap to view in Memories.`
      : `Special date added (${friendlyDate}) — tap to view in Memories.`;
  } else if (asset) {
    notifyText = shortCaption
      ? `New memory added: “${shortCaption}” — tap to view in Memories.`
      : 'New photo memory added — tap to view in Memories.';
  } else {
    notifyText = shortCaption
      ? `New memory added: “${shortCaption}” — tap to view in Memories.`
      : 'New memory added — tap to view in Memories.';
  }

  await sendHeartbeat('custom', notifyText.slice(0, 235)).catch(() => undefined);
}

export async function updateMemory(memory: Memory, caption: string, date: string | null) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const cleanCaption = caption.trim();
  if (!cleanCaption && !memory.media_path) {
    throw new Error('Add a caption if this memory has no photo.');
  }
  const { error } = await supabase
    .from('memories')
    .update({ caption: cleanCaption, memory_date: date })
    .eq('id', memory.id)
    .eq('uploaded_by', memory.uploaded_by);
  if (error) throw error;
}

export async function getMemoryUrl(path: string) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const cached = await getCachedSignedUrl('memories', path);
  if (cached) return cached;
  const { data, error } = await supabase.storage.from('memories').createSignedUrl(path, 60 * 60);
  if (error) throw error;
  setCachedSignedUrl('memories', path, data.signedUrl);
  return data.signedUrl;
}

export async function deleteMemory(memory: Memory) {
  if (!supabase) throw new Error('Supabase is not configured.');
  // Delete DB row first so a failed delete never leaves a metadata row pointing to a removed file.
  const { error: rowError } = await supabase
    .from('memories')
    .delete()
    .eq('id', memory.id)
    .eq('uploaded_by', memory.uploaded_by);
  if (rowError) throw rowError;
  if (memory.media_path) {
    invalidateSignedUrl('memories', memory.media_path);
    const { error: storageError } = await supabase.storage.from('memories').remove([memory.media_path]);
    if (storageError) {
      console.warn('Memory record removed, storage cleanup failed', storageError);
    }
  }
}
