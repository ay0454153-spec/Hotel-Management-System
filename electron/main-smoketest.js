// electron/main-smoketest.js — isolated POS smoke-test entry.
// Redirects appData (and thus the DB path) to a temp dir holding a COPY of the
// production DB, so the dev build can run alongside the installed app without
// touching the live DB or the single-instance lock. Delegates to real main.js.
'use strict'
const { app } = require('electron')
const path = require('path')
const os = require('os')
const fs = require('fs')

const iso = path.join(os.tmpdir(), 'hbd-pos-smoketest')
const isoAppData = path.join(iso, 'appdata')
const dbDir = path.join(isoAppData, 'samindra')
fs.mkdirSync(dbDir, { recursive: true })

// Seed the isolated DB from the real production DB (copy) before redirecting.
const realDb = path.join(app.getPath('appData'), 'samindra', 'hotel-krishiraj.db')
const isoDb = path.join(dbDir, 'hotel-krishiraj.db')
if (fs.existsSync(realDb)) {
  fs.copyFileSync(realDb, isoDb)
  console.log('[smoketest] copied DB ->', isoDb)
}

app.setPath('appData', isoAppData)
require('./main.js')
