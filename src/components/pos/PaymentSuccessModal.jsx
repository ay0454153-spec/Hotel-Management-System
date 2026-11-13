import React from 'react'
import { Printer, Send, Smartphone } from 'lucide-react'
import { Modal } from '../Modal'
import { Button } from '../shared/Button'
import { fmtPrice } from './posUtils'
import { normalizeIndianPhone, paymentSummaryLine } from '../../utils/billShare'

// Bill complete — share actions (post-commit, non-blocking).
export function PaymentSuccessModal({ completedBill, onClose, onPrint, onSharePdf, onWhatsApp, onSms, currency }) {
  return (
    <Modal
      isOpen={!!completedBill}
      onClose={onClose}
      title="Bill Complete"
      size="sm"
      onEnter={onClose}
    >
      <div className="space-y-3 py-2">
        <div className="text-center">
          {completedBill?.billNumber && (
            <div className="text-xs font-bold text-amber-600 tracking-wide mb-1">{completedBill.billNumber}</div>
          )}
          <div className="text-2xl font-bold text-gray-900">{fmtPrice(completedBill?.grandTotal, currency)}</div>
          <div className="text-xs text-gray-500 mt-1">
            {paymentSummaryLine({
              payments: completedBill?.payments,
              paidAmount: completedBill?.paidAmount,
              remaining: completedBill?.remaining,
              paymentMethod: completedBill?.paymentMethod,
              total: completedBill?.grandTotal,
            }) || (completedBill?.paymentMethod === 'khata' ? 'Added to Khata' : `Paid via ${String(completedBill?.paymentMethod || '').toUpperCase()}`)}
            {completedBill?.customerName ? ` · ${completedBill.customerName}` : ''}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Button variant="secondary" icon={Printer} onClick={onPrint}>Print</Button>
          <Button variant="secondary" icon={Send} onClick={onSharePdf}>Share Bill</Button>
          <Button
            variant="secondary" icon={Smartphone} onClick={onWhatsApp}
            disabled={!normalizeIndianPhone(completedBill?.customerPhone)}
            title={normalizeIndianPhone(completedBill?.customerPhone) ? 'Open WhatsApp with bill' : 'No customer phone'}
          >WhatsApp</Button>
          <Button
            variant="secondary" icon={Smartphone} onClick={onSms}
            disabled={!normalizeIndianPhone(completedBill?.customerPhone)}
            title={normalizeIndianPhone(completedBill?.customerPhone) ? 'Open SMS with bill' : 'No customer phone'}
          >SMS</Button>
        </div>
        {!normalizeIndianPhone(completedBill?.customerPhone) && (
          <p className="text-[11px] text-gray-400 text-center">Add a customer phone to enable WhatsApp/SMS.</p>
        )}
        <Button className="w-full" onClick={onClose}>Done</Button>
      </div>
    </Modal>
  )
}
