import React, { useEffect, useState } from 'react'
import { FileDown, Printer } from 'lucide-react'
import { Modal } from '../Modal'
import { Button } from '../shared/Button'
import { useToast } from '../Toast'
import { fmtPrice } from './posUtils'

// eBill — LOCAL, read-only digital bill preview. Fetches the authoritative
// bill (items + payments ledger) via billing:getBill and renders it for the
// customer to view on the POS screen. Fully offline: no network, no share,
// no mutation — opening this modal changes nothing in the database.
//
// draftBill: a cart-shaped estimate shown before a bill exists — the
// customer-facing 'live bill' preview. Re-renders when the prop updates.
export function EBillModal({ billId, draftBill = null, onClose, currency }) {
  const isDraft = !billId && !!draftBill
  const [bill, setBill] = useState(null)
  const [error, setError] = useState(null)
  const [pdfBusy, setPdfBusy] = useState(false)
  const [printBusy, setPrintBusy] = useState(false)
  const toast = useToast()

  // Share as PDF — billing:billToPDF renders the receipt HTML, opens the
  // native save dialog, and writes the file. Read-only for the bill itself.
  const handleSharePdf = async () => {
    if (!billId || pdfBusy) return
    setPdfBusy(true)
    try {
      const r = await window.api.billing.toPDF(billId)
      if (r?.success) toast.success(`PDF saved — ${r.filePath}`)
      else if (!r?.cancelled) toast.error(r?.error || 'PDF export failed')
    } catch (e) {
      toast.error(e.message)
    } finally {
      setPdfBusy(false)
    }
  }

  const handlePrint = async () => {
    if (!billId || printBusy) return
    setPrintBusy(true)
    try {
      const r = await window.api.billing.printBill(billId)
      if (!r?.success) toast.error(r?.error || 'Print failed')
    } catch (e) {
      toast.error(e.message)
    } finally {
      setPrintBusy(false)
    }
  }

  useEffect(() => {
    if (isDraft) { setBill(draftBill); setError(null); return }
    if (!billId) { setBill(null); setError(null); return }
    let cancelled = false
    setBill(null)
    setError(null)
    window.api.billing.getBill(billId)
      .then(b => { if (!cancelled) (b && b.id) ? setBill(b) : setError('Bill not found') })
      .catch(e => { if (!cancelled) setError(e.message) })
    return () => { cancelled = true }
  }, [billId, draftBill, isDraft])

  // Live bill — while open, every payment/post-bill edit refetches so the
  // customer-facing view never shows a stale total.
  useEffect(() => {
    if (!billId) return undefined
    const off = window.api.service?.onChanged?.(() => {
      window.api.billing.getBill(billId)
        .then(b => { if (b?.id) setBill(b) })
        .catch(() => {})
    })
    return () => { if (typeof off === 'function') off() }
  }, [billId])

  const payments = (bill?.payments || []).filter(p => p.status === 'completed')
  const paid = Number(bill?.paid_amount || 0)
  const remaining = Number(bill?.remaining ?? bill?.grand_total ?? 0)
  const state = bill?.payment_state || 'unpaid'

  const stateBadge = isDraft
    ? { label: 'DRAFT', cls: 'bg-amber-50 text-amber-700 border-amber-200' }
    : {
    paid: { label: 'PAID', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
    partially_paid: { label: 'PARTIALLY PAID', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
    unpaid: { label: 'UNPAID', cls: 'bg-gray-100 text-gray-600 border-gray-200' },
    voided: { label: 'VOIDED', cls: 'bg-red-50 text-red-600 border-red-200' },
  }[state] || { label: state.toUpperCase(), cls: 'bg-gray-100 text-gray-600 border-gray-200' }

  return (
    <Modal isOpen={!!billId || isDraft} onClose={onClose} title={isDraft ? 'Bill preview' : 'eBill'} size="sm"
      footer={
        <div className="flex gap-2">
          {isDraft ? (
            <div className="flex-1 self-center text-[11px] font-bold text-amber-600">Draft — not billed yet</div>
          ) : (
            <>
              <Button variant="secondary" icon={FileDown} loading={pdfBusy} disabled={!bill} onClick={handleSharePdf} className="flex-1">
                Share PDF
              </Button>
              <Button variant="secondary" icon={Printer} loading={printBusy} disabled={!bill} onClick={handlePrint} className="flex-1">
                Print
              </Button>
            </>
          )}
          <Button onClick={onClose} className="flex-1">Close</Button>
        </div>
      }
    >
      {error ? (
        <div className="py-8 text-center text-sm text-red-600">{error}</div>
      ) : !bill ? (
        <div className="py-10 text-center text-sm text-gray-400">Loading bill…</div>
      ) : (
        <div className="py-1">
          {/* Header */}
          <div className="text-center">
            <div className="text-base font-extrabold text-gray-900 uppercase tracking-wide">
              {bill.restaurant_name || 'HotelBarDost'}
            </div>
            {bill.restaurant_address && (
              <div className="text-[11px] text-gray-500 mt-0.5">{bill.restaurant_address}</div>
            )}
            {bill.restaurant_phone && (
              <div className="text-[11px] text-gray-500">Ph: {bill.restaurant_phone}</div>
            )}
          </div>

          <div className="border-t-2 border-gray-900 my-3" />

          {/* Bill meta */}
          <div className="text-xs space-y-1">
            <div className="flex justify-between">
              <span className="text-gray-500">Bill No</span>
              <span className="font-bold text-gray-900">{bill.bill_number}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-500">Table</span>
              <span className="font-semibold text-gray-800">
                {bill.table_number || (bill.order_type === 'delivery' ? 'Delivery' : 'Takeaway')}
              </span>
            </div>
            {(bill.customer_name || bill.khata_customer_name) && (
              <div className="flex justify-between">
                <span className="text-gray-500">Customer</span>
                <span className="font-semibold text-gray-800">{bill.customer_name || bill.khata_customer_name}</span>
              </div>
            )}
            <div className="flex justify-between">
              <span className="text-gray-500">Date</span>
              <span className="text-gray-800">
                {new Date(bill.paid_at || bill.created_at || Date.now()).toLocaleString('en-IN', {
                  day: '2-digit', month: '2-digit', year: 'numeric',
                  hour: '2-digit', minute: '2-digit', hour12: true,
                })}
              </span>
            </div>
          </div>

          <div className="border-t border-gray-200 my-3" />

          {/* Items */}
          <table className="w-full text-xs">
            <thead>
              <tr className="text-gray-500 border-b border-gray-200">
                <th className="text-left font-semibold py-1">Item</th>
                <th className="text-center font-semibold py-1 w-10">Qty</th>
                <th className="text-right font-semibold py-1 w-14">Rate</th>
                <th className="text-right font-semibold py-1 w-16">Amt</th>
              </tr>
            </thead>
            <tbody>
              {(bill.items || []).map((it, i) => (
                <tr key={i} className="border-b border-gray-50">
                  <td className="py-1.5 pr-1 text-gray-800 align-top">{it.item_name}</td>
                  <td className="py-1.5 text-center text-gray-700 align-top">{it.quantity}</td>
                  <td className="py-1.5 text-right text-gray-700 align-top">{Number(it.unit_price).toFixed(0)}</td>
                  <td className="py-1.5 text-right font-semibold text-gray-900 align-top">{Number(it.total).toFixed(0)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="border-t border-gray-200 my-3" />

          {/* Totals */}
          <div className="text-xs space-y-1">
            {bill.food_subtotal > 0 && bill.liquor_subtotal > 0 && (
              <>
                <div className="flex justify-between text-gray-500">
                  <span>Food Items</span><span>{fmtPrice(bill.food_subtotal, currency)}</span>
                </div>
                <div className="flex justify-between text-gray-500">
                  <span>Liquor Items</span><span>{fmtPrice(bill.liquor_subtotal, currency)}</span>
                </div>
              </>
            )}
            <div className="flex justify-between">
              <span className="text-gray-500">Subtotal</span>
              <span className="font-semibold text-gray-800">{fmtPrice(bill.subtotal, currency)}</span>
            </div>
            {bill.food_gst_amount > 0 && (
              <div className="flex justify-between text-gray-500">
                <span>Food GST ({bill.food_gst_percent}%)</span>
                <span>{fmtPrice(bill.food_gst_amount, currency)}</span>
              </div>
            )}
            {bill.liquor_excise_amount > 0 && (
              <div className="flex justify-between text-gray-500">
                <span>Excise ({bill.liquor_excise_percent}%)</span>
                <span>{fmtPrice(bill.liquor_excise_amount, currency)}</span>
              </div>
            )}
            {bill.discount_amount > 0 && (
              <div className="flex justify-between">
                <span className="text-gray-500">Discount</span>
                <span className="font-semibold text-emerald-600">−{fmtPrice(bill.discount_amount, currency)}</span>
              </div>
            )}
          </div>

          <div className="border-t-2 border-gray-900 my-3" />

          <div className="flex justify-between items-baseline">
            <span className="text-sm font-bold text-gray-900">TOTAL</span>
            <span className="text-xl font-extrabold text-gray-900">{fmtPrice(bill.grand_total, currency)}</span>
          </div>

          {/* Payments */}
          <div className="mt-3 rounded-lg bg-gray-50 border border-gray-100 p-2.5 text-xs space-y-1">
            {payments.length > 0 ? (
              <>
                {payments.map(p => (
                  <div key={p.id} className="flex justify-between">
                    <span className="text-gray-500 uppercase">{p.method}</span>
                    <span className="font-semibold text-gray-800">{fmtPrice(p.amount, currency)}</span>
                  </div>
                ))}
                <div className="flex justify-between border-t border-gray-200 pt-1 mt-1">
                  <span className="text-gray-500">Paid</span>
                  <span className="font-bold text-gray-900">{fmtPrice(paid, currency)}</span>
                </div>
                {remaining > 0.001 && (
                  <div className="flex justify-between">
                    <span className="text-gray-500">Remaining</span>
                    <span className="font-bold text-amber-700">{fmtPrice(remaining, currency)}</span>
                  </div>
                )}
              </>
            ) : (
              <div className="flex justify-between">
                <span className="text-gray-500">Payment</span>
                <span className="font-semibold text-gray-700 uppercase">{bill.payment_method || '—'}</span>
              </div>
            )}
            <div className="flex justify-between items-center pt-1">
              <span className="text-gray-500">Status</span>
              <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full border ${stateBadge.cls}`}>
                {stateBadge.label}
              </span>
            </div>
          </div>
        </div>
      )}
    </Modal>
  )
}
