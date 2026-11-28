import React, { useMemo, useState } from 'react'
import { RotateCcw } from 'lucide-react'
import { Modal } from './Modal'
import { useToast } from './Toast'
import { AskOwnerButton } from './AskOwnerButton'

function fmtPrice(n, sym = '₹') { return `${sym}${Number(n || 0).toFixed(2)}` }

// Sales Return — credit-note flow against a settled bill.
// `bill` is the billing:getBill payload: bill_items carry quantity +
// returned_quantity so each line's returnable remainder is derivable.
// Owner PIN is verified in the MAIN process (billing:returnItems) — this
// renderer collects it and never trusts the local role.
// preselectItemId (optional) — a menu_item_id from a history search hit; the
// matching line opens pre-checked so a barcode search lands on the item.
export function ReturnModal({ bill, onClose, onDone, preselectItemId = null }) {
  const toast = useToast()

  const lines = useMemo(() => {
    return (bill?.bill_items || []).map(bi => {
      const remain = Math.max(0, Number(bi.quantity) - Number(bi.returned_quantity || 0))
      return { ...bi, remain }
    }).filter(bi => bi.remain > 0.0005)
  }, [bill])

  // sel: { bill_item_id: returnQty } — toggle picks the full remainder by
  // default; the stepper trims to a partial quantity. Capped server-side too.
  const [sel, setSel] = useState(() => {
    const init = {}
    if (preselectItemId != null) {
      for (const bi of lines) {
        if (Number(bi.menu_item_id) === Number(preselectItemId)) init[bi.bill_item_id] = bi.remain
      }
    }
    return init
  })
  const [reason, setReason] = useState('')
  const [method, setMethod] = useState('cash')
  const [pin, setPin] = useState('')
  const [busy, setBusy] = useState(false)

  const picked = lines.filter(bi => sel[bi.bill_item_id] > 0)
  const pickedSubtotal = picked.reduce((s, bi) => s + Number(bi.unit_price) * sel[bi.bill_item_id], 0)
  // Refund estimate mirrors the service math: proportional share of what the
  // customer actually paid (bill subtotal → grand_total), so a discounted or
  // taxed bill refunds its true share, not the raw line price.
  const billSubtotal = Number(bill?.subtotal) || 0
  const billGrand = Number(bill?.grand_total) || 0
  const share = billSubtotal > 0 ? Math.min(1, pickedSubtotal / billSubtotal) : 0
  const estRefund = Math.round(billGrand * share * 100) / 100
  const onKhata = bill?.khata_status === 'pending'

  const toggle = (bi) => {
    setSel(prev => {
      const next = { ...prev }
      if (next[bi.bill_item_id] > 0) delete next[bi.bill_item_id]
      else next[bi.bill_item_id] = bi.remain
      return next
    })
  }
  const setQty = (bi, qty) => {
    const q = Math.max(0, Math.min(bi.remain, Number(qty) || 0))
    setSel(prev => ({ ...prev, [bi.bill_item_id]: q }))
  }

  const confirm = async () => {
    if (busy) return
    if (!picked.length) { toast.error('Select at least one item to return'); return }
    if (!/^\d{4}$/.test(pin)) { toast.error('Enter the 4-digit owner PIN'); return }
    setBusy(true)
    try {
      const items = picked.map(bi => ({ bill_item_id: bi.bill_item_id, quantity: sel[bi.bill_item_id] }))
      const r = await window.api.billing.returnItems({
        billId: bill.id,
        items,
        pin,
        reason: reason || null,
        refundMethod: method,
        idempotencyKey: (window.crypto?.randomUUID ? window.crypto.randomUUID() : `ret-${bill.id}-${Date.now()}`),
      })
      if (!r?.success) { toast.error(r?.error || 'Return failed'); return }
      toast.success(
        r.khataCredit > 0.005 && r.refundAmount <= 0.005
          ? `Return ${r.returnNumber} — khata reduced by ${fmtPrice(r.khataCredit)}`
          : `Return ${r.returnNumber} — ${fmtPrice(r.refundAmount)} ${method.toUpperCase()} refund`
      )
      onDone?.(r)
    } catch (e) {
      toast.error(e?.message || 'Return failed')
    } finally { setBusy(false) }
  }

  return (
    <Modal isOpen onClose={onClose} title={`Return items — ${bill?.bill_number || 'bill'}`} size="md">
      <div className="space-y-3 text-sm">
        <p className="text-xs text-gray-500">
          Stock comes back for the returned quantities and the customer share
          is refunded{onKhata ? ' — khata outstanding reduces automatically' : ' by the chosen method'}. The bill stays in history unchanged.
        </p>

        {/* Prior returns on this bill */}
        {(bill?.returns || []).length > 0 && (
          <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-[11px] text-slate-500 space-y-0.5">
            {bill.returns.map(r => (
              <div key={r.id}>
                <span className="font-extrabold text-slate-600">{r.return_number}</span>
                {' — '}{fmtPrice(r.grand_total)} · {r.refund_method}{r.reason ? ` · ${r.reason}` : ''}
              </div>
            ))}
          </div>
        )}

        {/* Line picker */}
        <div className="border border-gray-200 rounded-lg divide-y divide-gray-100 max-h-56 overflow-y-auto">
          {lines.length === 0 && (
            <div className="px-3 py-4 text-center text-xs text-gray-400">Nothing returnable — every line is fully returned already.</div>
          )}
          {lines.map(bi => {
            const on = sel[bi.bill_item_id] > 0
            return (
              <div key={bi.bill_item_id} className={`flex items-center gap-3 px-3 py-2 ${on ? 'bg-amber-50/60' : ''}`}>
                <input
                  type="checkbox"
                  checked={on}
                  onChange={() => toggle(bi)}
                  className="w-4 h-4 accent-amber-500 flex-shrink-0"
                />
                <div className="flex-1 min-w-0">
                  <div className="text-[13px] font-semibold text-gray-800 truncate">{bi.item_name}</div>
                  <div className="text-[11px] text-gray-400">
                    {fmtPrice(bi.unit_price)} each · billed ×{bi.quantity}
                    {Number(bi.returned_quantity) > 0 && <span className="text-rose-500"> · already returned ×{bi.returned_quantity}</span>}
                  </div>
                </div>
                {on ? (
                  <div className="flex items-center gap-1 flex-shrink-0">
                    <button onClick={() => setQty(bi, sel[bi.bill_item_id] - 1)} className="w-6 h-6 rounded bg-gray-100 text-gray-600 font-bold text-sm hover:bg-gray-200">−</button>
                    <span className="w-10 text-center text-[13px] font-extrabold text-gray-800 tabular-nums">{sel[bi.bill_item_id]}</span>
                    <button onClick={() => setQty(bi, sel[bi.bill_item_id] + 1)} className="w-6 h-6 rounded bg-gray-100 text-gray-600 font-bold text-sm hover:bg-gray-200">+</button>
                  </div>
                ) : (
                  <span className="text-[11px] text-gray-400 flex-shrink-0">×{bi.remain} left</span>
                )}
              </div>
            )
          })}
        </div>

        {/* Refund method — on khata this chooses how any collected share refunds */}
        <div className="flex items-center gap-2">
          <span className="text-xs font-bold text-gray-500 w-16 flex-shrink-0">Refund</span>
          {['cash', 'upi', 'card'].map(m => (
            <button
              key={m}
              onClick={() => setMethod(m)}
              className={`px-3 py-1.5 rounded-lg text-xs font-extrabold uppercase border transition-colors ${
                method === m ? 'bg-amber-500 border-amber-500 text-white' : 'border-gray-300 text-gray-500 hover:bg-gray-50'
              }`}
            >{m}</button>
          ))}
          <span className="ml-auto text-sm font-extrabold text-gray-900 tabular-nums">
            ≈ {fmtPrice(estRefund)}
            {onKhata && <span className="block text-[10px] font-semibold text-orange-600 text-right">uncollected share credits khata</span>}
          </span>
        </div>

        <input
          type="text" maxLength={200}
          value={reason}
          onChange={e => setReason(e.target.value)}
          placeholder="Reason (optional — saved to audit)"
          className="w-full px-3 py-2 rounded-lg border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-amber-400"
        />
        <input
          type="password" inputMode="numeric" maxLength={4}
          value={pin}
          onChange={e => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
          onKeyDown={e => { if (e.key === 'Enter') confirm() }}
          placeholder="Owner PIN"
          className="w-full px-3 py-2.5 rounded-lg border border-gray-300 text-center text-lg font-extrabold tracking-[0.4em] focus:outline-none focus:ring-2 focus:ring-amber-400"
        />

        <div className="flex gap-2">
          <button
            onClick={onClose}
            className="flex-1 px-3 py-2.5 rounded-lg border border-gray-300 text-sm font-bold text-gray-600 hover:bg-gray-50 transition-colors"
          >Cancel</button>
          <button
            onClick={confirm}
            disabled={busy || picked.length === 0 || pin.length !== 4}
            className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-sm font-extrabold disabled:opacity-50 transition-colors"
          ><RotateCcw className="w-3.5 h-3.5" />{busy ? 'Returning…' : 'Return Items'}</button>
        </div>
        {picked.length > 0 && (
          <AskOwnerButton
            kind="sales_return"
            payload={{
              billId: bill.id,
              items: picked.map(bi => ({ bill_item_id: bi.bill_item_id, quantity: sel[bi.bill_item_id] })),
              reason: reason || null,
              refundMethod: method,
            }}
          />
        )}
      </div>
    </Modal>
  )
}
