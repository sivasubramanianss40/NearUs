import type { Href } from 'expo-router';
import { supabase } from '@/services/supabase';
import { dispatchCallNotification } from '@/services/notifications';
import { logSecurityEvent } from '@/services/security';

/** Builds a typed Expo Router Href for /call/[id] even before .expo/types regenerates. */
export function callHref(id: string): Href {
  return { pathname: '/call/[id]', params: { id } } as unknown as Href;
}

export type CallType = 'audio' | 'video';
export type CallStatus = 'ringing' | 'active' | 'declined' | 'missed' | 'ended';

export type CallSession = {
  id: string;
  couple_id: string;
  caller_id: string;
  callee_id: string;
  call_type: CallType;
  room_name: string;
  status: CallStatus;
  started_at: string;
  answered_at: string | null;
  ended_at: string | null;
};

export type LiveKitTokenPayload = {
  url: string;
  token: string;
  room: string;
  expires_in: number;
};

export type CallDeliveryStatus = {
  state: 'sending' | 'sent' | 'suppressed' | 'failed';
  sent?: number;
  suppressed?: string;
  error?: string;
};

const callDeliveryMap = new Map<string, CallDeliveryStatus>();

export function getCallDeliveryStatus(callId: string): CallDeliveryStatus | null {
  return callDeliveryMap.get(callId) ?? null;
}

export async function retryCallNotification(callId: string): Promise<CallDeliveryStatus> {
  callDeliveryMap.set(callId, { state: 'sending' });
  try {
    const res = await dispatchCallNotification(callId);
    const sent = res?.sent ?? 0;
    const status: CallDeliveryStatus = sent > 0
      ? { state: 'sent', sent }
      : res?.suppressed
        ? { state: 'suppressed', sent: 0, suppressed: res.suppressed }
        : { state: 'failed', sent: 0, error: 'Push delivery was not confirmed.' };
    callDeliveryMap.set(callId, status);
    return status;
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Could not reach notification service.';
    const status: CallDeliveryStatus = { state: 'failed', sent: 0, error: msg };
    callDeliveryMap.set(callId, status);
    return status;
  }
}

export async function startCall(type: CallType): Promise<string> {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data: callId, error } = await supabase.rpc('start_call', { kind: type });
  if (error) throw error;
  if (typeof callId !== 'string') throw new Error('The server did not return a call ID.');
  callDeliveryMap.set(callId, { state: 'sending' });
  await Promise.allSettled([
    retryCallNotification(callId),
    logSecurityEvent('call_started', { call_type: type }),
  ]);
  return callId;
}

export async function answerCall(callId: string) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { error } = await supabase.rpc('answer_call', { target_call_id: callId });
  if (error) throw error;
}

export async function declineCall(callId: string) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { error } = await supabase.rpc('decline_call', { target_call_id: callId });
  if (error) throw error;
}

export async function endCall(callId: string) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { error } = await supabase.rpc('end_call', { target_call_id: callId });
  if (error) throw error;
}

export async function loadCall(callId: string): Promise<CallSession | null> {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase
    .from('call_sessions')
    .select('id,couple_id,caller_id,callee_id,call_type,room_name,status,started_at,answered_at,ended_at')
    .eq('id', callId)
    .maybeSingle();
  if (error) throw error;
  return data as CallSession | null;
}

export async function loadIncomingRingingCall(userId: string): Promise<CallSession | null> {
  if (!supabase) return null;
  const twoMinutesAgo = new Date(Date.now() - 2 * 60_000).toISOString();
  const { data, error } = await supabase
    .from('call_sessions')
    .select('id,couple_id,caller_id,callee_id,call_type,room_name,status,started_at,answered_at,ended_at')
    .eq('callee_id', userId)
    .eq('status', 'ringing')
    .gte('started_at', twoMinutesAgo)
    .order('started_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) return null;
  return (data as CallSession | null) ?? null;
}

export async function loadRecentCalls(coupleId: string, limit = 8): Promise<CallSession[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('call_sessions')
    .select('id,couple_id,caller_id,callee_id,call_type,room_name,status,started_at,answered_at,ended_at')
    .eq('couple_id', coupleId)
    .order('started_at', { ascending: false })
    .limit(limit);
  if (error) return [];
  return (data ?? []) as CallSession[];
}

export async function requestLiveKitToken(coupleId: string, callId: string): Promise<LiveKitTokenPayload> {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase.functions.invoke('livekit-token', {
    body: { couple_id: coupleId, room_type: 'call', call_id: callId },
  });
  if (error) throw error;
  if (!data?.url || !data?.token) {
    throw new Error('LiveKit credentials are not configured on the server yet.');
  }
  return data as LiveKitTokenPayload;
}
