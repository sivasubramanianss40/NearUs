import { createClient } from 'npm:@supabase/supabase-js@2';
import { AccessToken } from 'npm:livekit-server-sdk@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const respond = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'POST') return respond({ error: 'Method not allowed' }, 405);
  const authorization = request.headers.get('Authorization');
  const url = Deno.env.get('SUPABASE_URL');
  const anon = Deno.env.get('SUPABASE_ANON_KEY');
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const livekitUrl = Deno.env.get('LIVEKIT_URL');
  const livekitKey = Deno.env.get('LIVEKIT_API_KEY');
  const livekitSecret = Deno.env.get('LIVEKIT_API_SECRET');
  if (!authorization) return respond({ error: 'Authentication required' }, 401);
  if (!url || !anon || !service || !livekitUrl || !livekitKey || !livekitSecret) {
    return respond({ error: 'Server configuration missing' }, 500);
  }

  const userClient = createClient(url, anon, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false },
  });
  const admin = createClient(url, service, { auth: { persistSession: false } });
  const { data: auth, error } = await userClient.auth.getUser();
  if (error || !auth.user) return respond({ error: 'Invalid session' }, 401);

  let body: { couple_id?: string; room_type?: string; call_id?: string };
  try {
    body = await request.json();
  } catch {
    return respond({ error: 'Invalid JSON' }, 400);
  }
  if (
    !body.couple_id
    || !UUID_RE.test(body.couple_id)
    || body.room_type !== 'call'
    || (body.call_id !== undefined && !UUID_RE.test(body.call_id))
  ) {
    return respond({ error: 'Invalid call request' }, 400);
  }

  const { data: couple } = await admin
    .from('couples')
    .select('id,user_one,user_two,status')
    .eq('id', body.couple_id)
    .maybeSingle();
  if (!couple || couple.status !== 'active' || ![couple.user_one, couple.user_two].includes(auth.user.id)) {
    return respond({ error: 'Active pairing not found' }, 403);
  }

  let room = `nearus-${couple.id}`;
  let canPublish = true;
  let canSubscribe = true;
  if (body.call_id) {
    const { data: call } = await admin
      .from('call_sessions')
      .select('id,couple_id,caller_id,callee_id,call_type,room_name,status')
      .eq('id', body.call_id)
      .maybeSingle();
    if (
      !call
      || call.couple_id !== couple.id
      || ![call.caller_id, call.callee_id].includes(auth.user.id)
      || !['ringing', 'active'].includes(call.status)
    ) {
      return respond({ error: 'Active call session not found' }, 403);
    }
    room = call.room_name;
    // Enforce true one-way permissions at the LiveKit SFU layer for camera & audio check-ins.
    if (call.call_type === 'camera_front' || call.call_type === 'camera_back' || call.call_type === 'audio_listen') {
      const isRequester = auth.user.id === call.caller_id;
      canPublish = !isRequester;
      canSubscribe = isRequester;
    }
  }

  const token = new AccessToken(livekitKey, livekitSecret, { identity: auth.user.id, ttl: '5m' });
  token.addGrant({ roomJoin: true, room, canPublish, canSubscribe });
  return respond({ url: livekitUrl, token: await token.toJwt(), room, expires_in: 300 });
});
