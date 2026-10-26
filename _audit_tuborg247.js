const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db')));
  const all = (s, p = []) => { const r = db.exec(s, p); return r.length ? r[0].values : []; };
  console.log('inv 247:', JSON.stringify(all('SELECT id,name,category,is_liquor,store_stock,counter_stock,current_stock,counter_par,excise_class FROM inventory_items WHERE id=247')));
  console.log('its movements:', JSON.stringify(all('SELECT id,movement_type,quantity,reference_type,reason,notes FROM stock_movements WHERE inventory_item_id=247')));
  console.log('menu links to 247:', JSON.stringify(all('SELECT id,name,price,category_id,peg_size_ml FROM menu_items WHERE inventory_item_id=247')));
  db.close();

  // is it in the counter workbook?
  const ssXml = fs.readFileSync(path.join(process.env.TEMP, 'counter_stock_xlsx', 'xl', 'sharedStrings.xml'), 'utf8');
  const ss = [...ssXml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) =>
    (m[1].match(/<t[^>]*>([\s\S]*?)<\/t>/g) || []).map((t) => t.replace(/<[^>]+>/g, '')).join(''));
  const xml = fs.readFileSync(path.join(process.env.TEMP, 'counter_stock_xlsx', 'xl', 'worksheets', 'sheet1.xml'), 'utf8');
  for (const rm of xml.matchAll(/<row r="(\d+)"[^>]*>([\s\S]*?)<\/row>/g)) {
    for (const cm of rm[2].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
      const ref = (cm[1].match(/r="([A-Z]+)\d+/) || [])[1];
      const typ = (cm[1].match(/t="(\w+)"/) || [])[1];
      const val = (cm[2].match(/<v>([\s\S]*?)<\/v>/) || [])[1];
      if (ref === 'E' && typ === 's' && /tuborg|turborg/i.test(ss[Number(val)] || '')) {
        console.log(`xlsx row ${rm[1]}:`, ss[Number(val)]);
      }
    }
  }
})();
