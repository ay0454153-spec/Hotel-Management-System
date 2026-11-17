// READ-ONLY end-to-end audit: runs the REAL reports:* handlers against a copy
// of the live Sarovar DB — catches silent-catch empties, thrown SQL, API bugs.
const initSqlJs = require('sql.js')
const fs = require('fs')
const path = require('path')
const os = require('os')
const Module = require('module')

const handlers = new Map()
const mockDbHolder = { db: null }

const origResolve = Module._resolveFilename
const origRequire = Module.prototype.require
Module.prototype.require = function (id) {
  if (id === 'electron') return { ipcMain: { handle: (ch, fn) => handlers.set(ch, fn) }, BrowserWindow: { getAllWindows: () => [] }, app: { getPath: () => os.tmpdir() } }
  if (id.endsWith('database/db') || id.endsWith('database\\db'))
    return { getDb: () => mockDbHolder.db, saveDb: () => {}, hasColumn: (db, t, c) => true }
  if (id.endsWith('utils/guard') || id.endsWith('utils\\guard'))
    return { deniedFor: () => null, permGate: () => null, actorHasRole: () => true, actorPerm: () => 1, effectivePerm: () => 1 }
  return origRequire.apply(this, arguments)
}

const DB_FILE = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'clients', 'sarovar', 'samindra.db')
const TMP = path.join(os.tmpdir(), '_audit_reports_live.db')
fs.copyFileSync(DB_FILE, TMP) // fresh copy — includes supplier cleanup

initSqlJs({ locateFile: f => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', f) }).then(async SQL => {
  mockDbHolder.db = new SQL.Database(fs.readFileSync(TMP))
  const { registerReportsHandlers } = require('../electron/ipc/reports')
  registerReportsHandlers()

  const S = '2026-11-01', E = '2026-11-17'
  const calls = {
    'reports:dashboard': [],
    'reports:salesByDate': [S, E],
    'reports:paymentMethods': [S, E],
    'reports:topProducts': [S, E, 200],
    'reports:categoryRevenue': [S, E],
    'reports:inventoryValue': [],
    'reports:exportCSV': ['sales', S, E],
    'reports:liquorMargin': [S, E],
    'reports:endOfDay': ['2026-11-13'],
    'reports:rateChanges': [S, E],
    'reports:vat': [S, E, 'billed'],
    'reports:tpSales': [S, E],
    'reports:recipeConsumption': [S, E],
    'reports:waiterPayments': [S, E, null],
    'reports:waiterTables': [S, E, null],
  }

  const out = {}
  for (const [ch, args] of Object.entries(calls)) {
    const fn = handlers.get(ch)
    if (!fn) { out[ch] = { missing: true }; continue }
    try {
      const r = await fn({ __lan: false }, ...args)
      out[ch] = Array.isArray(r)
        ? { rows: r.length, sample: r.slice(0, 2) }
        : (typeof r === 'string' ? { str: r.length ? `${r.length} chars` : 'EMPTY' } : r)
    } catch (e) { out[ch] = { THREW: e.message } }
  }
  console.log(JSON.stringify(out, null, 1))
  mockDbHolder.db.close()
})
