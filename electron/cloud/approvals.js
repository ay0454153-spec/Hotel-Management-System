// electron/cloud/approvals.js
// Remote owner approvals — the PIN-gate alternative. Staff hit a gated
// action (void/return/regenerate), request approval instead of typing the
// PIN, the owner decides in the portal, and the decision arrives through
// the agent job channel 'cloud:approvalDecision'. The local cloud_approvals
// row is the one-time credential: gateByApproval consumes it at the
// requireTxnPin site so an approved request authorises exactly one run.
//
// Kind ↔ handler contract — payload field names match each handler's
// existing arg shape so the executor can replay the staff member's intent.

const KINDS = ['bill_void', 'bill_unvoid', 'sales_return', 'bill_regenerate'];

// kind → IPC channel executed on approval.
const KIND_CHANNELS = {
  bill_void: 'billing:voidBill',
  bill_unvoid: 'billing:unvoidBill',
  sales_return: 'billing:returnItems',
  bill_regenerate: 'billing:cancelBill',
};

// kind → arg builder: (payload, requestId) → positional args for the handler.
// billing:cancelBill is positional (billId, opts); the rest take one object.
const ARG_BUILDERS = {
  bill_void: (p, rid) => [{ billId: p.billId, pin: null, reason: p.reason || null, reopen: !!p.reopen, remoteApprovalId: rid }],
  bill_unvoid: (p, rid) => [{ billId: p.billId, pin: null, reason: p.reason || null, remoteApprovalId: rid }],
  sales_return: (p, rid) => [{ billId: p.billId, items: p.items || [], pin: null, reason: p.reason || null, refundMethod: p.refundMethod || 'cash', remoteApprovalId: rid }],
  bill_regenerate: (p, rid) => [p.billId, { regenerate: true, pin: null, reason: p.reason || 'regenerate bill', remoteApprovalId: rid }],
};

function isValidKind(k) { return KINDS.includes(k); }

// The requireTxnPin replacement for remote-approved actions. Checks the
// local mirror row: must exist, match the action's kind, and still be in
// 'approved' state — then stamps it 'consumed' so the same cloud approval
// can't run twice (or be replayed after a restart).
// Returns the same {ok, owner, error} contract as requireTxnPin so
// billing handlers swap one line.
function gateByApproval(db, requestId, kind) {
  if (!requestId || typeof requestId !== 'string') {
    return { ok: false, error: 'Missing approval reference' };
  }
  let row = null;
  try {
    const st = db.prepare('SELECT request_id, kind, status, decided_by FROM cloud_approvals WHERE request_id=?');
    st.bind([requestId]);
    row = st.step() ? st.getAsObject() : null;
    st.free();
  } catch (e) {
    return { ok: false, error: 'Approval store unavailable' };
  }
  if (!row) return { ok: false, error: 'Unknown approval request' };
  if (row.kind !== kind) return { ok: false, error: 'Approval does not cover this action' };
  if (row.status !== 'approved') return { ok: false, error: `Approval is ${row.status}, not approved` };
  db.prepare("UPDATE cloud_approvals SET status='consumed' WHERE request_id=? AND status='approved'").run([requestId]);
  return { ok: true, owner: { id: null, name: row.decided_by || 'remote owner' }, remoteApproval: true };
}

function recordPending(db, { request_id, kind, payload, requested_by }) {
  db.prepare(`INSERT INTO cloud_approvals (request_id, kind, payload, status, requested_by)
              VALUES (?, ?, ?, 'pending', ?)
              ON CONFLICT(request_id) DO NOTHING`).run(
    [request_id, kind, JSON.stringify(payload || {}), requested_by || null]);
}

function applyDecision(db, { request_id, decision, decided_by_name }) {
  const st = db.prepare('SELECT request_id, kind, status, payload FROM cloud_approvals WHERE request_id=?');
  st.bind([request_id]);
  const row = st.step() ? st.getAsObject() : null;
  st.free();
  if (!row) return { found: false, row: null };
  if (row.status !== 'pending') return { found: true, row, already: row.status };
  db.prepare("UPDATE cloud_approvals SET status=?, decided_by=?, decided_at=datetime('now','localtime') WHERE request_id=?")
    .run([decision === 'approved' ? 'approved' : 'rejected', decided_by_name || null, request_id]);
  return { found: true, row: { ...row, status: decision }, already: null };
}

function markResult(db, requestId, status, result) {
  db.prepare('UPDATE cloud_approvals SET status=?, result=? WHERE request_id=?')
    .run([status, result ? JSON.stringify(result).slice(0, 4000) : null, requestId]);
}

function listApprovals(db, limit = 50) {
  try {
    const st = db.prepare('SELECT request_id, kind, payload, status, requested_by, decided_by, decided_at, created_at FROM cloud_approvals ORDER BY created_at DESC LIMIT ?');
    st.bind([limit]);
    const rows = [];
    while (st.step()) rows.push(st.getAsObject());
    st.free();
    return rows;
  } catch (_) {
    return []; // pre-v113 schema — feature unavailable
  }
}

module.exports = {
  KINDS, KIND_CHANNELS, ARG_BUILDERS, isValidKind,
  gateByApproval, recordPending, applyDecision, markResult, listApprovals,
};
