import React, { useState, useEffect } from 'react'
import { Modal } from '../Modal'
import { Button } from '../shared/Button'

// Add/Edit customer — reuses the existing customers:create / customers:update
// semantics. Group is a selectable list of ACTIVE groups only; no arbitrary
// group creation from free text.
export function KhataCustomerModal({ isOpen, onClose, customer, groups, onSave, saving }) {
  const isEdit = !!customer?.id
  const [form, setForm] = useState({
    name: '', phone: '', address: '', group_id: '',
    permit_holder: false, permit_number: '', notes: '', is_active: true,
  })

  useEffect(() => {
    if (!isOpen) return
    setForm({
      name: customer?.name || customer?.customer || '',
      phone: customer?.phone || '',
      address: customer?.address || '',
      group_id: customer?.group_id ?? '',
      permit_holder: !!customer?.permit_holder,
      permit_number: customer?.permit_number || '',
      notes: customer?.notes || '',
      is_active: customer?.is_active !== undefined ? !!customer.is_active : true,
    })
  }, [isOpen, customer])

  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))
  const input = "w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:border-amber-500 outline-none"

  const handleSave = () => {
    if (!form.name.trim()) return
    onSave({
      name: form.name.trim(),
      phone: form.phone.trim(),
      address: form.address.trim(),
      group_id: form.group_id === '' ? null : Number(form.group_id),
      permit_holder: form.permit_holder,
      permit_number: form.permit_holder ? form.permit_number.trim() : null,
      notes: form.notes.trim(),
      is_active: form.is_active,
    })
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={isEdit ? 'Edit Customer' : 'Add Customer'}
      size="md"
      onEnter={handleSave}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={handleSave} loading={saving} disabled={!form.name.trim()}>
            {isEdit ? 'Save Changes' : 'Add Customer'}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div>
          <label className="block text-xs font-semibold text-gray-600 mb-1">Customer Name *</label>
          <input className={input} placeholder="Customer name" value={form.name} onChange={e => set('name', e.target.value)} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1">Phone</label>
            <input className={input} placeholder="Phone number" value={form.phone} onChange={e => set('phone', e.target.value)} />
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1">Group</label>
            <select className={input} value={form.group_id} onChange={e => set('group_id', e.target.value)}>
              <option value="">No group</option>
              {groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          </div>
        </div>
        <div>
          <label className="block text-xs font-semibold text-gray-600 mb-1">Address</label>
          <textarea rows={2} className={`${input} resize-none`} placeholder="Address" value={form.address} onChange={e => set('address', e.target.value)} />
        </div>
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-2 text-xs font-semibold text-gray-600 cursor-pointer">
            <input type="checkbox" className="w-4 h-4 accent-amber-600" checked={form.permit_holder}
              onChange={e => { set('permit_holder', e.target.checked); if (!e.target.checked) set('permit_number', '') }} />
            Permit Holder
          </label>
          {form.permit_holder && (
            <input className={`${input} flex-1`} placeholder="Permit number" value={form.permit_number} onChange={e => set('permit_number', e.target.value)} />
          )}
        </div>
        <div>
          <label className="block text-xs font-semibold text-gray-600 mb-1">Notes</label>
          <input className={input} placeholder="Notes (optional)" value={form.notes} onChange={e => set('notes', e.target.value)} />
        </div>
        {isEdit && (
          <label className="flex items-center gap-2 text-xs font-semibold text-gray-600 cursor-pointer">
            <input type="checkbox" className="w-4 h-4 accent-amber-600" checked={form.is_active} onChange={e => set('is_active', e.target.checked)} />
            Active
          </label>
        )}
      </div>
    </Modal>
  )
}
