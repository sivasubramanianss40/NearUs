import { createClient } from 'npm:@supabase/supabase-js@2';

const respond = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/**
 * Scheduled server-side Safety Check-in Timer watchdog (dead-man's switch).
 * Finds overdue `safety_timers` where the user hasn't tapped "I'm safe",
 * creates a `check_in` emergency session + event, and pushes a critical alert
 * to their paired partner — even if the user's phone is locked or dead.
 *
 * Protected by CRON_SECRET header (or service-role bearer token).
 * Schedule via Supabase pg_cron every 1 minute.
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

  const { data: dueTimers, error: fetchError } = await admin
    .from('safety_timers')
    .select('user_id,couple_id,ends_at,duration_minutes')
    .is('escalated_at', null)
    .lte('ends_at', nowIso)
    .order('ends_at', { ascending: true })
    .limit(50);

  if (fetchError) {
    return respond({ error: fetchError.message }, 500);
  }

  let escalated = 0;
  let notified = 0;

  for (const timer of dueTimers ?? []) {
    const userId = timer.user_id as string;

    // Claim timer immediately so concurrent cron runs never double-alert.
    const { data: claimed } = await admin
      .from('safety_timers')
      .update({ escalated_at: nowIso, updated_at: nowIso })
      .eq('user_id', userId)
      .is('escalated_at', null)
      .select('user_id')
      .maybeSingle();

    if (!claimed) continue;

    // Look up active couple pairing.
    const { data: couple } = await admin
      .from('couples')
      .select('id,user_one,user_two,status')
      .eq('status', 'active')
      .or(`user_one.eq.${userId},user_two.eq.${userId}`)
      .maybeSingle();

    if (!couple) continue;
    const recipient = couple.user_one === userId ? couple.user_two : couple.user_one;

    // Reuse existing active session if user already triggered SOS/check-in.
    let { data: existingSession } = await admin
      .from('emergency_sessions')
      .select('id')
      .eq('activated_by', userId)
      .eq('status', 'active')
      .maybeSingle();

    let sessionId = existingSession?.id as string | undefined;
    if (!sessionId) {
      const { data: created, error: createErr } = await admin
        .from('emergency_sessions')
        .insert({
          activated_by: userId,
          couple_id: couple.id,
          status: 'active',
          activation_level: 'check_in',
        })
        .select('id')
        .single();
      if (createErr || !created?.id) continue;
      sessionId = created.id as string;
    }

    const { data: evt } = await admin
      .from('emergency_events')
      .insert({
        session_id: sessionId,
        actor_id: userId,
        event_type: 'activated',
        metadata: { source: 'safety_timer', duration_minutes: timer.duration_minutes },
      })
      .select('id')
      .maybeSingle();

    escalated++;

    const { data: prefs } = await admin
      .from('notification_preferences')
      .select('emergency_enabled')
      .eq('user_id', recipient)
      .maybeSingle();
    if (prefs?.emergency_enabled === false) continue;

    const { data: devices } = await admin
      .from('device_sessions')
      .select('push_token')
      .eq('user_id', recipient)
      .is('revoked_at', null)
      .not('push_token', 'is', null);

    const tokens = [...new Set((devices ?? []).map((d) => d.push_token as string).filter(Boolean))];
    if (!tokens.length) continue;

    const { data: profile } = await admin
      .from('profiles')
      .select('display_name')
      .eq('id', userId)
      .maybeSingle();
    const senderName = (profile?.display_name ?? 'Your partner').trim().split(' ')[0] || 'Your partner';

    const messages = tokens.map((to) => ({
      to,
      title: `${senderName} missed their safety check-in`,
      body: 'Their safety timer reached 0 without tapping “I’m safe”. Tap to check on them & view last location.',
      sound: 'nearus_emergency.wav',
      priority: 'high',
      channelId: 'emergency',
      categoryId: 'emergency',
      interruptionLevel: 'critical',
      sticky: true,
      badge: 1,
      data: {
        kind: 'emergency',
        event_id: evt?.id ?? sessionId,
        session_id: sessionId,
        activation_level: 'check_in',
        partner_name: senderName,
      },
    }));

    const pushRes = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(messages),
      signal: AbortSignal.timeout(10_000),
    }).catch(() => null);

    if (pushRes?.ok) {
      notified += tokens.length;
    }
  }

  return respond({ checked: (dueTimers ?? []).length, escalated, notified });
});
