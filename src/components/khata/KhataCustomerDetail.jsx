import React, { useState, useEffect } from 'react'
import { Modal } from '../Modal'
import { Button } from '../shared/Button'
import { User, FileText, MessageCircle, MessageSquare, BellRing, IndianRupee, Receipt } from 'lucide-react'
import { parseISO, isValid, format } from 'date-fns'

function safeDate(v) {
  if (!v) return null
  const d = parseISO(v)
  return isValid(d) ? d : null
}
const fmtDate = (v) => {
  const d = safeDate(v)
  return d ? format(d, 'dd MMM, h:mm a') : '—'
}

// Compact customer detail — header, outstanding, bill history, collect panel,
// and manual share actions. History comes from customers:history.
export function KhataCustomerDetail({
  isOpen, onClose, customer, history, historyLoading, currency,
  onCollect, onPdf, onWhatsApp, onSms, onReminder, collecting, user,
}) {
  const [collectBill, setCollectBill] = useState(null)
  const [amount, setAmount] = useState('')

  useEffect(() => {
    if (!isOpen) return
    setCollectBill(null); setAmount('')
  }, [isOpen, customer])

  if (!customer) return null
  const fmt = (n) => `₹${Number(n || 0).toFixed(2)}`
  const bills = history || []
  const pending = bills.filter(b => b.khata_status === 'pending' && !b.is_voided)
  const totalOutstanding = pending.reduce((s, b) => s + Number(b.outstanding || 0), 0)

  const startCollect = (bill) => { setCollectBill(bill); setAmount('') }
  const confirmCollect = (method) => {
    const amt = amount ? parseFloat(amount) : null
    onCollect(collectBill.id, method, amt)
    setCollectBill(null); setAmount('')
  }

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Customer Detail" size="2xl"
      footer={
        <div className="flex items-center justify-between w-full">
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" icon={FileText} onClick={() => onPdf(customer)}>PDF</Button>
            <Button size="sm" variant="secondary" icon={MessageCircle} onClick={() => onWhatsApp(customer)}>WhatsApp</Button>
            <Button size="sm" variant="secondary" icon={MessageSquare} onClick={() => onSms(customer)}>SMS</Button>
            <Button size="sm" variant="secondary" icon={BellRing} onClick={() => onReminder(customer)}>Reminder</Button>
          </div>
          <Button variant="secondary" onClick={onClose}>Close</Button>
        </div>
      }>
      <div className="space-y-4">
        {/* Header */}
        <div className="flex items-start justify-between">
          <div>
            <div className="flex items-center gap-2">
              <User className="w-4 h-4 text-gray-400" />
              <span className="text-base font-bold text-gray-900">{customer.customer || customer.name}</span>
            </div>
            <div className="text-xs text-gray-500 mt-1 space-x-3">
              {customer.phone && <span>{customer.phone}</span>}
              {customer.group_name && (
                <span className="px-2 py-0.5 rounded-full bg-violet-50 text-violet-700 border border-violet-100 font-medium">{customer.group_name}</span>
              )}
            </div>
          </div>
          <div className="text-right">
            <div className="text-[11px] text-gray-500 uppercase tracking-wide">Outstanding</div>
            <div className="text-xl font-bold text-amber-600">{fmt(totalOutstanding)}</div>
          </div>
        </div>

        {/* Bill history */}
        <div>
          <div className="text-xs font-bold text-gray-600 uppercase tracking-wide mb-2">Bill History</div>
          <div className="border border-gray-200 rounded-lg overflow-hidden max-h-64 overflow-y-auto">
            {historyLoading ? (
              <div className="py-8 text-center text-sm text-gray-400">Loading…</div>
            ) : bills.length === 0 ? (
              <div className="py-8 text-center text-sm text-gray-400">Nothing outstanding</div>
            ) : (
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-gray-50">
                  <tr className="border-b border-gray-200 text-left">
                    <th className="px-3 py-2 text-[11px] font-semibold text-gray-500 uppercase">Bill</th>
                    <th className="px-3 py-2 text-[11px] font-semibold text-gray-500 uppercase">Date</th>
                    <th className="px-3 py-2 text-[11px] font-semibold text-gray-500 uppercase text-right">Total</th>
                    <th className="px-3 py-2 text-[11px] font-semibold text-gray-500 uppercase text-right">Paid</th>
                    <th className="px-3 py-2 text-[11px] font-semibold text-gray-500 uppercase text-right">Due</th>
                    <th className="px-3 py-2 text-[11px] font-semibold text-gray-500 uppercase text-right"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {bills.map(b => {
                    const isPending = b.khata_status === 'pending' && !b.is_voided
                    return (
                      <React.Fragment key={b.id}>
                        <tr className={isPending ? '' : 'opacity-60'}>
                          <td className="px-3 py-2 font-mono text-xs text-gray-700">
                            <span className="inline-flex items-center gap-1"><Receipt className="w-3 h-3 text-gray-400" />{b.bill_number}</span>
                          </td>
                          <td className="px-3 py-2 text-xs text-gray-500">{fmtDate(b.paid_at)}</td>
                          <td className="px-3 py-2 text-right text-gray-700">{fmt(b.grand_total)}</td>
                          <td className="px-3 py-2 text-right text-gray-500">{fmt(b.collected)}</td>
                          <td className={`px-3 py-2 text-right font-bold ${isPending ? 'text-amber-600' : 'text-gray-400'}`}>{fmt(b.outstanding)}</td>
                          <td className="px-3 py-2 text-right">
                            {isPending && (
                              <button onClick={() => startCollect(b)}
                                className="text-xs font-semibold text-emerald-600 hover:text-emerald-700 inline-flex items-center gap-1">
                                <IndianRupee className="w-3 h-3" />Collect
                              </button>
                            )}
                          </td>
                        </tr>
                        {collectBill?.id === b.id && (
                          <tr>
                            <td colSpan={6} className="px-3 py-3 bg-emerald-50/60">
                              <div className="flex flex-wrap items-center gap-3">
                                <div className="text-xs text-gray-600">
                                  Collect from <span className="font-semibold">{customer.customer || customer.name}</span>
                                  {customer.group_name && <span className="text-gray-400"> · {customer.group_name}</span>}
                                  <span className="text-gray-400"> · {b.bill_number} · due {fmt(b.outstanding)}</span>
                                </div>
                                <input
                                  type="number" min="0" step="0.01" max={b.grand_total}
                                  placeholder={`Full ${Number(b.outstanding).toFixed(2)}`}
                                  value={amount} onChange={e => setAmount(e.target.value)}
                                  className="w-32 px-2 py-1.5 text-sm border border-gray-200 rounded-lg focus:border-emerald-400 outline-none"
                                />
                                <div className="flex gap-1.5">
                                  {['cash', 'upi', 'card'].map(m => (
                                    <button key={m} onClick={() => confirmCollect(m)} disabled={collecting}
                                      className="px-3 py-1.5 text-xs font-bold capitalize rounded-lg bg-white border border-gray-200 hover:border-emerald-400 hover:bg-emerald-50 hover:text-emerald-700 disabled:opacity-50">
                                      {m}
                                    </button>
                                  ))}
                                  <button onClick={() => { setCollectBill(null); setAmount('') }}
                                    className="px-3 py-1.5 text-xs font-medium text-gray-500 hover:text-gray-700">Cancel</button>
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    )
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>
    </Modal>
  )
}
