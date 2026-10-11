import React, { useEffect, useRef } from 'react'
import { Pause } from 'lucide-react'
import { Modal } from '../Modal'
import { EmptyState } from '../EmptyState'
import { Button } from '../shared/Button'
import { useListNav } from './useListNav'

// Held orders list — resume a parked order into the current POS context.
export function HeldOrdersModal({ isOpen, onClose, heldOrders, onResume, currency, t }) {
  // Arrow/Enter resume — capture phase, same contract as the switchers.
  const { navIdx, setNavIdx, onListKeyDown } = useListNav(heldOrders.length, i => onResume(heldOrders[i]))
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
        <div ref={listRef} className="space-y-2">
          {heldOrders.map((order, i) => (
            <div key={order.id} className={`flex items-center justify-between p-4 border rounded-xl transition-colors ${i === navIdx ? 'border-amber-400 bg-amber-50 ring-1 ring-amber-400' : 'border-gray-200 hover:border-amber-300'}`}>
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
