import React, { useEffect, useRef } from 'react'
import { Plus, FileText, ClipboardList } from 'lucide-react'
import { Modal } from '../Modal'
import { fmtPrice } from './posUtils'
import { useListNav } from './useListNav'

// Multi-bill/order picker — shown when a table has more than one active
// order/bill. Each row is a fully independent order; the cashier explicitly
// picks one to open, or starts a NEW order via the explicit '+ New Order'
// intent (which is the only path allowed to create a second order).
export function TableBillsModal({ isOpen, onClose, tableNumber, orders, onOpenOrder, onNewOrder, currency }) {
  // Arrow/Enter picker — the order rows plus the '+ New Order' row as the
  // final nav item; same contract as every other list picker.
  const navCount = (orders?.length || 0) + 1
  const { navIdx, setNavIdx, onListKeyDown } = useListNav(navCount, i => {
    if (i < (orders?.length || 0)) onOpenOrder(orders[i])
    else onNewOrder()
  })
  const listRef = useRef(null)
  useEffect(() => {
    if (!isOpen) return
    setNavIdx(-1)
    window.addEventListener('keydown', onListKeyDown, true)
    return () => window.removeEventListener('keydown', onListKeyDown, true)
  }, [isOpen, onListKeyDown])
  useEffect(() => {
    if (navIdx < 0 || !listRef.current) return
    listRef.current.children[navIdx]?.scrollIntoView({ block: 'nearest' })
  }, [navIdx])

  const stateBadge = (o) => {
    if (o.order_status === 'billed') {
      if (o.payment_state === 'paid') return { label: 'PAID', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' }
      if (o.payment_state === 'partially_paid') return { label: 'PART PAID', cls: 'bg-amber-50 text-amber-700 border-amber-200' }
      return { label: 'UNPAID', cls: 'bg-yellow-50 text-yellow-700 border-yellow-200' }
    }
    if (o.order_status === 'held') return { label: 'HELD', cls: 'bg-indigo-50 text-indigo-700 border-indigo-200' }
    return { label: 'OPEN', cls: 'bg-blue-50 text-blue-700 border-blue-200' }
  }

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={`Table ${tableNumber || ''} — Bills / Orders`} size="sm">
      <div ref={listRef} className="space-y-2 py-1">
        {(orders || []).map((o, i) => {
          const badge = stateBadge(o)
          const amount = o.bill_id ? o.grand_total : o.order_total
          return (
            <div key={o.order_id}
              className={`flex items-center gap-3 rounded-xl border px-3 py-2.5 ${i === navIdx ? 'border-amber-400 bg-amber-50 ring-1 ring-amber-400' : 'border-gray-200 bg-white'}`}>
              <div className="w-8 h-8 rounded-lg bg-gray-100 flex items-center justify-center shrink-0">
                {o.bill_id
                  ? <FileText className="w-4 h-4 text-gray-500" />
                  : <ClipboardList className="w-4 h-4 text-gray-500" />}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-gray-900 truncate">
                    {o.bill_id ? o.bill_number : `Order — ${o.order_status === 'held' ? 'Held' : 'Open'}`}
                  </span>
                  <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full border ${badge.cls}`}>
                    {badge.label}
                  </span>
                </div>
                <div className="text-[11px] text-gray-500 mt-0.5 flex items-center gap-2">
                  <span className="font-semibold text-gray-700">{fmtPrice(amount, currency)}</span>
                  {o.bill_id && o.payment_state === 'partially_paid' && (
                    <span>· paid {fmtPrice(o.paid_amount, currency)}</span>
                  )}
                  {o.bill_id && o.payment_state === 'paid' && o.payment_method && (
                    <span className="uppercase">· {o.payment_method}</span>
                  )}
                  {o.customer_name && <span className="truncate">· {o.customer_name}</span>}
                </div>
              </div>
              <button
                onClick={() => onOpenOrder(o)}
                className="px-3 py-1.5 text-xs font-bold text-white bg-amber-500 hover:bg-amber-600 rounded-lg transition-colors shrink-0"
              >
                Open
              </button>
            </div>
          )
        })}

        <button
          onClick={onNewOrder}
          className={`w-full flex items-center justify-center gap-2 py-2.5 rounded-xl border-2 border-dashed text-sm font-bold transition-colors ${navIdx === navCount - 1 ? 'border-amber-400 bg-amber-50 text-amber-700 ring-1 ring-amber-400' : 'border-gray-300 text-gray-600 hover:border-amber-400 hover:text-amber-700 hover:bg-amber-50'}`}
        >
          <Plus className="w-4 h-4" /> New Order
        </button>
      </div>
    </Modal>
  )
}
