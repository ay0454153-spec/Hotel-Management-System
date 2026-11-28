-- 013_remote_approvals.sql
-- Remote owner approvals — a staff member hits a PIN gate at the POS
-- (bill void / sales return / bill regenerate / unvoid), taps "Ask owner
-- remotely", the request lands here, the owner approves/rejects in the
-- portal, and the decision rides agent_jobs back to the POS which then
-- executes the gated action locally.
--
-- Run in: Supabase dashboard → SQL Editor → paste → Run. Idempotent.
--
-- Security model (same as 001/004):
--   * Agent authenticates by installation token via _agent_resolve —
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
  kind              text not null check (kind in ('bill_void','bill_unvoid','sales_return','bill_regenerate')),
  payload           jsonb not null,           -- {billId, items?, reason, reopen?, refundMethod?}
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
-- agent_approval_request — POS agent posts a pending request.
-- Token-authed; installation identity comes from the token, never args.
-- ---------------------------------------------------------------------
create or replace function public.agent_approval_request(
  p_token     text,
  p_kind      text,
  p_payload   jsonb,
  p_requester text default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  inst public.installations;
  rid  uuid;
begin
  inst := public._agent_resolve(p_token);

  if p_kind is null or p_kind not in
     ('bill_void','bill_unvoid','sales_return','bill_regenerate') then
    return jsonb_build_object('success', false, 'error', 'bad kind');
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object'
     or pg_column_size(p_payload) > 4096 then
    return jsonb_build_object('success', false, 'error', 'bad payload');
  end if;
  if not coalesce((p_payload->>'billId') ~ '^\d+$', false) then
    return jsonb_build_object('success', false, 'error', 'payload needs billId');
  end if;

  -- Dedupe: same installation + kind + payload still pending → return it.
  select request_id into rid
    from public.approval_requests
   where installation_id = inst.installation_id
     and kind = p_kind
     and payload = p_payload
     and status = 'pending'
   order by created_at desc
   limit 1;
  if rid is not null then
    return jsonb_build_object('success', true, 'request_id', rid, 'deduped', true);
  end if;

  -- Cap pending volume per installation.
  if (select count(*) from public.approval_requests
       where installation_id = inst.installation_id and status = 'pending') >= 50 then
    return jsonb_build_object('success', false, 'error', 'too many pending requests');
  end if;

  insert into public.approval_requests
    (installation_id, business_id, kind, payload, requested_by_name)
  values
    (inst.installation_id, inst.business_id, p_kind, p_payload,
     left(coalesce(p_requester, ''), 80))
  returning request_id into rid;

  insert into public.audit_log (business_id, installation_id, actor, action, detail)
    values (inst.business_id, inst.installation_id, 'agent', 'approval.request',
            jsonb_build_object('kind', p_kind, 'request_id', rid,
                               'requester', left(coalesce(p_requester,''),80)));

  return jsonb_build_object('success', true, 'request_id', rid);
end $$;

-- ---------------------------------------------------------------------
-- portal_list_approvals — member-readable list for one installation.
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
  -- Requests older than 24h are stale — mark expired rather than decide.
  if req.created_at < now() - interval '24 hours' then
    update public.approval_requests set status = 'expired', decided_at = now()
     where request_id = p_request_id;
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

  -- Deliver to the POS via its existing job poll.
  insert into public.agent_jobs (installation_id, channel, args, status, business_id, requested_by)
  values (req.installation_id, 'cloud:approvalDecision',
          jsonb_build_array(jsonb_build_object(
            'request_id', req.request_id,
            'decision', p_decision,
            'decided_by_name', left(uname, 80))),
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

revoke all on function public.portal_list_approvals(uuid, int) from public, anon;
grant execute on function public.portal_list_approvals(uuid, int) to authenticated;

revoke all on function public.portal_decide_approval(uuid, text, text) from public, anon;
grant execute on function public.portal_decide_approval(uuid, text, text) to authenticated;
