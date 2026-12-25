import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const respond = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'POST') return respond({ error: 'Method not allowed' }, 405);
  const authorization = request.headers.get('Authorization');
  if (!authorization) return respond({ error: 'Authentication required' }, 401);
  const url = Deno.env.get('SUPABASE_URL');
  const anon = Deno.env.get('SUPABASE_ANON_KEY');
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !anon || !service) return respond({ error: 'Server configuration missing' }, 500);
  const userClient = createClient(url, anon, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false } });
  const admin = createClient(url, service, { auth: { persistSession: false } });
  const { data: auth, error: authError } = await userClient.auth.getUser();
  if (authError || !auth.user) return respond({ error: 'Invalid session' }, 401);
  let body: { kind?: string; event_id?: string; event_type?: string; message?: string };
  try { body = await request.json(); } catch { return respond({ error: 'Invalid JSON' }, 400); }
  if (!['heartbeat', 'emergency'].includes(body.kind ?? '')
    || (body.event_id !== undefined && !/^[0-9a-f-]{36}$/i.test(body.event_id))
    || (body.kind === 'emergency' && !body.event_id)
    || (body.kind === 'heartbeat' && !body.event_id && !['thinking_of_you', 'hug', 'kiss', 'good_morning', 'good_night', 'missing_you', 'custom'].includes(body.event_type ?? ''))
    || (body.message !== undefined && (typeof body.message !== 'string' || body.message.length > 240))) return respond({ error: 'Invalid request' }, 400);

  let recipient: string;
  let title: string;
  let message: string;
  let sourceId = body.event_id ?? '';
  let createdByRequest = false;
  if (body.kind === 'heartbeat') {
    if (!sourceId) {
      const { data: createdId, error: createError } = await userClient.rpc('send_heartbeat', { event_kind: body.event_type, message_text: body.message ?? null });
      if (createError) return respond({ error: createError.message }, 400);
      if (typeof createdId !== 'string') return respond({ error: 'Could not save heartbeat' }, 500);
      sourceId = createdId;
      createdByRequest = true;
    }
    const { data: event } = await admin.from('heartbeat_events').select('id,sender_id,receiver_id,event_type,message').eq('id', sourceId).maybeSingle();
    if (!event || event.sender_id !== auth.user.id) return respond({ error: 'Event not found' }, 404);
    recipient = event.receiver_id;
    const names: Record<string, string> = { thinking_of_you: 'is thinking of you', hug: 'sent you a hug', kiss: 'sent you a kiss', good_morning: 'said good morning', good_night: 'said good night', missing_you: 'misses you' };
    const { data: profile } = await admin.from('profiles').select('display_name').eq('id', auth.user.id).maybeSingle();
    title = 'NearUs';
    message = event.event_type === 'custom'
      ? `${profile?.display_name ?? 'Your partner'}: ${event.message ?? 'sent you a message'}`
      : (profile?.display_name ?? 'Your partner') + ' ' + (names[event.event_type] ?? 'sent you a message');
  } else {
    const { data: event } = await admin.from('emergency_events').select('id,actor_id,session_id,event_type').eq('id', sourceId).maybeSingle();
    if (!event || event.actor_id !== auth.user.id || event.event_type !== 'activated') return respond({ error: 'Event not found' }, 404);
    const { data: session } = await admin.from('emergency_sessions').select('id,activated_by,couple_id,status,activation_level').eq('id', event.session_id).maybeSingle();
    if (!session || session.activated_by !== auth.user.id || session.status !== 'active' || !session.couple_id) return respond({ error: 'Active paired emergency not found' }, 404);
    const { data: couple } = await admin.from('couples').select('user_one,user_two,status').eq('id', session.couple_id).maybeSingle();
    if (!couple || couple.status !== 'active') return respond({ error: 'Active pairing not found' }, 409);
    recipient = couple.user_one === auth.user.id ? couple.user_two : couple.user_one;
    title = session.activation_level === 'sos' ? 'NearUs SOS alert' : 'NearUs check-in';
    message = session.activation_level === 'sos'
      ? 'Your partner activated an SOS. Open NearUs to respond.'
      : 'Your partner sent a check-in. Open NearUs to respond.';
  }
  const { data: preferences } = await admin.from('notification_preferences').select('heartbeat_enabled,emergency_enabled,quiet_hours_enabled,quiet_hours_start,quiet_hours_end,timezone').eq('user_id', recipient).maybeSingle();
  const response = (bodyData: Record<string, unknown>, status = 200) => respond(createdByRequest ? { saved: true, event_id: sourceId, ...bodyData } : bodyData, status);
  if (body.kind === 'heartbeat' && preferences?.heartbeat_enabled === false) return response({ sent: 0, suppressed: 'disabled' });
  if (body.kind === 'emergency' && preferences?.emergency_enabled === false) return response({ sent: 0, suppressed: 'disabled' });
  if (body.kind === 'heartbeat' && preferences?.quiet_hours_enabled && preferences.quiet_hours_start && preferences.quiet_hours_end) {
    try {
      const parts = new Intl.DateTimeFormat('en-GB', { timeZone: preferences.timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date());
      const part = (type: string) => Number(parts.find((item) => item.type === type)?.value ?? 0);
      const nowMinute = part('hour') * 60 + part('minute');
      const parseTime = (value: string) => { const [hour, minute] = value.split(':').map(Number); return hour * 60 + minute; };
      const start = parseTime(preferences.quiet_hours_start);
      const end = parseTime(preferences.quiet_hours_end);
      const quiet = start <= end ? nowMinute >= start && nowMinute < end : nowMinute >= start || nowMinute < end;
      if (quiet) return response({ sent: 0, suppressed: 'quiet_hours' });
    } catch { return response({ sent: 0, suppressed: 'invalid_timezone' }, createdByRequest ? 200 : 500); }
  }
  const { data: devices, error } = await admin.from('device_sessions').select('push_token').eq('user_id', recipient).is('revoked_at', null).not('push_token', 'is', null);
  if (error) return response(createdByRequest ? { sent: 0, delivery_error: 'Could not load devices' } : { error: 'Could not load devices' }, createdByRequest ? 200 : 500);
  const tokens = [...new Set((devices ?? []).map((row) => row.push_token).filter(Boolean))];
  if (!tokens.length) return response({ sent: 0, suppressed: 'no_registered_devices' });
  const { data: prior, error: priorError } = await admin.from('notification_deliveries').select('push_token,status').eq('source_type', body.kind).eq('source_id', sourceId);
  if (priorError) return response(createdByRequest ? { sent: 0, delivery_error: 'Could not check prior delivery' } : { error: 'Could not check prior delivery' }, createdByRequest ? 200 : 500);
  const sentTokens = new Set((prior ?? []).filter((row) => row.status === 'sent').map((row) => row.push_token));
  const pendingTokens = tokens.filter((token) => !sentTokens.has(token));
  if (!pendingTokens.length) return response({ sent: 0, suppressed: 'already_delivered' });
  const messages = pendingTokens.map((to) => ({ to, title, body: message, sound: 'default', priority: 'high', data: { kind: body.kind, event_id: sourceId } }));
  let provider: Response;
  try {
    provider = await fetch('https://exp.host/--/api/v2/push/send', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(messages) });
  } catch {
    return response(createdByRequest ? { sent: 0, delivery_error: 'Push provider could not be reached' } : { error: 'Push provider could not be reached' }, createdByRequest ? 200 : 502);
  }
  const result = await provider.json().catch(() => null);
  if (!provider.ok || !result) return response(createdByRequest ? { sent: 0, delivery_error: 'Push provider request failed' } : { error: 'Push provider request failed' }, createdByRequest ? 200 : 502);
  const tickets = Array.isArray(result?.data) ? result.data : [];
  const sent = tickets.filter((ticket) => ticket?.status === 'ok').length;
  const rows = messages.map((message, index) => ({
    source_type: body.kind,
    source_id: sourceId,
    recipient_id: recipient,
    push_token: message.to,
    status: tickets[index]?.status === 'ok' ? 'sent' : 'failed',
    provider_ticket_id: tickets[index]?.id ?? null,
    error_message: tickets[index]?.message ?? tickets[index]?.details?.error ?? null,
  }));
  const { error: auditError } = await admin.from('notification_deliveries').upsert(rows, { onConflict: 'source_type,source_id,push_token' });
  if (auditError) return response(createdByRequest ? { sent, failed: messages.length - sent, delivery_error: 'Could not save delivery audit' } : { sent, failed: messages.length - sent, tickets, audit_error: 'Could not save delivery audit' });
  return response({ sent, failed: messages.length - sent, tickets });
});
