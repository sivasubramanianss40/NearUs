import { createClient } from 'npm:@supabase/supabase-js@2';

const respond = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

type ReleaseRecord = {
  platform?: string;
  version_name?: string;
  version_code?: number;
  apk_url?: string;
  release_notes?: string | null;
};

type WebhookPayload = {
  type?: string;
  table?: string;
  record?: ReleaseRecord;
} & ReleaseRecord;

/**
 * Broadcasts an "Update available" Expo Push notification to all active
 * Android devices whenever a new build row is inserted into `public.app_releases`.
 *
 * Accepts either:
 *  - A Supabase Database Webhook payload (`{ type: 'INSERT', table: 'app_releases', record: {...} }`)
 *  - A direct POST JSON payload (`{ platform: 'android', version_name, version_code, release_notes, apk_url }`)
 *
 * Protected by `x-cron-secret` (CRON_SECRET) or service-role bearer token.
 * Respects `user_app_settings.discreet_notifications` (Protect my love masking).
 */
Deno.serve(async (request) => {
  if (request.method !== 'POST') return respond({ error: 'Method not allowed' }, 405);

  const url = Deno.env.get('SUPABASE_URL');
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const cronSecret = Deno.env.get('CRON_SECRET');
  if (!url || !service) return respond({ error: 'Server configuration missing' }, 500);

  const authHeader = request.headers.get('Authorization') ?? '';
  const providedSecret = request.headers.get('x-cron-secret') ?? '';
  const authorized = authHeader === `Bearer ${service}` || (Boolean(cronSecret) && providedSecret === cronSecret);
  if (!authorized) return respond({ error: 'Unauthorized' }, 401);

  let payload: WebhookPayload;
  try {
    payload = await request.json();
  } catch {
    return respond({ error: 'Invalid JSON' }, 400);
  }

  // Ignore non-INSERT events if wired via a broad webhook.
  if (payload.type && payload.type !== 'INSERT') {
    return respond({ skipped: true, reason: `ignored_event_${payload.type}` });
  }

  const record: ReleaseRecord = payload.record ?? payload;
  const platform = record.platform ?? 'android';
  if (platform !== 'android') {
    return respond({ skipped: true, reason: 'non_android_platform' });
  }

  const versionCode = Number(record.version_code);
  const versionName = typeof record.version_name === 'string' && record.version_name.trim()
    ? record.version_name.trim()
    : 'latest';
  if (!Number.isFinite(versionCode) || versionCode <= 0) {
    return respond({ error: 'Missing valid version_code' }, 400);
  }

  const releaseNotes = typeof record.release_notes === 'string' && record.release_notes.trim()
    ? ` ${record.release_notes.trim().slice(0, 140)}`
    : '';
  const apkUrl = typeof record.apk_url === 'string' && record.apk_url.startsWith('https://')
    ? record.apk_url
    : '';

  const admin = createClient(url, service, { auth: { persistSession: false } });

  const { data: devices, error: devError } = await admin
    .from('device_sessions')
    .select('user_id,push_token')
    .is('revoked_at', null)
    .not('push_token', 'is', null);

  if (devError) {
    return respond({ error: `Could not load devices: ${devError.message}` }, 500);
  }

  const uniqueByToken = new Map<string, string>();
  for (const row of devices ?? []) {
    if (typeof row.push_token === 'string' && row.push_token && typeof row.user_id === 'string') {
      uniqueByToken.set(row.push_token, row.user_id);
    }
  }

  if (uniqueByToken.size === 0) {
    return respond({ sent: 0, failed: 0, suppressed: 'no_registered_devices' });
  }

  const userIds = [...new Set(uniqueByToken.values())];
  const { data: settingsRows } = await admin
    .from('user_app_settings')
    .select('user_id,discreet_notifications')
    .in('user_id', userIds);

  const discreetUsers = new Set<string>(
    (settingsRows ?? [])
      .filter((row) => Boolean(row.discreet_notifications))
      .map((row) => row.user_id as string),
  );

  const messages = [...uniqueByToken.entries()].map(([to, userId]) => {
    const isDiscreet = discreetUsers.has(userId);
    if (isDiscreet) {
      return {
        to,
        title: 'NearUs',
        body: 'You got a notification from NearUs',
        sound: 'default',
        priority: 'high',
        channelId: 'moments',
        interruptionLevel: 'active' as const,
        data: { kind: 'discreet' },
      };
    }
    return {
      to,
      title: 'Update available',
      body: `NearUs v${versionName} (build ${versionCode}) is ready to install.${releaseNotes}`,
      sound: 'nearus_moment.wav',
      priority: 'high',
      channelId: 'moments',
      interruptionLevel: 'active' as const,
      data: {
        kind: 'app_update',
        version_code: String(versionCode),
        version_name: versionName,
        ...(apkUrl ? { apk_url: apkUrl } : {}),
      },
    };
  });

  let sent = 0;
  let failed = 0;
  const staleTokens: string[] = [];

  // Expo Push API accepts batches up to 100 messages.
  for (let i = 0; i < messages.length; i += 100) {
    const batch = messages.slice(i, i + 100);
    const res = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(batch),
      signal: AbortSignal.timeout(10_000),
    }).catch(() => null);

    if (!res?.ok) {
      failed += batch.length;
      continue;
    }

    const result = await res.json().catch(() => null);
    const tickets = Array.isArray(result?.data) ? result.data : [];
    batch.forEach((msg, idx) => {
      const ticket = tickets[idx];
      if (ticket?.status === 'ok') {
        sent++;
      } else {
        failed++;
        if (ticket?.details?.error === 'DeviceNotRegistered') {
          staleTokens.push(msg.to);
        }
      }
    });
  }

  if (staleTokens.length > 0) {
    await admin
      .from('device_sessions')
      .update({ revoked_at: new Date().toISOString() })
      .in('push_token', staleTokens)
      .is('revoked_at', null);
  }

  return respond({
    version_name: versionName,
    version_code: versionCode,
    sent,
    failed,
    revoked_stale_devices: staleTokens.length,
  });
});
