-- The push-token-aware register_device(uuid,text,text) replaced the earlier
-- overload that could register a device without a notification token.
drop function if exists public.register_device(uuid, text);
