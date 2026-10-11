import React, { useEffect, useRef } from 'react'
import { Modal } from '../Modal'
import { Button } from '../shared/Button'
import { fmtPrice } from './posUtils'
import { useListNav } from './useListNav'

// Customer details modal — dual purpose:
//   1. quick-bill (takeaway/delivery) customer + delivery address capture
//   2. khata payment — name/phone/address capture before credit sale
// The `paymentMethod` prop controls the khata-driven address field.
export function CustomerModal({
  isOpen,
  onClose,
  quickBill,
  paymentMethod,
  customerForm,
  onFormChange,          // (updater) => void — same signature as setCustomerForm
  customerSearch,
  customerResults,
  onSearchCustomers,     // (q) => void
  onSelectCustomer,      // (customer) => void
  customerHistory,
  historyLoading,
  onSave,
  customerGroups = [],
  currency,
  t,
}) {
  const setF = onFormChange

  // Arrow/Enter picker for the saved-customer results — same contract as
  // every other dropdown (useListNav).
  const { navIdx, resetNav, onListKeyDown } = useListNav(customerResults.length, i => onSelectCustomer(customerResults[i]))
  const listRef = useRef(null)
  useEffect(() => { resetNav() }, [customerSearch])
  useEffect(() => {
    if (navIdx < 0 || !listRef.current) return
    listRef.current.children[navIdx]?.scrollIntoView({ block: 'nearest' })
  }, [navIdx])

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={quickBill === 'delivery' ? 'Delivery Customer' : 'Customer Details'}
      size="sm"
      onEnter={onSave}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button onClick={onSave}>Save</Button>
        </>
      }
    >
      <div className="space-y-3 py-2">
        {/* Saved-customer picker */}
        <div>
          <label className="block text-xs font-semibold text-gray-600 mb-1">Find saved customer</label>
          <input
            type="text"
            autoFocus
            className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:border-amber-500 outline-none"
            placeholder="Search by name or phone…"
            value={customerSearch}
            onChange={e => onSearchCustomers(e.target.value)}
            // Empty list → Enter bubbles up to the modal's onEnter (save).
            onKeyDown={onListKeyDown}
          />
          {customerResults.length > 0 && (
            <div ref={listRef} className="mt-1 border border-gray-200 rounded-lg overflow-hidden max-h-40 overflow-y-auto">
              {customerResults.map((c, i) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => onSelectCustomer(c)}
                  className={`w-full text-left px-3 py-2 text-sm border-b border-gray-100 last:border-0 ${i === navIdx ? 'bg-amber-100 ring-1 ring-inset ring-amber-400' : 'hover:bg-amber-50'}`}
                >
                  <span className="font-semibold text-gray-900">{c.name}</span>
                  {c.phone && <span className="ml-2 text-xs text-gray-500">{c.phone}</span>}
                  {c.group_name && <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded bg-violet-50 text-violet-700 border border-violet-100 font-medium">{c.group_name}</span>}
                </button>
              ))}
            </div>
          )}
          {customerForm.customer_id && (
            <div className="mt-1 text-[11px] text-emerald-600 font-semibold">
              Linked to saved customer #{customerForm.customer_id}
              {customerForm.group_name && (
                <span className="ml-2 px-1.5 py-0.5 rounded bg-violet-50 text-violet-700 border border-violet-100 font-medium">{customerForm.group_name}</span>
              )}
            </div>
          )}
        </div>
        <div>
          <label className="block text-xs font-semibold text-gray-600 mb-1">Name</label>
          <input
            type="text"
            className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:border-amber-500 outline-none"
            placeholder="Customer name"
            value={customerForm.customer_name}
            onChange={e => setF(f => ({ ...f, customer_name: e.target.value, customer_id: f.customer_id }))}
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-gray-600 mb-1">Phone</label>
          <input
            type="tel"
            className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:border-amber-500 outline-none"
            placeholder="Phone number"
            value={customerForm.customer_phone}
            onChange={e => setF(f => ({ ...f, customer_phone: e.target.value }))}
          />
        </div>
        {/* Group — optional khata group assignment. Hidden when no groups
            exist; a linked-but-deactivated group shows as a greyed chip. */}
        {customerGroups.length > 0 && (
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1">Group</label>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setF(f => ({ ...f, group_id: null, group_name: null }))}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition-colors ${
                  customerForm.group_id == null
                    ? 'bg-gray-700 text-white border-gray-700'
                    : 'bg-gray-50 text-gray-600 border-gray-200 hover:bg-gray-100'
                }`}
              >
                No group
              </button>
              {customerGroups.map(g => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => setF(f => ({ ...f, group_id: g.id, group_name: g.name }))}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition-colors ${
                    customerForm.group_id === g.id
                      ? 'bg-violet-600 text-white border-violet-600'
                      : 'bg-violet-50/70 text-violet-700 border-violet-200 hover:bg-violet-100'
                  }`}
                >
                  {g.name}
                </button>
              ))}
              {customerForm.group_id != null && !customerGroups.some(g => g.id === customerForm.group_id) && (
                <span className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold border bg-gray-100 text-gray-400 border-gray-200">
                  {customerForm.group_name || 'Inactive group'}
                </span>
              )}
            </div>
          </div>
        )}
        {(quickBill === 'delivery' || paymentMethod === 'khata') && (
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1">{quickBill === 'delivery' ? 'Delivery Address' : 'Address'}</label>
            <textarea
              rows={2}
              className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:border-amber-500 outline-none resize-none"
              placeholder="Delivery address"
              value={customerForm.delivery_address}
              onChange={e => setF(f => ({ ...f, delivery_address: e.target.value }))}
            />
          </div>
        )}

        {/* Read-only bill history for the linked saved customer */}
        {customerForm.customer_id && (
          <div className="pt-2 border-t border-gray-100">
            <div className="text-xs font-bold text-gray-600 mb-1.5">Recent bills</div>
            {historyLoading ? (
              <div className="text-xs text-gray-400 py-1">Loading…</div>
            ) : (customerHistory && customerHistory.length > 0) ? (
              <div className="max-h-40 overflow-y-auto divide-y divide-gray-50">
                {customerHistory.map(b => (
                  <div key={b.id || b.bill_id} className="flex items-center justify-between py-1.5 text-xs">
                    <span className="font-semibold text-gray-800">{b.bill_number || `#${b.id || b.bill_id}`}</span>
                    <span className="text-gray-400">{b.paid_at ? String(b.paid_at).slice(0, 10) : (b.created_at ? String(b.created_at).slice(0, 10) : '')}</span>
                    <span className="font-bold text-gray-900">{fmtPrice(b.grand_total ?? b.outstanding ?? 0, currency)}</span>
                    <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${b.khata_status === 'pending' ? 'bg-amber-100 text-amber-700' : 'bg-emerald-100 text-emerald-700'}`}>
                      {b.khata_status === 'pending' ? 'KHATA' : (b.payment_method || 'paid').toUpperCase()}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-xs text-gray-400 py-1">No past bills</div>
            )}
          </div>
        )}
      </div>
    </Modal>
  )
}
