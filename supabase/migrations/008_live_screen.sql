-- 008_live_screen.sql
-- Covert live-screen view: owner streams the POS screen into the portal.
--
-- Design: a single live_sessions row holds ONLY the latest frame (bytea
-- upserted ~1/s). No frame history is ever stored — live view, not a
-- recording. Start is owner-only (is_member bid,true); staff sees nothing
-- on the POS — covert monitoring of the owner's own machine.
--
-- Flow: portal_live_start -> agent_jobs('stream:start') -> agent streamer
-- -> agent_frame_push (upserts frame) -> portal polls portal_live_frame.

begin;

-- ── 1. table ──────────────────────────────────────────────────
create table if not exists public.live_sessions (
  session_id      uuid primary key default gen_random_uuid(),
  installation_id uuid not null references public.installations,
  business_id     uuid not null references public.businesses,
  started_by      uuid references auth.users(id),
  state           text not null default 'live'
                  check (state in ('live','ended','stale')),
  frame           bytea,                     -- latest JPEG only
  frame_num       bigint not null default 0,
  last_frame_at   timestamptz,
  started_at      timestamptz not null default now(),
  ended_at        timestamptz
);
create index if not exists live_sessions_inst_state_idx
  on public.live_sessions (installation_id, state);

alter table public.live_sessions enable row level security;
-- Members may read sessions for their business (frame included —
-- member-entitled); writes happen only through the RPCs below.
create policy p_sel on public.live_sessions for select
  to authenticated using (business_id in (select public.my_business_ids()));

-- ── 2. agent_frame_push — agent upserts the latest frame ─────
create or replace function public.agent_frame_push(
  p_token      text,
  p_session_id uuid,
  p_frame_num  bigint,
  p_frame      bytea,
  p_end        boolean default false
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  inst public.installations;
begin
  inst := public._agent_resolve(p_token);  -- raises 28000 on bad token
  update public.live_sessions
     set frame         = coalesce(p_frame, frame),
         frame_num     = greatest(p_frame_num, frame_num),
         last_frame_at = now(),
         state         = case when p_end then 'ended' else 'live' end,
         ended_at      = case when p_end then now() else ended_at end
   where session_id      = p_session_id
     and installation_id = inst.installation_id
     and state in ('live','stale');
  if not found then
    return jsonb_build_object('error', 'no_live_session');
  end if;
  return jsonb_build_object('success', true);
end $$;

-- ── 3. portal_live_start — owner-only; requires live heartbeat ─
create or replace function public.portal_live_start(p_installation_id uuid)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid  uuid := auth.uid();
  inst public.installations;
  sid  uuid;
begin
  if uid is null then
    return jsonb_build_object('error', 'not_authenticated');
  end if;
  select * into inst from public.installations
   where installation_id = p_installation_id;
  if not found or inst.business_id is null then
    return jsonb_build_object('error', 'not_found');
  end if;
  -- COVERT feature: owner role only — viewers never start a stream.
  if not public.is_member(inst.business_id, true) then
    return jsonb_build_object('error', 'not_a_member');
  end if;
  -- "online" = heartbeat inside the last 90s.
  if not exists (select 1 from public.installation_status s
                  where s.installation_id = p_installation_id
                    and s.last_seen_at > now() - interval '90 seconds') then
    return jsonb_build_object('error', 'installation_offline');
  end if;
  if exists (select 1 from public.live_sessions
              where installation_id = p_installation_id and state = 'live') then
    return jsonb_build_object('error', 'already_live');
  end if;
  insert into public.live_sessions (installation_id, business_id, started_by)
  values (p_installation_id, inst.business_id, uid)
  returning session_id into sid;
  -- Native agent job — bypasses portal_enqueue_job's IPC whitelist on
  -- purpose ('stream:start' is handled inside agent.js, never IPC).
  insert into public.agent_jobs
    (installation_id, channel, args, status, business_id, requested_by)
  values
    (p_installation_id, 'stream:start',
     jsonb_build_object('session_id', sid), 'pending', inst.business_id, uid);
  insert into public.audit_log
    (installation_id, actor, action, detail, business_id)
  values
    (p_installation_id, 'portal:' || uid, 'live_view_started',
     jsonb_build_object('session_id', sid), inst.business_id);
  return jsonb_build_object('session_id', sid);
end $$;

-- ── 4. portal_live_frame — member polls latest frame ─────────
create or replace function public.portal_live_frame(p_session_id uuid)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  s public.live_sessions;
begin
  select * into s from public.live_sessions
   where session_id = p_session_id;
  if not found then
    return jsonb_build_object('error', 'not_found');
  end if;
  if not public.is_member(s.business_id) then
    return jsonb_build_object('error', 'not_a_member');
  end if;
  -- Stale: no first frame within 30s of start, or stream silent >15s.
  if s.state = 'live' and (
       (s.last_frame_at is null and s.started_at < now() - interval '30 seconds')
       or (s.last_frame_at is not null and s.last_frame_at < now() - interval '15 seconds')
     ) then
    update public.live_sessions set state = 'stale'
     where session_id = p_session_id;
    s.state := 'stale';
  end if;
  -- Lazy hygiene: drop ended sessions + their last frame after 24h.
  delete from public.live_sessions
   where ended_at is not null and ended_at < now() - interval '24 hours';
  return jsonb_build_object(
    'frame_num',     s.frame_num,
    'frame_b64',     case when s.frame is null then null
                          else encode(s.frame, 'base64') end,
    'last_frame_at', s.last_frame_at,
    'state',         s.state);
end $$;

-- ── 5. portal_live_stop — member ends the session ────────────
create or replace function public.portal_live_stop(p_session_id uuid)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  s   public.live_sessions;
begin
  select * into s from public.live_sessions
   where session_id = p_session_id;
  if not found then
    return jsonb_build_object('error', 'not_found');
  end if;
  if not public.is_member(s.business_id) then
    return jsonb_build_object('error', 'not_a_member');
  end if;
  update public.live_sessions
     set state = 'ended', ended_at = now()
   where session_id = p_session_id and state in ('live','stale');
  -- Tell the agent to kill the pump even if it still thinks it's live.
  insert into public.agent_jobs
    (installation_id, channel, args, status, business_id, requested_by)
  values
    (s.installation_id, 'stream:stop',
     jsonb_build_object('session_id', p_session_id), 'pending',
     s.business_id, uid);
  insert into public.audit_log
    (installation_id, actor, action, detail, business_id)
  values
    (s.installation_id, 'portal:' || uid, 'live_view_ended',
     jsonb_build_object('session_id', p_session_id), s.business_id);
  return jsonb_build_object('success', true);
end $$;

-- ── 6. grants ─────────────────────────────────────────────────
revoke all on function public.agent_frame_push(text, uuid, bigint, bytea, boolean) from public;
grant execute on function public.agent_frame_push(text, uuid, bigint, bytea, boolean) to anon, authenticated;
grant execute on function public.portal_live_start(uuid) to authenticated;
grant execute on function public.portal_live_frame(uuid) to authenticated;
grant execute on function public.portal_live_stop(uuid) to authenticated;

commit;
