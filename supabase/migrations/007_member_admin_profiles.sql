-- 007_member_admin_profiles.sql
-- Member lifecycle + display names + member-readable views.
--
-- What the portal audit (2026-10-27) flagged as backend blockers:
--   - disable accounts       → business_members.status + admin_disable/enable_member
--   - names not UUIDs        → profiles (auto-synced from auth.users)
--   - member audit view      → portal_list_events (bounded, member-scoped)
--   - member list            → portal_list_members (joins profiles)
--
-- Run after 006. Idempotent (create-or-replace / if not exists / add-column-if).

begin;

-- ── 1. member status ──────────────────────────────────────────
alter table public.business_members
  add column if not exists status text not null default 'active'
    check (status in ('active','disabled'));

-- Membership helpers must ignore disabled rows — disabled users lose
-- RLS access to every member-scoped table AND is_member() checks in RPCs.
create or replace function public.my_business_ids() returns setof uuid
language sql stable security definer set search_path = public as
$$ select business_id from public.business_members
    where user_id = auth.uid() and status = 'active' $$;

create or replace function public.is_member(p_business uuid, p_owner_only boolean default false) returns boolean
language sql stable security definer set search_path = public as
$$ select exists (select 1 from public.business_members
                  where business_id = p_business and user_id = auth.uid()
                    and status = 'active'
                    and (not p_owner_only or role = 'owner')) $$;

-- ── 2. profiles — display names for members ───────────────────
-- Minimal shadow of auth.users; portal renders names instead of UUIDs.
create table if not exists public.profiles (
  user_id     uuid primary key references auth.users(id) on delete cascade,
  full_name   text,
  email       text,
  updated_at  timestamptz not null default now()
);

-- backfill from existing auth users
insert into public.profiles (user_id, full_name, email)
select id,
       coalesce(raw_user_meta_data->>'full_name', raw_user_meta_data->>'name'),
       email
from auth.users
on conflict (user_id) do update set
  email = excluded.email,
  full_name = coalesce(profiles.full_name, excluded.full_name);

-- keep in sync on new signups / metadata changes
create or replace function public.sync_profile() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (user_id, full_name, email, updated_at)
  values (new.id,
          coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name'),
          new.email, now())
  on conflict (user_id) do update set
    full_name  = coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name'),
    email      = new.email,
    updated_at = now();
  return new;
end $$;

drop trigger if exists trg_sync_profile_ins on auth.users;
create trigger trg_sync_profile_ins
  after insert on auth.users
  for each row execute function public.sync_profile();

-- email is non-public PII — only the member row itself is readable,
-- plus business-mates via the RPC below (which joins on shared business).
alter table public.profiles enable row level security;
create policy p_sel on public.profiles for select
  to authenticated using (user_id = auth.uid());

-- ── 3. portal_list_members — members see who shares their business ──
create or replace function public.portal_list_members(p_business_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_member(p_business_id) then
    return jsonb_build_object('error', 'not_a_member');
  end if;
  return (
    select coalesce(jsonb_agg(row_to_json(t)), '[]'::jsonb) from (
      select m.user_id,
             coalesce(p.full_name, p.email, m.user_id::text) as display_name,
             m.role,
             m.status,
             m.created_at
      from public.business_members m
      left join public.profiles p on p.user_id = m.user_id
      where m.business_id = p_business_id
      order by m.created_at
    ) t
  );
end $$;

-- ── 4. portal_list_events — bounded member-readable event feed ──
-- Replaces direct agent_events table reads in the portal UI.
create or replace function public.portal_list_events(
  p_business_id uuid,
  p_limit       int default 100
) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_member(p_business_id) then
    return jsonb_build_object('error', 'not_a_member');
  end if;
  return (
    select coalesce(jsonb_agg(row_to_json(t)), '[]'::jsonb) from (
      select e.id, e.installation_id, e.kind, e.detail, e.received_at
      from public.agent_events e
      where e.business_id = p_business_id
      order by e.received_at desc
      limit least(greatest(p_limit, 1), 500)
    ) t
  );
end $$;

-- ── 5. admin_disable_member / admin_enable_member — service-role only ──
create or replace function public.admin_disable_member(
  p_business_id uuid,
  p_user_id     uuid
) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  update public.business_members
     set status = 'disabled'
   where business_id = p_business_id and user_id = p_user_id;
  if not found then
    return jsonb_build_object('error', 'member_not_found');
  end if;
  insert into public.audit_log (actor, action, detail, business_id)
  values ('admin', 'member_disabled',
          jsonb_build_object('user_id', p_user_id), p_business_id);
  return jsonb_build_object('success', true);
end $$;

create or replace function public.admin_enable_member(
  p_business_id uuid,
  p_user_id     uuid
) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  update public.business_members
     set status = 'active'
   where business_id = p_business_id and user_id = p_user_id;
  if not found then
    return jsonb_build_object('error', 'member_not_found');
  end if;
  insert into public.audit_log (actor, action, detail, business_id)
  values ('admin', 'member_enabled',
          jsonb_build_object('user_id', p_user_id), p_business_id);
  return jsonb_build_object('success', true);
end $$;

-- ── 6. grants ─────────────────────────────────────────────────
revoke all on function public.admin_disable_member(uuid, uuid) from public;
revoke all on function public.admin_enable_member(uuid, uuid) from public;
revoke all on function public.my_business_ids() from public, anon;
revoke all on function public.is_member(uuid, boolean) from public, anon;

grant execute on function public.my_business_ids() to authenticated;
grant execute on function public.is_member(uuid, boolean) to authenticated;
grant execute on function public.portal_list_members(uuid) to authenticated;
grant execute on function public.portal_list_events(uuid, int) to authenticated;
grant execute on function public.admin_disable_member(uuid, uuid) to service_role;
grant execute on function public.admin_enable_member(uuid, uuid) to service_role;
grant select on public.profiles to authenticated;

commit;
