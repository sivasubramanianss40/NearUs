import type { Href } from 'expo-router';
import { supabase } from '@/services/supabase';
import { dispatchCallNotification } from '@/services/notifications';
import { logSecurityEvent } from '@/services/security';

/** Builds a typed Expo Router Href for /call/[id] even before .expo/types regenerates. */
export function callHref(id: string, facing?: 'front' | 'back'): Href {
  return {
    pathname: '/call/[id]',
    params: facing ? { id, facing } : { id },
  } as unknown as Href;
}

export type CallType = 'audio' | 'video' | 'camera_front' | 'camera_back' | 'audio_listen';
export type CallStatus = 'ringing' | 'active' | 'declined' | 'missed' | 'ended';

export function isCameraViewType(type: CallType | null | undefined): boolean {
  return type === 'camera_front' || type === 'camera_back';
}

export function isAudioListenType(type: CallType | null | undefined): boolean {
  return type === 'audio_listen';
}

export function isOneWayCheckinType(type: CallType | null | undefined): boolean {
  return isCameraViewType(type) || isAudioListenType(type);
}

export function cameraFacingForType(type: CallType | null | undefined): 'front' | 'back' {
  return type === 'camera_back' ? 'back' : 'front';
}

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
const deliveryListeners = new Map<string, Set<(status: CallDeliveryStatus) => void>>();

function emitDeliveryStatus(callId: string, status: CallDeliveryStatus) {
  callDeliveryMap.set(callId, status);
  const subs = deliveryListeners.get(callId);
  if (subs) {
    subs.forEach((cb) => cb(status));
  }
}

export function subscribeCallDeliveryStatus(
  callId: string,
  cb: (status: CallDeliveryStatus) => void,
): () => void {
  const existing = callDeliveryMap.get(callId);
  if (existing) cb(existing);
  let set = deliveryListeners.get(callId);
  if (!set) {
    set = new Set();
    deliveryListeners.set(callId, set);
  }
  set.add(cb);
  return () => {
    set?.delete(cb);
    if (set && set.size === 0) deliveryListeners.delete(callId);
  };
}

export function getCallDeliveryStatus(callId: string): CallDeliveryStatus | null {
  return callDeliveryMap.get(callId) ?? null;
}

export async function retryCallNotification(callId: string): Promise<CallDeliveryStatus> {
  emitDeliveryStatus(callId, { state: 'sending' });
  try {
    const res = await dispatchCallNotification(callId);
    const sent = res?.sent ?? 0;
    const status: CallDeliveryStatus = sent > 0
      ? { state: 'sent', sent }
      : res?.suppressed
        ? { state: 'suppressed', sent: 0, suppressed: res.suppressed }
        : { state: 'failed', sent: 0, error: 'Push delivery was not confirmed.' };
    emitDeliveryStatus(callId, status);
    return status;
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Could not reach notification service.';
    const status: CallDeliveryStatus = { state: 'failed', sent: 0, error: msg };
    emitDeliveryStatus(callId, status);
    return status;
  }
}

function toCallError(err: unknown, fallback: string): Error {
  if (err instanceof Error && err.message) return err;
  if (err && typeof err === 'object' && 'message' in err) {
    const msg = String((err as { message?: unknown }).message ?? '').trim();
    if (msg) return new Error(msg);
  }
  return new Error(fallback);
}

export async function startCall(type: CallType): Promise<string> {
  if (!supabase) throw new Error('Supabase is not configured.');
  let { data: callId, error } = await supabase.rpc('start_call', { kind: type });

  // If a previous crashed/abandoned call row is stuck as ringing/active, clear it once and retry cleanly.
  if (error && /already in progress/i.test(error.message ?? '')) {
    try {
      const { data: stuck } = await supabase
        .from('call_sessions')
        .select('id,status')
        .in('status', ['ringing', 'active'])
        .order('started_at', { ascending: false })
        .limit(5);
      if (stuck && stuck.length > 0) {
        await Promise.allSettled(
          stuck.map((row) => supabase!.rpc('end_call', { target_call_id: row.id })),
        );
        const retry = await supabase.rpc('start_call', { kind: type });
        callId = retry.data;
        error = retry.error;
      }
    } catch {
      // Fall through to surface the real error message.
    }
  }

  if (error) throw toCallError(error, 'Could not start call.');
  if (typeof callId !== 'string') throw new Error('The server did not return a call ID.');
  emitDeliveryStatus(callId, { state: 'sending' });
  // Fire push dispatch & security audit log in background so the call screen opens INSTANTLY.
  void retryCallNotification(callId);
  void logSecurityEvent('call_started', { call_type: type }).catch(() => undefined);
  return callId;
}

export async function answerCall(callId: string) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { error } = await supabase.rpc('answer_call', { target_call_id: callId });
  if (error) throw toCallError(error, 'Could not answer call.');
}

export async function declineCall(callId: string) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { error } = await supabase.rpc('decline_call', { target_call_id: callId });
  if (error) throw toCallError(error, 'Could not decline call.');
}

export async function endCall(callId: string) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { error } = await supabase.rpc('end_call', { target_call_id: callId });
  if (error) throw toCallError(error, 'Could not end call.');
}

export async function loadCall(callId: string): Promise<CallSession | null> {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase
    .from('call_sessions')
    .select('id,couple_id,caller_id,callee_id,call_type,room_name,status,started_at,answered_at,ended_at')
    .eq('id', callId)
    .maybeSingle();
  if (error) throw toCallError(error, 'Could not load call.');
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
