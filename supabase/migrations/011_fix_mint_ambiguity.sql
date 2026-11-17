-- 011_fix_mint_ambiguity.sql
-- portal_mint_pairing_code declared `returns table(code text, expires_at
-- timestamptz)` — those OUT params shadow column names. The code-limit query
-- read `expires_at` unqualified → runtime error 42702 'column reference
-- "expires_at" is ambiguous' on every portal "Generate pairing code" click.
-- Fix: identical function body, pairing_codes aliased `pc` and every column
-- qualified. Run after 010. Idempotent (create or replace).
begin;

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

commit;
