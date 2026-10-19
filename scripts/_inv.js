const init = require("sql.js");
const fs = require("fs");
const P = require("path");
const f = P.join(process.env.APPDATA, "samindra", "clients", "hotel-deepali", "samindra.db");
init({ locateFile: x => P.join("node_modules", "sql.js", "dist", x) }).then(SQL => {
  const db = new SQL.Database(fs.readFileSync(f));
  const q = s => { const r = db.exec(s); return r.length ? r[0].values : [] };
  console.log("=== ALL liquor SKUs — size, counter, live links (pours | sealed) ===");
  q(`SELECT ii.id, ii.name, ii.bottle_size_ml, ROUND(ii.counter_stock,2) cs, ROUND(ii.current_stock,2) ws,
       SUM(CASE WHEN mi.peg_size_ml IS NOT NULL AND mi.peg_size_ml<=180 AND mi.is_available=1 THEN 1 ELSE 0 END) pours,
       SUM(CASE WHEN (mi.peg_size_ml IS NULL OR mi.peg_size_ml>180) AND mi.is_available=1 THEN 1 ELSE 0 END) sealed
     FROM inventory_items ii
     LEFT JOIN menu_items mi ON mi.inventory_item_id=ii.id
     WHERE ii.is_liquor=1
     GROUP BY ii.id
     ORDER BY LOWER(ii.name), ii.bottle_size_ml`).forEach(r => {
    const [id,name,bml,cs,ws,pours,sealed] = r;
    console.log(`  ${String(id).padStart(3)} ${String(bml??'').padStart(4)}ml  ctr=${String(cs).padStart(7)} whl=${String(ws).padStart(7)}  pours=${pours} sealed=${sealed}  ${name}`);
  });
  db.close();
}).catch(e => console.log("ERR", e.message));
