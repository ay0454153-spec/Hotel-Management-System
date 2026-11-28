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
  if (doc.subtitle) lines.push(csvCell(doc.subtitle))
  for (const [l, v] of doc.meta || []) lines.push(`${csvCell(l)},${csvCell(v)}`)
  if (lines.length) lines.push('')
  for (const t of doc.tables || []) {
    if (t.title) { lines.push(csvCell(t.title)); }
    if (t.head?.length) lines.push(t.head.map((h) => csvCell(h.label)).join(','))
    for (const r of t.rows || []) lines.push(r.map(csvCell).join(','))
    for (const r of t.foot || []) lines.push(r.map(csvCell).join(','))
    lines.push('')
  }
  return lines.join('\n')
}

// Tab-separated — pastes straight into Excel/Sheets from the clipboard.
export function docToTsv(doc) {
  const cell = (v) => String(v ?? '').replace(/[\t\n\r]+/g, ' ').trim()
  const lines = []
  if (doc.title) lines.push(cell(doc.title))
  if (doc.subtitle) lines.push(cell(doc.subtitle))
  for (const [l, v] of doc.meta || []) lines.push(`${cell(l)}\t${cell(v)}`)
  if (lines.length) lines.push('')
  for (const t of doc.tables || []) {
    if (t.title) lines.push(cell(t.title))
    if (t.head?.length) lines.push(t.head.map((h) => cell(h.label)).join('\t'))
    for (const r of t.rows || []) lines.push(r.map(cell).join('\t'))
    for (const r of t.foot || []) lines.push(r.map(cell).join('\t'))
    lines.push('')
  }
  return lines.join('\n')
}

// HTML flavor for the clipboard — Excel and Sheets prefer text/html over
// TSV on paste, so "Copy for Excel" writes both (see ExportMenu).
export function docToHtml(doc) {
  const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  let h = ''
  if (doc.title) h += `<b>${esc(doc.title)}</b><br>`
  if (doc.subtitle) h += `${esc(doc.subtitle)}<br>`
  for (const [l, v] of doc.meta || []) h += `${esc(l)}\t${esc(v)}<br>`
  for (const t of doc.tables || []) {
    if (t.title) h += `<br><b>${esc(t.title)}</b><br>`
    h += '<table>'
    if (t.head?.length) h += '<tr>' + t.head.map((x) => `<th>${esc(x?.label ?? x)}</th>`).join('') + '</tr>'
    for (const r of t.rows || []) h += '<tr>' + (Array.isArray(r) ? r : [r]).map((c) => `<td>${esc(c)}</td>`).join('') + '</tr>'
    for (const r of t.foot || []) h += '<tr>' + (Array.isArray(r) ? r : [r]).map((c) => `<td>${esc(c)}</td>`).join('') + '</tr>'
    h += '</table>'
  }
  return h
}

export function docFileName(doc, dateTag) {
  const base = String(doc?.title || 'report').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  return dateTag ? `${base}-${dateTag}` : base
}
