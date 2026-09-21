// src/utils/reportDoc.js
// Builds the doc descriptor consumed by window.api.docs.* (see
// services/docs/genericDoc.js for the shape) and derives CSV text from the
// same descriptor so PDF / Print / CSV always show identical numbers.

export function reportDoc({ title, subtitle, meta = [], landscape = false, head = [], rows = [], foot = [] }) {
  return {
    title,
    subtitle,
    meta,
    landscape,
    tables: [{ head, rows, foot }],
  }
}

// Multi-table variant for composite reports (e.g. shift detail + breakdown).
export function reportDocMulti({ title, subtitle, meta = [], landscape = false, tables = [] }) {
  return { title, subtitle, meta, landscape, tables }
}

function csvCell(v) {
  const s = String(v ?? '')
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function docToCsv(doc) {
  const lines = []
  if (doc.title) lines.push(csvCell(doc.title))
  for (const [l, v] of doc.meta || []) lines.push(`${csvCell(l)},${csvCell(v)}`)
  if (lines.length) lines.push('')
  for (const t of doc.tables || []) {
    if (t.head?.length) lines.push(t.head.map((h) => csvCell(h.label)).join(','))
    for (const r of t.rows || []) lines.push(r.map(csvCell).join(','))
    for (const r of t.foot || []) lines.push(r.map(csvCell).join(','))
    lines.push('')
  }
  return lines.join('\n')
}

export function docFileName(doc, dateTag) {
  const base = String(doc?.title || 'report').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  return dateTag ? `${base}-${dateTag}` : base
}
