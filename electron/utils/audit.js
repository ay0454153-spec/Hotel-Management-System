// Append-only audit feed for trust-relevant actions (v91+).
// Best-effort: schemas older than v91 lack the table — a failed write must
// never break the underlying action.
function writeAudit(db, {
  actorId = null, actorName = null,
  action, entityType = null, entityId = null, entityLabel = null,
  detail = null, amount = null,
}) {
  try {
    const stmt = db.prepare(`INSERT INTO audit_events
      (actor_id, actor_name, action, entity_type, entity_id, entity_label, detail, amount)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    stmt.run([actorId, actorName, action, entityType, entityId, entityLabel, detail, amount])
    stmt.free()
  } catch (e) { /* pre-v91 schema — audit_events absent */ }
}

module.exports = { writeAudit }
