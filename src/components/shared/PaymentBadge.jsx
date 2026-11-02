import React from 'react'
import { Banknote, Smartphone, CreditCard, BookOpen } from 'lucide-react'

// Shared payment-method badge — replaces the identical getPaymentBadge
// copies that lived in KitchenOrders / BarOrders / ServiceBoard.
// Light-tint bg + saturated text + Lucide icon (no emoji).
const VARIANTS = {
  cash: { icon: Banknote, label: 'CASH', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  upi: { icon: Smartphone, label: 'UPI', cls: 'bg-blue-50 text-blue-700 border-blue-200' },
  card: { icon: CreditCard, label: 'CARD', cls: 'bg-purple-50 text-purple-700 border-purple-200' },
}

export function PaymentBadge({ method, khataStatus, customerName }) {
  // Khata-pending bills arrive as method='cash' + khata_status='pending'
  if (method === 'cash' && khataStatus === 'pending') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-bold bg-orange-50 text-orange-700 border-orange-200">
        <BookOpen className="w-3 h-3" />
        KHATA{customerName ? ` — ${customerName}` : ''}
      </span>
    )
  }
  // Collected khata bills keep method='cash' — without this they render as
  // plain CASH and are indistinguishable from real cash bills in history.
  if (khataStatus === 'collected') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-bold bg-emerald-50 text-emerald-700 border-emerald-200">
        <BookOpen className="w-3 h-3" />
        KHATA ✓{customerName ? ` — ${customerName}` : ''}
      </span>
    )
  }
  const v = VARIANTS[method]
  const Icon = v?.icon
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-bold ${v ? v.cls : 'bg-gray-50 text-gray-600 border-gray-200'}`}>
      {Icon && <Icon className="w-3 h-3" />}
      {v ? v.label : (method || '—').toUpperCase()}
    </span>
  )
}
