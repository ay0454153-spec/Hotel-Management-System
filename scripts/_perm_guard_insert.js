// scripts/_perm_guard_insert.js — inserts `const deny = deniedFor('<ch>');
// if (deny) return deny;` right after the ipcMain.handle('<ch>', line in
// target ipc files. Idempotent: skips channels already guarded within the
// following 6 lines. Usage: node scripts/_perm_guard_insert.js [--check]
const fs = require('fs');
const path = require('path');
const IPC_DIR = path.join(__dirname, '..', 'electron', 'ipc');

// channel → file  (channels NOT listed are deliberately left open/pread)
const MAP = {
  'electron/ipc/kot.js':        ['kot:create', 'kot:updateStatus', 'kot:reprint'],
  'electron/ipc/bar.js':        ['bar:create', 'bar:updateStatus', 'bar:reprint'],
  'electron/ipc/shifts.js':     ['shifts:getHistory', 'shifts:getStats', 'shifts:lastFloat', 'shifts:open', 'shifts:close'],
  'electron/ipc/customers.js':  ['customers:history', 'customers:create', 'customers:update'],
  'electron/ipc/customerGroups.js': ['customerGroups:create', 'customerGroups:update', 'customerGroups:deactivate', 'customerGroups:reactivate'],
  'electron/ipc/waiterTasks.js': ['waiterTasks:assign'],
  'electron/ipc/excise.js':     ['excise:getDailyRegister', 'excise:getChatai', 'excise:getMonthlyStatement', 'excise:getLitreStatement', 'excise:getFLR4', 'excise:getDateRange', 'excise:scmSalesPreview', 'excise:exportScmSales'],
  'electron/ipc/reports.js':    ['reports:dashboard', 'reports:endOfDay', 'reports:salesByDate', 'reports:topProducts', 'reports:categoryRevenue', 'reports:paymentMethods', 'reports:rateChanges', 'reports:inventoryValue', 'reports:liquorMargin', 'reports:exportCSV', 'reports:vat', 'reports:waiterTables', 'reports:tpSales', 'reports:recipeConsumption', 'reports:waiterPayments'],
  'electron/ipc/recipes.js':    ['recipes:listAll', 'recipes:cost', 'recipes:theoretical', 'recipes:upsert', 'recipes:delete', 'recipes:consume', 'recipes:setExempt'],
  'electron/ipc/import.js':     ['import:previewRawMaterials', 'import:commitRawMaterials', 'import:previewRecipes', 'import:commitRecipes', 'import:previewTP', 'import:commitTP', 'import:previewOpeningStock'],
  'electron/ipc/transfers.js':  ['transfers:list', 'transfers:detail', 'transfers:report', 'transfers:listReceivers', 'transfers:addReceiver', 'transfers:create', 'transfers:cancel'],
  'electron/ipc/settings.js':   ['settings:setNonTpHidden', 'settings:setAltLedgerVisible'],
  'electron/ipc/ledger.js':     ['ledger:altSummary'],
  'electron/ipc/audit.js':      ['audit:getRecent'],
  'electron/ipc/reconciliation.js': ['recon:getStatus', 'recon:preview'],
  'electron/ipc/tax.js':        ['tax:listProfiles'],
  'electron/ipc/users.js':      ['users:getAll'],
};

const checkOnly = process.argv.includes('--check');
let total = 0, skipped = 0, missing = [];

for (const [rel, channels] of Object.entries(MAP)) {
  const file = path.join(__dirname, '..', rel);
  let src = fs.readFileSync(file, 'utf8');
  const needsImport = !/require\('\.\.\/utils\/guard'\)/.test(src);
  let changed = false;

  for (const ch of channels) {
    const re = new RegExp(`ipcMain\\.handle\\('${ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}'[^\\n]*\\n`);
    const m = src.match(re);
    if (!m) { missing.push(`${rel} :: ${ch} (no handler)`); continue; }
    const after = src.slice(m.index, m.index + 700);
    if (new RegExp(`deny(?:ed)?(?:For|)?\\('${ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}'`).test(after)) { skipped++; continue; }
    const insert = `    const deny = deniedFor('${ch}');\n    if (deny) return deny;\n`;
    src = src.slice(0, m.index + m[0].length) + insert + src.slice(m.index + m[0].length);
    changed = true; total++;
  }

  if (changed && needsImport) {
    // insert guard import after the last top-level require
    const reqs = [...src.matchAll(/^const \{[^}]*\} = require\('[^']+'\);$/gm)];
    if (reqs.length) {
      const last = reqs[reqs.length - 1];
      src = src.slice(0, last.index + last[0].length) +
        `\nconst { deniedFor } = require('../utils/guard');` +
        src.slice(last.index + last[0].length);
    } else {
      missing.push(`${rel} :: could not place guard import`);
    }
  }
  if (changed && !checkOnly) fs.writeFileSync(file, src);
  console.log(rel.padEnd(38), changed ? 'patched' : 'unchanged');
}
console.log(`\ninserted ${total} guards, ${skipped} already present`);
if (missing.length) { console.log('\nMISSING:'); missing.forEach(m => console.log('  ' + m)); }
