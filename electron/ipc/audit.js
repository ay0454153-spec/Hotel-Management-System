const { ipcMain } = require('electron');
const { getDb } = require('../../database/db');
const { deniedFor } = require('../utils/guard');

function registerAuditHandlers() {
  // Owner activity feed — newest first, hard-capped at 200 rows.
  // Returns [] on pre-v91 schemas so the renderer can hide the panel.
  ipcMain.handle('audit:getRecent', (_, limit = 50) => {
    const deny = deniedFor('audit:getRecent');
    if (deny) return deny;
    const db = getDb();
    try {
      const stmt = db.prepare('SELECT * FROM audit_events ORDER BY id DESC LIMIT ?')
      stmt.bind([Math.min(Math.max(Number(limit) || 50, 1), 200)])
      const rows = []
      while (stmt.step()) rows.push(stmt.getAsObject())
      stmt.free()
      return rows
    } catch (e) { return [] }
  })
}

module.exports = { registerAuditHandlers }
