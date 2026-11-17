// Simulate the new scoped WHERE clauses of inventory:zeroAll against the stocked DB.
const fs = require('fs');
const init = require('sql.js');
init().then(SQL => {
  const db = new SQL.Database(fs.readFileSync('C:/Users/sachR/Downloads/hotelbardost-backup-1794905287062-stocked.db'));
  const run = (where, params) => {
    const st = db.prepare(`SELECT COUNT(*) c, ROUND(SUM(ABS(store_stock)+ABS(counter_stock)),2) vol FROM inventory_items WHERE ${where}`);
    st.bind(params);
    let out = {};
    if (st.step()) out = st.getAsObject();
    st.free();
    return out;
  };
  const base = 'is_liquor = ? AND (current_stock <> 0 OR store_stock <> 0 OR counter_stock <> 0)';
  console.log('all bar      :', JSON.stringify(run(base, [1])));
  console.log('cat IMFL     :', JSON.stringify(run(base + ' AND category = ?', [1, 'IMFL'])));
  console.log('cat MML      :', JSON.stringify(run(base + ' AND category = ?', [1, 'MML'])));
  console.log('items [599]  :', JSON.stringify(run(base + ' AND id IN (?)', [1, 599])));
  console.log('items [599,672]:', JSON.stringify(run(base + ' AND id IN (?,?)', [1, 599, 672])));
  console.log('kitchen scope:', JSON.stringify(run(base, [0])));
});
