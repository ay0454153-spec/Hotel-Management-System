// scripts/_cleanup_livetest.js — remove ALL live-screen test residue by pattern
const { Client } = require('pg');
const fs = require('fs');
const path = require('path');
const env = fs.readFileSync(path.join(__dirname, '..', 'supabase', '.env.local'), 'utf8');
const url = env.match(/^DATABASE_URL=(.+)$/m)[1].trim();
const UID = '11111111-2222-3333-4444-555555555555';
(async () => {
  const pg = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  await pg.connect();
  const iidRows = await pg.query(`SELECT installation_id FROM installations WHERE hostname='live-host' OR machine_id='live-test'`);
  const bidRows = await pg.query(`SELECT business_id FROM businesses WHERE name='Live Test Biz'`);
  const iids = iidRows.rows.map(r => `'${r.installation_id}'`).join(',') || `'00000000-0000-0000-0000-000000000000'`;
  const bids = bidRows.rows.map(r => `'${r.business_id}'`).join(',') || `'00000000-0000-0000-0000-000000000000'`;
  const stmts = [
    `DELETE FROM live_sessions WHERE business_id IN (${bids}) OR installation_id IN (${iids})`,
    `DELETE FROM agent_jobs WHERE installation_id IN (${iids})`,
    `DELETE FROM agent_events WHERE installation_id IN (${iids}) OR business_id IN (${bids})`,
    `DELETE FROM archive_sessions WHERE installation_id IN (${iids})`,
    `DELETE FROM audit_log WHERE business_id IN (${bids}) OR installation_id IN (${iids})`,
    `DELETE FROM pairing_codes WHERE installation_id IN (${iids}) OR business_id IN (${bids})`,
    `DELETE FROM installation_status WHERE installation_id IN (${iids})`,
    `DELETE FROM installations WHERE installation_id IN (${iids})`,
    `DELETE FROM business_members WHERE business_id IN (${bids})`,
    `DELETE FROM businesses WHERE business_id IN (${bids})`,
    `DELETE FROM profiles WHERE user_id='${UID}'`,
    `DELETE FROM auth.users WHERE id='${UID}'`,
  ];
  for (const s of stmts) {
    const t = s.match(/FROM (\w+)/)[1];
    try {
      const r = await pg.query(s);
      console.log(`${t}: ${r.rowCount}`);
    } catch (e) { console.log(`${t}: ${e.message.slice(0, 90)}`); }
  }
  await pg.end();
})().catch(e => { console.log('ERR ' + e.message); process.exit(1); });
