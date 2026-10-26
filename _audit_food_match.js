// Definitive: are the 217 Food menu items in the recipe xlsx at all?
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

(async () => {
  const OUT = path.join(process.env.TEMP, 'recipe_xlsx2');
  if (!fs.existsSync(path.join(OUT, 'xl'))) {
    fs.mkdirSync(OUT, { recursive: true });
    require('child_process').execSync(`tar -xf "${String.raw`C:\Users\sachR\Downloads\item_recipee_converted-1.xlsx`}" -C "${OUT}"`);
  }
  const xl = path.join(OUT, 'xl');
  const ssXml = fs.existsSync(path.join(xl, 'sharedStrings.xml')) ? fs.readFileSync(path.join(xl, 'sharedStrings.xml'), 'utf8') : '';
  const ss = [...ssXml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) =>
    (m[1].match(/<t[^>]*>([\s\S]*?)<\/t>/g) || []).map((t) => t.replace(/<[^>]+>/g, '')).join(''));
  const xml = fs.readFileSync(path.join(xl, 'worksheets', 'sheet1.xml'), 'utf8');
  const xlsxNames = new Set();
  for (const rm of xml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
    for (const cm of rm[2].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
      const ref = (cm[1].match(/r="([A-Z]+)\d+/) || [])[1];
      const typ = (cm[1].match(/t="(\w+)"/) || [])[1];
      const val = (cm[2].match(/<v>([\s\S]*?)<\/v>/) || [])[1];
      if (ref === 'B') {
        const name = typ === 's' ? ss[Number(val)] : (cm[2].match(/<t[^>]*>([\s\S]*?)<\/t>/) || [])[1];
        if (name) xlsxNames.add(name);
      }
    }
  }
  console.log('xlsx col-B names:', xlsxNames.size);
  const norm = (s) => String(s || '').toLowerCase().replace(/&amp;/g, '&').replace(/[^a-z0-9]+/g, ' ').trim();
  const xNorm = new Map([...xlsxNames].map((n) => [norm(n), n]));

  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db')));
  const food = db.exec(`SELECT m.id, m.name, c.name AS cat FROM menu_items m JOIN categories c ON c.id=m.category_id WHERE c.item_type='kitchen' ORDER BY m.id`)[0].values;
  console.log('kitchen-type menu items:', food.length);
  const matched = [], unmatched = [];
  for (const [id, name, cat] of food) {
    if (xNorm.has(norm(name))) matched.push(name); else unmatched.push(name);
  }
  console.log('food items FOUND in recipe xlsx:', matched.length);
  console.log('food items NOT in recipe xlsx:', unmatched.length);
  console.log('sample unmatched:', JSON.stringify(unmatched.slice(0, 30)));

  // also check: does xlsx have ANY rows for snacks/food-type beyond names? count rows by category guess
  // what fraction of the 1150 menu items appear in xlsx col B?
  const allMenu = db.exec(`SELECT m.name FROM menu_items m`)[0].values.map((r) => r[0]);
  const inX = allMenu.filter((n) => xNorm.has(norm(n)));
  console.log('all menu items found in xlsx col B:', inX.length, 'of', allMenu.length);
  db.close();
})();
