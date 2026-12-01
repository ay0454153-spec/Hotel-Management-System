import React, { useState, useEffect } from 'react'
import { Modal } from '../Modal'
import { Button } from '../shared/Button'
import { User, FileText, MessageCircle, MessageSquare, BellRing, IndianRupee, Receipt, ChevronDown, ChevronUp, Printer } from 'lucide-react'
import { parseISO, isValid, format } from 'date-fns'
import { ExportMenu } from '../reports/ExportMenu'
import { reportDoc } from '../../utils/reportDoc'
import { useToast } from '../Toast'

function safeDate(v) {
  if (!v) return null
  const d = parseISO(v)
  return isValid(d) ? d : null
}
const fmtDate = (v) => {
  const d = safeDate(v)
  return d ? format(d, 'dd MMM, h:mm a') : '—'
}

// Receipt-style detail for one expanded bill — item lines, then the totals
// footer, styled like a printed chit (dashed rules, right-aligned money).
function BillLines({ detail, fmt }) {
  if (!detail || detail.loading) return <div className="py-4 text-center text-xs text-gray-400">Loading bill…</div>
  if (detail.error) return <div className="py-4 text-center text-xs text-red-400">{detail.error}</div>
  const bill = detail.data
  const items = bill?.items || []
  if (!items.length) return <div className="py-4 text-center text-xs text-gray-400">No items on this bill</div>
  const disc = Number(bill.discount_amount || 0)
  const tax = Number(bill.gst_amount || 0) + Number(bill.food_gst_amount || 0) + Number(bill.liquor_excise_amount || 0)
  const sub = Number(bill.subtotal || 0)
  const grand = Number(bill.grand_total || 0)
  return (
    <div className="bg-white border border-dashed border-gray-300 rounded-lg px-4 py-2.5">
      <div className="divide-y divide-dashed divide-gray-200">
        {items.map(it => (
          <div key={it.id} className="flex justify-between gap-3 py-1 text-xs">
            <span className="text-gray-800 min-w-0 truncate">
              {it.item_name} <span className="text-gray-400">× {it.quantity}</span>
            </span>
            <span className="text-gray-600 whitespace-nowrap">
              <span className="text-gray-400 mr-2">@ {fmt(it.unit_price)}</span>{fmt(Number(it.quantity) * Number(it.unit_price))}
            </span>
          </div>
        ))}
      </div>
      <div className="border-t border-dashed border-gray-300 mt-1 pt-1.5 space-y-0.5 text-xs">
        {(sub > 0 && Math.abs(sub - grand) > 0.005) && (
          <div className="flex justify-between"><span className="text-gray-500">Subtotal</span><span className="text-gray-700">{fmt(sub)}</span></div>
        )}
        {disc > 0 && (
          <div className="flex justify-between"><span className="text-gray-500">Discount</span><span className="text-red-500">−{fmt(disc)}</span></div>
        )}
        {tax > 0 && (
          <div className="flex justify-between"><span className="text-gray-500">Taxes (GST/excise)</span><span className="text-gray-700">{fmt(tax)}</span></div>
        )}
        <div className="flex justify-between font-extrabold text-gray-900 text-[13px] pt-0.5">
          <span>TOTAL</span><span>{fmt(grand)}</span>
        </div>
      </div>
    </div>
  )
}

// Compact customer detail — header, outstanding, bill history, collect panel,
// and manual share actions. History comes from customers:history.
export function KhataCustomerDetail({
  isOpen, onClose, customer, history, historyLoading, currency,
  onCollect, onPdf, onWhatsApp, onSms, onReminder, collecting, user,
}) {
  const [collectBill, setCollectBill] = useState(null)
  const [amount, setAmount] = useState('')
  const [openBill, setOpenBill] = useState(null)      // expanded bill id
  const [billDetail, setBillDetail] = useState({})    // bill id -> {loading,data,error}
  const [printBusy, setPrintBusy] = useState(null)    // bill id currently printing
  const toast = useToast()

  useEffect(() => {
    if (!isOpen) return
    setCollectBill(null); setAmount(''); setOpenBill(null); setBillDetail({})
  }, [isOpen, customer])

  if (!customer) return null
  const fmt = (n) => `₹${Number(n || 0).toFixed(2)}`
  const bills = history || []
  const pending = bills.filter(b => b.khata_status === 'pending' && !b.is_voided)
  const totalOutstanding = pending.reduce((s, b) => s + Number(b.outstanding || 0), 0)

  // Bill-history report — the exact rows on screen, exported through the
  // same doc pipeline every report uses (PDF / print / CSV / Excel).
  const historyDoc = reportDoc({
    title: `Khata Bill Report — ${customer.customer || customer.name}`,
    subtitle: `As of ${format(new Date(), 'dd MMM yyyy, h:mm a')}`,
    meta: [
      customer.phone ? ['Phone', customer.phone] : null,
      customer.group_name ? ['Group', customer.group_name] : null,
      ['Outstanding', fmt(totalOutstanding)],
    ].filter(Boolean),
    head: [
      { label: 'Bill' }, { label: 'Date' }, { label: 'Status' },
      { label: 'Total', right: true }, { label: 'Paid', right: true }, { label: 'Due', right: true },
    ],
    rows: bills.map(b => [
      b.bill_number,
      fmtDate(b.paid_at),
      b.is_voided ? 'Voided' : (b.khata_status === 'pending' ? 'Pending' : 'Collected'),
      fmt(b.grand_total),
      fmt(b.collected),
      fmt(b.outstanding),
    ]),
    foot: bills.length ? [[
      'Total', '', '',
      fmt(bills.reduce((s, b) => s + Number(b.grand_total || 0), 0)),
      fmt(bills.reduce((s, b) => s + Number(b.collected || 0), 0)),
      fmt(bills.reduce((s, b) => s + Number(b.outstanding || 0), 0)),
    ]] : [],
  })

  const startCollect = (bill) => { setCollectBill(bill); setAmount('') }
  // Tap a bill row → expand/collapse its receipt; items lazy-load once.
  const toggleBill = async (b) => {
    const next = openBill === b.id ? null : b.id
    setOpenBill(next)
    if (next && !billDetail[next]?.data && !billDetail[next]?.loading) {
      setBillDetail(d => ({ ...d, [next]: { loading: true } }))
      try {
        const data = await window.api.billing.getBill(next)
        setBillDetail(d => ({ ...d, [next]: { loading: false, data } }))
      } catch (e) {
        setBillDetail(d => ({ ...d, [next]: { loading: false, error: 'Could not load this bill' } }))
      }
    }
  }
  const confirmCollect = (method) => {
    const amt = amount ? parseFloat(amount) : null
    onCollect(collectBill.id, method, amt)
    setCollectBill(null); setAmount('')
  }

  // Print the expanded bill straight from the ledger — same receipt the
  // cashier gets, no need to hunt it down on the POS screen.
  const printBill = async (billId) => {
    if (printBusy) return
    setPrintBusy(billId)
    try {
      const r = await window.api.billing.printBill(billId)
      if (!r?.success) toast.error(r?.error || 'Print failed')
    } catch (e) {
      toast.error(e.message)
    } finally {
      setPrintBusy(null)
    }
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
          <div className="flex items-center justify-between mb-2">
            <div className="text-xs font-bold text-gray-600 uppercase tracking-wide">Bill History</div>
            <ExportMenu doc={historyDoc} dateTag={format(new Date(), 'yyyy-MM-dd')} label="Report" disabled={!bills.length} />
          </div>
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
                        <tr onClick={() => toggleBill(b)} title="Tap to see the bill's items"
                          className={`cursor-pointer hover:bg-amber-50/50 ${isPending ? '' : 'opacity-60'} ${openBill === b.id ? 'bg-amber-50/40' : ''}`}>
                          <td className="px-3 py-2 font-mono text-xs text-gray-700">
                            <span className="inline-flex items-center gap-1">
                              {openBill === b.id ? <ChevronUp className="w-3 h-3 text-amber-500" /> : <ChevronDown className="w-3 h-3 text-gray-300" />}
                              <Receipt className="w-3 h-3 text-gray-400" />{b.bill_number}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-xs text-gray-500">{fmtDate(b.paid_at)}</td>
                          <td className="px-3 py-2 text-right text-gray-700">{fmt(b.grand_total)}</td>
                          <td className="px-3 py-2 text-right text-gray-500">{fmt(b.collected)}</td>
                          <td className={`px-3 py-2 text-right font-bold ${isPending ? 'text-amber-600' : 'text-gray-400'}`}>{fmt(b.outstanding)}</td>
                          <td className="px-3 py-2 text-right">
                            {isPending && (
                              <button onClick={e => { e.stopPropagation(); startCollect(b) }}
                                className="text-xs font-semibold text-emerald-600 hover:text-emerald-700 inline-flex items-center gap-1">
                                <IndianRupee className="w-3 h-3" />Collect
                              </button>
                            )}
                          </td>
                        </tr>
                        {openBill === b.id && (
                          <tr>
                            <td colSpan={6} className="px-3 py-2 bg-gray-50/80">
                              {billDetail[b.id]?.data && (
                                <div className="flex justify-end mb-1">
                                  <button onClick={() => printBill(b.id)} disabled={printBusy === b.id}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-extrabold text-indigo-700 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 transition-colors disabled:opacity-50">
                                    <Printer className="w-3 h-3" /> {printBusy === b.id ? 'Printing…' : 'Print Bill'}
                                  </button>
                                </div>
                              )}
                              <BillLines detail={billDetail[b.id]} fmt={fmt} />
                            </td>
                          </tr>
                        )}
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
