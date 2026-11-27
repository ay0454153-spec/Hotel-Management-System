-- 015_agent_events_realtime.sql
-- Publish agent_events over Realtime so the portal can subscribe to agent
-- change pings ({kind:'event'} — folio/stay/posting mutations on the desk)
-- and toast + re-enqueue affected jobs (Phase E event fan-out).
--
-- Everything else already exists:
--   - agent_push inserts every agent message into agent_events (001)
--   - business_id stamped by trg_events_bid (004)
--   - p_sel RLS: members can select their businesses' events (004)
-- Clients subscribe with a filter (kind=eq.event, installation_id=eq.<id>) —
-- RLS already scopes rows to member businesses; heartbeats/hello/job_result
-- stay visible in table reads (portal_list_events) but needn't be subscribed.

begin;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (select 1 from pg_publication_tables
                    where pubname = 'supabase_realtime' and schemaname = 'public'
                      and tablename = 'agent_events') then
      alter publication supabase_realtime add table public.agent_events;
    end if;
  else
    raise notice 'supabase_realtime publication not found — enable Realtime in dashboard';
  end if;
end $$;

commit;
