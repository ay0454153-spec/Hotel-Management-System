import React, { useState, useRef, useEffect } from 'react'
import { Eye, IndianRupee, MoreVertical, Pencil, FileText, MessageCircle, MessageSquare, BellRing, User } from 'lucide-react'
import { parseISO, isValid } from 'date-fns'
import { fmtDateTime } from '../../utils/datetime'
import { ROW_BAND } from '../../utils/rowNav'

function safeDate(v) {
  if (!v) return null
  const d = parseISO(v)
  return isValid(d) ? d : null
}

// Compact per-row overflow menu — keeps the table dense instead of seven
// buttons per row.
function RowMenu({ items }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  useEffect(() => {
    if (!open) return
    const close = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])
  const visible = items.filter(Boolean)
  if (visible.length === 0) return null
  return (
    <div className="relative" ref={ref}>
      <button
        onClick={(e) => { e.stopPropagation(); setOpen(o => !o) }}
        className="w-7 h-7 flex items-center justify-center rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-600"
        title="More actions"
      >
        <MoreVertical className="w-4 h-4" />
      </button>
      {open && (
        <div className="absolute right-0 top-8 z-20 w-44 bg-white border border-gray-200 rounded-lg shadow-lg py-1">
          {visible.map((it, i) => (
            <button
              key={i}
              onClick={(e) => { e.stopPropagation(); setOpen(false); it.onClick() }}
              className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-gray-700 hover:bg-amber-50 hover:text-amber-700 text-left"
            >
              {it.icon && <it.icon className="w-3.5 h-3.5" />}
              {it.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

// Compact accounts-style customer table. `rows` are merged customer+khata
// records; legacy unlinked khata entries arrive with `legacy: true`.
export function KhataCustomerTable({ rows, currency, onView, onCollect, onEdit, onPdf, onWhatsApp, onSms, onReminder, canManage, highlightedIdx }) {
  const fmt = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`

  return (
    <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="bg-gray-50 border-b border-gray-200 text-left">
              <th className="px-4 py-2.5 text-[11px] font-semibold text-gray-500 uppercase tracking-wide">Customer</th>
              <th className="px-3 py-2.5 text-[11px] font-semibold text-gray-500 uppercase tracking-wide">Phone</th>
              <th className="px-3 py-2.5 text-[11px] font-semibold text-gray-500 uppercase tracking-wide">Group</th>
              <th className="px-3 py-2.5 text-[11px] font-semibold text-gray-500 uppercase tracking-wide text-center">Bills</th>
              <th className="px-3 py-2.5 text-[11px] font-semibold text-gray-500 uppercase tracking-wide text-right">Outstanding</th>
              <th className="px-3 py-2.5 text-[11px] font-semibold text-gray-500 uppercase tracking-wide">Last Activity</th>
              <th className="px-3 py-2.5 text-[11px] font-semibold text-gray-500 uppercase tracking-wide text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {rows.map((r, rIdx) => {
              const lastActivity = safeDate(r.oldest_bill)
              const hasDue = Number(r.total_amount) > 0
              return (
                <tr
                  key={r.legacy ? `legacy-${r.customer}` : `cust-${r.id}`}
                  data-row-idx={rIdx}
                  onClick={() => onView(r)}
                  className={`cursor-pointer transition-colors ${rIdx === highlightedIdx ? ROW_BAND : 'hover:bg-amber-50/40'}`}
                >
                  <td className="px-4 py-2.5">
                    <div className="flex items-center gap-2">
                      <User className="w-3.5 h-3.5 text-gray-400 flex-shrink-0" />
                      <span className="font-semibold text-gray-900">{r.customer || r.name}</span>
                      {r.legacy && (
                        <span className="text-[11px] px-1.5 py-0.5 rounded bg-gray-100 text-gray-500 font-medium">Legacy</span>
                      )}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-gray-600">{r.phone || '—'}</td>
                  <td className="px-3 py-2.5">
                    {r.group_name ? (
                      <span className="text-xs px-2 py-0.5 rounded-full bg-violet-50 text-violet-700 border border-violet-100 font-medium">{r.group_name}</span>
                    ) : (
                      <span className="text-gray-400 text-xs">—</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-center text-gray-600">{r.bill_count || 0}</td>
                  <td className={`px-3 py-2.5 text-right font-bold ${hasDue ? 'text-amber-600' : 'text-gray-400'}`}>
                    {fmt(r.total_amount)}
                  </td>
                  <td className="px-3 py-2.5 text-xs text-gray-500">
                    <span className="font-semibold text-gray-600">{fmtDateTime(lastActivity)}</span>
                  </td>
                  <td className="px-3 py-2.5" onClick={e => e.stopPropagation()}>
                    <div className="flex items-center justify-end gap-1">
                      <button
                        onClick={() => onView(r)}
                        className="w-7 h-7 flex items-center justify-center rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-600"
                        title="View"
                      >
                        <Eye className="w-4 h-4" />
                      </button>
                      {hasDue && (
                        <button
                          onClick={() => onCollect(r)}
                          className="w-7 h-7 flex items-center justify-center rounded-lg text-emerald-500 hover:bg-emerald-50 hover:text-emerald-600"
                          title="Collect"
                        >
                          <IndianRupee className="w-4 h-4" />
                        </button>
                      )}
                      <RowMenu items={[
                        !r.legacy && canManage ? { icon: Pencil, label: 'Edit Customer', onClick: () => onEdit(r) } : null,
                        !r.legacy ? { icon: FileText, label: 'PDF Statement', onClick: () => onPdf(r) } : null,
                        !r.legacy ? { icon: MessageCircle, label: 'WhatsApp', onClick: () => onWhatsApp(r) } : null,
                        !r.legacy ? { icon: MessageSquare, label: 'SMS', onClick: () => onSms(r) } : null,
                        !r.legacy ? { icon: BellRing, label: 'Reminder', onClick: () => onReminder(r) } : null,
                      ]} />
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
