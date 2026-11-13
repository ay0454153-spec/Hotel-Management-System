// Pre-bake the client owner: Tusharbhosale68664@gmail.com / pw Mh15cd6866@ / PIN 6866.
// Licence FL3 696 -> excise_licence_number. Keep Ravi Waiter row.
// Usage: node _seed_client_user.js [--apply]
const bcrypt = require('bcryptjs')
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')
const APPLY = process.argv.includes('--apply')

const EMAIL = 'Tusharbhosale68664@gmail.com'
const NAME = 'Tushar Bhosale'
const PW = 'Mh15cd6866@'
const PIN = '6866'
const LIC = 'FL3 696'

initSqlJs().then(SQL => {
  if (APPLY) fs.copyFileSync(DB, DB + '.userseed.bak')
  const db = new SQL.Database(fs.readFileSync(DB))
  const q = s => db.exec(s)[0]?.values || []
  const pwHash = bcrypt.hashSync(PW, 10), pinHash = bcrypt.hashSync(PIN, 10)
  const has = (t, c) => db.exec(`PRAGMA table_info(${t})`)[0].values.some(r => r[1] === c)
  const run = s => { if (APPLY) db.run(s) }

  const owner = q("SELECT id,name,email FROM users WHERE role='owner'")[0]
  console.log('owner row:', owner)
  if (owner) {
    run(`UPDATE users SET name='${NAME}', email='${EMAIL}', password_hash='${pwHash}', pin='${pinHash}'${has('users', 'pin_hash') ? `, pin_hash='${pinHash}'` : ''} WHERE id=${owner[0]}`)
  } else {
    run(`INSERT INTO users (name,email,password_hash,pin,role,is_active${has('users', 'pin_hash') ? ',pin_hash' : ''}) VALUES ('${NAME}','${EMAIL}','${pwHash}','${pinHash}','owner',1${has('users', 'pin_hash') ? `,'${pinHash}'` : ''})`)
  }
  run(`UPDATE settings SET value='${LIC}' WHERE key='excise_licence_number'`)
  run(`UPDATE settings SET value='${EMAIL}' WHERE key='restaurant_email'`)
  run(`UPDATE settings SET value='true' WHERE key='setup_complete'`)

  console.log('verify users:', JSON.stringify(q('SELECT id,name,email,role,is_active FROM users')))
  console.log('verify settings:', JSON.stringify(q("SELECT key,value FROM settings WHERE key IN ('excise_licence_number','excise_licence_type','restaurant_email','restaurant_name','setup_complete','auto_seeded','menu_seeded','liquor_seeded')")))
  if (APPLY) { fs.writeFileSync(DB, Buffer.from(db.export())); console.log('APPLIED — .userseed.bak') } else console.log('DRY RUN')
  db.close()
})
