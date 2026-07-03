const path = require('path')
const fs = require('fs')
const initSqlJs = require('sql.js')

async function main() {
  const dbPath = path.join(
    process.env.APPDATA,
    'samindra',
    'samindra.db'
  )

  const dbBuffer = fs.readFileSync(dbPath)
  const SQL = await initSqlJs()
  const db = new SQL.Database(dbBuffer)

  console.log('Checking for duplicate tables...')

  const allTables = db.exec(`
    SELECT id, table_number, status FROM tables ORDER BY table_number, id
  `)

  console.log('All tables before fix:')
  if (allTables.length > 0 && allTables[0].values) {
    allTables[0].values.forEach(row => {
      console.log(`  id=${row[0]} number=${row[1]} status=${row[2]}`)
    })
  }

  const duplicates = db.exec(`
    SELECT table_number, COUNT(*) as cnt
    FROM tables
    GROUP BY table_number
    HAVING cnt > 1
  `)

  if (duplicates.length === 0 || !duplicates[0].values || duplicates[0].values.length === 0) {
    console.log('No duplicates found.')
    db.close()
    process.exit(0)
  }

  console.log('Duplicates found:')
  duplicates[0].values.forEach(row => {
    console.log(`  ${row[0]}: ${row[1]} rows`)
  })

  // Delete duplicates keeping only the row with lowest id
  for (const row of duplicates[0].values) {
    const tableNumber = row[0]
    const deleteStmt = db.prepare(`
      DELETE FROM tables
      WHERE table_number = ?
        AND id NOT IN (
          SELECT MIN(id) FROM tables
          WHERE table_number = ?
        )
    `)
    deleteStmt.bind([tableNumber, tableNumber])
    deleteStmt.step()
    deleteStmt.free()
    console.log(`Deleted duplicates of ${tableNumber}`)
  }

  // Reset all tables to available
  const resetStmt = db.prepare("UPDATE tables SET status = 'available'")
  resetStmt.step()
  resetStmt.free()
  console.log('All tables reset to available.')

  const remaining = db.exec(`
    SELECT id, table_number FROM tables ORDER BY table_number
  `)

  console.log('\nFinal tables:')
  if (remaining.length > 0 && remaining[0].values) {
    remaining[0].values.forEach(row => {
      console.log(`  id=${row[0]} number=${row[1]}`)
    })
    console.log(`Total: ${remaining[0].values.length} tables`)
  }

  // Save changes back to file
  const data = db.export()
  const buffer = Buffer.from(data)
  fs.writeFileSync(dbPath, buffer)

  db.close()
  console.log('Done.')
}

main().catch(console.error)
