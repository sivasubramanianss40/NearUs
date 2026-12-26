import * as Device from 'expo-device';
import { Platform } from 'react-native';
import { supabase } from '@/services/supabase';

export type SecurityEventType =
  | 'sign_in'
  | 'paired'
  | 'unpaired'
  | 'location_changed'
  | 'background_location_changed'
  | 'emergency_started'
  | 'emergency_ended'
  | 'device_revoked'
  | 'avatar_updated'
  | 'call_started';

export type SecurityEvent = {
  id: string;
  event_type: SecurityEventType;
  device_label: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
};

export type PairingHistoryRow = {
  id: string;
  status: 'active' | 'ended';
  created_at: string;
  ended_at: string | null;
};

export async function logSecurityEvent(kind: SecurityEventType, details: Record<string, unknown> = {}) {
  if (!supabase) return;
  const label = (Device.modelName || `${Device.osName ?? Platform.OS} device`).slice(0, 80);
  await supabase.rpc('log_security_event', { kind, label, details }).then(
    () => undefined,
    () => undefined,
  );
}

export async function loadSecurityEvents(limit = 20): Promise<SecurityEvent[]> {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase
    .from('security_events')
    .select('id,event_type,device_label,metadata,created_at')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return (data ?? []) as SecurityEvent[];
}

export async function loadPairingHistory(): Promise<PairingHistoryRow[]> {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase.rpc('get_pairing_history');
  if (error) throw error;
  return (data ?? []) as PairingHistoryRow[];
}

export function formatSecurityEvent(event: SecurityEvent): string {
  const labels: Record<SecurityEventType, string> = {
    sign_in: 'Signed in',
    paired: 'Paired with a partner',
    unpaired: 'Ended pairing',
    location_changed: 'Updated location sharing',
    background_location_changed: 'Updated background location',
    emergency_started: 'Started emergency session',
    emergency_ended: 'Closed emergency session',
    device_revoked: 'Revoked push device',
    avatar_updated: 'Updated profile photo',
    call_started: 'Started a call',
  };
  return labels[event.event_type] ?? event.event_type;
}
