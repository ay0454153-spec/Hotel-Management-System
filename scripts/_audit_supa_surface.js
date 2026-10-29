// scripts/_audit_supa_surface.js — which of migrations 001-009 are live?
// Read-only probes: table existence (GET limit=0) + RPC existence
// (PGRST202 = function missing; any other error/status = function exists).
const fs = require('fs');
const path = require('path');
const env = Object.fromEntries(
  fs.readFileSync(path.join(__dirname, '..', 'supabase', '.env.local'), 'utf8')
    .split('\n').filter(l => l && !l.trim().startsWith('#'))
    .map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; })
);
const H = { apikey: env.SUPABASE_SERVICE_ROLE_JWT, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_JWT}`, 'Content-Type': 'application/json' };
const U = env.NEXT_PUBLIC_SUPABASE_URL;

const TABLES = {
  '001': ['installations', 'pairing_codes', 'agent_jobs', 'agent_events', 'audit_log'],
  '004': ['businesses', 'business_members', 'installation_status'],
  '005': ['archive_sessions', 'archives'],
  '007': ['profiles'],
  '008': ['live_sessions'],
};
const RPCS = {
  '001': ['agent_pair', 'agent_poll', 'agent_push'],
  '004': ['portal_create_business', 'portal_mint_pairing_code', 'portal_revoke_pairing_code', 'portal_enqueue_job', 'portal_get_job', 'portal_revoke_installation'],
  '005': ['agent_archive_begin', 'agent_archive_chunk', 'agent_archive_commit', 'agent_archive_status', 'agent_revoke_self', 'portal_list_archives', 'portal_get_archive', 'admin_create_business', 'admin_bind_installation'],
  '007': ['portal_list_members', 'portal_list_events', 'admin_disable_member', 'admin_enable_member'],
  '008': ['agent_frame_push', 'portal_live_start', 'portal_live_frame', 'portal_live_stop'],
};

(async () => {
  console.log('== TABLES ==');
  for (const [mig, ts] of Object.entries(TABLES)) {
    for (const t of ts) {
      const r = await fetch(`${U}/rest/v1/${t}?limit=0`, { headers: H });
      console.log(`${mig}  ${t.padEnd(24)} ${r.status === 200 ? 'EXISTS' : `MISSING (${r.status})`}`);
    }
  }
  console.log('== FUNCTIONS ==');
  for (const [mig, fns] of Object.entries(RPCS)) {
    for (const f of fns) {
      const r = await fetch(`${U}/rest/v1/rpc/${f}`, { method: 'POST', headers: H, body: '{}' });
      const body = await r.text();
      const missing = body.includes('PGRST202') || /could not find|not find the function/i.test(body);
      console.log(`${mig}  ${f.padEnd(28)} ${missing ? `MISSING (${r.status})` : `exists (${r.status})`}`);
    }
  }
})().catch(e => console.error('ERR', e.message));
