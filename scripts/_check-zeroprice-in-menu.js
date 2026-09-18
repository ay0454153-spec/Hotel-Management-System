// Are the 77 zero-price food items actually in Restaurant_Menu.xlsx
// under different spellings? Fuzzy match: exact, substring, token overlap.
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const os = require('os');
const X = require('xlsx');
const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
const tokens = (s) => norm(s).replace(/[^a-z0-9 ]/g, '').split(' ').filter(Boolean);

(async () => {
  const wb = X.readFile('C:/Users/sachR/Downloads/Restaurant_Menu.xlsx');
  const rows = X.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1 });
  const menu = rows.slice(1).filter(r => r && r[1]).map(r => ({ cat: r[0], name: String(r[1]).trim(), price: Number(r[2]) }));
  const menuNorm = menu.map(m => ({ ...m, n: norm(m.name), t: new Set(tokens(m.name)) }));

  const SQL = await initSqlJs({ locateFile: f => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', f) });
  const db = new SQL.Database(fs.readFileSync(path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'samindra.db')));
  const zero = db.exec("SELECT name FROM menu_items WHERE is_liquor=0 AND is_available=1 AND price=0 AND import_source='recipe_import'")[0].values.map(r => r[0]);

  const matched = [], unmatched = [];
  for (const name of zero) {
    const n = norm(name), t = new Set(tokens(name));
    // exact
    let hit = menuNorm.find(m => m.n === n);
    let how = 'exact';
    // substring either way
    if (!hit) { hit = menuNorm.find(m => m.n.includes(n) || n.includes(m.n)); how = 'substring'; }
    // token overlap >= 60% of the smaller set
    if (!hit) {
      let best = null, bestScore = 0;
      for (const m of menuNorm) {
        const inter = [...t].filter(x => m.t.has(x)).length;
        const score = inter / Math.min(t.size, m.t.size);
        if (score > bestScore) { bestScore = score; best = m; }
      }
      if (best && bestScore >= 0.6) { hit = best; how = `tokens ${(bestScore * 100) | 0}%`; }
    }
    if (hit) matched.push({ name, menuName: hit.name, price: hit.price, cat: hit.cat, how });
    else unmatched.push(name);
  }

  console.log(`zero-price food items: ${zero.length}`);
  console.log(`FOUND in menu file (fuzzy): ${matched.length}`);
  matched.forEach(m => console.log(`  ${m.name}  ~=  "${m.menuName}" (${m.cat}) ₹${m.price}  [${m.how}]`));
  console.log(`\nNOT in menu file at all: ${unmatched.length}`);
  unmatched.forEach(n => console.log('  -', n));
  db.close();
})();
