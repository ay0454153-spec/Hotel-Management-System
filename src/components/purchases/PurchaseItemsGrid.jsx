import React, { useState, useRef, useEffect } from 'react'
import { Pencil, Trash2, Check, X, Wine, UtensilsCrossed, Package, ShoppingCart, Copy, ClipboardPaste } from 'lucide-react'

// BILL ITEMS — the client's purchase mini-grid, redesigned for glanceability.
// Columns: # | Product | Qty | Purchase | Menu | Total | TP | Actions
//
// The old Status column was removed — everything it said is already visible:
// no-TP liquor lines tint amber and the TP column itself shows '— NO TP'.
//
// Inline edit covers Qty / Purchase rate / Total / TP (frontend line state)
// plus the Menu cell — which writes to the ITEM's menu price via onMenuPrice
// (menu_items price update, or menu item creation when none exists). It is
// item master data, saved immediately — independent of the draft bill.
// Editing TOTAL derives the unit rate (total ÷ qty) exactly like the
// composer — qty·rate is the truth, total is the invoice-facing input.
export function PurchaseItemsGrid({
  lines, onUpdateLine, onRemove, onClearAll, onDuplicate,
  exciseExempt, hasHeaderTp, currency, t, posted = false, onMenuPrice,
  entryRow = null, entryType = 'bar', onTypeChange, showTp = true, onPasteLines,
}) {
  const [selIdx, setSelIdx] = useState(-1)
  const [editIdx, setEditIdx] = useState(-1)
  const [draft, setDraft] = useState({ quantity: '', rate: '', tp_no: '' })
  const [menuEditIdx, setMenuEditIdx] = useState(-1)
  const [menuDraft, setMenuDraft] = useState('')
  const tableRef = useRef(null)

  // Keep selection/edit in range when lines change.
  useEffect(() => {
    if (selIdx >= lines.length) setSelIdx(lines.length - 1)
    if (editIdx >= lines.length) setEditIdx(-1)
  }, [lines.length]) // eslint-disable-line react-hooks/exhaustive-deps

  const totalQty = lines.reduce((s, l) => s + (parseFloat(l.quantity) || 0), 0)
  const billTotal = lines.reduce((s, l) => s + (l.total_amount || 0), 0)

  const startEdit = (i) => {
    const l = lines[i]
    // Seed the editable total WITHOUT the tax uplift — the operator keys the
    // invoice line amount; rate derives as total ÷ qty, same as the composer.
    const q0 = parseFloat(l.quantity) || 0
    const r0 = parseFloat(l.rate) || 0
    setDraft({
      quantity: String(l.quantity ?? ''),
      rate: String(l.rate ?? ''),
      total: q0 > 0 && r0 >= 0 ? (q0 * r0).toFixed(2) : '',
      tp_no: l.tp_no || '',
    })
    setEditIdx(i)
    setSelIdx(i)
  }
  // Total → rate derivation inside the row editor: editing the invoice-line
  // total back-fills the unit rate; editing rate/qty keeps total in sync.
  const editTotal = (v) => {
    setDraft(d => {
      const q = parseFloat(d.quantity) || 0
      const t = parseFloat(v)
      return { ...d, total: v, ...(q > 0 && !isNaN(t) ? { rate: (t / q).toFixed(2) } : {}) }
    })
  }
  const editQty = (v) => {
    setDraft(d => {
      const q = parseFloat(v) || 0
      const t = parseFloat(d.total)
      return { ...d, quantity: v, ...(q > 0 && !isNaN(t) ? { rate: (t / q).toFixed(2) } : {}) }
    })
  }
  const editRate = (v) => {
    setDraft(d => {
      const q = parseFloat(d.quantity) || 0
      const r = parseFloat(v)
      return { ...d, rate: v, ...(q > 0 && !isNaN(r) ? { total: (r * q).toFixed(2) } : {}) }
    })
  }
  const cancelEdit = () => setEditIdx(-1)
  const saveEdit = (i) => {
    const q = parseFloat(draft.quantity)
    const r = parseFloat(draft.rate)
    if (!(q > 0) || !(r >= 0)) return // invalid — stay in edit
    onUpdateLine(i, { quantity: draft.quantity, rate: draft.rate, tp_no: draft.tp_no })
    setEditIdx(-1)
  }

  // Keyboard: arrows navigate a focused/selected row; Enter edits; Esc exits.
  // Only active when the table body has focus — never traps the composer.
  const onRowKey = (e, i) => {
    if (editIdx === i) {
      if (e.key === 'Escape') { e.preventDefault(); cancelEdit() }
      if (e.key === 'Enter') { e.preventDefault(); saveEdit(i) }
      return
    }
    if (e.key === 'ArrowDown') { e.preventDefault(); const n = Math.min(i + 1, lines.length - 1); setSelIdx(n); focusRow(n) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); const p = Math.max(i - 1, 0); setSelIdx(p); focusRow(p) }
    else if (e.key === 'Enter') { e.preventDefault(); startEdit(i) }
    else if (e.key === 'Delete') { e.preventDefault(); onRemove(i) }
    else if (e.key === 'Escape') { e.preventDefault(); setSelIdx(-1); e.currentTarget.blur() }
  }
  const focusRow = (i) => {
    const row = tableRef.current?.querySelector(`[data-row="${i}"]`)
    row?.focus()
  }

  const fmt = (n, dp = 2) => `${currency}${Number(n || 0).toFixed(dp)}`

  // --- presentational helpers ---
  const pill = (txt, cls) => (
    <span className={`inline-block px-2 py-0.5 rounded text-[11px] font-extrabold tracking-wide ${cls}`}>{txt}</span>
  )
  const catPill = (l) => l.stock_type === 'bar'
    ? pill('LIQUOR', 'bg-amber-100 text-amber-700 border border-amber-200')
    : pill('KITCHEN', 'bg-sky-100 text-sky-700 border border-sky-200')

  const statusBadge = (kind) => {
    const map = {
      ready: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      posted: 'bg-emerald-600 text-white border-emerald-600',
      na: 'bg-gray-50 text-gray-400 border-gray-200',
      warn: 'bg-amber-50 text-amber-700 border-amber-300',
    }
    const label = { ready: '✓ READY', posted: '✓ POSTED', na: '— N/A', warn: '! ATTENTION' }[kind]
    return <span className={`inline-block px-2 py-0.5 rounded border text-[11px] font-extrabold whitespace-nowrap ${map[kind]}`}>{label}</span>
  }

  const itemIcon = (l) => {
    const cls = 'w-3.5 h-3.5 flex-shrink-0'
    if (!l.inventory_item_id) return <Package className={`${cls} text-gray-400`} />
    return l.stock_type === 'bar'
      ? <Wine className={`${cls} text-amber-600`} />
      : <UtensilsCrossed className={`${cls} text-sky-600`} />
  }

  const numCls = 'px-2 py-1.5 text-right tabular-nums'
  const editInput = 'w-full text-xs bg-white border border-amber-400 rounded px-1.5 py-1 text-right tabular-nums focus:outline-none focus:ring-1 focus:ring-amber-300'

  const isBar = entryType === 'bar'

  return (
    // No overflow-hidden — the entry row's typeahead must overlay the table.
    // Rounding lives on the band (top) and the scroll container (bottom).
    <section className="rounded-lg border-2 border-slate-400 bg-white shadow-sm flex flex-col min-h-0 h-full">
      {/* ===== Header — title + type toggle + badges + compact actions ===== */}
      <div className="flex items-center gap-2 px-3 py-2 border-b border-gray-200 bg-slate-800 rounded-t-md">
        <span className="w-5 h-5 rounded-full bg-white/15 border border-white/30 flex items-center justify-center text-[11px] font-extrabold text-white">2</span>
        <span className="text-[12px] font-bold text-white uppercase tracking-wider">Bill Items</span>
        {onTypeChange && (
          <div className="flex rounded-md border border-white/30 bg-white/10 overflow-hidden ml-1">
            <button type="button" onClick={() => onTypeChange('bar')}
              className={`px-2.5 py-1 text-[11px] font-extrabold tracking-wide transition-colors ${isBar ? 'bg-amber-500 text-white' : 'text-slate-300 hover:bg-white/10'}`}>
              LIQUOR
            </button>
            <button type="button" onClick={() => onTypeChange('kitchen')}
              className={`px-2.5 py-1 text-[11px] font-extrabold tracking-wide transition-colors ${!isBar ? 'bg-sky-500 text-white' : 'text-slate-300 hover:bg-white/10'}`}>
              KITCHEN
            </button>
          </div>
        )}
        {lines.length > 0 && (
          <>
            <span className="px-2 py-0.5 rounded text-[11px] font-extrabold bg-slate-700 text-slate-200 border border-slate-600">{lines.length} ITEM{lines.length !== 1 ? 'S' : ''}</span>
            <span className="px-2 py-0.5 rounded text-[11px] font-extrabold bg-slate-700 text-slate-200 border border-slate-600">{totalQty} QTY</span>
            <span className="px-2 py-0.5 rounded text-[11px] font-extrabold bg-amber-500/90 text-white border border-amber-400">{fmt(billTotal)}</span>
          </>
        )}
        {onPasteLines && (
          <button type="button" onClick={onPasteLines}
            title="Paste bill lines from Excel — Name | Qty | Rate | [Total] | [Tax%] | [TP] | [MRP]"
            className="ml-1 flex items-center gap-1 px-2 py-1 rounded text-[11px] font-extrabold tracking-wide text-emerald-200 bg-emerald-500/20 border border-emerald-400/40 hover:bg-emerald-500/30 transition-colors">
            <ClipboardPaste className="w-3 h-3" /> PASTE LINES
          </button>
        )}
        <span className="flex-1" />
        {lines.length > 0 && (
          <div className="flex items-center gap-1">
            <button type="button" onClick={() => selIdx >= 0 && startEdit(selIdx)} disabled={selIdx < 0}
              title={selIdx >= 0 ? 'Edit selected line' : 'Select a row to edit'}
              className="px-2 py-1 rounded text-[11px] font-bold text-slate-200 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors">Edit</button>
            <button type="button" onClick={() => selIdx >= 0 && onRemove(selIdx)} disabled={selIdx < 0}
              title={selIdx >= 0 ? 'Delete selected line' : 'Select a row to delete'}
              className="px-2 py-1 rounded text-[11px] font-bold text-slate-200 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors">Delete</button>
            <button type="button" onClick={onClearAll}
              title="Remove all lines"
              className="px-2 py-1 rounded text-[11px] font-bold text-red-300 hover:bg-red-500/20 transition-colors">Clear All</button>
          </div>
        )}
      </div>

      {/* ===== Entry strip — the composer lives inside the grid ===== */}
      {entryRow}

      {lines.length === 0 ? (
        /* ===== Empty state — teaches the next action ===== */
        <div className="px-4 py-8 flex flex-col items-center justify-center text-center rounded-b-md">
          <div className="w-10 h-10 rounded-full bg-slate-100 flex items-center justify-center mb-2">
            <ShoppingCart className="w-5 h-5 text-slate-400" />
          </div>
          <div className="text-[13px] font-semibold text-gray-600">No items added yet</div>
          <div className="text-[11px] text-gray-400 mt-1 max-w-xs">
            Search a product above, enter <span className="font-semibold text-gray-500">Qty</span> + <span className="font-semibold text-gray-500">Total Price</span>, then press <kbd className="px-1 py-px bg-gray-100 border border-gray-300 rounded text-[11px] font-mono">Enter</kbd> to add the first item.
          </div>
        </div>
      ) : (
        <>
          {/* ===== Scrollable table — sticky header, fills remaining height ===== */}
          <div ref={tableRef} className="flex-1 min-h-0 overflow-y-auto rounded-b-md">
            <table className="w-full text-xs border-collapse">
              <thead className="sticky top-0 z-10">
                <tr className="bg-slate-100 border-b border-gray-300 text-[11px] font-bold text-slate-600 uppercase tracking-wider">
                  <th className="px-2 py-2 text-left w-8">#</th>
                  <th className="px-2 py-2 text-left">Product</th>
                  <th className="px-2 py-2 text-center w-16">Qty</th>
                  <th className="px-2 py-2 text-right w-20">Purchase</th>
                  <th className="px-2 py-2 text-right w-20">Menu</th>
                  <th className="px-2 py-2 text-right w-24">{t('purchases.total')}</th>
                  {showTp && <th className="px-2 py-2 text-center w-20">TP</th>}
                  <th className="px-2 py-2 text-center w-16">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 bg-white">
                {lines.map((l, i) => {
                  const linked = !!l.inventory_item_id
                  const liquor = l.stock_type === 'bar'
                  const tpOk = !!(l.tp_no || hasHeaderTp)
                  const exciseWarn = liquor && linked && !tpOk && !exciseExempt
                  const editing = editIdx === i
                  const selected = selIdx === i
                  const meta = [
                    l.qty_cases ? `${l.qty_cases} case${l.qty_cases > 1 ? 's' : ''}` : null,
                    l.batch_no ? `Batch ${l.batch_no}` : null,
                    l.mfg_month ? `Mfg ${l.mfg_month}` : null,
                  ].filter(Boolean).join(' · ')

                  const rowCls = [
                    'group outline-none transition-colors duration-150',
                    editing ? 'bg-amber-50 ring-1 ring-inset ring-amber-400' :
                    selected ? 'bg-amber-50/70' :
                    exciseWarn ? 'bg-amber-50/40 hover:bg-amber-50/70' :
                    'hover:bg-slate-50',
                  ].join(' ')

                  return (
                    <tr key={i} data-row={i} tabIndex={0}
                      onClick={() => setSelIdx(i)}
                      onKeyDown={(e) => onRowKey(e, i)}
                      onDoubleClick={() => startEdit(i)}
                      className={rowCls}>
                      {/* # */}
                      <td className="px-2 py-1.5 text-gray-400 font-mono text-[11px]">{i + 1}</td>

                      {/* Product — icon + name + category pill + size/scm/meta */}
                      <td className="px-2 py-1.5">
                        <div className="flex items-center gap-2">
                          {itemIcon(l)}
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="font-semibold text-gray-900 text-[12.5px] leading-tight truncate">{l.item_name}</span>
                              {catPill(l)}
                            </div>
                            <div className="text-[11px] text-gray-400 leading-tight truncate">
                              {l.size_label ? <span className="font-semibold text-gray-500">{l.size_label}</span> : null}
                              {l.size_label && (l.scm_item_code || meta) ? ' · ' : ''}
                              {l.scm_item_code ? <span className="font-mono">{l.scm_item_code}</span> : null}
                              {l.scm_item_code && meta ? ' · ' : ''}{meta}
                              {!l.size_label && !l.scm_item_code && !meta ? (l.category || '') : ''}
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* Qty — prominent; inline-editable */}
                      <td className="px-2 py-1.5 text-center">
                        {editing ? (
                          <input autoFocus type="number" min="0" step="any" className={editInput}
                            value={draft.quantity} onChange={e => editQty(e.target.value)} />
                        ) : (
                          <span className="font-bold text-gray-900 text-[13px] tabular-nums">{l.quantity}
                            <span className="text-[11px] font-normal text-gray-400 ml-0.5">{l.unit}</span>
                          </span>
                        )}
                      </td>

                      {/* Purchase rate — muted; inline-editable */}
                      <td className={numCls}>
                        {editing ? (
                          <input type="number" min="0" step="any" className={editInput}
                            value={draft.rate} onChange={e => editRate(e.target.value)} />
                        ) : (
                          <span className="font-medium text-gray-600">{fmt(l.rate)}</span>
                        )}
                      </td>

                      {/* Menu — the item's sell price. Click to edit: saves
                          straight to menu_items (or creates a linked menu item
                          when none exists). Display-only once posted or for
                          unlinked custom lines. */}
                      <td className={numCls}>
                        {(() => {
                          const hasPrice = l.menu_price !== '' && l.menu_price != null
                          if (!linked || posted) {
                            return <span className="font-semibold text-gray-500">{hasPrice ? fmt(l.menu_price, 0) : '—'}</span>
                          }
                          if (menuEditIdx === i) {
                            return (
                              <input autoFocus type="number" min="0" step="any" className={editInput}
                                value={menuDraft}
                                onChange={e => setMenuDraft(e.target.value)}
                                onKeyDown={e => {
                                  if (e.key === 'Enter') { e.preventDefault(); setMenuEditIdx(-1); if (menuDraft.trim() !== '') onMenuPrice?.(i, menuDraft.trim()) }
                                  if (e.key === 'Escape') setMenuEditIdx(-1)
                                }}
                                onBlur={() => { setMenuEditIdx(-1); if (menuDraft.trim() !== '') onMenuPrice?.(i, menuDraft.trim()) }} />
                            )
                          }
                          return (
                            <button type="button"
                              onClick={() => { setMenuEditIdx(i); setMenuDraft(hasPrice ? String(l.menu_price) : '') }}
                              className={`w-full text-right rounded px-1.5 py-1 transition-colors ${
                                hasPrice
                                  ? 'font-extrabold text-[13px] text-amber-700 hover:bg-amber-50'
                                  : 'text-[11px] font-extrabold text-amber-500 border border-dashed border-amber-300 hover:bg-amber-50'
                              }`}
                              title={hasPrice ? 'Click to change menu price — saves to the item' : 'No menu price — click to add one (creates a sellable menu item)'}>
                              {hasPrice ? fmt(l.menu_price, 0) : '+ ADD'}
                            </button>
                          )
                        })()}
                      </td>

                      {/* Total — strongest value; editable in row edit mode.
                          Keys the invoice amount, rate derives (total ÷ qty). */}
                      <td className={numCls}>
                        {editing ? (
                          <input type="number" min="0" step="any" className={`${editInput} font-extrabold`}
                            title="Invoice line total — rate derives as total ÷ qty"
                            value={draft.total} onChange={e => editTotal(e.target.value)} />
                        ) : (
                          <span className="font-extrabold text-gray-900 text-[13px]">{fmt(l.total_amount)}</span>
                        )}
                      </td>

                      {/* TP — semantic pill + number; inline-editable.
                          Column hidden entirely for kitchen-only bills. */}
                      {showTp && (
                      <td className="px-2 py-1.5 text-center">
                        {editing ? (
                          <input className={`${editInput} text-left font-mono`} placeholder="TP"
                            value={draft.tp_no} onChange={e => setDraft(d => ({ ...d, tp_no: e.target.value }))} />
                        ) : tpOk ? (
                          <div className="flex flex-col items-center gap-0.5">
                            {pill('✓ TP', 'bg-emerald-50 text-emerald-700 border border-emerald-200')}
                            <span className="font-mono text-[11px] text-gray-600">{l.tp_no || 'header'}</span>
                          </div>
                        ) : (
                          pill('— NO TP', 'bg-gray-50 text-gray-400 border border-gray-200')
                        )}
                      </td>
                      )}

                      {/* Actions — edit/save/cancel/delete */}
                      <td className="px-2 py-1.5">
                        <div className="flex items-center justify-center gap-0.5">
                          {editing ? (
                            <>
                              <button type="button" onClick={() => saveEdit(i)} title="Save line"
                                className="p-1 rounded text-emerald-600 hover:bg-emerald-50 transition-colors"><Check className="w-3.5 h-3.5" /></button>
                              <button type="button" onClick={cancelEdit} title="Cancel"
                                className="p-1 rounded text-gray-400 hover:bg-gray-100 transition-colors"><X className="w-3.5 h-3.5" /></button>
                            </>
                          ) : (
                            <div className={`flex items-center gap-0.5 transition-opacity ${selected ? 'opacity-100' : 'opacity-40 group-hover:opacity-100'}`}>
                              <button type="button" onClick={(e) => { e.stopPropagation(); startEdit(i) }} title="Edit line"
                                className="p-1 rounded text-sky-600 hover:bg-sky-50 transition-colors"><Pencil className="w-3.5 h-3.5" /></button>
                              <button type="button" onClick={(e) => { e.stopPropagation(); onDuplicate?.(i) }} title="Duplicate line"
                                className="p-1 rounded text-violet-600 hover:bg-violet-50 transition-colors"><Copy className="w-3.5 h-3.5" /></button>
                              <button type="button" onClick={(e) => { e.stopPropagation(); onRemove(i) }} title="Delete line"
                                className="p-1 rounded text-red-500 hover:bg-red-50 transition-colors"><Trash2 className="w-3.5 h-3.5" /></button>
                            </div>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

        </>
      )}
    </section>
  )
}
