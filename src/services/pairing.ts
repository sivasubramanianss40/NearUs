import { supabase } from '@/services/supabase';
import { encryptForCouple, decryptForCouple, isEncryptedPayload } from '@/services/e2ee';
import { readCachedAccount } from '@/services/sessionCache';

export type Pairing = {
  id: string;
  user_one: string;
  user_two: string;
  status: 'active' | 'ended';
  created_at: string;
};

export type PairingInvitation = {
  invitation_code: string;
  invitation_expires_at: string;
};

export type HeartbeatType = 'thinking_of_you' | 'hug' | 'kiss' | 'good_morning' | 'good_night' | 'missing_you' | 'custom';
export type HeartbeatEvent = {
  id: string;
  sender_id: string;
  event_type: HeartbeatType;
  message: string | null;
  created_at: string;
};

export async function loadPairing(userId: string) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase
    .from('couples')
    .select('id,user_one,user_two,status,created_at')
    .eq('status', 'active')
    .or(`user_one.eq.${userId},user_two.eq.${userId}`)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;

  const partnerId = data.user_one === userId ? data.user_two : data.user_one;
  // Use maybeSingle() so a missing partner profile row never breaks loading the whole Home screen.
  const { data: partner } = await supabase
    .from('profiles')
    .select('display_name,avatar_url')
    .eq('id', partnerId)
    .maybeSingle();

  return {
    pairing: data as Pairing,
    partner: (partner ?? { display_name: 'Your partner', avatar_url: null }) as {
      display_name: string;
      avatar_url: string | null;
    },
  };
}

export async function createInvitation() {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase.rpc('create_pairing_invitation');
  if (error) throw error;
  return data?.[0] as PairingInvitation | undefined;
}

export async function acceptInvitation(code: string) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { error } = await supabase.rpc('accept_pairing_invitation', { invitation_code: code });
  if (error) throw error;
}

export async function rejectInvitation(code: string) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { error } = await supabase.rpc('reject_pairing_invitation', { invitation_code: code });
  if (error) throw error;
}

export async function endPairing() {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { error } = await supabase.rpc('end_pairing');
  if (error) throw error;
}

export async function sendHeartbeat(
  eventKind: HeartbeatType,
  message?: string,
  options?: {
    skipEncrypt?: boolean;
    replyToKind?: string;
    replyToPreview?: string;
  },
) {
  if (!supabase) throw new Error('Supabase is not configured.');
  let wireMessage = message;
  if (
    eventKind === 'custom' &&
    !options?.skipEncrypt &&
    typeof message === 'string' &&
    message.trim().length > 0 &&
    !isEncryptedPayload(message)
  ) {
    const cached = await readCachedAccount().catch(() => null);
    const encrypted = await encryptForCouple(cached?.pairing?.id, message.trim());
    if (isEncryptedPayload(encrypted) && encrypted.length > 240) {
      throw new Error('With E2EE enabled, keep custom notes under 120 characters.');
    }
    wireMessage = encrypted;
  }
  const replyToKind = typeof options?.replyToKind === 'string' && options.replyToKind.trim()
    ? options.replyToKind.trim().slice(0, 32)
    : undefined;
  const replyToPreview = typeof options?.replyToPreview === 'string' && options.replyToPreview.trim()
    ? options.replyToPreview.trim().slice(0, 80)
    : undefined;
  const { data, error } = await supabase.functions.invoke('dispatch-notification', {
    body: {
      kind: 'heartbeat',
      event_type: eventKind,
      ...(wireMessage === undefined ? {} : { message: wireMessage }),
      ...(replyToKind ? { reply_to_kind: replyToKind } : {}),
      ...(replyToPreview ? { reply_to_preview: replyToPreview } : {}),
    },
  });
  if (error) {
    let detail = '';
    let status: number | undefined;
    const ctx = (error as { context?: Response }).context;
    if (ctx && typeof ctx === 'object') {
      status = typeof ctx.status === 'number' ? ctx.status : undefined;
      try {
        const text = await ctx.clone().text();
        if (text) {
          try {
            const parsed = JSON.parse(text) as { error?: unknown; message?: unknown };
            detail = String(parsed.error ?? parsed.message ?? text).trim();
          } catch {
            detail = text.trim();
          }
        }
      } catch {
        // Ignore body read error.
      }
    }
    if (status === 404 && !detail) {
      throw new Error('The dispatch-notification Edge Function is not deployed yet on your Supabase project.');
    }
    if (detail) {
      throw new Error(status ? `${detail} (HTTP ${status})` : detail);
    }
    throw new Error(status ? `${error.message} (HTTP ${status})` : error.message);
  }
  if (data?.saved !== true || typeof data.event_id !== 'string') {
    throw new Error('The server did not confirm that your message was saved.');
  }
  return {
    eventId: data.event_id as string,
    delivery: data as HeartbeatDelivery,
  };
}

export type HeartbeatTicket = {
  status?: string;
  id?: string;
  message?: string;
  details?: { error?: string };
};

export type HeartbeatDelivery = {
  sent?: number;
  failed?: number;
  suppressed?: string;
  delivery_error?: string;
  revoked_stale_devices?: number;
  tickets?: HeartbeatTicket[];
};

export type DeliveryVerdict = {
  delivered: boolean;
  message: string;
};

/**
 * Turns dispatch-notification's real response into an honest confirmation string
 * so the user always knows whether their partner's phone actually received the push
 * (and why, if not).
 */
export function describeHeartbeatDelivery(
  label: string,
  partnerName: string | null | undefined,
  delivery: HeartbeatDelivery | undefined,
): DeliveryVerdict {
  const first = partnerName?.trim().split(' ')[0] || 'partner';
  if (typeof delivery?.sent === 'number' && delivery.sent > 0) {
    return { delivered: true, message: `${label} delivered to ${first} ✓` };
  }
  switch (delivery?.suppressed) {
    case 'quiet_hours':
      return { delivered: false, message: `Saved · ${first} has quiet hours on` };
    case 'disabled':
      return { delivered: false, message: `Saved · ${first} turned alerts off` };
    case 'no_registered_devices':
      return { delivered: false, message: `Not delivered · no push device on ${first}’s phone` };
    case 'already_delivered':
      return { delivered: true, message: `${label} delivered to ${first} ✓` };
    default: {
      const failedTicket = delivery?.tickets?.find((t) => t?.status !== 'ok');
      const code = failedTicket?.details?.error;
      if (code === 'DeviceNotRegistered') {
        return { delivered: false, message: `Not delivered · ${first}’s token expired (tap Fix push on her phone)` };
      }
      if (code === 'InvalidCredentials') {
        return { delivered: false, message: `Not delivered · FCM push credentials missing/mismatch` };
      }
      if (code === 'MessageRateExceeded') {
        return { delivered: false, message: `Not delivered · rate limited, try again shortly` };
      }
      const detail = (delivery?.delivery_error ?? code ?? failedTicket?.message ?? '').trim();
      if (detail) {
        return { delivered: false, message: `Not delivered · ${detail.slice(0, 64)}` };
      }
      if (typeof delivery?.failed === 'number' && delivery.failed > 0) {
        return { delivered: false, message: `Not delivered to ${first} · saved in app` };
      }
      return { delivered: false, message: `Not confirmed for ${first} · saved in app` };
    }
  }
}

export async function loadRecentHeartbeats(coupleId: string) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase
    .from('heartbeat_events')
    .select('id,sender_id,event_type,message,created_at')
    .eq('couple_id', coupleId)
    .order('created_at', { ascending: false })
    .limit(10);
  if (error) throw error;
  const rows = (data ?? []) as HeartbeatEvent[];
  return Promise.all(
    rows.map(async (row) =>
      row.message && isEncryptedPayload(row.message)
        ? { ...row, message: await decryptForCouple(coupleId, row.message) }
        : row,
    ),
  );
}
