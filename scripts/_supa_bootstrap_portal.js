// scripts/_supa_bootstrap_portal.js — one-shot cloud bootstrap.
// Creates the portal owner auth user (service-role admin API), then via
// direct Postgres: business + owner member + business-bound pairing code.
// Idempotent: re-runs reuse the existing user/business; code insert upserts.
const fs = require('fs');
const path = require('path');

const env = Object.fromEntries(
  fs.readFileSync(path.join(__dirname, '..', 'supabase', '.env.local'), 'utf8')
    .split('\n').filter(l => l && !l.trim().startsWith('#'))
    .map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; })
);
const URL = env.NEXT_PUBLIC_SUPABASE_URL;
const SVC = env.SUPABASE_SERVICE_ROLE_JWT;
const EMAIL = process.env.PORTAL_EMAIL || 'sarovar@hotelbardost.com';
const PASS  = process.env.PORTAL_PASS  || 'Sarovar#2026';
const CODE  = process.env.PAIR_CODE    || 'SAROVAR-2026';
const BNAME = process.env.BIZ_NAME     || 'Sarovar Bar & Restaurant';

const hdrs = { apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/json' };

async function ensureUser() {
  const r = await fetch(`${URL}/auth/v1/admin/users`, {
    method: 'POST', headers: hdrs,
    body: JSON.stringify({ email: EMAIL, password: PASS, email_confirm: true }),
  });
  const body = await r.json().catch(() => ({}));
  if (r.ok && body.id) { console.log(`auth user CREATED: ${body.id}`); return body.id; }
  // already registered → look it up
  const l = await fetch(`${URL}/auth/v1/admin/users?page=1&per_page=200`, { headers: hdrs });
  const lu = await l.json().catch(() => ({}));
  const u = (lu.users || []).find(x => x.email === EMAIL);
  if (u) { console.log(`auth user EXISTS: ${u.id}`); return u.id; }
  throw new Error(`admin api ${r.status}: ${JSON.stringify(body).slice(0, 200)}`);
}

async function rest(p, method, body, prefer = 'return=representation') {
  const r = await fetch(`${URL}/rest/v1/${p}`, {
    method, headers: { ...hdrs, Prefer: prefer },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`rest ${p} ${r.status}: ${JSON.stringify(j).slice(0, 200)}`);
  return j;
}

(async () => {
  const uid = await ensureUser();

  // business — reuse owner's existing business if present (service role bypasses RLS)
  const ex = await rest(`business_members?user_id=eq.${uid}&role=eq.owner&select=business_id`, 'GET');
  let bid = ex?.[0]?.business_id;
  if (bid) {
    console.log(`business EXISTS: ${bid}`);
  } else {
    const b = await rest('businesses', 'POST', { name: BNAME, created_by: uid });
    bid = Array.isArray(b) ? b[0].business_id : b.business_id;
    await rest('business_members', 'POST', { business_id: bid, user_id: uid, role: 'owner' }, 'resolution=ignore-duplicates');
    console.log(`business CREATED: ${bid} (${BNAME})`);
  }

  const exp = new Date(Date.now() + 7 * 864e5).toISOString();
  const pc = await rest('pairing_codes', 'POST',
    { code: CODE, business_id: bid, expires_at: exp, created_by: uid, used_at: null },
    'resolution=merge-duplicates,return=representation');
  const row = Array.isArray(pc) ? pc[0] : pc;
  console.log(`pairing code: ${row.code}  (expires ${row.expires_at})`);

  console.log('---');
  console.log(`PORTAL LOGIN: ${EMAIL} / ${PASS}`);
  console.log(`PAIRING CODE: ${CODE}`);
})().catch(e => { console.error('FAILED:', e.message); process.exitCode = 1; });
