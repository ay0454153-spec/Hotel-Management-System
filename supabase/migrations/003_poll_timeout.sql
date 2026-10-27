-- 003_poll_timeout.sql
-- The anon role's session statement_timeout (~3s on Supabase) kills
-- agent_poll while it is inside its pg_sleep wait loop -> HTTP 500 ~3.5s.
-- Function-level SET overrides the role timeout during execution, so the
-- 4s wait cap can complete. Kept at 4s deliberately: gives near-realtime
-- command delivery while staying far under HTTP proxy timeouts.
alter function public.agent_poll(text, int)
  set statement_timeout = '10s';

NOTIFY pgrst, 'reload schema';
