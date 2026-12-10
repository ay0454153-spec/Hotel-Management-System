// electron/cloud/outbox.js
// Durable upload outbox backed by the cloud_uploads table (migration v73).
// The volatile in-memory agent buffer must never carry backups — this queue
// survives restarts, resumes partial transfers and dedupes identical bytes.
//
// States:
//   pending           local snapshot exists, awaits upload
//   uploading         transfer in progress (chunked)
//   acked             server receipt + SHA-256 match confirmed
//   verified          server-side archive validation passed
//   restore_validated an isolated restore drill succeeded
//   failed            retryable failure (bounded attempts then stays failed)
//   orphaned          local file missing/rotated away before upload finished
//   corrupt           local file failed hash/validation check
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { getDb, getDbFilePath, isValidSQLiteDatabase } = require('../../database/db');

const MAX_ATTEMPTS = 30;
const CHUNK_SIZE = 512 * 1024;

function nowIso() { return new Date().toISOString(); }
function uuid() { return crypto.randomUUID(); }

function fileSha256(filePath) {
  const h = crypto.createHash('sha256');
  h.update(fs.readFileSync(filePath));
  return h.digest('hex');
}

function tableExists(db) {
  try {
    const r = db.exec("SELECT name FROM sqlite_master WHERE type='table' AND name='cloud_uploads'");
    return r.length > 0 && r[0].values.length > 0;
  } catch (_) { return false; }
}

// Enqueue a validated local snapshot for upload. Idempotent on sha256 —
// identical bytes are never queued twice. Never throws to the caller's
// critical path unless the DB write itself fails (returns {ok:false}).
function enqueueBackup({ kind = 'shift_close', shiftId = null, periodId = null, businessDate = null, filePath }) {
  const db = getDb();
  if (!tableExists(db)) return { ok: false, error: 'cloud_uploads_missing' };
  try {
    if (!fs.existsSync(filePath)) return { ok: false, error: 'file_missing' };
    if (!isValidSQLiteDatabase(filePath)) return { ok: false, error: 'file_invalid' };
    const stat = fs.statSync(filePath);
    const sha = fileSha256(filePath);

    // Dedupe: same bytes already tracked — revive failed rows instead of
    // duplicating the upload.
    const ex = db.prepare('SELECT upload_id, state FROM cloud_uploads WHERE sha256 = ?');
    ex.bind([sha]);
    const existing = ex.step() ? ex.getAsObject() : null;
    ex.free();
    if (existing) {
      if (['failed', 'corrupt'].includes(existing.state)) {
        db.run(
          "UPDATE cloud_uploads SET state='pending', attempts=0, next_retry_at=NULL, last_error=NULL, error_category=NULL, local_path=?, file_size=?, updated_at=? WHERE upload_id=?",
          [filePath, stat.size, nowIso(), existing.upload_id]
        );
        return { ok: true, uploadId: existing.upload_id, revived: true };
      }
      return { ok: true, uploadId: existing.upload_id, duplicate: true };
    }

    const uploadId = uuid();
    db.run(
      `INSERT INTO cloud_uploads
       (upload_id, kind, shift_id, period_id, business_date, local_path, file_name,
        file_size, sha256, state, chunk_size, bytes_sent, attempts, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,'pending',?,0,0,?,?)`,
      [uploadId, kind, shiftId, periodId, businessDate, filePath, path.basename(filePath),
       stat.size, sha, CHUNK_SIZE, nowIso(), nowIso()]
    );
    return { ok: true, uploadId };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

// Startup recovery: find shift-backup snapshots on disk that never got an
// outbox row (crash between rename and enqueue) and queue them. Also mark
// rows whose file vanished as orphaned — never silently drop them.
function reconcileOutbox() {
  const db = getDb();
  if (!tableExists(db)) return { scanned: 0, enqueued: 0, orphaned: 0 };
  let orphaned = 0;

  const rows = [];
  const st = db.prepare("SELECT upload_id, local_path, state FROM cloud_uploads WHERE state IN ('pending','uploading')");
  while (st.step()) rows.push(st.getAsObject());
  st.free();
  for (const r of rows) {
    if (!fs.existsSync(r.local_path)) {
      db.run("UPDATE cloud_uploads SET state='orphaned', error_category='file_missing', last_error='snapshot file missing on disk', updated_at=? WHERE upload_id=?",
        [nowIso(), r.upload_id]);
      orphaned++;
    } else if (r.state === 'uploading') {
      // Crash mid-upload: return to pending so the worker re-checks session
      // state and resumes from server-reported byte offset.
      db.run("UPDATE cloud_uploads SET state='pending', updated_at=? WHERE upload_id=?", [nowIso(), r.upload_id]);
    }
  }

  // Disk scan: enqueue any shift snapshot that has no outbox row.
  let scanned = 0, enqueued = 0;
  try {
    const backupDir = path.join(path.dirname(getDbFilePath()), 'backups', 'shifts');
    if (fs.existsSync(backupDir)) {
      for (const f of fs.readdirSync(backupDir)) {
        if (!f.startsWith('hotel-krishiraj-shift-') || !f.endsWith('.db')) continue;
        const fp = path.join(backupDir, f);
        scanned++;
        const byPath = db.prepare('SELECT upload_id FROM cloud_uploads WHERE local_path = ?');
        byPath.bind([fp]);
        const has = byPath.step();
        byPath.free();
        if (!has) {
          const r = enqueueBackup({ kind: 'shift_close', filePath: fp });
          if (r.ok && !r.duplicate) enqueued++;
        }
      }
    }
  } catch (_) { /* orphan scan is best-effort */ }

  return { scanned, enqueued, orphaned };
}

// Fetch the next upload eligible for work.
function nextDue() {
  const db = getDb();
  const st = db.prepare(
    `SELECT * FROM cloud_uploads
     WHERE state='pending' AND (next_retry_at IS NULL OR next_retry_at <= ?)
     ORDER BY created_at LIMIT 1`
  );
  st.bind([nowIso()]);
  const row = st.step() ? st.getAsObject() : null;
  st.free();
  return row;
}

function claim(uploadId) {
  const db = getDb();
  db.run("UPDATE cloud_uploads SET state='uploading', updated_at=? WHERE upload_id=? AND state='pending'",
    [nowIso(), uploadId]);
}

function setField(uploadId, fields) {
  const db = getDb();
  const cols = Object.keys(fields);
  const sets = cols.map(c => `${c} = ?`).join(', ');
  db.run(`UPDATE cloud_uploads SET ${sets}, updated_at=? WHERE upload_id=?`,
    [...cols.map(c => fields[c]), nowIso(), uploadId]);
}

function markProgress(uploadId, sessionId, bytesSent) {
  setField(uploadId, { session_id: sessionId, bytes_sent: bytesSent });
}

function markAcked(uploadId, serverArchiveId) {
  setField(uploadId, { state: 'acked', server_archive_id: serverArchiveId });
}

function markVerified(uploadId) {
  setField(uploadId, { state: 'verified', verified_at: nowIso(), completed_at: nowIso() });
}

function markRestoreValidated(uploadId) {
  setField(uploadId, { state: 'restore_validated', completed_at: nowIso() });
}

function markCorrupt(uploadId, msg) {
  setField(uploadId, { state: 'corrupt', error_category: 'integrity', last_error: String(msg || '').slice(0, 400) });
}

// Retryable failure: bounded backoff, capped attempts.
function markRetry(uploadId, attempts, category, msg) {
  const n = (attempts || 0) + 1;
  const delayMs = Math.min(30 * 60 * 1000, 5000 * Math.pow(2, Math.min(n, 12)));
  const next = new Date(Date.now() + delayMs).toISOString();
  setField(uploadId, {
    state: n >= MAX_ATTEMPTS ? 'failed' : 'pending',
    attempts: n,
    next_retry_at: n >= MAX_ATTEMPTS ? null : next,
    error_category: String(category || 'unknown').slice(0, 60),
    last_error: String(msg || '').slice(0, 400),
  });
}

// Owner-facing queue summary for monitoring UI / cloud status.
function queueSummary() {
  const db = getDb();
  if (!tableExists(db)) return { available: false };
  const q = (sql, args = []) => {
    const s = db.prepare(sql);
    if (args.length) s.bind(args);
    const r = s.step() ? s.getAsObject() : {};
    s.free();
    return r;
  };
  const counts = q(`SELECT
    SUM(CASE WHEN state='pending' THEN 1 ELSE 0 END) AS pending,
    SUM(CASE WHEN state='uploading' THEN 1 ELSE 0 END) AS uploading,
    SUM(CASE WHEN state='acked' THEN 1 ELSE 0 END) AS acked,
    SUM(CASE WHEN state='verified' THEN 1 ELSE 0 END) AS verified,
    SUM(CASE WHEN state='restore_validated' THEN 1 ELSE 0 END) AS restore_validated,
    SUM(CASE WHEN state='failed' THEN 1 ELSE 0 END) AS failed,
    SUM(CASE WHEN state='orphaned' THEN 1 ELSE 0 END) AS orphaned,
    SUM(CASE WHEN state='corrupt' THEN 1 ELSE 0 END) AS corrupt`);
  const oldest = q(`SELECT MIN(created_at) AS oldest_pending FROM cloud_uploads WHERE state='pending'`);
  const lastVerified = q(`SELECT MAX(verified_at) AS last_verified, MAX(completed_at) AS last_done FROM cloud_uploads WHERE state IN ('verified','restore_validated')`);
  const lastErr = q(`SELECT last_error, error_category FROM cloud_uploads WHERE last_error IS NOT NULL ORDER BY updated_at DESC LIMIT 1`);
  return {
    available: true,
    pending: counts.pending || 0, uploading: counts.uploading || 0,
    acked: counts.acked || 0, verified: counts.verified || 0,
    restore_validated: counts.restore_validated || 0,
    failed: counts.failed || 0, orphaned: counts.orphaned || 0, corrupt: counts.corrupt || 0,
    oldest_pending: oldest.oldest_pending || null,
    last_verified_at: lastVerified.last_verified || null,
    last_error: lastErr.last_error || null,
    last_error_category: lastErr.error_category || null,
  };
}

module.exports = {
  enqueueBackup, reconcileOutbox, nextDue, claim,
  markProgress, markAcked, markVerified, markRestoreValidated,
  markCorrupt, markRetry, queueSummary, fileSha256,
  MAX_ATTEMPTS, CHUNK_SIZE,
};
