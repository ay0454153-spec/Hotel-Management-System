const { SCHEMA } = require('../database/schema');
for (const t of ['customers','orders','bills','payments','settings','purchase_items']) {
  const re = new RegExp('CREATE TABLE IF NOT EXISTS ' + t + ' \\(([\\s\\S]*?)\\);');
  const m = SCHEMA.match(re);
  console.log('=== ' + t + ' ===');
  console.log(m ? m[1].trim() : 'NOT FOUND');
  console.log('');
}
// payments table may not exist in SCHEMA — check
console.log('payments in SCHEMA:', /CREATE TABLE IF NOT EXISTS payments/.test(SCHEMA));
