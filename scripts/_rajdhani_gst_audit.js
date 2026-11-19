const fs = require('fs');
const initSqlJs = require('sql.js');
(async () => {
  const S = await initSqlJs();
  const files = {
    READY: 'C:/Users/sachR/Downloads/HotelRajdhani_Ready_19Nov2026.db',
    CLIENT: 'C:/Users/sachR/Downloads/hotelbardost-backup-1795082410658.db',
  };
  for (const [label, p] of Object.entries(files)) {
    const d = new S.Database(fs.readFileSync(p));
    const q = s => { try { const r = d.exec(s); return r.length ? r[0].values : []; } catch (e) { return [['ERR:' + e.message]]; } };
    const o = s => { const v = q(s); return v.length ? v[0][0] : null; };
    console.log('===', label, '===');
    console.log('tax_profiles:', JSON.stringify(q('SELECT * FROM tax_profiles')));
    console.log('tax-related settings:');
    for (const r of q("SELECT key, value FROM settings WHERE key LIKE '%tax%' OR key LIKE '%gst%' OR key LIKE '%vat%' OR key LIKE '%bill%' ORDER BY key")) console.log('  ', r.join(' | '));
    console.log('client_key:', o("SELECT value FROM settings WHERE key='client_key'"));
    console.log('liquor available menu:', o('SELECT COUNT(*) FROM menu_items m JOIN inventory_items i ON m.inventory_item_id=i.id WHERE i.is_liquor=1 AND m.is_available=1'));
    console.log('liquor menu unlinked rows:', o("SELECT COUNT(*) FROM menu_items WHERE inventory_item_id IS NULL AND category_id IN (SELECT id FROM categories WHERE item_type='bar')"));
    console.log('excise_class dist:', JSON.stringify(q('SELECT excise_class, COUNT(*) FROM inventory_items WHERE is_liquor=1 GROUP BY excise_class')));
    console.log('origin dist:', JSON.stringify(q('SELECT origin, COUNT(*) FROM inventory_items WHERE is_liquor=1 GROUP BY origin')));
    console.log('liquor no price menu:', o('SELECT COUNT(*) FROM menu_items m JOIN inventory_items i ON m.inventory_item_id=i.id WHERE i.is_liquor=1 AND (m.price=0 OR m.price IS NULL)'));
    console.log('upi keys:', JSON.stringify(q("SELECT key,value FROM settings WHERE key LIKE '%upi%'")));
    d.close();
  }
})();
