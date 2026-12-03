import React, { useEffect, useState } from 'react'
import { Modal } from '../Modal'
import { Button } from '../shared/Button'
import { Input } from '../shared/Input'
import { useToast } from '../Toast'
import { useT } from '../../hooks/useT'

const EMPTY = { name: '', phone: '', email: '', address: '', gstin: '', scm_party_code: '', district: '', licence_no: '', pan: '', channel: 'both' }

// Add/Edit supplier dialog — shared by the Purchases workstation and the
// Suppliers screen. Owns its form state; the parent passes `supplier` to
// edit (null = create) and reloads via onSaved after a successful save.
export function SupplierFormModal({ isOpen, supplier, onClose, onSaved }) {
  const toast = useToast()
  const t = useT()
  const [form, setForm] = useState(EMPTY)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!isOpen) return
    setForm(supplier
      ? { ...Object.fromEntries(Object.keys(EMPTY).map(k => [k, supplier[k] || ''])),
          channel: ['tp', 'ntp'].includes(supplier.channel) ? supplier.channel : 'both' }
      : EMPTY)
  }, [isOpen, supplier])

  const set = (k) => (e) => setForm(f => ({ ...f, [k]: e.target.value }))

  const save = async () => {
    if (!form.name.trim()) { toast.error(t('toast.required')); return }
    setSaving(true)
    try {
      const r = supplier
        ? await window.api.purchases.updateSupplier(supplier.id, form)
        : await window.api.purchases.addSupplier(form)
      if (!r?.success) { toast.error(r?.error || 'Save failed'); return }
      toast.success(supplier ? 'Supplier updated' : 'Supplier added')
      onClose()
      onSaved?.()
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal isOpen={isOpen} onClose={onClose} onEnter={save}
      title={supplier ? 'Edit Supplier' : t('purchases.addSupplier')} size="sm"
      footer={<>
        <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
        <Button onClick={save} disabled={saving}>{supplier ? t('common.save') : t('purchases.addSupplier')}</Button>
      </>}>
      <div className="space-y-3">
        <Input label={`${t('purchases.supplierName')} *`} value={form.name} onChange={set('name')} />
        <Input label={t('purchases.phone')} value={form.phone} onChange={set('phone')} />
        <Input label={t('purchases.email')} type="email" value={form.email} onChange={set('email')} />
        <Input label={t('purchases.address')} value={form.address} onChange={set('address')} />
        <Input label={t('purchases.gstin')} value={form.gstin} onChange={set('gstin')} />
        <Input label="SCM Party Code" value={form.scm_party_code} onChange={set('scm_party_code')} />
        <Input label="District" value={form.district} onChange={set('district')} />
        <Input label="Licence No (FL-I)" value={form.licence_no} onChange={set('licence_no')} />
        <Input label="PAN" value={form.pan} onChange={set('pan')} />
        {/* Liquor channel — decides which godown purchase list (TP Stock vs
            NTP Stock) offers this vendor. 'Both' shows in both, the safe
            default for wholesalers supplying either channel. */}
        <div>
          <label className="block text-xs font-semibold text-gray-700 mb-1.5">Liquor channel — which stock screen orders from them</label>
          <div className="flex rounded-lg border border-gray-200 overflow-hidden">
            {[['tp', 'TP only'], ['ntp', 'NTP only'], ['both', 'Both']].map(([v, lbl]) => (
              <button key={v} type="button" onClick={() => setForm(f => ({ ...f, channel: v }))}
                className={`flex-1 py-2 text-xs font-extrabold tracking-wide transition-colors ${
                  form.channel === v
                    ? v === 'tp' ? 'bg-amber-500 text-white' : v === 'ntp' ? 'bg-violet-500 text-white' : 'bg-slate-600 text-white'
                    : 'text-gray-500 hover:bg-gray-50'
                }`}>{lbl}</button>
            ))}
          </div>
          <p className="mt-1 text-[11px] text-gray-400">TP-only vendors hide from the NTP godown list (and vice versa). Kitchen ordering is unaffected.</p>
        </div>
      </div>
    </Modal>
  )
}
