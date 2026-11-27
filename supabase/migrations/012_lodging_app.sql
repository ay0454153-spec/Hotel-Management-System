-- 012_lodging_app.sql
-- Lodging app joins the agent protocol. Same project, same tables — the
-- Lodging desk pairs through the SAME pairing-code flow, so the server must
-- know which app a token belongs to and accept lodging:* job channels.
--
--   1. installations.app_type           — 'pos' (default) | 'lodging'
--   2. installation_status.app_type     — synced by the status trigger
--   3. agent_pair                       — gains p_app_type (default 'pos',
--      POS agents unchanged — named-arg calls resolve to the defaulted sig)
--   4. portal_enqueue_job               — WHITELIST now mirrors BOTH
--      electron/cloud/jobs.js files: 41 POS + 47 lodging channels
--   5. portal_live_input                — owner-only remote-control lane.
--      Input is a job ('cloud:remoteInput') enqueued ONLY while a live
--      session is open — mirrors stream:*'s dedicated-RPC pattern instead
--      of going through the generic whitelist.
--
-- Apply BEFORE shipping the Lodging build, or pairing hits 'channel not
-- allowed' (22023) / 'installation not found'.

begin;

-- ── 1. app_type on installations + shadow ───────────────────────
alter table public.installations
  add column if not exists app_type text not null default 'pos'
  check (app_type in ('pos','lodging'));

alter table public.installation_status
  add column if not exists app_type text not null default 'pos';

-- status trigger must carry app_type through
create or replace function public.sync_installation_status() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.installation_status
    (installation_id, business_id, status, hostname, app_version, platform,
     app_type, last_seen_at, last_heartbeat, updated_at)
  values
    (new.installation_id, new.business_id, new.status, new.hostname,
     new.app_version, new.platform, new.app_type, new.last_seen_at,
     new.last_heartbeat, now())
  on conflict (installation_id) do update set
    business_id    = excluded.business_id,
    status         = excluded.status,
    hostname       = excluded.hostname,
    app_version    = excluded.app_version,
    platform       = excluded.platform,
    app_type       = excluded.app_type,
    last_seen_at   = excluded.last_seen_at,
    last_heartbeat = excluded.last_heartbeat,
    updated_at     = now();
  return new;
end $$;

-- backfill the shadow for existing rows
update public.installation_status s
   set app_type = i.app_type
  from public.installations i
 where s.installation_id = i.installation_id;

-- portal may read app_type (column grant adds to 004's column list)
grant select (app_type) on public.installations to authenticated;

-- ── 2. agent_pair — + p_app_type, defaulted (drop old sig so the
--       replaced function IS the new one; old grants die with it) ──
drop function if exists public.agent_pair(text, text, text, text);

create function public.agent_pair(
  p_pairing_code text,
  p_machine_id   text,
  p_hostname     text,
  p_app_version  text,
  p_app_type     text default 'pos'
) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  pc    public.pairing_codes;
  tok   text;
  iid   uuid;
  v_type text := coalesce(nullif(lower(btrim(p_app_type)), ''), 'pos');
begin
  if v_type not in ('pos','lodging') then
    return jsonb_build_object('success', false, 'error', 'Unknown app type');
  end if;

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
    (installation_token_hash, machine_id, hostname, app_version, business_id, app_type)
  values
    (encode(digest(tok, 'sha256'), 'hex'), p_machine_id, p_hostname,
     p_app_version, pc.business_id, v_type)
  returning installation_id into iid;

  update public.pairing_codes
     set used_at = now(), installation_id = iid
   where code = pc.code;

  insert into public.audit_log (installation_id, business_id, actor, action, detail)
  values (iid, pc.business_id, 'agent', 'paired',
          jsonb_build_object('hostname', p_hostname, 'machine_id', p_machine_id,
                             'app_type', v_type));

  return jsonb_build_object(
    'success', true,
    'installation_id', iid,
    'installation_token', tok
  );
end $$;

revoke all on function public.agent_pair(text, text, text, text, text) from public;
grant execute on function public.agent_pair(text, text, text, text, text)
  to anon, authenticated;

-- ── 3. portal_enqueue_job — combined POS + lodging whitelist ────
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
  -- MUST mirror BOTH electron/cloud/jobs.js files 1:1 — POS (41) then
  -- lodging (47). All read-only. stream:* and cloud:remoteInput stay OUT —
  -- they ride dedicated owner-gated RPCs (008_live_screen + §4 here).
  WHITELIST constant text[] := array[
    -- POS (mirrors hotelbardost-app electron/cloud/jobs.js)
    'help:getDiagnostics','help:getAboutInfo','license:getStatus',
    'lan:maintenanceStatus','db:health',
    'reports:dashboard','reports:endOfDay','reports:salesByDate',
    'reports:paymentMethods','reports:topProducts','reports:categoryRevenue',
    'reports:inventoryValue','reports:liquorMargin','reports:rateChanges',
    'reports:vat','reports:tpSales',
    'shifts:getStats','shifts:getHistory','shifts:getCurrent',
    'inventory:getAll',
    'billing:getKhataSummary','billing:getKhataBills',
    'billing:getKhataCollections',
    'billing:getByDateRange','billing:getTodayStats',
    'recon:getStatus',
    'expenses:getAll','expenses:getCategories','expenses:getById',
    'expenses:getSummary',
    'purchases:getAll','purchases:getById','purchases:lastRates',
    'purchases:getSuppliers',
    'excise:getDailyRegister','excise:getMonthlyStatement',
    'excise:getDateRange','excise:getChatai','excise:getFLR4',
    'excise:getLitreStatement','excise:scmSalesPreview',
    -- Lodging (mirrors lodging repo electron/cloud/jobs.js — read-only)
    'license:status',
    'lodging:isEnabled','lodging:plannedRooms','lodging:backupHealth',
    'lodging:nightAuditStatus','lodging:getSetting',
    'lodging:listRooms','lodging:listRoomTypes','lodging:roomTaxRule',
    'lodging:rateOverrides','lodging:promos','lodging:longStay',
    'lodging:tapeChart','lodging:availability',
    'lodging:hkBoard','lodging:hkChecklist','lodging:hkDiscrepancies',
    'lodging:listStays','lodging:getStayDetail','lodging:folioLines',
    'lodging:checkoutPreview','lodging:groupStatement',
    'lodging:listGuests','lodging:getGuest',
    'lodging:listReservations','lodging:getReservation','lodging:arrivingToday',
    'lodging:assignableRooms','lodging:listPrecheckin',
    'lodging:listExpenses','lodging:expenseSummary','lodging:expenseCategories',
    'lodging:receivableAgeing',
    'lodging:listPostings','lodging:getPostingStatus','lodging:listChargeableStays',
    'lodging:dailyReport','lodging:rangeReport','lodging:guestRegister',
    'lodging:foreignRegister','lodging:gstMonthly','lodging:bookingSources',
    'lodging:hkReport','lodging:shiftHandover','lodging:listAudit',
    'lodging:listStaffUsers','lodging:authState'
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

-- ── 4. portal_live_input — owner-only remote-control lane ───────
-- Remote input is control, not a read: it rides the SAME rules as
-- portal_live_start — owner role, live session only, dedicated insert
-- (never the generic whitelist). The agent double-checks that its own
-- stream session is open before applying a single event.
create or replace function public.portal_live_input(
  p_session_id uuid,
  p_events     jsonb
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  s   public.live_sessions;
begin
  if uid is null then
    return jsonb_build_object('error', 'not_authenticated');
  end if;
  select * into s from public.live_sessions
   where session_id = p_session_id;
  if not found then
    return jsonb_build_object('error', 'not_found');
  end if;
  -- owner-only — same posture as starting the view itself
  if not public.is_member(s.business_id, true) then
    return jsonb_build_object('error', 'not_a_member');
  end if;
  if s.state <> 'live' then
    return jsonb_build_object('error', 'not_live');
  end if;
  -- bound the batch: ≤50 events, ≤16KB — portal sends per-gesture bursts
  if jsonb_typeof(p_events) <> 'array'
     or jsonb_array_length(p_events) = 0
     or jsonb_array_length(p_events) > 50
     or pg_column_size(p_events) > 16384 then
    return jsonb_build_object('error', 'bad_events');
  end if;

  insert into public.agent_jobs
    (installation_id, channel, args, status, business_id, requested_by)
  values
    (s.installation_id, 'cloud:remoteInput',
     jsonb_build_object('session_id', s.session_id, 'events', p_events),
     'pending', s.business_id, uid);
  return jsonb_build_object('success', true,
                            'events', jsonb_array_length(p_events));
end $$;

grant execute on function public.portal_live_input(uuid, jsonb) to authenticated;

NOTIFY pgrst, 'reload schema';
commit;
