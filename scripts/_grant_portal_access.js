// scripts/_grant_portal_access.js — grant an existing-business portal login.
// Creates (or reuses) the auth user, then ensures a business_members row on
// the TARGET business. Unlike _supa_bootstrap_portal.js this NEVER creates a
// business — it binds to an existing business_id.
// Usage: node scripts/_grant_portal_access.js
//   env overrides: PORTAL_EMAIL, PORTAL_PASS, BIZ_ID, MEMBER_ROLE
const fs = require('fs');
const path = require('path');
const env = Object.fromEntries(
  fs.readFileSync(path.join(__dirname, '..', 'supabase', '.env.local'), 'utf8')
    .split('\n').filter(l => l && !l.trim().startsWith('#'))
    .map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; })
);
const URL = env.NEXT_PUBLIC_SUPABASE_URL;
const SVC = env.SUPABASE_SERVICE_ROLE_JWT;
const H = { apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/json' };

const EMAIL = (process.env.PORTAL_EMAIL || 'praful.pawar0910@gmail.com').toLowerCase();
const PASS = process.env.PORTAL_PASS || '231104';
const BIZ = process.env.BIZ_ID || '3031f8bc-ec20-4393-893b-423c882dbd51'; // Sarovar Bar & Restaurant
const ROLE = process.env.MEMBER_ROLE || 'owner';

async function rest(p, method, body, prefer) {
  const r = await fetch(`${URL}/rest/v1/${p}`, {
    method, headers: { ...H, ...(prefer ? { Prefer: prefer } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`rest ${p} ${r.status}: ${JSON.stringify(j).slice(0, 200)}`);
  return j;
}

(async () => {
  // 1. find or create the auth user
  const lu = await (await fetch(`${URL}/auth/v1/admin/users?page=1&per_page=500`, { headers: H })).json();
  let uid = (lu.users || []).find(u => String(u.email).toLowerCase() === EMAIL)?.id;
  if (uid) {
    console.log(`auth user EXISTS: ${uid} — password NOT changed`);
  } else {
    const r = await fetch(`${URL}/auth/v1/admin/users`, {
      method: 'POST', headers: H,
      body: JSON.stringify({ email: EMAIL, password: PASS, email_confirm: true }),
    });
    const body = await r.json().catch(() => ({}));
    if (!r.ok || !body.id) throw new Error(`create user ${r.status}: ${JSON.stringify(body).slice(0, 200)}`);
    uid = body.id;
    console.log(`auth user CREATED: ${uid}`);
  }

  // 2. ensure membership on the existing business (idempotent upsert)
  const ex = await rest(`business_members?business_id=eq.${BIZ}&user_id=eq.${uid}&select=user_id,role,status`, 'GET');
  if (Array.isArray(ex) && ex.length) {
    console.log(`member row EXISTS: role=${ex[0].role} status=${ex[0].status}`);
    if (ex[0].role !== ROLE || ex[0].status !== 'active') {
      await rest(`business_members?business_id=eq.${BIZ}&user_id=eq.${uid}`, 'PATCH',
        { role: ROLE, status: 'active' });
      console.log(`member row UPDATED → role=${ROLE} status=active`);
    }
  } else {
    await rest('business_members', 'POST',
      { business_id: BIZ, user_id: uid, role: ROLE, status: 'active' },
      'return=minimal');
    console.log(`member row CREATED: role=${ROLE}`);
  }

  // 3. verify — membership list + installation visibility path
  const mem = await rest(`business_members?business_id=eq.${BIZ}&select=user_id,role,status`, 'GET');
  console.log('business_members on Sarovar:', JSON.stringify(mem));
  console.log('---');
  console.log(`PORTAL LOGIN: ${EMAIL} / ${PASS}  (role=${ROLE})`);
})().catch(e => { console.error('FAILED:', e.message); process.exitCode = 1; });
