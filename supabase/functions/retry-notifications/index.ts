import { createClient } from 'npm:@supabase/supabase-js@2';

const respond = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/**
 * Scheduled maintenance function:
 * 1. Polls Expo push receipts for recently sent tickets (up to 100 at a time).
 * 2. Revokes tokens returning DeviceNotRegistered.
 * 3. Retries transient failed deliveries (attempts < 3, backoff 1m -> 5m -> 15m).
 *
 * Protected by CRON_SECRET header (or service-role bearer token).
 * Schedule via Supabase Dashboard / pg_cron every 1-5 minutes.
 */
Deno.serve(async (request) => {
  if (request.method !== 'POST') return respond({ error: 'Method not allowed' }, 405);
  const url = Deno.env.get('SUPABASE_URL');
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const cronSecret = Deno.env.get('CRON_SECRET');
  if (!url || !service) return respond({ error: 'Server configuration missing' }, 500);

  const authHeader = request.headers.get('Authorization') ?? '';
  const providedSecret = request.headers.get('x-cron-secret') ?? '';
  const authorized = authHeader === `Bearer ${service}` || (cronSecret && providedSecret === cronSecret);
  if (!authorized) return respond({ error: 'Unauthorized' }, 401);

  const admin = createClient(url, service, { auth: { persistSession: false } });
  const nowIso = new Date().toISOString();
  let receiptsChecked = 0;
  let staleRevoked = 0;
  let retried = 0;
  let retrySucceeded = 0;

  // 1. Receipt polling
  const { data: sentRows } = await admin
    .from('notification_deliveries')
    .select('id,recipient_id,push_token,provider_ticket_id')
    .eq('status', 'sent')
    .not('provider_ticket_id', 'is', null)
    .is('receipt_status', null)
    .order('created_at', { ascending: true })
    .limit(100);

  const ticketIds = (sentRows ?? []).map((row) => row.provider_ticket_id as string);
  if (ticketIds.length) {
    const res = await fetch('https://exp.host/--/api/v2/push/getReceipts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ ids: ticketIds }),
      signal: AbortSignal.timeout(10_000),
    }).catch(() => null);

    if (res?.ok) {
      const payload = await res.json().catch(() => null);
      const receipts = payload?.data ?? {};
      for (const row of sentRows ?? []) {
        const receipt = receipts[row.provider_ticket_id as string];
        if (!receipt) {
          await admin.from('notification_deliveries').update({ last_receipt_checked_at: nowIso }).eq('id', row.id);
          continue;
        }
        receiptsChecked++;
        const isOk = receipt.status === 'ok';
        const errCode = receipt?.details?.error;
        await admin
          .from('notification_deliveries')
          .update({
            receipt_status: isOk ? 'ok' : 'error',
            error_message: isOk ? null : (receipt.message ?? errCode ?? 'Delivery receipt error'),
            last_receipt_checked_at: nowIso,
          })
          .eq('id', row.id);
        if (!isOk && errCode === 'DeviceNotRegistered') {
          await admin
            .from('device_sessions')
            .update({ revoked_at: nowIso })
            .eq('user_id', row.recipient_id)
            .eq('push_token', row.push_token)
            .is('revoked_at', null);
          staleRevoked++;
        }
      }
    }
  }

  // 2. Retry transient failures
  const { data: failedRows } = await admin
    .from('notification_deliveries')
    .select('id,source_type,source_id,recipient_id,push_token,attempts')
    .eq('status', 'failed')
    .lt('attempts', 3)
    .not('next_retry_at', 'is', null)
    .lte('next_retry_at', nowIso)
    .order('next_retry_at', { ascending: true })
    .limit(50);

  for (const row of failedRows ?? []) {
    retried++;
    const nextAttempt = (row.attempts ?? 1) + 1;
    const { data: activeDevice } = await admin
      .from('device_sessions')
      .select('id')
      .eq('user_id', row.recipient_id)
      .eq('push_token', row.push_token)
      .is('revoked_at', null)
      .maybeSingle();

    if (!activeDevice) {
      await admin.from('notification_deliveries').update({ attempts: nextAttempt, next_retry_at: null }).eq('id', row.id);
      continue;
    }

    const isEmergency = row.source_type === 'emergency';
    const isCall = row.source_type === 'call';
    let discreetMode = false;
    if (!isEmergency) {
      const { data: appSetting, error: settingErr } = await admin
        .from('user_app_settings')
        .select('discreet_notifications')
        .eq('user_id', row.recipient_id)
        .maybeSingle();
      discreetMode = !settingErr && Boolean(appSetting?.discreet_notifications);
    }

    const pushPayload = discreetMode
      ? {
          to: row.push_token,
          title: 'NearUs',
          body: 'You got a notification from NearUs',
          sound: 'default',
          priority: 'high',
          channelId: 'moments',
          interruptionLevel: 'active',
          data: { kind: 'discreet' },
        }
      : {
          to: row.push_token,
          title: isEmergency
            ? 'EMERGENCY · Partner needs help'
            : isCall
              ? 'Incoming NearUs call'
              : 'A quiet moment from your partner',
          body: isEmergency
            ? 'SOS was triggered. Tap to open the live call alert & location.'
            : isCall
              ? 'Tap Answer to connect privately on NearUs.'
              : 'You have a warm note waiting inside NearUs.',
          sound: isEmergency ? 'nearus_emergency.wav' : isCall ? 'default' : 'nearus_moment.wav',
          priority: 'high',
          channelId: isEmergency ? 'emergency' : isCall ? 'calls_ring' : 'moments',
          categoryId: isEmergency ? 'emergency' : isCall ? 'call' : 'moment',
          interruptionLevel: isEmergency ? 'critical' : isCall ? 'time-sensitive' : 'active',
          ...(isEmergency || isCall ? { sticky: true, badge: 1 } : {}),
          data: { kind: row.source_type, event_id: row.source_id },
        };

    const res = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify([pushPayload]),
      signal: AbortSignal.timeout(10_000),
    }).catch(() => null);

    const payload = res?.ok ? await res.json().catch(() => null) : null;
    const ticket = Array.isArray(payload?.data) ? payload.data[0] : null;
    if (ticket?.status === 'ok') {
      retrySucceeded++;
      await admin.from('notification_deliveries').update({
        status: 'sent',
        provider_ticket_id: ticket.id ?? null,
        error_message: null,
        attempts: nextAttempt,
        next_retry_at: null,
        updated_at: nowIso,
      }).eq('id', row.id);
    } else {
      const errCode = ticket?.details?.error;
      const permanent = errCode === 'DeviceNotRegistered';
      if (permanent) {
        await admin
          .from('device_sessions')
          .update({ revoked_at: nowIso })
          .eq('user_id', row.recipient_id)
          .eq('push_token', row.push_token)
          .is('revoked_at', null);
        staleRevoked++;
      }
      const backoffMs = nextAttempt === 2 ? 5 * 60_000 : 15 * 60_000;
      await admin.from('notification_deliveries').update({
        attempts: nextAttempt,
        error_message: ticket?.message ?? errCode ?? 'Retry failed',
        next_retry_at: permanent || nextAttempt >= 3 ? null : new Date(Date.now() + backoffMs).toISOString(),
        updated_at: nowIso,
      }).eq('id', row.id);
    }
  }

  return respond({ receipts_checked: receiptsChecked, stale_revoked: staleRevoked, retried, retry_succeeded: retrySucceeded });
});
