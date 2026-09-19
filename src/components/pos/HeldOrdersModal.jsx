import React from 'react'
import { Pause } from 'lucide-react'
import { Modal } from '../Modal'
import { EmptyState } from '../EmptyState'
import { Button } from '../shared/Button'

// Held orders list — resume a parked order into the current POS context.
export function HeldOrdersModal({ isOpen, onClose, heldOrders, onResume, currency, t }) {
  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={t('pos.heldOrders')}
      size="lg"
      footer={<Button variant="secondary" onClick={onClose}>{t('common.close')}</Button>}
    >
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
    </Modal>
  )
}
