import React from 'react'
import { Save, CheckCircle } from 'lucide-react'

// SUMMARY RAIL — right-hand column of the workstation. Derived counters
// (items/qty/amount/tax/stock/excise), the stored charge fields, the
// paper-invoice cross-check, balance, and the primary save actions.
// Freight/Stamp Duty were removed — no authoritative columns exist for them.
// Balance is a derived display only: total_amount − paid_amount (both stored).
export function PurchaseSummary({ lines, subtotal, taxAmount, form, onChange, currency, exciseExempt, invoiceTotal = '', onInvoiceTotalChange, onSaveDraft, onPost, saving, posting }) {
  const set = (key) => (e) => onChange(key, e.target.value)
  const inputCls = 'w-full text-xs bg-white border border-gray-200 rounded-lg px-2.5 py-1.5 focus:border-amber-500 outline-none transition-colors disabled:bg-gray-100 disabled:text-gray-400'
  const labelCls = 'block text-[11px] font-semibold text-gray-500 uppercase tracking-wider mb-1'

  const totalQty = lines.reduce((s, l) => s + (parseFloat(l.quantity) || 0), 0)
  const stockItems = lines.filter(l => !!l.inventory_item_id).length
  const exciseItems = lines.filter(l =>
    l.stock_type === 'bar' && l.inventory_item_id && (l.tp_no || form.tp_number) && !exciseExempt
  ).length
  const paid = parseFloat(form.paid_amount) || 0

  // Net payable = lines − discount + TCS + other charges ± round-off — the
  // same number the backend stores in total_amount, so Balance, dues and
  // Purchase History all agree.
  const discount = parseFloat(form.discount_amount) || 0
  const tcsAmt = subtotal * (parseFloat(form.tcs_percent) || 0) / 100
  const extra = parseFloat(form.extra_charges) || 0
  const roundOff = parseFloat(form.round_off) || 0
  const netTotal = subtotal - discount + tcsAmt + extra + roundOff
  const balance = netTotal - paid
  const inv = parseFloat(invoiceTotal)
  const invDiff = !isNaN(inv) ? inv - netTotal : null

  const stat = (label, value, cls = 'text-gray-900') => (
    <div className="px-2 py-1.5">
      <div className="text-[10px] font-bold text-gray-500 uppercase tracking-wider">{label}</div>
      <div className={`text-sm font-extrabold tabular-nums ${cls}`}>{value}</div>
    </div>
  )

  return (
    <section className="rounded-xl border-2 border-emerald-300 bg-white shadow-sm flex flex-col min-h-0 h-full overflow-hidden">
      <div className="flex items-center gap-2 px-3 py-2 bg-emerald-600 flex-shrink-0">
        <span className="w-5 h-5 rounded-full bg-white/20 border border-white/40 flex items-center justify-center text-[11px] font-extrabold text-white">3</span>
        <span className="text-xs font-extrabold text-white uppercase tracking-wider">Summary</span>
        <span className="flex-1" />
        <span className="text-[11px] font-semibold text-emerald-100">draft — not posted</span>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto">
        {/* Invoice cross-check FIRST — type the paper bill's grand total; green
            when it matches the computed net, red with the difference when it
            doesn't. This is the error-catcher so it leads the rail. */}
        <div className={`px-3 py-2.5 border-b border-gray-100 ${
          invDiff == null ? 'bg-gray-50/60'
          : Math.abs(invDiff) < 0.01 ? 'bg-emerald-50'
          : 'bg-red-50'
        }`}>
          <label className={labelCls}>Invoice Total <span className="text-gray-400 normal-case font-medium">(paper bill)</span></label>
          <input type="number" min="0" step="0.01"
            className={`w-full text-base font-extrabold tabular-nums bg-white border-2 rounded-lg px-2.5 py-2 focus:border-amber-500 outline-none transition-colors ${
              invDiff == null ? 'border-gray-200' : Math.abs(invDiff) < 0.01 ? 'border-emerald-400' : 'border-red-400'
            }`}
            placeholder={currency + '0.00'} value={invoiceTotal}
            onChange={e => onInvoiceTotalChange?.(e.target.value)} />
          {invDiff != null && (
            <div className={`mt-1 text-[11px] font-extrabold flex items-center gap-1 ${Math.abs(invDiff) < 0.01 ? 'text-emerald-700' : 'text-red-600'}`}>
              {Math.abs(invDiff) < 0.01
                ? '✓ MATCHES COMPUTED TOTAL'
                : `⚠ ${invDiff > 0 ? '+' : ''}${currency}${invDiff.toFixed(2)} — net ${currency}${netTotal.toFixed(2)}`}
            </div>
          )}
        </div>

        {/* Derived counters — computed from draft state, nothing persisted. */}
        <div className="grid grid-cols-3 divide-x divide-gray-100 border-b border-gray-100 bg-gray-50/60">
          {stat('Items', lines.length)}
          {stat('Qty', totalQty)}
          {stat('Amount', `${currency}${subtotal.toFixed(2)}`, 'text-amber-700')}
          {stat('Tax', `${currency}${taxAmount.toFixed(2)}`, 'text-gray-600')}
          {stat('Stock', `${stockItems}/${lines.length}`, 'text-emerald-700')}
          {stat('Excise', exciseExempt ? 'DIRECT' : `${exciseItems}/${lines.filter(l => l.stock_type === 'bar' && l.inventory_item_id).length || 0}`, exciseExempt ? 'text-rose-600' : 'text-indigo-700')}
        </div>

        {/* Charges — only existing stored fields are editable. */}
        <div className="grid grid-cols-2 gap-2 px-3 py-2.5">
          <div>
            <label className={labelCls}>Discount ({currency})</label>
            <input type="number" min="0" step="0.01" className={inputCls} value={form.discount_amount} onChange={set('discount_amount')} />
          </div>
          <div>
            <label className={labelCls}>TCS %</label>
            <input type="number" min="0" step="0.01" className={inputCls} value={form.tcs_percent} onChange={set('tcs_percent')} />
          </div>
          <div>
            <label className={labelCls}>Other Charges ({currency})</label>
            <input type="number" min="0" step="0.01" className={inputCls} value={form.extra_charges} onChange={set('extra_charges')} />
          </div>
          <div>
            <label className={labelCls}>Round-off ({currency})</label>
            <input type="number" step="0.01" className={inputCls} value={form.round_off} onChange={set('round_off')}
              title="+/- to match the paper bill's rounded total" />
          </div>
          <div>
            <label className={labelCls}>Paid ({currency})</label>
            <input type="number" min="0" step="0.01" className={inputCls} value={form.paid_amount} onChange={set('paid_amount')} />
          </div>
        </div>

      </div>

      {/* Balance + primary actions — pinned to the rail bottom. */}
      <div className="flex-shrink-0 border-t border-gray-200 px-3 py-2.5 bg-gray-50/60">
        <div className="flex items-center justify-between mb-2">
          <span className="text-[11px] font-bold text-gray-500 uppercase tracking-wider">Balance (net − paid)</span>
          <span className={`text-lg font-extrabold tabular-nums ${balance > 0 ? 'text-red-600' : 'text-emerald-700'}`}>
            {currency}{balance.toFixed(2)}
          </span>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={onSaveDraft} disabled={saving || posting}
            className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold bg-white border border-gray-300 text-gray-700 hover:bg-gray-50 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            title="Save as draft (Ctrl+S)">
            <Save className="w-3.5 h-3.5" /> {saving ? 'Saving…' : 'Save Draft'}
          </button>
          <button type="button" onClick={onPost} disabled={saving || posting}
            className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold bg-amber-500 hover:bg-amber-600 text-white shadow-sm shadow-amber-200 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            title="Confirm & update stock (Ctrl+Enter)">
            <CheckCircle className="w-4 h-4" /> {posting ? 'Posting…' : 'SAVE / POST'}
          </button>
        </div>
      </div>
    </section>
  )
}
