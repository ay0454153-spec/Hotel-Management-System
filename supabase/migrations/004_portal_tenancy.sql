-- 004_portal_tenancy.sql
-- Portal tenancy: businesses + members, business_id on all agent tables,
-- portal-facing RPCs (membership-checked), installation_status shadow table
-- for Realtime (full-row broadcasts would leak installation_token_hash),
-- and the agent_pair business_id stamp.
-- Column names corrected vs the website-repo plan — verified against 001.
-- Idempotent; safe to re-run.

begin;
create extension if not exists pgcrypto;

-- ── 1. Tenancy tables ─────────────────────────────────────────
create table if not exists public.businesses (
  business_id uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(btrim(name)) between 2 and 80),
  created_by  uuid not null references auth.users(id),
  created_at  timestamptz not null default now()
);

create table if not exists public.business_members (
  business_id uuid not null references public.businesses on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  role        text not null check (role in ('owner','viewer')),
  created_at  timestamptz not null default now(),
  primary key (business_id, user_id)
);
create index if not exists business_members_user_idx on public.business_members (user_id);

-- ── 2. business_id columns on existing tables ─────────────────
alter table public.installations
  add column if not exists business_id uuid references public.businesses on delete set null;
alter table public.pairing_codes
  add column if not exists business_id uuid references public.businesses on delete cascade,
  add column if not exists created_by  uuid references auth.users(id);
alter table public.agent_jobs
  add column if not exists business_id  uuid references public.businesses,
  add column if not exists requested_by uuid references auth.users(id);
alter table public.agent_events
  add column if not exists business_id uuid;
alter table public.audit_log
  add column if not exists business_id uuid;

create index if not exists installations_bid_idx on public.installations (business_id);
create index if not exists agent_jobs_bid_idx    on public.agent_jobs (business_id);
create index if not exists agent_jobs_req_idx    on public.agent_jobs (requested_by, created_at desc);
create index if not exists agent_events_bid_idx  on public.agent_events (business_id, received_at desc);

-- ── 3. installation_status shadow table (Realtime-safe) ───────
-- Realtime postgres_changes broadcasts FULL rows — column grants can't
-- strip installation_token_hash. Portal subscribes to THIS table instead.
create table if not exists public.installation_status (
  installation_id uuid primary key references public.installations(installation_id) on delete cascade,
  business_id     uuid,
  status          text not null,
  hostname        text,
  app_version     text,
  platform        text,
  last_seen_at    timestamptz,
  last_heartbeat  jsonb,
  updated_at      timestamptz not null default now()
);

create or replace function public.sync_installation_status() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.installation_status
    (installation_id, business_id, status, hostname, app_version, platform, last_seen_at, last_heartbeat, updated_at)
  values
    (new.installation_id, new.business_id, new.status, new.hostname, new.app_version, new.platform, new.last_seen_at, new.last_heartbeat, now())
  on conflict (installation_id) do update set
    business_id    = excluded.business_id,
    status         = excluded.status,
    hostname       = excluded.hostname,
    app_version    = excluded.app_version,
    platform       = excluded.platform,
    last_seen_at   = excluded.last_seen_at,
    last_heartbeat = excluded.last_heartbeat,
    updated_at     = now();
  return new;
end $$;

drop trigger if exists trg_inst_status on public.installations;
create trigger trg_inst_status
  after insert or update on public.installations
  for each row execute function public.sync_installation_status();

-- backfill existing installations
insert into public.installation_status
  (installation_id, business_id, status, hostname, app_version, platform, last_seen_at, last_heartbeat)
select installation_id, business_id, status, hostname, app_version, platform, last_seen_at, last_heartbeat
  from public.installations
on conflict (installation_id) do nothing;

-- ── 4. Membership helpers (SECURITY DEFINER — avoids RLS
--       recursion on business_members inside policies) ─────────
create or replace function public.my_business_ids() returns setof uuid
language sql stable security definer set search_path = public as
$$ select business_id from public.business_members where user_id = auth.uid() $$;

create or replace function public.is_member(p_business uuid, p_owner_only boolean default false) returns boolean
language sql stable security definer set search_path = public as
$$ select exists (select 1 from public.business_members
                  where business_id = p_business and user_id = auth.uid()
                    and (not p_owner_only or role = 'owner')) $$;

-- ── 5. business_id stamp for agent writes ─────────────────────
-- agent_poll/agent_push don't know business_id — stamp from installation.
create or replace function public.stamp_business_id() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.business_id is null and new.installation_id is not null then
    select business_id into new.business_id
      from public.installations
     where installation_id = new.installation_id;
  end if;
  return new;
end $$;

drop trigger if exists trg_events_bid on public.agent_events;
create trigger trg_events_bid before insert on public.agent_events
  for each row execute function public.stamp_business_id();
drop trigger if exists trg_jobs_bid on public.agent_jobs;
create trigger trg_jobs_bid before insert on public.agent_jobs
  for each row execute function public.stamp_business_id();
drop trigger if exists trg_audit_bid on public.audit_log;
create trigger trg_audit_bid before insert on public.audit_log
  for each row execute function public.stamp_business_id();

-- ── 6. RLS ────────────────────────────────────────────────────
alter table public.businesses          enable row level security;
alter table public.business_members    enable row level security;
alter table public.installation_status enable row level security;

drop policy if exists p_sel on public.businesses;
create policy p_sel on public.businesses       for select to authenticated using (business_id in (select public.my_business_ids()));
drop policy if exists p_sel on public.business_members;
create policy p_sel on public.business_members for select to authenticated using (business_id in (select public.my_business_ids()));
drop policy if exists p_sel on public.installations;
create policy p_sel on public.installations    for select to authenticated using (business_id in (select public.my_business_ids()));
drop policy if exists p_sel on public.installation_status;
create policy p_sel on public.installation_status for select to authenticated using (business_id in (select public.my_business_ids()));
drop policy if exists p_sel on public.agent_jobs;
create policy p_sel on public.agent_jobs       for select to authenticated using (business_id in (select public.my_business_ids()));
drop policy if exists p_sel on public.agent_events;
create policy p_sel on public.agent_events     for select to authenticated using (business_id in (select public.my_business_ids()));
drop policy if exists p_sel on public.pairing_codes;
create policy p_sel on public.pairing_codes    for select to authenticated using (business_id in (select public.my_business_ids()));
drop policy if exists p_sel on public.audit_log;
create policy p_sel on public.audit_log        for select to authenticated using (business_id in (select public.my_business_ids()));

-- Defense in depth: no direct writes for portal roles; hide token hash.
revoke insert, update, delete on public.businesses, public.business_members,
  public.installations, public.installation_status, public.agent_jobs,
  public.agent_events, public.pairing_codes, public.audit_log
  from anon, authenticated;
revoke select on public.installations from anon, authenticated;
grant select (installation_id, business_id, status, paired_at, last_seen_at,
              last_heartbeat, machine_id, hostname, app_version, platform,
              business_label)
  on public.installations to authenticated;
grant select on public.installation_status, public.businesses, public.business_members to authenticated;

-- ── 7. Portal RPCs — SECURITY DEFINER, auth.uid() checked FIRST ──

create or replace function public.portal_create_business(p_name text)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  bid uuid;
begin
  if uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if (select count(*) from public.business_members
       where user_id = uid and role = 'owner') >= 3 then
    raise exception 'business limit reached' using errcode = 'P0001';
  end if;
  insert into public.businesses (name, created_by) values (btrim(p_name), uid)
    returning business_id into bid;
  insert into public.business_members (business_id, user_id, role) values (bid, uid, 'owner');
  insert into public.audit_log (business_id, actor, action, detail)
    values (bid, 'portal:' || uid, 'business.create', jsonb_build_object('name', p_name));
  return bid;
end $$;

create or replace function public.portal_mint_pairing_code(p_business_id uuid default null)
returns table(code text, expires_at timestamptz)
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  bid uuid := p_business_id;
  v_code text;
  tries int := 0;
  alphabet text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
begin
  if uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;

  if bid is null then
    select business_id into bid from public.business_members
     where user_id = uid and role = 'owner';
    if bid is null then raise exception 'no owned business' using errcode = '42501'; end if;
  end if;

  if not public.is_member(bid, true) then
    raise exception 'not a member' using errcode = '42501';
  end if;

  if (select count(*) from public.pairing_codes
       where business_id = bid and used_at is null and expires_at > now()) >= 10 then
    raise exception 'code limit reached' using errcode = 'P0001';
  end if;

  loop
    tries := tries + 1;
    if tries > 10 then raise exception 'code generation failed' using errcode = 'P0001'; end if;
    select 'HBD-' || string_agg(substr(alphabet, 1 + (get_byte(g,0) % 29), 1), '')
      into v_code
      from (select gen_random_bytes(8) g) t;
    begin
      insert into public.pairing_codes (code, business_id, created_by, expires_at)
      values (v_code, bid, uid, now() + interval '24 hours');
      exit;
    exception when unique_violation then
      -- retry with fresh entropy
    end;
  end loop;

  insert into public.audit_log (business_id, actor, action, detail)
    values (bid, 'portal:' || uid, 'code.mint', jsonb_build_object('code', v_code));

  return query select v_code, now() + interval '24 hours';
end $$;

create or replace function public.portal_revoke_pairing_code(p_code text)
returns void
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  pc  public.pairing_codes;
begin
  if uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  select * into pc from public.pairing_codes where code = upper(trim(p_code)) for update;
  if not found then raise exception 'code not found' using errcode = 'P0001'; end if;
  if not public.is_member(pc.business_id, true) then
    raise exception 'not a member' using errcode = '42501';
  end if;
  update public.pairing_codes set expires_at = now() where code = pc.code;
  insert into public.audit_log (business_id, actor, action, detail)
    values (pc.business_id, 'portal:' || uid, 'code.revoke', jsonb_build_object('code', pc.code));
end $$;

create or replace function public.portal_enqueue_job(
  p_installation_id uuid,
  p_channel         text,
  p_args            jsonb default '[]'::jsonb
) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  uid  uuid := auth.uid();
  inst public.installations;
  jid  bigint;
  v_args jsonb := coalesce(p_args, '[]'::jsonb);
  WHITELIST constant text[] := array[
    'help:getDiagnostics','help:getAboutInfo','license:getStatus',
    'lan:maintenanceStatus','db:health',
    'reports:dashboard','reports:endOfDay','reports:salesByDate',
    'shifts:getStats','shifts:getHistory','shifts:getCurrent',
    'inventory:getAll',
    'billing:getKhataSummary','billing:getKhataBills',
    'billing:getByDateRange','billing:getTodayStats'
  ];
begin
  if uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;

  select * into inst from public.installations where installation_id = p_installation_id;
  if not found then raise exception 'installation not found' using errcode = 'P0001'; end if;
  if not public.is_member(inst.business_id) then
    raise exception 'not a member' using errcode = '42501';
  end if;
  if inst.status = 'revoked' then raise exception 'installation revoked' using errcode = 'P0001'; end if;

  if not (p_channel = any(WHITELIST)) then
    raise exception 'channel not allowed' using errcode = '22023';
  end if;
  if jsonb_typeof(v_args) <> 'array' or pg_column_size(v_args) > 2048 then
    raise exception 'bad args' using errcode = '22023';
  end if;

  if (select count(*) from public.agent_jobs
       where requested_by = uid and created_at > now() - interval '1 hour') >= 60 then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;
  if (select count(*) from public.agent_jobs
       where installation_id = p_installation_id and status = 'pending') >= 20 then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

  -- Dedupe: identical pending/delivered job within 60s → return existing.
  select job_id into jid from public.agent_jobs
   where installation_id = p_installation_id
     and channel = p_channel
     and args is not distinct from v_args
     and status in ('pending','delivered')
     and created_at > now() - interval '60 seconds'
   limit 1;
  if jid is not null then return jid; end if;

  insert into public.agent_jobs (installation_id, channel, args, status, business_id, requested_by)
  values (p_installation_id, p_channel, v_args, 'pending', inst.business_id, uid)
  returning job_id into jid;

  insert into public.audit_log (business_id, installation_id, actor, action, detail)
    values (inst.business_id, p_installation_id, 'portal:' || uid, 'job.enqueue',
            jsonb_build_object('channel', p_channel));
  return jid;
end $$;

create or replace function public.portal_get_job(p_job_id bigint)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  j   public.agent_jobs;
begin
  if uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  select * into j from public.agent_jobs where job_id = p_job_id;
  if not found then raise exception 'job not found' using errcode = 'P0001'; end if;
  if not public.is_member(j.business_id) then
    raise exception 'not a member' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'job_id', j.job_id, 'installation_id', j.installation_id,
    'channel', j.channel, 'args', j.args, 'status', j.status,
    'result', j.result, 'error', j.error,
    'created_at', j.created_at, 'delivered_at', j.delivered_at,
    'completed_at', j.completed_at
  );
end $$;

create or replace function public.portal_revoke_installation(p_installation_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  uid  uuid := auth.uid();
  inst public.installations;
begin
  if uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  select * into inst from public.installations where installation_id = p_installation_id for update;
  if not found then raise exception 'installation not found' using errcode = 'P0001'; end if;
  if not public.is_member(inst.business_id, true) then
    raise exception 'not a member' using errcode = '42501';
  end if;
  update public.installations set status = 'revoked'
   where installation_id = p_installation_id;
  update public.agent_jobs set status = 'error', error = '"installation revoked"'::jsonb, completed_at = now()
   where installation_id = p_installation_id and status in ('pending','delivered');
  insert into public.audit_log (business_id, installation_id, actor, action)
    values (inst.business_id, p_installation_id, 'portal:' || uid, 'installation.revoke');
end $$;

-- Grants: portal RPCs callable by authenticated ONLY.
revoke all on function public.portal_create_business(text) from public, anon;
revoke all on function public.portal_mint_pairing_code(uuid) from public, anon;
revoke all on function public.portal_revoke_pairing_code(text) from public, anon;
revoke all on function public.portal_enqueue_job(uuid, text, jsonb) from public, anon;
revoke all on function public.portal_get_job(bigint) from public, anon;
revoke all on function public.portal_revoke_installation(uuid) from public, anon;
revoke all on function public.my_business_ids() from public, anon;
revoke all on function public.is_member(uuid, boolean) from public, anon;
revoke all on function public.sync_installation_status() from public, anon;
revoke all on function public.stamp_business_id() from public, anon;

grant execute on function public.portal_create_business(text) to authenticated;
grant execute on function public.portal_mint_pairing_code(uuid) to authenticated;
grant execute on function public.portal_revoke_pairing_code(text) to authenticated;
grant execute on function public.portal_enqueue_job(uuid, text, jsonb) to authenticated;
grant execute on function public.portal_get_job(bigint) to authenticated;
grant execute on function public.portal_revoke_installation(uuid) to authenticated;
grant execute on function public.my_business_ids() to authenticated;
grant execute on function public.is_member(uuid, boolean) to authenticated;

-- ── 8. agent_pair amendment — stamp business_id from the code ──
-- Same signature/return as 001 (named-param RPC + grants preserved).
create or replace function public.agent_pair(
  p_pairing_code text,
  p_machine_id   text,
  p_hostname     text,
  p_app_version  text
) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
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
    (installation_token_hash, machine_id, hostname, app_version, business_id)
  values
    (encode(digest(tok, 'sha256'), 'hex'), p_machine_id, p_hostname, p_app_version, pc.business_id)
  returning installation_id into iid;

  update public.pairing_codes
     set used_at = now(), installation_id = iid
   where code = pc.code;

  insert into public.audit_log (installation_id, business_id, actor, action, detail)
  values (iid, pc.business_id, 'agent', 'paired',
          jsonb_build_object('hostname', p_hostname, 'machine_id', p_machine_id));

  return jsonb_build_object(
    'success', true,
    'installation_id', iid,
    'installation_token', tok
  );
end $$;

-- ── 9. Realtime — shadow table + jobs only (never installations) ──
alter table public.installation_status replica identity full;
alter table public.agent_jobs          replica identity full;
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (select 1 from pg_publication_tables
                    where pubname = 'supabase_realtime' and schemaname='public' and tablename='installation_status') then
      alter publication supabase_realtime add table public.installation_status;
    end if;
    if not exists (select 1 from pg_publication_tables
                    where pubname = 'supabase_realtime' and schemaname='public' and tablename='agent_jobs') then
      alter publication supabase_realtime add table public.agent_jobs;
    end if;
  else
    raise notice 'supabase_realtime publication not found — enable Realtime in dashboard';
  end if;
end $$;

-- ── 10. Retention / hygiene (requires pg_cron enabled) ─────────
do $cron$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('hbd_events_14d', '17 3 * * *',
      $$delete from public.agent_events where received_at < now() - interval '14 days'$$);
    perform cron.schedule('hbd_jobs_30d', '27 3 * * *',
      $$delete from public.agent_jobs where status in ('done','error') and completed_at < now() - interval '30 days'$$);
    perform cron.schedule('hbd_jobs_expire', '*/10 * * * *',
      $$update public.agent_jobs set status='error', error='"expired"'::jsonb, completed_at=now()
         where status='pending' and created_at < now() - interval '24 hours'$$);
    perform cron.schedule('hbd_jobs_requeue', '* * * * *',
      $$update public.agent_jobs set status='pending'
         where status='delivered' and delivered_at < now() - interval '5 minutes'$$);
  else
    raise notice 'pg_cron not enabled — enable in Dashboard → Database → Extensions, then re-run this section';
  end if;
end $cron$;

NOTIFY pgrst, 'reload schema';
commit;
