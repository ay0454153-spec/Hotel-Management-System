-- 014_labels_and_typed_codes.sql
-- Multi-app polish (PORTAL-MULTIAPP-AUDIT items 5 + 6):
--
--   1. installations.label           — owner-set friendly name ("Front desk"),
--      shadowed into installation_status by the sync trigger
--   2. portal_rename_installation    — owner-only RPC to set/clear it
--   3. pairing_codes.app_type        — nullable; NULL = any app may redeem it.
--      A typed code refuses the wrong app so a Lodging PC can't burn a code
--      the owner minted for a POS PC (and vice versa).
--   4. portal_mint_pairing_code      — gains p_app_type (default NULL)
--   5. agent_pair                    — rejects a typed code on app mismatch
--
-- Idempotent. Apply after 012/013.

begin;

-- ── 1. label on installations + shadow ──────────────────────────
alter table public.installations
  add column if not exists label text;

alter table public.installation_status
  add column if not exists label text;

-- status trigger must carry label through (same body as 012 + label)
create or replace function public.sync_installation_status() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.installation_status
    (installation_id, business_id, status, hostname, app_version, platform,
     app_type, label, last_seen_at, last_heartbeat, updated_at)
  values
    (new.installation_id, new.business_id, new.status, new.hostname,
     new.app_version, new.platform, new.app_type, new.label, new.last_seen_at,
     new.last_heartbeat, now())
  on conflict (installation_id) do update set
    business_id    = excluded.business_id,
    status         = excluded.status,
    hostname       = excluded.hostname,
    app_version    = excluded.app_version,
    platform       = excluded.platform,
    app_type       = excluded.app_type,
    label          = excluded.label,
    last_seen_at   = excluded.last_seen_at,
    last_heartbeat = excluded.last_heartbeat,
    updated_at     = now();
  return new;
end $$;

update public.installation_status s
   set label = i.label
  from public.installations i
 where s.installation_id = i.installation_id
   and s.label is distinct from i.label;

grant select (label) on public.installations to authenticated;

-- ── 2. portal_rename_installation — owner-only label setter ─────
create or replace function public.portal_rename_installation(
  p_installation_id uuid,
  p_label           text
) returns void
language plpgsql security definer set search_path = public as $$
declare
  uid  uuid := auth.uid();
  inst public.installations;
  v_label text := nullif(btrim(coalesce(p_label, '')), '');
begin
  if uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  select * into inst from public.installations where installation_id = p_installation_id for update;
  if not found then raise exception 'installation not found' using errcode = 'P0001'; end if;
  if not public.is_member(inst.business_id, true) then
    raise exception 'not a member' using errcode = '42501';
  end if;
  if v_label is not null and char_length(v_label) > 60 then
    raise exception 'label too long' using errcode = '22023';
  end if;
  update public.installations set label = v_label
   where installation_id = p_installation_id;
  insert into public.audit_log (business_id, installation_id, actor, action, detail)
    values (inst.business_id, p_installation_id, 'portal:' || uid,
            'installation.rename', jsonb_build_object('label', v_label));
end $$;

revoke all on function public.portal_rename_installation(uuid, text) from public, anon;
grant execute on function public.portal_rename_installation(uuid, text) to authenticated;

-- ── 3. typed pairing codes ──────────────────────────────────────
alter table public.pairing_codes
  add column if not exists app_type text
  check (app_type in ('pos','lodging'));   -- NULL = any app

-- ── 4. portal_mint_pairing_code — + p_app_type ──────────────────
-- Drop the 1-arg signature (011's fix is folded into the new body) so
-- named-arg calls can't hit an ambiguous overload.
drop function if exists public.portal_mint_pairing_code(uuid);

create function public.portal_mint_pairing_code(
  p_business_id uuid default null,
  p_app_type    text default null
) returns table(code text, expires_at timestamptz)
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  bid uuid := p_business_id;
  v_code text;
  v_type text := nullif(lower(btrim(coalesce(p_app_type, ''))), '');
  tries int := 0;
  alphabet text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
begin
  if uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if v_type is not null and v_type not in ('pos','lodging') then
    raise exception 'bad app_type' using errcode = '22023';
  end if;
  if bid is null then
    select bm.business_id into bid from public.business_members bm
     where bm.user_id = uid and bm.role = 'owner';
    if bid is null then raise exception 'no owned business' using errcode = '42501'; end if;
  end if;

  if not public.is_member(bid, true) then
    raise exception 'not a member' using errcode = '42501';
  end if;

  if (select count(*) from public.pairing_codes pc
       where pc.business_id = bid and pc.used_at is null and pc.expires_at > now()) >= 10 then
    raise exception 'code limit reached' using errcode = 'P0001';
  end if;

  loop
    tries := tries + 1;
    if tries > 10 then raise exception 'code generation failed' using errcode = 'P0001'; end if;
    select 'HBD-' || string_agg(substr(alphabet, 1 + (get_byte(g,0) % 29), 1), '')
      into v_code
      from (select gen_random_bytes(8) g) t;
    begin
      insert into public.pairing_codes (code, business_id, created_by, expires_at, app_type)
        values (v_code, bid, uid, now() + interval '24 hours', v_type);
      exit;
    exception when unique_violation then
      -- retry with fresh entropy
    end;
  end loop;

  insert into public.audit_log (business_id, actor, action, detail)
    values (bid, 'portal:' || uid, 'code.mint',
            jsonb_build_object('code', v_code, 'app_type', v_type));

  return query select v_code, now() + interval '24 hours';
end $$;

revoke all on function public.portal_mint_pairing_code(uuid, text) from public, anon;
grant execute on function public.portal_mint_pairing_code(uuid, text) to authenticated;

-- ── 5. agent_pair — typed-code mismatch refuse ──────────────────
-- Same signature as 012's (create or replace keeps grants); adds ONE
-- check after the code row is fetched.
create or replace function public.agent_pair(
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
  -- typed code → the pairing app must match (NULL = any app)
  if pc.app_type is not null and pc.app_type <> v_type then
    return jsonb_build_object('success', false, 'error',
      'This code is for a different app — mint a code for this app in the portal.');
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
grant execute on function public.agent_pair(text, text, text, text, text) to anon, authenticated;

NOTIFY pgrst, 'reload schema';
commit;
