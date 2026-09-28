import React, { useState, useMemo, useEffect } from 'react'
import { ClipboardPaste, FileUp, CheckCircle, AlertTriangle, XCircle, ArrowLeft } from 'lucide-react'
import { Modal } from '../Modal'
import { Button } from '../shared/Button'
import { useToast } from '../Toast'
import { useAuthStore } from '../../store/authStore'

// Opening Stock import — paste-from-Excel or xlsx/csv file, one shared
// preview + one bulk commit. SET semantics (absolute), matching
// inventory:setStock / inventory:setStockBulk — counter stock is preserved,
// the remainder lands in store. Movements carry reason='opening_stock';
// non-purchase 'in' is excise-exempt by design, so registers stay clean.

const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ')
const dn = (i) => (i?.display_name || '').trim() || (i?.name || '')

// Split one pasted line into cells. Excel pastes are TSV; if no tab is
// present fall back to right-splitting commas so names containing commas
// survive ("Rum, Old Monk  12").
function splitLine(line, minCols) {
  if (line.includes('\t')) return line.split('\t').map(c => c.trim())
  const cells = [line.trim()]
  while (cells.length < minCols) {
    const last = cells.pop()
    const idx = last.lastIndexOf(',')
    if (idx === -1) { cells.push(last); break }
    cells.push(last.slice(0, idx).trim(), last.slice(idx + 1).trim())
  }
  // More commas than needed? Peel off trailing numeric cells.
  if (cells.length === 1 && cells[0].includes(',')) {
    const rest = cells.pop()
    const parts = rest.split(',').map(c => c.trim())
    while (parts.length > minCols && parts.length > 1) {
      const tail = parts[parts.length - 1]
      if (tail !== '' && !Number.isFinite(Number(tail))) break
      parts.pop()
      cells.unshift(tail)
    }
    cells.push(parts.join(', '))
    cells.reverse()
    // cells now [name, ...nums]
    return cells
  }
  return cells
}

// Parse pasted text into raw rows. Bar: name | full_bottles | open_ml.
// Kitchen: name | qty. Non-numeric qty lines are treated as headers and
// skipped only when the qty column is entirely non-numeric text.
function parsePaste(text, bar) {
  const minCols = bar ? 2 : 2
  const rows = []
  for (const line of String(text || '').split(/\r?\n/)) {
    if (!line.trim()) continue
    const cells = splitLine(line, minCols)
    const name = cells[0]
    const qtyRaw = cells[1]
    const openRaw = bar ? cells[2] : null
    const qty = qtyRaw != null && qtyRaw !== '' ? Number(qtyRaw) : null
    const openMl = openRaw != null && openRaw !== '' ? Number(openRaw) : null
    // Header row: name cell non-empty but qty cell is pure text.
    const qtyIsText = qtyRaw != null && qtyRaw !== '' && !Number.isFinite(Number(qtyRaw))
    if (qtyIsText && rows.length === 0) continue // header
    rows.push({ name, qty: Number.isFinite(qty) ? qty : null, openMl: Number.isFinite(openMl) ? openMl : null })
  }
  return rows
}

export function OpeningStockImport({ isOpen, onClose, scope = 'bar', items = [], onApplied, allowScopeSwitch = false }) {
  const toast = useToast()
  const { user } = useAuthStore()
  const [scopeSel, setScopeSel] = useState(scope)
  const bar = scopeSel === 'bar'

  const [step, setStep] = useState('input') // input | preview | result
  const [tab, setTab] = useState('paste')
  const [pasteText, setPasteText] = useState('')
  const [fileName, setFileName] = useState('')
  const [fileLoading, setFileLoading] = useState(false)
  const [committing, setCommitting] = useState(false)
  const [rows, setRows] = useState([]) // resolved preview rows
  const [result, setResult] = useState(null)

  // Reset whenever the modal opens fresh.
  useEffect(() => {
    if (!isOpen) return
    setScopeSel(scope)
    setStep('input'); setTab('paste'); setPasteText(''); setFileName('')
    setRows([]); setResult(null); setCommitting(false)
  }, [isOpen, scope])

  const scopedItems = useMemo(
    () => items.filter(i => bar ? Number(i.is_liquor) === 1 : !Number(i.is_liquor)),
    [items, bar]
  )

  // name -> {row status} resolution against the scoped item list.
  const resolveRows = (rawRows) => {
    const seenNames = new Map() // norm name -> last row index (last wins)
    return rawRows.map((r, idx) => {
      const t = norm(r.name)
      const exact = scopedItems.find(i => norm(i.name) === t || norm(i.display_name) === t) || null
      const candidates = exact ? [exact] : scopedItems.filter(i => {
        const n = norm(i.name)
        const d = norm(i.display_name)
        return n.includes(t) || t.includes(n) || (d && (d.includes(t) || t.includes(d)))
      })
      const status = !r.qty && r.qty !== 0 ? 'invalid'
        : exact ? 'matched'
        : candidates.length > 0 ? 'ambiguous'
        : 'unmatched'
      const row = {
        idx, raw: r, name: r.name, qty: r.qty, openMl: r.openMl,
        status, item: exact, candidates, skip: status === 'unmatched' || status === 'invalid',
      }
      seenNames.set(t, idx)
      return row
    }).map((row) => {
      // Duplicate input names — last row wins, earlier copies flagged.
      if (seenNames.get(norm(row.name)) !== row.idx) return { ...row, duplicate: true, skip: true }
      return row
    })
  }

  const toPreview = (rawRows) => {
    if (!rawRows.length) { toast.error('No rows parsed — check the format'); return }
    setRows(resolveRows(rawRows))
    setStep('preview')
  }

  const handleParsePaste = () => toPreview(parsePaste(pasteText, bar))

  const handlePickFile = async () => {
    const pick = await window.api.importData.pickFile('spreadsheet')
    if (!pick.success) return
    setFileLoading(true)
    try {
      const res = await window.api.importData.previewOpeningStock(pick.filePath)
      if (!res.success) { toast.error(res.error || 'Parse failed'); return }
      if (!res.rows?.length) { toast.error('No usable rows in that file'); return }
      setFileName(pick.filePath.split(/[\\/]/).pop())
      toPreview(res.rows.map(r => ({ name: r.name, qty: r.qty, openMl: r.open_ml })))
    } catch (e) {
      toast.error(e.message)
    } finally {
      setFileLoading(false)
    }
  }

  const setRow = (idx, patch) => setRows(prev => prev.map(r => r.idx === idx ? { ...r, ...patch } : r))

  const pickItem = (idx, itemId) => {
    const item = scopedItems.find(i => i.id === Number(itemId)) || null
    setRow(idx, item
      ? { item, status: 'matched', skip: false }
      : { item: null, status: 'unmatched', skip: true })
  }

  // Commit payload — last occurrence of each resolved item wins.
  const applyRows = useMemo(() => {
    const active = rows.filter(r => !r.skip && r.item && Number.isFinite(Number(r.qty)) && Number(r.qty) >= 0)
    const lastIdx = new Map()
    active.forEach(r => lastIdx.set(r.item.id, r.idx))
    return active
      .filter(r => lastIdx.get(r.item.id) === r.idx)
      .map(r => {
        const sizeMl = Number(r.item.bottle_size_ml) || 750
        const open = bar ? Math.min(sizeMl, Math.max(0, Number(r.openMl) || 0)) : 0
        return {
          inventory_item_id: r.item.id,
          name: dn(r.item),
          total_stock: Number(r.qty) + (bar ? open / sizeMl : 0),
        }
      })
  }, [rows, bar])

  const stats = useMemo(() => ({
    matched: rows.filter(r => r.item && !r.duplicate).length,
    needPick: rows.filter(r => !r.item && !r.duplicate && r.status !== 'invalid').length,
    invalid: rows.filter(r => r.status === 'invalid').length,
    dupes: rows.filter(r => r.duplicate).length,
    counterWarn: rows.filter(r => r.item && Number(r.item.counter_stock) > 0).length,
  }), [rows])

  const handleCommit = async () => {
    if (!applyRows.length) return
    setCommitting(true)
    try {
      const res = await window.api.inventory.setStockBulk(applyRows, user?.id)
      if (!res.success) { toast.error(res.error || 'Import failed'); return }
      setResult(res)
      setStep('result')
      toast.success(`Opening stock applied to ${res.applied} item${res.applied !== 1 ? 's' : ''}`)
      onApplied?.()
    } catch (e) {
      toast.error(e.message)
    } finally {
      setCommitting(false)
    }
  }

  const cell = 'px-3 py-2 text-xs'
  const th = `${cell} text-left font-semibold text-gray-600`

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={`Opening Stock — ${bar ? 'Bar (Liquor)' : 'Kitchen'}`}
      size="3xl"
      footer={step === 'input' ? (
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          {tab === 'paste' && <Button icon={CheckCircle} onClick={handleParsePaste}>Preview Rows</Button>}
        </>
      ) : step === 'preview' ? (
        <>
          <Button variant="secondary" icon={ArrowLeft} onClick={() => setStep('input')}>Back</Button>
          <Button icon={CheckCircle} onClick={handleCommit} disabled={committing || !applyRows.length}>
            {committing ? 'Applying…' : `Apply to ${applyRows.length} item${applyRows.length !== 1 ? 's' : ''}`}
          </Button>
        </>
      ) : (
        <Button onClick={onClose}>Done</Button>
      )}
    >
      {/* STEP 1 — input */}
      {step === 'input' && (
        <div className="space-y-4">
          {allowScopeSwitch && (
            <div className="flex gap-1.5">
              {[['bar', 'Bar (Liquor)'], ['kitchen', 'Kitchen']].map(([k, label]) => (
                <button key={k} onClick={() => setScopeSel(k)}
                  className={`px-3 py-1.5 text-xs font-bold rounded-lg border transition-colors ${
                    scopeSel === k ? 'bg-violet-600 text-white border-violet-600' : 'bg-white text-gray-600 border-gray-200 hover:border-violet-300'
                  }`}>
                  {label}
                </button>
              ))}
            </div>
          )}
          <div className="flex gap-1.5">
            {[['paste', ClipboardPaste, 'Paste rows'], ['file', FileUp, 'From file']].map(([k, Icon, label]) => (
              <button key={k} onClick={() => setTab(k)}
                className={`px-3 py-1.5 text-xs font-bold rounded-lg border transition-colors flex items-center gap-1.5 ${
                  tab === k ? 'bg-amber-500 text-white border-amber-500' : 'bg-white text-gray-600 border-gray-200 hover:border-amber-300'
                }`}>
                <Icon className="w-3.5 h-3.5" /> {label}
              </button>
            ))}
          </div>

          {tab === 'paste' ? (
            <>
              <textarea
                value={pasteText}
                onChange={e => setPasteText(e.target.value)}
                rows={10}
                placeholder={bar
                  ? 'Paste from Excel — one row per line:\nBrand name<TAB>Full bottles<TAB>Open ml\n\n100 Piper 180ml\t24\t90\nKingfisher 650ml\t48\t'
                  : 'Paste from Excel — one row per line:\nItem name<TAB>Qty\n\nTomatoes\t10\nOil\t5'}
                className="w-full px-3 py-2 text-xs font-mono border border-gray-200 rounded-lg outline-none focus:border-amber-500 resize-y"
              />
              <p className="text-[11px] text-gray-500">
                {bar ? 'Columns: Name | Full bottles | Open-bottle ml (optional).' : 'Columns: Name | Quantity.'}
                {' '}Commas also work. This <b>sets</b> stock to these values — run Zero Stock first for a clean slate.
              </p>
            </>
          ) : (
            <div className="border-2 border-dashed border-gray-200 rounded-xl p-8 text-center">
              <FileUp className="w-8 h-8 text-gray-300 mx-auto mb-2" />
              <div className="text-sm font-semibold text-gray-700">{fileName || 'Choose an .xlsx or .csv file'}</div>
              <div className="text-[11px] text-gray-500 mt-1 mb-3">
                We auto-detect a Name column and a Qty/Closing/Bottles column{bar ? ' (plus an Open-ml column if present)' : ''}.
              </div>
              <Button icon={FileUp} onClick={handlePickFile} disabled={fileLoading}>
                {fileLoading ? 'Parsing…' : 'Choose File & Preview'}
              </Button>
            </div>
          )}
        </div>
      )}

      {/* STEP 2 — preview */}
      {step === 'preview' && (
        <div className="space-y-3">
          <div className="flex gap-2 flex-wrap text-[11px] font-bold">
            <span className="px-2 py-1 rounded bg-emerald-100 text-emerald-700">{stats.matched} matched</span>
            {stats.needPick > 0 && <span className="px-2 py-1 rounded bg-amber-100 text-amber-700">{stats.needPick} need a pick</span>}
            {stats.invalid > 0 && <span className="px-2 py-1 rounded bg-red-100 text-red-700">{stats.invalid} no qty</span>}
            {stats.dupes > 0 && <span className="px-2 py-1 rounded bg-gray-100 text-gray-600">{stats.dupes} dup (last wins)</span>}
          </div>
          {stats.counterWarn > 0 && (
            <div className="flex items-start gap-2 px-3 py-2 bg-amber-50 border border-amber-200 rounded-lg text-[11px] text-amber-800">
              <AlertTriangle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
              {stats.counterWarn} item(s) already hold counter stock — opening stock lands in <b>store</b>; counter is preserved.
            </div>
          )}

          <div className="border border-gray-200 rounded-lg overflow-hidden max-h-[380px] overflow-y-auto">
            <table className="w-full">
              <thead className="bg-gray-50 sticky top-0">
                <tr>
                  <th className={th}>Pasted</th>
                  <th className={th}>Item</th>
                  <th className={`${th} text-right`}>Now</th>
                  <th className={`${th} text-right`}>{bar ? 'Full btl' : 'Qty'}</th>
                  {bar && <th className={`${th} text-right`}>Open ml</th>}
                  <th className={th}></th>
                </tr>
              </thead>
              <tbody>
                {rows.map(r => (
                  <tr key={r.idx} className={`border-t border-gray-100 ${r.duplicate ? 'opacity-40' : ''} ${r.status === 'invalid' ? 'bg-red-50/50' : ''}`}>
                    <td className={`${cell} font-medium text-gray-900 max-w-[180px] truncate`} title={r.name}>{r.name}</td>
                    <td className={cell}>
                      {r.item ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                          <CheckCircle className="w-3 h-3" /> {dn(r.item)}
                        </span>
                      ) : r.duplicate ? (
                        <span className="text-gray-400">dup</span>
                      ) : (
                        <select
                          value=""
                          onChange={e => pickItem(r.idx, e.target.value)}
                          className="w-full max-w-[220px] px-1.5 py-1 text-[11px] border border-amber-300 bg-amber-50 rounded outline-none"
                        >
                          <option value="">{r.status === 'ambiguous' ? 'Pick a match…' : 'No match — pick to map'}</option>
                          {(r.candidates?.length ? r.candidates : scopedItems).map(i => (
                            <option key={i.id} value={i.id}>{dn(i)}</option>
                          ))}
                        </select>
                      )}
                    </td>
                    <td className={`${cell} text-right text-gray-500 tabular-nums`}>
                      {r.item ? Number(r.item.current_stock || 0).toFixed(2) : '—'}
                    </td>
                    <td className={`${cell} text-right`}>
                      <input
                        type="number" min="0" step="1"
                        value={r.qty ?? ''}
                        onChange={e => setRow(r.idx, {
                          qty: e.target.value === '' ? null : Number(e.target.value),
                          status: e.target.value === '' ? 'invalid' : r.status === 'invalid' ? (r.item ? 'matched' : 'unmatched') : r.status,
                          skip: e.target.value === '' ? true : (r.item ? false : r.skip),
                        })}
                        className={`w-16 px-1.5 py-1 text-right text-[11px] border rounded outline-none tabular-nums ${
                          r.qty == null ? 'border-red-300 bg-red-50' : 'border-gray-200 focus:border-amber-500'
                        }`}
                      />
                    </td>
                    {bar && (
                      <td className={`${cell} text-right`}>
                        <input
                          type="number" min="0" step="1"
                          value={r.openMl ?? ''}
                          placeholder="0"
                          onChange={e => setRow(r.idx, { openMl: e.target.value === '' ? null : Number(e.target.value) })}
                          className={`w-16 px-1.5 py-1 text-right text-[11px] border rounded outline-none tabular-nums ${
                            r.item && Number(r.openMl) >= (Number(r.item.bottle_size_ml) || 750)
                              ? 'border-red-300 bg-red-50' : 'border-gray-200 focus:border-amber-500'
                          }`}
                        />
                      </td>
                    )}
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
            Stock is <b>set</b> (not added) per row. Unmatched rows can be mapped with the picker or left skipped.
            Duplicate names: the last row wins.
          </p>
        </div>
      )}

      {/* STEP 3 — result */}
      {step === 'result' && result && (
        <div className="space-y-3">
          <div className="flex gap-2 flex-wrap">
            <span className="px-3 py-2 rounded-lg bg-emerald-100 text-emerald-700 text-sm font-bold">{result.applied} applied</span>
            {result.errors?.length > 0 && (
              <span className="px-3 py-2 rounded-lg bg-red-100 text-red-700 text-sm font-bold">{result.errors.length} failed</span>
            )}
          </div>
          {result.errors?.length > 0 && (
            <div className="border border-red-200 rounded-lg divide-y divide-red-100 max-h-48 overflow-y-auto">
              {result.errors.map((e, i) => (
                <div key={i} className="px-3 py-2 text-xs text-red-700 flex items-center gap-2">
                  <XCircle className="w-3.5 h-3.5 flex-shrink-0" /> {e.name} — {e.error}
                </div>
              ))}
            </div>
          )}
          <p className="text-[11px] text-gray-500">
            Each applied row wrote an <b>opening_stock</b> movement — visible in the item's History. Liquor opening stock is excise-exempt (no TP), so FL-3A receipts are unaffected.
          </p>
        </div>
      )}
    </Modal>
  )
}
