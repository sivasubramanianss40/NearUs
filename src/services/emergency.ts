import { supabase } from '@/services/supabase';

export type EmergencySession = { id: string; activated_by: string; status: 'active' | 'cancelled' | 'resolved'; activation_level: 'sos' | 'check_in'; started_at: string; acknowledged_at: string | null; acknowledged_by: string | null; ended_at: string | null };

export async function loadActiveEmergencies() {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase.from('emergency_sessions').select('id,activated_by,status,activation_level,started_at,acknowledged_at,acknowledged_by,ended_at').eq('status', 'active').order('started_at', { ascending: false });
  if (error) throw error;
  return (data ?? []) as EmergencySession[];
}

export async function startEmergency(level: 'sos' | 'check_in') {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data: sessionId, error } = await supabase.rpc('start_emergency', { activation: level });
  if (error) throw error;
  if (typeof sessionId !== 'string') throw new Error('The server did not return an emergency session ID.');
  const { data: event, error: eventError } = await supabase.from('emergency_events').select('id').eq('session_id', sessionId).eq('event_type', 'activated').order('created_at', { ascending: false }).limit(1).single();
  return { sessionId, eventId: eventError ? null : event.id as string };
}

export async function acknowledgeEmergency(sessionId: string) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { error } = await supabase.rpc('acknowledge_emergency', { session_id: sessionId });
  if (error) throw error;
}

export async function endEmergency(sessionId: string, outcome: 'cancelled' | 'resolved' | 'safe_arrival') {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { error } = await supabase.rpc('end_emergency', { session_id: sessionId, outcome });
  if (error) throw error;
}
