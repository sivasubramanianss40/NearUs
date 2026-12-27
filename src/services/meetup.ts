import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import { supabase } from '@/services/supabase';

export type MeetupState = {
  lastMetAt: string | null;
  currentlyTogether: boolean;
  activeMeetupStartedAt: string | null;
  lastGapDays: number | null;
  meetCount: number;
};

export const defaultMeetupState: MeetupState = {
  lastMetAt: null,
  currentlyTogether: false,
  activeMeetupStartedAt: null,
  lastGapDays: null,
  meetCount: 0,
};

const STORAGE_KEY = (coupleId: string) => `nearus.meetup.${coupleId}`;
export const QR_ROTATE_SECONDS = 10;

function isMissingMeetupsTable(error: unknown): boolean {
  const msg = error && typeof error === 'object' && 'message' in error
    ? String((error as { message: unknown }).message)
    : '';
  return /does not exist|schema cache|Could not find the function|PGRST202|PGRST205/i.test(msg);
}

async function readLocal(coupleId: string): Promise<MeetupState> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY(coupleId));
    if (!raw) return defaultMeetupState;
    const parsed = JSON.parse(raw) as Partial<MeetupState>;
    return {
      lastMetAt: typeof parsed.lastMetAt === 'string' ? parsed.lastMetAt : null,
      currentlyTogether: Boolean(parsed.currentlyTogether),
      activeMeetupStartedAt: typeof parsed.activeMeetupStartedAt === 'string' ? parsed.activeMeetupStartedAt : null,
      lastGapDays: typeof parsed.lastGapDays === 'number' ? parsed.lastGapDays : null,
      meetCount: typeof parsed.meetCount === 'number' ? parsed.meetCount : 0,
    };
  } catch {
    return defaultMeetupState;
  }
}

async function writeLocal(coupleId: string, state: MeetupState): Promise<void> {
  try {
    await AsyncStorage.setItem(STORAGE_KEY(coupleId), JSON.stringify(state));
  } catch {
    // Best-effort local persistence.
  }
}

export async function loadMeetupState(coupleId: string): Promise<MeetupState> {
  const local = await readLocal(coupleId);
  if (!supabase) return local;

  try {
    const { data, error, count } = await supabase
      .from('meetups')
      .select('id,started_at,ended_at,gap_days', { count: 'exact' })
      .eq('couple_id', coupleId)
      .order('started_at', { ascending: false })
      .limit(1);

    if (error) {
      if (isMissingMeetupsTable(error)) return local;
      return local;
    }

    if (!data || data.length === 0) return local;
    const latest = data[0] as { started_at: string; ended_at: string | null; gap_days: number };
    const next: MeetupState = {
      currentlyTogether: latest.ended_at === null,
      activeMeetupStartedAt: latest.ended_at === null ? latest.started_at : null,
      lastMetAt: latest.ended_at ?? latest.started_at,
      lastGapDays: typeof latest.gap_days === 'number' ? latest.gap_days : local.lastGapDays,
      meetCount: typeof count === 'number' ? count : Math.max(local.meetCount, data.length),
    };
    await writeLocal(coupleId, next);
    return next;
  } catch {
    return local;
  }
}

export async function confirmMeetupNow(coupleId: string, prevGapDays: number): Promise<MeetupState> {
  const prev = await readLocal(coupleId);
  const nowIso = new Date().toISOString();
  const next: MeetupState = {
    lastMetAt: nowIso,
    currentlyTogether: true,
    activeMeetupStartedAt: nowIso,
    lastGapDays: Math.max(0, prevGapDays),
    meetCount: prev.meetCount + 1,
  };
  await writeLocal(coupleId, next);

  if (supabase) {
    const { error } = await supabase.rpc('confirm_meetup', { prev_gap_days: Math.max(0, prevGapDays) });
    if (error && !isMissingMeetupsTable(error)) {
      throw error;
    }
  }
  return next;
}

export async function endMeetupNow(coupleId: string): Promise<MeetupState> {
  const prev = await readLocal(coupleId);
  const nowIso = new Date().toISOString();
  const next: MeetupState = {
    ...prev,
    lastMetAt: nowIso,
    currentlyTogether: false,
    activeMeetupStartedAt: null,
  };
  await writeLocal(coupleId, next);

  if (supabase) {
    const { error } = await supabase.rpc('end_meetup');
    if (error && !isMissingMeetupsTable(error)) {
      throw error;
    }
  }
  return next;
}

export function getQrSlot(nowMs = Date.now()): number {
  return Math.floor(nowMs / (QR_ROTATE_SECONDS * 1000));
}

export function getSecondsUntilNextQr(nowMs = Date.now()): number {
  const periodMs = QR_ROTATE_SECONDS * 1000;
  const remainingMs = periodMs - (nowMs % periodMs);
  return Math.max(1, Math.ceil(remainingMs / 1000));
}

async function computeToken(coupleId: string, ownerId: string, slot: number): Promise<string> {
  const digest = await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    `nearus-meetup-v1:${coupleId}:${ownerId}:${slot}`,
  );
  return digest.slice(0, 12);
}

export async function buildMeetupQrPayload(coupleId: string, userId: string, nowMs = Date.now()): Promise<string> {
  const slot = getQrSlot(nowMs);
  const token = await computeToken(coupleId, userId, slot);
  return `nearus://meetup?c=${coupleId}&u=${userId}&s=${slot}&t=${token}`;
}

export type VerifyResult =
  | { ok: true }
  | { ok: false; reason: string };

export async function verifyMeetupQrPayload(
  raw: string,
  expectedCoupleId: string,
  expectedPartnerId: string,
  myUserId: string,
  nowMs = Date.now(),
): Promise<VerifyResult> {
  const trimmed = raw.trim();
  const match = trimmed.match(/^nearus:\/\/meetup\?(.+)$/i);
  if (!match) return { ok: false, reason: 'This is not a NearUs meet-up QR code.' };

  const params = new URLSearchParams(match[1]);
  const c = params.get('c') ?? '';
  const u = params.get('u') ?? '';
  const sStr = params.get('s') ?? '';
  const t = params.get('t') ?? '';
  const slot = Number(sStr);

  if (!c || !u || !t || !Number.isInteger(slot)) {
    return { ok: false, reason: 'This QR code is incomplete. Try scanning again.' };
  }
  if (c !== expectedCoupleId) {
    return { ok: false, reason: 'This QR code belongs to a different pairing.' };
  }
  if (u === myUserId) {
    return { ok: false, reason: 'Ask your partner to show their QR code on their phone.' };
  }
  if (u !== expectedPartnerId) {
    return { ok: false, reason: 'This QR code is not from your paired partner.' };
  }

  const currentSlot = getQrSlot(nowMs);
  // Accept current 10s slot or immediately previous slot (grace for slight clock drift).
  if (slot < currentSlot - 1 || slot > currentSlot + 1) {
    return { ok: false, reason: 'This QR code expired. Scan the newly refreshed code.' };
  }

  const expectedToken = await computeToken(c, u, slot);
  if (t !== expectedToken) {
    return { ok: false, reason: 'Could not verify this QR code. Try again.' };
  }
  return { ok: true };
}

export function daysSinceLastMet(
  lastMetAt: string | null,
  pairedSince: string | null,
  nowMs = Date.now(),
): number | null {
  const ref = lastMetAt ?? pairedSince;
  if (!ref) return null;
  const dt = new Date(ref);
  if (Number.isNaN(dt.getTime())) return null;
  const now = new Date(nowMs);
  // Compare local calendar dates so e.g. last night at 10 PM reads "1 day ago" this morning.
  const refDay = Date.UTC(dt.getFullYear(), dt.getMonth(), dt.getDate());
  const nowDay = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.max(0, Math.round((nowDay - refDay) / 86_400_000));
}

export function formatLastMetShort(days: number | null, currentlyTogether: boolean): string {
  if (currentlyTogether) return 'Together now';
  if (days === null) return 'Pair now';
  if (days === 0) return 'Today';
  if (days === 1) return '1 day ago';
  return `${days} days ago`;
}

/**
 * Precise elapsed label for "Last met":
 *   < 1 min   -> "Just now"
 *   1-59 min  -> "1 min ago" / "N mins ago"
 *   1-23 hr   -> "1 hour ago" / "N hours ago"
 *   >= 24 hr  -> "1 day ago" / "N days ago" (never months or years)
 */
export function formatLastMetPrecise(
  lastMetAt: string | null,
  pairedSince: string | null,
  currentlyTogether: boolean,
  nowMs = Date.now(),
): string {
  if (currentlyTogether) return 'Together now';
  const ref = lastMetAt ?? pairedSince;
  if (!ref) return 'Pair now';
  const ts = new Date(ref).getTime();
  if (Number.isNaN(ts)) return 'Pair now';
  const elapsedMs = Math.max(0, nowMs - ts);
  const mins = Math.floor(elapsedMs / 60_000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return mins === 1 ? '1 min ago' : `${mins} mins ago`;
  const hrs = Math.floor(elapsedMs / 3_600_000);
  if (hrs < 24) return hrs === 1 ? '1 hour ago' : `${hrs} hours ago`;
  const days = Math.floor(elapsedMs / 86_400_000);
  return days === 1 ? '1 day ago' : `${days} days ago`;
}

/** Hero display split (number + unit) — always minutes -> hours -> days (never months/years). */
export function formatLastMetHeroParts(
  lastMetAt: string | null,
  pairedSince: string | null,
  nowMs = Date.now(),
): { value: string; unit: string } {
  const ref = lastMetAt ?? pairedSince;
  if (!ref) return { value: '—', unit: '' };
  const ts = new Date(ref).getTime();
  if (Number.isNaN(ts)) return { value: '—', unit: '' };
  const elapsedMs = Math.max(0, nowMs - ts);
  const mins = Math.floor(elapsedMs / 60_000);
  if (mins < 1) return { value: 'Just now', unit: '' };
  if (mins < 60) return { value: `${mins}`, unit: mins === 1 ? 'min apart' : 'mins apart' };
  const hrs = Math.floor(elapsedMs / 3_600_000);
  if (hrs < 24) return { value: `${hrs}`, unit: hrs === 1 ? 'hour apart' : 'hours apart' };
  const days = Math.floor(elapsedMs / 86_400_000);
  return { value: `${days}`, unit: days === 1 ? 'day apart' : 'days apart' };
}
