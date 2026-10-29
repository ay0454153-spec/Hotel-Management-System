-- 010_job_whitelist_v2.sql
-- Adds 4 channels that exist in the POS app but were not cloud-reachable:
--   reports:vat, reports:tpSales        (2026-10-29 VAT/TP-NTP reports)
--   billing:getKhataCollections          (collections log read)
--   expenses:getSummary                  (aggregate chips/summary)
--
-- Re-emits portal_enqueue_job identically except the WHITELIST constant,
-- which again mirrors electron/cloud/jobs.js ALLOWED 1:1 (41 channels).
-- 'stream:*' stays OUT — agent-native, enqueued only by the owner-gated
-- portal_live_start/portal_live_stop (008).
--
-- Apply this migration BEFORE shipping the app build with the new
-- jobs.js, or the portal will hit 'channel not allowed' (22023).
--
-- If the channel list changes again, update BOTH this constant and
-- electron/cloud/jobs.js — or migrate to a shared table.

begin;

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
  -- MUST mirror electron/cloud/jobs.js ALLOWED (41 channels, all
  -- read-only). stream:* intentionally absent — see 008_live_screen.sql.
  WHITELIST constant text[] := array[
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
    'excise:getLitreStatement','excise:scmSalesPreview'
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

-- grants unchanged (function signature identical — replace preserves them)

commit;
