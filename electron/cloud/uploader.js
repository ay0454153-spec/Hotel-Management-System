// electron/cloud/uploader.js
// Durable backup uploader. Drains the cloud_uploads outbox one item at a
// time over the agent's archive RPCs. Fully restart-safe: progress lives in
// the DB row (session_id + bytes_sent), never in process memory.
//
// Flow per upload:
//   pending → claim → local hash re-verify → archiveBegin (idempotent, may
//   resume existing session) → archiveChunk ×N from server offset →
//   archiveCommit → server hash check → 'acked'. Server-side validation
//   later flips the archive to 'verified' — the uploader's status poll
//   mirrors that state back into the outbox row.
//
// The uploader NEVER blocks POS paths: it runs on a timer, one item at a
// time, and all errors map to bounded retries.
const fs = require('fs');
const outbox = require('./outbox');
const cryptobox = require('./cryptobox');

const TICK_MS = 15 * 1000;
const STATUS_POLL_EVERY = 4; // check server-side verify every ~4 ticks

let timer = null;
let running = false;
let tickCount = 0;
let getTransport = null;
let isPaired = null;

function log(...a) { console.log('UPLOADER:', ...a); }
function warn(...a) { console.warn('UPLOADER:', ...a); }

// Read the upload payload bytes — encrypted if the operator enabled
// backup encryption (see cryptobox.js). Returns {buf, encrypted}.
function readPayload(row) {
  const raw = fs.readFileSync(row.local_path);
  if (cryptobox.isEnabled()) {
    return { buf: cryptobox.encrypt(raw), encrypted: 1 };
  }
  return { buf: raw, encrypted: 0 };
}

async function processOne() {
  const t = getTransport && getTransport();
  if (!t || typeof t.archiveRpc !== 'function') return;
  if (!isPaired || !isPaired()) return;

  const row = outbox.nextDue();
  if (!row) return;

  outbox.claim(row.upload_id);
  try {
    // Local integrity before touching the network — a corrupted or
    // swapped file never reaches the server.
    if (!fs.existsSync(row.local_path)) {
      outbox.markRetry(row.upload_id, row.attempts, 'file_missing', 'snapshot file missing');
      return;
    }
    const { buf, encrypted } = readPayload(row);
    const actualSha = outbox.fileSha256(row.local_path);
    if (row.sha256 && actualSha !== row.sha256) {
      outbox.markCorrupt(row.upload_id, `local sha mismatch: ${actualSha}`);
      return;
    }
    const payloadSha = require('crypto').createHash('sha256').update(buf).digest('hex');

    // Begin/resume: server is idempotent on (installation, upload_id).
    let sessionId = row.session_id;
    let offset = 0;
    if (!sessionId) {
      const r = await t.archiveRpc('archiveBegin', {
        p_upload_id: row.upload_id,
        p_file_name: row.file_name,
        p_file_size: buf.length,
        p_sha256: payloadSha,
        p_encrypted: encrypted,
        p_kind: row.kind,
        p_shift_id: row.shift_id,
        p_business_date: row.business_date,
      });
      if (!r.ok || !r.json || r.json.error) {
        outbox.markRetry(row.upload_id, row.attempts, 'begin_failed',
          (r.json && (r.json.error || r.json.message)) || `http_${r.status}`);
        return;
      }
      if (r.json.already_done && r.json.archive_id) {
        outbox.markAcked(row.upload_id, r.json.archive_id);
        outboxState(row, { encrypted });
        log('already archived', row.upload_id, '→', r.json.archive_id);
        return;
      }
      sessionId = r.json.session_id;
      offset = Number(r.json.bytes_received) || 0;
      outbox.markProgress(row.upload_id, sessionId, offset);
      if (encrypted !== row.encrypted) {
        require('../../database/db').getDb().run(
          'UPDATE cloud_uploads SET encrypted=? WHERE upload_id=?', [encrypted, row.upload_id]);
      }
    } else {
      // Resume: ask the server how much of the session it holds.
      const r = await t.archiveRpc('archiveStatus', { p_session_id: sessionId, p_upload_id: row.upload_id });
      if (r.ok && r.json && r.json.bytes_received != null) {
        offset = Number(r.json.bytes_received);
      } else if (r.json && r.json.archive_state === 'acked' && r.json.archive_id) {
        outbox.markAcked(row.upload_id, r.json.archive_id);
        return;
      }
      // else restart session from zero — begin again
      if (offset === 0) {
        sessionId = null;
        outbox.markProgress(row.upload_id, null, 0);
        const rb = await t.archiveRpc('archiveBegin', {
          p_upload_id: row.upload_id, p_file_name: row.file_name,
          p_file_size: buf.length, p_sha256: payloadSha, p_encrypted: encrypted,
          p_kind: row.kind, p_shift_id: row.shift_id, p_business_date: row.business_date,
        });
        if (!rb.ok || !rb.json || rb.json.error) {
          outbox.markRetry(row.upload_id, row.attempts, 'begin_failed',
            (rb.json && (rb.json.error || rb.json.message)) || `http_${rb.status}`);
          return;
        }
        sessionId = rb.json.session_id;
        offset = Number(rb.json.bytes_received) || 0;
        outbox.markProgress(row.upload_id, sessionId, offset);
      }
    }

    // Chunked transfer — base64 bytea, sequential offsets, server enforces
    // contiguity. Row state stays 'uploading' with bytes_sent mirrored.
    const cs = row.chunk_size || 512 * 1024;
    let sent = offset;
    while (sent < buf.length) {
      const chunk = buf.subarray(sent, Math.min(buf.length, sent + cs));
      const r = await t.archiveRpc('archiveChunk', {
        p_session_id: sessionId,
        p_offset: sent,
        p_data_b64: chunk.toString('base64'),
      });
      if (!r.ok || !r.json || r.json.error) {
        outbox.markRetry(row.upload_id, row.attempts, 'chunk_failed',
          (r.json && (r.json.error || r.json.message)) || `http_${r.status}@off_${sent}`);
        return;
      }
      sent = Number(r.json.bytes_received);
      outbox.markProgress(row.upload_id, sessionId, sent);
    }

    // Commit: server recomputes SHA-256 over assembled bytes.
    const c = await t.archiveRpc('archiveCommit', { p_session_id: sessionId });
    if (c.ok && c.json && c.json.archive_id && c.json.sha_ok) {
      outbox.markAcked(row.upload_id, c.json.archive_id);
      log('acked', row.upload_id, '→', c.json.archive_id);
    } else if (c.json && c.json.sha_ok === false) {
      outbox.markCorrupt(row.upload_id, 'server sha mismatch on commit');
    } else {
      outbox.markRetry(row.upload_id, row.attempts, 'commit_failed',
        (c.json && (c.json.error || c.json.message)) || `http_${c.status}`);
    }
  } catch (e) {
    outbox.markRetry(row.upload_id, row.attempts, 'exception', e.message);
  }
}

function outboxState(row, fields) {
  require('../../database/db').getDb().run(
    `UPDATE cloud_uploads SET ${Object.keys(fields).map(k => `${k}=?`).join(',')} WHERE upload_id=?`,
    [...Object.values(fields), row.upload_id]);
}

// Poll the server for archives that passed server-side validation since
// our last check — mirrors 'verified'/'corrupt' back into the outbox.
async function pollVerifyStates() {
  const t = getTransport && getTransport();
  if (!t || typeof t.archiveRpc !== 'function') return;
  const db = require('../../database/db').getDb();
  const rows = [];
  const st = db.prepare("SELECT upload_id, session_id, server_archive_id FROM cloud_uploads WHERE state='acked'");
  while (st.step()) rows.push(st.getAsObject());
  st.free();
  for (const row of rows) {
    try {
      const r = await t.archiveRpc('archiveStatus', {
        p_upload_id: row.upload_id,
        p_archive_id: row.server_archive_id,
      });
      if (!r.ok || !r.json) continue;
      if (r.json.archive_state === 'verified') outbox.markVerified(row.upload_id);
      else if (r.json.archive_state === 'restore_validated') outbox.markRestoreValidated(row.upload_id);
      else if (r.json.archive_state === 'corrupt') outbox.markCorrupt(row.upload_id, 'server validation failed');
    } catch (_) { /* next tick */ }
  }
}

async function tick() {
  if (running) return;
  running = true;
  try {
    await processOne();
    tickCount++;
    if (tickCount % STATUS_POLL_EVERY === 0) await pollVerifyStates();
  } catch (e) {
    warn('tick error:', e.message);
  } finally {
    running = false;
  }
}

// transportGetter: () => active transport with archiveRpc; pairedGetter: () => bool
function startUploader(transportGetter, pairedGetter) {
  getTransport = transportGetter;
  isPaired = pairedGetter;
  if (timer) return;
  // Recover leftovers from the last process before first tick.
  try {
    const r = outbox.reconcileOutbox();
    if (r.enqueued || r.orphaned) log('startup reconcile:', JSON.stringify(r));
  } catch (e) { warn('reconcile failed:', e.message); }
  timer = setInterval(() => { tick().catch(() => {}); }, TICK_MS);
  timer.unref && timer.unref();
  log('started');
}

function stopUploader() {
  if (timer) { clearInterval(timer); timer = null; }
}

function kick() { tick().catch(() => {}); }

module.exports = { startUploader, stopUploader, kick, _test: { processOne, pollVerifyStates } };
