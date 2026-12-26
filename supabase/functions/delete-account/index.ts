import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const respond = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'POST') return respond({ error: 'Method not allowed' }, 405);
  const authorization = request.headers.get('Authorization');
  const url = Deno.env.get('SUPABASE_URL');
  const anon = Deno.env.get('SUPABASE_ANON_KEY');
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!authorization) return respond({ error: 'Authentication required' }, 401);
  if (!url || !anon || !service) return respond({ error: 'Server configuration missing' }, 500);

  const userClient = createClient(url, anon, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false },
  });
  const admin = createClient(url, service, { auth: { persistSession: false } });
  const { data: auth, error } = await userClient.auth.getUser();
  if (error || !auth.user) return respond({ error: 'Invalid session' }, 401);

  const { data: couples, error: coupleError } = await admin
    .from('couples')
    .select('id')
    .or(`user_one.eq.${auth.user.id},user_two.eq.${auth.user.id}`);
  if (coupleError) return respond({ error: 'Could not prepare account deletion' }, 500);

  const coupleIds = (couples ?? []).map((row) => row.id);
  let memoryPaths: string[] = [];
  if (coupleIds.length) {
    const { data: memories, error: memoryError } = await admin
      .from('memories')
      .select('media_path')
      .in('couple_id', coupleIds)
      .not('media_path', 'is', null);
    if (memoryError) return respond({ error: 'Could not prepare private media deletion' }, 500);
    memoryPaths = [...new Set((memories ?? []).map((row) => row.media_path).filter(Boolean) as string[])];
  }

  const { data: avatarFiles } = await admin.storage.from('avatars').list(auth.user.id, { limit: 100 });
  const avatarPaths = (avatarFiles ?? []).map((file) => `${auth.user.id}/${file.name}`);

  const { error: deleteError } = await admin.auth.admin.deleteUser(auth.user.id);
  if (deleteError) return respond({ error: 'Could not delete account' }, 500);

  let cleanupPending = false;
  for (let i = 0; i < memoryPaths.length; i += 100) {
    const { error: storageError } = await admin.storage.from('memories').remove(memoryPaths.slice(i, i + 100));
    if (storageError) cleanupPending = true;
  }
  if (avatarPaths.length) {
    const { error: avatarError } = await admin.storage.from('avatars').remove(avatarPaths);
    if (avatarError) cleanupPending = true;
  }

  return respond({ deleted: true, cleanup_pending: cleanupPending });
});
