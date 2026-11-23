import React, { useState, useMemo, useEffect } from 'react'
import { ClipboardPaste, FileUp, CheckCircle, AlertTriangle, XCircle, ArrowLeft, LayoutGrid, Camera, Search } from 'lucide-react'
import { Modal } from '../Modal'
import { Button } from '../shared/Button'
import { useToast } from '../Toast'
import { useAuthStore } from '../../store/authStore'
import { useSettingsStore } from '../../store/settingsStore'

// Opening Stock — four entry paths feeding one preview + one bulk commit:
//   Grid   — a live register: category pills + brand rows with separate
//            Bottles / Open-ml / TP / NTP columns; typed counts map
//            straight onto items (no matching needed).
//   Paste  — TSV from Excel; understands flat rows AND FLR matrix blocks
//            (brand | 750 | 375 | 180 … expands into per-size rows).
//   File   — xls/xlsx/csv via the main-process parser (same matrix logic).
//   Photo  — a photo of the paper register → offline OCR → lands in Paste
//            for human verification (handwriting is never trusted blindly).
// SET semantics (absolute): counter stock is preserved, the remainder lands
// in store. Movements carry reason='opening_stock' — excise-exempt by design.

const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ')
const dn = (i) => (i?.display_name || '').trim() || (i?.name || '')

// Bottle-size token → ml. FLR register headers (750/375/180/90/60, beer
// 650/500/330, litre sizes) plus F/P/Q/N shorthand legends.
const SIZE_TOKENS = {
  '2l': 2000, '1.5l': 1500, '1l': 1000,
  f: 750, full: 750, p: 375, half: 375, pauwa: 375,
  q: 180, quarter: 180, n: 90, nip: 90, nips: 90,
}
function sizeTokenMl(cell) {
  const s = String(cell ?? '').trim().toLowerCase()
  if (!s) return null
  if (SIZE_TOKENS[s] != null) return SIZE_TOKENS[s]
  const m = s.match(/^(\d{2,4})\s*ml$/)
  if (m && Number(m[1]) >= 60 && Number(m[1]) <= 2000) return Number(m[1])
  const l = s.match(/^(\d+(?:\.\d+)?)\s*l$/)
  if (l) return Math.round(Number(l[1]) * 1000)
  const bare = s.match(/^\d{2,4}$/)
  if (bare && Number(s) >= 60 && Number(s) <= 2000) return Number(s)
  return null
}

// Trailing size inside a pasted name — "Royal Stag 750ml", "RS 180".
function trailingSizeMl(name) {
  const m = String(name || '').match(/(\d{2,4})\s*ml?$/i) || String(name || '').match(/\s(\d{2,4})$/)
  if (!m) return null
  const n = Number(m[1])
  return n >= 60 && n <= 2000 ? n : null
}

// Enter → the same column of the next row that has an input/select
// (spreadsheet-style). stopPropagation so the parent Modal's generic
// Enter→next-field handler doesn't double-advance past this.
function enterDown(e) {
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

// Brand grouping — strips sizes/parens/shorthand so "Royal Stag 750" and
// "Royal Stag (180ml)" land under the same brand.
function brandKey(name) {
  return norm(name)
    .replace(/[()[\]]/g, ' ')
    .replace(/\d{2,4}\s*ml\b/g, ' ')
    .replace(/\b(f|q|p|n|nip|nips|half|quarter|full|ml)\b/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

// Split one pasted line into cells. Excel pastes are TSV; otherwise fall
// back to right-splitting commas so names containing commas survive.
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
    return cells
  }
  return cells
}

// Pasted-text parser. Two shapes:
//   flat   — Name | Full bottles | Open ml   (bar)  /  Name | Qty (kitchen)
//   matrix — a header line with ≥2 size columns (750 375 180 … / F Q N)
//            expands each brand line into one row per non-empty size cell.
//            Size columns stop at a RECEIPT/SALES/CLOSING header cell.
function parsePaste(text, bar) {
  const lines = String(text || '').split(/\r?\n/).filter(l => l.trim())
  const rows = []
  let sizeCols = null // [{cellIdx, ml}]
  const splitCells = (line) => line.includes('\t')
    ? line.split('\t').map(c => c.trim())
    : line.split(/\s{2,}|,/).map(c => c.trim()) // registers align by spaces/commas

  for (const line of lines) {
    const rawCells = splitCells(line)
    // matrix header?
    const tokens = rawCells.map((c, j) => (j === 0 ? null : sizeTokenMl(c)))
    if (tokens.filter(Boolean).length >= 2) {
      const stop = rawCells.findIndex((c, j) => j > 0 && !sizeTokenMl(c) && /receipt|sales|closing|issue/i.test(c))
      sizeCols = tokens
        .map((ml, j) => (ml && (stop < 0 || j < stop) ? { cellIdx: j, ml } : null))
        .filter(Boolean)
      continue
    }
    if (sizeCols) {
      const name = rawCells.find((c, j) => {
        const s = String(c ?? '').trim()
        return j <= sizeCols[0].cellIdx && s && !Number.isFinite(Number(s)) && !sizeTokenMl(s)
      })?.trim() || ''
      if (!name || /^total/i.test(name)) continue
      for (const sc of sizeCols) {
        const v = rawCells[sc.cellIdx]
        const qty = v != null && v !== '' ? Number(v) : null
        if (qty === null || !Number.isFinite(qty) || qty < 0) continue
        rows.push({ name, qty, openMl: null, sizeMl: sc.ml })
      }
      continue
    }
    // flat line
    const cells = splitLine(line, 2)
    const name = cells[0]
    const qtyRaw = cells[1]
    const openRaw = bar ? cells[2] : null
    const qty = qtyRaw != null && qtyRaw !== '' ? Number(qtyRaw) : null
    const openMl = openRaw != null && openRaw !== '' ? Number(openRaw) : null
    const qtyIsText = qtyRaw != null && qtyRaw !== '' && !Number.isFinite(Number(qtyRaw))
    if (qtyIsText && rows.length === 0) continue // header
    rows.push({ name, qty: Number.isFinite(qty) ? qty : null, openMl: Number.isFinite(openMl) ? openMl : null })
  }
  return rows
}

export function OpeningStockImport({ isOpen, onClose, scope = 'bar', items = [], onApplied, allowScopeSwitch = false }) {
  const toast = useToast()
  const { user } = useAuthStore()
  const hideNonTp = useSettingsStore(s => s.getSetting('hide_non_tp')) === 'true'
  const [scopeSel, setScopeSel] = useState(scope)
  const bar = scopeSel === 'bar'
  // TP/NTP classification — only meaningful for bar items when the split
  // is exposed. 'tp' = excise-tracked opening stock (default, historic
  // behavior); 'ntp' = direct stock with no TP trail.
  const [poolSel, setPoolSel] = useState('tp')
  // Where the seeded count lands. Bar defaults to the counter — that's
  // where the bar actually pours from, and the daily register's counter
  // book opens the next day at this count. Kitchen has no counter.
  const [placeSel, setPlaceSel] = useState('counter')

  const [step, setStep] = useState('input') // input | preview | result
  const [tab, setTab] = useState('grid')   // grid | paste | file | photo
  const [gridVals, setGridVals] = useState({}) // {itemId: {b:'4'|'2c+3', o:'350', t:'', n:''}}
  const [gridCat, setGridCat] = useState('all')
  const [gridQ, setGridQ] = useState('')
  const [pasteText, setPasteText] = useState('')
  const [fileName, setFileName] = useState('')
  const [fileLoading, setFileLoading] = useState(false)
  const [photo, setPhoto] = useState(null) // {path, dataUrl}
  const [ocrText, setOcrText] = useState('')
  const [ocrLoading, setOcrLoading] = useState(false)
  const [committing, setCommitting] = useState(false)
  const [rows, setRows] = useState([]) // resolved preview rows
  const [result, setResult] = useState(null)

  // Reset whenever the modal opens fresh.
  useEffect(() => {
    if (!isOpen) return
    setScopeSel(scope)
    setStep('input'); setTab('grid'); setGridVals({}); setGridQ(''); setGridCat('all')
    setPasteText(''); setFileName(''); setPhoto(null); setOcrText('')
    setRows([]); setResult(null); setCommitting(false); setOcrLoading(false)
    setPoolSel('tp')
    setPlaceSel('counter')
  }, [isOpen, scope])

  // Brand shells are display-only and can never hold stock — opening
  // quantities are entered per sub-brand SKU, never on the shell.
  const scopedItems = useMemo(
    () => items.filter(i => !Number(i.is_parent_brand) && (bar ? Number(i.is_liquor) === 1 : !Number(i.is_liquor))),
    [items, bar]
  )

  // Register grid — brand groups with each item's bottle-size cell.
  const gridGroups = useMemo(() => {
    const map = new Map()
    for (const it of scopedItems) {
      const key = brandKey(dn(it)) || norm(dn(it)) || 'items'
      if (!map.has(key)) map.set(key, [])
      map.get(key).push(it)
    }
    return [...map.entries()]
      .map(([brand, list]) => ({
        brand,
        items: [...list].sort((a, b) => (Number(b.bottle_size_ml) || 0) - (Number(a.bottle_size_ml) || 0)),
      }))
      .sort((a, b) => a.brand.localeCompare(b.brand))
  }, [scopedItems])

  // Category pills derived from the loaded items — only the categories
  // this client actually uses (same source as the Bar Stock filter pills),
  // never the generic excise suggestion names or the categories table.
  const catCounts = useMemo(() => {
    const m = new Map()
    for (const i of scopedItems) { const c = i.category || 'General'; m.set(c, (m.get(c) || 0) + 1) }
    return m
  }, [scopedItems])
  const catList = useMemo(() => [...catCounts.keys()].sort((a, b) =>
    (a === 'General') - (b === 'General') || catCounts.get(b) - catCounts.get(a) || a.localeCompare(b)), [catCounts])

  const filteredGroups = useMemo(() => {
    const q = norm(gridQ)
    return gridGroups
      .map(g => ({
        ...g,
        items: g.items.filter(i =>
          (gridCat === 'all' || (i.category || 'General') === gridCat) &&
          (!q || norm(dn(i)).includes(q) || g.brand.includes(q) ||
            norm(i.category).includes(q) || String(i.scm_item_code || '').toLowerCase().includes(q))),
      }))
      .filter(g => g.items.length)
  }, [gridGroups, gridQ, gridCat])

  const gridFilled = useMemo(() => Object.values(gridVals).filter(v =>
    String(v?.b ?? v ?? '').trim() !== '' || String(v?.o || '').trim() !== '').length, [gridVals])

  // name → row status. Grid rows arrive pre-matched (_item); pasted/file rows
  // resolve exact → candidates → size-aware narrowing (a 750ml hint prefers the
  // 750ml variant), then ambiguous/unmatched fall to the manual picker.
  const resolveRows = (rawRows) => {
    const seenKeys = new Map() // norm name + size → last row idx (last wins)
    return rawRows.map((r, idx) => {
      const t = norm(r.name)
      const sizeMl = r.sizeMl || trailingSizeMl(r.name)
      let item = r._item || scopedItems.find(i => norm(i.name) === t || norm(i.display_name) === t) || null
      let candidates = item ? [item] : scopedItems.filter(i => {
        const n = norm(i.name)
        const d = norm(i.display_name)
        const base = brandKey(t)
        return n.includes(t) || t.includes(n) || (d && (d.includes(t) || t.includes(d))) || (base && (n.includes(base) || d.includes(base)))
      })
      // size-aware: same bottle_size_ml candidates win; exactly one → auto-match
      if (!item && sizeMl && candidates.length) {
        const sameSize = candidates.filter(i => Number(i.bottle_size_ml) === sizeMl)
        if (sameSize.length === 1) item = sameSize[0]
        else if (sameSize.length > 1) candidates = sameSize
      }
      const status = !r.qty && r.qty !== 0 ? 'invalid'
        : item ? 'matched'
        : candidates.length > 0 ? 'ambiguous'
        : 'unmatched'
      const showName = sizeMl && !/\bml\b/i.test(String(r.name)) ? `${r.name} · ${sizeMl}ml` : r.name
      const row = {
        idx, raw: r, name: showName, qty: r.qty, openMl: r.openMl, sizeMl,
        // TP/NTP split — grid-typed values win; otherwise bottles default
        // all-TP. Open ml always rides NTP at commit (client rule).
        tp: r.tp != null ? Math.max(0, Number(r.tp) || 0) : Math.max(0, Number(r.qty) || 0),
        ntp: r.ntp != null ? Math.max(0, Number(r.ntp) || 0) : 0,
        status, item, candidates, skip: status === 'unmatched' || status === 'invalid',
      }
      seenKeys.set(t + '|' + (sizeMl || ''), idx)
      return row
    }).map((row) => {
      const k = norm(row.raw.name) + '|' + (row.sizeMl || '')
      if (seenKeys.get(k) !== row.idx) return { ...row, duplicate: true, skip: true }
      return row
    }).sort((a, b) => {
      const ga = brandKey(a.item ? dn(a.item) : a.raw.name) || norm(a.raw.name)
      const gb = brandKey(b.item ? dn(b.item) : b.raw.name) || norm(b.raw.name)
      return ga.localeCompare(gb) || (Number(b.sizeMl) || 0) - (Number(a.sizeMl) || 0) || a.idx - b.idx
    })
  }

  const toPreview = (rawRows) => {
    if (!rawRows.length) { toast.error('No rows parsed — check the format'); return }
    setRows(resolveRows(rawRows))
    setStep('preview')
  }

  const handleParsePaste = () => toPreview(parsePaste(pasteText, bar))

  // Kitchen qty cell — plain number or "2c"/"2c+3" case form.
  // 'c' resolves via the item's case_size (fallback: pack conversion_qty).
  const parseGridCell = (v, it) => {
    const s = String(v || '').trim().toLowerCase()
    const cs = Number(it.case_size) || Number(it.conversion_qty) || 0
    const m = s.match(/^(?:(\d+(?:\.\d+)?)\s*c\s*)?(?:\+\s*(\d+(?:\.\d+)?))?(?:\s*\+\s*(\d+(?:\.\d+)?))?$|^(\d+(?:\.\d+)?)(?:\s*\+\s*(\d+(?:\.\d+)?))?$/)
    if (!m || !s) return null
    if (m[1] !== undefined || m[2] !== undefined || m[3] !== undefined) {
      // case form: "2c", "2c+3", "2c+3+350" (ml tail ignored for kitchen)
      if (m[1] === undefined) return null
      if (cs <= 0) return { err: 'no_case_size' }
      return { qty: Number(m[1]) * cs + (m[2] ? Number(m[2]) : 0), openMl: m[3] ? Number(m[3]) : null }
    }
    // plain form: "4" or "4+350"
    return { qty: Number(m[4]), openMl: m[5] ? Number(m[5]) : null }
  }

  // Bar Bottles cell — "4" full bottles | "2c" cases | "2c+3" cases +
  // loose bottles. Open ml lives in its own column now; a legacy "4+350"
  // typed here is auto-split into the Open-ml box by updGrid.
  const parseBottleCell = (v, it) => {
    const s = String(v || '').trim().toLowerCase()
    if (!s) return null
    const cs = Number(it.case_size) || Number(it.conversion_qty) || 0
    const m = s.match(/^(?:(\d+(?:\.\d+)?)\s*c\s*)?(?:\+\s*(\d+(?:\.\d+)?))?$|^(\d+(?:\.\d+)?)$/)
    if (!m) return { err: true }
    if (m[1] !== undefined) {
      if (cs <= 0) return { err: 'no_case_size' }
      return { qty: Number(m[1]) * cs + (m[2] ? Number(m[2]) : 0) }
    }
    if (m[3] !== undefined) return { qty: Number(m[3]) }
    return { err: true }
  }

  // Grid writer with TP/NTP auto-complement — the two boxes always sum
  // back to the bottle count once the count parses (same rule as the
  // preview's split boxes). Legacy grammar is preserved: "4+350" typed
  // in Bottles moves the tail into the Open-ml box; "2c+3+350" keeps
  // the case part and moves the last segment into Open ml.
  const updGrid = (it, field, val) => setGridVals(prev => {
    const cur = { ...(prev[it.id] || {}) }
    cur[field] = val
    if (field === 'b') {
      const parts = String(val).split('+').map(x => x.trim())
      const hasC = /c/i.test(val)
      if (parts.length === 2 && !hasC && /^\d+$/.test(parts[1])) { cur.b = parts[0]; cur.o = parts[1] }
      else if (parts.length >= 3 && /^\d+$/.test(parts[parts.length - 1])) { cur.b = parts.slice(0, -1).join('+'); cur.o = parts[parts.length - 1] }
    }
    const p = parseBottleCell(cur.b, it)
    const q = p && !p.err ? Math.max(0, p.qty) : null
    const num = s => (String(s ?? '').trim() === '' ? null : Math.max(0, Number(s) || 0))
    if (q != null) {
      if (field === 'b') {
        // Bottle count changed — preserve whichever pool side was typed
        // (NTP first, then TP), the other side takes the rest; untouched
        // rows default to all-TP.
        const n = num(cur.n), t = num(cur.t)
        if (n != null) { const nc = Math.min(n, q); cur.n = String(nc); cur.t = String(q - nc) }
        else if (t != null) { const tc = Math.min(t, q); cur.t = String(tc); cur.n = String(q - tc) }
        else { cur.t = String(q); cur.n = '0' }
      } else if (field === 't') {
        const t = num(cur.t); if (t != null) { const tc = Math.min(t, q); cur.t = String(tc); cur.n = String(q - tc) }
      } else if (field === 'n') {
        const n = num(cur.n); if (n != null) { const nc = Math.min(n, q); cur.n = String(nc); cur.t = String(q - nc) }
      }
    }
    return { ...prev, [it.id]: cur }
  })

  const handleGridPreview = () => {
    const raw = []
    for (const g of gridGroups) for (const it of g.items) {
      const gv = gridVals[it.id] || {}
      if (bar) {
        const bStr = String(gv.b || '').trim()
        const oStr = String(gv.o || '').trim()
        if (!bStr && !oStr) continue
        const p = parseBottleCell(bStr, it)
        const openMl = oStr === '' ? null : Number(oStr)
        if ((bStr && (!p || p.err)) || (oStr !== '' && !Number.isFinite(openMl))) {
          raw.push({ name: dn(it), qty: null, openMl: null, _item: it, sizeMl: Number(it.bottle_size_ml) || null })
          continue
        }
        const qty = p ? p.qty : 0
        // Typed TP/NTP wins; one-sided entry complements to the bottle
        // count; untouched rows default to all-TP.
        const t = String(gv.t ?? '').trim(), n = String(gv.n ?? '').trim()
        let tp = null, ntp = null
        if (t !== '') { tp = Math.min(qty, Math.max(0, Number(t) || 0)); ntp = qty - tp }
        else if (n !== '') { ntp = Math.min(qty, Math.max(0, Number(n) || 0)); tp = qty - ntp }
        raw.push({ name: dn(it), qty, openMl: Number.isFinite(openMl) ? openMl : null, tp, ntp, _item: it, sizeMl: Number(it.bottle_size_ml) || null })
      } else {
        const v = String(gv.b ?? gv ?? '').trim()
        if (!v) continue
        const p = parseGridCell(v, it)
        if (!p || p.err) { raw.push({ name: dn(it), qty: null, openMl: null, _item: it, sizeMl: Number(it.bottle_size_ml) || null }); continue }
        raw.push({ name: dn(it), qty: p.qty, openMl: null, _item: it, sizeMl: Number(it.bottle_size_ml) || null })
      }
    }
    if (!raw.length) { toast.error(bar ? 'Enter counts — Bottles (4 or 2c+3), Open ml, or TP/NTP' : 'Enter at least one quantity'); return }
    toPreview(raw)
  }

  const handlePickFile = async () => {
    const pick = await window.api.importData.pickFile('spreadsheet')
    if (!pick.success) return
    setFileLoading(true)
    try {
      const res = await window.api.importData.previewOpeningStock(pick.filePath)
      if (!res.success) { toast.error(res.error || 'Parse failed'); return }
      if (!res.rows?.length) { toast.error('No usable rows in that file'); return }
      setFileName(pick.filePath.split(/[\\/]/).pop())
      toPreview(res.rows.map(r => ({ name: r.name, qty: r.qty, openMl: r.open_ml, sizeMl: r.size_ml || null })))
    } catch (e) {
      toast.error(e.message)
    } finally {
      setFileLoading(false)
    }
  }

  const handlePickPhoto = async () => {
    const pick = await window.api.importData.pickFile('photo')
    if (!pick.success) return
    setOcrLoading(true)
    setPhoto(null); setOcrText('')
    try {
      const res = await window.api.importData.ocrImage(pick.filePath)
      if (!res.success) { toast.error(res.error || 'OCR failed — use Paste or Grid instead'); return }
      setPhoto({ path: pick.filePath, dataUrl: res.dataUrl })
      setOcrText(res.text || '')
      if (!res.text?.trim()) toast.error('No text read — try a clearer photo')
    } catch (e) {
      toast.error(e.message)
    } finally {
      setOcrLoading(false)
    }
  }

  const sendOcrToPaste = () => {
    setPasteText(ocrText)
    setTab('paste')
    toast.success('Text moved to Paste — check the rows, then Preview')
  }

  const setRow = (idx, patch) => setRows(prev => prev.map(r => r.idx === idx ? { ...r, ...patch } : r))

  // TP/NTP complement — the two boxes always sum back to the full-bottle
  // count; open ml is extra and lands in NTP (client rule).
  const setSplit = (idx, field, val) => setRows(prev => prev.map(r => {
    if (r.idx !== idx) return r
    const q = Math.max(0, Number(r.qty) || 0)
    let v = val === '' ? 0 : Math.min(q, Math.max(0, Number(val) || 0))
    return field === 'tp' ? { ...r, tp: v, ntp: q - v } : { ...r, ntp: v, tp: q - v }
  }))

  // Global toggle = preset that stamps the split onto every row at once.
  const setAllPools = (mode) => {
    setPoolSel(mode)
    setRows(prev => prev.map(r => {
      const q = Math.max(0, Number(r.qty) || 0)
      return mode === 'ntp' ? { ...r, tp: 0, ntp: q } : { ...r, tp: q, ntp: 0 }
    }))
  }

  const pickItem = (idx, itemId) => {
    const item = scopedItems.find(i => i.id === Number(itemId)) || null
    setRow(idx, item
      ? { item, status: 'matched', skip: false }
      : { item: null, status: 'unmatched', skip: true })
  }

  // Pool picker shows only for bar scope when the TP/NTP split is exposed.
  // Must sit above applyRows — the memo lists it in its dependency array.
  const showPoolPick = bar && !hideNonTp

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
        const full = Math.max(0, Number(r.qty) || 0)
        // Split pools — TP box vs NTP box, auto-complementing. The open-
        // bottle remainder always joins the NTP portion (client rule).
        const tpB = showPoolPick ? Math.min(full, Math.max(0, Number(r.tp) || 0)) : full
        const ntpB = showPoolPick ? Math.max(0, full - tpB) : 0
        return {
          inventory_item_id: r.item.id,
          name: dn(r.item),
          total_stock: full + (bar ? open / sizeMl : 0),
          tp_qty: showPoolPick ? tpB : undefined,
          ntp_qty: showPoolPick ? ntpB + (bar ? open / sizeMl : 0) : undefined,
          // Counter vs godown placement — bar seeds pour from the counter;
          // kitchen always lands in store (no counter on that side).
          place: bar ? placeSel : 'store',
        }
      })
  }, [rows, bar, poolSel, showPoolPick, placeSel])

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
  const tabs = [
    ['grid', LayoutGrid, 'Grid'],
    ['paste', ClipboardPaste, 'Paste'],
    ['file', FileUp, 'File'],
    ['photo', Camera, 'Photo'],
  ]

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={`Opening Stock — ${bar ? 'Bar (Liquor)' : 'Kitchen'}`}
      size="5xl"
      footer={step === 'input' ? (
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          {tab === 'grid' && (
            <Button icon={CheckCircle} onClick={handleGridPreview} disabled={!gridFilled}>
              Review & Apply{gridFilled ? ` (${gridFilled})` : ''}
            </Button>
          )}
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
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex gap-1.5">
              {tabs.map(([k, Icon, label]) => (
                <button key={k} onClick={() => setTab(k)}
                  className={`px-3 py-1.5 text-xs font-bold rounded-lg border transition-colors flex items-center gap-1.5 ${
                    tab === k ? 'bg-violet-600 text-white border-violet-600' : 'bg-white text-gray-600 border-gray-200 hover:border-violet-300'
                  }`}>
                  <Icon className="w-3.5 h-3.5" /> {label}
                </button>
              ))}
            </div>
            {allowScopeSwitch && (
              <div className="flex gap-1.5">
                {[['bar', 'Bar (Liquor)'], ['kitchen', 'Kitchen']].map(([k, label]) => (
                  <button key={k} onClick={() => { setScopeSel(k); setGridCat('all') }}
                    className={`px-3 py-1.5 text-xs font-bold rounded-lg border transition-colors ${
                      scopeSel === k ? 'bg-amber-500 text-white border-amber-500' : 'bg-white text-gray-600 border-gray-200 hover:border-amber-300'
                    }`}>
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* GRID — the live register */}
          {tab === 'grid' && (
            <div className="space-y-3">
              <div className="flex items-center gap-3">
                <div className="relative flex-1 max-w-xs">
                  <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    value={gridQ}
                    onChange={e => setGridQ(e.target.value)}
                    placeholder="Search brand, category, SCM…"
                    className="w-full pl-8 pr-3 py-1.5 text-xs border border-gray-200 rounded-lg outline-none focus:border-violet-500"
                  />
                </div>
                <p className="text-[11px] text-gray-500">
                  {bar ? <>Type <b>4</b> or <b>2c</b> / <b>2c+3</b> in Bottles · <b>Open ml</b> in its own column{showPoolPick ? <> · <b>TP/NTP</b> optional — blank = all TP</> : ''} · <b>4+350</b> still splits itself.{/* eslint-disable-line */}</> : 'Enter a quantity per row.'} Blank = untouched.
                </p>
              </div>

              {/* Category pills — the client's real categories only,
                  derived from the loaded items (same as Bar Stock). */}
              {catList.length > 1 && (
                <div className="flex gap-1.5 flex-wrap">
                  <button onClick={() => setGridCat('all')}
                    className={`px-3 py-1 text-[11px] font-bold rounded-full border transition-colors ${
                      gridCat === 'all' ? 'bg-violet-600 text-white border-violet-600' : 'bg-white text-gray-600 border-gray-300 hover:border-violet-300 hover:text-violet-700'
                    }`}>
                    All <span className="opacity-60">· {scopedItems.length}</span>
                  </button>
                  {catList.map(c => (
                    <button key={c} onClick={() => setGridCat(gridCat === c ? 'all' : c)}
                      className={`px-3 py-1 text-[11px] font-bold rounded-full border transition-colors ${
                        gridCat === c ? 'bg-violet-600 text-white border-violet-600' : 'bg-white text-gray-600 border-gray-300 hover:border-violet-300 hover:text-violet-700'
                      }`}>
                      {c} <span className="opacity-60">· {catCounts.get(c)}</span>
                    </button>
                  ))}
                </div>
              )}

              <div className="border border-gray-200 rounded-lg overflow-hidden max-h-[420px] overflow-y-auto">
                <table className="w-full">
                  <thead className="bg-gray-50 sticky top-0 z-10">
                    <tr>
                      <th className="px-3 py-1.5 text-left text-[10px] font-bold text-gray-500 uppercase tracking-wide">Item</th>
                      <th className="px-3 py-1.5 text-left text-[10px] font-bold text-gray-500 uppercase tracking-wide w-28">Size</th>
                      <th className="px-3 py-1.5 text-right text-[10px] font-bold text-gray-500 uppercase tracking-wide w-14">Now</th>
                      <th className="px-3 py-1.5 text-right text-[10px] font-bold text-gray-500 uppercase tracking-wide w-24">{bar ? 'Bottles' : 'Qty'}</th>
                      {bar && <th className="px-3 py-1.5 text-right text-[10px] font-bold text-gray-500 uppercase tracking-wide w-20">Open ml</th>}
                      {bar && showPoolPick && (
                        <>
                          <th className="px-3 py-1.5 text-right text-[10px] font-bold text-indigo-500 uppercase tracking-wide w-16" title="Excise-tracked bottles">TP</th>
                          <th className="px-3 py-1.5 text-right text-[10px] font-bold text-rose-500 uppercase tracking-wide w-16" title="Direct (non-TP) bottles">NTP</th>
                        </>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {filteredGroups.map(g => (
                      <React.Fragment key={g.brand}>
                        <tr className="bg-violet-50/70">
                          <td colSpan={bar ? (showPoolPick ? 7 : 5) : 4} className="px-3 py-1.5 text-[11px] font-extrabold text-violet-800 uppercase tracking-wide">
                            {g.brand}
                          </td>
                        </tr>
                        {g.items.map(it => {
                          const gv = gridVals[it.id] || {}
                          const bStr = bar ? String(gv.b || '') : String(gv.b ?? gv ?? '')
                          const parsed = bStr.trim() === '' ? { qty: 0 } : (bar ? parseBottleCell(bStr, it) : parseGridCell(bStr, it))
                          const bad = bStr.trim() !== '' && (!parsed || !!parsed.err)
                          const oStr = String(gv.o || '')
                          const sizeMl = Number(it.bottle_size_ml) || 750
                          const oBad = bar && ((oStr.trim() !== '' && !Number.isFinite(Number(oStr))) || Number(oStr) >= sizeMl)
                          return (
                            <tr key={it.id} className="border-t border-gray-100 hover:bg-gray-50/60">
                              <td className={`${cell} font-medium text-gray-900`}>{dn(it)}</td>
                              <td className={`${cell}`}>
                                <span className="inline-block px-1.5 py-0.5 rounded bg-gray-100 text-gray-600 text-[11px] font-bold">
                                  {bar && Number(it.bottle_size_ml) ? `${it.bottle_size_ml}ml` : (it.unit || 'qty')}
                                </span>
                                {(Number(it.case_size) || Number(it.conversion_qty)) > 0 && (
                                  <span className="ml-1 inline-block px-1.5 py-0.5 rounded bg-violet-50 text-violet-600 text-[11px] font-bold" title={it.purchase_unit || 'case'}>
                                    c={Number(it.case_size) || Number(it.conversion_qty)}
                                  </span>
                                )}
                              </td>
                              <td className={`${cell} text-right text-gray-400 tabular-nums`} title="Current total stock">
                                {Number(it.current_stock || 0).toFixed(0)}
                              </td>
                              <td className={`${cell}`}>
                                <input
                                  value={bStr}
                                  inputMode="decimal"
                                  placeholder={bar ? '4 · 2c+3' : '0'}
                                  onKeyDown={enterDown}
                                  onChange={e => bar ? updGrid(it, 'b', e.target.value) : setGridVals(prev => ({ ...prev, [it.id]: { b: e.target.value } }))}
                                  className={`w-full px-2 py-1 text-right text-[11px] border rounded outline-none tabular-nums ${
                                    bad ? 'border-red-300 bg-red-50' : 'border-gray-200 focus:border-violet-500'
                                  }`}
                                />
                              </td>
                              {bar && (
                                <td className={`${cell}`}>
                                  <input
                                    value={oStr}
                                    inputMode="decimal"
                                    placeholder="ml"
                                    onKeyDown={enterDown}
                                    onChange={e => updGrid(it, 'o', e.target.value)}
                                    className={`w-full px-2 py-1 text-right text-[11px] border rounded outline-none tabular-nums ${
                                      oBad ? 'border-red-300 bg-red-50' : 'border-gray-200 focus:border-violet-500'
                                    }`}
                                  />
                                </td>
                              )}
                              {bar && showPoolPick && (
                                <>
                                  <td className={`${cell}`}>
                                    <input
                                      value={gv.t ?? ''}
                                      inputMode="decimal"
                                      placeholder="—"
                                      title="TP — excise-tracked bottles"
                                      onKeyDown={enterDown}
                                      onChange={e => updGrid(it, 't', e.target.value)}
                                      className="w-full px-1.5 py-1 text-right text-[11px] font-bold border rounded outline-none tabular-nums bg-indigo-50/60 text-indigo-700 border-indigo-200 focus:border-indigo-500"
                                    />
                                  </td>
                                  <td className={`${cell}`}>
                                    <input
                                      value={gv.n ?? ''}
                                      inputMode="decimal"
                                      placeholder="—"
                                      title="NTP — direct stock bottles"
                                      onKeyDown={enterDown}
                                      onChange={e => updGrid(it, 'n', e.target.value)}
                                      className="w-full px-1.5 py-1 text-right text-[11px] font-bold border rounded outline-none tabular-nums bg-rose-50/60 text-rose-700 border-rose-200 focus:border-rose-500"
                                    />
                                  </td>
                                </>
                              )}
                            </tr>
                          )
                        })}
                      </React.Fragment>
                    ))}
                    {!filteredGroups.length && (
                      <tr><td colSpan={bar ? (showPoolPick ? 7 : 5) : 4} className="px-3 py-6 text-center text-xs text-gray-400">No items match.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* PASTE */}
          {tab === 'paste' && (
            <>
              <textarea
                value={pasteText}
                onChange={e => setPasteText(e.target.value)}
                rows={10}
                placeholder={bar
                  ? 'Flat rows — one per line:\nBrand<TAB>Full bottles<TAB>Open ml\n100 Piper 180ml\t24\t90\n\nOr paste a register matrix:\nBrand\t750\t375\t180\nRoyal Stag\t4\t2\t1'
                  : 'Paste from Excel — one row per line:\nItem name<TAB>Qty\n\nTomatoes\t10\nOil\t5'}
                className="w-full px-3 py-2 text-xs font-mono border border-gray-200 rounded-lg outline-none focus:border-violet-500 resize-y"
              />
              <p className="text-[11px] text-gray-500">
                {bar
                  ? 'Flat: Name | Full bottles | Open ml. Matrix: a header line of sizes (750 375 180, or F Q N) expands every brand row per size. '
                  : 'Columns: Name | Quantity. '}
                This <b>sets</b> stock to these values — run Zero Stock first for a clean slate.
              </p>
            </>
          )}

          {/* FILE */}
          {tab === 'file' && (
            <div className="border-2 border-dashed border-gray-200 rounded-xl p-8 text-center">
              <FileUp className="w-8 h-8 text-gray-300 mx-auto mb-2" />
              <div className="text-sm font-semibold text-gray-700">{fileName || 'Choose an .xlsx or .csv file'}</div>
              <div className="text-[11px] text-gray-500 mt-1 mb-3">
                Auto-detects a Name + Qty + Open-ml layout — or a brand × size register matrix
                {bar ? ' (750 / 375 / 180 / 90 / F Q N columns)' : ''}.
              </div>
              <Button icon={FileUp} onClick={handlePickFile} disabled={fileLoading}>
                {fileLoading ? 'Parsing…' : 'Choose File & Preview'}
              </Button>
            </div>
          )}

          {/* PHOTO — OCR into the paste box for verification */}
          {tab === 'photo' && (
            <div className="space-y-3">
              {!photo && !ocrLoading && (
                <div className="border-2 border-dashed border-gray-200 rounded-xl p-8 text-center">
                  <Camera className="w-8 h-8 text-gray-300 mx-auto mb-2" />
                  <div className="text-sm font-semibold text-gray-700">Photo of the register / stock sheet</div>
                  <div className="text-[11px] text-gray-500 mt-1 mb-3">
                    We read the text offline — you verify it on the Paste tab before anything is applied.
                  </div>
                  <Button icon={Camera} onClick={handlePickPhoto}>Choose Photo</Button>
                </div>
              )}
              {ocrLoading && (
                <div className="border border-gray-200 rounded-xl p-8 text-center">
                  <div className="w-6 h-6 border-2 border-violet-200 border-t-violet-600 rounded-full animate-spin mx-auto mb-3" />
                  <div className="text-sm font-semibold text-gray-700">Reading photo…</div>
                  <div className="text-[11px] text-gray-500 mt-1">OCR runs on this device — nothing is uploaded.</div>
                </div>
              )}
              {photo && !ocrLoading && (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="border border-gray-200 rounded-lg overflow-hidden max-h-64 overflow-y-auto bg-gray-50">
                      <img src={photo.dataUrl} alt="Register" className="w-full object-contain" />
                    </div>
                    <textarea
                      value={ocrText}
                      onChange={e => setOcrText(e.target.value)}
                      rows={12}
                      className="w-full px-3 py-2 text-xs font-mono border border-gray-200 rounded-lg outline-none focus:border-violet-500 resize-none"
                      placeholder="Recognized text appears here — fix it before previewing."
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <button onClick={handlePickPhoto} className="text-xs font-bold text-gray-500 hover:text-gray-700">
                      Choose a different photo
                    </button>
                    <Button icon={ClipboardPaste} onClick={sendOcrToPaste} disabled={!ocrText.trim()}>
                      Send to Paste
                    </Button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* STEP 2 — preview (brand-grouped) */}
      {step === 'preview' && (
        <div className="space-y-3">
          <div className="flex gap-2 flex-wrap text-[11px] font-bold">
            <span className="px-2 py-1 rounded bg-emerald-100 text-emerald-700">{stats.matched} matched</span>
            {stats.needPick > 0 && <span className="px-2 py-1 rounded bg-amber-100 text-amber-700">{stats.needPick} need a pick</span>}
            {stats.invalid > 0 && <span className="px-2 py-1 rounded bg-red-100 text-red-700">{stats.invalid} no qty</span>}
            {stats.dupes > 0 && <span className="px-2 py-1 rounded bg-gray-100 text-gray-600">{stats.dupes} dup (last wins)</span>}
          </div>
          {/* Placement — where the count physically sits. Counter is the
              default for bar seeds: the register's counter book opens the
              next day at this count (written as a real godown→counter pull
              so today's row shows →Ctr). Godown keeps the old behavior. */}
          {bar && (
            <div className="flex items-center gap-3 px-3 py-2 bg-amber-50/60 border border-amber-100 rounded-lg">
              <span className="text-[11px] font-extrabold text-amber-800 uppercase tracking-wide">Place stock at</span>
              <div className="flex rounded-lg border border-gray-300 overflow-hidden bg-white">
                <button onClick={() => setPlaceSel('counter')}
                  title="Bottles at the bar counter — what the daily register counts"
                  className={`px-3 py-1.5 text-[11px] font-extrabold transition-colors ${placeSel === 'counter' ? 'bg-amber-500 text-white' : 'text-amber-700 hover:bg-amber-50'}`}>
                  Counter
                </button>
                <button onClick={() => setPlaceSel('store')}
                  title="Bottles stay in the godown — pull to counter later"
                  className={`px-3 py-1.5 text-[11px] font-extrabold border-l border-gray-300 transition-colors ${placeSel === 'store' ? 'bg-slate-600 text-white' : 'text-slate-700 hover:bg-slate-50'}`}>
                  Godown
                </button>
              </div>
              <span className="text-[11px] text-gray-500">{placeSel === 'counter' ? 'Counter opens tomorrow at this count' : 'Counter keeps its current level'}</span>
            </div>
          )}
          {stats.counterWarn > 0 && (
            <div className="flex items-start gap-2 px-3 py-2 bg-amber-50 border border-amber-200 rounded-lg text-[11px] text-amber-800">
              <AlertTriangle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
              {stats.counterWarn} item(s) already hold counter stock — {bar && placeSel === 'counter'
                ? <>the counter level becomes your count exactly (current level is replaced).</>
                : <>opening stock lands in <b>store</b>; counter is preserved.</>}
            </div>
          )}

          {/* Pool split — TP (excise-tracked, needs a TP trail) vs NTP
              (direct stock, never in excise). The buttons stamp all rows at
              once; the per-row TP/NTP boxes auto-balance to the row total
              and open ml always lands in NTP. */}
          {showPoolPick && (
            <div className="flex items-center gap-3 px-3 py-2 bg-indigo-50/60 border border-indigo-100 rounded-lg">
              <span className="text-[11px] font-extrabold text-indigo-800 uppercase tracking-wide">Set all rows</span>
              <div className="flex rounded-lg border border-gray-300 overflow-hidden bg-white">
                <button onClick={() => setAllPools('tp')}
                  title="Excise-tracked opening stock — shows in FLR registers"
                  className={`px-3 py-1.5 text-[11px] font-extrabold transition-colors ${poolSel === 'tp' ? 'bg-indigo-600 text-white' : 'text-indigo-700 hover:bg-indigo-50'}`}>
                  All TP — excise
                </button>
                <button onClick={() => setAllPools('ntp')}
                  title="Direct stock with no TP — invisible to excise, consumed first on sale"
                  className={`px-3 py-1.5 text-[11px] font-extrabold border-l border-gray-300 transition-colors ${poolSel === 'ntp' ? 'bg-rose-600 text-white' : 'text-rose-700 hover:bg-rose-50'}`}>
                  All NTP — direct
                </button>
              </div>
              <span className="text-[11px] text-gray-500">TP + NTP boxes always add back to the row total · open ml → NTP</span>
            </div>
          )}

          <div className="border border-gray-200 rounded-lg overflow-hidden max-h-[420px] overflow-y-auto">
            <table className="w-full">
              <thead className="bg-gray-50 sticky top-0">
                <tr>
                  <th className={th}>Pasted</th>
                  <th className={th}>Item</th>
                  <th className={`${th} text-right`}>Now</th>
                  <th className={`${th} text-right`}>{bar ? 'Full btl' : 'Qty'}</th>
                  {bar && <th className={`${th} text-right`}>Open ml</th>}
                  {showPoolPick && <th className={`${th} w-28 text-center`} title="Excise-tracked bottles / direct (non-TP) bottles — auto-balanced to the row total">TP · NTP</th>}
                  <th className={th}></th>
                </tr>
              </thead>
              <tbody>
                {(() => {
                  let lastGrp = null
                  return rows.map(r => {
                    const grp = brandKey(r.item ? dn(r.item) : r.raw.name) || norm(r.raw.name)
                    const showHeader = grp !== lastGrp
                    lastGrp = grp
                    return (
                      <React.Fragment key={r.idx}>
                        {showHeader && (
                          <tr className="bg-violet-50/70">
                            <td colSpan={(bar ? 6 : 5) + (showPoolPick ? 1 : 0)} className="px-3 py-1.5 text-[11px] font-extrabold text-violet-800 uppercase tracking-wide">
                              {grp || 'items'}
                            </td>
                          </tr>
                        )}
                        <tr className={`border-t border-gray-100 ${r.duplicate ? 'opacity-40' : ''} ${r.status === 'invalid' ? 'bg-red-50/50' : ''}`}>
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
                              onKeyDown={enterDown}
                              onChange={e => {
                                const q = e.target.value === '' ? null : Number(e.target.value)
                                // Re-balance the split on qty change — NTP is
                                // preserved, TP takes whatever is left.
                                const ntp = q == null ? r.ntp : Math.min(Math.max(0, Number(r.ntp) || 0), q)
                                setRow(r.idx, {
                                  qty: q,
                                  ...(q != null ? { ntp, tp: q - ntp } : {}),
                                  status: q == null ? 'invalid' : r.status === 'invalid' ? (r.item ? 'matched' : 'unmatched') : r.status,
                                  skip: q == null ? true : (r.item ? false : r.skip),
                                })
                              }}
                              className={`w-16 px-1.5 py-1 text-right text-[11px] border rounded outline-none tabular-nums ${
                                r.qty == null ? 'border-red-300 bg-red-50' : 'border-gray-200 focus:border-violet-500'
                              }`}
                            />
                          </td>
                          {bar && (
                            <td className={`${cell} text-right`}>
                              <input
                                type="number" min="0" step="1"
                                value={r.openMl ?? ''}
                                placeholder="0"
                                onKeyDown={enterDown}
                                onChange={e => setRow(r.idx, { openMl: e.target.value === '' ? null : Number(e.target.value) })}
                                className={`w-16 px-1.5 py-1 text-right text-[11px] border rounded outline-none tabular-nums ${
                                  r.item && Number(r.openMl) >= (Number(r.item.bottle_size_ml) || 750)
                                    ? 'border-red-300 bg-red-50' : 'border-gray-200 focus:border-violet-500'
                                }`}
                              />
                            </td>
                          )}
                          {showPoolPick && (
                            <td className={`${cell} text-center`}>
                              <div className="flex items-center justify-center gap-1">
                                <input
                                  type="number" min="0" step="1"
                                  value={r.tp ?? ''}
                                  title="TP — excise-tracked bottles"
                                  disabled={!r.item || r.duplicate}
                                  onKeyDown={enterDown}
                                  onChange={e => setSplit(r.idx, 'tp', e.target.value)}
                                  className="w-12 px-1 py-1 text-right text-[11px] font-bold border rounded outline-none tabular-nums bg-indigo-50 text-indigo-700 border-indigo-200 focus:border-indigo-500"
                                />
                                <span className="text-gray-300 text-[11px]">/</span>
                                <input
                                  type="number" min="0" step="1"
                                  value={r.ntp ?? ''}
                                  title="NTP — direct stock bottles"
                                  disabled={!r.item || r.duplicate}
                                  onKeyDown={enterDown}
                                  onChange={e => setSplit(r.idx, 'ntp', e.target.value)}
                                  className="w-12 px-1 py-1 text-right text-[11px] font-bold border rounded outline-none tabular-nums bg-rose-50 text-rose-700 border-rose-200 focus:border-rose-500"
                                />
                              </div>
                              {bar && Number(r.openMl) > 0 && (
                                <div className="text-[10px] font-bold text-rose-500 mt-0.5">+{r.openMl}ml → NTP</div>
                              )}
                            </td>
                          )}
                          <td className={`${cell} text-center`}>
                            {r.duplicate ? (
                              <XCircle className="w-3.5 h-3.5 text-gray-300 inline" />
                            ) : (
                              <button onClick={() => setRow(r.idx, { skip: !r.skip })}
                                className={`text-[11px] font-bold px-1.5 py-0.5 rounded border ${
                                  r.skip ? 'bg-gray-100 text-gray-500 border-gray-300' : 'bg-white text-gray-400 border-gray-200 hover:border-gray-400'
                                }`}>
                                {r.skip ? 'skipped' : 'skip'}
                              </button>
                            )}
                          </td>
                        </tr>
                      </React.Fragment>
                    )
                  })
                })()}
              </tbody>
            </table>
          </div>
          <p className="text-[11px] text-gray-500">
            Stock is <b>set</b> (not added) per row. Unmatched rows can be mapped with the picker or left skipped.
            Duplicates: the last row wins.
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
            Each applied row wrote an <b>opening_stock</b> movement — visible in the item's History.{bar && placeSel === 'counter' ? ' Counter-placed rows also wrote a godown→counter pull, so today’s register shows them under →Ctr and tomorrow’s counter opening matches this count.' : ''} Liquor opening stock is excise-exempt (no TP), so FL-3A receipts are unaffected.
          </p>
        </div>
      )}
    </Modal>
  )
}
