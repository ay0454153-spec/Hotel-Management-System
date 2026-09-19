// T11 one-time client table-data operation.
// Creates the 28 requested positions in the PROD database:
//   Zopdi Z1-Z4 · Garden G1-G10 · Hall H1-H10 · Parcel P1-P4
// Safe: file-copy backup + quick_check first, inserts only missing
// table_numbers, never touches existing rows/orders/bills.
// Usage: node scripts/t11-create-tables.js   (app must be CLOSED)
const initSqlJs = require('sql.js')
const fs = require('fs')
const path = require('path')

const DB_DIR = path.join(process.env.APPDATA, 'samindra')
const DB_PATH = path.join(DB_DIR, 'samindra.db')

const WANTED = []
for (let i = 1; i <= 4; i++) WANTED.push(['Zopdi', `Z${i}`])
for (let i = 1; i <= 10; i++) WANTED.push(['Garden', `G${i}`])
for (let i = 1; i <= 10; i++) WANTED.push(['Hall', `H${i}`])
for (let i = 1; i <= 4; i++) WANTED.push(['Parcel', `P${i}`])

initSqlJs().then(SQL => {
  if (!fs.existsSync(DB_PATH)) {
    console.error('DB NOT FOUND:', DB_PATH)
    process.exit(1)
  }

  // 1. Backup + integrity check
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const bakPath = path.join(DB_DIR, `samindra-pre-t11-tables-${ts}.db`)
  fs.copyFileSync(DB_PATH, bakPath)
  const bak = new SQL.Database(fs.readFileSync(bakPath))
  const chk = bak.exec('PRAGMA quick_check')
  console.log('BACKUP:', bakPath)
  console.log('BACKUP_INTEGRITY:', JSON.stringify(chk[0] ? chk[0].values : []))
  bak.close()
  if (!chk[0] || chk[0].values[0][0] !== 'ok') {
    console.error('BACKUP INTEGRITY FAILED — aborting, no writes performed')
    process.exit(1)
  }

  // 2. Open prod DB, insert only missing table_numbers
  const db = new SQL.Database(fs.readFileSync(DB_PATH))
  const existing = new Set(
    (db.exec('SELECT table_number FROM tables')[0] || { values: [] }).values.map(r => r[0])
  )
  const stmt = db.prepare(
    "INSERT INTO tables (table_number, capacity, status, floor_name) VALUES (?, 4, 'available', ?)"
  )
  let inserted = 0
  const skipped = []
  for (const [floor, num] of WANTED) {
    if (existing.has(num)) { skipped.push(num); continue }
    stmt.run([num, floor])
    inserted++
  }
  stmt.free()
  fs.writeFileSync(DB_PATH, Buffer.from(db.export()))

  // 3. Verify
  const v = db.exec(
    "SELECT floor_name, COUNT(*), GROUP_CONCAT(table_number, ' ') FROM tables " +
    "WHERE floor_name IN ('Zopdi','Garden','Hall','Parcel') GROUP BY floor_name ORDER BY floor_name"
  )
  console.log('INSERTED:', inserted, 'SKIPPED_EXISTING:', JSON.stringify(skipped))
  console.log('VERIFY:', JSON.stringify(v[0] ? v[0].values : [], null, 0))
  console.log('TOTAL_TABLES:', JSON.stringify(db.exec('SELECT COUNT(*) FROM tables')[0].values))
  db.close()
})
