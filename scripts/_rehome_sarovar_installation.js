// scripts/_rehome_sarovar_installation.js — revoke the shared 'Raman17'
// installation (its token leaked into multiple DB copies), fail its queued
// jobs, and mint a fresh business-bound pairing code for the client PC.
// Mirrors portal_revoke_installation + portal_mint_pairing_code semantics
// using the service role (no caller JWT needed).
const fs = require('fs');
const path = require('path');
const env = Object.fromEntries(
  fs.readFileSync(path.join(__dirname, '..', 'supabase', '.env.local'), 'utf8')
    .split('\n').filter(l => l && !l.trim().startsWith('#'))
    .map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; })
);
const U = env.NEXT_PUBLIC_SUPABASE_URL;
const SVC = env.SUPABASE_SERVICE_ROLE_JWT;
const H = { apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/json' };

const BIZ = '3031f8bc-ec20-4393-893b-423c882dbd51';           // Sarovar Bar & Restaurant
const OLD_INST = '4bbcdb8a-5eaa-4505-ab0e-0d4efc7f97c7';      // shared Raman17 identity
const OWNER_UID = '3a57b6b8-f61d-4006-8983-ccde2b57b498';     // praful (minted on his behalf)

async function rest(p, method, body, prefer) {
  const r = await fetch(`${U}/rest/v1/${p}`, {
    method, headers: { ...H, ...(prefer ? { Prefer: prefer } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`${method} ${p} → ${r.status}: ${JSON.stringify(j).slice(0, 200)}`);
  return j;
}

(async () => {
  // 0. sanity — only revoke the installation we intend to
  const inst = await rest(`installations?installation_id=eq.${OLD_INST}&select=installation_id,business_id,status,hostname`, 'GET');
  if (!inst[0] || inst[0].business_id !== BIZ) throw new Error('installation/business mismatch — aborting');
  console.log(`revoking: ${OLD_INST} (${inst[0].hostname}, was ${inst[0].status})`);

  // 1. revoke the installation
  await rest(`installations?installation_id=eq.${OLD_INST}`, 'PATCH', { status: 'revoked' }, 'return=minimal');
  console.log('installations.status → revoked');

  // 2. fail any pending/delivered jobs so they don't hang as 'delivered' forever
  const jobs = await rest(`agent_jobs?installation_id=eq.${OLD_INST}&status=in.(pending,delivered)&select=job_id,status`, 'GET');
  for (const j of jobs) {
    await rest(`agent_jobs?job_id=eq.${j.job_id}`, 'PATCH',
      { status: 'failed', error: 'installation_revoked', finished_at: new Date().toISOString() }, 'return=minimal');
  }
  console.log(`failed ${jobs.length} queued job(s)`);

  // 3. audit trail (same shape portal_revoke_installation writes)
  await rest('audit_log', 'POST', {
    installation_id: OLD_INST, business_id: BIZ, actor: 'admin',
    action: 'installation_revoked',
    detail: { reason: 'shared_token_across_machines', hostname: inst[0].hostname },
  }, 'return=minimal');
  console.log('audit_log row written');

  // 4. mint a fresh business-bound pairing code (24h, single-use)
  const code = 'HBD-' + Math.random().toString(36).slice(2, 10).toUpperCase();
  await rest('pairing_codes', 'POST', {
    code, business_id: BIZ, created_by: OWNER_UID,
    expires_at: new Date(Date.now() + 24 * 3600e3).toISOString(),
  }, 'return=minimal');
  console.log(`PAIRING CODE: ${code}  (expires in 24h, single-use)`);

  // 5. verify final state
  const after = await rest(`installation_status?installation_id=eq.${OLD_INST}&select=installation_id,status,hostname,last_seen_at`, 'GET');
  console.log('installation_status:', JSON.stringify(after));
})().catch(e => { console.error('FAILED:', e.message); process.exitCode = 1; });
