import React, { useState, useRef, useEffect, useImperativeHandle, forwardRef } from 'react'
import { Plus, Search, AlertTriangle, ChevronDown } from 'lucide-react'

// ADD PURCHASE ITEM — keyboard-first line composer for the workstation.
//
// Client price semantics (PPT): the operator enters Qty + TOTAL purchase
// price; the unit rate is derived (total ÷ qty, 2dp). The backend contract is
// unchanged — `rate` stays the unit rate and `total_amount` stays the
// tax-inclusive line total (qty·rate·(1+tax%/100)), exactly as purchases.js
// expects. Rate is also directly editable; editing it back-fills the total.
//
// Focus chain: search → qty → total → rate → tax → tp → Enter adds → search.
// Enter/Escape inside the product typeahead never bubble to the add handler.
// Stock/excise are NOT posted here — lines only accumulate in the draft.
export const PurchaseItemEntry = forwardRef(function PurchaseItemEntry(
  { entryType, onTypeChange, items, entry, onChange, onAdd,
    lastRates = {}, menuPriceFor, currency, t, dupPending,
    defaultTp = '', recentItems = [] }, ref
) {
  const selectedItem = items.find(i => i.id === parseInt(entry.inventory_item_id))
  const isCustom = entry.inventory_item_id === '' && entry.item_name !== undefined
  const [itemQuery, setItemQuery] = useState('')
  const [itemOpen, setItemOpen] = useState(false)
  const [hi, setHi] = useState(0)
  const [extrasOpen, setExtrasOpen] = useState(false)
  const itemBoxRef = useRef(null)
  const searchRef = useRef(null)
  const qtyRef = useRef(null)
  const totalRef = useRef(null)
  const rateRef = useRef(null)
  const taxRef = useRef(null)
  const tpRef = useRef(null)

  useImperativeHandle(ref, () => ({
    focusSearch: () => searchRef.current?.focus(),
  }))

  // Close the typeahead on outside click.
  useEffect(() => {
    const close = (e) => { if (itemBoxRef.current && !itemBoxRef.current.contains(e.target)) setItemOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [])

  const iq = itemQuery.trim().toLowerCase()
  const itemResults = (iq
    ? items.filter(i =>
        `${i.name} ${i.scm_item_code || ''} ${i.barcode || ''} ${i.bottle_size_ml || ''} ${i.category || ''}`.toLowerCase().includes(iq))
    : items
  ).slice(0, 30)

  const pickItem = (item) => {
    onChange('inventory_item_id', String(item.id))
    onChange('item_name', item.name)
    onChange('unit', item.unit)
    // Pre-fill the unit rate from cost_per_unit; total derives from it.
    const r = item.cost_per_unit != null ? String(item.cost_per_unit) : ''
    onChange('rate', r)
    const q = parseFloat(entry.quantity) || 0
    onChange('total_price', r !== '' && q > 0 ? (parseFloat(r) * q).toFixed(2) : '')
    onChange('menu_price', menuPriceFor?.(item) ?? item.mrp ?? '')
    setItemQuery('')
    setItemOpen(false)
    setHi(0)
    setTimeout(() => qtyRef.current?.focus(), 0)
  }

  const pickCustom = () => {
    onChange('inventory_item_id', '')
    onChange('item_name', '')
    onChange('menu_price', '')
    setItemQuery('')
    setItemOpen(false)
  }

  // --- total ↔ rate sync (both stay editable; backend gets unit `rate`) ---
  const onQty = (e) => {
    const v = e.target.value
    onChange('quantity', v)
    const q = parseFloat(v) || 0
    const tp = parseFloat(entry.total_price)
    if (q > 0 && !isNaN(tp)) onChange('rate', (tp / q).toFixed(2))
  }
  const onTotal = (e) => {
    const v = e.target.value
    onChange('total_price', v)
    const q = parseFloat(entry.quantity) || 0
    const tp = parseFloat(v)
    if (q > 0 && !isNaN(tp)) onChange('rate', (tp / q).toFixed(2))
  }
  const onRate = (e) => {
    const v = e.target.value
    onChange('rate', v)
    const q = parseFloat(entry.quantity) || 0
    const r = parseFloat(v)
    if (q > 0 && !isNaN(r)) onChange('total_price', (r * q).toFixed(2))
  }

  const lastRate = selectedItem ? lastRates[selectedItem.id] : null
  const menuPrice = selectedItem ? (menuPriceFor?.(selectedItem) ?? selectedItem.mrp) : (entry.menu_price || null)
  const sizeLabel = selectedItem?.is_liquor && selectedItem?.bottle_size_ml
    ? `${selectedItem.bottle_size_ml} ml`
    : '—'
  const q = parseFloat(entry.quantity) || 0
  const r = parseFloat(entry.rate) || 0
  const tx = parseFloat(entry.tax_percent) || 0
  const lineTotal = q * r * (1 + tx / 100)
  // Rate-anomaly guard — flag when the entered rate deviates >15% from the
  // last purchase rate. Non-blocking; catches 450-vs-4500 typos.
  const rateAnomaly = selectedItem && lastRate && r > 0 &&
    Math.abs(r - Number(lastRate.rate)) / Number(lastRate.rate) > 0.15
  const isBar = entryType === 'bar'

  const set = (key) => (e) => onChange(key, e.target.value)
  const selectOnFocus = (e) => e.target.select()

  // Cases × per-case auto-fills quantity — removes case math by hand. The qty
  // field stays editable; this only writes when both boxes have numbers.
  const onCases = (e) => {
    const v = e.target.value
    onChange('qty_cases', v)
    const cs = parseFloat(entry.case_size) || 0
    const c = parseFloat(v) || 0
    if (cs > 0 && c > 0) onChange('quantity', String(c * cs))
  }
  const onCaseSize = (e) => {
    const v = e.target.value
    onChange('case_size', v)
    const cs = parseFloat(v) || 0
    const c = parseFloat(entry.qty_cases) || 0
    if (cs > 0 && c > 0) onChange('quantity', String(c * cs))
  }

  // Enter advances the chain; Enter on the last field (TP) commits the line.
  const enterTo = (nextRef) => (e) => {
    if (e.key === 'Enter') { e.preventDefault(); nextRef.current?.focus(); nextRef.current?.select?.() }
  }
  const enterAdd = (e) => {
    if (e.key === 'Enter') { e.preventDefault(); onAdd() }
  }

  // Type accent — the whole composer shifts color by mode so the operator
  // always knows whether they're entering LIQUOR (amber) or KITCHEN (sky).
  const bandCls   = isBar ? 'bg-amber-500' : 'bg-sky-500'
  const borderCls = isBar ? 'border-amber-400' : 'border-sky-400'
  const subCls    = isBar ? 'text-amber-100' : 'text-sky-100'
  const tintCls   = isBar ? 'bg-amber-50/40' : 'bg-sky-50/40'
  const focusCls  = isBar ? 'focus:border-amber-500 focus:ring-amber-200' : 'focus:border-sky-500 focus:ring-sky-200'
  const addBtnCls = isBar ? 'bg-amber-500 hover:bg-amber-600' : 'bg-sky-500 hover:bg-sky-600'

  const inputCls = `w-full text-sm bg-white border border-gray-300 rounded-lg px-3 py-2 ${focusCls} focus:ring-1 outline-none transition-colors disabled:bg-gray-100 disabled:text-gray-500`
  const labelCls = 'block text-[11px] font-bold text-gray-600 uppercase tracking-wider mb-1'
  const metaInputCls = `w-full text-xs bg-white border border-gray-200 rounded-lg px-2.5 py-1.5 ${isBar ? 'focus:border-amber-500' : 'focus:border-sky-500'} outline-none transition-colors`
  const metaLabelCls = 'block text-[11px] font-bold text-gray-500 uppercase tracking-wider mb-0.5'

  return (
    <section className={`rounded-xl border-2 ${borderCls} bg-white overflow-hidden shadow-sm`}>
      <div className={`flex items-center gap-3 px-4 py-2 ${bandCls}`}>
        <span className="w-5 h-5 rounded-full bg-white/20 border border-white/40 flex items-center justify-center text-[10px] font-extrabold text-white">2</span>
        <span className="text-xs font-extrabold text-white uppercase tracking-wider">Add Purchase Item</span>
        <span className={`text-[10px] ${subCls} font-semibold`}>Enter moves forward · Enter on TP adds the item</span>
        <span className="flex-1" />
        {/* Type toggle — solid distinct colors: LIQUOR amber, KITCHEN sky. */}
        <div className="flex rounded-lg border border-white/50 bg-white/20 overflow-hidden w-44">
          <button type="button" onClick={() => onTypeChange('bar')}
            className={`flex-1 px-2 py-1.5 text-[11px] font-extrabold tracking-wide transition-colors ${isBar ? 'bg-white text-amber-600 shadow-inner' : 'text-white/80 hover:bg-white/10'}`}>
            LIQUOR
          </button>
          <button type="button" onClick={() => onTypeChange('kitchen')}
            className={`flex-1 px-2 py-1.5 text-[11px] font-extrabold tracking-wide transition-colors ${!isBar ? 'bg-white text-sky-600 shadow-inner' : 'text-white/80 hover:bg-white/10'}`}>
            KITCHEN
          </button>
        </div>
      </div>
      <div className={`p-4 space-y-3 ${tintCls}`}>

      <div className="grid grid-cols-12 gap-3">
        {/* Product search — full type-filtered inventory, no category gate */}
        <div className="col-span-5 relative" ref={itemBoxRef}>
          <label className={labelCls}>Product / Brand</label>
          {selectedItem ? (
            <div className={`${inputCls} flex items-center justify-between`}>
              <span className="truncate font-medium">
                {selectedItem.name}{selectedItem.is_liquor && selectedItem.bottle_size_ml ? ` · ${selectedItem.bottle_size_ml}ml` : ''}
              </span>
              <button type="button" onClick={pickCustom} className="text-[10px] font-bold text-gray-400 hover:text-red-500 ml-2 flex-shrink-0">✕</button>
            </div>
          ) : (
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400 pointer-events-none" />
              <input
                ref={searchRef}
                className={`${inputCls} pl-8`}
                placeholder={isBar ? 'Search liquor — name, SCM code, size…' : 'Search item — name, code…'}
                value={itemQuery}
                onChange={e => { setItemQuery(e.target.value); setItemOpen(true); setHi(0) }}
                onFocus={() => setItemOpen(true)}
                onKeyDown={e => {
                  // Keep Enter/Escape/arrows local to the typeahead.
                  if (e.key === 'ArrowDown') {
                    e.preventDefault(); setItemOpen(true); setHi(h => Math.min(h + 1, itemResults.length - 1))
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault(); setHi(h => Math.max(h - 1, 0))
                  } else if (e.key === 'Enter') {
                    e.preventDefault(); e.stopPropagation()
                    if (itemOpen && itemResults.length > 0) pickItem(itemResults[Math.min(hi, itemResults.length - 1)])
                    else setItemOpen(true)
                  } else if (e.key === 'Escape') {
                    e.preventDefault(); e.stopPropagation()
                    setItemOpen(false); setItemQuery('')
                  }
                }}
              />
              {itemOpen && (
                <div className="absolute z-30 left-0 right-0 mt-1 max-h-64 overflow-y-auto bg-white border border-gray-200 rounded-lg shadow-lg divide-y divide-gray-50">
                  <button type="button" onClick={pickCustom}
                    className="w-full text-left px-3 py-2 text-xs font-semibold text-amber-700 hover:bg-amber-50">
                    — Custom item (no stock link) —
                  </button>
                  {/* Recent purchases — one-click chips when nothing typed yet. */}
                  {!iq && recentItems.length > 0 && (
                    <div className="px-2 py-1.5 bg-gray-50/60">
                      <div className="text-[9px] font-extrabold text-gray-400 uppercase tracking-wider mb-1">Recently purchased — click to fill</div>
                      <div className="flex flex-wrap gap-1">
                        {recentItems.map(item => (
                          <button type="button" key={item.id} onClick={() => pickItem(item)}
                            className={`px-2 py-1 rounded-full border text-[10px] font-bold transition-colors ${isBar ? 'bg-amber-50 border-amber-200 text-amber-700 hover:bg-amber-100' : 'bg-sky-50 border-sky-200 text-sky-700 hover:bg-sky-100'}`}>
                            {item.name}{item.is_liquor && item.bottle_size_ml ? ` ${item.bottle_size_ml}ml` : ''}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  {itemResults.map((item, i) => {
                    const lr = lastRates[item.id]
                    return (
                      <button type="button" key={item.id}
                        onMouseEnter={() => setHi(i)}
                        onClick={() => pickItem(item)}
                        className={`w-full text-left px-3 py-1.5 flex items-center justify-between gap-2 ${i === hi ? 'bg-amber-50' : ''}`}>
                        <span className="text-xs font-medium text-gray-900 truncate">
                          {item.name}{item.is_liquor && item.bottle_size_ml ? ` · ${item.bottle_size_ml}ml` : ''}
                        </span>
                        <span className="text-[10px] text-gray-400 whitespace-nowrap">
                          {item.category ? `${item.category} · ` : ''}store {item.store_stock ?? 0}{lr ? ` · last ${currency}${Number(lr.rate).toFixed(0)}` : ''}
                        </span>
                      </button>
                    )
                  })}
                  {itemResults.length === 0 && <div className="px-3 py-2 text-xs text-gray-400">No items match</div>}
                </div>
              )}
            </div>
          )}
          {/* Selected-item context: brand/size, store stock (posting target),
              last purchase rate, menu price — informational only. */}
          {selectedItem && (
            <div className="flex items-center gap-3 mt-1 text-[10px] flex-wrap">
              <span className="text-gray-500">{selectedItem.category || '—'} · {sizeLabel}</span>
              <span className="text-gray-500">Store: <span className="font-bold text-gray-800">{selectedItem.store_stock ?? 0}</span></span>
              <span className="text-gray-400">Counter: {selectedItem.counter_stock ?? 0}</span>
              {menuPrice != null && menuPrice !== '' && <span className="text-gray-500">Menu: <span className="font-bold text-gray-700">{currency}{Number(menuPrice).toFixed(0)}</span></span>}
              {lastRate && <span className="text-indigo-500">Last: {currency}{Number(lastRate.rate).toFixed(2)} ({lastRate.date})</span>}
              <span className="text-amber-600 font-semibold ml-auto">→ adds to STORE</span>
            </div>
          )}
        </div>

        {/* Custom item name (unlinked) */}
        {isCustom && !selectedItem && (
          <div className="col-span-3">
            <label className={labelCls}>Custom Item Name *</label>
            <input className={inputCls} placeholder="Item name (no stock link)" value={entry.item_name} onChange={set('item_name')} />
          </div>
        )}

        <div className="col-span-2">
          <label className={labelCls}>{t('purchases.qty')} *</label>
          <input ref={qtyRef} type="number" min="0" step="any" className={inputCls} placeholder="0"
            value={entry.quantity} onChange={onQty} onFocus={selectOnFocus} onKeyDown={enterTo(totalRef)} />
        </div>
        <div className="col-span-2">
          <label className={labelCls}>Total Price ({currency}) *</label>
          <input ref={totalRef} type="number" min="0" step="any" className={inputCls} placeholder="0.00"
            value={entry.total_price} onChange={onTotal} onFocus={selectOnFocus} onKeyDown={enterTo(rateRef)} />
        </div>
        <div className="col-span-2">
          <label className={labelCls}>Unit Rate ({currency})</label>
          <input ref={rateRef} type="number" min="0" step="any" className={`${inputCls} bg-indigo-50/40 border-indigo-200`}
            placeholder="= total ÷ qty" value={entry.rate} onChange={onRate} onFocus={selectOnFocus} onKeyDown={enterTo(taxRef)} />
          {rateAnomaly && (
            <div className="mt-1 text-[10px] font-bold text-amber-700 flex items-center gap-1">
              <AlertTriangle className="w-3 h-3" /> differs from last {currency}{Number(lastRate.rate).toFixed(2)}
            </div>
          )}
        </div>
        <div className="col-span-1">
          <label className={labelCls}>{t('purchases.tax')}%</label>
          <input ref={taxRef} type="number" min="0" max="100" step="any" className={inputCls}
            value={entry.tax_percent} onChange={set('tax_percent')} onKeyDown={enterTo(tpRef)} />
        </div>
      </div>

      {/* Secondary row — case math + line TP + extras toggle + add. */}
      <div className="flex items-end gap-3 pt-2 border-t border-amber-200/60">
        <div className={`flex items-end gap-2.5 flex-1 ${isBar ? '' : 'opacity-60'}`}>
          <div className="w-16">
            <label className={metaLabelCls}>Cases</label>
            <input type="number" min="0" step="any" className={metaInputCls} value={entry.qty_cases} onChange={onCases} onKeyDown={enterAdd} />
          </div>
          <div className="w-16" title="Units per case — Cases × this fills Qty automatically">
            <label className={metaLabelCls}>Per Case</label>
            <input type="number" min="0" step="any" className={metaInputCls} placeholder="×" value={entry.case_size} onChange={onCaseSize} onKeyDown={enterAdd} />
          </div>
          <div className="w-28">
            <label className={metaLabelCls}>TP No</label>
            <input ref={tpRef} className={metaInputCls} placeholder={defaultTp || 'TP'} value={entry.tp_no} onChange={set('tp_no')} onKeyDown={enterAdd}
              title={defaultTp ? `Blank = bill TP ${defaultTp}` : 'Line TP number'} />
          </div>
          <button type="button" onClick={() => setExtrasOpen(o => !o)}
            className="flex items-center gap-1 pb-1.5 text-[10px] font-bold text-gray-500 hover:text-gray-700 whitespace-nowrap">
            <ChevronDown className={`w-3 h-3 transition-transform ${extrasOpen ? 'rotate-180' : ''}`} />
            {extrasOpen ? 'Less' : 'Extras'}
          </button>
        </div>
        <div className="flex items-center gap-3 flex-shrink-0">
          <div className="text-right">
            <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">Line Total{tx > 0 ? ' (incl. tax)' : ''}</div>
            <div className="text-base font-extrabold text-gray-900 tabular-nums">{currency}{lineTotal.toFixed(2)}</div>
          </div>
          <button
            type="button"
            onClick={onAdd}
            className={`flex items-center gap-1.5 px-5 py-2.5 text-sm font-bold text-white ${addBtnCls} rounded-lg shadow-sm transition-colors whitespace-nowrap`}
          >
            <Plus className="w-4 h-4" /> ADD ITEM
          </button>
        </div>
      </div>

      {/* Extras — occasional per-line metadata. All persist to purchase_items. */}
      {extrasOpen && (
        <div className="flex items-end gap-2.5 pt-2 border-t border-gray-200/70">
          <div className="w-28">
            <label className={metaLabelCls}>Batch No</label>
            <input className={metaInputCls} value={entry.batch_no} onChange={set('batch_no')} onKeyDown={enterAdd} />
          </div>
          <div className="w-24">
            <label className={metaLabelCls}>Mfg Month</label>
            <input className={metaInputCls} placeholder="MM/YYYY" value={entry.mfg_month} onChange={set('mfg_month')} onKeyDown={enterAdd} />
          </div>
          <div className="w-24">
            <label className={metaLabelCls}>MRP ({currency})</label>
            <input type="number" min="0" step="any" className={metaInputCls} value={entry.mrp} onChange={set('mrp')} onKeyDown={enterAdd} />
          </div>
          <div className="w-20">
            <label className={metaLabelCls}>{t('purchases.unit')}</label>
            <input className={metaInputCls} value={entry.unit} onChange={set('unit')} onKeyDown={enterAdd} />
          </div>
        </div>
      )}

      {/* Duplicate-line warning — separate lines stay separate; the operator
          confirms by pressing Enter/Add again. No silent merge. */}
      {dupPending && (
        <div className="flex items-center gap-2 text-[11px] font-semibold text-amber-800 bg-amber-100 border border-amber-300 rounded-lg px-3 py-2">
          <AlertTriangle className="w-3.5 h-3.5" />
          Item already in this bill — press Enter / ADD ITEM again to add it as a separate line.
        </div>
      )}

      {/* Keyboard hint strip — makes the Enter-chain + grid shortcuts discoverable. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 border-t border-gray-200/70 text-[10px] font-semibold text-gray-400">
        <span><kbd className="px-1 py-px bg-white border border-gray-300 rounded text-[9px] font-mono text-gray-600">Enter</kbd> next field</span>
        <span><kbd className="px-1 py-px bg-white border border-gray-300 rounded text-[9px] font-mono text-gray-600">Enter</kbd> on TP = add item</span>
        <span className="text-gray-300">|</span>
        <span className="text-gray-500 font-bold">In table:</span>
        <span><kbd className="px-1 py-px bg-white border border-gray-300 rounded text-[9px] font-mono text-gray-600">↑↓</kbd> select</span>
        <span><kbd className="px-1 py-px bg-white border border-gray-300 rounded text-[9px] font-mono text-gray-600">Enter</kbd> edit</span>
        <span><kbd className="px-1 py-px bg-white border border-gray-300 rounded text-[9px] font-mono text-gray-600">Del</kbd> remove</span>
        <span><kbd className="px-1 py-px bg-white border border-gray-300 rounded text-[9px] font-mono text-gray-600">Esc</kbd> cancel</span>
      </div>
      </div>
    </section>
  )
})
