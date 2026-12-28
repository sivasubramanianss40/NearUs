import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import * as Updates from 'expo-updates';
import { requireNativeModule } from 'expo';
import { isProtectMyLoveEnabledSync } from '@/services/protectMyLove';
import { supabase } from '@/services/supabase';

const NOTIFIED_BUILD_KEY = 'nearus.updates.notified_build_v1';

export type AppRelease = {
  id: string;
  platform: 'android' | 'ios';
  version_name: string;
  version_code: number;
  apk_url: string;
  release_notes: string | null;
  created_at: string;
};

export type UpdateCheckResult =
  | {
      status: 'update_available';
      installedVersion: string;
      installedBuild: number;
      release: AppRelease;
    }
  | {
      status: 'up_to_date';
      installedVersion: string;
      installedBuild: number;
      latestVersion: string | null;
      latestBuild: number | null;
    }
  | {
      status: 'unavailable';
      installedVersion: string;
      installedBuild: number;
      reason: string;
    };

type NativeVersionModule = {
  getAppVersionCode?: () => Promise<number>;
};

// Known runtimeVersion fingerprint -> EAS Android versionCode map for builds
// shipped before native `getAppVersionCode()` was added so already-installed
// builds (like 18) never trigger a false APK update prompt.
const KNOWN_RUNTIME_BUILDS: Record<string, number> = {
  b2ca13f1828d510f8554e35f176842c6fdad0266: 18,
  c48f58800e62d58a14327c4ebd3862e5b7259c68: 16,
  '6328aa39ff2e81ae78d862b697a163f3783c6176': 15,
  ea8525acd24a55b8c38896ff1bf8b7bb3f48efa4: 14,
  '6d8f1416526681d78a049c480d223add9db5f001': 13,
};

let nativeBuildCache: number | null = null;

function isExpoGo(): boolean {
  return Constants.appOwnership === 'expo';
}

function readSyncBuildCode(): number {
  if (nativeBuildCache && nativeBuildCache > 0) return nativeBuildCache;
  const rawNative = Constants.nativeBuildVersion;
  const parsedNative = rawNative ? Number.parseInt(rawNative, 10) : NaN;
  if (Number.isFinite(parsedNative) && parsedNative > 1) return parsedNative;
  const rt = Updates.isEnabled ? Updates.runtimeVersion : null;
  if (typeof rt === 'string' && KNOWN_RUNTIME_BUILDS[rt]) {
    return KNOWN_RUNTIME_BUILDS[rt];
  }
  const cfgCode = Constants.expoConfig?.android?.versionCode;
  if (typeof cfgCode === 'number' && cfgCode > 1) return cfgCode;
  return Number.isFinite(parsedNative) && parsedNative > 0 ? parsedNative : 0;
}

async function resolveTrueBuildCode(): Promise<number> {
  if (Platform.OS === 'android') {
    try {
      const mod = requireNativeModule<NativeVersionModule>('NearUsWidget');
      if (typeof mod?.getAppVersionCode === 'function') {
        const code = await mod.getAppVersionCode();
        if (typeof code === 'number' && code > 0) {
          nativeBuildCache = code;
          return code;
        }
      }
    } catch {
      // Older APK build without getAppVersionCode(); use sync fallbacks.
    }
  }
  const syncCode = readSyncBuildCode();
  if (syncCode > 0) nativeBuildCache = syncCode;
  return syncCode;
}

export function getInstalledAppInfo(): {
  version: string;
  buildCode: number;
  label: string;
} {
  const version = Constants.expoConfig?.version ?? '1.0.0';
  const buildCode = readSyncBuildCode();
  return {
    version,
    buildCode,
    label: buildCode > 0 ? `v${version} · build ${buildCode}` : `v${version}`,
  };
}

/**
 * Checks strictly against seeded APK builds in `public.app_releases` (Android).
 * - If a newer build (`version_code > installedBuild`) is seeded -> `update_available`
 * - If installed build is already >= latest seeded build (or none seeded) -> `up_to_date`
 * - Never triggers a false "Download & install" popup when versionCode cannot be determined.
 *
 * (JS-only OTA updates run automatically in the background via `app/_layout.tsx`.)
 */
export async function checkForAppUpdates(): Promise<UpdateCheckResult> {
  const version = Constants.expoConfig?.version ?? '1.0.0';
  const buildCode = await resolveTrueBuildCode();

  if (Platform.OS !== 'android') {
    return {
      status: 'up_to_date',
      installedVersion: version,
      installedBuild: buildCode,
      latestVersion: version,
      latestBuild: buildCode || null,
    };
  }

  if (isExpoGo()) {
    return {
      status: 'unavailable',
      installedVersion: version,
      installedBuild: buildCode,
      reason: 'Build update checks work inside your installed NearUs APK.',
    };
  }

  if (!supabase) {
    return {
      status: 'unavailable',
      installedVersion: version,
      installedBuild: buildCode,
      reason: 'Could not reach Supabase right now. Check your connection.',
    };
  }

  if (buildCode <= 0) {
    return {
      status: 'unavailable',
      installedVersion: version,
      installedBuild: 0,
      reason: 'Could not read the installed build number. Please try after installing the latest APK.',
    };
  }

  try {
    const { data, error } = await supabase
      .from('app_releases')
      .select('id,platform,version_name,version_code,apk_url,release_notes,created_at')
      .eq('platform', 'android')
      .order('version_code', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      if (/does not exist|schema cache|PGRST205/i.test(error.message)) {
        return {
          status: 'up_to_date',
          installedVersion: version,
          installedBuild: buildCode,
          latestVersion: null,
          latestBuild: null,
        };
      }
      return {
        status: 'unavailable',
        installedVersion: version,
        installedBuild: buildCode,
        reason: error.message,
      };
    }

    if (!data) {
      return {
        status: 'up_to_date',
        installedVersion: version,
        installedBuild: buildCode,
        latestVersion: null,
        latestBuild: null,
      };
    }

    const release = data as AppRelease;
    const validUrl = typeof release.apk_url === 'string' && release.apk_url.startsWith('https://');
    if (validUrl && typeof release.version_code === 'number' && release.version_code > buildCode) {
      return {
        status: 'update_available',
        installedVersion: version,
        installedBuild: buildCode,
        release,
      };
    }

    return {
      status: 'up_to_date',
      installedVersion: version,
      installedBuild: buildCode,
      latestVersion: release.version_name ?? null,
      latestBuild: typeof release.version_code === 'number' ? release.version_code : null,
    };
  } catch (err) {
    return {
      status: 'unavailable',
      installedVersion: version,
      installedBuild: buildCode,
      reason: err instanceof Error ? err.message : 'Could not check for updates.',
    };
  }
}

export async function markBuildUpdateNotified(versionCode: number): Promise<void> {
  if (!Number.isFinite(versionCode) || versionCode <= 0) return;
  try {
    const raw = await AsyncStorage.getItem(NOTIFIED_BUILD_KEY);
    const prev = raw ? Number.parseInt(raw, 10) : 0;
    if (!Number.isFinite(prev) || versionCode > prev) {
      await AsyncStorage.setItem(NOTIFIED_BUILD_KEY, String(versionCode));
    }
  } catch {
    // non-fatal
  }
}

/**
 * Checks `public.app_releases` and posts a single local "Update available"
 * notification per newly seeded build (respects Protect my love masking).
 */
export async function notifyIfNewBuildAvailable(): Promise<boolean> {
  const res = await checkForAppUpdates();
  if (res.status !== 'update_available') return false;

  const { release } = res;
  const raw = await AsyncStorage.getItem(NOTIFIED_BUILD_KEY).catch(() => null);
  const lastNotified = raw ? Number.parseInt(raw, 10) : 0;
  if (Number.isFinite(lastNotified) && lastNotified >= release.version_code) {
    return false;
  }

  await markBuildUpdateNotified(release.version_code);
  const discreet = isProtectMyLoveEnabledSync();
  const note = release.release_notes?.trim() ? ` ${release.release_notes.trim().slice(0, 140)}` : '';
  await Notifications.scheduleNotificationAsync({
    content: discreet
      ? {
          title: 'NearUs',
          body: 'You got a notification from NearUs',
          sound: false,
          data: { kind: 'discreet' },
        }
      : {
          title: 'Update available',
          body: `NearUs v${release.version_name} (build ${release.version_code}) is ready to install.${note}`,
          sound: false,
          data: {
            kind: 'app_update',
            version_code: String(release.version_code),
            version_name: release.version_name,
            apk_url: release.apk_url,
          },
        },
    trigger: Platform.OS === 'android' ? { channelId: 'silent' } : null,
  }).catch(() => undefined);
  return true;
}
