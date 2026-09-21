import React from 'react'
import { ArrowLeft, Printer, Download } from 'lucide-react'
import { Button } from '../shared/Button'
import { ExportMenu } from './ExportMenu'
import { format, startOfMonth } from 'date-fns'

export const fmtC = (v, sym = '₹') => `${sym}${Number(v || 0).toLocaleString('en-IN')}`

export const defaultRange = () => ({
  start: format(startOfMonth(new Date()), 'yyyy-MM-dd'),
  end: format(new Date(), 'yyyy-MM-dd'),
})

export function DateRangeBar({ start, end, onChange }) {
  return (
    <div className="flex items-center gap-2 no-print">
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

export function PrintButton() {
  return (
    <Button variant="secondary" size="sm" icon={Printer} onClick={() => window.print()}>
      Print
    </Button>
  )
}

export function CsvButton({ onClick, label = 'Export CSV' }) {
  return (
    <Button variant="secondary" size="sm" icon={Download} onClick={onClick}>
      {label}
    </Button>
  )
}

// Shared report chrome: back link, title, filters, actions, and
// loading / empty / error states. Panels render their table as children.
export function ReportShell({
  title, description, onBack, filters, actions, doc, dateTag, stats,
  loading, error, isEmpty, emptyText = 'No data for this selection', children,
}) {
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between no-print">
        <button
          onClick={onBack}
          className="flex items-center gap-1.5 text-sm font-semibold text-gray-500 hover:text-amber-600 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" /> All Reports
        </button>
        {(actions || doc) && (
          <div className="flex items-center gap-2">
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
                <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide">{s.label}</div>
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
          <div className="h-40 flex items-center justify-center text-sm text-red-500">
            Failed to load report. Try refreshing.
          </div>
        ) : isEmpty ? (
          <div className="h-40 flex items-center justify-center text-sm text-gray-400">{emptyText}</div>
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
