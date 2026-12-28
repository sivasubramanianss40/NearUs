import { useCallback, useRef, useState } from 'react';
import { KeyboardAvoidingView, Linking, Modal, Platform, Pressable, Share, StyleSheet, Switch, Text, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as SecureStore from 'expo-secure-store';
import { Ionicons } from '@expo/vector-icons';
import { supabase } from '@/services/supabase';
import { colors, fontFamily } from '@/theme/tokens';
import { clearNearUsWidget, getWidgetDetailsEnabled, setWidgetDetailsEnabled } from '@/services/widget';
import {
  defaultLiveCheckinPreferences,
  loadMyLiveCheckinPreferences,
  saveMyLiveCheckinPreferences,
  type LiveCheckinPreferences,
} from '@/services/liveCheckin';
import {
  clearLocalDeviceSession,
  getPushRegistrationStatus,
  registerPushDevice,
  sendLocalTestNotification,
  type PushStatus,
} from '@/services/notifications';
import {
  getQuickBarEnabled,
  hideQuickBarNotification,
  setQuickBarEnabled,
} from '@/services/quickBar';
import { getShakeSosEnabled, isBatteryUnrestricted, openVendorAutostartSettings, requestUnrestrictedBattery, setShakeSosEnabled } from '@/services/shakeSos';
import { getKeepScreenOnEnabled, setKeepScreenOnEnabled } from '@/services/keepAwake';
import {
  disableProtectMyLove,
  enableProtectMyLove,
  isProtectMyLoveEnabledSync,
  isValidProtectPin,
  loadProtectMyLoveState,
} from '@/services/protectMyLove';
import { checkForAppUpdates, getInstalledAppInfo } from '@/services/appUpdates';
import { loadCloudAppSettings, saveCloudAppSettings } from '@/services/cloudSettings';
import { EmergencySetupModal } from '@/components/EmergencySetupModal';
import { stopBackgroundLocationUpdates } from '@/services/backgroundLocation';
import {
  formatSecurityEvent,
  loadPairingHistory,
  loadSecurityEvents,
  logSecurityEvent,
  type PairingHistoryRow,
  type SecurityEvent,
} from '@/services/security';
import { successHaptic, tapHaptic } from '@/services/haptics';
import { findNextPriority, isValidPhoneNumber, isValidTime24h } from '@/utils/format';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  clearCoupleE2EEKey,
  generateCouplePassphrase,
  getCoupleE2EEKey,
  setCoupleE2EEPassphrase,
} from '@/services/e2ee';
import { loadPairing } from '@/services/pairing';
import { clearCachedAccount, readCachedAccount, resolveConnectedUser } from '@/services/sessionCache';

const SETTINGS_CACHE_KEY = (uid: string) => `nearus.cache.settings.${uid}`;

type SettingsSnapshot = {
  preferences: Preferences;
  livePrefs: LiveCheckinPreferences;
  contacts: Contact[];
  devices: Device[];
};
import {
  FocusInput,
  ModernRefreshScroll,
  ScalePressable,
  SettingsSkeleton,
  StatusPill,
} from '@/components/ui/UiBundle';
import { Alert } from '@/services/alert';

type Preferences = {
  heartbeat_enabled: boolean;
  emergency_enabled: boolean;
  quiet_hours_enabled: boolean;
  quiet_hours_start: string | null;
  quiet_hours_end: string | null;
  timezone: string;
};
type Contact = { id: string; contact_name: string; contact_phone: string; priority: number };
type Device = { id: string; device_label: string; last_seen_at: string; revoked_at: string | null };

const DEVICE_SESSION_ID = 'nearus.device-session-id';
const MAX_CONTACTS = 10;
const defaults: Preferences = {
  heartbeat_enabled: true,
  emergency_enabled: true,
  quiet_hours_enabled: false,
  quiet_hours_start: '22:00',
  quiet_hours_end: '07:00',
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
};

export default function SettingsScreen() {
  const insets = useSafeAreaInsets();
  const [userId, setUserId] = useState<string | null>(null);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [coupleId, setCoupleId] = useState<string | null>(null);
  const [currentDeviceId, setCurrentDeviceId] = useState<string | null>(null);
  const [preferences, setPreferences] = useState(defaults);
  const preferencesRef = useRef(defaults);
  const [livePrefs, setLivePrefs] = useState<LiveCheckinPreferences>(defaultLiveCheckinPreferences);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [devices, setDevices] = useState<Device[]>([]);
  const [securityLog, setSecurityLog] = useState<SecurityEvent[]>([]);
  const [pairingHistory, setPairingHistory] = useState<PairingHistoryRow[]>([]);
  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [showAddContact, setShowAddContact] = useState(false);
  const [showSecurityLog, setShowSecurityLog] = useState(false);
  const [showPairingHistory, setShowPairingHistory] = useState(false);
  const [showSosGuide, setShowSosGuide] = useState(false);
  const [e2eeActive, setE2eeActive] = useState(false);
  const [showE2EEModal, setShowE2EEModal] = useState(false);
  const [e2eePassphrase, setE2EEPassphrase] = useState('');
  const [e2eeBusy, setE2EEBusy] = useState(false);
  const [pushStatus, setPushStatus] = useState<PushStatus | null>(null);
  const [pushBusy, setPushBusy] = useState(false);
  const [quickBarOn, setQuickBarOn] = useState(false);
  const [quickBarBusy, setQuickBarBusy] = useState(false);
  const [shakeSosOn, setShakeSosOn] = useState(true);
  const [protectOn, setProtectOn] = useState(() => isProtectMyLoveEnabledSync());
  const [showProtectModal, setShowProtectModal] = useState(false);
  const [protectPin, setProtectPin] = useState('');
  const [protectPinConfirm, setProtectPinConfirm] = useState('');
  const [protectBusy, setProtectBusy] = useState(false);
  const [keepScreenOn, setKeepScreenOn] = useState(true);
  const [batteryUnrestricted, setBatteryUnrestricted] = useState<boolean | null>(null);
  const [updateBusy, setUpdateBusy] = useState(false);
  const [updateNote, setUpdateNote] = useState<string | null>(null);
  const [updateBadge, setUpdateBadge] = useState<'up_to_date' | 'available' | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [widgetDetails, setWidgetDetails] = useState(false);
  const [widgetBusy, setWidgetBusy] = useState(false);

  const applyPreferences = (next: Preferences) => {
    preferencesRef.current = next;
    setPreferences(next);
  };

  // Instant Frame-1 hydration from local cache so Settings opens immediately with zero flash
  useFocusEffect(useCallback(() => {
    let active = true;
    void (async () => {
      const cached = await readCachedAccount();
      if (!active || !cached) return;
      setUserId(cached.userId);
      setUserEmail(cached.email);
      if (cached.pairing?.id) {
        setCoupleId(cached.pairing.id);
        void getCoupleE2EEKey(cached.pairing.id)
          .then((k) => { if (active) setE2eeActive(Boolean(k)); })
          .catch(() => undefined);
      }
      try {
        const raw = await AsyncStorage.getItem(SETTINGS_CACHE_KEY(cached.userId));
        if (raw && active) {
          const snap = JSON.parse(raw) as Partial<SettingsSnapshot>;
          if (snap.preferences) applyPreferences({ ...defaults, ...snap.preferences });
          if (snap.livePrefs) setLivePrefs({ ...defaultLiveCheckinPreferences, ...snap.livePrefs });
          if (Array.isArray(snap.contacts)) setContacts(snap.contacts);
          if (Array.isArray(snap.devices)) setDevices(snap.devices.filter((d) => !d.revoked_at));
          if (active) setLoading(false);
        }
      } catch {
        // Ignore cache read error.
      }
    })();
    return () => { active = false; };
  }, []));

  const refresh = useCallback(async () => {
    if (!supabase) { setLoading(false); setRefreshing(false); return; }
    try {
      const [user, localSessionId] = await Promise.all([
        resolveConnectedUser(),
        SecureStore.getItemAsync(DEVICE_SESSION_ID).catch(() => null),
      ]);
      if (!user) return;
      setUserId(user.id);
      setUserEmail(user.email ?? null);
      setCurrentDeviceId(localSessionId);

      const [prefResult, contactResult, deviceResult, logRows, historyRows, loadedLivePrefs, pairRes, cloudSettings] = await Promise.all([
        supabase.from('notification_preferences').select('heartbeat_enabled,emergency_enabled,quiet_hours_enabled,quiet_hours_start,quiet_hours_end,timezone').eq('user_id', user.id).maybeSingle(),
        supabase.from('emergency_contacts').select('id,contact_name,contact_phone,priority').eq('user_id', user.id).order('priority'),
        supabase.from('device_sessions').select('id,device_label,last_seen_at,revoked_at').eq('user_id', user.id).is('revoked_at', null).order('last_seen_at', { ascending: false }),
        loadSecurityEvents(12).catch(() => [] as SecurityEvent[]),
        loadPairingHistory().catch(() => [] as PairingHistoryRow[]),
        loadMyLiveCheckinPreferences(user.id).catch(() => defaultLiveCheckinPreferences),
        loadPairing(user.id).catch(() => null),
        loadCloudAppSettings(user.id).catch(() => null),
      ]);
      if (cloudSettings) {
        if (typeof cloudSettings.keep_screen_on === 'boolean') {
          setKeepScreenOn(cloudSettings.keep_screen_on);
          void setKeepScreenOnEnabled(cloudSettings.keep_screen_on).catch(() => undefined);
        }
        if (typeof cloudSettings.shake_sos_enabled === 'boolean') {
          setShakeSosOn(cloudSettings.shake_sos_enabled);
          void setShakeSosEnabled(cloudSettings.shake_sos_enabled).catch(() => undefined);
        }
        if (typeof cloudSettings.widget_details === 'boolean') {
          setWidgetDetails(cloudSettings.widget_details);
          void setWidgetDetailsEnabled(cloudSettings.widget_details).catch(() => undefined);
        }
        if (typeof cloudSettings.quick_bar_enabled === 'boolean') {
          setQuickBarOn(cloudSettings.quick_bar_enabled);
          void setQuickBarEnabled(cloudSettings.quick_bar_enabled).catch(() => undefined);
        }
      } else {
        // Seed cloud backup once with this device's current toggles so future reinstalls restore them.
        const [curQuick, curShake, curAwake, curWidget] = await Promise.all([
          getQuickBarEnabled().catch(() => false),
          getShakeSosEnabled().catch(() => true),
          getKeepScreenOnEnabled().catch(() => true),
          getWidgetDetailsEnabled().catch(() => false),
        ]);
        void saveCloudAppSettings(user.id, {
          quick_bar_enabled: curQuick,
          shake_sos_enabled: curShake,
          keep_screen_on: curAwake,
          widget_details: curWidget,
        });
      }
      if (pairRes?.pairing?.id) {
        setCoupleId(pairRes.pairing.id);
        const existingKey = await getCoupleE2EEKey(pairRes.pairing.id).catch(() => null);
        setE2eeActive(Boolean(existingKey));
      }
      if (prefResult.error) throw prefResult.error;
      if (contactResult.error) throw contactResult.error;
      if (deviceResult.error) throw deviceResult.error;
      const loadedPrefs: Preferences = prefResult.data
        ? {
            ...defaults,
            ...prefResult.data,
            quiet_hours_start: prefResult.data.quiet_hours_start?.slice(0, 5) ?? '22:00',
            quiet_hours_end: prefResult.data.quiet_hours_end?.slice(0, 5) ?? '07:00',
          }
        : defaults;
      applyPreferences(loadedPrefs);
      setLivePrefs(loadedLivePrefs);
      setContacts((contactResult.data ?? []) as Contact[]);
      setDevices((deviceResult.data ?? []) as Device[]);
      setSecurityLog(logRows);
      setPairingHistory(historyRows);
      const snapshot: SettingsSnapshot = {
        preferences: loadedPrefs,
        livePrefs: loadedLivePrefs,
        contacts: (contactResult.data ?? []) as Contact[],
        devices: (deviceResult.data ?? []) as Device[],
      };
      void AsyncStorage.setItem(SETTINGS_CACHE_KEY(user.id), JSON.stringify(snapshot)).catch(() => undefined);
    } catch (error) {
      Alert.alert('Could not load settings', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { void refresh(); }, [refresh]));
  useFocusEffect(useCallback(() => {
    let active = true;
    void getWidgetDetailsEnabled().then((value) => { if (active) setWidgetDetails(value); }).catch(() => undefined);
    void getQuickBarEnabled().then((value) => { if (active) setQuickBarOn(value); }).catch(() => undefined);
    void getShakeSosEnabled().then((value) => { if (active) setShakeSosOn(value); }).catch(() => undefined);
    void loadProtectMyLoveState().then((value) => { if (active) setProtectOn(value); }).catch(() => undefined);
    void getKeepScreenOnEnabled().then((value) => { if (active) setKeepScreenOn(value); }).catch(() => undefined);
    void isBatteryUnrestricted().then((value) => { if (active) setBatteryUnrestricted(value); }).catch(() => undefined);
    void getPushRegistrationStatus().then((status) => { if (active) setPushStatus(status); }).catch(() => undefined);
    // Quietly refresh the UP TO DATE / UPDATE badge from seeded DB builds on open.
    void checkForAppUpdates()
      .then((res) => {
        if (!active) return;
        if (res.status === 'update_available') {
          setUpdateBadge('available');
          setUpdateNote(`New build v${res.release.version_name} · build ${res.release.version_code}`);
        } else if (res.status === 'up_to_date') {
          setUpdateBadge('up_to_date');
          setUpdateNote(
            res.installedBuild > 0
              ? `Up to date · v${res.installedVersion} · build ${res.installedBuild}`
              : `Up to date · v${res.installedVersion}`,
          );
        }
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, []));

  async function handleEnableOrTestPush() {
    if (pushBusy) return;
    tapHaptic();
    setPushBusy(true);
    try {
      const ok = await registerPushDevice();
      const status = await getPushRegistrationStatus();
      setPushStatus(status);
      if (ok && status.ready) {
        successHaptic();
        Alert.alert(
          'Push notifications active',
          'This device is registered. Send a quick test notification now to verify sound and actions?',
          [
            { text: 'Not now', style: 'cancel' },
            {
              text: 'Test moment',
              onPress: () => { void sendLocalTestNotification('moment'); },
            },
            {
              text: 'Test SOS',
              onPress: () => { void sendLocalTestNotification('emergency'); },
            },
          ],
        );
      } else {
        Alert.alert('Push not enabled', status.reason ?? 'Allow notifications in Android Settings and try again.');
      }
    } catch (error) {
      let msg = 'Unknown push setup error.';
      if (error instanceof Error && error.message) {
        msg = error.message;
      } else if (error && typeof error === 'object') {
        const rec = error as { message?: unknown; code?: unknown; details?: unknown };
        msg = [rec.message, rec.code ? `(${rec.code})` : null, rec.details]
          .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
          .join(' ') || JSON.stringify(error);
      } else if (error != null) {
        msg = String(error);
      }
      setPushStatus({ ready: false, permissionGranted: false, registered: false, reason: msg });
      Alert.alert(
        'Push setup issue',
        /firebase|fcm|credentials|initialized/i.test(msg)
          ? `Firebase FCM V1 credentials are not linked or this build predates google-services.json.\n\nDetail: ${msg}`
          : /invalid device or push token/i.test(msg)
            ? `Supabase rejected the Expo push token format. Run migration 202612260003_reliability_fixes.sql in Supabase SQL Editor.\n\nDetail: ${msg}`
            : msg,
      );
    } finally {
      setPushBusy(false);
    }
  }

  async function toggleKeepScreenOn(enabled: boolean) {
    tapHaptic();
    setKeepScreenOn(enabled);
    await setKeepScreenOnEnabled(enabled);
    if (userId) void saveCloudAppSettings(userId, { keep_screen_on: enabled });
  }

  async function toggleShakeSos(enabled: boolean) {
    if (!enabled && protectOn) {
      tapHaptic();
      Alert.alert(
        'Shake Guard required',
        'Protect my love requires Shake to confirm SOS to stay active. To turn off Shake Guard, first unlock Protect my love from the Calculator using your secret number and =.',
      );
      return;
    }
    tapHaptic();
    setShakeSosOn(enabled);
    await setShakeSosEnabled(enabled);
    if (userId) void saveCloudAppSettings(userId, { shake_sos_enabled: enabled });
  }

  function handleToggleProtectMyLove(enabled: boolean) {
    tapHaptic();
    if (!enabled) {
      void (async () => {
        setProtectBusy(true);
        try {
          await disableProtectMyLove(userId);
          setProtectOn(false);
          successHaptic();
        } catch (error) {
          Alert.alert('Could not turn off', error instanceof Error ? error.message : 'Please try again.');
        } finally {
          setProtectBusy(false);
        }
      })();
      return;
    }
    if (!shakeSosOn) {
      Alert.alert(
        'Turn on Emergency Shake first',
        'Protect my love can only be turned on while Shake to confirm SOS is enabled, so you can always trigger help quickly.',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Turn on Shake Guard',
            onPress: () => {
              void (async () => {
                setShakeSosOn(true);
                await setShakeSosEnabled(true);
                if (userId) void saveCloudAppSettings(userId, { shake_sos_enabled: true });
                setProtectPin('');
                setProtectPinConfirm('');
                setShowProtectModal(true);
              })();
            },
          },
        ],
      );
      return;
    }
    setProtectPin('');
    setProtectPinConfirm('');
    setShowProtectModal(true);
  }

  async function confirmEnableProtectMyLove() {
    if (protectBusy) return;
    if (!shakeSosOn) {
      setShowProtectModal(false);
      Alert.alert('Turn on Emergency Shake first', 'Enable Shake to confirm SOS before turning on Protect my love.');
      return;
    }
    const clean = protectPin.trim();
    const confirm = protectPinConfirm.trim();
    if (!isValidProtectPin(clean)) {
      Alert.alert('Enter a valid number', 'Use 4 to 12 digits (numbers only).');
      return;
    }
    if (clean !== confirm) {
      Alert.alert('Numbers do not match', 'Enter the exact same secret number in both boxes.');
      return;
    }
    setProtectBusy(true);
    try {
      await enableProtectMyLove(clean, userId);
      setProtectOn(true);
      setShowProtectModal(false);
      setProtectPin('');
      setProtectPinConfirm('');
      successHaptic();
    } catch (error) {
      Alert.alert('Could not turn on', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setProtectBusy(false);
    }
  }

  async function toggleQuickBar(enabled: boolean) {
    if (quickBarBusy) return;
    tapHaptic();
    const prev = quickBarOn;
    setQuickBarOn(enabled);
    setQuickBarBusy(true);
    try {
      const res = await setQuickBarEnabled(enabled);
      if (!res.ok) {
        setQuickBarOn(prev);
        Alert.alert('Quick bar unavailable', res.reason ?? 'Could not update the notification bar.');
      } else {
        successHaptic();
        if (userId) void saveCloudAppSettings(userId, { quick_bar_enabled: enabled });
      }
    } catch (error) {
      setQuickBarOn(prev);
      Alert.alert('Quick bar error', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setQuickBarBusy(false);
    }
  }

  async function changeWidgetDetails(enabled: boolean) {
    tapHaptic();
    const previous = widgetDetails;
    setWidgetDetails(enabled);
    setWidgetBusy(true);
    try {
      await setWidgetDetailsEnabled(enabled);
      if (userId) void saveCloudAppSettings(userId, { widget_details: enabled });
    }
    catch (error) {
      setWidgetDetails(previous);
      Alert.alert('Could not update widget', error instanceof Error ? error.message : 'Please try again.');
    } finally { setWidgetBusy(false); }
  }

  async function handleCheckUpdates() {
    if (updateBusy) return;
    tapHaptic();
    setUpdateBusy(true);
    setUpdateNote('Checking for new build…');
    try {
      const res = await checkForAppUpdates();
      if (res.status === 'update_available') {
        const apk = res.release;
        setUpdateBadge('available');
        setUpdateNote(`New build v${apk.version_name} · build ${apk.version_code}`);
        successHaptic();
        Alert.alert(
          `Update available · v${apk.version_name}`,
          `Installed: v${res.installedVersion} (build ${res.installedBuild})\nNew build: v${apk.version_name} (build ${apk.version_code})\n\n${apk.release_notes ? `${apk.release_notes}\n\n` : ''}Downloads the new APK and installs right over NearUs — keeping all your data, login, and settings intact.`,
          [
            { text: 'Later', style: 'cancel' },
            {
              text: 'Download & install',
              onPress: () => { void Linking.openURL(apk.apk_url); },
            },
          ],
        );
        return;
      }
      if (res.status === 'unavailable') {
        setUpdateBadge(null);
        setUpdateNote(res.reason);
        Alert.alert('Could not check for updates', res.reason);
        return;
      }
      const label = res.installedBuild > 0
        ? `v${res.installedVersion} · build ${res.installedBuild}`
        : `v${res.installedVersion}`;
      setUpdateBadge('up_to_date');
      setUpdateNote(`Up to date · ${label}`);
      successHaptic();
      Alert.alert(
        'Already up to date',
        res.latestBuild
          ? `You already have the latest build installed (${label}).`
          : `No newer build is published yet. You are on ${label}.`,
      );
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Could not check for updates.';
      setUpdateBadge(null);
      setUpdateNote(msg);
      Alert.alert('Could not check for updates', msg);
    } finally {
      setUpdateBusy(false);
    }
  }

  async function savePreferences(next: Preferences) {
    tapHaptic();
    const previous = preferencesRef.current;
    applyPreferences(next);
    if (!supabase) return;
    setBusy(true);
    try {
      const { error } = await supabase.rpc('upsert_notification_preferences', {
        heartbeat_on: next.heartbeat_enabled,
        emergency_on: next.emergency_enabled,
        quiet_enabled: next.quiet_hours_enabled,
        quiet_start: next.quiet_hours_enabled ? (next.quiet_hours_start ?? '22:00') : null,
        quiet_end: next.quiet_hours_enabled ? (next.quiet_hours_end ?? '07:00') : null,
        timezone_name: next.timezone,
      });
      if (error) throw error;
    } catch (error) {
      applyPreferences(previous);
      Alert.alert('Could not save preference', error instanceof Error ? error.message : 'Please try again.');
    } finally { setBusy(false); }
  }

  function commitQuietHours() {
    const current = preferencesRef.current;
    if (!isValidTime24h(current.quiet_hours_start) || !isValidTime24h(current.quiet_hours_end)) {
      Alert.alert('Check quiet hours', 'Enter both times in 24-hour HH:MM format, such as 22:00 and 07:00.');
      return;
    }
    void savePreferences({
      ...current,
      quiet_hours_start: current.quiet_hours_start!.trim(),
      quiet_hours_end: current.quiet_hours_end!.trim(),
    });
  }

  async function toggleLivePref(patch: Partial<LiveCheckinPreferences>) {
    if (!userId || busy) return;
    tapHaptic();
    const prev = livePrefs;
    const next = { ...livePrefs, ...patch };
    setLivePrefs(next);
    try {
      await saveMyLiveCheckinPreferences(userId, next);
    } catch (error) {
      setLivePrefs(prev);
      Alert.alert(
        'Could not save Live permission',
        error instanceof Error ? error.message : 'Check your connection and try again.',
      );
    }
  }

  async function addContact() {
    if (busy) return;
    const name = contactName.trim();
    const phone = contactPhone.trim();
    if (!name || name.length > 80) return Alert.alert('Check contact name', 'Enter a name between 1 and 80 characters.');
    if (!isValidPhoneNumber(phone)) return Alert.alert('Check phone number', 'Enter a valid phone number.');
    if (contacts.some((c) => c.contact_phone.replace(/\D/g, '') === phone.replace(/\D/g, ''))) {
      return Alert.alert('Already added', 'A trusted contact with that phone number is already saved.');
    }
    const priority = findNextPriority(contacts.map((c) => c.priority), MAX_CONTACTS);
    if (priority === null) return Alert.alert('Limit reached', `You can save up to ${MAX_CONTACTS} trusted contacts.`);
    if (!supabase || !userId) return;
    setBusy(true);
    try {
      const { error } = await supabase.from('emergency_contacts').insert({ user_id: userId, contact_name: name, contact_phone: phone, priority });
      if (error) throw error;
      successHaptic();
      setContactName('');
      setContactPhone('');
      setShowAddContact(false);
      await refresh();
    } catch (error) { Alert.alert('Could not save contact', error instanceof Error ? error.message : 'Please try again.'); }
    finally { setBusy(false); }
  }

  async function removeContact(contact: Contact) {
    if (!supabase) return;
    const { error } = await supabase.from('emergency_contacts').delete().eq('id', contact.id);
    if (error) Alert.alert('Could not remove contact', error.message);
    else setContacts((current) => current.filter((row) => row.id !== contact.id));
  }

  async function revokeDevice(device: Device) {
    if (!supabase) return;
    const { error } = await supabase.rpc('revoke_device', { device_session_id: device.id });
    if (error) Alert.alert('Could not revoke device', error.message);
    else {
      if (device.id === currentDeviceId) {
        await SecureStore.deleteItemAsync(DEVICE_SESSION_ID).catch(() => undefined);
        setCurrentDeviceId(null);
      }
      setDevices((current) => {
        const next = current.filter((row) => row.id !== device.id);
        if (userId) {
          void AsyncStorage.setItem(
            SETTINGS_CACHE_KEY(userId),
            JSON.stringify({
              preferences: preferencesRef.current,
              livePrefs,
              contacts,
              devices: next,
            } satisfies SettingsSnapshot),
          ).catch(() => undefined);
        }
        return next;
      });
      void logSecurityEvent('device_revoked', { label: device.device_label });
    }
  }

  function openE2EEModal() {
    tapHaptic();
    if (!coupleId) {
      Alert.alert('Pair first', 'Connect with your partner before setting up End-to-End Encryption.');
      return;
    }
    setE2EEPassphrase('');
    setShowE2EEModal(true);
  }

  async function saveE2EEKey() {
    if (!coupleId || e2eeBusy) return;
    const clean = e2eePassphrase.trim();
    if (clean.length < 6) {
      Alert.alert('Passphrase too short', 'Use at least 6 characters so your shared key stays strong.');
      return;
    }
    tapHaptic();
    setE2EEBusy(true);
    try {
      await setCoupleE2EEPassphrase(coupleId, clean);
      setE2eeActive(true);
      setE2EEPassphrase('');
      setShowE2EEModal(false);
      successHaptic();
      Alert.alert(
        'End-to-End Encryption active',
        'Your key is stored only in this phone’s secure hardware keystore. Enter the exact same passphrase on your partner’s phone so notes, captions, and LiveKit calls match.',
      );
    } catch (error) {
      Alert.alert('Could not save E2EE key', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setE2EEBusy(false);
    }
  }

  function confirmClearE2EEKey() {
    if (!coupleId || e2eeBusy) return;
    Alert.alert(
      'Remove E2EE key from this device?',
      'New notes, captions, and calls will not be encrypted from this phone. Previously encrypted messages stay locked until you enter the same passphrase again.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove key',
          style: 'destructive',
          onPress: async () => {
            setE2EEBusy(true);
            try {
              await clearCoupleE2EEKey(coupleId);
              setE2eeActive(false);
              setE2EEPassphrase('');
              setShowE2EEModal(false);
            } finally {
              setE2EEBusy(false);
            }
          },
        },
      ],
    );
  }

  function confirmDeleteAccount() {
    Alert.alert(
      'Delete your NearUs account?',
      'This permanently deletes your account, pairing, and shared couple memories from storage. This cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete account',
          style: 'destructive',
          onPress: async () => {
            if (!supabase) return;
            setBusy(true);
            try {
              const { data, error } = await supabase.functions.invoke('delete-account', { body: {} });
              if (error) throw error;
              await Promise.allSettled([
                stopBackgroundLocationUpdates(),
                clearNearUsWidget(),
                hideQuickBarNotification(),
                clearLocalDeviceSession(),
                clearCachedAccount(userId ?? undefined),
              ]);
              await supabase.auth.signOut({ scope: 'local' });
              if (data?.cleanup_pending) {
                Alert.alert('Account deleted', 'Your account is gone. Some private storage cleanup needs administrator follow-up.', [
                  { text: 'Continue', onPress: () => router.replace('/(auth)/sign-in') },
                ]);
              } else {
                router.replace('/(auth)/sign-in');
              }
            } catch (error) {
              setBusy(false);
              Alert.alert('Could not delete account', error instanceof Error ? error.message : 'Please try again.');
            }
          },
        },
      ],
    );
  }

  const activeDevices = devices.filter((d) => !d.revoked_at).length;

  return (
    <View style={styles.root}>
      <ModernRefreshScroll
        style={styles.screen}
        contentContainerStyle={[
          styles.content,
          {
            paddingTop: Math.max(insets.top + 12, 22),
            paddingBottom: Math.max(insets.bottom + 14, 24) + 86,
          },
        ]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        refreshing={refreshing}
        onRefresh={() => { setRefreshing(true); void refresh(); }}
      >
        {/* Minimal header */}
        <View style={styles.headerRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back"
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)'))}
            style={styles.backBtn}
          >
            <Ionicons name="chevron-back" size={20} color={colors.text} />
          </Pressable>
          <View style={styles.headerCopy}>
            <Text style={styles.title}>Settings</Text>
            <Text style={styles.subtitle} numberOfLines={1}>
              {userEmail ?? 'Privacy, alerts & account controls'}
            </Text>
          </View>
        </View>

        {loading ? (
          <SettingsSkeleton />
        ) : (
          <View style={styles.sections}>
            {/* NOTIFICATIONS */}
            <View style={styles.groupWrap}>
              <Text style={styles.groupLabel}>NOTIFICATIONS</Text>
              <View style={styles.groupCard}>
                <SettingToggleRow
                  icon="heart-outline"
                  title="Heartbeats & notes"
                  detail="Hugs, kisses, and quiet moments."
                  value={preferences.heartbeat_enabled}
                  disabled={busy}
                  onValueChange={(value) => void savePreferences({ ...preferencesRef.current, heartbeat_enabled: value })}
                />
                <SettingToggleRow
                  icon="shield-outline"
                  title="Emergency SOS alerts"
                  detail="High-priority alerts & urgent check-ins."
                  value={preferences.emergency_enabled}
                  disabled={busy}
                  onValueChange={(value) => void savePreferences({ ...preferencesRef.current, emergency_enabled: value })}
                />
                <SettingToggleRow
                  icon="moon-outline"
                  title="Quiet hours"
                  detail={`Mute moment pushes (${preferences.timezone}).`}
                  value={preferences.quiet_hours_enabled}
                  disabled={busy}
                  last={!preferences.quiet_hours_enabled && Platform.OS !== 'android'}
                  onValueChange={(value) => void savePreferences({
                    ...preferencesRef.current,
                    quiet_hours_enabled: value,
                    quiet_hours_start: preferencesRef.current.quiet_hours_start || '22:00',
                    quiet_hours_end: preferencesRef.current.quiet_hours_end || '07:00',
                  })}
                />

                {preferences.quiet_hours_enabled ? (
                  <View style={[styles.quietPanel, Platform.OS !== 'android' && styles.noBorder]}>
                    <View style={styles.timeRow}>
                      <FocusInput
                        containerStyle={styles.flex}
                        value={preferences.quiet_hours_start ?? ''}
                        onChangeText={(value) => applyPreferences({ ...preferencesRef.current, quiet_hours_start: value })}
                        onEndEditing={commitQuietHours}
                        placeholder="22:00"
                        accessibilityLabel="Quiet hours start"
                        keyboardType="numbers-and-punctuation"
                        maxLength={5}
                      />
                      <Text style={styles.timeSep}>to</Text>
                      <FocusInput
                        containerStyle={styles.flex}
                        value={preferences.quiet_hours_end ?? ''}
                        onChangeText={(value) => applyPreferences({ ...preferencesRef.current, quiet_hours_end: value })}
                        onEndEditing={commitQuietHours}
                        placeholder="07:00"
                        accessibilityLabel="Quiet hours end"
                        keyboardType="numbers-and-punctuation"
                        maxLength={5}
                      />
                    </View>
                    <ScalePressable
                      accessibilityRole="button"
                      disabled={busy}
                      onPress={commitQuietHours}
                      containerStyle={styles.fullWidth}
                      style={styles.secondaryBtn}
                    >
                      <Ionicons name="checkmark" size={16} color={colors.accent} />
                      <Text style={styles.secondaryBtnText}>Save quiet hours</Text>
                    </ScalePressable>
                    <Text style={styles.hint}>Emergency SOS alerts always bypass quiet hours.</Text>
                  </View>
                ) : null}

                <SettingToggleRow
                  icon="flash-outline"
                  title="Always-on notification bar"
                  detail="Pin Thinking of you, Track & SOS in your notification shade."
                  value={quickBarOn}
                  disabled={quickBarBusy}
                  onValueChange={(value) => void toggleQuickBar(value)}
                />

                {Platform.OS === 'android' ? (
                  <SettingToggleRow
                    icon="phone-portrait-outline"
                    title="Shake to confirm SOS"
                    detail="Works even when closed (quiet guard notification)."
                    value={shakeSosOn}
                    disabled={false}
                    onValueChange={(value) => void toggleShakeSos(value)}
                  />
                ) : null}

                {Platform.OS === 'android' && shakeSosOn ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      tapHaptic();
                      if (batteryUnrestricted === true) {
                        void openVendorAutostartSettings();
                      } else {
                        Alert.alert(
                          'Keep Shake Guard reliable',
                          'Allow Unrestricted battery and enable Autostart so your phone never pauses Shake-to-SOS when the screen is off.',
                          [
                            { text: 'Cancel', style: 'cancel' },
                            { text: 'Autostart', onPress: () => { void openVendorAutostartSettings(); } },
                            {
                              text: 'Allow unrestricted',
                              onPress: () => {
                                void requestUnrestrictedBattery().then(() => {
                                  setTimeout(() => {
                                    void isBatteryUnrestricted().then(setBatteryUnrestricted).catch(() => undefined);
                                  }, 800);
                                });
                              },
                            },
                          ],
                          { cancelable: true },
                        );
                      }
                    }}
                    style={styles.navRow}
                  >
                    <View style={[styles.iconBox, batteryUnrestricted === true && styles.iconBoxTeal]}>
                      <Ionicons
                        name={batteryUnrestricted === true ? 'battery-charging-outline' : 'battery-half-outline'}
                        size={17}
                        color={batteryUnrestricted === true ? colors.accent : '#F59E0B'}
                      />
                    </View>
                    <View style={styles.flex}>
                      <Text style={styles.rowTitle}>Keep Shake Guard active</Text>
                      <Text style={styles.rowSub}>
                        {batteryUnrestricted === true
                          ? 'Unrestricted battery on · tap for Autostart'
                          : 'Tap to allow unrestricted battery & Autostart'}
                      </Text>
                    </View>
                    {batteryUnrestricted === true ? (
                      <StatusPill label="READY" tone="accent" />
                    ) : null}
                    <Ionicons name="chevron-forward" size={16} color={colors.textSubtle} />
                  </Pressable>
                ) : null}

                {Platform.OS === 'android' ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => { tapHaptic(); setShowSosGuide(true); }}
                    style={styles.navRow}
                  >
                    <View style={styles.iconBox}>
                      <Ionicons name="volume-high-outline" size={17} color={colors.accent} />
                    </View>
                    <View style={styles.flex}>
                      <Text style={styles.rowTitle}>SOS sound & DND override</Text>
                      <Text style={styles.rowSub}>Manage alarm tone and bypass mute on Android.</Text>
                    </View>
                    <Ionicons name="chevron-forward" size={16} color={colors.textSubtle} />
                  </Pressable>
                ) : null}

                <Pressable
                  accessibilityRole="button"
                  disabled={pushBusy}
                  onPress={() => void handleEnableOrTestPush()}
                  style={[styles.navRow, styles.noBorder]}
                >
                  <View style={[styles.iconBox, pushStatus?.ready && styles.iconBoxTeal]}>
                    <Ionicons
                      name={pushStatus?.ready ? 'checkmark-circle-outline' : 'notifications-outline'}
                      size={17}
                      color={pushStatus?.ready ? colors.accent : '#FFB8B8'}
                    />
                  </View>
                  <View style={styles.flex}>
                    <Text style={styles.rowTitle}>
                      {pushBusy ? 'Checking push…' : pushStatus?.ready ? 'Push active · test sound' : 'Fix / enable push alerts'}
                    </Text>
                    <Text style={styles.rowSub} numberOfLines={2}>
                      {pushStatus?.ready
                        ? 'This device is registered. Tap to send a test alert.'
                        : (pushStatus?.reason ?? 'Tap to register this device & test sound.')}
                    </Text>
                  </View>
                  <Ionicons name="chevron-forward" size={16} color={colors.textSubtle} />
                </Pressable>
              </View>
            </View>

            {/* LIVE CHECK-IN PERMISSIONS */}
            <View style={styles.groupWrap}>
              <Text style={styles.groupLabel}>LIVE CHECK-IN</Text>
              <View style={styles.groupCard}>
                <SettingToggleRow
                  icon="videocam-outline"
                  title="Camera check-in"
                  detail="Mutual opt-in for front & back video check-ins."
                  value={livePrefs.live_camera_checkin_enabled}
                  disabled={busy}
                  onValueChange={(value) => void toggleLivePref({ live_camera_checkin_enabled: value })}
                />
                <SettingToggleRow
                  icon="mic-outline"
                  title="Audio check-in"
                  detail="Mutual opt-in for voice-only check-in requests."
                  value={livePrefs.live_audio_checkin_enabled}
                  disabled={busy}
                  onValueChange={(value) => void toggleLivePref({ live_audio_checkin_enabled: value })}
                />
                <SettingToggleRow
                  icon="volume-medium-outline"
                  title="Quick voice drop"
                  detail="Allow direct talk pings when enabled by both."
                  value={livePrefs.live_voice_drop_enabled}
                  disabled={busy}
                  last
                  onValueChange={(value) => void toggleLivePref({ live_voice_drop_enabled: value })}
                />
              </View>
              <Text style={styles.groupFootnote}>
                Both partners must opt in. Active check-ins always display a live indicator and notify your partner.
              </Text>
            </View>

            {/* TRUSTED CONTACTS */}
            <View style={styles.groupWrap}>
              <View style={styles.groupHeadRow}>
                <Text style={styles.groupLabel}>TRUSTED CONTACTS</Text>
                <Text style={styles.groupMeta}>{contacts.length} / {MAX_CONTACTS}</Text>
              </View>
              <View style={styles.groupCard}>
                {contacts.map((contact, idx) => {
                  const isLast = idx === contacts.length - 1 && contacts.length >= MAX_CONTACTS;
                  return (
                    <View key={contact.id} style={[styles.itemRow, isLast && styles.noBorder]}>
                      <View style={styles.iconBox}>
                        <Ionicons name="person-outline" size={16} color={colors.accent} />
                      </View>
                      <View style={styles.flex}>
                        <Text style={styles.rowTitle} numberOfLines={1}>{contact.contact_name}</Text>
                        <Text style={styles.rowSub} numberOfLines={1}>{contact.contact_phone}</Text>
                      </View>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Remove ${contact.contact_name}`}
                        onPress={() => Alert.alert('Remove contact?', contact.contact_name, [
                          { text: 'Cancel', style: 'cancel' },
                          { text: 'Remove', style: 'destructive', onPress: () => void removeContact(contact) },
                        ])}
                        style={styles.pillDanger}
                      >
                        <Text style={styles.pillDangerText}>Remove</Text>
                      </Pressable>
                    </View>
                  );
                })}

                {contacts.length < MAX_CONTACTS ? (
                  showAddContact ? (
                    <View style={[styles.addForm, styles.noBorder]}>
                      <FocusInput
                        value={contactName}
                        onChangeText={setContactName}
                        icon="person-add-outline"
                        maxLength={80}
                        placeholder="Contact name"
                        accessibilityLabel="Contact name"
                      />
                      <FocusInput
                        value={contactPhone}
                        onChangeText={setContactPhone}
                        icon="call-outline"
                        maxLength={40}
                        placeholder="Phone number"
                        accessibilityLabel="Contact phone number"
                        keyboardType="phone-pad"
                      />
                      <View style={styles.formActions}>
                        <ScalePressable
                          accessibilityRole="button"
                          onPress={() => { setShowAddContact(false); setContactName(''); setContactPhone(''); }}
                          containerStyle={styles.flex}
                          style={styles.cancelBtn}
                        >
                          <Text style={styles.cancelBtnText}>Cancel</Text>
                        </ScalePressable>
                        <ScalePressable
                          accessibilityRole="button"
                          disabled={busy}
                          onPress={() => void addContact()}
                          containerStyle={styles.flex}
                          style={styles.primaryBtn}
                        >
                          <Text style={styles.primaryBtnText}>Save contact</Text>
                        </ScalePressable>
                      </View>
                    </View>
                  ) : (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => { tapHaptic(); setShowAddContact(true); }}
                      style={[styles.navRow, styles.noBorder]}
                    >
                      <View style={[styles.iconBox, styles.iconBoxTeal]}>
                        <Ionicons name="add" size={18} color={colors.accent} />
                      </View>
                      <View style={styles.flex}>
                        <Text style={styles.rowTitleTeal}>Add trusted contact</Text>
                        <Text style={styles.rowSub}>One-tap Call & SMS shortcuts inside Emergency.</Text>
                      </View>
                    </Pressable>
                  )
                ) : null}
              </View>
            </View>

            {/* DEVICES & SECURITY */}
            <View style={styles.groupWrap}>
              <View style={styles.groupHeadRow}>
                <Text style={styles.groupLabel}>DEVICES & SECURITY</Text>
                <Text style={styles.groupMeta}>{activeDevices} active</Text>
              </View>
              <View style={styles.groupCard}>
                {devices.length ? devices.map((device) => (
                  <View key={device.id} style={styles.itemRow}>
                    <View style={styles.iconBox}>
                      <Ionicons
                        name="phone-portrait-outline"
                        size={16}
                        color={device.revoked_at ? colors.textSubtle : colors.accent}
                      />
                    </View>
                    <View style={styles.flex}>
                      <Text style={styles.rowTitle} numberOfLines={1}>
                        {device.device_label}{device.id === currentDeviceId ? ' · This device' : ''}
                      </Text>
                      <Text style={styles.rowSub} numberOfLines={1}>
                        {device.revoked_at ? 'Revoked' : `Active ${new Date(device.last_seen_at).toLocaleDateString()}`}
                      </Text>
                    </View>
                    {!device.revoked_at ? (
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => Alert.alert('Revoke device?', `${device.device_label} will stop receiving push notifications.`, [
                          { text: 'Cancel', style: 'cancel' },
                          { text: 'Revoke', style: 'destructive', onPress: () => void revokeDevice(device) },
                        ])}
                        style={styles.pillDanger}
                      >
                        <Text style={styles.pillDangerText}>Revoke</Text>
                      </Pressable>
                    ) : null}
                  </View>
                )) : (
                  <View style={styles.itemRow}>
                    <View style={styles.iconBox}>
                      <Ionicons name="phone-portrait-outline" size={16} color={colors.textSubtle} />
                    </View>
                    <View style={styles.flex}>
                      <Text style={styles.rowTitle}>No devices registered</Text>
                      <Text style={styles.rowSub}>Allow notifications after pairing to register this phone.</Text>
                    </View>
                  </View>
                )}

                {/* Collapsible security log */}
                <Pressable
                  accessibilityRole="button"
                  onPress={() => { tapHaptic(); setShowSecurityLog((v) => !v); }}
                  style={styles.navRow}
                >
                  <View style={styles.iconBox}>
                    <Ionicons name="time-outline" size={16} color={colors.textMuted} />
                  </View>
                  <View style={styles.flex}>
                    <Text style={styles.rowTitle}>Security history</Text>
                    <Text style={styles.rowSub}>{securityLog.length} recent events</Text>
                  </View>
                  <Ionicons name={showSecurityLog ? 'chevron-up' : 'chevron-down'} size={16} color={colors.textSubtle} />
                </Pressable>
                {showSecurityLog ? (
                  <View style={styles.collapseBody}>
                    {securityLog.length ? securityLog.map((event) => (
                      <View key={event.id} style={styles.miniRow}>
                        <Text style={styles.miniTitle}>{formatSecurityEvent(event)}</Text>
                        <Text style={styles.miniMeta}>
                          {event.device_label ? `${event.device_label} · ` : ''}{new Date(event.created_at).toLocaleString()}
                        </Text>
                      </View>
                    )) : <Text style={styles.miniMeta}>No security events recorded yet.</Text>}
                  </View>
                ) : null}

                {/* Collapsible pairing history */}
                <Pressable
                  accessibilityRole="button"
                  onPress={() => { tapHaptic(); setShowPairingHistory((v) => !v); }}
                  style={[styles.navRow, !showPairingHistory && styles.noBorder]}
                >
                  <View style={styles.iconBox}>
                    <Ionicons name="people-outline" size={16} color={colors.textMuted} />
                  </View>
                  <View style={styles.flex}>
                    <Text style={styles.rowTitle}>Pairing history</Text>
                    <Text style={styles.rowSub}>{pairingHistory.length} records</Text>
                  </View>
                  <Ionicons name={showPairingHistory ? 'chevron-up' : 'chevron-down'} size={16} color={colors.textSubtle} />
                </Pressable>
                {showPairingHistory ? (
                  <View style={[styles.collapseBody, styles.noBorder]}>
                    {pairingHistory.length ? pairingHistory.map((row) => (
                      <View key={row.id} style={styles.historyRow}>
                        <View style={styles.flex}>
                          <Text style={styles.miniTitle}>{row.status === 'active' ? 'Active pairing' : 'Ended pairing'}</Text>
                          <Text style={styles.miniMeta}>
                            {new Date(row.created_at).toLocaleDateString()}
                            {row.ended_at ? ` – ${new Date(row.ended_at).toLocaleDateString()}` : ''}
                          </Text>
                        </View>
                        <StatusPill label={row.status.toUpperCase()} tone={row.status === 'active' ? 'accent' : 'neutral'} />
                      </View>
                    )) : <Text style={styles.miniMeta}>No pairings yet.</Text>}
                  </View>
                ) : null}
              </View>
            </View>

            {/* PRIVACY & ACCOUNT */}
            <View style={styles.groupWrap}>
              <Text style={styles.groupLabel}>PRIVACY & ACCOUNT</Text>
              <View style={styles.groupCard}>
                <SettingToggleRow
                  icon="calculator-outline"
                  title="Protect my love"
                  detail={
                    protectOn
                      ? 'Active · stays hidden on exit until you turn this off here.'
                      : shakeSosOn
                        ? 'Hides NearUs as a calculator and masks non-emergency alerts.'
                        : 'Requires Shake to confirm SOS to be turned on first.'
                  }
                  value={protectOn}
                  disabled={protectBusy}
                  onValueChange={handleToggleProtectMyLove}
                />

                {Platform.OS === 'android' ? (
                  <SettingToggleRow
                    icon="sunny-outline"
                    title="Keep screen on"
                    detail="Prevent screen sleep or auto-lock while NearUs is open."
                    value={keepScreenOn}
                    disabled={false}
                    onValueChange={(value) => void toggleKeepScreenOn(value)}
                  />
                ) : null}

                {Platform.OS === 'android' ? (
                  <SettingToggleRow
                    icon="apps-outline"
                    title="Show details on widgets"
                    detail="Display partner name, distance & notes on home widgets."
                    value={widgetDetails}
                    disabled={widgetBusy}
                    onValueChange={(value) => void changeWidgetDetails(value)}
                  />
                ) : (
                  <View style={styles.itemRow}>
                    <View style={styles.iconBox}>
                      <Ionicons name="apps-outline" size={16} color={colors.textSubtle} />
                    </View>
                    <View style={styles.flex}>
                      <Text style={styles.rowTitle}>Home-screen widgets</Text>
                      <Text style={styles.rowSub}>Native Glance widgets are available on Android.</Text>
                    </View>
                  </View>
                )}

                <Pressable
                  accessibilityRole="button"
                  onPress={openE2EEModal}
                  style={styles.navRow}
                >
                  <View style={[styles.iconBox, e2eeActive && styles.iconBoxTeal]}>
                    <Ionicons
                      name={e2eeActive ? 'lock-closed' : 'lock-open-outline'}
                      size={16}
                      color={e2eeActive ? colors.accent : colors.textSubtle}
                    />
                  </View>
                  <View style={styles.flex}>
                    <Text style={styles.rowTitle}>End-to-End Encryption</Text>
                    <Text style={styles.rowSub}>
                      {e2eeActive
                        ? 'Active · notes, captions & HD calls encrypted'
                        : 'Off · tap to set a shared pair key'}
                    </Text>
                  </View>
                  <StatusPill
                    label={e2eeActive ? 'ON' : 'OFF'}
                    tone={e2eeActive ? 'accent' : 'neutral'}
                  />
                  <Ionicons name="chevron-forward" size={16} color={colors.textSubtle} />
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  disabled={updateBusy}
                  onPress={() => void handleCheckUpdates()}
                  style={styles.navRow}
                >
                  <View style={[styles.iconBox, styles.iconBoxTeal]}>
                    <Ionicons
                      name={updateBusy ? 'sync-outline' : 'cloud-download-outline'}
                      size={16}
                      color={colors.accent}
                    />
                  </View>
                  <View style={styles.flex}>
                    <Text style={styles.rowTitle}>
                      {updateBusy ? 'Checking for updates…' : 'Check for updates'}
                    </Text>
                    <Text style={styles.rowSub} numberOfLines={1}>
                      {updateNote ?? getInstalledAppInfo().label}
                    </Text>
                  </View>
                  {updateBadge ? (
                    <StatusPill
                      label={updateBadge === 'available' ? 'UPDATE' : 'UP TO DATE'}
                      tone="accent"
                    />
                  ) : null}
                  <Ionicons name="chevron-forward" size={16} color={colors.textSubtle} />
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={confirmDeleteAccount}
                  style={[styles.navRow, styles.noBorder]}
                >
                  <View style={[styles.iconBox, styles.iconBoxDanger]}>
                    <Ionicons name="trash-outline" size={16} color={colors.dangerText} />
                  </View>
                  <View style={styles.flex}>
                    <Text style={styles.rowTitleDanger}>Delete NearUs account</Text>
                    <Text style={styles.rowSub}>Permanently remove profile, pairing & memories.</Text>
                  </View>
                  <Ionicons name="chevron-forward" size={16} color={colors.dangerText} />
                </Pressable>
              </View>
            </View>
          </View>
        )}
      </ModernRefreshScroll>
      <EmergencySetupModal visible={showSosGuide} onClose={() => setShowSosGuide(false)} />

      <Modal
        visible={showProtectModal}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => { if (!protectBusy) setShowProtectModal(false); }}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.modalBackdrop}
        >
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => { if (!protectBusy) setShowProtectModal(false); }}
          />
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <View style={[styles.iconBox, styles.iconBoxTeal]}>
                <Ionicons name="calculator-outline" size={17} color={colors.accent} />
              </View>
              <View style={styles.flex}>
                <Text style={styles.modalTitle}>Protect my love</Text>
                <Text style={styles.modalSub}>Calculator disguise & quiet alerts</Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close Protect my love setup"
                disabled={protectBusy}
                onPress={() => setShowProtectModal(false)}
                style={styles.modalCloseBtn}
              >
                <Ionicons name="close" size={18} color={colors.textMuted} />
              </Pressable>
            </View>

            <Text style={styles.modalBody}>
              Choose a secret number (4–12 digits). NearUs will show a normal Calculator every time you open or exit the app — enter this number and tap = to unlock it for that session. It stays protected until you turn this option off in Settings.{'\n\n'}
              Non-emergency notifications will only say “You got a notification from NearUs”. Emergency SOS and Shake Guard keep working normally.
            </Text>

            <View style={styles.e2eeInputGroup}>
              <Text style={styles.e2eeInputLabel}>SECRET NUMBER</Text>
              <FocusInput
                value={protectPin}
                onChangeText={(text) => setProtectPin(text.replace(/[^0-9]/g, '').slice(0, 12))}
                icon="keypad-outline"
                keyboardType="number-pad"
                maxLength={12}
                placeholder="e.g. 2580"
                accessibilityLabel="Secret calculator number"
              />
            </View>

            <View style={styles.e2eeInputGroup}>
              <Text style={styles.e2eeInputLabel}>CONFIRM NUMBER</Text>
              <FocusInput
                value={protectPinConfirm}
                onChangeText={(text) => setProtectPinConfirm(text.replace(/[^0-9]/g, '').slice(0, 12))}
                icon="checkmark-circle-outline"
                keyboardType="number-pad"
                maxLength={12}
                placeholder="Re-enter your number"
                accessibilityLabel="Confirm secret calculator number"
              />
            </View>

            <View style={styles.formActions}>
              <ScalePressable
                accessibilityRole="button"
                disabled={protectBusy}
                onPress={() => setShowProtectModal(false)}
                containerStyle={styles.flex}
                style={styles.cancelBtn}
              >
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </ScalePressable>
              <ScalePressable
                accessibilityRole="button"
                disabled={protectBusy}
                onPress={() => void confirmEnableProtectMyLove()}
                containerStyle={styles.flex}
                style={styles.primaryBtn}
              >
                <Text style={styles.primaryBtnText}>
                  {protectBusy ? 'Saving…' : 'Turn on & hide'}
                </Text>
              </ScalePressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <Modal
        visible={showE2EEModal}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => { if (!e2eeBusy) setShowE2EEModal(false); }}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.modalBackdrop}
        >
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => { if (!e2eeBusy) setShowE2EEModal(false); }}
          />
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <View style={[styles.iconBox, e2eeActive && styles.iconBoxTeal]}>
                <Ionicons
                  name={e2eeActive ? 'lock-closed' : 'lock-open-outline'}
                  size={17}
                  color={e2eeActive ? colors.accent : colors.textMuted}
                />
              </View>
              <View style={styles.flex}>
                <Text style={styles.modalTitle}>End-to-End Encryption</Text>
                <Text style={styles.modalSub}>
                  {e2eeActive ? 'Active on this device' : 'Stored only on your two phones'}
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close encryption setup"
                disabled={e2eeBusy}
                onPress={() => setShowE2EEModal(false)}
                style={styles.modalCloseBtn}
              >
                <Ionicons name="close" size={18} color={colors.textMuted} />
              </Pressable>
            </View>

            <Text style={styles.modalBody}>
              Enter the exact same secret passphrase on both phones. It stays in hardware storage and is never sent to Supabase or LiveKit — updating via Check for updates keeps it saved.
            </Text>

            <View style={styles.e2eeInputGroup}>
              <View style={styles.e2eeLabelRow}>
                <Text style={styles.e2eeInputLabel}>SHARED KEY</Text>
                <Pressable
                  accessibilityRole="button"
                  disabled={e2eeBusy}
                  onPress={() => {
                    tapHaptic();
                    setE2EEPassphrase(generateCouplePassphrase());
                  }}
                  hitSlop={8}
                  style={styles.generateBtn}
                >
                  <Text style={styles.generateText}>Generate random key</Text>
                </Pressable>
              </View>
              <FocusInput
                value={e2eePassphrase}
                onChangeText={setE2EEPassphrase}
                icon="key-outline"
                autoCapitalize="characters"
                autoCorrect={false}
                maxLength={64}
                placeholder="XXXX-XXXX-XXXX"
                accessibilityLabel="Shared E2EE passphrase"
              />
              {e2eePassphrase.trim().length >= 6 ? (
                <Pressable
                  accessibilityRole="button"
                  disabled={e2eeBusy}
                  onPress={() => {
                    tapHaptic();
                    void Share.share({ message: e2eePassphrase.trim() }).catch(() => undefined);
                  }}
                  hitSlop={6}
                  style={{ alignSelf: 'flex-end', paddingTop: 2 }}
                >
                  <Text style={styles.generateText}>Save / copy key backup</Text>
                </Pressable>
              ) : null}
            </View>

            <View style={styles.modalActions}>
              <ScalePressable
                accessibilityRole="button"
                disabled={e2eeBusy}
                onPress={() => setShowE2EEModal(false)}
                containerStyle={styles.flex}
                style={styles.cancelBtn}
              >
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </ScalePressable>
              <ScalePressable
                accessibilityRole="button"
                disabled={e2eeBusy}
                onPress={() => void saveE2EEKey()}
                containerStyle={styles.flex}
                style={styles.primaryBtn}
              >
                <Text style={styles.primaryBtnText}>
                  {e2eeBusy ? 'Deriving…' : e2eeActive ? 'Update key' : 'Enable E2EE'}
                </Text>
              </ScalePressable>
            </View>

            {e2eeActive ? (
              <Pressable
                accessibilityRole="button"
                disabled={e2eeBusy}
                onPress={confirmClearE2EEKey}
                style={styles.removeKeyBtn}
              >
                <Text style={styles.removeKeyText}>Remove key from this device</Text>
              </Pressable>
            ) : null}

            <Text style={styles.modalFootnote}>
              Protects custom notes, memory captions, and LiveKit voice/video frames. Photos, GPS, and push metadata remain protected by TLS and row-level security.
            </Text>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

function SettingToggleRow({
  icon,
  title,
  detail,
  value,
  disabled,
  last = false,
  onValueChange,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  detail: string;
  value: boolean;
  disabled: boolean;
  last?: boolean;
  onValueChange: (value: boolean) => void;
}) {
  return (
    <View style={[styles.itemRow, last && styles.noBorder]}>
      <View style={[styles.iconBox, value && styles.iconBoxTeal]}>
        <Ionicons name={icon} size={17} color={value ? colors.accent : colors.textSubtle} />
      </View>
      <View style={styles.flex}>
        <Text style={styles.rowTitle}>{title}</Text>
        <Text style={styles.rowSub}>{detail}</Text>
      </View>
      <Switch
        value={value}
        disabled={disabled}
        onValueChange={onValueChange}
        trackColor={{ false: '#1E2C29', true: '#135E58' }}
        thumbColor={value ? '#ECF4F1' : '#8BA09A'}
        ios_backgroundColor="#1E2C29"
        accessibilityLabel={title}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  screen: { flex: 1 },
  content: { paddingHorizontal: 20, gap: 20 },
  flex: { flex: 1 },
  fullWidth: { width: '100%', alignSelf: 'stretch' },

  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  backBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  headerCopy: { flex: 1, minWidth: 0 },
  title: {
    fontFamily: fontFamily.bold,
    color: colors.text,
    fontSize: 22,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  subtitle: {
    fontFamily: fontFamily.regular,
    color: colors.textSubtle,
    fontSize: 12.5,
    marginTop: 1,
  },

  sections: { gap: 22 },
  groupWrap: { gap: 8 },
  groupHeadRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 4,
  },
  groupLabel: {
    fontFamily: fontFamily.medium,
    color: colors.textSubtle,
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 1.1,
    paddingHorizontal: 4,
  },
  groupMeta: {
    fontFamily: fontFamily.medium,
    color: colors.textMuted,
    fontSize: 11.5,
  },
  groupFootnote: {
    fontFamily: fontFamily.regular,
    color: colors.textSubtle,
    fontSize: 12,
    lineHeight: 17,
    paddingHorizontal: 6,
  },
  groupCard: {
    backgroundColor: colors.surface,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },

  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 13,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255, 255, 255, 0.06)',
  },
  navRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 13,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255, 255, 255, 0.06)',
  },
  noBorder: { borderBottomWidth: 0 },

  iconBox: {
    width: 36,
    height: 36,
    borderRadius: 11,
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBoxTeal: {
    backgroundColor: 'rgba(45, 212, 191, 0.11)',
    borderColor: 'rgba(45, 212, 191, 0.25)',
  },
  iconBoxDanger: {
    backgroundColor: colors.dangerSurface,
    borderColor: colors.dangerBorder,
  },

  rowTitle: {
    fontFamily: fontFamily.medium,
    color: colors.text,
    fontSize: 14.5,
    fontWeight: '600',
  },
  rowTitleTeal: {
    fontFamily: fontFamily.medium,
    color: colors.accent,
    fontSize: 14.5,
    fontWeight: '600',
  },
  rowTitleDanger: {
    fontFamily: fontFamily.medium,
    color: colors.dangerText,
    fontSize: 14.5,
    fontWeight: '600',
  },
  rowSub: {
    fontFamily: fontFamily.regular,
    color: colors.textMuted,
    fontSize: 12.5,
    lineHeight: 17,
    marginTop: 1,
  },

  quietPanel: {
    paddingHorizontal: 14,
    paddingVertical: 14,
    gap: 10,
    backgroundColor: 'rgba(9, 16, 15, 0.45)',
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255, 255, 255, 0.06)',
  },
  timeRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  timeSep: { fontFamily: fontFamily.regular, color: colors.textMuted, fontSize: 13 },
  hint: { fontFamily: fontFamily.regular, color: colors.textSubtle, fontSize: 12 },

  addForm: {
    paddingHorizontal: 14,
    paddingVertical: 14,
    gap: 10,
    backgroundColor: 'rgba(9, 16, 15, 0.45)',
  },
  formActions: { flexDirection: 'row', gap: 10, marginTop: 2 },
  primaryBtn: {
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  primaryBtnText: {
    fontFamily: fontFamily.medium,
    color: '#061412',
    fontSize: 14,
    fontWeight: '600',
  },
  cancelBtn: {
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  cancelBtnText: {
    fontFamily: fontFamily.medium,
    color: colors.textMuted,
    fontSize: 14,
    fontWeight: '500',
  },
  secondaryBtn: {
    height: 42,
    borderRadius: 21,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.28)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    overflow: 'hidden',
  },
  secondaryBtnText: {
    fontFamily: fontFamily.medium,
    color: colors.accent,
    fontSize: 13.5,
    fontWeight: '600',
  },

  pillDanger: {
    height: 32,
    paddingHorizontal: 12,
    borderRadius: 16,
    backgroundColor: colors.dangerSurface,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  pillDangerText: {
    fontFamily: fontFamily.medium,
    color: colors.dangerText,
    fontSize: 12,
    fontWeight: '600',
  },

  collapseBody: {
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 10,
    backgroundColor: 'rgba(9, 16, 15, 0.42)',
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255, 255, 255, 0.06)',
  },
  miniRow: { gap: 1 },
  historyRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  miniTitle: { fontFamily: fontFamily.medium, color: colors.text, fontSize: 13, fontWeight: '500' },
  miniMeta: { fontFamily: fontFamily.regular, color: colors.textSubtle, fontSize: 11.5 },

  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(4, 8, 8, 0.78)',
    justifyContent: 'center',
    paddingHorizontal: 20,
  },
  modalCard: {
    backgroundColor: colors.surface,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 20,
    gap: 16,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  modalTitle: {
    fontFamily: fontFamily.bold,
    color: colors.text,
    fontSize: 17,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  modalSub: {
    fontFamily: fontFamily.regular,
    color: colors.textSubtle,
    fontSize: 12,
    marginTop: 1,
  },
  modalCloseBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalBody: {
    fontFamily: fontFamily.regular,
    color: colors.textMuted,
    fontSize: 13,
    lineHeight: 19,
  },
  modalActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 2,
  },
  e2eeInputGroup: {
    gap: 8,
  },
  e2eeLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
  },
  e2eeInputLabel: {
    fontFamily: fontFamily.medium,
    color: colors.textSubtle,
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 1,
  },
  generateBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: 'rgba(45, 212, 191, 0.24)',
    overflow: 'hidden',
  },
  generateText: {
    fontFamily: fontFamily.medium,
    color: colors.accent,
    fontSize: 12,
    fontWeight: '600',
    includeFontPadding: false,
  },
  removeKeyBtn: {
    alignSelf: 'center',
    paddingVertical: 6,
    paddingHorizontal: 10,
  },
  removeKeyText: {
    fontFamily: fontFamily.medium,
    color: colors.dangerText,
    fontSize: 12.5,
    fontWeight: '600',
  },
  modalFootnote: {
    fontFamily: fontFamily.regular,
    color: colors.textSubtle,
    fontSize: 11.5,
    lineHeight: 16,
    textAlign: 'center',
  },
});
