import * as Crypto from 'expo-crypto';
import { supabase } from '@/services/supabase';
import { sendHeartbeat } from '@/services/pairing';
import { decryptForCouple, encryptForCouple, getCoupleE2EEKey, isEncryptedPayload } from '@/services/e2ee';
import { compressImageUnder1MB } from '@/utils/compressImage';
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
  const rows = (data ?? []) as Memory[];
  return Promise.all(
    rows.map(async (row) =>
      row.caption && isEncryptedPayload(row.caption)
        ? { ...row, caption: await decryptForCouple(coupleId, row.caption) }
        : row,
    ),
  );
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
    const optimized = await compressImageUnder1MB(asset);
    const { extension } = resolveImageMeta(optimized);
    path = `${coupleId}/${userId}/${Crypto.randomUUID()}.${extension}`;
    await uploadImageToBucket('memories', path, optimized, MAX_IMAGE_BYTES, '10 MB');
  }
  const cleanCaption = caption.trim();
  const hasE2EE = Boolean(await getCoupleE2EEKey(coupleId));
  const storedCaption = cleanCaption ? await encryptForCouple(coupleId, cleanCaption) : '';
  const { error } = await supabase.rpc('create_memory', { caption_text: storedCaption, object_path: path, for_date: date });
  if (error) {
    if (path) await supabase.storage.from('memories').remove([path]).catch(() => undefined);
    throw error;
  }

  // Notify partner immediately so they get a push and can tap straight into Memories.
  const shortCaption = cleanCaption.length > 90 ? `${cleanCaption.slice(0, 87)}…` : cleanCaption;
  const friendlyDate = date
    ? (() => {
        const d = new Date(date);
        if (Number.isNaN(d.getTime())) return date;
        return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
      })()
    : null;

  let notifyText: string;
  if (hasE2EE) {
    // Keep push notification preview zero-knowledge when E2EE is active.
    notifyText = !asset && friendlyDate
      ? `Special date added (${friendlyDate}) — tap to view in Memories.`
      : asset
        ? 'New photo memory added — tap to view in Memories.'
        : 'New memory added — tap to view in Memories.';
  } else if (!asset && friendlyDate) {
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

  await sendHeartbeat('custom', notifyText.slice(0, 235), { skipEncrypt: hasE2EE }).catch(() => undefined);
}

export async function updateMemory(memory: Memory, caption: string, date: string | null) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const cleanCaption = caption.trim();
  if (!cleanCaption && !memory.media_path) {
    throw new Error('Add a caption if this memory has no photo.');
  }
  const { data: row } = await supabase
    .from('memories')
    .select('couple_id')
    .eq('id', memory.id)
    .maybeSingle();
  const storedCaption = cleanCaption && row?.couple_id
    ? await encryptForCouple(row.couple_id as string, cleanCaption)
    : cleanCaption;
  const { error } = await supabase
    .from('memories')
    .update({ caption: storedCaption, memory_date: date })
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
  // Delete DB row first and verify a row was actually removed (RLS can otherwise
  // return error: null with 0 rows deleted, causing deleted dates to reappear on refresh).
  const { data: deletedRows, error: rowError } = await supabase
    .from('memories')
    .delete()
    .eq('id', memory.id)
    .eq('uploaded_by', memory.uploaded_by)
    .select('id');
  if (rowError) throw rowError;
  if (!deletedRows || deletedRows.length === 0) {
    throw new Error('Could not delete from database. Make sure you created this entry.');
  }
  if (memory.media_path) {
    invalidateSignedUrl('memories', memory.media_path);
    const { error: storageError } = await supabase.storage.from('memories').remove([memory.media_path]);
    if (storageError) {
      console.warn('Memory record removed, storage cleanup failed', storageError);
    }
  }
}
