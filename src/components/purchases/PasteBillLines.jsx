import React, { useState, useMemo, useEffect } from 'react'
import { CheckCircle, AlertTriangle, XCircle, ArrowLeft } from 'lucide-react'
import { Modal } from '../Modal'
import { Button } from '../shared/Button'
import { useToast } from '../Toast'

// PASTE BILL LINES — bulk line entry for a supplier bill. Paste rows from
// Excel ("Name ⇥ Qty ⇥ Rate ⇥ [Total] ⇥ [Tax%] ⇥ [TP] ⇥ [MRP]"), match each
// name against the item catalog, fix qty/rate inline, then Apply appends
// everything to the draft's `lines`. Nothing is posted — the normal
// Save/Post path still owns persistence + stock.
// Unmatched names become CUSTOM lines (no inventory_item_id → N/A pill),
// same as typing a free-text name into the composer.

const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ')
const dn = (i) => (i?.display_name || '').trim() || (i?.name || '')
const num = (s) => {
  const n = Number(String(s ?? '').replace(/[₹\s]/g, '').replace(/,/g, ''))
  return Number.isFinite(n) ? n : null
}

// Split one pasted line into cells. Excel pastes are TSV; if no tab is
// present fall back to right-splitting commas so names containing commas
// survive ("Rum, Old Monk  12  450").
function splitLine(line, minCols) {
  if (line.includes('\t')) return line.split('\t').map(c => c.trim())
  const cells = [line.trim()]
  while (cells.length < minCols) {
    const last = cells.pop()
    const idx = last.lastIndexOf(',')
    if (idx === -1) { cells.push(last); break }
    cells.push(last.slice(0, idx).trim(), last.slice(idx + 1).trim())
  }
  if (cells.length === 1 && cells[0].includes(',')) {
    const parts = cells.pop().split(',').map(c => c.trim())
    while (parts.length > 1 && (num(parts[parts.length - 1]) !== null || parts[parts.length - 1] === '')) {
      cells.unshift(parts.pop())
    }
    cells.unshift(parts.join(', '))
  }
  return cells
}

// Columns: name | qty | rate | [total] | [tax%] | [tp] | [mrp]
function parsePaste(text) {
  const rows = []
  for (const line of String(text || '').split(/\r?\n/)) {
    if (!line.trim()) continue
    const cells = splitLine(line, 3)
    const name = cells[0]
    const qty = num(cells[1])
    // Header row: name cell non-empty but qty cell is pure text.
    if (qty === null && rows.length === 0 && cells[1] != null && cells[1] !== '') continue
    const total = num(cells[3])
    let rate = num(cells[2])
    let warn = null
    // Rate blank but a total was pasted — derive rate = total / qty.
    if (rate == null && total != null && qty != null && qty > 0) rate = +(total / qty).toFixed(2)
    // Both given — sanity check qty·rate against the pasted total.
    else if (rate != null && total != null && qty != null
      && Math.abs(qty * rate - total) > Math.max(0.5, total * 0.02)) {
      warn = `qty×rate ${Math.round(qty * rate)} ≠ pasted total ${total} — rate kept`
    }
    rows.push({
      name, qty, rate,
      tax: num(cells[4]) ?? 0,
      tp: cells[5] || '',
      mrp: num(cells[6]),
      warn,
    })
  }
  return rows
}

export function PasteBillLines({ isOpen, onClose, items = [], currency = '₹', onApply }) {
  const toast = useToast()
  const [step, setStep] = useState('input') // input | preview
  const [pasteText, setPasteText] = useState('')
  const [rows, setRows] = useState([])

  useEffect(() => {
    if (!isOpen) return
    setStep('input'); setPasteText(''); setRows([])
  }, [isOpen])

  const resolveRows = (rawRows) => {
    const seen = new Map()
    return rawRows.map((r, idx) => {
      const t = norm(r.name)
      const exact = items.find(i => norm(i.name) === t || norm(i.display_name) === t) || null
      const candidates = exact ? [exact] : items.filter(i => {
        const n = `${norm(i.name)} ${norm(i.display_name)}`
        return t.length >= 4 && (n.includes(t) || t.includes(norm(i.name)) || t.includes(norm(i.display_name)))
      })
      const status = !t || !(r.qty > 0) || r.rate == null || r.rate < 0 ? 'invalid'
        : exact ? 'matched'
        : candidates.length > 0 ? 'ambiguous'
        : 'custom'
      const row = {
        idx, ...r, status, item: exact, candidates,
        skip: status === 'invalid',
      }
      seen.set(t, idx)
      return row
    }).map(row => seen.get(norm(row.name)) !== row.idx ? { ...row, duplicate: true, skip: true } : row)
  }

  const handleParse = () => {
    const raw = parsePaste(pasteText)
    if (!raw.length) { toast.error('No rows parsed — check the format'); return }
    setRows(resolveRows(raw))
    setStep('preview')
  }

  const setRow = (idx, patch) => setRows(prev => prev.map(r => r.idx === idx ? { ...r, ...patch } : r))
  const pickItem = (idx, itemId) => {
    const item = items.find(i => i.id === Number(itemId)) || null
    setRow(idx, item
      ? { item, status: 'matched', skip: false }
      : { item: null, status: 'custom', skip: false })
  }

  const applyRows = useMemo(() => rows.filter(r =>
    !r.skip && !r.duplicate && norm(r.name) && Number(r.qty) > 0 && Number.isFinite(Number(r.rate)) && Number(r.rate) >= 0
  ), [rows])

  const stats = useMemo(() => ({
    matched: applyRows.filter(r => r.item).length,
    custom: applyRows.filter(r => !r.item).length,
    needPick: rows.filter(r => r.status === 'ambiguous' && !r.item && !r.skip).length,
    invalid: rows.filter(r => r.status === 'invalid').length,
    dupes: rows.filter(r => r.duplicate).length,
    warns: applyRows.filter(r => r.warn).length,
  }), [rows, applyRows])

  const handleApply = () => {
    if (!applyRows.length) return
    onApply(applyRows.map(r => ({
      item: r.item || null,
      item_name: r.item ? dn(r.item) : String(r.name).trim(),
      quantity: Number(r.qty),
      rate: Number(r.rate),
      tax_percent: Number(r.tax) || 0,
      tp_no: String(r.tp || '').trim(),
      mrp: r.mrp,
    })))
    onClose()
  }

  const cell = 'px-2.5 py-1.5 text-xs'
  const th = `${cell} text-left font-semibold text-gray-600`
  const numIn = 'w-full px-1.5 py-1 text-right text-[11px] border border-gray-200 rounded outline-none tabular-nums focus:border-amber-500'

  // Enter → same column, next row (spreadsheet-style register entry).
  // stopPropagation so the wrapping Modal's Enter→next-field doesn't double-advance.
  const enterDown = (e) => {
    if (e.key !== 'Enter') return
    e.preventDefault(); e.stopPropagation()
    const td = e.target.closest('td'); const tr = td?.parentElement
    if (!td || !tr) return
    const col = Array.from(tr.children).indexOf(td)
    let row = tr.nextElementSibling
    while (row) {
      const el = row.children[col]?.querySelector('input,select')
      if (el) { el.focus(); el.select?.(); return }
      row = row.nextElementSibling
    }
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Paste Bill Lines"
      size="3xl"
      footer={step === 'input' ? (
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button icon={CheckCircle} onClick={handleParse}>Preview Lines</Button>
        </>
      ) : (
        <>
          <Button variant="secondary" icon={ArrowLeft} onClick={() => setStep('input')}>Back</Button>
          <Button icon={CheckCircle} onClick={handleApply} disabled={!applyRows.length}>
            Add {applyRows.length} line{applyRows.length !== 1 ? 's' : ''} to bill
          </Button>
        </>
      )}
    >
      {step === 'input' && (
        <div className="space-y-3">
          <textarea
            value={pasteText}
            onChange={e => setPasteText(e.target.value)}
            rows={12}
            autoFocus
            placeholder={'Paste from Excel — one row per line:\nName<TAB>Qty<TAB>Rate<TAB>Total<TAB>Tax%<TAB>TP<TAB>MRP\n\n100 Piper 180ml\t24\t420\t10080\nKingfisher 650ml\t48\t95\t\t\tTP-1234\nChicken Masala\t10\t180'}
            className="w-full px-3 py-2 text-xs font-mono border border-gray-200 rounded-lg outline-none focus:border-amber-500 resize-y"
          />
          <p className="text-[11px] text-gray-500">
            <b>Required:</b> Name · Qty · Rate. <b>Optional:</b> Total (sanity-checked against qty×rate), Tax%, TP, MRP.
            Unmatched names are added as custom lines — nothing posts until you Save/Post the bill.
          </p>
        </div>
      )}

      {step === 'preview' && (
        <div className="space-y-3">
          <div className="flex gap-2 flex-wrap text-[11px] font-bold">
            <span className="px-2 py-1 rounded bg-emerald-100 text-emerald-700">{stats.matched} matched</span>
            {stats.custom > 0 && <span className="px-2 py-1 rounded bg-sky-100 text-sky-700">{stats.custom} custom lines</span>}
            {stats.needPick > 0 && <span className="px-2 py-1 rounded bg-amber-100 text-amber-700">{stats.needPick} ambiguous — pick or custom</span>}
            {stats.invalid > 0 && <span className="px-2 py-1 rounded bg-red-100 text-red-700">{stats.invalid} skipped (bad qty/rate)</span>}
            {stats.dupes > 0 && <span className="px-2 py-1 rounded bg-gray-100 text-gray-600">{stats.dupes} dup (last wins)</span>}
          </div>
          {stats.warns > 0 && (
            <div className="flex items-start gap-2 px-3 py-2 bg-amber-50 border border-amber-200 rounded-lg text-[11px] text-amber-800">
              <AlertTriangle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
              {stats.warns} row(s) where qty×rate doesn't match the pasted total — the <b>rate</b> is kept; check those lines after adding.
            </div>
          )}

          <div className="border border-gray-200 rounded-lg overflow-hidden max-h-[380px] overflow-y-auto">
            <table className="w-full">
              <thead className="bg-gray-50 sticky top-0">
                <tr>
                  <th className={th}>Pasted</th>
                  <th className={th}>Item</th>
                  <th className={`${th} text-right w-20`}>Qty</th>
                  <th className={`${th} text-right w-24`}>Rate</th>
                  <th className={`${th} text-right w-16`}>Tax%</th>
                  <th className={`${th} w-24`}>TP</th>
                  <th className={`${th} text-right w-24`}>Line total</th>
                  <th className={`${th} w-14`}></th>
                </tr>
              </thead>
              <tbody>
                {rows.map(r => (
                  <tr key={r.idx} className={`border-t border-gray-100 ${r.duplicate || r.skip ? 'opacity-40' : ''} ${r.status === 'invalid' && !r.skip ? 'bg-red-50/50' : ''}`}>
                    <td className={`${cell} font-medium text-gray-900 max-w-[160px] truncate`} title={r.warn ? `${r.name} — ${r.warn}` : r.name}>
                      {r.name}
                      {r.warn && <AlertTriangle className="w-3 h-3 text-amber-500 inline ml-1" />}
                    </td>
                    <td className={cell}>
                      {r.item ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold max-w-[200px] truncate">
                          <CheckCircle className="w-3 h-3 flex-shrink-0" /> {dn(r.item)}
                        </span>
                      ) : r.duplicate ? (
                        <span className="text-gray-400">dup</span>
                      ) : (
                        <select
                          value=""
                          onChange={e => e.target.value && pickItem(r.idx, e.target.value)}
                          className={`w-full max-w-[210px] px-1.5 py-1 text-[11px] border rounded outline-none ${
                            r.status === 'ambiguous' ? 'border-amber-300 bg-amber-50' : 'border-sky-200 bg-sky-50/50 text-sky-700'
                          }`}
                        >
                          <option value="">{r.status === 'ambiguous' ? '⚠ pick a match…' : '— custom line —'}</option>
                          {(r.candidates?.length ? r.candidates : items).map(i => (
                            <option key={i.id} value={i.id}>{dn(i)}{i.is_liquor ? ' · bar' : ''}</option>
                          ))}
                        </select>
                      )}
                    </td>
                    <td className={`${cell} text-right`}>
                      <input type="number" min="0" step="any" value={r.qty ?? ''} onKeyDown={enterDown}
                        onChange={e => setRow(r.idx, { qty: num(e.target.value), skip: false })}
                        className={`${numIn} ${!(r.qty > 0) ? 'border-red-300 bg-red-50' : ''}`} />
                    </td>
                    <td className={`${cell} text-right`}>
                      <input type="number" min="0" step="any" value={r.rate ?? ''} onKeyDown={enterDown}
                        onChange={e => setRow(r.idx, { rate: num(e.target.value), skip: false })}
                        className={`${numIn} ${r.rate == null ? 'border-red-300 bg-red-50' : ''}`} />
                    </td>
                    <td className={`${cell} text-right`}>
                      <input type="number" min="0" step="any" value={r.tax ?? 0} onKeyDown={enterDown}
                        onChange={e => setRow(r.idx, { tax: num(e.target.value) ?? 0 })}
                        className={numIn} />
                    </td>
                    <td className={cell}>
                      <input type="text" value={r.tp ?? ''} placeholder="—" onKeyDown={enterDown}
                        onChange={e => setRow(r.idx, { tp: e.target.value })}
                        className="w-full px-1.5 py-1 text-[11px] font-mono border border-gray-200 rounded outline-none focus:border-amber-500" />
                    </td>
                    <td className={`${cell} text-right font-bold tabular-nums`}>
                      {r.qty > 0 && r.rate != null ? `${currency}${(r.qty * r.rate * (1 + (r.tax || 0) / 100)).toFixed(2)}` : '—'}
                    </td>
                    <td className={`${cell} text-center`}>
                      {r.duplicate ? (
                        <XCircle className="w-3.5 h-3.5 text-gray-300 inline" />
                      ) : (
                        <button onClick={() => setRow(r.idx, { skip: !r.skip })}
                          className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${
                            r.skip ? 'bg-gray-100 text-gray-500 border-gray-300' : 'bg-white text-gray-400 border-gray-200 hover:border-gray-400'
                          }`}>
                          {r.skip ? 'skipped' : 'skip'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-[11px] text-gray-500">
            Rows <b>append</b> to the bill — existing lines are untouched. Liquor lines still need a TP (bill TP or per-line);
            the grid's status pills flag anything missing before you post.
          </p>
        </div>
      )}
    </Modal>
  )
}
