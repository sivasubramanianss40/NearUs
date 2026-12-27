import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Updates from 'expo-updates';
import { supabase } from '@/services/supabase';

export type AppRelease = {
  id: string;
  platform: 'android' | 'ios';
  version_name: string;
  version_code: number;
  apk_url: string;
  release_notes: string | null;
  created_at: string;
};

export type UpdateCheckResult = {
  installedVersion: string;
  installedBuild: number;
  latestApkVersion: string | null;
  latestApkBuild: number | null;
  otaId: string | null;
  apkUpdate: AppRelease | null;
  otaAvailable: boolean;
  otaChecked: boolean;
  apkChecked: boolean;
  error?: string;
};

export function getInstalledAppInfo(): {
  version: string;
  buildCode: number;
  otaId: string | null;
  label: string;
} {
  const version = Constants.expoConfig?.version ?? '1.0.0';
  const rawNativeBuild = Constants.nativeBuildVersion;
  const parsedNative = rawNativeBuild ? Number.parseInt(rawNativeBuild, 10) : NaN;
  const buildCode = Number.isFinite(parsedNative) && parsedNative > 0 ? parsedNative : 0;
  const otaId = Updates.isEnabled && Updates.updateId ? Updates.updateId.slice(0, 8) : null;
  const parts = [`v${version}`];
  if (buildCode > 0) parts.push(`build ${buildCode}`);
  if (otaId) parts.push(`ota ${otaId}`);
  return {
    version,
    buildCode,
    otaId,
    label: parts.join(' · '),
  };
}

/**
 * Checks BOTH:
 * 1. Latest rebuilt APK in `public.app_releases` (for native code updates)
 * 2. Latest published EAS OTA update (`expo-updates`) for instant JS updates
 */
export async function checkForAppUpdates(): Promise<UpdateCheckResult> {
  const info = getInstalledAppInfo();
  let apkUpdate: AppRelease | null = null;
  let latestApkVersion: string | null = null;
  let latestApkBuild: number | null = null;
  let apkChecked = false;
  let otaAvailable = false;
  let otaChecked = false;
  const errors: string[] = [];

  const apkTask = (async () => {
    if (!supabase || Platform.OS !== 'android') return;
    try {
      const { data, error } = await supabase
        .from('app_releases')
        .select('id,platform,version_name,version_code,apk_url,release_notes,created_at')
        .eq('platform', 'android')
        .order('version_code', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) {
        // Silently ignore if optional app_releases migration hasn't been run yet.
        if (!/does not exist|schema cache|PGRST205/i.test(error.message)) {
          errors.push(error.message);
        }
        return;
      }
      apkChecked = true;
      if (data && typeof data.version_code === 'number') {
        latestApkBuild = data.version_code;
        latestApkVersion = typeof data.version_name === 'string' ? data.version_name : null;
      }
      if (
        data &&
        typeof data.apk_url === 'string' &&
        data.apk_url.startsWith('https://') &&
        typeof data.version_code === 'number' &&
        data.version_code > info.buildCode
      ) {
        apkUpdate = data as AppRelease;
      }
    } catch (err) {
      errors.push(err instanceof Error ? err.message : 'Could not check APK releases.');
    }
  })();

  const otaTask = (async () => {
    if (!Updates.isEnabled) return;
    try {
      const res = await Updates.checkForUpdateAsync();
      otaChecked = true;
      otaAvailable = Boolean(res.isAvailable);
    } catch (err) {
      errors.push(err instanceof Error ? err.message : 'Could not check OTA updates.');
    }
  })();

  await Promise.all([apkTask, otaTask]);

  return {
    installedVersion: info.version,
    installedBuild: info.buildCode,
    latestApkVersion,
    latestApkBuild,
    otaId: info.otaId,
    apkUpdate,
    otaAvailable,
    otaChecked,
    apkChecked,
    ...(errors.length ? { error: errors[0] } : {}),
  };
}

export async function downloadAndReloadOta(): Promise<{ reloaded: boolean; message?: string }> {
  if (!Updates.isEnabled) {
    return { reloaded: false, message: 'OTA updates are not enabled in this environment (Expo Go).' };
  }
  const fetched = await Updates.fetchUpdateAsync();
  if (!fetched.isNew) {
    return { reloaded: false, message: 'Already on the latest update.' };
  }
  await Updates.reloadAsync();
  return { reloaded: true };
}
