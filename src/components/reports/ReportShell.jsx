import React, { useState, useRef, useEffect } from 'react'
import { ArrowLeft, ArrowUpDown, Check, Search } from 'lucide-react'
import { Button } from '../shared/Button'
import { ExportMenu } from './ExportMenu'
import { format, startOfMonth, endOfMonth, subDays, subMonths, startOfDay } from 'date-fns'

export const fmtC = (v, sym = '₹') => `${sym}${Number(v || 0).toLocaleString('en-IN')}`

// Default range: Today. Operators open reports expecting the current day —
// This month / Last 7 / All time remain one-tap presets.
export const defaultRange = () => {
  const t = format(new Date(), 'yyyy-MM-dd')
  return { start: t, end: t }
}

const dFmt = 'yyyy-MM-dd'
// 'All time' needs real far-bound dates — empty strings would make date(?)
// NULL in server-side BETWEEN queries and show nothing at all.
const ALL_START = '1900-01-01'
const ALL_END = '2999-12-31'

// One-tap preset ranges. The active preset highlights amber when the current
// start/end match it exactly — any manual input edit just clears the highlight.
const PRESETS = [
  { key: 'today',     label: 'Today',      get: () => ({ s: new Date(), e: new Date() }) },
  { key: 'yesterday', label: 'Yesterday',  get: () => ({ s: subDays(new Date(), 1), e: subDays(new Date(), 1) }) },
  { key: 'last7',     label: 'Last 7 days',get: () => ({ s: subDays(new Date(), 6), e: new Date() }) },
  { key: 'month',     label: 'This month', get: () => ({ s: startOfMonth(new Date()), e: new Date() }) },
  { key: 'lastmonth', label: 'Last month', get: () => ({ s: startOfMonth(subMonths(new Date(), 1)), e: endOfMonth(subMonths(new Date(), 1)) }) },
  { key: 'all',       label: 'All time',   get: () => ({ s: null, e: null }) },
]

const presetRange = ({ s, e }) => ({
  start: s ? format(startOfDay(s), dFmt) : ALL_START,
  end: e ? format(startOfDay(e), dFmt) : ALL_END,
})

export function DateRangeBar({ start, end, onChange }) {
  const activeKey = PRESETS.find(p => {
    const r = presetRange(p.get())
    return start === r.start && end === r.end
  })?.key

  const pick = (p) => onChange(presetRange(p.get()))

  return (
    <div className="flex flex-wrap items-center gap-1.5 no-print">
      {PRESETS.map(p => (
        <button
          key={p.key}
          onClick={() => pick(p)}
          className={`text-[11px] font-bold px-2.5 py-2 rounded-lg border transition-colors ${
            activeKey === p.key
              ? 'bg-amber-500 border-amber-500 text-white'
              : 'bg-white border-gray-200 text-gray-600 hover:border-amber-400 hover:text-amber-700'
          }`}
        >
          {p.label}
        </button>
      ))}
      <input
        type="date" value={start}
        onChange={e => onChange({ start: e.target.value, end })}
        className="text-xs px-2.5 py-2 border border-gray-200 rounded-lg focus:border-amber-500 outline-none bg-white"
      />
      <span className="text-xs text-gray-400">to</span>
      <input
        type="date" value={end}
        onChange={e => onChange({ start, end: e.target.value })}
        className="text-xs px-2.5 py-2 border border-gray-200 rounded-lg focus:border-amber-500 outline-none bg-white"
      />
    </div>
  )
}

// Per-panel sort + search bar. `options` = [{ key, label }]. The active
// option is highlighted amber with a tick. Selection persists in
// localStorage under `report_sort_<persistKey>` so the client's preferred
// view sticks across sessions.
export function useReportSort(persistKey, options, defaultKey) {
  const [sort, setSort] = useState(() => {
    try {
      const saved = localStorage.getItem(`report_sort_${persistKey}`)
      return options.some(o => o.key === saved) ? saved : defaultKey
    } catch { return defaultKey }
  })
  const pick = (key) => {
    setSort(key)
    try { localStorage.setItem(`report_sort_${persistKey}`, key) } catch {}
  }
  return [sort, pick]
}

export function SortBar({ options, sort, onSort, search, onSearch, searchPlaceholder = 'Search…' }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  const active = options.find(o => o.key === sort)

  useEffect(() => {
    if (!open) return
    const close = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false) }
    window.addEventListener('mousedown', close)
    return () => window.removeEventListener('mousedown', close)
  }, [open])

  return (
    <div className="flex items-center gap-2 no-print">
      {onSearch && (
        <div className="relative">
          <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            value={search}
            onChange={e => onSearch(e.target.value)}
            placeholder={searchPlaceholder}
            className="pl-8 pr-2 py-2 text-xs font-medium bg-white border border-gray-200 rounded-lg outline-none focus:border-amber-500 w-40"
          />
        </div>
      )}
      <div className="relative" ref={ref}>
        <button
          onClick={() => setOpen(o => !o)}
          className="flex items-center gap-1.5 text-xs font-bold px-2.5 py-2 border border-gray-200 rounded-lg bg-white text-gray-700 hover:border-amber-400 transition-colors"
        >
          <ArrowUpDown className="w-3.5 h-3.5 text-gray-400" />
          {active?.label || 'Sort'}
        </button>
        {open && (
          <div className="absolute right-0 top-full mt-1 z-50 bg-white border border-gray-200 rounded-lg shadow-xl min-w-[170px] py-1 overflow-hidden">
            {options.map(o => {
              const isActive = o.key === sort
              return (
                <button
                  key={o.key}
                  onClick={() => { onSort(o.key); setOpen(false) }}
                  className={`w-full flex items-center gap-2 px-3 py-2 text-xs font-semibold text-left transition-colors ${
                    isActive
                      ? 'bg-amber-50 text-amber-700'
                      : 'text-gray-600 hover:bg-gray-50'
                  }`}
                >
                  <Check className={`w-3.5 h-3.5 ${isActive ? 'text-amber-600' : 'text-transparent'}`} />
                  {o.label}
                </button>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}

// Shared report chrome: back link, title, filters, actions, and
// loading / empty / error states. Panels render their table as children.
export function ReportShell({
  title, description, onBack, filters, actions, doc, dateTag, stats, charts,
  loading, error, isEmpty, emptyText = 'No data for this selection', children,
}) {
  // Table | Charts view toggle — only rendered when a panel passes a charts
  // node. Same state under both views: filters/search/range stay mounted,
  // so the chart view can never show different filters than the table.
  const [view, setView] = useState('table')
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between no-print">
        <button
          onClick={onBack}
          className="flex items-center gap-1.5 text-sm font-semibold text-gray-500 hover:text-amber-600 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" /> All Reports
          <kbd className="ml-1 text-[10px] font-bold text-gray-400 border border-gray-200 rounded px-1 py-0.5 bg-gray-50">ESC</kbd>
        </button>
        {(actions || doc || charts) && (
          <div className="flex items-center gap-2">
            {charts && (
              <div className="flex rounded-lg overflow-hidden border border-gray-200">
                {[['table', 'Table'], ['charts', 'Charts']].map(([k, l]) => (
                  <button key={k} onClick={() => setView(k)}
                    className={`px-2.5 py-1.5 text-[11px] font-bold transition-colors ${view === k ? 'bg-amber-500 text-white' : 'bg-white text-gray-500 hover:bg-gray-50'}`}>
                    {l}
                  </button>
                ))}
              </div>
            )}
            {actions}
            {doc && <ExportMenu doc={doc} dateTag={dateTag} disabled={isEmpty} />}
          </div>
        )}
      </div>

      <div className="bg-white border border-gray-200 rounded-xl p-5 shadow-sm">
        <div className="flex items-start justify-between gap-4 mb-4 flex-wrap">
          <div>
            <h2 className="text-base font-bold text-gray-900">{title}</h2>
            {description && <p className="text-xs text-gray-500 mt-0.5">{description}</p>}
          </div>
          {filters}
        </div>

        {!loading && !error && !isEmpty && stats?.length > 0 && (
          <div className="flex flex-wrap gap-2 mb-4">
            {stats.map(s => (
              <div key={s.label} className="px-3 py-1.5 bg-gray-50 border border-gray-200 rounded-lg min-w-[90px]">
                <div className="text-[11px] font-semibold text-gray-400 uppercase tracking-wide">{s.label}</div>
                <div className={`text-sm font-bold ${s.tone === 'good' ? 'text-emerald-600' : s.tone === 'bad' ? 'text-red-600' : 'text-gray-900'}`}>{s.value}</div>
              </div>
            ))}
          </div>
        )}

        {loading ? (
          <div className="flex items-center justify-center h-48">
            <div className="w-6 h-6 border-2 border-amber-500/30 border-t-amber-500 rounded-full animate-spin" />
          </div>
        ) : error ? (
          <div className="h-40 flex flex-col items-center justify-center gap-1 text-sm">
            {error?.code === 'FORBIDDEN' || error?.code === 'NOT_AUTHENTICATED' ? (
              <>
                <span className="font-semibold text-amber-600">No access to this report</span>
                <span className="text-xs text-gray-400">Ask the owner to grant it from Users → Access</span>
              </>
            ) : (
              <>
                <span className="text-red-500">Failed to load report. Try refreshing.</span>
                {error?.error && <span className="text-[11px] text-gray-400">{error.error}</span>}
              </>
            )}
          </div>
        ) : isEmpty ? (
          <div className="h-40 flex items-center justify-center text-sm text-gray-400">{emptyText}</div>
        ) : charts && view === 'charts' ? (
          charts
        ) : (
          children
        )}
      </div>
    </div>
  )
}

// Shared table primitives so every report looks identical
export function ReportTable({ head, children, footer }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-gray-500 border-b border-gray-200">
            {head.map((h, i) => (
              <th key={i} className={`py-2 pr-3 font-semibold ${h.right ? 'text-right' : ''}`}>{h.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
        {footer}
      </table>
    </div>
  )
}

export function Td({ children, right, bold, className = '' }) {
  return (
    <td className={`py-2 pr-3 ${right ? 'text-right' : ''} ${bold ? 'font-bold text-gray-900' : 'text-gray-700'} ${className}`}>
      {children}
    </td>
  )
}
