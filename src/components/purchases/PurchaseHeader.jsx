import React, { useState, useRef, useImperativeHandle, forwardRef } from 'react'
import { Lock, Pencil, ChevronDown } from 'lucide-react'
import { SupplierPicker } from './SupplierPicker'
import { StatusBadge } from '../shared/Badge'

// BILL HEADER — one-row daily chain: supplier → bill no/date → TP no/date →
// direct flag. Rare fields (inward, manual TP, received, remark, transporter)
// live under the More expander. Presentational only: every input binds to an
// existing `purchases` column (notes = Reference/Remark). The lock is pure
// frontend state owned by the parent — it disables inputs, it is NOT a
// database lock. tpRelevant only changes TP Number's visual emphasis — the
// conditional TP gate itself is unchanged.
export const PurchaseHeader = forwardRef(function PurchaseHeader(
  { form, onChange, suppliers, onNewSupplier, tpRelevant, locked, onToggleLock, status, onEnterDone, t }, ref
) {
  const supplier = suppliers.find(s => s.id === parseInt(form.supplier_id))
  const set = (key) => (e) => onChange(key, e.target.value)
  const supplierRef = useRef(null)
  const billNoRef = useRef(null)
  const billDateRef = useRef(null)
  const [moreOpen, setMoreOpen] = useState(false)

  useImperativeHandle(ref, () => ({
    focusSupplier: () => supplierRef.current?.focus(),
    focusBillNo: () => billNoRef.current?.focus(),
  }))

  // Enter advances the header chain: supplier → bill no → bill date → done.
  const enterTo = (nextRef) => (e) => {
    if (e.key === 'Enter') { e.preventDefault(); nextRef?.current?.focus() }
  }

  const inputCls = 'w-full text-sm bg-white border border-gray-300 rounded-lg px-3 py-2 focus:border-indigo-500 focus:ring-1 focus:ring-indigo-200 outline-none transition-colors disabled:bg-gray-100 disabled:text-gray-500 disabled:cursor-not-allowed'
  const labelCls = 'block text-[11px] font-bold text-gray-600 uppercase tracking-wider mb-1'

  return (
    <section className="rounded-xl border-2 border-indigo-300 bg-white overflow-hidden shadow-sm">
      <div className="flex items-center gap-3 px-4 py-2 bg-indigo-600">
        <span className="w-5 h-5 rounded-full bg-white/20 border border-white/40 flex items-center justify-center text-[10px] font-extrabold text-white">1</span>
        <span className="text-xs font-extrabold text-white uppercase tracking-wider">Bill Header</span>
        {status && <StatusBadge status={status} />}
        <span className="flex-1" />
        {locked ? (
          <span className="flex items-center gap-2">
            <span className="flex items-center gap-1 text-[10px] font-extrabold text-white bg-white/15 border border-white/30 rounded-full px-2.5 py-1">
              <Lock className="w-3 h-3" /> HEADER LOCKED
            </span>
            <button type="button" onClick={onToggleLock}
              className="flex items-center gap-1 text-[10px] font-bold text-indigo-700 bg-white border border-white rounded-full px-2.5 py-1 hover:bg-indigo-50">
              <Pencil className="w-3 h-3" /> Edit
            </button>
          </span>
        ) : (
          <span className="text-[10px] font-semibold text-indigo-200">editing header — select supplier to lock</span>
        )}
      </div>
      <div className="p-3">

      {/* Primary row — the daily chain. Rare fields live under More. */}
      <div className="flex items-end gap-2.5">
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
            disabled={locked}
            autoFocus
          />
          {/* Read-only echo of the selected supplier's stored details. */}
          <div className="text-[10px] text-gray-400 mt-0.5 truncate h-3.5">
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
            Direct<br /><span className="text-[9px] font-normal text-gray-400">no TP</span>
          </span>
        </label>

        <button type="button" onClick={() => setMoreOpen(o => !o)}
          className="flex items-center gap-1 pb-2.5 text-[11px] font-bold text-indigo-600 hover:text-indigo-800 whitespace-nowrap flex-shrink-0">
          <ChevronDown className={`w-3.5 h-3.5 transition-transform ${moreOpen ? 'rotate-180' : ''}`} />
          {moreOpen ? 'Less' : 'More'}
        </button>
      </div>

      {/* More — occasional fields. All still persist to the same columns. */}
      {moreOpen && (
        <div className="grid grid-cols-4 gap-2.5 mt-3 pt-3 border-t border-indigo-100">
          <div>
            <label className={labelCls}>Reference / Remark</label>
            <input className={inputCls} placeholder="Optional remark" value={form.notes} onChange={set('notes')} disabled={locked} />
          </div>
          <div>
            <label className={labelCls}>Inward No.</label>
            <input className={inputCls} placeholder="Inward #" value={form.inward_no} onChange={set('inward_no')} disabled={locked} />
          </div>
          <div>
            <label className={labelCls}>Inward Date</label>
            <input type="date" className={inputCls} value={form.inward_date} onChange={set('inward_date')} disabled={locked} />
          </div>
          <div>
            <label className={labelCls}>Manual TP No.</label>
            <input className={inputCls} placeholder="Manual TP (if any)" value={form.manual_tp_no} onChange={set('manual_tp_no')} disabled={locked} />
          </div>
          <div>
            <label className={labelCls}>Received Date</label>
            <input type="date" className={inputCls} value={form.received_date} onChange={set('received_date')} disabled={locked} />
          </div>
          <div>
            <label className={labelCls}>Transporter</label>
            <input className={inputCls} placeholder="Transporter name" value={form.transporter_name} onChange={set('transporter_name')} disabled={locked} />
          </div>
          <div>
            <label className={labelCls}>Vehicle No.</label>
            <input className={inputCls} placeholder="MH-15-…" value={form.vehicle_no} onChange={set('vehicle_no')} disabled={locked} />
          </div>
          <div>
            <label className={labelCls}>Driver Mobile</label>
            <input className={inputCls} placeholder="Mobile" value={form.driver_mobile} onChange={set('driver_mobile')} disabled={locked} />
          </div>
        </div>
      )}
      </div>
    </section>
  )
})
