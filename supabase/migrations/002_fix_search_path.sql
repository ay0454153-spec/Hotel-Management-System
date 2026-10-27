-- 002_fix_search_path.sql
-- pgcrypto installs into the `extensions` schema on Supabase, but the agent
-- functions pinned search_path = public — so digest()/gen_random_bytes()
-- resolved nowhere (runtime error: "function gen_random_bytes does not
-- exist"). Include extensions in each function's search_path.

alter function public._agent_resolve(text)
  set search_path = public, extensions;

alter function public.agent_pair(text, text, text, text)
  set search_path = public, extensions;

alter function public.agent_poll(text, int)
  set search_path = public, extensions;

alter function public.agent_push(text, jsonb)
  set search_path = public, extensions;

NOTIFY pgrst, 'reload schema';
