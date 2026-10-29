-- 005_cloud_backup_archives.sql
-- Durable cloud backup: resumable chunked upload sessions, verified
-- archives, self-revoke, lazy job requeue (pg_cron is NOT installed on
-- this project — verified 2026-10-27), portal archive reads, and
-- service-role-only business provisioning.
--
-- Auth model matches 001/004: anon key in headers is public; the real
-- credential is the installation token, resolved by _agent_resolve via
-- its sha256 hash. All functions SECURITY DEFINER; tables stay RLS-locked.
-- Idempotent; safe to re-run.

begin;
create extension if not exists pgcrypto;

-- ── 1. Archive upload sessions (in-flight transfers) ──────────
-- Whole-file bytea accumulation keeps resume state server-side; SQLite
-- POS backups are small (MBs). Sessions older than 24h are lazily expired.
create table if not exists public.archive_sessions (
  session_id      uuid primary key default gen_random_uuid(),
  installation_id uuid not null references public.installations(installation_id) on delete cascade,
  business_id     uuid,
  upload_id       text not null,          -- client cloud_uploads.upload_id (idempotency key)
  file_name       text,
  file_size       bigint,
  sha256          text,
  encrypted       boolean not null default false,
  kind            text,
  shift_id        integer,
  business_date   text,
  data            bytea not null default '',
  state           text not null default 'open' check (state in ('open','committed','expired','corrupt')),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (installation_id, upload_id)
);
create index if not exists archive_sessions_inst_idx on public.archive_sessions (installation_id, state);

-- ── 2. Verified archives ──────────────────────────────────────
-- 'acked' = bytes received + sha256 match. 'verified' = independent
-- validation passed (archive verifier worker / materializer).
-- 'restore_validated' = dry-restore drill succeeded.
create table if not exists public.archives (
  archive_id      uuid primary key default gen_random_uuid(),
  installation_id uuid not null references public.installations(installation_id) on delete cascade,
  business_id     uuid,
  upload_id       text not null,
  file_name       text,
  file_size       bigint,
  sha256          text,
  encrypted       boolean not null default false,
  kind            text,
  shift_id        integer,
  business_date   text,
  data            bytea not null,
  state           text not null default 'acked' check (state in ('acked','verified','restore_validated','corrupt')),
  structural_ok   boolean,               -- SQL-level SQLite magic/page check
  verified_at     timestamptz,
  verified_detail jsonb,
  created_at      timestamptz not null default now(),
  unique (installation_id, upload_id)
);
create index if not exists archives_bid_idx on public.archives (business_id, created_at desc);
create index if not exists archives_inst_idx on public.archives (installation_id, created_at desc);

alter table public.archive_sessions enable row level security;
alter table public.archives          enable row level security;

-- No direct table access — every read/write goes through SECURITY
-- DEFINER RPCs that enforce membership/token checks themselves.
do $$ begin
  if not exists (select 1 from pg_policies where tablename='archive_sessions' and policyname='p_sel') then
    create policy p_sel on public.archive_sessions for select using (false);
  end if;
  if not exists (select 1 from pg_policies where tablename='archives' and policyname='p_sel') then
    create policy p_sel on public.archives for select using (false);
  end if;
end $$;

-- ── 3. agent_archive_begin — idempotent upload start/resume ───
create or replace function public.agent_archive_begin(
  p_token        text,
  p_upload_id    text,
  p_file_name    text,
  p_file_size    bigint,
  p_sha256       text,
  p_encrypted    boolean default false,
  p_kind         text default 'shift_close',
  p_shift_id     integer default null,
  p_business_date text default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  inst public.installations;
  sess public.archive_sessions;
  arch public.archives;
begin
  inst := public._agent_resolve(p_token);

  if p_upload_id is null or length(p_upload_id) < 8 then
    return jsonb_build_object('error', 'upload_id required');
  end if;
  if p_file_size is null or p_file_size <= 0 or p_file_size > 268435456 then -- 256MB cap
    return jsonb_build_object('error', 'invalid file_size');
  end if;
  if p_sha256 is null or p_sha256 !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('error', 'invalid sha256');
  end if;

  -- Idempotent: same upload already archived → dedupe signal.
  select * into arch from public.archives
   where installation_id = inst.installation_id and upload_id = p_upload_id;
  if found then
    return jsonb_build_object('already_done', true, 'archive_id', arch.archive_id,
                              'archive_state', arch.state);
  end if;

  -- Resume: existing open session returns its server-side byte count.
  select * into sess from public.archive_sessions
   where installation_id = inst.installation_id and upload_id = p_upload_id
     and state = 'open';
  if found then
    return jsonb_build_object('session_id', sess.session_id,
                              'bytes_received', octet_length(sess.data));
  end if;

  insert into public.archive_sessions
    (installation_id, business_id, upload_id, file_name, file_size, sha256,
     encrypted, kind, shift_id, business_date)
  values
    (inst.installation_id, inst.business_id, p_upload_id, p_file_name, p_file_size,
     p_sha256, coalesce(p_encrypted,false), p_kind, p_shift_id, p_business_date)
  returning * into sess;

  return jsonb_build_object('session_id', sess.session_id, 'bytes_received', 0);
end $$;

-- ── 4. agent_archive_chunk — sequential append, offset-checked ─
create or replace function public.agent_archive_chunk(
  p_token      text,
  p_session_id uuid,
  p_offset     bigint,
  p_data_b64   text
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  inst public.installations;
  sess public.archive_sessions;
  chunk bytea;
begin
  inst := public._agent_resolve(p_token);

  select * into sess from public.archive_sessions
   where session_id = p_session_id and installation_id = inst.installation_id
   for update;
  if not found then
    return jsonb_build_object('error', 'session_not_found');
  end if;
  if sess.state <> 'open' then
    return jsonb_build_object('error', 'session_closed', 'bytes_received', octet_length(sess.data));
  end if;
  if sess.updated_at < now() - interval '24 hours' then
    update public.archive_sessions set state='expired', updated_at=now()
     where session_id = sess.session_id;
    return jsonb_build_object('error', 'session_expired', 'bytes_received', 0);
  end if;

  if p_offset is null or p_offset <> octet_length(sess.data) then
    -- Lost-ack resume: server tells the client where to continue from.
    return jsonb_build_object('error', 'offset_mismatch',
                              'bytes_received', octet_length(sess.data));
  end if;

  begin
    chunk := decode(p_data_b64, 'base64');
  exception when others then
    return jsonb_build_object('error', 'bad_base64');
  end;
  if octet_length(chunk) > 2097152 then
    return jsonb_build_object('error', 'chunk_too_large');
  end if;
  if octet_length(sess.data) + octet_length(chunk) > sess.file_size then
    return jsonb_build_object('error', 'over_file_size');
  end if;

  update public.archive_sessions
     set data = data || chunk, updated_at = now()
   where session_id = sess.session_id;

  return jsonb_build_object('bytes_received', octet_length(sess.data) + octet_length(chunk));
end $$;

-- ── 5. agent_archive_commit — hash-verify, archive, dedupe ────
create or replace function public.agent_archive_commit(
  p_token      text,
  p_session_id uuid
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  inst public.installations;
  sess public.archive_sessions;
  arch public.archives;
  sha  text;
  structural boolean;
begin
  inst := public._agent_resolve(p_token);

  select * into sess from public.archive_sessions
   where session_id = p_session_id and installation_id = inst.installation_id
   for update;
  if not found then
    return jsonb_build_object('error', 'session_not_found');
  end if;

  if octet_length(sess.data) <> sess.file_size then
    return jsonb_build_object('error', 'incomplete',
                              'bytes_received', octet_length(sess.data),
                              'expected', sess.file_size);
  end if;

  sha := encode(digest(sess.data, 'sha256'), 'hex');
  if sha <> sess.sha256 then
    update public.archive_sessions set state='corrupt', updated_at=now()
     where session_id = sess.session_id;
    return jsonb_build_object('sha_ok', false, 'error', 'sha256_mismatch',
                              'computed', sha);
  end if;

  -- Structural sanity (SQLite magic 'SQLite format 3\0' at offset 0 for
  -- plaintext archives; encrypted payloads skip this — the verifier
  -- decrypts and checks properly). Compare raw bytea — the trailing NUL
  -- makes text decoding unsafe.
  structural := sess.encrypted or
    substring(sess.data for 16) = decode('53514c69746520666f726d6174203300', 'hex');

  insert into public.archives
    (installation_id, business_id, upload_id, file_name, file_size, sha256,
     encrypted, kind, shift_id, business_date, data, state, structural_ok)
  values
    (sess.installation_id, sess.business_id, sess.upload_id, sess.file_name,
     sess.file_size, sess.sha256, sess.encrypted, sess.kind, sess.shift_id,
     sess.business_date, sess.data,
     case when structural then 'acked' else 'corrupt' end, structural)
  on conflict (installation_id, upload_id) do nothing
  returning * into arch;

  if arch.archive_id is null then
    select * into arch from public.archives
     where installation_id = sess.installation_id and upload_id = sess.upload_id;
  end if;

  update public.archive_sessions
     set state='committed', data='', updated_at=now()  -- free the staged bytes
   where session_id = sess.session_id;

  insert into public.audit_log (installation_id, actor, action, detail, business_id)
  values (inst.installation_id, 'agent', 'archive_committed',
          jsonb_build_object('archive_id', arch.archive_id, 'file_size', sess.file_size,
                             'kind', sess.kind, 'structural_ok', structural),
          sess.business_id);

  return jsonb_build_object('archive_id', arch.archive_id, 'sha_ok', true,
                            'structural_ok', structural, 'state', arch.state);
end $$;

-- ── 6. agent_archive_status — resume + verify-state mirror ────
create or replace function public.agent_archive_status(
  p_token      text,
  p_upload_id  text default null,
  p_archive_id uuid default null,
  p_session_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  inst public.installations;
  sess public.archive_sessions;
  arch public.archives;
begin
  inst := public._agent_resolve(p_token);

  if p_archive_id is not null or p_upload_id is not null then
    select * into arch from public.archives
     where installation_id = inst.installation_id
       and (archive_id = p_archive_id or upload_id = p_upload_id)
     limit 1;
    if found then
      return jsonb_build_object('archive_id', arch.archive_id,
                                'archive_state', arch.state,
                                'verified_at', arch.verified_at);
    end if;
  end if;

  if p_session_id is not null then
    select * into sess from public.archive_sessions
     where session_id = p_session_id and installation_id = inst.installation_id;
    if found then
      return jsonb_build_object('session_state', sess.state,
                                'bytes_received', octet_length(sess.data));
    end if;
  end if;

  return jsonb_build_object('archive_state', null, 'session_state', null);
end $$;

-- ── 7. agent_revoke_self — unpair revokes the server record ───
create or replace function public.agent_revoke_self(p_token text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  inst public.installations;
begin
  inst := public._agent_resolve(p_token);
  update public.installations
     set status = 'revoked', last_seen_at = now()
   where installation_id = inst.installation_id;
  insert into public.audit_log (installation_id, actor, action, detail, business_id)
  values (inst.installation_id, 'agent', 'self_revoked',
          jsonb_build_object('hostname', inst.hostname), inst.business_id);
  return jsonb_build_object('success', true);
end $$;

-- ── 8. agent_poll — lazy requeue (pg_cron absent on this project)
--      Requeue 'delivered' jobs untouched for >120s; sweep stale events.
create or replace function public.agent_poll(
  p_token   text,
  p_wait_ms int default 4000
) returns jsonb
-- statement_timeout re-asserted HERE (not just ALTER in 003): CREATE OR
-- REPLACE resets function-level SET properties — 005 silently reverted
-- 003's fix once already. The ~3s anon-role timeout kills the pg_sleep
-- wait loop at ~3.5s → every idle poll 500s and the agent reconnects.
language plpgsql security definer set search_path = public
  set statement_timeout = '10s' as $$
declare
  inst   public.installations;
  jobs   jsonb;
  waited int := 0;
  cap    int := least(greatest(coalesce(p_wait_ms, 4000), 0), 4000);
begin
  inst := public._agent_resolve(p_token);
  update public.installations set last_seen_at = now()
   where installation_id = inst.installation_id;

  -- pg_cron missing (verified live 2026-10-27): the agent's own poll loop
  -- is the only guaranteed timer — piggyback maintenance on it.
  update public.agent_jobs
     set status = 'pending', delivered_at = null
   where status = 'delivered'
     and delivered_at < now() - interval '120 seconds';
  delete from public.agent_events
   where id in (select id from public.agent_events
                where received_at < now() - interval '7 days' limit 500);
  delete from public.agent_jobs
   where job_id in (select job_id from public.agent_jobs
                    where status in ('done','error')
                      and completed_at < now() - interval '7 days' limit 500);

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

-- ── 9. portal_list_archives — member-checked archive index ────
create or replace function public.portal_list_archives(p_business_id uuid)
returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then
    return jsonb_build_object('error', 'not_authenticated');
  end if;
  if not public.is_member(p_business_id, false) then
    return jsonb_build_object('error', 'forbidden');
  end if;
  return coalesce((
    select jsonb_agg(a order by a.created_at desc) from (
      select archive_id, installation_id, upload_id, file_name, file_size,
             sha256, encrypted, kind, shift_id, business_date, state,
             structural_ok, verified_at, created_at
        from public.archives
       where business_id = p_business_id
       order by created_at desc limit 200
    ) a), '[]'::jsonb);
end $$;

-- ── 10. portal_get_archive — member-checked archive bytes ─────
-- Used by the archive materializer/verifier worker AND (later) portal
-- historical-report paths. Returns base64; callers must be members.
create or replace function public.portal_get_archive(p_archive_id uuid)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  arch public.archives;
begin
  if auth.uid() is null then
    return jsonb_build_object('error', 'not_authenticated');
  end if;
  select * into arch from public.archives where archive_id = p_archive_id;
  if not found then
    return jsonb_build_object('error', 'not_found');
  end if;
  if arch.business_id is null or not public.is_member(arch.business_id, false) then
    return jsonb_build_object('error', 'forbidden');
  end if;
  return jsonb_build_object(
    'archive_id', arch.archive_id, 'file_name', arch.file_name,
    'file_size', arch.file_size, 'sha256', arch.sha256,
    'encrypted', arch.encrypted, 'state', arch.state,
    'data_b64', encode(arch.data, 'base64'));
end $$;

-- ── 11. admin_create_business — service-role-only provisioning ─
-- Company-provisioned onboarding: customers NEVER self-create. The
-- admin route (holding service_role) calls this after inviting the user
-- via Supabase Auth admin API. Granted to service_role ONLY.
create or replace function public.admin_create_business(
  p_name     text,
  p_owner_id uuid
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  bid uuid;
begin
  if p_owner_id is null then
    return jsonb_build_object('error', 'owner_id required');
  end if;
  insert into public.businesses (name, created_by)
  values (p_name, p_owner_id)
  returning business_id into bid;
  insert into public.business_members (business_id, user_id, role)
  values (bid, p_owner_id, 'owner');
  insert into public.audit_log (actor, action, detail, business_id)
  values ('admin', 'business_provisioned',
          jsonb_build_object('name', p_name, 'owner_id', p_owner_id), bid);
  return jsonb_build_object('success', true, 'business_id', bid);
end $$;

-- admin_bind_installation: tie a paired installation to a business.
create or replace function public.admin_bind_installation(
  p_installation_id uuid,
  p_business_id     uuid
) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  update public.installations
     set business_id = p_business_id
   where installation_id = p_installation_id and status = 'active';
  if not found then
    return jsonb_build_object('error', 'installation_not_found');
  end if;
  insert into public.audit_log (installation_id, actor, action, detail, business_id)
  values (p_installation_id, 'admin', 'installation_bound',
          jsonb_build_object('business_id', p_business_id), p_business_id);
  return jsonb_build_object('success', true);
end $$;

-- ── 12. Dev-seed hygiene ──────────────────────────────────────
-- HBD-DEVTEST was consumed 2026-10-26 but its row still validates at
-- lookup — expire it so it can never be reused.
update public.pairing_codes
   set expires_at = now()
 where code = 'HBD-DEVTEST' and used_at is not null;

-- ── 13. Grants ────────────────────────────────────────────────
revoke all on function public.admin_create_business(text, uuid) from public;
revoke all on function public.admin_bind_installation(uuid, uuid) from public;
grant execute on function public.agent_archive_begin(text,text,text,bigint,text,boolean,text,integer,text) to anon, authenticated;
grant execute on function public.agent_archive_chunk(text,uuid,bigint,text) to anon, authenticated;
grant execute on function public.agent_archive_commit(text,uuid) to anon, authenticated;
grant execute on function public.agent_archive_status(text,text,uuid,uuid) to anon, authenticated;
grant execute on function public.agent_revoke_self(text) to anon, authenticated;
grant execute on function public.portal_list_archives(uuid) to authenticated;
grant execute on function public.portal_get_archive(uuid) to authenticated;
grant execute on function public.admin_create_business(text, uuid) to service_role;
grant execute on function public.admin_bind_installation(uuid, uuid) to service_role;
grant execute on function public.agent_poll(text, int) to anon, authenticated;

commit;
