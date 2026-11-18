import React, { useState, useEffect } from 'react'
import { Modal } from '../Modal'
import { Button } from '../shared/Button'

// Pricing-Required-style rewrite table for a stock item's linked menu rows
// (a bottle brand family, a packaged good's sellable row…). Shows the REAL
// menu_items name + current price — never a label rebuilt from the stock
// row. Blank cells are skipped on Save, so untouched rows keep their price.
//
// rows: [{ id, name, sub, price, suggested }]
//   id        menu_items.id — the write target
//   name      real menu_items.name as the customer/POS sees it
//   sub       size/category hint ("60ml pour", "Bottle", category name)
//   price     current menu_items.price
//   suggested computed ₹/ml rate (0 → column shows —)
// onSave(edits) — edits = { menu_item_id: typedPrice }, only typed cells.
export function PriceRewriteModal({ isOpen, onClose, title, rows, priced, busy, onSave }) {
  const [edits, setEdits] = useState({})
  const [search, setSearch] = useState('')
  useEffect(() => { if (isOpen) { setEdits({}); setSearch('') } }, [isOpen])

  const q = search.trim().toLowerCase()
  const shown = (rows || []).filter(r => !q || String(r.name || '').toLowerCase().includes(q) || String(r.sub || '').toLowerCase().includes(q))
  const typed = Object.values(edits).filter(v => v !== '' && Number(v) > 0).length
  const hasSugg = (rows || []).some(r => r.suggested > 0)
  const fillSugg = () => setEdits(ed => {
    const n = { ...ed }
    for (const r of rows) if (r.suggested > 0 && (n[r.id] ?? '') === '') n[r.id] = String(r.suggested)
    return n
  })

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={title} size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={() => onSave(edits)} loading={busy}>Save Changes</Button>
        </>
      }
    >
      <div className="space-y-3 py-2">
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-gray-500 shrink-0">
            {shown.length} item{shown.length !== 1 ? 's' : ''} need pricing{priced != null ? ` · ${priced} priced` : ''} · {typed} to write
          </p>
          <input
            type="text" placeholder="Search…"
            className="w-44 px-3 py-1.5 text-sm border border-gray-200 rounded-lg outline-none focus:border-emerald-400"
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
          {hasSugg && (
            <button type="button" onClick={fillSugg}
              className="shrink-0 text-[11px] font-bold text-emerald-600 hover:text-emerald-800 underline underline-offset-2">
              Fill all with suggested
            </button>
          )}
        </div>
        <div className="border border-gray-200 rounded-lg overflow-hidden max-h-96 overflow-y-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 sticky top-0">
              <tr>
                <th className="text-left px-3 py-2 font-semibold text-gray-600">Item</th>
                <th className="text-left px-3 py-2 font-semibold text-gray-600">Detail</th>
                <th className="text-right px-3 py-2 font-semibold text-gray-600">Current ₹</th>
                <th className="text-right px-3 py-2 font-semibold text-gray-600">Sugg ₹</th>
                <th className="text-right px-3 py-2 font-semibold text-gray-600 w-28">New ₹</th>
              </tr>
            </thead>
            <tbody>
              {shown.map(r => (
                <tr key={r.id} className="border-t border-gray-100">
                  <td className="px-3 py-2 font-medium text-gray-900">{r.name}</td>
                  <td className="px-3 py-2 text-gray-500 text-xs">{r.sub || '—'}</td>
                  <td className="px-3 py-2 text-right font-mono text-gray-600">{Number(r.price) > 0 ? Number(r.price).toFixed(0) : '—'}</td>
                  <td className="px-3 py-2 text-right font-mono text-violet-600">{Number(r.suggested) > 0 ? r.suggested : '—'}</td>
                  <td className="px-3 py-2">
                    <input
                      type="number" min="0" step="0.01"
                      placeholder={Number(r.suggested) > 0 ? String(r.suggested) : (Number(r.price) > 0 ? String(r.price) : '0')}
                      className="w-full px-2 py-1 text-sm text-right border border-gray-200 rounded-lg outline-none focus:border-emerald-400"
                      value={edits[r.id] ?? ''}
                      onChange={e => setEdits(ed => ({ ...ed, [r.id]: e.target.value }))}
                    />
                  </td>
                </tr>
              ))}
              {!shown.length && (
                <tr><td colSpan={5} className="px-3 py-6 text-center text-sm text-gray-400">{(rows || []).length ? 'No rows match the search.' : 'All items are priced.'}</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <p className="text-[11px] text-gray-400 font-semibold">Writes menu_items.price per row — Menu, POS and every stock screen read this one price.</p>
      </div>
    </Modal>
  )
}
