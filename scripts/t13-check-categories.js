// Read-only: which categories are liquor vs food (by item flags).
const initSqlJs = require('sql.js')
const fs = require('fs')
const path = require('path')
initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(path.join(process.env.APPDATA, 'samindra', 'samindra.db')))
  const r = db.exec(
    `SELECT c.id, c.name, c.icon, c.sort_order,
       SUM(CASE WHEN m.is_liquor = 1 THEN 1 ELSE 0 END) AS liq,
       SUM(CASE WHEN m.is_liquor = 0 OR m.is_liquor IS NULL THEN 1 ELSE 0 END) AS food
     FROM categories c
     LEFT JOIN menu_items m ON m.category_id = c.id AND m.is_available = 1
     GROUP BY c.id ORDER BY c.sort_order`
  )
  for (const row of r[0].values) console.log(JSON.stringify(row))
  db.close()
})
