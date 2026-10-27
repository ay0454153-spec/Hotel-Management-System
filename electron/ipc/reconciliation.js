// electron/ipc/reconciliation.js
// Non-destructive 15-day reconciliation (Phase 4/4b).
//
// Invariants (non-negotiable):
//   - NEVER deletes bills, bill_items, payments, khata, orders/KOT,
//     stock_movements, inventory, purchases, expenses, statutory rows,
//     users, settings or bill-number sequences.
//   - reporting_periods is a LOGICAL boundary (open→closed), not a wipe.
//   - Price reset NEVER runs before the gating cloud_uploads row reaches
//     state='verified' — 'acked' alone is not enough.
//   - Apply = single txn: price audit inserts + tier updates + period
//     close + period open + run row. Crash before COMMIT = clean abort;
//     idem_key makes replays no-ops.
//   - Rollback = table-only price restore from price_change_audit.
const { ipcMain } = require('electron');
const { getDb, flushDbNow } = require('../../database/db');
const priceReset = require('../utils/priceReset');
const outbox = require('../cloud/outbox');
const { pinThrottleCheck, pinThrottleFail, pinThrottleReset, findOwnerByPin } = require('../utils/pinGuard');

function hasTable(db, t) {
  const r = db.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", [t]);
  return r.length > 0;
}

function getSetting(db, key, fallback = '') {
  const s = db.prepare('SELECT value FROM settings WHERE key=?');
  s.bind([key]);
  const r = s.step() ? s.getAsObject() : null;
  s.free();
  return r ? r.value : fallback;
}

function verifyOwnerPin(db, pin) {
  // findOwnerByPin = house convention (bcrypt + legacy plaintext, throttle-friendly)
  return !!findOwnerByPin(db, pin);
}

// Current open reporting period; lazily creates the first one.
function currentPeriod(db) {
  const s = db.prepare("SELECT * FROM reporting_periods WHERE state='open' ORDER BY period_id DESC LIMIT 1");
  const row = s.step() ? s.getAsObject() : null;
  s.free();
  if (row) return row;
  // First-ever period: boundary = oldest recorded business activity so a
  // fresh install doesn't pretend history predates it.
  const first = db.exec("SELECT MIN(paid_at) FROM bills");
  const start = (first.length && first[0].values[0][0]) || new Date().toISOString().slice(0, 19).replace('T', ' ');
  db.run("INSERT INTO reporting_periods (started_at, state, created_at) VALUES (?, 'open', datetime('now','localtime'))", [start]);
  const id = db.exec('SELECT last_insert_rowid() i')[0].values[0][0];
  return { period_id: id, started_at: start, state: 'open' };
}

function isReconEnabled(db) {
  return getSetting(db, 'recon_enabled', 'false') === 'true';
}
function periodDays(db) {
  const n = Number(getSetting(db, 'recon_period_days', '15'));
  return n > 0 ? n : 15;
}

// Gate: newest verified archive. 'verified' only — never acked/pending.
function verifiedArchive(db) {
  if (!hasTable(db, 'cloud_uploads')) return null;
  const s = db.prepare(
    `SELECT * FROM cloud_uploads
     WHERE state IN ('verified','restore_validated')
     ORDER BY verified_at DESC, completed_at DESC LIMIT 1`);
  const row = s.step() ? s.getAsObject() : null;
  s.free();
  return row;
}

function dueInfo(db) {
  const p = currentPeriod(db);
  const days = periodDays(db);
  const started = new Date(String(p.started_at).replace(' ', 'T'));
  const dueAt = new Date(started.getTime() + days * 86400000);
  const due = isReconEnabled(db) && Date.now() >= dueAt.getTime();
  const running = db.prepare("SELECT run_id, state FROM reconciliation_runs WHERE state NOT IN ('completed','rolled_back','failed') LIMIT 1");
  const activeRun = running.step() ? running.getAsObject() : null;
  running.free();
  return { period: p, days, dueAt: dueAt.toISOString().slice(0, 10), due, activeRun };
}

// The apply path. pin = owner confirmation. archiveUploadId optional —
// defaults to the newest verified archive.
function applyRecon(db, { pin, actor = 'owner', archiveUploadId = null } = {}) {
  if (!isReconEnabled(db)) {
    return { success: false, error: 'recon_disabled' };
  }
  if (!verifyOwnerPin(db, pin)) {
    pinThrottleFail('recon');
    return { success: false, error: 'invalid_pin' };
  }
  pinThrottleReset('recon');

  const { period } = dueInfo(db);

  // Archive gate — hard requirement, no bypass.
  let archive;
  if (archiveUploadId) {
    const s = db.prepare("SELECT * FROM cloud_uploads WHERE upload_id=? AND state IN ('verified','restore_validated')");
    s.bind([archiveUploadId]);
    archive = s.step() ? s.getAsObject() : null;
    s.free();
  } else {
    archive = verifiedArchive(db);
  }
  if (!archive) {
    return { success: false, error: 'no_verified_archive',
      detail: 'A cloud archive must reach state=verified before reconciliation may run.' };
  }

  const preview = priceReset.buildPreview(db);
  const idemKey = `period:${period.period_id}`;

  // Idempotency: same period already reconciled → no double application.
  const ex = db.prepare('SELECT run_id, state FROM reconciliation_runs WHERE idem_key=?');
  ex.bind([idemKey]);
  const prev = ex.step() ? ex.getAsObject() : null;
  ex.free();
  if (prev && prev.state === 'completed') {
    return { success: false, error: 'already_reconciled', run_id: prev.run_id };
  }
  if (prev && !['rolled_back', 'failed'].includes(prev.state)) {
    return { success: false, error: 'recon_in_progress', run_id: prev.run_id };
  }

  let runId, applied = 0;
  db.run('BEGIN IMMEDIATE');
  try {
    db.run(
      `INSERT INTO reconciliation_runs
       (state, period_id_from, archive_upload_id, archive_state, preview_json, actor, started_at, idem_key)
       VALUES ('applied', ?, ?, ?, ?, ?, datetime('now','localtime'), ?)`,
      [period.period_id, archive.upload_id, archive.state,
       JSON.stringify({ ...preview, eligible: preview.eligible.length, excluded: preview.excluded.length }),
       actor, idemKey]
    );
    runId = db.exec('SELECT last_insert_rowid() i')[0].values[0][0];

    applied = priceReset.applyReset(db, runId, preview);

    // Close current period, open the next — single txn with prices so a
    // crash can never leave prices changed under an un-advanced period.
    const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
    db.run("UPDATE reporting_periods SET state='closed', ended_at=?, recon_run_id=? WHERE period_id=?",
      [now, runId, period.period_id]);
    db.run("INSERT INTO reporting_periods (started_at, state, created_at) VALUES (?, 'open', datetime('now','localtime'))",
      [now]);
    const newPeriodId = db.exec('SELECT last_insert_rowid() i')[0].values[0][0];

    db.run('UPDATE reconciliation_runs SET period_id_to=?, changes_applied=?, completed_at=datetime(\'now\',\'localtime\'), state=\'completed\' WHERE run_id=?',
      [newPeriodId, applied, runId]);
    db.run('COMMIT');
  } catch (e) {
    try { db.run('ROLLBACK') } catch (_) {}
    try {
      db.run("UPDATE reconciliation_runs SET state='failed', error=? WHERE run_id=?",
        [String(e.message).slice(0, 400), runId || -1]);
    } catch (_) {}
    return { success: false, error: e.message };
  }

  try { flushDbNow(); } catch (_) { /* flush failure must not un-commit */ }
  return { success: true, run_id: runId, changes_applied: applied };
}

// Table-only price rollback for a specific run.
function rollbackRecon(db, { pin, runId } = {}) {
  if (!verifyOwnerPin(db, pin)) {
    pinThrottleFail('recon');
    return { success: false, error: 'invalid_pin' };
  }
  pinThrottleReset('recon');
  const s = db.prepare("SELECT state FROM reconciliation_runs WHERE run_id=?");
  s.bind([runId]);
  const run = s.step() ? s.getAsObject() : null;
  s.free();
  if (!run) return { success: false, error: 'run_not_found' };
  if (run.state !== 'completed') return { success: false, error: 'run_not_rollbackable' };

  let restored = 0;
  db.run('BEGIN IMMEDIATE');
  try {
    restored = priceReset.rollbackReset(db, runId);
    db.run("UPDATE reconciliation_runs SET state='rolled_back' WHERE run_id=?", [runId]);
    db.run('COMMIT');
  } catch (e) {
    try { db.run('ROLLBACK') } catch (_) {}
    return { success: false, error: e.message };
  }
  try { flushDbNow(); } catch (_) { /* flush failure must not un-commit */ }
  return { success: true, restored };
}

function reconStatus(db) {
  const { period, days, dueAt, due, activeRun } = dueInfo(db);
  const arch = verifiedArchive(db);
  const last = db.prepare('SELECT * FROM reconciliation_runs ORDER BY run_id DESC LIMIT 1');
  const lastRun = last.step() ? last.getAsObject() : null;
  last.free();
  const hist = [];
  const hs = db.prepare('SELECT period_id, started_at, ended_at, state FROM reporting_periods ORDER BY period_id DESC LIMIT 12');
  while (hs.step()) hist.push(hs.getAsObject());
  hs.free();
  return {
    enabled: isReconEnabled(db),
    period_days: days,
    current_period: period,
    due_at: dueAt,
    due,
    active_run: activeRun,
    last_run: lastRun,
    verified_archive: arch ? {
      upload_id: arch.upload_id, state: arch.state,
      verified_at: arch.verified_at, business_date: arch.business_date,
    } : null,
    periods: hist,
    upload_queue: (() => { try { return outbox.queueSummary(); } catch (_) { return null; } })(),
  };
}

function registerReconHandlers() {
  ipcMain.handle('recon:getStatus', () => {
    try { return reconStatus(getDb()); } catch (e) { return { error: e.message }; }
  });

  ipcMain.handle('recon:preview', () => {
    try { return priceReset.buildPreview(getDb()); } catch (e) { return { error: e.message }; }
  });

  ipcMain.handle('recon:apply', (_, pin, archiveUploadId) => {
    const lockSec = pinThrottleCheck('recon');
    if (lockSec > 0) return { success: false, error: 'pin_locked', retry_after_s: lockSec };
    try { return applyRecon(getDb(), { pin, archiveUploadId }); }
    catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('recon:rollback', (_, pin, runId) => {
    const lockSec = pinThrottleCheck('recon');
    if (lockSec > 0) return { success: false, error: 'pin_locked', retry_after_s: lockSec };
    try { return rollbackRecon(getDb(), { pin, runId }); }
    catch (e) { return { success: false, error: e.message }; }
  });
}

module.exports = { registerReconHandlers, reconStatus, applyRecon, rollbackRecon, currentPeriod, dueInfo };
