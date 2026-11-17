const fs = require('fs');
const init = require('sql.js');
init().then(SQL => {
  const db = new SQL.Database(fs.readFileSync('C:/Users/sachR/Downloads/hotelbardost-backup-1794905287062.db'));
  const g = (s) => { try { const r = db.exec(s); return r.length ? r[0].values : []; } catch (e) { return [['ERR ' + e.message]]; } };

  console.log('--- schema_version table ---');
  g('PRAGMA table_info(schema_version)').forEach(r => console.log('  col', r[1]));
  g('SELECT * FROM schema_version ORDER BY 1 DESC LIMIT 8').forEach(r => console.log('  ', JSON.stringify(r)));

  console.log('--- settings: version/pool/flags keys ---');
  g("SELECT key,value FROM settings WHERE key LIKE '%version%' OR key LIKE '%pool%' OR key LIKE '%ntp%' OR key LIKE '%tp%' OR key LIKE '%cloud%' ORDER BY key").forEach(r => console.log('  ', r[0], '=', r[1]));

  console.log('--- daily_register tables ---');
  g('SELECT COUNT(*) FROM daily_register_items').forEach(r => console.log('  daily_register_items:', r[0]));
  g('SELECT COUNT(*) FROM daily_register_reports').forEach(r => console.log('  daily_register_reports:', r[0]));

  console.log('--- stock_movements cols ---');
  g('PRAGMA table_info(stock_movements)').forEach(r => console.log('  ', r[1]));

  console.log('--- recent stock_movements sample ---');
  g('SELECT id, inventory_item_id, movement_type, quantity, reason, reference_type, created_at FROM stock_movements ORDER BY id DESC LIMIT 12').forEach(r => console.log('  ', r.join(' | ')));

  console.log('--- inventory_items cols ---');
  g('PRAGMA table_info(inventory_items)').forEach(r => console.log('  ', r[1]));

  console.log('--- purchases/purchase_items ---');
  g('SELECT COUNT(*) FROM purchases').forEach(r => console.log('  purchases:', r[0]));
  g('SELECT COUNT(*) FROM purchase_items').forEach(r => console.log('  purchase_items:', r[0]));

  console.log('--- categories ---');
  g('SELECT id,name,item_type,print_kot,print_bar FROM categories ORDER BY id').forEach(r => console.log('  ', r.join(' | ')));

  console.log('--- excise_archive ---');
  g('SELECT COUNT(*) FROM excise_archive_items').forEach(r => console.log('  excise_archive_items:', r[0]));
  g('SELECT COUNT(*) FROM excise_archive_movements').forEach(r => console.log('  excise_archive_movements:', r[0]));

  console.log('--- users ---');
  g('SELECT id,name,role,active FROM users').forEach(r => console.log('  ', r.join(' | ')));
});
