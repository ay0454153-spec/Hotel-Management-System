// scripts/_audit_portal_access.js — READ-ONLY portal access audit.
// Uses PostgREST + GoTrue admin API with the service-role JWT (bypasses RLS).
// Checks: auth users, installations, businesses, members, pairing codes,
// installation_status. Never mutates.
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
const EMAIL = (process.env.AUDIT_EMAIL || 'praful.pawar0910@gmail.com').toLowerCase();
const IINST = process.env.AUDIT_INST || '4bbcdb8a-5eaa-4505-ab0e-0d4efc7f97c7';

async function rest(p) {
  const r = await fetch(`${U}/rest/v1/${p}`, { headers: H });
  const j = await r.json().catch(() => null);
  if (!r.ok) return { __err: `${r.status}: ${JSON.stringify(j).slice(0, 160)}` };
  return j;
}

(async () => {
  console.log('== AUTH USERS ==');
  const lu = await (await fetch(`${U}/auth/v1/admin/users?page=1&per_page=200`, { headers: H })).json().catch(() => ({}));
  const users = lu.users || [];
  let target = null;
  for (const u of users) {
    console.log(`  ${u.id}  ${u.email}  confirmed=${!!u.email_confirmed_at}  last_login=${u.last_sign_in_at || 'never'}`);
    if (String(u.email).toLowerCase() === EMAIL) target = u;
  }
  console.log(`  >> ${EMAIL}: ${target ? 'EXISTS ' + target.id : 'NOT REGISTERED'}`);

  const inst = await rest('installations?select=installation_id,business_id,status,hostname,app_version,machine_id,paired_at,last_seen_at&order=paired_at');
  console.log('== INSTALLATIONS ==');
  if (inst.__err) console.log('  ERR', inst.__err);
  else for (const i of inst)
    console.log(`  ${i.installation_id}  biz=${i.business_id}  status=${i.status}  host=${i.hostname}  last_seen=${i.last_seen_at}`);
  const mine = Array.isArray(inst) && inst.find(i => i.installation_id === IINST);
  console.log(`  >> ${IINST}: ${mine ? `bound to business ${mine.business_id} (${mine.status})` : 'NOT FOUND / unreadable'}`);

  const biz = await rest('businesses?select=business_id,name,created_by,created_at&order=created_at');
  console.log('== BUSINESSES ==');
  if (biz.__err) console.log('  ERR', biz.__err);
  else for (const b of biz) console.log(`  ${b.business_id}  "${b.name}"`);

  const mem = await rest('business_members?select=business_id,user_id,role,status,created_at&order=created_at');
  console.log('== MEMBERS ==');
  if (mem.__err) console.log('  ERR', mem.__err);
  else for (const m of mem) {
    const email = (users.find(u => u.id === m.user_id) || {}).email || '(unknown)';
    const bname = ((Array.isArray(biz) ? biz.find(b => b.business_id === m.business_id) : null) || {}).name || m.business_id;
    console.log(`  ${bname}  ${m.user_id}  ${email}  role=${m.role} status=${m.status}`);
  }

  const codes = await rest('pairing_codes?select=code,business_id,used_at,expires_at,installation_id&order=expires_at.desc&limit=15');
  console.log('== PAIRING CODES ==');
  if (codes.__err) console.log('  ERR', codes.__err);
  else for (const p of codes)
    console.log(`  ${p.code}  biz=${p.business_id}  used=${p.used_at}  expires=${p.expires_at}  inst=${p.installation_id}`);

  const st = await rest('installation_status?select=installation_id,status,hostname,last_seen_at');
  console.log('== LIVE STATUS ==');
  if (st.__err) console.log('  ERR', st.__err);
  else for (const l of st)
    console.log(`  ${l.installation_id}  ${l.status}  ${l.hostname}  last_seen=${l.last_seen_at}`);
})().catch(e => { console.error('ERR', e.message); process.exitCode = 1; });
