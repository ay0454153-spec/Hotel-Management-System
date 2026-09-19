import React from 'react'
import { Pencil, Trash2 } from 'lucide-react'
import { SectionHead } from './SectionHead'

// ADDED ITEMS — committed purchase lines, read-only with edit/remove.
// Liquor metadata renders as a compact sub-line under the item name so the
// table stays narrow. Column widths prioritize Item / Qty / Rate / Total.
export function PurchaseItemsGrid({ lines, onEdit, onRemove, currency, t }) {
  return (
    <section>
      <SectionHead
        step={3}
        title="Added Items"
        right={lines.length > 0 && (
          <span className="text-[11px] font-bold text-gray-500 bg-gray-100 rounded-full px-2.5 py-0.5">
            {lines.length} item{lines.length !== 1 ? 's' : ''}
          </span>
        )}
      />
      {lines.length === 0 ? (
        <div className="border border-dashed border-gray-300 rounded-xl px-4 py-5 text-center">
          <div className="text-xs font-semibold text-gray-500">No stock items added yet</div>
          <div className="text-[11px] text-gray-500 mt-0.5">Select an item above and click <span className="font-semibold text-amber-600">+ ADD ITEM</span> or press Enter.</div>
        </div>
      ) : (
        <div className="border border-gray-200 rounded-xl overflow-hidden">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-gray-50 border-b border-gray-200 text-[10px] font-bold text-gray-500 uppercase tracking-wider">
                <th className="px-3 py-2.5 text-left w-14">Type</th>
                <th className="px-3 py-2.5 text-left">Item</th>
                <th className="px-3 py-2.5 text-left w-24">Category</th>
                <th className="px-3 py-2.5 text-left w-16">Size</th>
                <th className="px-3 py-2.5 text-right w-16">{t('purchases.qty')}</th>
                <th className="px-3 py-2.5 text-left w-20">{t('purchases.unit')}</th>
                <th className="px-3 py-2.5 text-right w-24">{t('purchases.rate')}</th>
                <th className="px-3 py-2.5 text-right w-14">{t('purchases.tax')}%</th>
                <th className="px-3 py-2.5 text-right w-28">{t('purchases.total')}</th>
                <th className="px-3 py-2.5 w-16"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 bg-white">
              {lines.map((l, i) => {
                const meta = [
                  l.tp_no ? `TP ${l.tp_no}` : null,
                  l.qty_cases ? `${l.qty_cases} case${l.qty_cases > 1 ? 's' : ''}` : null,
                  l.batch_no ? `Batch ${l.batch_no}` : null,
                  l.mfg_month ? `Mfg ${l.mfg_month}` : null,
                  l.mrp ? `MRP ${currency}${l.mrp}` : null,
                ].filter(Boolean).join(' • ')
                return (
                  <tr key={i} className="hover:bg-amber-50/40 group">
                    <td className="px-3 py-2.5">
                      <span className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-bold ${
                        l.stock_type === 'bar' ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'
                      }`}>
                        {l.stock_type === 'bar' ? 'BAR' : 'KIT'}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="font-semibold text-gray-900 text-[13px]">{l.item_name}</div>
                      {meta && <div className="text-[10px] text-gray-500 mt-0.5">{meta}</div>}
                    </td>
                    <td className="px-3 py-2.5 text-gray-600">{l.category || '—'}</td>
                    <td className="px-3 py-2.5 text-gray-600">{l.size_label || '—'}</td>
                    <td className="px-3 py-2.5 text-right font-bold text-gray-900 text-[13px]">{l.quantity}</td>
                    <td className="px-3 py-2.5 text-gray-600">{l.unit}</td>
                    <td className="px-3 py-2.5 text-right font-semibold text-gray-900">{currency}{Number(l.rate || 0).toFixed(2)}</td>
                    <td className="px-3 py-2.5 text-right text-gray-600">{l.tax_percent || 0}</td>
                    <td className="px-3 py-2.5 text-right font-extrabold text-gray-900 text-[13px]">{currency}{Number(l.total_amount || 0).toFixed(2)}</td>
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                        <button type="button" onClick={() => onEdit(i)} title="Edit line" className="p-1.5 rounded-md text-gray-400 hover:text-blue-600 hover:bg-blue-50 transition-colors"><Pencil className="w-3.5 h-3.5" /></button>
                        <button type="button" onClick={() => onRemove(i)} title="Remove line" className="p-1.5 rounded-md text-gray-400 hover:text-red-600 hover:bg-red-50 transition-colors"><Trash2 className="w-3.5 h-3.5" /></button>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
