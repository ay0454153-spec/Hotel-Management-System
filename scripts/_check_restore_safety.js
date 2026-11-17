const fs = require('fs');
const init = require('sql.js');
init().then(SQL => {
  const db = new SQL.Database(fs.readFileSync('C:/Users/sachR/Downloads/HotelDeepali_Restore_Stocked_17Nov2026.db'));
  const g = (s) => { try { const r = db.exec(s); return r.length ? r[0].values : []; } catch (e) { return [['ERR ' + e.message]]; } };
  console.log('activation_key:', JSON.stringify(g("SELECT value FROM settings WHERE key='activation_key'")));
  console.log('identity/cloud/machine settings:');
  g("SELECT key,value FROM settings WHERE key LIKE 'cloud%' OR key LIKE '%machine%' OR key LIKE '%install%' OR key LIKE '%pair%' OR key LIKE '%activation%' OR key IN ('client_key','lan_node_id')").forEach(r => console.log('  ', r[0], '=', String(r[1]).slice(0, 60)));
  console.log('restaurant identity:');
  g("SELECT key,value FROM settings WHERE key LIKE 'restaurant%' OR key LIKE 'excise%'").forEach(r => console.log('  ', r[0], '=', String(r[1]).slice(0, 60)));
});
