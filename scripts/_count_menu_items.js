// READ-ONLY: menu_items count + a few names per candidate DB
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')
const A = process.env.APPDATA
const DBs = [
  ['installed/live hotel-deepali', path.join(A, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')],
  ['dev main-repo hotel-deepali', path.join(A, 'samindra-dev', 'hotelbardost-app-c2a56036', 'clients', 'hotel-deepali', 'samindra.db')],
  ['dev worktree default (CURRENT RUN)', path.join(A, 'samindra-dev', 'hotelbardost-app-deepali-app-95b4597d', 'clients', 'default', 'samindra.db')],
  ['staged seed (main checkout)', 'C:\\Projects\\Hotel bar dost\\hotelbardost-app\\resources\\seed\\samindra.db'],
]
initSqlJs().then(SQL => {
  for (const [label, p] of DBs) {
    if (!fs.existsSync(p)) { console.log(label, 'MISSING', p); continue }
    const db = new SQL.Database(fs.readFileSync(p))
    try {
      const c = db.exec('SELECT COUNT(*) FROM menu_items')[0].values[0][0]
      const cats = db.exec('SELECT COUNT(*) FROM categories')[0].values[0][0]
      const names = db.exec("SELECT name FROM menu_items WHERE peg_size_ml IS NULL ORDER BY name LIMIT 4")[0]
      const ver = db.exec('SELECT MAX(version) FROM schema_version')[0].values[0][0]
      console.log(`\n== ${label} ==`)
      console.log('  file:', p, fs.statSync(p).size, 'B')
      console.log('  items:', c, 'cats:', cats, 'schemaV:', ver)
      console.log('  sample:', names ? names.values.map(v => v[0]).join(' | ') : 'none')
    } finally { db.close() }
  }
})
