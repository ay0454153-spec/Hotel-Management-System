-- 001_agent_foundation.sql
-- HotelBarDost Cloud — POS agent foundation.
-- Run in: Supabase dashboard → SQL Editor → New query → paste → Run.
-- One-time. Safe to re-run (idempotent).
--
-- Model: the POS agent authenticates with an installation_token, passed as
-- a function ARGUMENT (p_token) — NOT as the request's Bearer JWT. The
-- Bearer is always the public anon key; SECURITY DEFINER functions validate
-- the token hash themselves. RLS blocks all direct table access, so the
-- only way in is through these functions. Same rule as the POS's
-- applyActorArgs: server resolves identity from the token, never trusts
-- caller-supplied installation_id.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- tables
-- ---------------------------------------------------------------------

create table if not exists public.installations (
  installation_id         uuid primary key default gen_random_uuid(),
  installation_token_hash text not null unique,
  machine_id              text,
  hostname                text,
  app_version             text,
  platform                text,
  status                  text not null default 'active',   -- active | revoked
  paired_at               timestamptz not null default now(),
  last_seen_at            timestamptz,
  last_heartbeat          jsonb,
  business_label          text                               -- set by portal later
);

create table if not exists public.pairing_codes (
  code            text primary key,
  installation_id uuid references public.installations(installation_id),
  expires_at      timestamptz not null,
  used_at         timestamptz,
  created_at      timestamptz not null default now()
);

create table if not exists public.agent_jobs (
  job_id          bigint generated always as identity primary key,
  installation_id uuid not null references public.installations(installation_id),
  channel         text not null,          -- e.g. 'reports:dashboard'
  args            jsonb,                  -- array of handler args
  status          text not null default 'pending', -- pending | delivered | done | error
  result          jsonb,
  error           jsonb,
  created_at      timestamptz not null default now(),
  delivered_at    timestamptz,
  completed_at    timestamptz
);
create index if not exists agent_jobs_pending_idx
  on public.agent_jobs (installation_id, status) where status = 'pending';

create table if not exists public.agent_events (
  id              bigint generated always as identity primary key,
  installation_id uuid not null references public.installations(installation_id),
  kind            text not null,          -- hello | heartbeat | event | job_result
  channel         text,                   -- for kind='event' (e.g. 'billing:*')
  payload         jsonb,
  ts              bigint,                 -- agent clock ms
  received_at     timestamptz not null default now()
);
create index if not exists agent_events_recent_idx
  on public.agent_events (installation_id, received_at desc);

create table if not exists public.audit_log (
  id              bigint generated always as identity primary key,
  installation_id uuid references public.installations(installation_id),
  actor           text,                   -- 'agent' | 'portal:<uid>' | 'admin:<uid>'
  action          text not null,
  detail          jsonb,
  created_at      timestamptz not null default now()
);

-- RLS: no direct table access for anon/authenticated — RPC functions only.
alter table public.installations enable row level security;
alter table public.pairing_codes enable row level security;
alter table public.agent_jobs    enable row level security;
alter table public.agent_events  enable row level security;
alter table public.audit_log     enable row level security;

-- ---------------------------------------------------------------------
-- helpers
-- ---------------------------------------------------------------------

-- Resolve an installation row from a plaintext installation token.
create or replace function public._agent_resolve(p_token text)
returns public.installations
language plpgsql security definer set search_path = public as $$
declare
  inst public.installations;
begin
  if p_token is null or length(p_token) < 10 then
    raise exception 'invalid token' using errcode = '28000';
  end if;
  select * into inst
    from public.installations
   where installation_token_hash = encode(digest(p_token, 'sha256'), 'hex')
     and status = 'active';
  if not found then
    raise exception 'invalid token' using errcode = '28000';
  end if;
  return inst;
end $$;

-- ---------------------------------------------------------------------
-- agent_pair — exchange a pairing code for an installation token.
-- Called by the POS Settings UI; returns the token ONCE (only hash stored).
-- ---------------------------------------------------------------------
create or replace function public.agent_pair(
  p_pairing_code text,
  p_machine_id   text,
  p_hostname     text,
  p_app_version  text
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  pc    public.pairing_codes;
  tok   text;
  iid   uuid;
begin
  select * into pc
    from public.pairing_codes
   where code = upper(trim(p_pairing_code))
   for update;

  if not found then
    return jsonb_build_object('success', false, 'error', 'Invalid pairing code');
  end if;
  if pc.used_at is not null then
    return jsonb_build_object('success', false, 'error', 'Code already used');
  end if;
  if pc.expires_at < now() then
    return jsonb_build_object('success', false, 'error', 'Code expired');
  end if;

  tok := 'hbd_inst_' || encode(gen_random_bytes(24), 'hex');

  insert into public.installations
    (installation_token_hash, machine_id, hostname, app_version)
  values
    (encode(digest(tok, 'sha256'), 'hex'), p_machine_id, p_hostname, p_app_version)
  returning installation_id into iid;

  update public.pairing_codes
     set used_at = now(), installation_id = iid
   where code = pc.code;

  insert into public.audit_log (installation_id, actor, action, detail)
  values (iid, 'agent', 'paired',
          jsonb_build_object('hostname', p_hostname, 'machine_id', p_machine_id));

  return jsonb_build_object(
    'success', true,
    'installation_id', iid,
    'installation_token', tok
  );
end $$;

-- ---------------------------------------------------------------------
-- agent_poll — fetch pending jobs; waits up to p_wait_ms (max 4000) for
-- one to appear, so agents get near-realtime commands without long HTTP
-- holds. Marks delivered — if the agent dies before pushing the result,
-- the job stays 'delivered' (Phase-2 can add redelivery).
-- ---------------------------------------------------------------------
create or replace function public.agent_poll(
  p_token   text,
  p_wait_ms int default 4000
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  inst   public.installations;
  jobs   jsonb;
  waited int := 0;
  cap    int := least(greatest(coalesce(p_wait_ms, 4000), 0), 4000);
begin
  inst := public._agent_resolve(p_token);
  update public.installations set last_seen_at = now()
   where installation_id = inst.installation_id;

  loop
    select coalesce(jsonb_agg(j order by j.job_id), '[]'::jsonb) into jobs
      from (
        select job_id, channel, args
          from public.agent_jobs
         where installation_id = inst.installation_id and status = 'pending'
         order by job_id limit 20
      ) j;

    if jsonb_array_length(jobs) > 0 or waited >= cap then
      exit;
    end if;
    perform pg_sleep(0.5);
    waited := waited + 500;
  end loop;

  update public.agent_jobs
     set status = 'delivered', delivered_at = now()
   where installation_id = inst.installation_id
     and status = 'pending'
     and job_id in (select (j->>'job_id')::bigint from jsonb_array_elements(jobs) j);

  return jsonb_build_object('jobs', jobs);
end $$;

-- ---------------------------------------------------------------------
-- agent_push — ingest a batch of agent messages.
-- kinds: hello | heartbeat | event | job_result
-- ---------------------------------------------------------------------
create or replace function public.agent_push(
  p_token    text,
  p_messages jsonb
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  inst public.installations;
  m    jsonb;
begin
  inst := public._agent_resolve(p_token);
  update public.installations set last_seen_at = now()
   where installation_id = inst.installation_id;

  for m in select * from jsonb_array_elements(coalesce(p_messages, '[]'::jsonb))
  loop
    if m->>'kind' = 'heartbeat' then
      update public.installations
         set last_seen_at = now(), last_heartbeat = m
       where installation_id = inst.installation_id;

    elsif m->>'kind' = 'hello' then
      update public.installations
         set last_seen_at = now(),
             machine_id  = coalesce(m->>'machine_id', machine_id),
             hostname    = coalesce(m->>'hostname', hostname),
             app_version = coalesce(m->>'app_version', app_version),
             platform    = coalesce(m->>'platform', platform)
       where installation_id = inst.installation_id;

    elsif m->>'kind' = 'job_result' then
      update public.agent_jobs
         set status       = case when (m->>'ok')::boolean then 'done' else 'error' end,
             result       = m->'result',
             error        = m->'error',
             completed_at = now()
       where job_id = (m->>'job_id')::bigint
         and installation_id = inst.installation_id;

    else -- 'event' or anything else: store raw
      insert into public.agent_events
        (installation_id, kind, channel, payload, ts)
      values
        (inst.installation_id, coalesce(m->>'kind','event'), m->>'channel', m, (m->>'ts')::bigint);
    end if;
  end loop;

  return jsonb_build_object('success', true);
end $$;

-- ---------------------------------------------------------------------
-- grants — anon/authenticated may CALL the functions only; table access
-- stays blocked by RLS.
-- ---------------------------------------------------------------------
revoke all on function public._agent_resolve(text) from public;
grant execute on function public.agent_pair(text, text, text, text) to anon, authenticated;
grant execute on function public.agent_poll(text, int) to anon, authenticated;
grant execute on function public.agent_push(text, jsonb) to anon, authenticated;

-- ---------------------------------------------------------------------
-- DEV SEED — one pairing code for the first end-to-end test.
-- The portal will mint codes itself later; this row is temporary.
-- ---------------------------------------------------------------------
insert into public.pairing_codes (code, expires_at)
values ('HBD-DEVTEST', now() + interval '30 days')
on conflict (code) do nothing;
