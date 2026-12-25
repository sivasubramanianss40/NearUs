import { supabase } from '@/services/supabase';

export type Pairing = {
  id: string;
  user_one: string;
  user_two: string;
  status: 'active' | 'ended';
  created_at: string;
};

export type PairingInvitation = {
  invitation_code: string;
  invitation_expires_at: string;
};

export type HeartbeatType = 'thinking_of_you' | 'hug' | 'kiss' | 'good_morning' | 'good_night' | 'missing_you' | 'custom';
export type HeartbeatEvent = {
  id: string;
  sender_id: string;
  event_type: HeartbeatType;
  message: string | null;
  created_at: string;
};

export async function loadPairing(userId: string) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase
    .from('couples')
    .select('id,user_one,user_two,status,created_at')
    .eq('status', 'active')
    .or(`user_one.eq.${userId},user_two.eq.${userId}`)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;

  const partnerId = data.user_one === userId ? data.user_two : data.user_one;
  const { data: partner, error: profileError } = await supabase
    .from('profiles')
    .select('display_name,avatar_url')
    .eq('id', partnerId)
    .single();
  if (profileError) throw profileError;
  return { pairing: data as Pairing, partner };
}

export async function createInvitation() {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase.rpc('create_pairing_invitation');
  if (error) throw error;
  return data?.[0] as PairingInvitation | undefined;
}

export async function acceptInvitation(code: string) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { error } = await supabase.rpc('accept_pairing_invitation', { invitation_code: code });
  if (error) throw error;
}

export async function rejectInvitation(code: string) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { error } = await supabase.rpc('reject_pairing_invitation', { invitation_code: code });
  if (error) throw error;
}

export async function endPairing() {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { error } = await supabase.rpc('end_pairing');
  if (error) throw error;
}

export async function sendHeartbeat(eventKind: HeartbeatType, message?: string) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase.functions.invoke('dispatch-notification', {
    body: { kind: 'heartbeat', event_type: eventKind, ...(message === undefined ? {} : { message }) },
  });
  if (error) throw error;
  if (data?.saved !== true || typeof data.event_id !== 'string') throw new Error('The server did not confirm that your message was saved.');
  return { eventId: data.event_id as string, delivery: data as { sent?: number; suppressed?: string; delivery_error?: string } };
}

export async function loadRecentHeartbeats(coupleId: string) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase
    .from('heartbeat_events')
    .select('id,sender_id,event_type,message,created_at')
    .eq('couple_id', coupleId)
    .order('created_at', { ascending: false })
    .limit(10);
  if (error) throw error;
  return (data ?? []) as HeartbeatEvent[];
}
