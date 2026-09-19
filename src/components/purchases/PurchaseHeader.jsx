import React from 'react'
import { Input } from '../shared/Input'
import { SectionHead } from './SectionHead'

// PURCHASE DOCUMENT — supplier/dealer + bill/inward/TP fields.
// Presentational only: every input binds to an existing `purchases` column.
// tpRelevant (committed liquor lines OR bar composer) only changes the visual
// emphasis of TP Number — the conditional TP gate itself is unchanged.
export function PurchaseHeader({ form, onChange, suppliers, onNewSupplier, tpRelevant, t }) {
  const supplier = suppliers.find(s => s.id === parseInt(form.supplier_id))
  const set = (key) => (e) => onChange(key, e.target.value)

  return (
    <section>
      <SectionHead step={1} title="Purchase Document" hint="supplier invoice details" />
      <div className="rounded-xl border border-gray-200 bg-white p-4 space-y-4">
        <div className="grid grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1.5">{t('purchases.supplier')} / Dealer *</label>
            <div className="flex gap-2">
              <select
                className="flex-1 text-sm bg-gray-50 border border-gray-200 rounded-lg px-3 py-2.5 focus:border-amber-500 focus:bg-white outline-none transition-colors"
                value={form.supplier_id}
                onChange={set('supplier_id')}
              >
                <option value="">{t('purchases.selectSupplier')}…</option>
                {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              <button
                type="button"
                onClick={onNewSupplier}
                className="px-3 py-2 text-xs font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-lg hover:bg-amber-100 transition-colors whitespace-nowrap"
              >
                + {t('common.new')}
              </button>
            </div>
            {/* Read-only echo of the selected supplier's stored address. */}
            <div className="text-[11px] text-gray-500 mt-1.5 truncate">
              {supplier?.address ? <>Address: <span className="text-gray-600">{supplier.address}</span></> : ' '}
            </div>
          </div>
          <Input label="Bill No." placeholder="Supplier bill / invoice no" value={form.invoice_number} onChange={set('invoice_number')} />
          <Input label="Inward No." placeholder="Inward #" value={form.inward_no} onChange={set('inward_no')} />
        </div>

        <div className="grid grid-cols-3 gap-4">
          <Input label="Bill Date" type="date" value={form.invoice_date} onChange={set('invoice_date')} />
          <Input label="Inward Date" type="date" value={form.inward_date} onChange={set('inward_date')} />
          <Input label="TP Date" type="date" value={form.tp_date} onChange={set('tp_date')} />
        </div>

        {/* TP / inward row — TP Number emphasized only when liquor is involved. */}
        <div className="grid grid-cols-3 gap-4">
          <div>
            <label className={`block text-xs font-semibold mb-1.5 ${tpRelevant ? 'text-amber-700' : 'text-gray-500'}`}>
              TP Number {tpRelevant && <span className="text-amber-600">*</span>}
              {tpRelevant && <span className="ml-1.5 font-normal text-[10px] text-amber-600">required for liquor</span>}
            </label>
            <input
              className={`w-full text-sm rounded-lg px-3 py-2.5 outline-none transition-colors ${
                tpRelevant
                  ? 'bg-amber-50 border border-amber-300 focus:border-amber-500 focus:bg-white'
                  : 'bg-gray-50 border border-gray-200 focus:border-amber-500 focus:bg-white'
              }`}
              placeholder="TP / permit no (liquor)"
              value={form.tp_number}
              onChange={set('tp_number')}
            />
          </div>
          <Input label="Manual TP No." placeholder="Manual TP (if any)" value={form.manual_tp_no} onChange={set('manual_tp_no')} />
          <Input label="Received Date" type="date" value={form.received_date} onChange={set('received_date')} />
        </div>
      </div>
    </section>
  )
}
