import * as Crypto from 'expo-crypto';
import { supabase } from '@/services/supabase';

export type Memory = {
  id: string;
  uploaded_by: string;
  media_path: string | null;
  caption: string;
  memory_date: string | null;
  created_at: string;
};

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic']);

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
  asset?: { uri: string; fileName?: string | null; mimeType?: string | null; fileSize?: number | null },
) {
  if (!supabase) throw new Error('Supabase is not configured.');
  let path: string | null = null;
  if (asset) {
    const contentType = (asset.mimeType ?? 'image/jpeg').toLowerCase();
    if (!ALLOWED_MIME_TYPES.has(contentType)) {
      throw new Error('Choose a JPEG, PNG, WebP, or HEIC image.');
    }
    if (asset.fileSize && asset.fileSize > MAX_IMAGE_BYTES) {
      throw new Error('Photos must be 10 MB or smaller.');
    }
    const extension = (asset.fileName?.split('.').pop() || 'jpg').replace(/[^a-zA-Z0-9]/g, '').slice(0, 8) || 'jpg';
    path = `${coupleId}/${userId}/${Crypto.randomUUID()}.${extension}`;
    const response = await fetch(asset.uri);
    if (!response.ok) throw new Error('Could not read the selected photo.');
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength > MAX_IMAGE_BYTES) {
      throw new Error('Photos must be 10 MB or smaller.');
    }
    const { error } = await supabase.storage.from('memories').upload(path, bytes, { contentType, upsert: false });
    if (error) throw error;
  }
  const { error } = await supabase.rpc('create_memory', { caption_text: caption.trim(), object_path: path, for_date: date });
  if (error) {
    if (path) await supabase.storage.from('memories').remove([path]).catch(() => undefined);
    throw error;
  }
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
  const { data, error } = await supabase.storage.from('memories').createSignedUrl(path, 60 * 60);
  if (error) throw error;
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
    const { error: storageError } = await supabase.storage.from('memories').remove([memory.media_path]);
    if (storageError) {
      console.warn('Memory record removed, storage cleanup failed', storageError);
    }
  }
}
