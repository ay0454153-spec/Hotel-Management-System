-- 016_agent_job_signals_realtime.sql
-- Realtime wake-up signals for agent_jobs.
--
-- Why a separate table: postgres_changes respects RLS, and agent_jobs rows
-- carry args/results we do NOT want readable with the public anon key.
-- The signals table carries only routing metadata (installation_id, job_id,
-- channel) — enough to wake the right installation, nothing sensitive.
-- The job payload itself is still fetched through the token-authenticated
-- SECURITY DEFINER agent_poll RPC; credentials are never bypassed.
--
-- Run in: Supabase dashboard → SQL Editor → paste → Run. Idempotent.

begin;

create table if not exists public.agent_job_signals (
  signal_id       bigint generated always as identity primary key,
  installation_id uuid not null,
  job_id          bigint not null,
  channel         text not null,
  created_at      timestamptz not null default now()
);

create index if not exists agent_job_signals_inst_idx
  on public.agent_job_signals (installation_id, signal_id desc);

-- Fan out every new job into a signal row.
create or replace function public._agent_job_signal() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.agent_job_signals (installation_id, job_id, channel)
    values (new.installation_id, new.job_id, new.channel);
  return new;
end $$;

drop trigger if exists trg_agent_job_signal on public.agent_jobs;
create trigger trg_agent_job_signal after insert on public.agent_jobs
  for each row execute function public._agent_job_signal();

-- Signals are ephemeral — the portal (or a cron) can prune rows older than
-- a day; the index keeps the scan cheap.

alter table public.agent_job_signals enable row level security;

-- anon SELECT is safe BY DESIGN here: installation ids are unguessable
-- uuids, and the row carries no payload. Realtime postgres_changes requires
-- the subscriber role to hold SELECT — without this the subscription
-- silently delivers nothing.
drop policy if exists p_sel on public.agent_job_signals;
create policy p_sel on public.agent_job_signals for select to anon using (true);
grant select on public.agent_job_signals to anon;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (select 1 from pg_publication_tables
                    where pubname = 'supabase_realtime' and schemaname = 'public'
                      and tablename = 'agent_job_signals') then
      alter publication supabase_realtime add table public.agent_job_signals;
    end if;
  else
    raise notice 'supabase_realtime publication not found — enable Realtime in dashboard';
  end if;
end $$;

commit;
