import React, { useRef, useImperativeHandle, forwardRef } from 'react'
import { Lock, Pencil } from 'lucide-react'
import { SupplierPicker } from './SupplierPicker'
import { StatusBadge } from '../shared/Badge'

// BILL HEADER — one-row daily chain: supplier → bill no/date → TP no/date →
// direct flag. Rare fields (inward, manual TP, received, remark, transporter)
// are not on this screen — the columns still exist and Purchase History can
// display them, but the operator never needs them during entry. The lock is
// pure frontend state owned by the parent — it disables inputs, it is NOT a
// database lock. tpRelevant only changes TP Number's visual emphasis — the
// conditional TP gate itself is unchanged.
export const PurchaseHeader = forwardRef(function PurchaseHeader(
  { form, onChange, suppliers, onNewSupplier, onEditSupplier, tpRelevant, locked, onToggleLock, status, onEnterDone, t }, ref
) {
  const supplier = suppliers.find(s => s.id === parseInt(form.supplier_id))
  const set = (key) => (e) => onChange(key, e.target.value)
  const supplierRef = useRef(null)
  const billNoRef = useRef(null)
  const billDateRef = useRef(null)

  useImperativeHandle(ref, () => ({
    focusSupplier: () => supplierRef.current?.focus(),
    focusBillNo: () => billNoRef.current?.focus(),
  }))

  // Enter advances the header chain: supplier → bill no → bill date → done.
  const enterTo = (nextRef) => (e) => {
    if (e.key === 'Enter') { e.preventDefault(); nextRef?.current?.focus() }
  }

  const inputCls = 'w-full text-xs bg-white border border-gray-300 rounded-lg px-2.5 py-1.5 focus:border-indigo-500 focus:ring-1 focus:ring-indigo-200 outline-none transition-colors disabled:bg-gray-100 disabled:text-gray-500 disabled:cursor-not-allowed'
  const labelCls = 'block text-[11px] font-bold text-gray-600 uppercase tracking-wider mb-0.5'

  return (
    // No overflow-hidden — the supplier typeahead must overlay the content
    // below. Rounding lives on the band (top) and the body (bottom).
    <section className="rounded-xl border-2 border-indigo-300 bg-white shadow-sm">
      <div className="flex items-center gap-3 px-4 py-1.5 bg-indigo-600 rounded-t-lg">
        <span className="w-5 h-5 rounded-full bg-white/20 border border-white/40 flex items-center justify-center text-[11px] font-extrabold text-white">1</span>
        <span className="text-xs font-extrabold text-white uppercase tracking-wider">Bill Header</span>
        {status && <StatusBadge status={status} />}
        <span className="flex-1" />
        {locked ? (
          <span className="flex items-center gap-2">
            <span className="flex items-center gap-1 text-[11px] font-extrabold text-white bg-white/15 border border-white/30 rounded-full px-2.5 py-1">
              <Lock className="w-3 h-3" /> HEADER LOCKED
            </span>
            <button type="button" onClick={onToggleLock}
              className="flex items-center gap-1 text-[11px] font-bold text-indigo-700 bg-white border border-white rounded-full px-2.5 py-1 hover:bg-indigo-50">
              <Pencil className="w-3 h-3" /> Edit
            </button>
          </span>
        ) : (
          <span className="text-[11px] font-semibold text-indigo-200">editing header — select supplier to lock</span>
        )}
      </div>
      <div className="px-3 py-2 rounded-b-lg">

      {/* Primary row — the daily chain. Rare fields live under More. */}
      <div className="flex items-end gap-2">
        {/* Dealer */}
        <div className="w-72 flex-shrink-0">
          <label className={labelCls}>{t('purchases.supplier')} / Dealer *</label>
          <SupplierPicker
            ref={supplierRef}
            suppliers={suppliers}
            value={form.supplier_id}
            onSelect={(s) => {
              onChange('supplier_id', s ? String(s.id) : '')
              if (s) setTimeout(() => billNoRef.current?.focus(), 0)
            }}
            onNewSupplier={onNewSupplier}
            onEditSupplier={onEditSupplier}
            disabled={locked}
            autoFocus
          />
          {/* Read-only echo of the selected supplier's stored details. */}
          <div className="text-[11px] text-gray-400 mt-0.5 truncate h-3.5">
            {supplier ? (
              <>
                {supplier.address && <span className="text-gray-500">{supplier.address}</span>}
                {supplier.phone && <span className="ml-1">· {supplier.phone}</span>}
                {supplier.gstin && <span className="ml-1 font-mono">· {supplier.gstin}</span>}
                {supplier.scm_party_code && <span className="ml-1 font-mono">· SCM {supplier.scm_party_code}</span>}
              </>
            ) : ' '}
          </div>
        </div>

        {/* Bill identity */}
        <div className="w-32 flex-shrink-0">
          <label className={labelCls}>Bill No.</label>
          <input ref={billNoRef} className={inputCls} placeholder="Invoice no"
            value={form.invoice_number} onChange={set('invoice_number')} disabled={locked}
            onKeyDown={enterTo(billDateRef)} />
        </div>
        <div className="w-36 flex-shrink-0">
          <label className={labelCls}>Bill Date</label>
          <input ref={billDateRef} type="date" className={inputCls}
            value={form.invoice_date} onChange={set('invoice_date')} disabled={locked}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onEnterDone?.() } }} />
        </div>
        <div className="w-40 flex-shrink-0">
          <label className={`${labelCls} ${tpRelevant && !form.excise_exempt ? 'text-amber-700' : ''}`}>
            TP Number {tpRelevant && !form.excise_exempt && <span className="text-amber-600">*</span>}
          </label>
          <input
            className={`${inputCls} ${!form.excise_exempt && tpRelevant ? 'bg-amber-50 border-amber-300' : ''}`}
            placeholder={form.excise_exempt ? 'Not needed — direct' : 'TP / permit no'}
            value={form.tp_number}
            onChange={set('tp_number')}
            disabled={locked || !!form.excise_exempt}
          />
        </div>
        <div className="w-36 flex-shrink-0">
          <label className={labelCls}>TP Date</label>
          <input type="date" className={inputCls} value={form.tp_date} onChange={set('tp_date')} disabled={locked || !!form.excise_exempt} />
        </div>

        <span className="flex-1" />

        {/* Direct purchase — bought retail with no TP. Stock updates normally
            but the purchase is excluded from the excise register. */}
        <label
          className={`flex items-center gap-1.5 select-none pb-2 flex-shrink-0 ${locked ? 'opacity-60 pointer-events-none' : 'cursor-pointer'}`}
          title="Bought retail with no TP — stock updates, excluded from excise register">
          <input
            type="checkbox"
            checked={!!form.excise_exempt}
            onChange={e => onChange('excise_exempt', e.target.checked)}
            disabled={locked}
            className="w-4 h-4 accent-rose-500"
          />
          <span className="text-[11px] font-bold text-gray-700 leading-tight">
            Direct<br /><span className="text-[10px] font-normal text-gray-400">no TP</span>
          </span>
        </label>

      </div>
      </div>
    </section>
  )
})
