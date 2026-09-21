import React from 'react'

// SUMMARY + CHARGES — derived counters (items/qty/amount/stock/excise) and the
// existing stored charge fields. Freight and Stamp Duty are rendered DISABLED
// because no authoritative columns exist — no fake persistence. Balance is a
// derived display only: total_amount − paid_amount (both stored).
export function PurchaseSummary({ lines, subtotal, taxAmount, form, onChange, currency, exciseExempt, invoiceTotal = '', onInvoiceTotalChange }) {
  const set = (key) => (e) => onChange(key, e.target.value)
  const inputCls = 'w-full text-xs bg-white border border-gray-200 rounded-lg px-2.5 py-1.5 focus:border-amber-500 outline-none transition-colors disabled:bg-gray-100 disabled:text-gray-400'
  const labelCls = 'block text-[10px] font-semibold text-gray-500 uppercase tracking-wider mb-1'

  const totalQty = lines.reduce((s, l) => s + (parseFloat(l.quantity) || 0), 0)
  const stockItems = lines.filter(l => !!l.inventory_item_id).length
  const exciseItems = lines.filter(l =>
    l.stock_type === 'bar' && l.inventory_item_id && (l.tp_no || form.tp_number) && !exciseExempt
  ).length
  const paid = parseFloat(form.paid_amount) || 0
  const balance = subtotal - paid

  // Invoice cross-check — net payable = lines − discount + TCS + other charges.
  // Compared against the paper invoice total the operator types in; a mismatch
  // means a missed/extra line or a wrong charge. Display-only, never persisted.
  const discount = parseFloat(form.discount_amount) || 0
  const tcsAmt = subtotal * (parseFloat(form.tcs_percent) || 0) / 100
  const extra = parseFloat(form.extra_charges) || 0
  const netTotal = subtotal - discount + tcsAmt + extra
  const inv = parseFloat(invoiceTotal)
  const invDiff = !isNaN(inv) ? inv - netTotal : null

  const stat = (label, value, cls = 'text-gray-900') => (
    <div className="px-3 py-2">
      <div className="text-[10px] font-bold text-gray-500 uppercase tracking-wider">{label}</div>
      <div className={`text-base font-extrabold tabular-nums ${cls}`}>{value}</div>
    </div>
  )

  return (
    <section className="rounded-xl border-2 border-emerald-300 bg-white overflow-hidden shadow-sm">
      <div className="flex items-center gap-2 px-4 py-2 bg-emerald-600">
        <span className="w-5 h-5 rounded-full bg-white/20 border border-white/40 flex items-center justify-center text-[10px] font-extrabold text-white">4</span>
        <span className="text-xs font-extrabold text-white uppercase tracking-wider">Summary &amp; Charges</span>
        <span className="flex-1" />
        <span className="text-[10px] font-semibold text-emerald-100">derived — nothing posted yet</span>
      </div>
      {/* Derived counters — computed from draft state, nothing persisted. */}
      <div className="flex items-stretch divide-x divide-gray-100 border-b border-gray-100 bg-gray-50/60">
        {stat('Items', lines.length)}
        {stat('Quantity', totalQty)}
        {stat('Amount', `${currency}${subtotal.toFixed(2)}`, 'text-amber-700')}
        {stat('Stock', `${stockItems}/${lines.length}`, 'text-emerald-700')}
        {stat('Excise', exciseExempt ? 'DIRECT' : `${exciseItems}/${lines.filter(l => l.stock_type === 'bar' && l.inventory_item_id).length || 0}`, exciseExempt ? 'text-rose-600' : 'text-indigo-700')}
        {stat('Tax (incl.)', `${currency}${taxAmount.toFixed(2)}`, 'text-gray-600')}
      </div>

      {/* Charges — only existing stored fields are editable. */}
      <div className="flex flex-wrap items-end gap-x-4 gap-y-2 px-3 py-2.5">
        <div className="w-24">
          <label className={labelCls}>Discount ({currency})</label>
          <input type="number" min="0" step="0.01" className={inputCls} value={form.discount_amount} onChange={set('discount_amount')} />
        </div>
        <div className="w-20">
          <label className={labelCls}>TCS %</label>
          <input type="number" min="0" step="0.01" className={inputCls} value={form.tcs_percent} onChange={set('tcs_percent')} />
        </div>
        <div className="w-24">
          <label className={labelCls}>Other Charges ({currency})</label>
          <input type="number" min="0" step="0.01" className={inputCls} value={form.extra_charges} onChange={set('extra_charges')} />
        </div>
        <div className="w-24">
          <label className={labelCls}>Paid ({currency})</label>
          <input type="number" min="0" step="0.01" className={inputCls} value={form.paid_amount} onChange={set('paid_amount')} />
        </div>
        {/* Client-requested fields with no authoritative column — disabled,
            not persisted. Do not invent storage for these. */}
        <div className="w-24" title="Freight has no stored field yet — not persisted">
          <label className={labelCls}>Freight ({currency})</label>
          <input className={inputCls} disabled placeholder="—" />
        </div>
        <div className="w-24" title="Stamp duty has no stored field yet — not persisted">
          <label className={labelCls}>Stamp Duty ({currency})</label>
          <input className={inputCls} disabled placeholder="—" />
        </div>
        {/* Invoice cross-check — type the paper bill's grand total; green when
            it matches the computed net, red with the difference when it doesn't. */}
        <div className="w-32">
          <label className={labelCls}>Invoice Total (bill)</label>
          <input type="number" min="0" step="0.01"
            className={`${inputCls} font-bold ${invDiff == null ? '' : Math.abs(invDiff) < 0.01 ? 'border-emerald-400 bg-emerald-50/50' : 'border-red-400 bg-red-50/50'}`}
            placeholder={currency + '0.00'} value={invoiceTotal}
            onChange={e => onInvoiceTotalChange?.(e.target.value)} />
          {invDiff != null && (
            <div className={`mt-0.5 text-[10px] font-extrabold ${Math.abs(invDiff) < 0.01 ? 'text-emerald-600' : 'text-red-600'}`}>
              {Math.abs(invDiff) < 0.01
                ? '✓ matches bill'
                : `⚠ ${invDiff > 0 ? '+' : ''}${currency}${invDiff.toFixed(2)} vs net ${currency}${netTotal.toFixed(2)}`}
            </div>
          )}
        </div>
        <div className="ml-auto text-right">
          <div className={labelCls}>Balance (total − paid)</div>
          <div className={`text-lg font-extrabold tabular-nums ${balance > 0 ? 'text-red-600' : 'text-emerald-700'}`}>
            {currency}{balance.toFixed(2)}
          </div>
        </div>
      </div>
    </section>
  )
}
