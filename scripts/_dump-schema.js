// scripts/_dump-schema.js — read-only: print CREATE TABLE blocks from schema.js
const fs = require('fs');
const s = fs.readFileSync('database/schema.js', 'utf8');
const wanted = ['inventory_items', 'stock_movements', 'purchase_items', 'purchases', 'bill_items', 'order_items', 'orders', 'categories', 'bills', 'suppliers', 'menu_item_prices'];
for (const t of wanted) {
  const re = new RegExp('CREATE TABLE IF NOT EXISTS ' + t + ' [\\s\\S]*?\\);', 'i');
  const m = s.match(re);
  console.log('==== ' + t + ' ====');
  console.log(m ? m[0] : 'NOT FOUND');
  console.log();
}
