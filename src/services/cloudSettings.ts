import { supabase } from '@/services/supabase';

export type CloudAppSettings = {
  quick_bar_enabled: boolean;
  shake_sos_enabled: boolean;
  keep_screen_on: boolean;
  widget_details: boolean;
  discreet_notifications?: boolean;
};

let tableAvailable: boolean | null = null;
let discreetColumnAvailable: boolean | null = null;

function isMissingTable(error: unknown): boolean {
  const msg = error && typeof error === 'object' && 'message' in error
    ? String((error as { message: unknown }).message)
    : '';
  return /does not exist|schema cache|PGRST205/i.test(msg);
}

function isMissingColumn(error: unknown): boolean {
  const msg = error && typeof error === 'object' && 'message' in error
    ? String((error as { message: unknown }).message)
    : '';
  return /discreet_notifications/i.test(msg) && /column|schema cache/i.test(msg);
}

export async function loadCloudAppSettings(userId: string): Promise<Partial<CloudAppSettings> | null> {
  if (!supabase || tableAvailable === false) return null;
  try {
    const selectCols = discreetColumnAvailable === false
      ? 'quick_bar_enabled,shake_sos_enabled,keep_screen_on,widget_details'
      : 'quick_bar_enabled,shake_sos_enabled,keep_screen_on,widget_details,discreet_notifications';
    const { data, error } = await supabase
      .from('user_app_settings')
      .select(selectCols)
      .eq('user_id', userId)
      .maybeSingle();
    if (error) {
      if (isMissingColumn(error)) {
        discreetColumnAvailable = false;
        const retry = await supabase
          .from('user_app_settings')
          .select('quick_bar_enabled,shake_sos_enabled,keep_screen_on,widget_details')
          .eq('user_id', userId)
          .maybeSingle();
        if (retry.error) {
          if (isMissingTable(retry.error)) tableAvailable = false;
          return null;
        }
        tableAvailable = true;
        return retry.data as Partial<CloudAppSettings> | null;
      }
      if (isMissingTable(error)) tableAvailable = false;
      return null;
    }
    tableAvailable = true;
    if (discreetColumnAvailable === null) discreetColumnAvailable = true;
    return data as Partial<CloudAppSettings> | null;
  } catch {
    return null;
  }
}

export async function saveCloudAppSettings(userId: string, patch: Partial<CloudAppSettings>): Promise<void> {
  if (!supabase || tableAvailable === false) return;
  try {
    const payload: Partial<CloudAppSettings> = { ...patch };
    if (discreetColumnAvailable === false && 'discreet_notifications' in payload) {
      delete payload.discreet_notifications;
    }
    if (Object.keys(payload).length === 0) return;
    const { error } = await supabase
      .from('user_app_settings')
      .upsert(
        { user_id: userId, ...payload, updated_at: new Date().toISOString() },
        { onConflict: 'user_id' },
      );
    if (error) {
      if (isMissingColumn(error)) {
        discreetColumnAvailable = false;
        delete payload.discreet_notifications;
        if (Object.keys(payload).length > 0) {
          await supabase
            .from('user_app_settings')
            .upsert(
              { user_id: userId, ...payload, updated_at: new Date().toISOString() },
              { onConflict: 'user_id' },
            );
        }
      } else if (isMissingTable(error)) {
        tableAvailable = false;
      }
    }
  } catch {
    // Non-fatal: local setting still applies immediately.
  }
}
