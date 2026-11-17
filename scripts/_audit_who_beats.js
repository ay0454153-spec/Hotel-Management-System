// scripts/_audit_who_beats.js — READ-ONLY: which physical machine is
// heartbeating as installation 4bbcdb8a? last_heartbeat carries live
// machine_id + hostname; events show history.
const fs = require('fs');
const path = require('path');
const env = Object.fromEntries(
  fs.readFileSync(path.join(__dirname, '..', 'supabase', '.env.local'), 'utf8')
    .split('\n').filter(l => l && !l.trim().startsWith('#'))
    .map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; })
);
const H = { apikey: env.SUPABASE_SERVICE_ROLE_JWT, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_JWT}` };
const U = env.NEXT_PUBLIC_SUPABASE_URL;
const IID = '4bbcdb8a-5eaa-4505-ab0e-0d4efc7f97c7';

(async () => {
  const r = await fetch(`${U}/rest/v1/installations?installation_id=eq.${IID}&select=hostname,machine_id,app_version,platform,paired_at,last_seen_at,last_heartbeat`, { headers: H });
  const rows = await r.json();
  console.log('== INSTALLATION ROW ==');
  console.log(JSON.stringify(rows, null, 1));

  const e = await fetch(`${U}/rest/v1/agent_events?installation_id=eq.${IID}&select=kind,detail,received_at&order=received_at.desc&limit=15`, { headers: H });
  console.log('== RECENT EVENTS ==');
  console.log(JSON.stringify(await e.json(), null, 1));

  const j = await fetch(`${U}/rest/v1/agent_jobs?installation_id=eq.${IID}&select=id,channel,status,requested_by,created_at,delivered_at,finished_at&order=created_at.desc&limit=10`, { headers: H });
  console.log('== RECENT JOBS ==');
  console.log(JSON.stringify(await j.json(), null, 1));
})().catch(e => { console.error('ERR', e.message); process.exitCode = 1; });
