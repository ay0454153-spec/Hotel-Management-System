import React from 'react'
import { Modal } from '../Modal'
import { Button } from '../shared/Button'
import { MessageCircle, MessageSquare, User } from 'lucide-react'

// Manual reminder — shows the customer/group/outstanding and a prefilled
// message preview; the operator picks WhatsApp or SMS. Nothing auto-sends.
export function KhataReminderModal({ isOpen, onClose, customer, message, currency, onWhatsApp, onSms }) {
  if (!customer) return null
  const fmt = (n) => `₹${Number(n || 0).toFixed(2)}`
  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Send Outstanding Reminder" size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant="secondary" icon={MessageSquare} onClick={() => onSms(customer)}>SMS</Button>
          <Button icon={MessageCircle} onClick={() => onWhatsApp(customer)}>WhatsApp</Button>
        </>
      }>
      <div className="space-y-3">
        <div className="bg-gray-50 border border-gray-200 rounded-lg p-3">
          <div className="flex items-center gap-2 text-sm font-bold text-gray-800">
            <User className="w-4 h-4 text-emerald-600" />
            {customer.customer || customer.name}
          </div>
          <div className="mt-1.5 ml-6 space-y-0.5 text-xs text-gray-600">
            {customer.group_name && <div>Group: {customer.group_name}</div>}
            <div>Outstanding: <span className="font-bold text-amber-600">{fmt(customer.total_amount)}</span></div>
          </div>
        </div>
        <div>
          <div className="text-xs font-semibold text-gray-600 mb-1">Message</div>
          <div className="bg-white border border-gray-200 rounded-lg p-3 text-xs text-gray-700 whitespace-pre-wrap font-mono max-h-48 overflow-y-auto">
            {message}
          </div>
        </div>
        <p className="text-[11px] text-gray-400">Opens your WhatsApp/SMS app prefilled — you review and send. Nothing is sent automatically.</p>
      </div>
    </Modal>
  )
}
