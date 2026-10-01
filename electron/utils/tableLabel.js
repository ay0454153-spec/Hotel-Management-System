// Table display label for merged groups.
//
// Live label  — host + currently linked members ("G5 + G6"). Used wherever
//               the order is still active (KOT boards, tickets, held orders).
// Bill label  — snapshot stored in bills.table_label at bill generation, so
//               history keeps "G5 + G6" after the group dissolves on payment.
//
// Both fall back to the plain table_number for single tables, so every
// existing single-table surface renders exactly as before.

// SQL expression (correlated to a `tables` alias) that yields the live label.
// Usage: `${liveTableLabelSql('t')} AS table_label` inside a SELECT that
// joins `tables t`. Members are ordered by table_number for stable output.
function liveTableLabelSql(alias = 't') {
  return `(
    ${alias}.table_number ||
    COALESCE((
      SELECT ' + ' || group_concat(m.table_number, ' + ')
      FROM (SELECT table_number FROM tables WHERE merged_into = ${alias}.id ORDER BY table_number) m
    ), '')
  )`;
}

// Resolve the live label for a table id directly (main-process helpers).
// Returns null when the table does not exist.
function resolveLiveTableLabel(db, tableId) {
  if (!tableId) return null;
  const stmt = db.prepare(`SELECT ${liveTableLabelSql('t')} AS label FROM tables t WHERE t.id = ?`);
  stmt.bind([tableId]);
  const row = stmt.step() ? stmt.getAsObject() : null;
  stmt.free();
  return row?.label || null;
}

module.exports = { liveTableLabelSql, resolveLiveTableLabel };
