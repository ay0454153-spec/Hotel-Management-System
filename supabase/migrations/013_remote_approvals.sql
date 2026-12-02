-- 013_remote_approvals.sql
-- Remote owner approvals — a staff member hits a PIN gate at the POS
-- (bill void / sales return / bill regenerate / unvoid / payment correction
-- / table force-reset / lodging kinds), taps "Ask owner remotely", the
-- request lands here, the owner approves/rejects in the portal, and the
-- decision rides agent_jobs back to the POS which then executes the gated
-- action locally.
--
-- Run in: Supabase dashboard → SQL Editor → paste → Run. Idempotent.
--
-- SYNCED WITH PROD 2026-12-02. This file reflects what is actually deployed
-- and verified end-to-end on the production project — including two runtime
-- bug fixes that never appeared in any migration file:
--   1. agent_resolve_token helper (the original deployed body referenced it
--      but nothing ever created it → PostgREST surfaced it as HTTP 404).
--   2. INSERT uses requested_by_name (the actual table column); the deployed
--      body briefly referenced a non-existent `requested_by` column.
--
-- Security model (same as 001/004):
--   * Agent authenticates by installation token via agent_resolve_token —
--     it may only INSERT requests for its own installation.
--   * Decisions are authenticated-member RPCs; DECIDING is owner-only
--     (is_member(bid, true)); members may only read.
--   * The decision is delivered to the POS as an agent_jobs row with
--     channel 'cloud:approvalDecision' — inserted directly here (not via
--     portal_enqueue_job, whose whitelist stays read-only by design).
--   * The approval row is the credential: the POS marks it consumed at
--     the gate, so each approval authorises exactly one execution.

-- ---------------------------------------------------------------------
-- table
-- ---------------------------------------------------------------------

create table if not exists public.approval_requests (
  request_id        uuid primary key default gen_random_uuid(),
  installation_id   uuid not null references public.installations(installation_id),
  business_id       uuid references public.businesses(business_id),
  kind              text not null,
  payload           jsonb not null,           -- {billId|tableId|folioId|reservationId|expenseId, ...}
  status            text not null default 'pending'
                    check (status in ('pending','approved','rejected','expired','consumed','executed','failed')),
  requested_by_name text,                     -- POS staff member who asked
  decided_by        uuid,                     -- auth.users id
  decided_by_name   text,
  decision_note     text,
  created_at        timestamptz not null default now(),
  decided_at        timestamptz
);

create index if not exists approval_requests_pending_idx
  on public.approval_requests (installation_id, status)
  where status = 'pending';
create index if not exists approval_requests_biz_idx
  on public.approval_requests (business_id, created_at desc);

alter table public.approval_requests enable row level security;

-- Members may read their own business's requests (owner decides via RPC).
drop policy if exists p_sel on public.approval_requests;
create policy p_sel on public.approval_requests for select to authenticated
  using (business_id in (select public.my_business_ids()));

-- ---------------------------------------------------------------------
-- agent_token_identity + agent_resolve_token — internal helper backing
-- the approval RPCs. Returns a composite (ok, installation_id, business_id)
-- instead of raising like _agent_resolve, so callers can answer with a
-- jsonb error instead of an HTTP error. NEVER grant to anon/authenticated:
-- SECURITY DEFINER callers execute it as the function owner.
-- ---------------------------------------------------------------------

do $$
begin
  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where t.typname = 'agent_token_identity' and n.nspname = 'public') then
    create type public.agent_token_identity as (
      ok              boolean,
      installation_id uuid,
      business_id     uuid
    );
  end if;
end $$;

create or replace function public.agent_resolve_token(p_token text)
returns public.agent_token_identity
language plpgsql security definer
set search_path = public, extensions as $$
declare
  iid uuid;
  bid uuid;
begin
  if p_token is null or length(p_token) < 10 then
    return row(false, null::uuid, null::uuid)::public.agent_token_identity;
  end if;

  select installation_id, business_id into iid, bid
    from public.installations
   where installation_token_hash = encode(digest(p_token, 'sha256'), 'hex')
     and status = 'active';

  if not found then
    return row(false, null::uuid, null::uuid)::public.agent_token_identity;
  end if;
  return row(true, iid, bid)::public.agent_token_identity;
end $$;

revoke all on function public.agent_resolve_token(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- agent_approval_request — POS agent posts a pending request.
-- Token-authed; installation identity comes from the token, never args.
-- Multi-kind: POS billing kinds + lodging kinds share the same lane.
-- Entity ids may be integers (POS bills) or uuids (lodging folios).
-- Dedupe is by business identity (kind + entity id), not full payload —
-- re-asking with a different reason must not spam the owner.
-- ---------------------------------------------------------------------
create or replace function public.agent_approval_request(
  p_token     text,
  p_kind      text,
  p_payload   jsonb default '{}'::jsonb,
  p_requester text default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  inst record;
  v_key text;
  v_existing record;
  v_id uuid;
  v_pending int;
begin
  inst := public.agent_resolve_token(p_token);
  if inst is null or not coalesce(inst.ok, false) then
    return jsonb_build_object('success', false, 'error', 'invalid token');
  end if;

  if p_payload is null then p_payload := '{}'::jsonb; end if;
  if octet_length(p_payload::text) > 4000 then
    return jsonb_build_object('success', false, 'error', 'payload too large');
  end if;

  v_key := case p_kind
    when 'bill_void'            then 'billId'
    when 'bill_unvoid'          then 'billId'
    when 'sales_return'         then 'billId'
    when 'bill_regenerate'      then 'billId'
    when 'payment_correction'   then 'billId'
    when 'table_force_reset'    then 'tableId'
    when 'folio_refund'         then 'folioId'
    when 'deposit_refund'       then 'reservationId'
    when 'deposit_forfeit'      then 'reservationId'
    when 'reservation_cancel'   then 'reservationId'
    when 'expense_void'         then 'expenseId'
    else null
  end;
  if v_key is null then
    return jsonb_build_object('success', false, 'error', 'unknown kind');
  end if;
  if not coalesce((p_payload->>v_key) ~ '^([0-9]+|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$', false) then
    return jsonb_build_object('success', false, 'error', 'payload needs ' || v_key);
  end if;

  -- Dedupe on business identity (kind + entity id): re-requesting the same
  -- bill/table/reservation with different reason text must not duplicate.
  select * into v_existing
  from public.approval_requests
  where installation_id = inst.installation_id
    and kind = p_kind
    and payload->>v_key = p_payload->>v_key
    and status = 'pending'
  limit 1;
  if found then
    return jsonb_build_object('success', true, 'request_id', v_existing.request_id, 'deduped', true);
  end if;

  select count(*) into v_pending
  from public.approval_requests
  where installation_id = inst.installation_id and status = 'pending';
  if v_pending >= 50 then
    return jsonb_build_object('success', false, 'error', 'too many pending approvals');
  end if;

  insert into public.approval_requests (
    installation_id, business_id, kind, payload, status, requested_by_name, created_at
  ) values (
    inst.installation_id, inst.business_id, p_kind, p_payload, 'pending',
    left(coalesce(p_requester,''), 120), now()
  ) returning request_id into v_id;

  insert into public.audit_log (installation_id, actor, action, detail)
  values (inst.installation_id, 'agent', 'approval_requested',
    jsonb_build_object('request_id', v_id, 'kind', p_kind));

  return jsonb_build_object('success', true, 'request_id', v_id, 'deduped', false);
end $$;

-- ---------------------------------------------------------------------
-- sweep_expired_approvals — marks pending requests older than 24h expired
-- AND delivers the expiry to the POS as a decision job, so the till's
-- mirror row doesn't stay pending (and badge doesn't nag) forever.
-- Called lazily from portal_list_approvals; also wired to a cron in
-- migration approval_expiry_cron.
-- ---------------------------------------------------------------------
create or replace function public.sweep_expired_approvals()
returns int
language plpgsql security definer set search_path = public as $$
declare
  r record;
  n int := 0;
begin
  for r in
    select request_id, installation_id, business_id
    from public.approval_requests
    where status = 'pending' and created_at < now() - interval '24 hours'
  loop
    update public.approval_requests
       set status = 'expired', decided_at = now()
     where public.approval_requests.request_id = r.request_id;
    insert into public.agent_jobs (installation_id, channel, args, status, business_id, requested_by)
    values (r.installation_id, 'cloud:approvalDecision',
            jsonb_build_array(jsonb_build_object(
              'request_id', r.request_id,
              'decision', 'expired',
              'decided_by_name', 'system',
              'decision_note', 'Request expired before a decision')),
            'pending', r.business_id, null);
    n := n + 1;
  end loop;
  return n;
end $$;

-- ---------------------------------------------------------------------
-- portal_list_approvals — member-readable list for one installation.
-- Lazily sweeps expired rows first so the portal never shows stale pendings.
-- ---------------------------------------------------------------------
create or replace function public.portal_list_approvals(
  p_installation_id uuid,
  p_limit int default 50
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid  uuid := auth.uid();
  inst public.installations;
begin
  if uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  select * into inst from public.installations where installation_id = p_installation_id;
  if not found then raise exception 'installation not found' using errcode = 'P0001'; end if;
  if not public.is_member(inst.business_id) then
    raise exception 'not a member' using errcode = '42501';
  end if;

  perform public.sweep_expired_approvals();

  return (
    select coalesce(jsonb_agg(row_to_json(r)), '[]'::jsonb)
      from (
        select request_id, installation_id, kind, payload, status,
               requested_by_name, decided_by_name, decision_note,
               created_at, decided_at
          from public.approval_requests
         where installation_id = p_installation_id
         order by (status = 'pending') desc, created_at desc
         limit least(greatest(coalesce(p_limit, 50), 1), 200)
      ) r
  );
end $$;

-- ---------------------------------------------------------------------
-- portal_decide_approval — OWNER-ONLY. approve|reject a pending request.
-- Enqueues the decision as an agent_jobs row the POS picks up on its
-- next poll (~4 s). The job channel 'cloud:approvalDecision' is
-- agent-native — the POS handles it before its read-only whitelist.
-- decision_note rides along so the till operator sees the owner's reason.
-- ---------------------------------------------------------------------
create or replace function public.portal_decide_approval(
  p_request_id uuid,
  p_decision   text,
  p_note       text default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid      uuid := auth.uid();
  uname    text;
  req      public.approval_requests;
  v_status text;
begin
  if uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if p_decision is null or p_decision not in ('approved','rejected') then
    raise exception 'bad decision' using errcode = '22023';
  end if;

  select * into req from public.approval_requests
   where request_id = p_request_id for update;
  if not found then raise exception 'request not found' using errcode = 'P0001'; end if;

  -- DECIDING is owner-only; viewers see but can't approve.
  if not public.is_member(req.business_id, true) then
    raise exception 'owner role required' using errcode = '42501';
  end if;
  if req.status <> 'pending' then
    return jsonb_build_object('success', false, 'error',
             'already ' || req.status, 'status', req.status);
  end if;

  -- Requests older than 24h are stale — mark expired AND deliver the
  -- expiry to the POS so its mirror doesn't stay pending forever.
  if req.created_at < now() - interval '24 hours' then
    update public.approval_requests set status = 'expired', decided_at = now()
     where request_id = p_request_id;
    insert into public.agent_jobs (installation_id, channel, args, status, business_id, requested_by)
    values (req.installation_id, 'cloud:approvalDecision',
            jsonb_build_array(jsonb_build_object(
              'request_id', req.request_id,
              'decision', 'expired',
              'decided_by_name', 'system',
              'decision_note', 'Request expired before a decision')),
            'pending', req.business_id, uid);
    return jsonb_build_object('success', false, 'error', 'request expired', 'status', 'expired');
  end if;

  select coalesce(nullif(trim(concat_ws(' ', p.full_name)), ''), u.email, uid::text)
    into uname
    from auth.users u
    left join public.profiles p on p.user_id = u.id
   where u.id = uid;
  uname := coalesce(uname, uid::text);

  update public.approval_requests
     set status = p_decision,
         decided_by = uid,
         decided_by_name = left(uname, 80),
         decision_note = left(coalesce(p_note,''), 300),
         decided_at = now()
   where request_id = p_request_id
  returning status into v_status;

  -- Deliver to the POS via its existing job poll — note included so the
  -- till operator sees the owner's reason.
  insert into public.agent_jobs (installation_id, channel, args, status, business_id, requested_by)
  values (req.installation_id, 'cloud:approvalDecision',
          jsonb_build_array(jsonb_build_object(
            'request_id', req.request_id,
            'decision', p_decision,
            'decided_by_name', left(uname, 80),
            'decision_note', left(coalesce(p_note,''), 300))),
          'pending', req.business_id, uid);

  insert into public.audit_log (business_id, installation_id, actor, action, detail)
    values (req.business_id, req.installation_id, 'portal:' || uid,
            'approval.' || p_decision,
            jsonb_build_object('request_id', req.request_id, 'kind', req.kind));

  return jsonb_build_object('success', true, 'status', v_status);
end $$;

-- ---------------------------------------------------------------------
-- grants
-- ---------------------------------------------------------------------
revoke all on function public.agent_approval_request(text, text, jsonb, text) from public;
grant execute on function public.agent_approval_request(text, text, jsonb, text) to anon, authenticated;

revoke all on function public.sweep_expired_approvals() from public, anon, authenticated;

revoke all on function public.portal_list_approvals(uuid, int) from public, anon;
grant execute on function public.portal_list_approvals(uuid, int) to authenticated;

revoke all on function public.portal_decide_approval(uuid, text, text) from public, anon;
grant execute on function public.portal_decide_approval(uuid, text, text) to authenticated;
