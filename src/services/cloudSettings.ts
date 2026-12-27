import { supabase } from '@/services/supabase';

export type CloudAppSettings = {
  quick_bar_enabled: boolean;
  shake_sos_enabled: boolean;
  keep_screen_on: boolean;
  widget_details: boolean;
};

let tableAvailable: boolean | null = null;

function isMissingTable(error: unknown): boolean {
  const msg = error && typeof error === 'object' && 'message' in error
    ? String((error as { message: unknown }).message)
    : '';
  return /does not exist|schema cache|PGRST205/i.test(msg);
}

export async function loadCloudAppSettings(userId: string): Promise<Partial<CloudAppSettings> | null> {
  if (!supabase || tableAvailable === false) return null;
  try {
    const { data, error } = await supabase
      .from('user_app_settings')
      .select('quick_bar_enabled,shake_sos_enabled,keep_screen_on,widget_details')
      .eq('user_id', userId)
      .maybeSingle();
    if (error) {
      if (isMissingTable(error)) tableAvailable = false;
      return null;
    }
    tableAvailable = true;
    return data as CloudAppSettings | null;
  } catch {
    return null;
  }
}

export async function saveCloudAppSettings(userId: string, patch: Partial<CloudAppSettings>): Promise<void> {
  if (!supabase || tableAvailable === false) return;
  try {
    const { error } = await supabase
      .from('user_app_settings')
      .upsert(
        { user_id: userId, ...patch, updated_at: new Date().toISOString() },
        { onConflict: 'user_id' },
      );
    if (error && isMissingTable(error)) {
      tableAvailable = false;
    }
  } catch {
    // Non-fatal: local setting still applies immediately.
  }
}
