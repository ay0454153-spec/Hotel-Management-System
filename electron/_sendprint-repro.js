// electron/_sendprint-repro.js — reproduce the Send->ticket-print crash path.
// Boots an ISOLATED appData holding a COPY of clients/hotel-deepali + client.json,
// runs the real initDb, dumps print settings, then calls printTicket for 'bar'
// and 'kitchen' exactly like bar:create/kot:create do after a Send.
'use strict'
const { app, BrowserWindow } = require('electron')
const path = require('path')
const fs = require('fs')
const os = require('os')

const iso = path.join(os.tmpdir(), 'hbd-sendprint-repro')
const isoAppData = path.join(iso, 'appdata')
const realRoot = path.join(app.getPath('appData'), 'samindra')
const isoRoot = path.join(isoAppData, 'samindra')
fs.mkdirSync(path.join(isoRoot, 'clients', 'hotel-deepali'), { recursive: true })
fs.copyFileSync(path.join(realRoot, 'client.json'), path.join(isoRoot, 'client.json'))
fs.copyFileSync(
  path.join(realRoot, 'clients', 'hotel-deepali', 'samindra.db'),
  path.join(isoRoot, 'clients', 'hotel-deepali', 'samindra.db')
)
console.log('[repro] isolated appData ->', isoAppData)
app.setPath('appData', isoAppData)

const { initDb, getDb } = require('../database/db')
const { printTicket, resolveTableLabel } = require('./utils/ticketPrint')

function settingsDump(db) {
  const s = db.prepare("SELECT key,value FROM settings WHERE key LIKE '%print%' OR key LIKE '%thermal%'")
  const out = []
  while (s.step()) out.push([s.getAsObject().key, s.getAsObject().value])
  s.free()
  return out
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 400, height: 600 })
  await initDb()
  const db = getDb()
  console.log('[repro] db path:', require('../database/db').getDbFilePath())
  console.log('[repro] print settings:', JSON.stringify(settingsDump(db)))
  const prs = await win.webContents.getPrintersAsync()
  console.log('[repro] installed printers:', JSON.stringify(prs.map(p => p.name)))

  console.log('[repro] === BAR print attempt ===')
  const r1 = await printTicket(db, {
    station: 'bar', ticketLabel: 'BOT-REPRO', tableLabel: 'T1',
    items: [{ item_name: 'Repro Whisky 60ml', quantity: 1, peg_size: '60ml' }],
  })
  console.log('[repro] bar result:', JSON.stringify(r1))

  console.log('[repro] === KITCHEN print attempt ===')
  const r2 = await printTicket(db, {
    station: 'kitchen', ticketLabel: 'KOT-REPRO', tableLabel: 'T1',
    items: [{ item_name: 'Repro Paneer', quantity: 2 }],
  })
  console.log('[repro] kitchen result:', JSON.stringify(r2))

  console.log('[repro] DONE — no crash')
  app.quit()
}).catch(e => { console.log('[repro] FATAL-JS:', e.message); app.quit() })
