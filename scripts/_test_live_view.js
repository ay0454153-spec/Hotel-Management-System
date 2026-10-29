// scripts/_test_live_view.js — end-to-end live screen test as portal owner.
// portal_live_start → wait → portal_live_frame → portal_live_stop.
const fs = require('fs');
const path = require('path');
const env = Object.fromEntries(
  fs.readFileSync(path.join(__dirname, '..', 'supabase', '.env.local'), 'utf8')
    .split('\n').filter(l => l && !l.trim().startsWith('#'))
    .map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; })
);
const U = env.NEXT_PUBLIC_SUPABASE_URL;
const KEY = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const INST = '4bbcdb8a-5eaa-4505-ab0e-0d4efc7f97c7';

(async () => {
  const login = await fetch(`${U}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'sarovar@hotelbardost.com', password: 'Sarovar#2026' }),
  });
  const tok = await login.json();
  if (!tok.access_token) { console.error('LOGIN FAILED'); process.exit(1); }
  const H = { apikey: KEY, Authorization: `Bearer ${tok.access_token}`, 'Content-Type': 'application/json' };
  const rpc = (fn, args) => fetch(`${U}/rest/v1/rpc/${fn}`, { method: 'POST', headers: H, body: JSON.stringify(args) });

  const s = await rpc('portal_live_start', { p_installation_id: INST });
  const sbody = await s.json().catch(() => null);
  console.log(`live_start → ${s.status}:`, JSON.stringify(sbody).slice(0, 300));
  const sess = Array.isArray(sbody) ? sbody[0] : sbody;
  const sid = sess?.session_id || sess?.live_session_id;
  if (!sid) { console.error('no session id — aborting'); process.exit(1); }

  let lastNum = 0, frames = 0;
  for (let i = 0; i < 12; i++) {
    await new Promise(r => setTimeout(r, 2500));
    const f = await rpc('portal_live_frame', { p_session_id: sid });
    const fb = await f.json().catch(() => null);
    const row = Array.isArray(fb) ? fb[0] : fb;
    const num = row?.frame_num ?? row?.frameNum ?? null;
    const img = row?.frame_jpeg_b64 || row?.frame || row?.image || null;
    if (num && num !== lastNum) { frames++; lastNum = num; console.log(`frame ${num} (${img ? String(img).length : '?'} b64 chars) tick ${i + 1}`); }
    else console.log(`tick ${i + 1}: same/no frame`);
    if (frames >= 3) break;
  }
  await rpc('portal_live_stop', { p_session_id: sid });
  console.log(`RESULT: ${frames >= 3 ? 'LIVE VIEW WORKS' : frames > 0 ? 'partial frames' : 'NO FRAMES'}`);
})().catch(e => console.error('ERR', e.message));
