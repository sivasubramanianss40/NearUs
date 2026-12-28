import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEARTBEAT_TYPES = new Set(['thinking_of_you', 'hug', 'kiss', 'good_morning', 'good_night', 'missing_you', 'custom']);
const respond = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const runInBackground = (promise: Promise<unknown>) => {
  const edge = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime;
  if (typeof edge?.waitUntil === 'function') {
    edge.waitUntil(promise.catch((err) => console.error('[dispatch-notification] background task error', err)));
  } else {
    void promise.catch((err) => console.error('[dispatch-notification] background task error', err));
  }
};

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'POST') return respond({ error: 'Method not allowed' }, 405);
  const authorization = request.headers.get('Authorization');
  if (!authorization) return respond({ error: 'Authentication required' }, 401);
  const url = Deno.env.get('SUPABASE_URL');
  const anon = Deno.env.get('SUPABASE_ANON_KEY');
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !anon || !service) return respond({ error: 'Server configuration missing' }, 500);

  const userClient = createClient(url, anon, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false },
  });
  const admin = createClient(url, service, { auth: { persistSession: false } });
  const { data: auth, error: authError } = await userClient.auth.getUser();
  if (authError || !auth.user) return respond({ error: 'Invalid session' }, 401);

  let body: {
    kind?: string;
    event_id?: string;
    event_type?: string;
    message?: string;
    reply_to_kind?: string;
    reply_to_preview?: string;
  };
  try {
    body = await request.json();
  } catch {
    return respond({ error: 'Invalid JSON' }, 400);
  }

  const trimmedMessage = typeof body.message === 'string' ? body.message.trim() : undefined;
  if (
    !['heartbeat', 'emergency', 'call', 'safety_check', 'safety_yes', 'safety_no', 'location_request', 'bedtime_alert', 'bedtime_need_partner'].includes(body.kind ?? '')
    || (body.event_id !== undefined && !UUID_RE.test(body.event_id))
    || ((body.kind === 'emergency' || body.kind === 'call' || body.kind === 'safety_check' || body.kind === 'safety_yes' || body.kind === 'safety_no' || body.kind === 'location_request') && !body.event_id)
    || (body.kind === 'heartbeat' && !body.event_id && !HEARTBEAT_TYPES.has(body.event_type ?? ''))
    || (body.message !== undefined && (typeof body.message !== 'string' || body.message.length > 240))
    || (body.kind === 'heartbeat' && !body.event_id && body.event_type === 'custom' && !trimmedMessage)
  ) {
    return respond({ error: 'Invalid request' }, 400);
  }

  let recipient: string;
  let title: string;
  let message: string;
  let channelId = 'moments';
  let sound = 'nearus_moment.wav';
  let categoryId = 'moment';
  let interruptionLevel: 'active' | 'time-sensitive' | 'critical' = 'active';
  let sourceId = body.event_id ?? '';
  let createdByRequest = false;
  let extraData: Record<string, string> = {};

  // Fetch sender profile in parallel with event lookup/creation (saves 1 full DB round-trip on every tap).
  const profilePromise = admin
    .from('profiles')
    .select('display_name')
    .eq('id', auth.user.id)
    .maybeSingle();

  if (body.kind === 'heartbeat') {
    if (!sourceId) {
      const { data: createdId, error: createError } = await userClient.rpc('send_heartbeat', {
        event_kind: body.event_type,
        message_text: body.event_type === 'custom' ? trimmedMessage : null,
      });
      if (createError) return respond({ error: createError.message }, 400);
      if (typeof createdId !== 'string') return respond({ error: 'Could not save heartbeat' }, 500);
      sourceId = createdId;
      createdByRequest = true;
    }
    let [{ data: event, error: eventError }, { data: profile }] = await Promise.all([
      admin
        .from('heartbeat_events')
        .select('id,sender_id,receiver_id,event_type,message')
        .eq('id', sourceId)
        .maybeSingle(),
      profilePromise,
    ]);
    if (!event) {
      // Fallback via user JWT (RLS grants sender SELECT on their own heartbeat_events row).
      const userRes = await userClient
        .from('heartbeat_events')
        .select('id,sender_id,receiver_id,event_type,message')
        .eq('id', sourceId)
        .maybeSingle();
      if (userRes.data) {
        event = userRes.data;
        eventError = null;
      } else if (userRes.error && !eventError) {
        eventError = userRes.error;
      }
    }
    if (eventError) {
      return respond({ error: `Heartbeat lookup failed: ${eventError.message}`, code: eventError.code }, 500);
    }
    if (!event || event.sender_id !== auth.user.id) {
      return respond({ error: `Event not found (id=${sourceId})` }, 404);
    }
    recipient = event.receiver_id;
    const senderName = (profile?.display_name ?? 'Your partner').trim().split(' ')[0] || 'Your partner';

    const replyToKind = typeof body.reply_to_kind === 'string' ? body.reply_to_kind.trim().slice(0, 32) : '';
    const rawPreview = typeof body.reply_to_preview === 'string' ? body.reply_to_preview.trim().replace(/\s+/g, ' ').slice(0, 60) : '';
    const isReply = Boolean(replyToKind || rawPreview);
    const origLabelMap: Record<string, string> = {
      custom: 'note',
      hug: 'hug',
      kiss: 'kiss',
      missing_you: '“miss you”',
      thinking_of_you: 'moment',
      good_morning: 'good morning',
      good_night: 'good night',
    };
    const origLabel = origLabelMap[replyToKind] ?? 'moment';
    const quotedPreview = rawPreview && !rawPreview.startsWith('e2ee:v1:') ? `“${rawPreview}”` : '';

    const copyMap: Record<string, { title: string; body: string; channel: string; sound: string; category: string }> = {
      thinking_of_you: {
        title: `${senderName} is thinking of you`,
        body: 'Just stopped for a quiet second — you’re right on my mind.',
        channel: 'heartbeats',
        sound: 'nearus_heartbeat.wav',
        category: 'heartbeat',
      },
      hug: {
        title: `A warm hug from ${senderName}`,
        body: 'Wish I could wrap my arms around you right now.',
        channel: 'heartbeats',
        sound: 'nearus_heartbeat.wav',
        category: 'heartbeat',
      },
      kiss: {
        title: `A kiss from ${senderName}`,
        body: 'Sending a soft little kiss across the miles.',
        channel: 'heartbeats',
        sound: 'nearus_heartbeat.wav',
        category: 'heartbeat',
      },
      missing_you: {
        title: `${senderName} misses you`,
        body: 'Every quiet moment makes me wish you were right here.',
        channel: 'heartbeats',
        sound: 'nearus_heartbeat.wav',
        category: 'heartbeat',
      },
      good_morning: {
        title: `Good morning from ${senderName}`,
        body: 'Hope your day begins soft, calm, and full of warmth.',
        channel: 'moments',
        sound: 'nearus_moment.wav',
        category: 'moment',
      },
      good_night: {
        title: `Good night from ${senderName}`,
        body: 'Sleep peacefully — I’m always close, even in your dreams.',
        channel: 'moments',
        sound: 'nearus_moment.wav',
        category: 'moment',
      },
    };

    const isEncrypted = typeof event.message === 'string' && event.message.startsWith('e2ee:v1:');
    const noteText = !isEncrypted && typeof event.message === 'string'
      ? event.message.trim().replace(/\s+/g, ' ')
      : '';

    if (isReply) {
      channelId = event.event_type === 'custom' ? 'moments' : 'heartbeats';
      sound = event.event_type === 'custom' ? 'nearus_moment.wav' : 'nearus_heartbeat.wav';
      categoryId = event.event_type === 'custom' ? 'moment' : 'heartbeat';

      if (event.event_type === 'hug') {
        title = replyToKind === 'custom'
          ? `${senderName} hugged your note`
          : replyToKind === 'hug'
            ? `${senderName} hugged you back`
            : `${senderName} replied with a hug`;
        message = quotedPreview
          ? `To ${quotedPreview} — holding you close right now.`
          : `Felt your ${origLabel} — wrapping you in a warm hug right back.`;
      } else if (event.event_type === 'missing_you') {
        title = replyToKind === 'custom'
          ? `${senderName} misses you too`
          : replyToKind === 'missing_you'
            ? `${senderName} misses you right back`
            : `${senderName} replied to your ${origLabel}`;
        message = quotedPreview
          ? `To ${quotedPreview} — counting down until I’m next to you.`
          : `Your ${origLabel} made me miss you even more right now.`;
      } else if (event.event_type === 'thinking_of_you') {
        title = replyToKind === 'custom'
          ? `${senderName} felt your note`
          : `${senderName} is thinking of you too`;
        message = quotedPreview
          ? `To ${quotedPreview} — keeping you close in my heart.`
          : `Felt your ${origLabel} — you haven’t left my mind.`;
      } else if (event.event_type === 'custom') {
        title = `${senderName} replied to your ${origLabel}`;
        if (isEncrypted) {
          message = quotedPreview
            ? `Encrypted reply to ${quotedPreview} — tap to read.`
            : 'Sent you an encrypted private reply — tap to read.';
        } else if (noteText && quotedPreview) {
          message = `“${noteText}” · on ${quotedPreview}`;
        } else if (noteText) {
          message = `“${noteText}”`;
        } else {
          message = `Sent a private reply to your ${origLabel}.`;
        }
      } else {
        const meta = copyMap[event.event_type];
        title = `${senderName} replied to your ${origLabel}`;
        message = quotedPreview
          ? `${meta?.body ?? 'Holding you close.'} · on ${quotedPreview}`
          : (meta?.body ?? 'Holding you close across the miles.');
      }
    } else if (event.event_type === 'custom') {
      const isMemoryOrDate = /^(Special date added|New memory added|New photo memory added)/i.test(noteText);
      title = `A note from ${senderName}`;
      message = isEncrypted
        ? 'Wrote something private just for you — tap to read.'
        : noteText
          ? `“${noteText}”`
          : 'Left a quiet note for you on NearUs.';
      channelId = isMemoryOrDate ? 'silent' : 'moments';
      sound = isMemoryOrDate ? '' : 'nearus_moment.wav';
      categoryId = 'moment';
    } else {
      const meta = copyMap[event.event_type];
      title = meta?.title ?? `${senderName} reached out`;
      message = meta?.body ?? 'Sent you a quiet moment on NearUs.';
      channelId = meta?.channel ?? 'heartbeats';
      sound = meta?.sound ?? 'nearus_heartbeat.wav';
      categoryId = meta?.category ?? 'heartbeat';
    }

    extraData = {
      event_type: event.event_type,
      partner_name: senderName,
      ...(event.event_type === 'custom' && noteText ? { note_preview: noteText.slice(0, 60) } : {}),
    };
  } else if (body.kind === 'call') {
    const [{ data: call, error: callError }, { data: profile }] = await Promise.all([
      admin
        .from('call_sessions')
        .select('id,caller_id,callee_id,call_type,status')
        .eq('id', sourceId)
        .maybeSingle(),
      profilePromise,
    ]);
    if (callError) return respond({ error: `Call lookup failed: ${callError.message}`, code: callError.code }, 500);
    if (!call || call.caller_id !== auth.user.id || call.status !== 'ringing') {
      return respond({ error: 'Ringing call not found' }, 404);
    }
    const callerName = (profile?.display_name ?? 'Your partner').trim().split(' ')[0] || 'Your partner';
    const isOneWayCamera = call.call_type === 'camera_front' || call.call_type === 'camera_back';
    const isOneWayAudio = call.call_type === 'audio_listen';
    const isOneWay = isOneWayCamera || isOneWayAudio;
    recipient = call.callee_id;
    title = isOneWayCamera
      ? `${callerName} requested your ${call.call_type === 'camera_back' ? 'back' : 'front'} camera`
      : isOneWayAudio
        ? `${callerName} requested an audio check-in`
        : call.call_type === 'video'
          ? `${callerName} is video calling`
          : `${callerName} is calling`;
    message = isOneWayCamera
      ? 'One-way live view — tap Allow & share, or Decline.'
      : isOneWayAudio
        ? 'One-way live listen — tap Allow & share, or Decline.'
        : 'Tap Answer to connect privately on NearUs.';
    channelId = isOneWay ? 'moments' : 'calls_ring';
    sound = isOneWay ? 'nearus_moment.wav' : 'default';
    categoryId = isOneWay ? 'checkin' : 'call';
    interruptionLevel = isOneWay ? 'active' : 'time-sensitive';
    extraData = { call_id: call.id, call_type: call.call_type, partner_name: callerName };
  } else if (body.kind === 'bedtime_alert' || body.kind === 'bedtime_need_partner') {
    const [{ data: couple }, { data: profile }] = await Promise.all([
      admin
        .from('couples')
        .select('id,user_one,user_two,status')
        .eq('status', 'active')
        .or(`user_one.eq.${auth.user.id},user_two.eq.${auth.user.id}`)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
      profilePromise,
    ]);
    if (!couple) {
      return respond({ error: 'Active pairing not found' }, 403);
    }
    const senderName = (profile?.display_name ?? 'Your partner').trim().split(' ')[0] || 'Your partner';
    sourceId = couple.id;
    recipient = couple.user_one === auth.user.id ? couple.user_two : couple.user_one;
    if (body.kind === 'bedtime_need_partner') {
      title = `${senderName} is still awake and needs you`;
      message = `Past 11:10 PM — ${senderName} tapped Needs you. Go talk to ${senderName}.`;
    } else {
      title = `NearUs caught ${senderName} awake past 11:10!`;
      message = `I tried warning ${senderName} — go tell ${senderName} to sleep! Remaining you handle.`;
    }
    channelId = 'moments';
    sound = 'nearus_moment.wav';
    categoryId = 'moment';
    interruptionLevel = 'time-sensitive';
    extraData = { partner_name: senderName };
  } else if (body.kind === 'location_request') {
    const [{ data: couple }, { data: profile }] = await Promise.all([
      admin
        .from('couples')
        .select('user_one,user_two,status')
        .eq('id', sourceId)
        .maybeSingle(),
      profilePromise,
    ]);
    if (!couple || couple.status !== 'active' || ![couple.user_one, couple.user_two].includes(auth.user.id)) {
      return respond({ error: 'Active pairing not found' }, 403);
    }
    const senderName = (profile?.display_name ?? 'Your partner').trim().split(' ')[0] || 'Your partner';
    recipient = couple.user_one === auth.user.id ? couple.user_two : couple.user_one;
    title = `${senderName} requested to share your location`;
    message = 'Tap to open Orbit and share your live location.';
    channelId = 'moments';
    sound = 'nearus_moment.wav';
    categoryId = 'moment';
    interruptionLevel = 'time-sensitive';
    extraData = { partner_name: senderName };
  } else if (body.kind === 'safety_check' || body.kind === 'safety_yes' || body.kind === 'safety_no') {
    const [{ data: session, error: sessionErr }, { data: profile }] = await Promise.all([
      admin
        .from('emergency_sessions')
        .select('id,activated_by,couple_id,status,activation_level')
        .eq('id', sourceId)
        .maybeSingle(),
      profilePromise,
    ]);
    if (sessionErr) return respond({ error: `Emergency session lookup failed: ${sessionErr.message}` }, 500);
    if (!session || !session.couple_id) {
      return respond({ error: 'Emergency session not found' }, 404);
    }
    const { data: couple } = await admin
      .from('couples')
      .select('user_one,user_two,status')
      .eq('id', session.couple_id)
      .maybeSingle();
    if (!couple || couple.status !== 'active' || ![couple.user_one, couple.user_two].includes(auth.user.id)) {
      return respond({ error: 'Active pairing not found' }, 403);
    }
    const senderName = (profile?.display_name ?? 'Your partner').trim().split(' ')[0] || 'Your partner';
    const partnerId = couple.user_one === auth.user.id ? couple.user_two : couple.user_one;

    if (body.kind === 'safety_check') {
      if (session.activated_by === auth.user.id) {
        return respond({ error: 'Only the partner can send a safety check' }, 403);
      }
      if (session.status !== 'active') {
        return respond({ error: 'Emergency session is already ended' }, 409);
      }
      recipient = session.activated_by;
      title = `${senderName} is asking: Are you safe?`;
      message = 'Tap Yes if you are safe now, or No to alert them again immediately.';
      channelId = 'emergency';
      sound = 'nearus_emergency.wav';
      categoryId = 'safety_check';
      interruptionLevel = 'critical';
      extraData = { session_id: session.id, partner_name: senderName };
    } else if (body.kind === 'safety_yes') {
      if (session.activated_by !== auth.user.id) {
        return respond({ error: 'Only the person in the alert can confirm safety' }, 403);
      }
      recipient = partnerId;
      title = `${senderName} is safe now ✓`;
      message = 'They tapped Yes — they are safe and the alert is resolved.';
      channelId = 'moments';
      sound = 'nearus_moment.wav';
      categoryId = 'moment';
      interruptionLevel = 'time-sensitive';
      extraData = { session_id: session.id, partner_name: senderName };
    } else {
      if (session.activated_by !== auth.user.id) {
        return respond({ error: 'Only the person in the alert can reply' }, 403);
      }
      recipient = partnerId;
      title = `URGENT · ${senderName} is NOT safe yet`;
      message = 'They tapped No on your safety check. Open NearUs right now for live location & call.';
      channelId = 'emergency';
      sound = 'nearus_emergency.wav';
      categoryId = 'emergency';
      interruptionLevel = 'critical';
      extraData = { session_id: session.id, activation_level: 'sos', partner_name: senderName };
    }
  } else {
    const { data: event, error: emEventError } = await admin
      .from('emergency_events')
      .select('id,actor_id,session_id,event_type')
      .eq('id', sourceId)
      .maybeSingle();
    if (emEventError) return respond({ error: `Emergency lookup failed: ${emEventError.message}`, code: emEventError.code }, 500);
    if (!event || event.actor_id !== auth.user.id || event.event_type !== 'activated') {
      return respond({ error: 'Event not found' }, 404);
    }
    const { data: session } = await admin
      .from('emergency_sessions')
      .select('id,activated_by,couple_id,status,activation_level')
      .eq('id', event.session_id)
      .maybeSingle();
    if (!session || session.activated_by !== auth.user.id || session.status !== 'active' || !session.couple_id) {
      return respond({ error: 'Active paired emergency not found' }, 404);
    }
    const [{ data: couple }, { data: profile }] = await Promise.all([
      admin
        .from('couples')
        .select('user_one,user_two,status')
        .eq('id', session.couple_id)
        .maybeSingle(),
      profilePromise,
    ]);
    if (!couple || couple.status !== 'active') return respond({ error: 'Active pairing not found' }, 409);
    const senderName = (profile?.display_name ?? 'Your partner').trim().split(' ')[0] || 'Your partner';
    recipient = couple.user_one === auth.user.id ? couple.user_two : couple.user_one;
    title = session.activation_level === 'sos'
      ? `EMERGENCY · ${senderName} needs help`
      : `${senderName} needs a check-in`;
    message = session.activation_level === 'sos'
      ? 'SOS triggered right now. Tap to open the live call alert & location.'
      : 'They sent an urgent check-in. Tap to respond immediately.';
    channelId = 'emergency';
    sound = 'nearus_emergency.wav';
    categoryId = 'emergency';
    interruptionLevel = 'critical';
    extraData = {
      session_id: session.id,
      activation_level: session.activation_level,
      partner_name: senderName,
    };
  }

  // Run preferences, devices, discreet flag, and (only for retries) prior-delivery check in parallel.
  const isSafetyAction = body.kind === 'safety_check' || body.kind === 'safety_yes' || body.kind === 'safety_no' || body.kind === 'location_request' || body.kind === 'bedtime_alert' || body.kind === 'bedtime_need_partner';
  const isEmergencyLike = body.kind === 'emergency' || body.kind === 'safety_check' || body.kind === 'safety_no';
  const [prefRes, devRes, priorRes, appSettingsRes] = await Promise.all([
    admin
      .from('notification_preferences')
      .select('heartbeat_enabled,emergency_enabled,quiet_hours_enabled,quiet_hours_start,quiet_hours_end,timezone')
      .eq('user_id', recipient)
      .maybeSingle(),
    admin
      .from('device_sessions')
      .select('push_token')
      .eq('user_id', recipient)
      .is('revoked_at', null)
      .not('push_token', 'is', null),
    createdByRequest || isSafetyAction
      ? Promise.resolve({ data: [] as { push_token: string; status: string }[], error: null })
      : admin
          .from('notification_deliveries')
          .select('push_token,status')
          .eq('source_type', body.kind)
          .eq('source_id', sourceId),
    isEmergencyLike
      ? Promise.resolve({ data: null as { discreet_notifications?: boolean } | null, error: null })
      : admin
          .from('user_app_settings')
          .select('discreet_notifications')
          .eq('user_id', recipient)
          .maybeSingle(),
  ]);
  const preferences = prefRes.data;
  const { data: devices, error } = devRes;
  const { data: prior, error: priorError } = priorRes;
  // When "Protect my love" is ON on the recipient's phone, mask all non-emergency pushes.
  const discreetMode = !isEmergencyLike && !appSettingsRes.error && Boolean(appSettingsRes.data?.discreet_notifications);

  const response = (bodyData: Record<string, unknown>, status = 200) =>
    respond(createdByRequest ? { saved: true, event_id: sourceId, ...bodyData } : bodyData, status);

  if (body.kind === 'heartbeat' && preferences?.heartbeat_enabled === false) {
    return response({ sent: 0, failed: 0, suppressed: 'disabled' });
  }
  if (body.kind === 'emergency' && preferences?.emergency_enabled === false) {
    return response({ sent: 0, failed: 0, suppressed: 'disabled' });
  }
  if (
    body.kind === 'heartbeat'
    && preferences?.quiet_hours_enabled
    && preferences.quiet_hours_start
    && preferences.quiet_hours_end
  ) {
    try {
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: preferences.timezone || 'UTC',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }).formatToParts(new Date());
      const part = (type: string) => Number(parts.find((item) => item.type === type)?.value ?? 0);
      const nowMinute = part('hour') * 60 + part('minute');
      const parseTime = (value: string) => {
        const [hour, minute] = value.split(':').map(Number);
        return hour * 60 + minute;
      };
      const start = parseTime(preferences.quiet_hours_start);
      const end = parseTime(preferences.quiet_hours_end);
      const quiet = start <= end ? nowMinute >= start && nowMinute < end : nowMinute >= start || nowMinute < end;
      if (quiet) return response({ sent: 0, failed: 0, suppressed: 'quiet_hours' });
    } catch {
      return response({ sent: 0, failed: 0, suppressed: 'invalid_timezone' });
    }
  }

  if (error) {
    console.error('[dispatch-notification] device_sessions query failed', { recipient, error });
    return response(
      createdByRequest ? { sent: 0, failed: 0, delivery_error: `Could not load devices: ${error.message}` } : { error: 'Could not load devices' },
      createdByRequest ? 200 : 500,
    );
  }

  const tokens = [...new Set((devices ?? []).map((row) => row.push_token).filter(Boolean))];
  if (!tokens.length) {
    console.warn('[dispatch-notification] no active push devices', { kind: body.kind, sourceId, recipient });
    return response({ sent: 0, failed: 0, suppressed: 'no_registered_devices' });
  }

  if (priorError) {
    console.error('[dispatch-notification] notification_deliveries lookup failed', { sourceId, priorError });
    return response(
      createdByRequest ? { sent: 0, failed: 0, delivery_error: `Could not check prior delivery: ${priorError.message}` } : { error: 'Could not check prior delivery' },
      createdByRequest ? 200 : 500,
    );
  }

  const sentTokens = new Set((prior ?? []).filter((row) => row.status === 'sent').map((row) => row.push_token));
  const pendingTokens = tokens.filter((token) => !sentTokens.has(token));
  if (!pendingTokens.length) return response({ sent: 0, failed: 0, suppressed: 'already_delivered' });

  const messages = pendingTokens.map((to) => (
    discreetMode
      ? {
          to,
          title: 'NearUs',
          body: 'You got a notification from NearUs',
          priority: 'default',
          channelId: 'silent',
          interruptionLevel: 'active' as const,
          data: { kind: 'discreet' },
        }
      : {
          to,
          title,
          body: message,
          ...(sound ? { sound } : {}),
          priority: sound ? 'high' : 'default',
          channelId,
          categoryId,
          interruptionLevel,
          ...(body.kind === 'emergency' || body.kind === 'call' || body.kind === 'safety_check' || body.kind === 'safety_no' ? { sticky: true, badge: 1 } : {}),
          data: { kind: body.kind, event_id: sourceId, ...extraData },
        }
  ));

  let provider: Response;
  try {
    provider = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(messages),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    if (!isSafetyAction) {
      const retryAt = new Date(Date.now() + 60_000).toISOString();
      await admin.from('notification_deliveries').upsert(
        messages.map((msg) => ({
          source_type: body.kind,
          source_id: sourceId,
          recipient_id: recipient,
          push_token: msg.to,
          status: 'failed',
          error_message: 'Push provider unreachable',
          attempts: 1,
          next_retry_at: retryAt,
        })),
        { onConflict: 'source_type,source_id,push_token' },
      );
    }
    return response(
      createdByRequest ? { sent: 0, failed: messages.length, delivery_error: 'Push provider could not be reached' } : { error: 'Push provider could not be reached' },
      createdByRequest ? 200 : 502,
    );
  }

  const result = await provider.json().catch(() => null);
  if (!provider.ok || !result) {
    const apiErr = Array.isArray(result?.errors) && result.errors[0]?.message
      ? String(result.errors[0].message)
      : `Push provider request failed (HTTP ${provider.status})`;
    console.error('[dispatch-notification] Expo Push HTTP error', {
      status: provider.status,
      kind: body.kind,
      sourceId,
      recipient,
      result,
    });
    const retryAt = new Date(Date.now() + 60_000).toISOString();
    runInBackground(
      (async () => {
        if (isSafetyAction) return;
        const { error: upsertErr } = await admin.from('notification_deliveries').upsert(
          messages.map((msg) => ({
            source_type: body.kind,
            source_id: sourceId,
            recipient_id: recipient,
            push_token: msg.to,
            status: 'failed',
            error_message: apiErr.slice(0, 500),
            attempts: 1,
            next_retry_at: retryAt,
          })),
          { onConflict: 'source_type,source_id,push_token' },
        );
        if (upsertErr) {
          console.error('[dispatch-notification] failed to audit HTTP error in notification_deliveries', upsertErr);
        }
      })(),
    );
    return response(
      createdByRequest ? { sent: 0, failed: messages.length, delivery_error: apiErr } : { error: apiErr },
      createdByRequest ? 200 : 502,
    );
  }

  const tickets = Array.isArray(result?.data)
    ? result.data
    : result?.data && typeof result.data === 'object'
      ? [result.data]
      : [];
  const sent = tickets.filter((ticket) => ticket?.status === 'ok').length;
  if (sent < messages.length) {
    console.error('[dispatch-notification] Expo Push returned non-ok tickets', {
      kind: body.kind,
      sourceId,
      recipient,
      sent,
      total: messages.length,
      result,
    });
  }
  const staleTokens: string[] = [];
  const retryAt = new Date(Date.now() + 60_000).toISOString();

  const rows = messages.map((msg, index) => {
    const ticket = tickets[index];
    const isOk = ticket?.status === 'ok';
    const errCode = ticket?.details?.error;
    const isPermanent = errCode === 'DeviceNotRegistered';
    if (!isOk && isPermanent) staleTokens.push(msg.to);
    return {
      source_type: body.kind,
      source_id: sourceId,
      recipient_id: recipient,
      push_token: msg.to,
      status: isOk ? 'sent' : 'failed',
      provider_ticket_id: ticket?.id ?? null,
      error_message: ticket?.message ?? errCode ?? null,
      attempts: 1,
      next_retry_at: isOk || isPermanent ? null : retryAt,
    };
  });

  // Write delivery audit & revoke stale tokens AFTER sending response to client,
  // but log any database error loudly so failures are never silent.
  runInBackground(
    (async () => {
      if (!isSafetyAction) {
        const { error: auditError } = await admin
          .from('notification_deliveries')
          .upsert(rows, { onConflict: 'source_type,source_id,push_token' });
        if (auditError) {
          console.error('[dispatch-notification] notification_deliveries upsert failed', { sourceId, auditError });
        }
      }
      if (staleTokens.length) {
        const { error: revokeError } = await admin
          .from('device_sessions')
          .update({ revoked_at: new Date().toISOString() })
          .eq('user_id', recipient)
          .in('push_token', staleTokens)
          .is('revoked_at', null);
        if (revokeError) {
          console.error('[dispatch-notification] stale device_sessions revoke failed', { recipient, revokeError });
        }
      }
    })(),
  );

  return response({ sent, failed: messages.length - sent, tickets, revoked_stale_devices: staleTokens.length });
});
