import { format, parseISO, isValid } from 'date-fns'

// Exact timestamp for history/list displays — replaces relative "x ago".
// Accepts ISO strings, Date objects, or epoch ms. Returns '—' for bad input.
export function fmtDateTime(v, pattern = 'd MMM yyyy, h:mm a') {
  if (!v) return '—'
  try {
    const d = typeof v === 'string' ? parseISO(v) : new Date(v)
    return isValid(d) ? format(d, pattern) : '—'
  } catch {
    return '—'
  }
}

// Local 'YYYY-MM-DD' for date filters / "today". NEVER use
// new Date().toISOString().split('T')[0] — that is UTC and shows the wrong
// day before 05:30 IST.
export function localDateStr(d = new Date()) {
  return format(d instanceof Date ? d : new Date(d), 'yyyy-MM-dd')
}
