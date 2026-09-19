import React from 'react'
import { Plus } from 'lucide-react'
import { SectionHead } from './SectionHead'

// ADD STOCK ITEM — line composer. Type (Bar/Kitchen) → Category → Item cascade,
// then qty/unit/rate/tax + optional liquor metadata. Presentational only:
// the parent validates and commits lines. Classification resolves to
// inventory_items.is_liquor — never item names.
export function PurchaseStockEntry({
  entryType, onTypeChange,
  entryCategory, onCategoryChange,
  categories, items,
  entry, onChange, onAdd,
  currency, t
}) {
  const selectedItem = items.find(i => i.id === parseInt(entry.inventory_item_id))
  const isCustom = entry.inventory_item_id === ''
  const sizeLabel = selectedItem?.is_liquor && selectedItem?.bottle_size_ml
    ? `${selectedItem.bottle_size_ml} ml`
    : '—'
  const q = parseFloat(entry.quantity) || 0
  const r = parseFloat(entry.rate) || 0
  const tx = parseFloat(entry.tax_percent) || 0
  const lineTotal = q * r * (1 + tx / 100)
  const isBar = entryType === 'bar'

  const set = (key) => (e) => onChange(key, e.target.value)

  // Enter inside a composer input commits the line (fast data entry).
  // Selects/buttons keep native Enter behavior; Enter never saves the purchase.
  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && (e.target?.tagName || '').toLowerCase() === 'input') {
      e.preventDefault()
      onAdd()
    }
  }

  const inputCls = 'w-full text-sm bg-white border border-gray-300 rounded-lg px-3 py-2.5 focus:border-amber-500 focus:ring-1 focus:ring-amber-200 outline-none transition-colors'
  const labelCls = 'block text-xs font-semibold text-gray-700 mb-1.5'
  const metaInputCls = 'w-full text-xs bg-white border border-gray-200 rounded-lg px-2.5 py-2 focus:border-amber-500 outline-none transition-colors'
  const metaLabelCls = 'block text-[11px] font-bold text-gray-600 uppercase tracking-wider mb-1'

  const segBtn = (active, activeCls) =>
    `flex-1 px-2 py-2 text-[11px] font-bold tracking-wide transition-colors ${
      active ? activeCls : 'bg-white text-gray-500 hover:bg-gray-50'
    }`

  return (
    <section onKeyDown={handleKeyDown}>
      <SectionHead step={2} title="Add Stock Item" hint="compose one line, then Add" />
      {/* Composer — tinted container so it reads as an entry area, not a committed row. */}
      <div className="rounded-xl border-2 border-amber-300 bg-amber-50/50 p-4 space-y-3">
        <div className="grid grid-cols-12 gap-3">
          <div className="col-span-3">
            <label className={labelCls}>Type</label>
            <div className="flex rounded-lg border border-gray-300 overflow-hidden">
              <button type="button" onClick={() => onTypeChange('bar')} className={segBtn(isBar, 'bg-amber-500 text-white')}>
                BAR / LIQUOR
              </button>
              <button type="button" onClick={() => onTypeChange('kitchen')} className={segBtn(!isBar, 'bg-emerald-600 text-white')}>
                KITCHEN
              </button>
            </div>
          </div>
          <div className="col-span-3">
            <label className={labelCls}>Category</label>
            <select className={inputCls} value={entryCategory} onChange={e => onCategoryChange(e.target.value)}>
              <option value="">Select category…</option>
              {categories.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div className="col-span-4">
            <label className={labelCls}>Item / Brand</label>
            <select
              className={inputCls}
              value={entry.inventory_item_id}
              onChange={e => {
                const item = items.find(i => i.id === parseInt(e.target.value))
                if (item) {
                  onChange('inventory_item_id', e.target.value)
                  onChange('item_name', item.name)
                  onChange('unit', item.unit)
                  onChange('rate', String(item.cost_per_unit || ''))
                } else {
                  onChange('inventory_item_id', '')
                  onChange('item_name', '')
                }
              }}
              disabled={!entryCategory}
            >
              <option value="">{entryCategory ? '— Custom item (no stock link) —' : 'Select category first'}</option>
              {items.map(item => (
                <option key={item.id} value={item.id}>
                  {item.name}{item.is_liquor && item.bottle_size_ml ? ` · ${item.bottle_size_ml}ml` : ''}
                </option>
              ))}
            </select>
          </div>
          <div className="col-span-2">
            <label className={labelCls}>Size</label>
            <div className="text-sm px-3 py-2.5 bg-gray-100 border border-gray-200 rounded-lg text-gray-600 font-semibold text-center">{sizeLabel}</div>
          </div>
        </div>

        {isCustom && entryCategory && (
          <div>
            <label className={labelCls}>Custom Item Name *</label>
            <input className={inputCls} placeholder="Type item name (not linked to stock)" value={entry.item_name} onChange={set('item_name')} />
          </div>
        )}

        <div className="grid grid-cols-12 gap-3">
          <div className="col-span-3">
            <label className={labelCls}>{t('purchases.qty')} *</label>
            <input type="number" min="0" step="any" className={inputCls} placeholder="0" value={entry.quantity} onChange={set('quantity')} />
          </div>
          <div className="col-span-3">
            <label className={labelCls}>{t('purchases.unit')}</label>
            <input className={inputCls} value={entry.unit} onChange={set('unit')} />
          </div>
          <div className="col-span-4">
            <label className={labelCls}>Purchase Rate ({currency}) *</label>
            <input type="number" min="0" step="any" className={inputCls} placeholder="0.00" value={entry.rate} onChange={set('rate')} />
          </div>
          <div className="col-span-2">
            <label className={labelCls}>{t('purchases.tax')} %</label>
            <input type="number" min="0" max="100" step="any" className={inputCls} value={entry.tax_percent} onChange={set('tax_percent')} />
          </div>
        </div>

        {/* Secondary metadata row — de-emphasized; liquor fields muted for kitchen. */}
        <div className="flex items-end gap-3 pt-1 border-t border-amber-200/60">
          <div className={`flex items-end gap-2.5 flex-1 ${isBar ? '' : 'opacity-60'}`}>
            <div className="w-24">
              <label className={metaLabelCls}>Line TP No</label>
              <input className={metaInputCls} placeholder="TP" value={entry.tp_no} onChange={set('tp_no')} />
            </div>
            <div className="w-16">
              <label className={metaLabelCls}>Cases</label>
              <input type="number" min="0" step="any" className={metaInputCls} value={entry.qty_cases} onChange={set('qty_cases')} />
            </div>
            <div className="w-24">
              <label className={metaLabelCls}>Batch No</label>
              <input className={metaInputCls} value={entry.batch_no} onChange={set('batch_no')} />
            </div>
            <div className="w-24">
              <label className={metaLabelCls}>Mfg Month</label>
              <input className={metaInputCls} placeholder="MM/YYYY" value={entry.mfg_month} onChange={set('mfg_month')} />
            </div>
            <div className="w-24">
              <label className={metaLabelCls}>MRP ({currency})</label>
              <input type="number" min="0" step="any" className={metaInputCls} value={entry.mrp} onChange={set('mrp')} />
            </div>
          </div>
          <div className="flex items-center gap-3 flex-shrink-0">
            <div className="text-right">
              <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">Line Total</div>
              <div className="text-base font-extrabold text-gray-900">{currency}{lineTotal.toFixed(2)}</div>
            </div>
            <button
              type="button"
              onClick={onAdd}
              className="flex items-center gap-1.5 px-5 py-2.5 text-sm font-bold text-white bg-amber-500 hover:bg-amber-600 rounded-lg shadow-sm transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4" /> ADD ITEM
            </button>
          </div>
        </div>
      </div>
    </section>
  )
}
