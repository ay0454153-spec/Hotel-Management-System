import React from 'react'
import { SectionHead } from './SectionHead'

// PURCHASE SUMMARY — only authoritative values:
//   Bill Amount  = Σ line totals (tax-inclusive) — same as backend subtotal/total
//   Tax (incl.)  = Σ qty·rate·tax%/100           — same as backend tax_amount
// Discount / TCS / Extra / Paid are existing stored header fields kept editable
// for record-keeping. No Balance is shown — no authoritative formula exists.
export function PurchaseSummary({ subtotal, taxAmount, form, onChange, currency }) {
  const set = (key) => (e) => onChange(key, e.target.value)
  const inputCls = 'w-full text-sm bg-white border border-gray-200 rounded-lg px-2.5 py-2 focus:border-amber-500 outline-none transition-colors'
  const labelCls = 'block text-[10px] font-semibold text-gray-500 uppercase tracking-wider mb-1'

  return (
    <section>
      <SectionHead step={4} title="Purchase Summary" />
      <div className="rounded-xl border border-gray-200 bg-gray-50/70 p-4 flex flex-wrap items-end gap-x-8 gap-y-3">
        <div>
          <div className={labelCls}>Bill Amount</div>
          <div className="text-2xl font-extrabold text-gray-900">{currency}{subtotal.toFixed(2)}</div>
        </div>
        <div>
          <div className={labelCls}>Tax (incl.)</div>
          <div className="text-lg font-bold text-gray-700">{currency}{taxAmount.toFixed(2)}</div>
        </div>
        <div className="flex-1" />
        <div className="w-28">
          <label className={labelCls}>Discount ({currency})</label>
          <input type="number" min="0" step="0.01" className={inputCls} value={form.discount_amount} onChange={set('discount_amount')} />
        </div>
        <div className="w-20">
          <label className={labelCls}>TCS %</label>
          <input type="number" min="0" step="0.01" className={inputCls} value={form.tcs_percent} onChange={set('tcs_percent')} />
        </div>
        <div className="w-28">
          <label className={labelCls}>Extra Charges ({currency})</label>
          <input type="number" min="0" step="0.01" className={inputCls} value={form.extra_charges} onChange={set('extra_charges')} />
        </div>
        <div className="w-28">
          <label className={labelCls}>Paid ({currency})</label>
          <input type="number" min="0" step="0.01" className={inputCls} value={form.paid_amount} onChange={set('paid_amount')} />
        </div>
      </div>
    </section>
  )
}
