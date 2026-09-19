import React from 'react'
import { X, Pause } from 'lucide-react'
import { EmptyState } from '../EmptyState'
import { Button } from '../shared/Button'

// Held orders list — resume a parked order into the current POS context.
export function HeldOrdersModal({ isOpen, onClose, heldOrders, onResume, currency, t }) {
  if (!isOpen) return null
  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto">
        <div className="p-6 border-b border-gray-200 flex items-center justify-between">
          <h2 className="text-lg font-bold text-gray-900">{t('pos.heldOrders')}</h2>
          <button onClick={onClose} className="p-2 hover:bg-gray-100 rounded-lg">
            <X className="w-5 h-5 text-gray-500" />
          </button>
        </div>

        <div className="p-6">
          {heldOrders.length === 0 ? (
            <EmptyState icon={Pause} title={t('pos.noHeldOrders')} description={t('pos.noHeldOrdersDesc')} />
          ) : (
            <div className="space-y-2">
              {heldOrders.map(order => (
                <div key={order.id} className="flex items-center justify-between p-4 border border-gray-200 rounded-xl hover:border-amber-300 transition-colors">
                  <div>
                    <div className="text-sm font-bold text-gray-900">Order #{order.id} — {order.table_number || t('pos.takeaway')}</div>
                    <div className="text-xs text-gray-500">{order.created_at} · {currency}{Number(order.total || 0).toFixed(2)}</div>
                  </div>
                  <Button size="sm" onClick={() => onResume(order)}>{t('pos.resume')}</Button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="p-6 border-t border-gray-200 flex justify-end">
          <button
            onClick={onClose}
            className="px-4 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-100 rounded-lg transition-colors"
          >
            {t('common.close')}
          </button>
        </div>
      </div>
    </div>
  )
}
