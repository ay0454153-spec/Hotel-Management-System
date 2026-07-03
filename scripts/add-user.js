const path = require('path')
const initSqlJs = require('sql.js')
const fs = require('fs')
const bcrypt = require('bcryptjs')

async function addUser() {
  const SQL = await initSqlJs()
  const dbPath = path.join(process.env.APPDATA, 'samindra', 'samindra.db')
  
  if (!fs.existsSync(dbPath)) {
    console.log('Database not found at:', dbPath)
    return
  }
  
  const dbBuffer = fs.readFileSync(dbPath)
  const db = new SQL.Database(dbBuffer)
  
  // Check if user already exists
  const checkStmt = db.prepare('SELECT id FROM users WHERE email=?')
  checkStmt.bind(['test@sachin.com'])
  let existing = null
  if (checkStmt.step()) {
    existing = checkStmt.getAsObject()
  }
  checkStmt.free()

  if (existing) {
    console.log('User already exists with email: test@sachin.com')
    db.close()
    return
  }

  // Hash password
  const password = 'Test@123'
  const hash = bcrypt.hashSync(password, 10)

  // Insert user
  const stmt = db.prepare('INSERT INTO users (name, email, password_hash, role, pin) VALUES (?, ?, ?, ?, ?)')
  stmt.run(['Test User', 'test@sachin.com', hash, 'owner', '1234'])
  stmt.free()

  // Save database
  const data = db.export()
  const buffer = Buffer.from(data)
  fs.writeFileSync(dbPath, buffer)

  db.close()

  console.log('User added successfully!')
  console.log('Email: test@sachin.com')
  console.log('Password: Test@123')
  console.log('PIN: 1234')
}

addUser().catch(console.error)
