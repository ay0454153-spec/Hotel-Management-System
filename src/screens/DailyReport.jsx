import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { useServiceChanged } from '../hooks/useServiceChanged'
import { useNavigate } from 'react-router-dom'
import {
  ChevronLeft, ChevronRight, Calendar, Search, Printer, Download,
  FileSpreadsheet, ClipboardCheck, Lock, LockOpen, Settings2,
  AlertTriangle, RefreshCw, BookOpenCheck, FileText, Receipt,
  MoreHorizontal, Plus, Minus, Maximize2, Minimize2, History,
  ArrowLeftRight, Tag, Trash2,
} from 'lucide-react'
import { TopBar } from '../components/TopBar'
import { Button, IconButton } from '../components/shared/Button'
import { Modal, ConfirmDialog } from '../components/Modal'
import { AskOwnerButton } from '../components/AskOwnerButton'
import { EmptyState } from '../components/EmptyState'
import { useToast } from '../components/Toast'
import { useAuthStore } from '../store/authStore'
import { useSettingsStore } from '../store/settingsStore'
import { useT } from '../hooks/useT'
import { useIsMobile } from '../hooks/useIsMobile'
import { normalizeLiquorFamily, LIQUOR_FAMILY_ORDER } from '../components/pos/posUtils'
import { ROW_BAND } from '../utils/rowNav'
import { matches } from '../utils/search'

// Local calendar date — toISOString() is UTC and rolls back a day pre-05:30 IST.
const localDateStr = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const todayStr = () => localDateStr(new Date())
const shiftDate = (date, days) => {
  const d = new Date(`${date}T00:00:00`)
  d.setDate(d.getDate() + days)
  return localDateStr(d)
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const fmtDate = (v) => {
  const d = new Date(`${v}T00:00:00`)
  if (Number.isNaN(d.getTime())) return v
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`
}
const EPS = 0.0005
const nz = (v) => Math.abs(Number(v) || 0) >= EPS
const num = (v) => {
  const n = Number(v || 0)
  if (!Number.isFinite(n)) return '0'
  const r = Math.round(n)
  return Math.abs(n - r) < 0.001 ? String(r) : n.toFixed(3).replace(/\.0+$/, '').replace(/(\.\d*?)0+$/, '$1')
}
const dim = (v) => (nz(v) ? '' : 'text-gray-300')
const money = (v) => `₹${num(v)}`

// Count grammar (mirrors services/register/DailyRegisterService.parseCountInput):
//   9 | 9+420 | 2c | 2c+3 | 2c+3+400   — bottles + open-bottle ml, c = case.
function parseCount(raw, sizeMl, caseSize) {
  const s = String(raw == null ? '' : raw).trim().toLowerCase().replace(/\s+/g, '')
  if (!s) return { ok: false, empty: true }
  const size = Number(sizeMl) || 1
  const parts = s.split('+')
  if (parts.length > 3) return { ok: false }
  const hasCase = parts[0].endsWith('c')
  let full = 0; let openMl = 0; let openSet = false
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]
    const isCase = p.endsWith('c')
    const numStr = isCase ? p.slice(0, -1) : p
    if (!/^\d+(\.\d+)?$/.test(numStr)) return { ok: false }
    const n = parseFloat(numStr)
    if (isCase) {
      if (i !== 0 || !(Number(caseSize) > 0)) return { ok: false }
      full += n * (Number(caseSize) || 0)
    } else if ((hasCase ? i === 1 : i === 0)) {
      full += n
    } else {
      // A second ml part ('2+3+400') would silently overwrite — reject it.
      if (openSet || n >= size) return { ok: false }
      openMl = n
      openSet = true
    }
  }
  return { ok: true, total: full + openMl / size }
}
const splitOf = (total, sizeMl) => {
  const size = Number(sizeMl) || 1
  const n = Number(total) || 0
  const full = Math.floor(n + 1e-9)
  return { full, openMl: Math.round((n - full) * size) }
}
// Compact "4+280" — same grammar the count box accepts and cells show.
const splitText = (total, sizeMl) => {
  const s = splitOf(total, sizeMl)
  return s.openMl > 0 ? `${s.full}+${s.openMl}` : `${s.full}`
}
// Stock cells read like the count grammar staff type — "4+280" = 4 full
// bottles + 280ml open. Whole bottles print plain; decimals never show.
// Negatives/anomalies stay plain numbers — the short-pill styling flags
// them and a split would lie about the deficit.
const btl = (v, sizeMl) => {
  const n = Number(v) || 0
  // No bottle size → a "+ml" split would silently floor the fraction.
  if (!nz(n) || n < 0 || !Number(sizeMl)) return num(n)
  const s = splitOf(n, sizeMl)
  return s.openMl > 0 ? `${s.full}+${s.openMl}` : `${s.full}`
}
const zbtl = (v, sizeMl) => (nz(v) ? btl(v, sizeMl) : '')

const STATUS = {
  draft: { label: 'Draft', cls: 'bg-gray-100 text-gray-600 border-gray-200' },
  verified: { label: 'Verified', cls: 'bg-blue-50 text-blue-700 border-blue-200' },
  closed: { label: 'Closed', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  stale: { label: 'Stale — data changed', cls: 'bg-red-50 text-red-600 border-red-200' },
}

const VARIANCE_REASONS = ['Breakage', 'Complimentary', 'Staff', 'Theft-missing', 'Spillage', 'Stock error', 'Other']

// ---------------------------------------------------------------------------
// CountCell — the signature cell. Empty Enter fills the system value; typed
// Enter saves; a nonzero variance opens the reason step; Esc reverts.
// ---------------------------------------------------------------------------
// Twin boxes — [sealed btl] [open ml] — so the counter never writes '2+450'
// grammar; the two numbers are separate, obvious fields. Nil commits 0 in
// one tap (finished stock). Enter on either box commits the pair; empty
// Enter on btl still accepts expected; Esc reverts; ↑/↓ walk rows.
function CountCell({ row, locked, onSave, inputRef, onNav, onFocusRow, expectedHint }) {
  const [btl, setBtl] = useState('')
  const [ml, setMl] = useState('')
  const [state, setState] = useState('idle') // idle | editing | error
  const sys = row.closing_raw
  const ver = row.verification
  const sealedOnly = row.sealed_only

  // Reflect the saved value whenever the server payload refreshes (not mid-typing).
  const reflect = (total) => {
    const s = splitOf(total, row.bottle_size_ml)
    setBtl(String(s.full))
    setMl(!sealedOnly && s.openMl > 0 ? String(s.openMl) : '')
  }
  // Boxes carry the COMPUTED closing until a person counts — a bill or
  // stock change rewrites them live; slate = unverified system figure,
  // emerald = counted, rose = variance. Enter commits what's shown.
  useEffect(() => {
    if (state === 'editing') return
    if (ver) reflect(ver.physical_closing)
    else reflect(Math.max(0, Number(sys) || 0))
    setState('idle')
  }, [ver ? ver.physical_closing : null, ver ? ver.status : null, sys])

  const hasVar = ver && nz(ver.variance)

  // Combined typed value → physical bottles (open ml is a bottle fraction).
  const typed = btl.trim() !== '' || ml.trim() !== ''
  const bN = btl.trim() === '' ? 0 : parseFloat(btl)
  const mN = ml.trim() === '' ? 0 : parseFloat(ml)
  const size = Number(row.bottle_size_ml) || 1
  const typedTotal = Number.isFinite(bN) && Number.isFinite(mN)
    ? bN + (sealedOnly ? 0 : mN / size)
    : null
  // Typed-but-uncommitted wears the dashed amber ring — dirty means the
  // boxes differ from BOTH the saved count and the system figure (the
  // prefilled expected is a baseline, not a change).
  const baseline = ver ? ver.physical_closing : Math.max(0, Number(sys) || 0)
  const dirty = typed && (typedTotal == null || Math.abs(typedTotal - baseline) > EPS)
  const done = ver && (ver.status === 'verified' || ver.status === 'corrected')
  const tone = locked
    ? 'bg-slate-50 text-slate-500 border-slate-200'
    : hasVar
      ? 'border-rose-300 bg-rose-50 text-rose-900'
      : done
        ? 'border-emerald-400/70 bg-emerald-50 text-emerald-900'
        : ver
          ? 'border-amber-300 bg-amber-50 text-amber-950'
          : 'border-slate-200 bg-white text-slate-900 shadow-sm'

  const commit = () => {
    if (!typed) {
      // Empty Enter = accept expected. Clamp at 0 — physical can't go below zero.
      const v = Math.max(0, Number(sys) || 0)
      reflect(v); onSave(row, v, ''); return
    }
    if (typedTotal == null || bN < 0 || mN < 0 || (sealedOnly && Math.abs(bN - Math.round(bN)) > EPS)) {
      setState('error')
      return
    }
    setState('idle')
    onSave(row, sealedOnly ? Math.round(bN) : typedTotal, '')
  }

  const boxCls = `text-right px-1.5 py-1.5 rounded-md border text-[13px] font-semibold font-mono tracking-tight
    outline-none focus:ring-2 focus:ring-amber-400/60 focus:border-amber-400 ${tone}
    ${state === 'error' ? 'ring-2 ring-rose-400 border-rose-400' : dirty ? 'ring-1 ring-amber-400 border-dashed border-amber-400' : ''}
    placeholder:text-slate-300 placeholder:font-medium`
  const onKey = (e) => {
    if (e.key === 'Enter') { e.preventDefault(); commit() }
    else if (e.key === 'ArrowDown') { e.preventDefault(); onNav?.(1) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); onNav?.(-1) }
    else if (e.key === 'Escape') {
      if (ver) reflect(ver.physical_closing); else { setBtl(''); setMl('') }
      setState('idle'); e.target.blur()
    }
  }
  const cellTitle = locked
    ? 'Day is locked'
    : dirty
      ? 'Typed but not saved — Enter to commit, Esc to revert'
      : `Physical count — sealed bottles + open-bottle ml. Expected ${expectedHint}. Empty Enter accepts expected; 0+Enter records nil.`

  return (
    <div className="flex items-center justify-center gap-1" title={cellTitle}>
      <input
        ref={inputRef}
        value={btl}
        disabled={locked}
        spellCheck={false}
        autoComplete="off"
        placeholder="0"
        onFocus={(e) => { setState('editing'); e.target.select(); onFocusRow?.(row.item_id) }}
        onChange={(e) => setBtl(e.target.value)}
        onBlur={() => { if (state !== 'editing') setState('idle') }}
        onKeyDown={onKey}
        className={`w-10 ${boxCls}`}
      />
      {!sealedOnly && (
        <input
          value={ml}
          disabled={locked}
          spellCheck={false}
          autoComplete="off"
          placeholder="0"
          onFocus={(e) => { setState('editing'); e.target.select(); onFocusRow?.(row.item_id) }}
          onChange={(e) => setMl(e.target.value)}
          onBlur={() => { if (state !== 'editing') setState('idle') }}
          onKeyDown={onKey}
          className={`w-12 ${boxCls}`}
        />
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// ReasonModal — variance must carry a reason before it becomes a verified row.
// ---------------------------------------------------------------------------
function ReasonModal({ item, physical, system, onPick, onClose }) {
  const variance = physical - system
  return (
    <Modal isOpen onClose={onClose} title="Variance reason" size="sm">
      <div className="mb-4 text-sm text-gray-600">
        <span className="font-semibold text-gray-900">{item.name}</span>
        <span className="text-gray-400"> — physical {num(physical)} vs system {num(system)} </span>
        <span className={`font-bold ${variance < 0 ? 'text-red-600' : 'text-emerald-600'}`}>
          ({variance > 0 ? '+' : ''}{num(variance)})
        </span>
      </div>
      <div className="space-y-2">
        {VARIANCE_REASONS.map((r) => (
          <button
            key={r}
            onClick={() => r === 'Other' ? null : onPick(r)}
            className="w-full text-left px-4 py-2.5 border border-gray-200 rounded-xl text-sm font-semibold
              text-gray-700 hover:border-amber-400 hover:bg-amber-50 transition-colors"
          >
            {r === 'Other' ? <OtherReason onPick={onPick} /> : r}
          </button>
        ))}
      </div>
    </Modal>
  )
}
// ---------------------------------------------------------------------------
// FixChoiceModal — a counted variance can book two ways. "Sold" creates a
// real paid bill for the gap (Sold column + revenue). "Adjust" keeps the
// stock-level correction: system is set to physical and the delta is
// absorbed into Opening — no bill, no revenue.
// ---------------------------------------------------------------------------
function FixChoiceModal({ row, busy, onSold, onAdjust, onClose }) {
  const [pin, setPin] = useState('')
  const ver = row.verification || {}
  const variance = Number(ver.variance) || ((Number(ver.physical_closing) || 0) - (Number(row.closing_raw) || 0))
  const shortfall = variance < -EPS
  const counterOnly = (Number(ver.physical_closing) || 0) < (Number(row.c_close) || 0)
  return (
    <Modal isOpen onClose={onClose} title="Where does this go?" size="sm">
      <div className="space-y-3">
        <div className="text-sm text-gray-600">
          <span className="font-semibold text-gray-900">{row.name}</span>
          <span className="text-gray-400"> — physical {num(ver.physical_closing)} vs system {num(row.closing_raw)} </span>
          <span className={`font-bold ${variance < 0 ? 'text-red-600' : 'text-emerald-600'}`}>
            ({variance > 0 ? '+' : ''}{num(variance)})
          </span>
        </div>
        {shortfall && (
          <button type="button" onClick={() => onSold(row)} disabled={busy}
            className="w-full text-left px-4 py-3 border border-gray-200 rounded-xl hover:border-amber-400 hover:bg-amber-50 transition-colors disabled:opacity-50">
            <div className="text-sm font-bold text-gray-800">Sold — it was sold unbilled</div>
            <div className="text-xs text-gray-500 mt-0.5">Creates a paid bill for {num(Math.abs(variance))} btl — Sold column and revenue catch up.</div>
          </button>
        )}
        <button type="button" onClick={() => onAdjust(row)} disabled={busy}
          className="w-full text-left px-4 py-3 border border-gray-200 rounded-xl hover:border-amber-400 hover:bg-amber-50 transition-colors disabled:opacity-50">
          <div className="text-sm font-bold text-gray-800">Stock error — adjust opening</div>
          <div className="text-xs text-gray-500 mt-0.5">Sets system stock to the physical count — the difference is absorbed into Opening. No bill, no revenue.</div>
        </button>
        {counterOnly && (
          <div className="text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            ⚠ The count is below the counter level alone — it looks like a counter-only count. Adjusting will also reset the godown stock for this item.
          </div>
        )}
        <div className="flex justify-end">
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        </div>
      </div>
    </Modal>
  )
}

// ---------------------------------------------------------------------------
// ShiftSaleModal — the wrong brand was rung. Pick the bill line to unwind
// (return → stock back to counter, Sold drops, money nets through the
// refund), then bill the correct brand at its own rate — same peg/bottle
// grammar the missed-sale modal uses. Owner PIN — money moves both sides.
// ---------------------------------------------------------------------------
function ShiftSaleModal({ row, date, userId, targets, onClose, onSaved }) {
  const toast = useToast()
  // src — the wrongly-rung item. Pre-filled when opened from a row menu;
  // picked from today's sold rows when launched from the header button.
  const [src, setSrc] = useState(row?.item_id ? row : null)
  const [srcQ, setSrcQ] = useState('')
  const [bills, setBills] = useState(null)
  const [sel, setSel] = useState(null)      // {bill, line} — the wrong line
  const [qty, setQty] = useState('')
  const [q, setQ] = useState('')
  const [toItem, setToItem] = useState(null)
  const [options, setOptions] = useState(null)
  const [tQty, setTQty] = useState({})
  const [tPrices, setTPrices] = useState({})
  const [pourMl, setPourMl] = useState('')
  const [pourAmt, setPourAmt] = useState('')
  const [pool, setPool] = useState('')
  const [pay, setPay] = useState('')
  const [reason, setReason] = useState('')
  const [pin, setPin] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [txnPin, setTxnPin] = useState(false)

  useEffect(() => {
    window.api?.settings?.hasTxnPin?.().then(r => setTxnPin(!!r?.configured)).catch(() => {})
  }, [])

  useEffect(() => {
    if (!src?.item_id) return
    let alive = true
    ;(async () => {
      try {
        const res = await window.api.dailyRegister.getItemDayBills({ date, itemId: src.item_id })
        if (alive) setBills(res?.bills || [])
      } catch (_) { if (alive) setBills([]) }
    })()
    return () => { alive = false }
  }, [src?.item_id, date])

  const cap = sel ? Math.max(0, Number(sel.line.quantity) - (Number(sel.line.returned_quantity) || 0)) : 0

  const pickLine = (bill, line) => {
    setSel({ bill, line })
    const c = Math.max(0, Number(line.quantity) - (Number(line.returned_quantity) || 0))
    setQty(String(c))
    if (!pay) setPay(bill.payment_method || 'cash')
  }

  const hits = q.trim()
    ? targets.filter((t) => t.item_id !== src?.item_id
        && `${t.name} ${t.category || ''} ${t.bottle_size_ml || ''}ml`.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 20)
    : []

  // Source candidates — rows that actually sold today (that's the only
  // thing there is to un-ring). Search narrows the list.
  const srcHits = (targets || []).filter((t) => nz(t.sold)
    && (!srcQ.trim()
      || `${t.name} ${t.category || ''}`.toLowerCase().includes(srcQ.trim().toLowerCase())))

  const pickTarget = async (t) => {
    setToItem(t); setErr(''); setOptions(null); setQ('')
    try {
      const res = await window.api.dailyRegister.getItemSaleOptions(t.item_id)
      if (!res?.success) { setErr(res?.error || 'Could not load sizes'); setOptions([]); return }
      const opts = res.options || []
      setOptions(opts)
      const initQ = {}, initP = {}
      for (const o of opts) { initQ[o.menu_item_id] = ''; initP[o.menu_item_id] = String(o.price ?? '') }
      // Mirror the shifted qty into the best-fit option (sealed, else largest).
      const qn = parseFloat(qty)
      const sealed = opts.find((o) => !o.peg_size_ml) || opts[opts.length - 1]
      if (sealed && Number.isFinite(qn) && qn > 0) {
        const sizeMl = sealed.peg_size_ml || (t.bottle_size_ml || 750)
        initQ[sealed.menu_item_id] = String(Math.max(1, Math.ceil(qn * (t.bottle_size_ml || 750) / sizeMl - EPS)))
      }
      setTQty(initQ); setTPrices(initP)
    } catch (e) { setErr(e.message || 'Load failed') }
  }

  const priceOf = (o) => {
    const p = parseFloat(tPrices[o.menu_item_id])
    return Number.isFinite(p) && p > 0 ? p : (Number(o.price) || 0)
  }
  const bump = (o, d) => setTQty((m) => {
    const cur = parseFloat(m[o.menu_item_id]) || 0
    const n = Math.max(0, Math.min(999, cur + d))
    return { ...m, [o.menu_item_id]: n ? String(n) : '' }
  })

  const lines = (options || [])
    .map((o) => ({ menu_item_id: o.menu_item_id, quantity: parseFloat(tQty[o.menu_item_id]), unit_price: priceOf(o) }))
    .filter((l) => Number.isFinite(l.quantity) && l.quantity > 0)

  // Open-pour line — fractional pegs for odd ml (same grammar as MissedBill).
  const pourN = parseFloat(pourMl)
  const pourAmtN = parseFloat(pourAmt)
  let pourLine = null
  if (Number.isFinite(pourN) && pourN > 0 && Number.isFinite(pourAmtN) && pourAmtN > 0) {
    const po = (options || [])
      .filter((o) => o.peg_size_ml).sort((a, b) => a.peg_size_ml - b.peg_size_ml)[0]
      || (options || []).find((o) => !o.peg_size_ml)
    const sz = po ? (po.peg_size_ml || po.bottle_size_ml || toItem?.bottle_size_ml || 750) : 0
    if (po && sz > 0) {
      const frac = pourN / sz
      pourLine = { menu_item_id: po.menu_item_id, quantity: frac, unit_price: Math.round((pourAmtN / frac) * 100) / 100 }
    }
  }
  const allLines = pourLine ? [...lines, pourLine] : lines
  const preview = allLines.reduce((s, l) => s + l.quantity * l.unit_price, 0)

  const submit = async () => {
    if (!sel) { setErr('Pick the bill line that was rung wrong'); return }
    const qn = parseFloat(qty)
    if (!Number.isFinite(qn) || qn <= 0 || qn > cap + EPS) { setErr(`Qty must be 1–${cap}`); return }
    if (!toItem) { setErr('Pick the correct brand'); return }
    if (!allLines.length) { setErr('Enter qty for the correct brand'); return }
    if (!/^\d{4}$/.test(pin)) { setErr('Owner PIN required — money moves on both bills'); return }
    setBusy(true); setErr('')
    try {
      const res = await window.api.dailyRegister.shiftSale({
        date, billId: sel.bill.id, billItemId: sel.line.id, quantity: qn,
        toItemId: toItem.item_id, lines: allLines,
        pool: pool || null,
        paymentMethod: pay || sel.bill.payment_method || 'cash',
        reason: reason || null, pin, userId,
        idempotencyKey: crypto.randomUUID(),
      })
      if (!res?.success) { setErr(res?.error || 'Shift failed'); setBusy(false); return }
      toast.success(`Shifted → ${res.item} · ${res.billNumber} · ${money(res.grandTotal)}`)
      onSaved?.()
    } catch (e) { setErr(e.message || 'Shift failed'); setBusy(false) }
  }

  return (
    <Modal isOpen onClose={onClose} title={`Shift sale${src ? ` — ${src.name}` : ''}`} size="lg"
      footer={(
        <div className="flex items-center justify-between gap-3 w-full">
          <div className="text-sm text-gray-500">
            {allLines.length
              ? <>New bill ≈ <span className="text-xl font-black tabular-nums text-sky-700">{money(preview)}</span></>
              : sel ? 'Pick the correct brand below' : 'Pick the wrong-billed line first'}
          </div>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
            <Button variant="danger" onClick={submit} disabled={busy || !sel || !toItem || !allLines.length} loading={busy}>
              Shift sale
            </Button>
          </div>
        </div>
      )}>
      <div className="space-y-4">
        {/* ── FROM: the wrong line ── */}
        <div className="rounded-xl border border-rose-200 bg-rose-50/40 p-3 space-y-2">
          <div className="text-xs font-extrabold uppercase tracking-wide text-rose-700">Wrong — un-ring this</div>
          {!src ? (
            <>
              <input value={srcQ} onChange={(e) => setSrcQ(e.target.value)}
                placeholder="Search the wrongly-billed brand…" autoFocus
                className="w-full rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-sm outline-none focus:border-rose-400" />
              <div className="max-h-44 overflow-y-auto space-y-1">
                {srcHits.map((t) => (
                  <button key={t.item_id} type="button" onClick={() => { setSrc(t); setBills(null) }}
                    className="w-full flex items-center justify-between rounded-lg border border-rose-100 bg-white px-3 py-1.5 text-left hover:border-rose-300 hover:bg-rose-50 transition-colors">
                    <span className="text-sm font-semibold text-gray-800">{t.name}</span>
                    <span className="text-xs font-bold text-rose-600">sold {num(t.sold)}</span>
                  </button>
                ))}
                {!srcHits.length && (
                  <div className="text-xs text-gray-500 py-2">No sold items on {fmtDate(date)} — nothing to shift.</div>
                )}
              </div>
            </>
          ) : (
            <div className="flex items-center justify-between">
              <div className="text-sm font-bold text-gray-800">{src.name} <span className="text-gray-400 font-medium">· sold {num(src.sold)}</span></div>
              {!row?.item_id && (
                <button type="button" onClick={() => { setSrc(null); setSel(null); setBills(null) }}
                  className="text-[11px] font-semibold text-gray-400 hover:text-gray-600">change</button>
              )}
            </div>
          )}
          {src && bills === null && <div className="text-xs text-gray-400">Loading bills…</div>}
          {bills?.length === 0 && <div className="text-xs text-gray-500">No bills for this item on {fmtDate(date)} — nothing to shift.</div>}
          <div className="max-h-44 overflow-y-auto space-y-1">
            {(bills || []).filter((b) => !b.is_voided).map((b) => (
              <div key={b.id} className="rounded-lg border border-rose-100 bg-white">
                <div className="flex items-center gap-2 px-2.5 py-1.5 text-xs font-bold text-gray-600">
                  <span className="font-mono">{b.bill_number}</span>
                  <span className="uppercase text-gray-400">{b.payment_method || '—'}</span>
                  {b.pool && <span className={`px-1.5 py-0.5 rounded text-[10px] font-black ${b.pool === 'tp' ? 'bg-sky-100 text-sky-700' : b.pool === 'ntp' ? 'bg-orange-100 text-orange-700' : 'bg-gray-100 text-gray-600'}`}>{b.pool.toUpperCase()}</span>}
                  <span className="ml-auto tabular-nums">{money(b.amount)}</span>
                </div>
                {(b.lines || []).map((l) => {
                  const c = Math.max(0, Number(l.quantity) - (Number(l.returned_quantity) || 0))
                  const on = sel?.line?.id === l.id
                  return (
                    <button key={l.id} type="button" disabled={c <= 0} onClick={() => pickLine(b, l)}
                      className={`w-full flex items-center gap-2 px-3 py-1.5 text-left text-xs border-t transition-colors ${on ? 'bg-rose-100/70 font-bold' : 'hover:bg-rose-50'} ${c <= 0 ? 'opacity-40' : ''}`}>
                      <span className={`w-3.5 h-3.5 rounded-full border-2 flex-shrink-0 ${on ? 'border-rose-600 bg-rose-600' : 'border-gray-300'}`} />
                      <span className="truncate">{l.item_name_snapshot}</span>
                      <span className="ml-auto whitespace-nowrap text-gray-500">{num(l.quantity)} × {money(l.unit_price)} · back {num(c)}</span>
                    </button>
                  )
                })}
              </div>
            ))}
          </div>
          {sel && (
            <div className="flex items-center gap-2 pt-1">
              <span className="text-xs font-bold text-gray-600">Un-ring qty</span>
              <input value={qty} onChange={(e) => setQty(e.target.value)} inputMode="decimal"
                className="w-20 text-center font-mono font-bold border border-rose-300 rounded-lg px-2 py-1 text-sm" />
              <span className="text-xs text-gray-400">max {num(cap)}</span>
            </div>
          )}
        </div>

        <div className="flex items-center justify-center text-sky-600"><ArrowLeftRight className="w-4 h-4 rotate-90" /></div>

        {/* ── TO: the correct brand ── */}
        <div className="rounded-xl border border-sky-200 bg-sky-50/40 p-3 space-y-2">
          <div className="text-xs font-extrabold uppercase tracking-wide text-sky-700">Right — bill this instead</div>
          {!toItem ? (
            <div>
              <div className="relative">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search the brand that actually went out…"
                  className="w-full pl-8 pr-3 py-1.5 text-sm border border-sky-200 rounded-lg outline-none focus:border-sky-400" />
              </div>
              <div className="max-h-36 overflow-y-auto mt-1 space-y-0.5">
                {hits.map((t) => (
                  <button key={t.item_id} type="button" onClick={() => pickTarget(t)}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 text-left text-xs rounded-lg hover:bg-sky-100 transition-colors">
                    <span className="font-semibold text-gray-800 truncate">{t.name}</span>
                    <span className="ml-auto text-[10px] text-gray-400">{t.category} · {num(t.closing_raw)} in stock</span>
                  </button>
                ))}
                {q.trim() && !hits.length && <div className="px-2 py-2 text-xs text-gray-400">No register item matches</div>}
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <span className="text-sm font-bold text-sky-900">{toItem.name}</span>
                <button type="button" onClick={() => { setToItem(null); setOptions(null) }} className="text-[10px] font-bold text-sky-600 underline">change</button>
              </div>
              {options === null && <div className="text-xs text-gray-400">Loading sizes…</div>}
              <div className="space-y-1">
                {(options || []).map((o) => (
                  <div key={o.menu_item_id} className="flex items-center gap-2 text-xs">
                    <span className="w-32 truncate font-semibold text-gray-700">{o.peg_size_ml ? `${o.peg_size_ml}ml` : 'Bottle'} <span className="text-gray-400 font-normal">{o.name !== toItem.name ? `· ${o.name}` : ''}</span></span>
                    <div className="flex items-center gap-1">
                      <button type="button" onClick={() => bump(o, -1)} className="w-6 h-6 rounded-md border border-sky-200 font-black text-sky-700">−</button>
                      <input value={tQty[o.menu_item_id] || ''} inputMode="decimal"
                        onChange={(e) => setTQty((m) => ({ ...m, [o.menu_item_id]: e.target.value }))}
                        className="w-12 text-center font-mono font-bold border border-sky-200 rounded-md py-1" />
                      <button type="button" onClick={() => bump(o, 1)} className="w-6 h-6 rounded-md border border-sky-200 font-black text-sky-700">+</button>
                    </div>
                    <span className="text-gray-400">× ₹</span>
                    <input value={tPrices[o.menu_item_id] || ''} inputMode="decimal"
                      onChange={(e) => setTPrices((m) => ({ ...m, [o.menu_item_id]: e.target.value }))}
                      className="w-16 text-center font-mono font-bold border border-sky-200 rounded-md py-1" />
                  </div>
                ))}
              </div>
              <div className="flex items-center gap-2 text-xs pt-1">
                <span className="text-gray-500 font-semibold">Odd pour</span>
                <input value={pourMl} onChange={(e) => setPourMl(e.target.value)} placeholder="ml" inputMode="decimal"
                  className="w-16 text-center font-mono font-bold border border-sky-200 rounded-md py-1" />
                <span className="text-gray-400">ml × ₹</span>
                <input value={pourAmt} onChange={(e) => setPourAmt(e.target.value)} placeholder="amt" inputMode="decimal"
                  className="w-16 text-center font-mono font-bold border border-sky-200 rounded-md py-1" />
              </div>
              <div className="flex flex-wrap items-center gap-3 pt-1 text-xs">
                <label className="flex items-center gap-1.5 font-semibold text-gray-600">Pool
                  <select value={pool} onChange={(e) => setPool(e.target.value)} className="border border-sky-200 rounded-md px-1.5 py-1 bg-white">
                    <option value="">Auto</option><option value="tp">TP</option><option value="ntp">NTP</option>
                  </select>
                </label>
                <label className="flex items-center gap-1.5 font-semibold text-gray-600">Pay
                  <select value={pay} onChange={(e) => setPay(e.target.value)} className="border border-sky-200 rounded-md px-1.5 py-1 bg-white">
                    <option value="">Same as bill</option><option value="cash">Cash</option><option value="upi">UPI</option><option value="card">Card</option><option value="khata">Khata</option>
                  </select>
                </label>
                <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (audit) — e.g. waiter picked wrong brand"
                  className="flex-1 min-w-[180px] border border-sky-200 rounded-md px-2 py-1 text-xs" />
              </div>
            </div>
          )}
        </div>

        {/* ── PIN + submit ── */}
        <div className="flex items-center gap-3">
          <Lock className="w-4 h-4 text-gray-400 flex-shrink-0" />
          <input type="password" inputMode="numeric" maxLength={4} value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
            placeholder={txnPin ? 'Transaction PIN' : 'Owner PIN'}
            className="w-32 text-center tracking-[0.4em] font-mono font-bold border border-gray-300 rounded-lg px-2 py-1.5 text-sm" />
          <span className="text-[11px] text-gray-400">Returns the wrong line (credit note) + bills the correct brand — money moves both sides.</span>
        </div>
        {err && <div className="text-xs font-semibold text-rose-600">{err}</div>}
      </div>
    </Modal>
  )
}

function OtherReason({ onPick }) {
  const t = useT()
  const [v, setV] = useState('')
  return (
    <div className="flex gap-2 items-center" onClick={(e) => e.stopPropagation()}>
      <input
        value={v}
        onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && v.trim()) onPick(v.trim()) }}
        placeholder={t('dreg.typeReason')}
        className="flex-1 px-3 py-1.5 border border-gray-200 rounded-lg text-sm outline-none focus:border-amber-400"
      />
      <button
        onClick={() => v.trim() && onPick(v.trim())}
        className="px-3 py-1.5 bg-amber-500 text-white rounded-lg text-xs font-bold"
      >Save</button>
    </div>
  )
}

// ---------------------------------------------------------------------------
// CatalogueSetup — one-time "what do we track" checklist.
// ---------------------------------------------------------------------------
function CatalogueSetup({ onClose, onSaved }) {
  const toast = useToast()
  const t = useT()
  const [items, setItems] = useState(null)
  const [sel, setSel] = useState(new Set())
  const [expected, setExpected] = useState('')
  const [search, setSearch] = useState('')
  const [tab, setTab] = useState('stock') // 'stock' | 'tracked' | 'all'
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    window.api.dailyRegister.suggestCatalog().then((r) => {
      if (r?.success) {
        setItems(r.items)
        setSel(new Set(r.items.filter((i) => i.in_catalogue || i.preselected).map((i) => i.item_id)))
        const inCat = r.items.filter((i) => i.in_catalogue).length
        if (inCat) setExpected(String(inCat))
      }
    }).catch(() => toast.error(t('dreg.failedLoadProducts')))
  }, [])

  const hasStock = (i) => nz(i.current_stock) || nz(i.counter_stock) || nz(i.store_stock)

  const counts = useMemo(() => {
    const list = items || []
    return {
      stock: list.filter((i) => hasStock(i)).length,
      tracked: list.filter((i) => i.in_catalogue).length,
      all: list.length,
    }
  }, [items])

  const visible = useMemo(() => {
    return (items || []).filter((i) => {
      if (tab === 'stock' && !hasStock(i)) return false
      if (tab === 'tracked' && !i.in_catalogue) return false
      return matches(search, i.name, i.category)
    })
  }, [items, tab, search])

  // Group the visible rows by category — headers make a 400-row list scannable.
  const groups = useMemo(() => {
    const m = new Map()
    for (const i of visible) {
      const k = (i.category || 'Other').trim() || 'Other'
      if (!m.has(k)) m.set(k, [])
      m.get(k).push(i)
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  }, [visible])

  const toggle = (id) => setSel((s) => {
    const n = new Set(s)
    n.has(id) ? n.delete(id) : n.add(id)
    return n
  })

  // Replaces the tick set with exactly the stocked items — the working
  // register. Tracked-but-empty leftovers get dropped, which is the point.
  const selectStock = () => setSel(new Set((items || []).filter(hasStock).map((i) => i.item_id)))

  const toggleGroup = (rows, on) => setSel((s) => {
    const n = new Set(s)
    for (const i of rows) on ? n.add(i.item_id) : n.delete(i.item_id)
    return n
  })

  const save = async () => {
    setSaving(true)
    const res = await window.api.dailyRegister.saveCatalog({
      itemIds: [...sel],
      expectedCount: expected ? parseInt(expected, 10) : null,
    })
    setSaving(false)
    if (res?.success) { toast.success(`${res.count} ${t('dreg.itemsCounted').split(' ').slice(0,1)}`); onSaved() }
    else toast.error((res?.errors || [t('dreg.saveFailed')]).join('; '))
  }

  const tabBtn = (key, label, n) => (
    <button key={key} onClick={() => setTab(key)}
      className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
        tab === key
          ? 'bg-amber-500 border-amber-500 text-white'
          : 'bg-white border-gray-200 text-gray-600 hover:border-amber-300 hover:text-amber-700'
      }`}
    >{label} <span className={tab === key ? 'text-amber-100' : 'text-gray-400'}>{n}</span></button>
  )

  return (
    <Modal isOpen onClose={onClose} title="Choose products to track" size="3xl"
      footer={<>
        <div className="mr-auto flex items-center gap-3">
          <span className="text-xs text-gray-500"><b className="text-gray-700">{sel.size}</b> selected</span>
          <input
            value={expected}
            onChange={(e) => setExpected(e.target.value.replace(/\D/g, ''))}
            placeholder={t('dreg.expectedCount')}
            className="w-28 px-2.5 py-1.5 border border-gray-200 rounded-lg text-xs outline-none focus:border-amber-400"
          />
        </div>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button onClick={save} loading={saving} disabled={!sel.size}>{t('dreg.saveCatalogue')}</Button>
      </>}>
      <div className="flex items-center gap-2 mb-2">
        <div className="flex-1 relative">
          <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('dreg.searchProduct')}
            className="w-full pl-9 pr-3 py-2 border border-gray-200 rounded-lg text-sm outline-none focus:border-amber-400"
          />
        </div>
        <button onClick={selectStock}
          className="px-3 py-2 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100"
        >In stock</button>
        <button
          onClick={() => setSel(new Set(visible.map((i) => i.item_id)))}
          className="px-3 py-2 text-xs font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-lg hover:bg-amber-100"
        >All shown</button>
        <button
          onClick={() => setSel(new Set())}
          className="px-3 py-2 text-xs font-semibold text-gray-600 bg-gray-50 border border-gray-200 rounded-lg hover:bg-gray-100"
        >None</button>
      </div>
      <div className="flex items-center gap-1.5 mb-3">
        {tabBtn('stock', 'In stock', counts.stock)}
        {tabBtn('tracked', 'Tracked', counts.tracked)}
        {tabBtn('all', 'All items', counts.all)}
        <span className="ml-auto text-xs text-gray-400">
          {tab === 'stock' ? 'zero-stock items hidden' : `${visible.length} shown`}
        </span>
      </div>
      {!items ? (
        <div className="py-10 text-center text-sm text-gray-400">Loading products…</div>
      ) : visible.length === 0 ? (
        <div className="py-10 text-center text-sm text-gray-400">
          {tab === 'stock' ? 'Nothing in stock — switch to “All items” to pick from the full list.' : 'No items match.'}
        </div>
      ) : (
        <div className="max-h-[5] overflow-y-auto border border-gray-100 rounded-xl">
          {groups.map(([cat, rows]) => {
            const catSel = rows.filter((i) => sel.has(i.item_id)).length
            return (
              <div key={cat}>
                <div className="sticky top-0 z-10 flex items-center gap-2 px-3 py-1.5 bg-gray-50 border-b border-gray-100">
                  <span className="text-xs font-bold uppercase tracking-wide text-gray-500">{cat}</span>
                  <span className="text-xs text-gray-400">{catSel}/{rows.length}</span>
                  <button onClick={() => toggleGroup(rows, true)}
                    className="ml-auto text-xs font-semibold text-amber-700 hover:underline">all</button>
                  <button onClick={() => toggleGroup(rows, false)}
                    className="text-xs font-semibold text-gray-400 hover:underline">none</button>
                </div>
                <div className="divide-y divide-gray-50">
                  {rows.map((i) => (
                    <label key={i.item_id} className="flex items-center gap-3 px-4 py-2 hover:bg-gray-50 cursor-pointer">
                      <input type="checkbox" checked={sel.has(i.item_id)} onChange={() => toggle(i.item_id)}
                        className="w-4 h-4 accent-amber-500" />
                      <span className="flex-1 min-w-0 text-sm font-semibold text-gray-800 line-clamp-2">{i.name}</span>
                      <span className="text-xs text-gray-400 shrink-0">{i.bottle_size_ml || '—'}ml</span>
                      {hasStock(i) ? (
                        <span className="text-xs font-semibold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded shrink-0"
                          title={`counter ${num(i.counter_stock)} · store ${num(i.store_stock)}`}>
                          {num(i.current_stock)} btl
                        </span>
                      ) : (
                        <span className="text-xs text-gray-300 shrink-0">no stock</span>
                      )}
                      {i.in_catalogue && <span className="text-xs font-bold text-blue-600 bg-blue-50 px-1.5 py-0.5 rounded shrink-0">TRACKED</span>}
                    </label>
                  ))}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </Modal>
  )
}

// Missed-sale modal — same-screen brand → peg/bottle bill so Sold + revenue
// catch up when a rush order never hit the POS. Prefer this over FIX when
// the shortfall is unpaid pours (FIX only adjusts stock, no bill).
function MissedBillModal({ row, date, userId, locked, defaultPool = '', initialGap = null, onClose, onSaved }) {
  const toast = useToast()
  const { user } = useAuthStore()
  const isOwner = user?.role === 'owner'
  const [options, setOptions] = useState(null)
  const [bills, setBills] = useState([])
  const [qty, setQty] = useState({})
  const [prices, setPrices] = useState({}) // per-line rate — editable for this bill only
  const [pay, setPay] = useState('cash')
  const [pool, setPool] = useState(defaultPool) // '' auto · 'tp' · 'ntp' — which stock pool this sale drains
  const [pourMl, setPourMl] = useState('') // open-pour ml — odd pours the menu pegs can't express
  const [pourAmt, setPourAmt] = useState('')
  const [source, setSource] = useState(row.item_id) // SKU the pours come from
  const [sources, setSources] = useState([])        // same-brand bottle SKUs
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  // Void/restore a wrong bill right from the brand list — same owner-PIN
  // gate as the day bills modal; stock + revenue both roll back.
  const [voidFor, setVoidFor] = useState(null)   // {bill, mode:'void'|'restore'}
  const [vPin, setVPin] = useState('')
  const [vReason, setVReason] = useState('')
  const [vBusy, setVBusy] = useState(false)
  const [txnPin, setTxnPin] = useState(false)
  useEffect(() => { window.api?.settings?.hasTxnPin?.().then(r => setTxnPin(!!r?.configured)).catch(() => {}) }, [])

  const refreshBills = async () => {
    const billRes = await window.api.dailyRegister.getItemDayBills({ date, itemId: row.item_id }).catch(() => null)
    setBills(billRes?.bills || [])
  }
  const doVoid = async () => {
    if (!/^\d{4}$/.test(vPin)) { toast.error('Enter the 4-digit PIN'); return }
    setVBusy(true)
    try {
      const restore = voidFor.mode === 'restore'
      const r = restore
        ? await window.api.billing.unvoidBill(voidFor.id, vPin, vReason || null)
        : await window.api.billing.voidBill(voidFor.id, vPin, vReason || null, false)
      if (!r?.success) { toast.error(r?.error || (restore ? 'Restore failed' : 'Void failed')); setVBusy(false); return }
      toast.success(`${voidFor.bill_number} ${restore ? 'restored' : 'voided'}`)
      setVoidFor(null); setVPin(''); setVReason('')
      await refreshBills()
      onSaved?.()
    } catch (e) { toast.error(e.message); setVBusy(false) }
  }

  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const [optRes, billRes] = await Promise.all([
          window.api.dailyRegister.getItemSaleOptions(row.item_id),
          window.api.dailyRegister.getItemDayBills({ date, itemId: row.item_id }),
        ])
        if (!alive) return
        if (!optRes?.success) setErr(optRes?.error || 'Could not load menu sizes')
        setOptions(optRes?.options || [])
        setSources(Array.isArray(optRes?.sources) ? optRes.sources : [])
        setBills(billRes?.bills || [])
        const init = {}
        const initP = {}
        for (const o of (optRes?.options || [])) { init[o.menu_item_id] = ''; initP[o.menu_item_id] = String(o.price ?? '') }
        setPrices(initP)
        // Pre-fill from the unlinked-sales shortfall or a FIX→Sold gap:
        // convert the missing bottles to the best-fit sale option (sealed
        // first, else largest peg).
        const gap = initialGap != null ? Number(initialGap) : (Number(row.unlinked_sales) || 0)
        const opts = optRes?.options || []
        if (gap > EPS && opts.length) {
          const sealed = opts.find((o) => !o.peg_size_ml) || opts[opts.length - 1]
          const sizeMl = sealed.peg_size_ml || (row.bottle_size_ml || 750)
          const btlMl = row.bottle_size_ml || 750
          if (initialGap == null) {
            init[sealed.menu_item_id] = String(Math.max(1, Math.ceil(gap * btlMl / sizeMl - EPS)))
          } else {
            // Whole bottles into the sealed/best option; the open-bottle ml
            // remainder goes to the pour box so the bill covers the exact gap.
            const wholeBtl = Math.floor(gap + EPS)
            if (wholeBtl > 0) init[sealed.menu_item_id] = String(Math.max(1, Math.ceil(wholeBtl * btlMl / sizeMl - EPS)))
            const fracMl = Math.round((gap - wholeBtl) * btlMl)
            if (fracMl > 0) setPourMl(String(fracMl))
          }
        }
        setQty(init)
      } catch (e) {
        if (alive) setErr(e.message || 'Load failed')
      }
    })()
    return () => { alive = false }
  }, [row.item_id, date])

  // Rate = operator's edited price when valid, else the menu price.
  const priceOf = (o) => {
    const p = parseFloat(prices[o.menu_item_id])
    return Number.isFinite(p) && p > 0 ? p : (Number(o.price) || 0)
  }
  const bump = (o, d) => setQty((m) => {
    const cur = parseFloat(m[o.menu_item_id]) || 0
    const n = Math.max(0, Math.min(999, cur + d))
    return { ...m, [o.menu_item_id]: n ? String(n) : '' }
  })

  const lines = (options || [])
    .map((o) => ({ menu_item_id: o.menu_item_id, quantity: parseFloat(qty[o.menu_item_id]), unit_price: priceOf(o) }))
    .filter((l) => Number.isFinite(l.quantity) && l.quantity > 0)

  const preview = lines.reduce((s, l) => s + l.quantity * l.unit_price, 0)

  // Open-pour line — converts raw ml into a fractional line on the smallest
  // peg (sealed bottle if no pegs). The service accepts fractional qty; the
  // entered ₹ becomes the line's total via unit_price = amt ÷ qty.
  const pourN = parseFloat(pourMl)
  const pourAmtN = parseFloat(pourAmt)
  let pourLine = null
  if (Number.isFinite(pourN) && pourN > 0 && Number.isFinite(pourAmtN) && pourAmtN > 0) {
    const po = (options || [])
      .filter((o) => o.peg_size_ml).sort((a, b) => a.peg_size_ml - b.peg_size_ml)[0]
      || (options || []).find((o) => !o.peg_size_ml)
    const sz = po ? (po.peg_size_ml || po.bottle_size_ml || row.bottle_size_ml || 750) : 0
    if (po && sz > 0 && pourN <= sz * 999) {
      const q = pourN / sz
      pourLine = { menu_item_id: po.menu_item_id, quantity: q, unit_price: Math.round((pourAmtN / q) * 100) / 100 }
    }
  }
  const allLines = pourLine ? [...lines, pourLine] : lines

  const submit = async () => {
    if (locked) return
    if (!allLines.length) { setErr('Enter quantity for at least one size'); return }
    setBusy(true); setErr('')
    try {
      const res = await window.api.dailyRegister.createMissedSale({
        date, // eslint-disable-line — payload carries the register date
        itemId: row.item_id,
        lines: allLines.map(({ menu_item_id, quantity, unit_price }) => ({ menu_item_id, quantity, unit_price })),
        userId,
        paymentMethod: pay,
        pool: pool || null,
        sourceItemId: source || null,
      })
      if (!res?.success) { setErr(res?.error || 'Bill failed'); setBusy(false); return }
      toast.success(`Bill ${res.billNumber} · ${money(res.grandTotal)}`)
      onSaved?.(res)
    } catch (e) {
      setErr(e.message || 'Bill failed')
      setBusy(false)
    }
  }

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={`Bill — ${row.name}`}
      size="lg"
      footer={(
        <div className="flex items-center justify-between gap-3 w-full">
          <div className="text-sm text-gray-500">
            {allLines.length
              ? <>Est. <span className="text-xl font-black tabular-nums text-amber-700">{money(preview + (pourLine ? pourAmtN : 0))}</span> · tax added on bill</>
              : 'Pick peg or bottle qty'}
          </div>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
            <Button onClick={submit} disabled={busy || locked || !lines.length} loading={busy}>
              Create bill
            </Button>
          </div>
        </div>
      )}
    >
      <div className="space-y-4">
        <p className="text-sm text-gray-600">
          Sale missed in the rush? Create a paid bill here — stock Sold and revenue update.
          Use FIX only when stock is wrong for non-sale reasons (breakage, theft, count error).
        </p>
        {date !== todayStr() && (
          <div className="text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            Back-dated bill — lands on {fmtDate(date)}'s register even if that day is already verified or closed.
          </div>
        )}
        {err ? <div className="text-sm text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2">{err}</div> : null}
        {options == null ? (
          <div className="py-6 text-center text-sm text-gray-400">Loading sizes…</div>
        ) : options.length === 0 ? (
          <div className="py-4 text-sm text-amber-700 bg-amber-50 border border-amber-100 rounded-lg px-3">
            No menu peg/bottle linked to this brand. Add sizes under Menu first.
          </div>
        ) : (
          <div className="border border-gray-100 rounded-xl divide-y divide-gray-50 overflow-hidden max-h-72 overflow-y-auto">
            {options.map((o) => (
              <div key={o.menu_item_id} className="flex items-center gap-2 px-3 py-2">
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-semibold text-gray-800">{o.unit_label}</div>
                  <div className="text-xs text-gray-400 truncate">{o.name}</div>
                </div>
                {/* Rate — editable for this bill only; off-menu rates stamp
                    price_overridden on the bill line automatically. */}
                <div className="flex items-center border border-gray-200 rounded-lg overflow-hidden flex-shrink-0 bg-white"
                  title="Price per unit — edit for this bill only (menu price stays unchanged)">
                  <span className="pl-1.5 text-xs font-bold text-gray-400">₹</span>
                  <input
                    type="number" min="0" step="any" inputMode="decimal"
                    disabled={locked || busy}
                    value={prices[o.menu_item_id] ?? ''}
                    onChange={(e) => setPrices((p) => ({ ...p, [o.menu_item_id]: e.target.value }))}
                    className={`w-16 py-1.5 text-sm font-mono text-right outline-none ${priceOf(o) !== (Number(o.price) || 0) ? 'text-amber-700 font-bold' : 'text-gray-700'}`}
                  />
                </div>
                <div className="flex items-center gap-1 flex-shrink-0">
                  <button type="button" disabled={locked || busy} onClick={() => bump(o, -1)}
                    className="w-7 h-7 rounded-md border border-gray-200 text-gray-500 font-bold hover:bg-gray-100 disabled:opacity-40">−</button>
                  <input
                    type="number" min="0" step="1" inputMode="numeric"
                    disabled={locked || busy}
                    value={qty[o.menu_item_id] ?? ''}
                    onChange={(e) => setQty((q) => ({ ...q, [o.menu_item_id]: e.target.value }))}
                    placeholder="0"
                    className="w-12 px-1 py-1.5 text-sm font-mono text-center border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400"
                  />
                  <button type="button" disabled={locked || busy} onClick={() => bump(o, 1)}
                    className="w-7 h-7 rounded-md border border-amber-300 bg-amber-50 text-amber-700 font-bold hover:bg-amber-100 disabled:opacity-40">+</button>
                </div>
              </div>
            ))}
          </div>
        )}
        {/* Open pour — odd ml the menu pegs can't express ("45ml from the
            open bottle"). Posted as a fractional line on the smallest peg:
            stock drains the exact ml, the bill carries the price you set. */}
        {options != null && options.length > 0 && (
          <div className="flex items-center gap-2 rounded-xl border border-dashed border-amber-300 bg-amber-50/60 px-3 py-2">
            <span className="text-xs font-extrabold tracking-wider text-amber-700 uppercase flex-shrink-0">Open pour</span>
            <div className="flex items-center gap-1 flex-shrink-0">
              <input
                type="number" min="0" step="any" inputMode="decimal"
                disabled={locked || busy}
                value={pourMl}
                onChange={(e) => setPourMl(e.target.value)}
                placeholder="ml"
                className="w-20 px-2 py-1.5 text-sm font-mono text-right border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400 bg-white"
              />
              <span className="text-xs text-gray-400">ml</span>
            </div>
            <div className="flex items-center border border-gray-200 rounded-lg overflow-hidden bg-white flex-shrink-0"
              title="Total price for the pour — e.g. 45ml @ ₹120">
              <span className="pl-1.5 text-xs font-bold text-gray-400">₹</span>
              <input
                type="number" min="0" step="any" inputMode="decimal"
                disabled={locked || busy}
                value={pourAmt}
                onChange={(e) => setPourAmt(e.target.value)}
                placeholder="total"
                className="w-16 py-1.5 text-sm font-mono text-right outline-none"
              />
            </div>
            {pourLine
              ? <span className="text-xs font-semibold text-emerald-700 truncate">{num(pourN)}ml drains as a line of {money(pourAmtN)}</span>
              : (Number.isFinite(pourN) && pourN > 0) ? <span className="text-xs text-amber-600">set a ₹ total to include</span> : null}
          </div>
        )}
        {/* Pour source — which same-brand bottle the pegs actually drained.
            Applies to every line on this bill (missed-sale bills are single
            brand); changing it shifts stock + register Sold to that SKU's row. */}
        {sources.length > 0 && (
          <div className="flex items-center gap-2">
            <span className="text-xs font-extrabold tracking-wider text-gray-400 uppercase">Pours from</span>
            <select
              value={source}
              disabled={locked || busy}
              onChange={(e) => setSource(Number(e.target.value))}
              className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-bold border border-gray-200 rounded-lg outline-none focus:border-amber-400 bg-white text-gray-800"
            >
              {sources.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}{s.bottle_size_ml ? ` (${s.bottle_size_ml}ml)` : ''} · counter {num(s.counter_stock)}
                </option>
              ))}
            </select>
          </div>
        )}
        {/* Stock pool — force the sale onto TP (excise-tracked) or Non-TP
            stock. Auto leaves the house sell-order in charge (NTP first by
            default). Tag lands on the sale movements, works for back-dates. */}
        <div className="flex items-center gap-2">
          <span className="text-xs font-extrabold tracking-wider text-gray-400 uppercase">Pool</span>
          {[['', 'Auto'], ['tp', 'TP'], ['ntp', 'Non-TP']].map(([k, l]) => (
            <button
              key={k}
              type="button"
              disabled={locked || busy}
              onClick={() => setPool(k)}
              className={`px-2.5 py-1 text-xs font-bold rounded-lg border ${
                pool === k
                  ? k === 'tp' ? 'bg-indigo-600 text-white border-indigo-600'
                    : k === 'ntp' ? 'bg-rose-600 text-white border-rose-600'
                    : 'bg-gray-900 text-white border-gray-900'
                  : 'bg-white text-gray-600 border-gray-200'
              }`}
            >{l}</button>
          ))}
          <span className="text-xs text-gray-400">which stock this sale drains</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs font-extrabold tracking-wider text-gray-400 uppercase">Pay</span>
          {['cash', 'upi', 'card'].map((m) => (
            <button
              key={m}
              type="button"
              disabled={locked || busy}
              onClick={() => setPay(m)}
              className={`px-2.5 py-1 text-xs font-bold rounded-lg border ${
                pay === m ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-600 border-gray-200'
              }`}
            >{m.toUpperCase()}</button>
          ))}
        </div>
        <div>
          <div className="text-xs font-extrabold tracking-wider text-gray-400 uppercase mb-1.5">
            Today&apos;s bills for this brand
          </div>
          {!bills.length ? (
            <div className="text-xs text-gray-400 py-2">No bills attributed yet on {fmtDate(date)}.</div>
          ) : (
            <div className="max-h-36 overflow-y-auto border border-gray-100 rounded-xl divide-y divide-gray-50">
              {bills.map((b) => (
                <div key={b.id} className={`flex items-center gap-2 px-3 py-1.5 text-xs ${b.is_voided ? 'opacity-50 line-through' : ''}`}>
                  <span className="font-mono font-semibold text-gray-700">{b.bill_number}</span>
                  {b.pool ? (
                    <span
                      className={`px-1 py-0.5 rounded text-[9px] font-extrabold ${b.pool === 'ntp' ? 'bg-purple-100 text-purple-700' : b.pool === 'mixed' ? 'bg-indigo-100 text-indigo-700' : 'bg-teal-100 text-teal-700'}`}
                      title={b.pool === 'ntp' ? 'This brand sold from non-TP stock' : b.pool === 'mixed' ? 'Split TP + non-TP stock' : 'This brand sold from TP stock'}
                    >{b.pool.toUpperCase()}</span>
                  ) : null}
                  <span className="text-gray-400">{b.sizes}</span>
                  {b.sources ? <span className="text-gray-300 truncate max-w-[9rem]" title={`Poured from ${b.sources}`}>· {b.sources}</span> : null}
                  <span className="ml-auto font-mono text-gray-800">{money(b.amount || b.grand_total)}</span>
                  {b.is_voided ? (
                    isOwner && (
                      <button
                        type="button"
                        title="Restore this bill — undo a wrong void (owner PIN required)"
                        onClick={() => { setVoidFor({ ...b, mode: 'restore' }); setVPin(''); setVReason('') }}
                        className="text-[10px] font-bold text-emerald-600 border border-emerald-200 rounded-md px-1.5 py-0.5 hover:bg-emerald-50 flex-shrink-0"
                      >Restore</button>
                    )
                  ) : (
                    <button
                      type="button"
                      disabled={!isOwner || vBusy}
                      title={isOwner ? 'Void this bill (owner PIN required)' : 'Owner only'}
                      onClick={() => { setVoidFor({ ...b, mode: 'void' }); setVPin(''); setVReason('') }}
                      className="text-[10px] font-bold text-rose-600 border border-rose-200 rounded-md px-1.5 py-0.5 hover:bg-rose-50 disabled:opacity-40 disabled:cursor-not-allowed flex-shrink-0"
                    >Void</button>
                  )}
                </div>
              ))}
            </div>
          )}
          {voidFor && (
            <div className="mt-2 rounded-xl border border-rose-200 bg-rose-50/60 p-3">
              <div className={`text-xs font-bold mb-2 ${voidFor.mode === 'restore' ? 'text-emerald-800' : 'text-rose-800'}`}>
                {voidFor.mode === 'restore' ? 'Restore' : 'Void'} {voidFor.bill_number} — {txnPin ? 'transaction' : 'owner'} PIN required
              </div>
              <div className="flex items-center gap-2">
                <input
                  autoFocus type="password" inputMode="numeric" maxLength={4} value={vPin}
                  onChange={(e) => setVPin(e.target.value.replace(/\D/g, ''))}
                  onKeyDown={(e) => e.key === 'Enter' && doVoid()}
                  placeholder="PIN"
                  className="w-24 px-3 py-2 border border-rose-200 rounded-lg text-sm font-mono text-center outline-none focus:border-rose-400"
                />
                <input
                  value={vReason}
                  onChange={(e) => setVReason(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && doVoid()}
                  placeholder="Reason (optional)"
                  className="flex-1 px-3 py-2 border border-rose-200 rounded-lg text-sm outline-none focus:border-rose-400"
                />
                <button
                  type="button" onClick={doVoid} disabled={vBusy}
                  className={`px-3 py-2 rounded-lg text-xs font-bold text-white disabled:opacity-40 ${voidFor.mode === 'restore' ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-rose-600 hover:bg-rose-700'}`}
                >{vBusy ? 'Working…' : voidFor.mode === 'restore' ? 'Restore' : 'Void'}</button>
                <button type="button" onClick={() => setVoidFor(null)} className="text-xs font-semibold text-gray-500 hover:text-gray-700">Cancel</button>
              </div>
              <div className="mt-2">
                <AskOwnerButton
                  kind={voidFor.mode === 'restore' ? 'bill_unvoid' : 'bill_void'}
                  payload={{ billId: voidFor.id, reason: vReason || null }}
                  onSent={() => setVoidFor(null)}
                  compact
                />
              </div>
            </div>
          )}
        </div>
      </div>
    </Modal>
  )
}

// ---------------------------------------------------------------------------
// QuickReceiveModal — chalan arrived: bottles straight into godown from the
// register row. TP = purchase-tracked stock, NTP = direct/exempt pool.
// ---------------------------------------------------------------------------
function QuickReceiveModal({ row, date, defaultPool, userId, onClose, onSaved }) {
  const toast = useToast()
  const t = useT()
  const [qty, setQty] = useState('')
  const [pool, setPool] = useState(defaultPool === 'tp' ? 'tp' : 'ntp')
  const [tpNo, setTpNo] = useState('')
  const [tpDt, setTpDt] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async () => {
    const q = parseFloat(qty)
    if (!Number.isFinite(q) || q <= 0) { toast.error(t('dreg.enterBottlesReceived')); return }
    setBusy(true)
    const res = await window.api.dailyRegister.quickReceive({
      itemId: row.item_id, qty: q, pool, tpNumber: tpNo, tpDate: tpDt, userId, note, date,
    })
    setBusy(false)
    if (res?.success) { toast.success(`${num(q)} × ${row.name} ${t('dreg.toGodown')} (${pool.toUpperCase()})`); onSaved() }
    else toast.error(res?.error || t('dreg.receiveFailed'))
  }

  return (
    <Modal isOpen onClose={onClose} title={`Receive — ${row.name}`} size="sm"
      footer={<>
        <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button onClick={submit} loading={busy}>{t('dreg.receive')}</Button>
      </>}>
      <div className="space-y-4">
        {date && date !== todayStr() && (
          <div className="text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            Records on {fmtDate(date)}'s register — that day's In will show it.
          </div>
        )}
        <div className="flex items-center gap-2">
          <span className="text-xs font-extrabold tracking-wider text-gray-400 uppercase">Pool</span>
          {[['tp', 'TP (excise-tracked)'], ['ntp', 'Non-TP (direct)']].map(([k, l]) => (
            <button key={k} type="button" onClick={() => setPool(k)}
              className={`px-3 py-1.5 text-xs font-bold rounded-lg border ${pool === k
                ? k === 'tp' ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-rose-600 text-white border-rose-600'
                : 'bg-white text-gray-600 border-gray-200'}`}>{l}</button>
          ))}
        </div>
        <div>
          <div className="text-xs font-extrabold tracking-wider text-gray-400 uppercase mb-1.5">{t('dreg.enterBottlesReceived')}</div>
          <input
            autoFocus type="number" min="0" step="any" value={qty}
            onChange={(e) => setQty(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && submit()}
            placeholder={row.case_size ? `${row.case_size} = one case` : '0'}
            className="w-full px-3 py-2 border border-gray-200 rounded-lg text-lg font-mono font-bold text-right outline-none focus:border-amber-400"
          />
          {row.case_size ? <div className="text-xs text-gray-400 mt-1">case size {row.case_size} btl</div> : null}
        </div>
        {pool === 'tp' && (
          <div>
            <div className="grid grid-cols-2 gap-2">
              <input
                value={tpNo} onChange={(e) => setTpNo(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && submit()}
                placeholder="TP number"
                className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm font-mono outline-none focus:border-indigo-400"
              />
              <input
                type="date" value={tpDt} onChange={(e) => setTpDt(e.target.value)}
                title="TP date"
                className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm outline-none focus:border-indigo-400"
              />
            </div>
            {!tpNo.trim() && (
              <div className="mt-1.5 text-xs font-bold text-amber-600">
                No TP number — the excise register will show this receipt with a blank TP. Add it later via Purchases if needed.
              </div>
            )}
          </div>
        )}
        <input
          value={note} onChange={(e) => setNote(e.target.value)}
          placeholder="Note (invoice/chalan ref — optional)"
          className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm outline-none focus:border-amber-400"
        />
        <p className="text-xs text-gray-400">
          Writes a stock-in movement to godown now. TP # saves on the movement
          itself — it shows in the excise register's TP column even without a Purchases entry.
        </p>
      </div>
    </Modal>
  )
}

// ---------------------------------------------------------------------------
// RecordOutModal — non-sale outward write-off: breakage, leak, staff, sample.
// ---------------------------------------------------------------------------
const OUT_REASONS = [
  ['breakage', 'Breakage'], ['wastage', 'Wastage'], ['damaged', 'Damaged'],
  ['staff_drink', 'Staff drink'], ['sample', 'Sample/comp'], ['spoilage', 'Spoilage'], ['other', 'Other'],
]
function RecordOutModal({ row, date, userId, onClose, onSaved }) {
  const toast = useToast()
  const t = useT()
  const [qty, setQty] = useState('')
  const [reason, setReason] = useState('breakage')
  const [source, setSource] = useState('counter')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async () => {
    const q = parseFloat(qty)
    if (!Number.isFinite(q) || q <= 0) { toast.error(t('dreg.enterQtyOut')); return }
    setBusy(true)
    const res = await window.api.dailyRegister.recordOut({
      itemId: row.item_id, qty: q, reason, source, userId, note, date,
    })
    setBusy(false)
    if (res?.success) { toast.success(`${num(q)} × ${row.name} ${t('dreg.outWord')} (${reason})`); onSaved() }
    else toast.error(res?.error || t('dreg.outFailed'))
  }

  return (
    <Modal isOpen onClose={onClose} title={`Out — ${row.name}`} size="sm"
      footer={<>
        <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="danger" onClick={submit} loading={busy}>{t('dreg.recordOut')}</Button>
      </>}>
      <div className="space-y-4">
        {date && date !== todayStr() && (
          <div className="text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            Records on {fmtDate(date)}'s register — that day's Outs will show it.
          </div>
        )}
        <div>
          <div className="text-xs font-extrabold tracking-wider text-gray-400 uppercase mb-1.5">Reason</div>
          <div className="flex flex-wrap gap-1.5">
            {OUT_REASONS.map(([k, l]) => (
              <button key={k} type="button" onClick={() => setReason(k)}
                className={`px-2.5 py-1 text-xs font-bold rounded-lg border ${reason === k ? 'bg-rose-600 text-white border-rose-600' : 'bg-white text-gray-600 border-gray-200'}`}>{l}</button>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs font-extrabold tracking-wider text-gray-400 uppercase">From</span>
          {[['counter', 'Counter'], ['store', 'Godown']].map(([k, l]) => (
            <button key={k} type="button" onClick={() => setSource(k)}
              className={`px-3 py-1.5 text-xs font-bold rounded-lg border ${source === k ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-600 border-gray-200'}`}>{l}</button>
          ))}
        </div>
        <div>
          <div className="text-xs font-extrabold tracking-wider text-gray-400 uppercase mb-1.5">{t('dreg.outWord')}</div>
          <input
            autoFocus type="number" min="0" step="any" value={qty}
            onChange={(e) => setQty(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && submit()}
            placeholder="0"
            className="w-full px-3 py-2 border border-gray-200 rounded-lg text-lg font-mono font-bold text-right outline-none focus:border-amber-400"
          />
        </div>
        <input
          value={note} onChange={(e) => setNote(e.target.value)}
          placeholder="Note — what happened (optional)"
          className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm outline-none focus:border-amber-400"
        />
      </div>
    </Modal>
  )
}

// ---------------------------------------------------------------------------
// VerifySheet — what verify actually stamps: pending counts, open variances,
// unlinked sales. One honest look before the day is signed.
// ---------------------------------------------------------------------------
function VerifySheet({ items, warnings, busy, onConfirm, onClose }) {
  const t = useT()
  const pending = items.filter((r) => !r.verification || r.verification.status === 'draft').length
  const openVar = items.filter((r) => r.verification && nz(r.verification.variance) && r.verification.status === 'draft').length
  const unlinked = warnings.unlinked_sales?.length || 0
  const tpTotal = items.reduce((s, r) => s + (Number(r.tp_pool) || 0), 0)
  const ntpTotal = items.reduce((s, r) => s + (Number(r.ntp_pool) || 0), 0)
  return (
    <Modal isOpen onClose={onClose} title="Verify this day?" size="sm"
      footer={<>
        <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button onClick={onConfirm} loading={busy} icon={ClipboardCheck}>{t('dreg.verifyDay')}</Button>
      </>}>
      <div className="space-y-3 text-sm">
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-lg border border-gray-200 px-3 py-2">
            <div className="text-xs font-extrabold tracking-widest text-gray-400 uppercase">Counted</div>
            <div className="text-lg font-extrabold">{items.length - pending}<span className="text-xs text-gray-400 font-semibold">/{items.length}</span></div>
          </div>
          <div className={`rounded-lg border px-3 py-2 ${pending ? 'border-amber-200 bg-amber-50' : 'border-emerald-200 bg-emerald-50'}`}>
            <div className="text-xs font-extrabold tracking-widest text-gray-400 uppercase">{t('dreg.pendingCounts')}</div>
            <div className={`text-lg font-extrabold ${pending ? 'text-amber-700' : 'text-emerald-700'}`}>{pending}</div>
          </div>
          <div className={`rounded-lg border px-3 py-2 ${openVar ? 'border-red-200 bg-red-50' : 'border-emerald-200 bg-emerald-50'}`}>
            <div className="text-xs font-extrabold tracking-widest text-gray-400 uppercase">{t('dreg.openVariances')}</div>
            <div className={`text-lg font-extrabold ${openVar ? 'text-red-700' : 'text-emerald-700'}`}>{openVar}</div>
          </div>
          <div className={`rounded-lg border px-3 py-2 ${unlinked ? 'border-amber-200 bg-amber-50' : 'border-gray-200'}`}>
            <div className="text-xs font-extrabold tracking-widest text-gray-400 uppercase">{t('dreg.unlinkedSales')}</div>
            <div className={`text-lg font-extrabold ${unlinked ? 'text-amber-700' : ''}`}>{unlinked}</div>
          </div>
        </div>
        <div className="text-xs text-gray-500 border-t border-gray-100 pt-2">
          Closing pools — <span className="font-semibold text-indigo-700">TP {num(tpTotal)}</span> · <span className="font-semibold text-rose-600">Non-TP {num(ntpTotal)}</span> btl
        </div>
        {pending > 0 && <p className="text-xs text-amber-700">Uncounted rows verify at their system closing — “Count rest = sys” first if you want them counted properly.</p>}
      </div>
    </Modal>
  )
}

// KPI tile — the five numbers the day book answers at a glance. THICK but
// short: heavy 6px colour edge + black weight values, compact height.
function Kpi({ label, value, sub, bar = 'border-l-slate-400', money: isMoney, valCls = 'text-slate-900' }) {
  return (
    <div className={`rounded-xl px-4 py-3 border-2 border-slate-200 bg-white shadow-sm border-l-[6px] ${bar}`}>
      <div className="text-xs font-black tracking-[0.14em] text-slate-500 uppercase">{label}</div>
      <div className={`mt-1 font-black tabular-nums tracking-tight leading-none ${valCls} ${isMoney ? 'text-xl' : 'text-2xl'}`}>{value}</div>
      <div className="mt-1 text-xs text-slate-400 font-semibold truncate">{sub}</div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// DayBillsModal — every bill tied to this register day (POS + missed-sale).
// This is the "delete a wrong bill" path: void is owner-PIN-gated and keeps
// the audit trail (bill stays, flagged voided), matching EodPanel's rule.
// ---------------------------------------------------------------------------
function DayBillsModal({ date, locked, isOwner, onClose, onChanged }) {
  const toast = useToast()
  const t = useT()
  const { user } = useAuthStore()
  const [bills, setBills] = useState(null)
  const [voidFor, setVoidFor] = useState(null)   // bill row being voided
  const [pin, setPin] = useState('')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  // Payment-method fix — mis-tagged cash/card/UPI gets corrected where the
  // bill is actually spotted. Same audited IPC the EOD verify card uses;
  // the global pinGate collects the owner PIN before the write lands.
  const [fixFor, setFixFor] = useState(null)     // bill id with the method picker open
  const [fixNote, setFixNote] = useState('')
  const [fixBusy, setFixBusy] = useState(false)
  const [txnPin, setTxnPin] = useState(false)

  useEffect(() => {
    window.api?.settings?.hasTxnPin?.().then(r => setTxnPin(!!r?.configured)).catch(() => {})
  }, [])

  const refresh = async () => {
    try {
      const res = await window.api.billing.getByDateRange(date, date)
      setBills(Array.isArray(res) ? res : (res?.bills || []))
    } catch (e) {
      toast.error(e.message || t('dreg.failedLoadRegister')); setBills([])
    }
  }
  useEffect(() => { refresh() }, [date])

  // voidFor.mode: 'void' (default) or 'restore' — restore un-does a wrong
  // void: stock re-deducts, the synthetic void refunds cancel, the bill
  // counts again. Both owner-PIN gated, verified in the main process.
  const doVoid = async () => {
    if (!/^\d{4}$/.test(pin)) { toast.error(t('dreg.enterPin')); return }
    setBusy(true)
    try {
      const restore = voidFor.mode === 'restore'
      const reopen = !restore && !!voidFor.reopen
      const r = restore
        ? await window.api.billing.unvoidBill(voidFor.id, pin, reason || null)
        : await window.api.billing.voidBill(voidFor.id, pin, reason || null, reopen)
      if (!r?.success) { toast.error(r?.error || (restore ? t('dreg.restoreFailed') : t('dreg.voidFailed'))); setBusy(false); return }
      toast.success(restore ? `${voidFor.bill_number} ${t('dreg.restored')}` : reopen ? `${voidFor.bill_number} voided — order reopened for re-billing` : `${voidFor.bill_number} ${t('dreg.voided')}`)
      setVoidFor(null); setPin(''); setReason('')
      await refresh()
      onChanged()
    } catch (e) { toast.error(e.message); setBusy(false) }
  }

  const fixMethod = async (b, method) => {
    if (fixBusy) return
    setFixBusy(true)
    try {
      const r = await window.api.billing.updatePaymentMethod(b.id, method, user?.id || null, fixNote.trim() || 'Bills book correction')
      if (!r?.success) { toast.error(r?.error || 'Correction failed') }
      else {
        toast.success(`${b.bill_number} → ${method.toUpperCase()}`)
        setFixFor(null); setFixNote('')
        await refresh()
        onChanged()
      }
    } catch (e) { toast.error(e.message) }
    setFixBusy(false)
  }

  const list = (bills || []).slice().sort((a, b) => String(b.billed_at || '').localeCompare(String(a.billed_at || '')))

  return (
    <Modal isOpen onClose={onClose} title={`Bills — ${fmtDate(date)}`} size="3xl">
      {bills == null ? (
        <div className="py-8 text-center text-sm text-slate-400">Loading…</div>
      ) : list.length === 0 ? (
        <div className="py-8 text-center text-sm text-slate-400">No bills on this day.</div>
      ) : (
        <div className="max-h-[7] overflow-auto divide-y divide-slate-100 -mx-1">
          {list.map((b) => {
            const voided = !!Number(b.is_voided)
            const canFix = isOwner && !voided && b.khata_status !== 'pending'
            return (
              <div key={b.id}>
              <div className={`px-1 py-2 flex items-center gap-3 ${voided ? 'opacity-50' : ''}`}>
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-bold text-slate-800 truncate">
                    {b.bill_number}
                    {b.pool ? (
                      <span
                        className={`ml-1.5 px-1 py-0.5 rounded text-[9px] font-extrabold align-middle ${b.pool === 'ntp' ? 'bg-purple-100 text-purple-700' : b.pool === 'mixed' ? 'bg-indigo-100 text-indigo-700' : 'bg-teal-100 text-teal-700'}`}
                        title={b.pool === 'ntp' ? 'Liquor lines sold from non-TP stock' : b.pool === 'mixed' ? 'Liquor lines split TP + non-TP' : 'Liquor lines sold from TP stock'}
                      >{b.pool.toUpperCase()}</span>
                    ) : null}
                    {b.table_number ? <span className="ml-1.5 text-xs font-semibold text-slate-400">T-{b.table_number}</span> : null}
                  </div>
                  <div className="text-xs text-slate-400">
                    {String(b.billed_at || '').slice(11, 16) || '—'} · {canFix ? (
                      <button type="button"
                        onClick={() => { setFixFor(fixFor === b.id ? null : b.id); setFixNote('') }}
                        title="Fix the payment method — owner only, PIN asked"
                        className="font-bold text-slate-500 underline decoration-dotted underline-offset-2 hover:text-amber-600"
                      >{String(b.payment_method || '—').toUpperCase()}</button>
                    ) : String(b.payment_method || '—').toUpperCase()}
                    {voided ? ' · VOID' : ''}
                  </div>
                </div>
                <div className="text-sm font-bold tabular-nums text-slate-800">{money(b.grand_total)}</div>
                {voided ? (
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <span className="text-xs font-black uppercase tracking-wider text-rose-400">Voided</span>
                    {isOwner && (
                      <button
                        type="button"
                        title="Restore this bill — undo a wrong void (owner PIN required)"
                        onClick={() => { setVoidFor({ ...b, mode: 'restore' }); setPin(''); setReason('') }}
                        className="text-xs font-bold text-emerald-600 border border-emerald-200 rounded-lg px-2 py-1 hover:bg-emerald-50"
                      >Restore</button>
                    )}
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={!isOwner || (locked && !isOwner)}
                    title={isOwner ? 'Void this bill (owner PIN required)' : 'Owner only'}
                    onClick={() => { setVoidFor({ ...b, mode: 'void', reopen: false }); setPin(''); setReason('') }}
                    className="text-xs font-bold text-rose-600 border border-rose-200 rounded-lg px-2 py-1 hover:bg-rose-50 disabled:opacity-40 disabled:cursor-not-allowed"
                  >Void</button>
                )}
              </div>
              {fixFor === b.id && canFix && (
                <div className="mx-1 mb-2 p-2.5 bg-amber-50 border border-amber-200 rounded-lg space-y-2">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wide">Actually paid by:</span>
                    {['cash', 'card', 'upi'].map((m) => (
                      <button key={m} type="button" disabled={fixBusy}
                        onClick={() => m !== b.payment_method && fixMethod(b, m)}
                        title={m === b.payment_method ? 'current method' : `Mark as ${m.toUpperCase()}`}
                        className={`px-2 py-1 rounded text-[11px] font-extrabold uppercase border transition-colors disabled:opacity-40 ${m === b.payment_method ? 'bg-slate-800 text-white border-slate-800' : 'bg-white text-slate-500 border-slate-200 hover:border-amber-400 hover:text-amber-700'}`}
                      >{m}</button>
                    ))}
                  </div>
                  <input value={fixNote} onChange={(e) => setFixNote(e.target.value)}
                    placeholder="Note for the audit log — e.g. customer actually paid UPI"
                    className="w-full px-2.5 py-1.5 text-xs border border-amber-200 rounded-lg bg-white focus:border-amber-500 outline-none" />
                </div>
              )}
              </div>
            )
          })}
        </div>
      )}

      {voidFor && (
        <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50/60 p-3">
          <div className={`text-xs font-bold mb-2 ${voidFor.mode === 'restore' ? 'text-emerald-800' : 'text-rose-800'}`}>
            {voidFor.mode === 'restore' ? 'Restore' : 'Void'} {voidFor.bill_number} — {txnPin ? 'transaction' : 'owner'} PIN required
          </div>
          <div className="flex items-center gap-2">
            <input
              autoFocus type="password" inputMode="numeric" maxLength={4} value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
              onKeyDown={(e) => e.key === 'Enter' && doVoid()}
              placeholder="PIN"
              className="w-24 px-3 py-2 border border-rose-200 rounded-lg text-sm font-mono text-center outline-none focus:border-rose-400"
            />
            <input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && doVoid()}
              placeholder="Reason (optional)"
              className="flex-1 px-3 py-2 border border-rose-200 rounded-lg text-sm outline-none focus:border-rose-400"
            />
            {voidFor.mode === 'void' && (
              <label className="flex items-center gap-1.5 text-[11px] font-bold text-amber-700 whitespace-nowrap cursor-pointer select-none"
                title="Void this bill and reopen its order for correction — the next bill links back to this one">
                <input
                  type="checkbox"
                  checked={!!voidFor.reopen}
                  onChange={() => setVoidFor(v => ({ ...v, reopen: !v.reopen }))}
                  className="accent-amber-600"
                />
                Re-bill
              </label>
            )}
            <Button variant={voidFor.mode === 'restore' ? 'primary' : 'danger'} size="sm" onClick={doVoid} loading={busy}>
              {voidFor.mode === 'restore' ? 'Restore bill' : voidFor.reopen ? 'Void & re-bill' : 'Void bill'}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setVoidFor(null)} disabled={busy}>Cancel</Button>
          </div>
          <div className="mt-2">
            <AskOwnerButton
              kind={voidFor.mode === 'restore' ? 'bill_unvoid' : 'bill_void'}
              payload={{ billId: voidFor.id, reason: reason || null, reopen: !!voidFor.reopen }}
              onSent={() => setVoidFor(null)}
              compact
            />
          </div>
        </div>
      )}
    </Modal>
  )
}

// ---------------------------------------------------------------------------
// grpRx — a group's optional `match` field is a case-insensitive regex on
// item names ('grand\s*master'); a bad pattern degrades to manual-only.
const grpRx = (pat) => { try { return pat ? new RegExp(pat, 'i') : null } catch (_) { return null } }
// Rows label by display_name ('GM Melon 180ml'); the full inventory name
// rides in legal_name — a match pattern has to see both.
const grpRowText = (r) => `${r.name || ''} ${r.legal_name || ''} ${r.parent_name || ''}`

// grpAddTo / grpRemoveFrom — shared membership juggling. Manual groups carry
// the id in item_ids; match groups add by clearing excluded_ids and remove by
// writing it, so the regex keeps auto-joining future SKUs.
const grpAddTo = (g, iid, autoHas) => {
  const ids = new Set(g.item_ids || [])
  const ex = new Set(g.excluded_ids || [])
  ex.delete(iid); if (!autoHas) ids.add(iid)
  return { ...g, item_ids: [...ids], excluded_ids: [...ex] }
}
const grpRemoveFrom = (g, iid, autoHas) => {
  const ids = new Set(g.item_ids || [])
  const ex = new Set(g.excluded_ids || [])
  ids.delete(iid); if (autoHas) ex.add(iid)
  return { ...g, item_ids: [...ids], excluded_ids: [...ex] }
}
// effIds — local copy of the effective-membership rule so modals can compute
// "is this item in any group" without the register row set.
const effIds = (g, items) => {
  const s = new Set(g.item_ids || [])
  const rx = grpRx(g.match)
  if (rx && items) for (const i of items) if (rx.test(grpRowText(i))) s.add(i.item_id)
  for (const x of g.excluded_ids || []) s.delete(x)
  return s
}

// ---------------------------------------------------------------------------
// GroupEditorModal — save a named set of brands as a register filter.
// Groups persist in settings.register_filter_groups (JSON [{id,name,item_ids,
// match?,excluded_ids?}]) — no schema change; membership keys on item_id so a
// group survives a brand dropping out of today's catalogue. A `match` group
// auto-joins every item whose name fits its pattern (new SKUs included);
// unticking an auto item writes it to excluded_ids.
// ---------------------------------------------------------------------------
function GroupEditorModal({ initial, onClose, onSave, onDelete, groups }) {
  const toast = useToast()
  const [items, setItems] = useState(null)
  const [name, setName] = useState(initial?.name || '')
  const [sel, setSel] = useState(() => new Set(initial?.ids || []))
  const [q, setQ] = useState('')
  const [saving, setSaving] = useState(false)
  const [moveOut, setMoveOut] = useState(true)

  // Auto set — catalogue items whose name fits this group's pattern.
  const auto = useMemo(() => {
    const rx = grpRx(initial?.match)
    if (!rx || !items) return new Set()
    return new Set(items.filter((i) => rx.test(grpRowText(i))).map((i) => i.item_id))
  }, [items, initial?.match])

  useEffect(() => {
    let alive = true
    window.api.dailyRegister.suggestCatalog()
      .then((r) => {
        if (!alive) return
        const its = r?.items || []
        setItems(its)
        // Match groups pre-tick every auto item — untick = exclude.
        if (initial?.match) {
          const rx = grpRx(initial.match)
          const ex = new Set(initial?.excluded || [])
          if (rx) setSel((s) => {
            const n = new Set(s)
            for (const i of its) if (rx.test(grpRowText(i)) && !ex.has(i.item_id)) n.add(i.item_id)
            return n
          })
        }
      })
      .catch(() => { if (alive) setItems([]) })
    return () => { alive = false }
  }, [])

  // Search both names — the label ('GM Melon') and the legal name
  // ('Grand Master's Melon') — or a pattern word the group was built on
  // can't be found in the picker.
  const shown = useMemo(() => (items || []).filter((i) => matches(q, i.name, i.legal_name, i.category)), [items, q])

  // Ungrouped set — items that are members of NO saved group. These are the
  // leftovers an operator sweeps into a group; unticked members of the group
  // being edited still sit in their own categories (they're 'in a group').
  const inAnyGroup = useMemo(() => {
    const u = new Set()
    for (const g of groups || []) for (const id of effIds(g, items)) u.add(id)
    return u
  }, [groups, items])
  const ungroupedShown = useMemo(
    () => shown.filter((i) => !inAnyGroup.has(i.item_id) && !sel.has(i.item_id)),
    [shown, inAnyGroup, sel],
  )

  const sections = useMemo(() => {
    const m = new Map()
    for (const i of shown) {
      const k = (i.category || 'Other').trim() || 'Other'
      if (!m.has(k)) m.set(k, [])
      m.get(k).push(i)
    }
    const cats = [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]))
    // Ticked items pin a 'Selected' section on top — group members stay
    // visible instead of being buried under their category headings.
    const picked = shown.filter((i) => sel.has(i.item_id))
    const head = []
    if (picked.length) head.push(['Selected', picked])
    if (ungroupedShown.length) head.push([`Ungrouped (${ungroupedShown.length})`, ungroupedShown])
    return [...head, ...cats]
  }, [shown, sel, ungroupedShown])

  // Master checkbox — scoped to the search-filtered rows; empty search = the
  // whole catalogue. Indeterminate when only some shown rows are ticked.
  const shownTicked = useMemo(() => shown.filter((i) => sel.has(i.item_id)).length, [shown, sel])
  const allShown = shown.length > 0 && shownTicked === shown.length
  const someShown = shownTicked > 0 && !allShown
  const setAllShown = (on) => setSel((s) => {
    const n = new Set(s)
    for (const i of shown) on ? n.add(i.item_id) : n.delete(i.item_id)
    return n
  })

  // Ticked items that already live in another group — saving with 'move' pulls
  // them out of those groups instead of double-joining them.
  const moveCandidates = useMemo(() => {
    if (!groups) return []
    const out = []
    for (const iid of sel) {
      for (const g of groups) {
        if (g.id === initial?.id) continue
        if (effIds(g, items).has(iid)) { out.push(iid); break }
      }
    }
    return out
  }, [sel, groups, items, initial?.id])

  const toggle = (id) => setSel((s) => {
    const n = new Set(s)
    n.has(id) ? n.delete(id) : n.add(id)
    return n
  })

  const save = async () => {
    const n = name.trim()
    if (!n) { toast.error('Name the group first'); return }
    if (!sel.size) { toast.error('Tick at least one brand'); return }
    setSaving(true)
    try {
      // Manual groups store every tick; match groups store only the diff —
      // extras in item_ids, unticked auto items in excluded_ids — so the
      // pattern keeps auto-joining future SKUs.
      await onSave({
        id: initial?.id || `g${Date.now().toString(36)}`,
        name: n,
        ...(initial?.match ? { match: initial.match } : {}),
        item_ids: [...sel].filter((x) => !auto.has(x)),
        excluded_ids: [...auto].filter((x) => !sel.has(x)),
      }, moveOut && moveCandidates.length ? moveCandidates : null)
    } catch (e) { toast.error(e.message || 'Could not save the group') }
    setSaving(false)
  }

  return (
    <Modal isOpen onClose={onClose} title={initial?.id ? 'Edit filter group' : 'New filter group'} size="md">
      <input
        autoFocus
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Group name — e.g. Premium whiskies"
        className="w-full px-3 py-2 mb-2 border border-slate-200 rounded-lg text-sm outline-none focus:border-amber-400"
      />
      <div className="relative mb-2">
        <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search brands to include…"
          className="w-full pl-8 pr-3 py-2 border border-slate-200 rounded-lg text-sm outline-none focus:border-amber-400"
        />
      </div>
      <label className="flex items-center gap-2.5 mb-2 px-1 cursor-pointer select-none">
        <input
          type="checkbox"
          ref={(el) => { if (el) el.indeterminate = someShown }}
          checked={allShown}
          onChange={(e) => setAllShown(e.target.checked)}
          className="accent-amber-600"
        />
        <span className="text-xs font-bold text-slate-600">
          Select all{q ? ` (${shown.length} shown)` : items ? ` (${items.length})` : ''}
        </span>
      </label>
      <div className="max-h-80 overflow-auto border border-slate-100 rounded-xl">
        {items == null ? (
          <div className="py-8 text-center text-sm text-slate-400">Loading items…</div>
        ) : shown.length === 0 ? (
          <div className="py-8 text-center text-sm text-slate-400">No brands match</div>
        ) : sections.map(([cat, rows]) => (
          <div key={cat}>
            <div className="px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-wide text-slate-400 bg-slate-50 sticky top-0">{cat}</div>
            {rows.map((i) => (
              <label key={i.item_id} className="flex items-center gap-2.5 px-3 py-2 hover:bg-amber-50/60 cursor-pointer border-b border-slate-50">
                <input type="checkbox" checked={sel.has(i.item_id)} onChange={() => toggle(i.item_id)} className="accent-amber-600" />
                <span className="flex-1 min-w-0 text-sm font-semibold text-slate-800 line-clamp-2">
                  {i.name}{i.bottle_size_ml ? <span className="text-xs font-normal text-slate-400"> · {i.bottle_size_ml}ml</span> : ''}
                </span>
                {auto.has(i.item_id) && (
                  <span className="text-[9px] font-extrabold uppercase tracking-wide text-violet-500 bg-violet-50 border border-violet-200 rounded px-1 py-px" title={`Auto-matched by “${initial?.match}” — new items with this name pattern join the group automatically`}>auto</span>
                )}
              </label>
            ))}
          </div>
        ))}
      </div>
      <div className="flex items-center justify-between gap-2 pt-3">
        <div className="text-xs text-slate-500">
          <b className="text-slate-700">{sel.size}</b> selected
          {initial?.match && auto.size > 0 && <span className="text-violet-500"> · {auto.size} auto</span>}
          {moveCandidates.length > 0 && (
            <label className="flex items-center gap-1.5 mt-1 cursor-pointer select-none text-amber-700 font-semibold">
              <input type="checkbox" checked={moveOut} onChange={(e) => setMoveOut(e.target.checked)} className="accent-amber-600" />
              Move {moveCandidates.length} item{moveCandidates.length > 1 ? 's' : ''} out of other groups
            </label>
          )}
        </div>
        <div className="flex gap-2">
          {onDelete && (
            <Button variant="ghost" size="sm" icon={Trash2} onClick={onDelete} className="text-rose-600">Delete</Button>
          )}
          <Button size="sm" onClick={save} loading={saving} disabled={items == null || !sel.size || !name.trim()}>Save group</Button>
        </div>
      </div>
    </Modal>
  )
}

// GroupPickModal — row ⋯ "Groups…": tick which groups hold this brand, or
// start a new group with it pre-ticked. Ticking a group MOVES the brand out of
// every other group by default — 'Keep in other groups' preserves multi-join.
function GroupPickModal({ row, groups, effOf, onToggle, onNew, onClose }) {
  const [keep, setKeep] = useState(false)
  const memberOf = groups.filter((g) => effOf(g).has(row.item_id)).map((g) => g.name)
  return (
    <Modal isOpen onClose={onClose} title={`Groups — ${row.name}`} size="sm">
      <div className="pb-2 text-xs text-slate-500">
        {memberOf.length ? <>In: <b className="text-slate-700">{memberOf.join(', ')}</b></> : <span className="italic">Ungrouped</span>}
      </div>
      {groups.length === 0 ? (
        <div className="py-6 text-center text-sm text-slate-400">No filter groups yet — create one below.</div>
      ) : (
        <div className="divide-y divide-slate-50 border border-slate-100 rounded-xl max-h-64 overflow-auto">
          {groups.map((g) => {
            const eff = effOf(g)
            return (
              <label key={g.id} className="flex items-center gap-2.5 px-3 py-2.5 hover:bg-amber-50/60 cursor-pointer">
                <input
                  type="checkbox"
                  checked={eff.has(row.item_id)}
                  onChange={(e) => onToggle(g.id, e.target.checked, keep)}
                  className="accent-amber-600"
                />
                <span className="flex-1 text-sm font-semibold text-slate-800">{g.name}</span>
                <span className="text-xs text-slate-400">{eff.size}</span>
              </label>
            )
          })}
        </div>
      )}
      <div className="flex items-center justify-between gap-2 pt-3">
        <label className="flex items-center gap-1.5 cursor-pointer select-none text-xs font-semibold text-slate-600" title="On: brand stays in its current groups too. Off (default): ticking a group moves it out of the others.">
          <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} className="accent-amber-600" />
          Keep in other groups
        </label>
        <Button variant="secondary" size="sm" icon={Plus} onClick={() => onNew(row)}>New group</Button>
      </div>
    </Modal>
  )
}

// ---------------------------------------------------------------------------
// AddItemModal — "+ Item": surface a brand that isn't tracked yet as a
// register row so it can be counted + billed without rebuilding the catalogue.
// ---------------------------------------------------------------------------
function AddItemModal({ userId, onClose, onSaved }) {
  const toast = useToast()
  const [list, setList] = useState(null)
  const [q, setQ] = useState('')
  const [busyId, setBusyId] = useState(null)
  useEffect(() => {
    let alive = true
    window.api.dailyRegister.suggestCatalog()
      .then((r) => { if (alive) setList((r?.items || []).filter((i) => !i.in_catalogue)) })
      .catch(() => { if (alive) setList([]) })
    return () => { alive = false }
  }, [])
  const shown = (list || []).filter((i) => matches(q, i.name, i.category))
  const add = async (i) => {
    setBusyId(i.item_id)
    try {
      const res = await window.api.dailyRegister.addItem({ itemId: i.item_id, userId })
      if (res?.success) {
        toast.success(res.already ? `${i.name} already tracked` : `${i.name} added to the register`)
        onSaved?.()
        onClose()
        return
      }
      toast.error(res?.errors?.[0] || res?.error || 'Could not add the item')
    } catch (e) { toast.error(e.message || 'Could not add the item') }
    setBusyId(null)
  }
  return (
    <Modal isOpen onClose={onClose} title="Add item to the register" size="md">
      <div className="relative mb-2">
        <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
        <input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search a brand to start tracking…"
          className="w-full pl-8 pr-3 py-2 border border-slate-200 rounded-lg text-sm outline-none focus:border-amber-400"
        />
      </div>
      <div className="max-h-80 overflow-auto border border-slate-100 rounded-xl divide-y divide-slate-50">
        {list == null ? (
          <div className="py-8 text-center text-sm text-slate-400">Loading items…</div>
        ) : shown.length === 0 ? (
          <div className="py-8 text-center text-sm text-slate-400">
            {list.length ? 'No untracked items match' : 'Every bar item is already tracked'}
          </div>
        ) : shown.map((i) => (
          <button
            key={i.item_id}
            type="button"
            disabled={busyId != null}
            onClick={() => add(i)}
            className="w-full text-left px-3 py-2.5 hover:bg-amber-50 flex items-center gap-3 disabled:opacity-50"
          >
            <span className="flex-1 min-w-0 text-sm font-semibold text-slate-800 line-clamp-2">
              {i.name}{i.bottle_size_ml ? <span className="text-xs font-normal text-slate-400"> · {i.bottle_size_ml}ml</span> : ''}
            </span>
            <span className="text-xs text-slate-400">{i.category}</span>
            <span className="text-xs font-bold text-amber-600">{busyId === i.item_id ? 'Adding…' : '+ Add'}</span>
          </button>
        ))}
      </div>
      <p className="mt-2 text-xs text-slate-400">
        Adds the item to the register for every day — it becomes countable and billable here.
      </p>
    </Modal>
  )
}

// ---------------------------------------------------------------------------
// Main screen
// ---------------------------------------------------------------------------
export function DailyReport() {
  const t = useT()
  const toast = useToast()
  const { user } = useAuthStore()
  const navigate = useNavigate()
  const isOwner = user?.role === 'owner'

  const [date, setDate] = useState(todayStr())
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState('')

  // view filters
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('all')
  const [family, setFamily] = useState('all')    // POS liquor family — same classifier the floor uses
  // Custom brand groups — user-saved item sets persisted in settings
  // (register_filter_groups). grpId 'all' = no group filter.
  const [grpId, setGrpId] = useState('all')
  const [filterGroups, setFilterGroups] = useState([])
  const [itemNames, setItemNames] = useState(null)   // Map item_id → 'display legal' text for match groups
  const [grpEdit, setGrpEdit] = useState(null)       // {id?, name, ids:Set} — editor open
  const [grpPickRow, setGrpPickRow] = useState(null) // row → ⋯ "Add to filter group…"
  const [segment, setSegment] = useState('all') // all | moved | discrepancies | needsCount
  const [book, setBook] = useState('day')       // day (merged) | counter | godown | total — which stock book the grid shows
  // Pool view filter — display-only: which pool holds stock end-of-day.
  // tp = excise-tracked · ntp = direct purchase. Never alters the math.
  const [poolSeg, setPoolSeg] = useState('all') // all | tp | ntp
  const [rowMenu, setRowMenu] = useState(null)   // item_id with open ⋯ actions menu
  const [selRow, setSelRow] = useState(null)     // item_id of the clicked/selected row — thick amber marker so the counter never loses their place
  // Expand: the table owns the screen — control/KPI/filter chrome hides until toggled back or Esc.
  const [expanded, setExpanded] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const exportRef = useRef(null)
  useEffect(() => {
    if (!exportOpen) return undefined
    const close = (e) => { if (exportRef.current && !exportRef.current.contains(e.target)) setExportOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [exportOpen])

  // Click anywhere outside a row's ⋯ menu closes it.
  useEffect(() => {
    if (rowMenu == null) return
    const close = (e) => { if (!e.target.closest('[data-rowmenu]')) setRowMenu(null) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [rowMenu])

  // Filter groups live in the settings KV — a missing/garbage value degrades
  // to "no groups" silently; the filter bar just hides the select options.
  // First run seeds the Grand Master auto group (match-regex, editable);
  // gm_group_seeded prevents it resurrecting if the user deletes it.
  useEffect(() => {
    const st = window.api.settings
    if (!st?.get) return
    Promise.all([st.get('register_filter_groups'), st.get('gm_group_seeded')])
      .then(([v, seeded]) => {
        let g = []
        try { g = JSON.parse(v || '[]') } catch (_) { /* corrupt value — ignore */ }
        if (!Array.isArray(g)) g = []
        g = g.filter((x) => x && x.id && Array.isArray(x.item_ids))
        if (seeded || g.some((x) => x && x.match)) { setFilterGroups(g); return }
        const next = [...g, { id: 'g-gm', name: 'Grand Master', match: 'grand\\s*master', item_ids: [], excluded_ids: [] }]
        setFilterGroups(next)
        st.set('register_filter_groups', JSON.stringify(next)).catch(() => {})
        st.set('gm_group_seeded', '1').catch(() => {})
      })
      .catch(() => {})
  }, [])

  // Match groups need names the day rows don't carry — the register labels
  // by display_name ('GM Melon') while the legal name lives on the
  // catalogue payload. Fetch the id → name map once, lazily.
  useEffect(() => {
    if (itemNames || !filterGroups.some((g) => g && g.match)) return
    window.api.dailyRegister.suggestCatalog()
      .then((r) => {
        const m = new Map()
        for (const i of (r?.items || [])) m.set(i.item_id, `${i.name || ''} ${i.legal_name || ''}`)
        setItemNames(m)
      })
      .catch(() => {})
  }, [filterGroups, itemNames])

  const saveGroups = async (next) => {
    setFilterGroups(next)
    try { await window.api.settings.set('register_filter_groups', JSON.stringify(next)) } catch (_) {}
  }

  const hideNonTp = useSettingsStore(s => s.getSetting('hide_non_tp')) === 'true'
  const [openBottles, setOpenBottles] = useState(false)
  // Journey columns (Open·Purch·Godown·→Ctr·Ctr op) — shown by default;
  // the Flow toggle can hide them when the counter wants a lean grid.
  const [showFlow, setShowFlow] = useState(true)
  const [collapsed, setCollapsed] = useState({})
  // KPI strip collapses to a one-line summary so the table owns the screen.
  const [kpiOpen, setKpiOpen] = useState(() => localStorage.getItem('hbd_dr_kpi') === '1')
  const toggleKpi = () => setKpiOpen((v) => {
    const n = !v
    try { localStorage.setItem('hbd_dr_kpi', n ? '1' : '0') } catch (_) { /* private mode */ }
    return n
  })

  // flows
  const [setupOpen, setSetupOpen] = useState(false)
  const [setupBusy, setSetupBusy] = useState(false)
  const [reasonModal, setReasonModal] = useState(null) // {row, physical}
  const [confirm, setConfirm] = useState(null)        // 'close' | 'reopen' | {fix: row}
  const [missedBill, setMissedBill] = useState(null)  // row → MissedBillModal
  const [missedBillDate, setMissedBillDate] = useState(null) // register date to bill to
  const [missedGap, setMissedGap] = useState(null)    // FIX→Sold prefill (bottles)
  const [shiftRow, setShiftRow] = useState(null)      // row → ShiftSaleModal
  const [billPickDate, setBillPickDate] = useState(null)     // prior-date item picker open
  const [pickSearch, setPickSearch] = useState('')
  const [recvModal, setRecvModal] = useState(null)    // row → QuickReceiveModal
  const [outModal, setOutModal] = useState(null)      // row → RecordOutModal
  const [billsOpen, setBillsOpen] = useState(false)   // day's register-bills list + void
  const [legendOpen, setLegendOpen] = useState(false) // '?' — what each column means
  const [verifyOpen, setVerifyOpen] = useState(false)
  const [addOpen, setAddOpen] = useState(false)   // "+ Item" — track a non-catalogue brand mid-count
  const cellRefs = useRef({})
  const scrollRef = useRef(null)    // register scrollport — menu-flip measures against it
  const reloadTimer = useRef(null)

  // Stale-response guard: rapid date nav fires overlapping loads — only the
  // LAST request may write state, or an older report overwrites the view.
  const loadSeq = useRef(0)
  const load = useCallback(async () => {
    const seq = ++loadSeq.current
    setLoading(true)
    try {
      const rep = await window.api.dailyRegister.getReport(date)
      if (seq === loadSeq.current) setData(rep)
    } catch (e) {
      if (seq === loadSeq.current) toast.error(e.message || 'Failed to load register')
    }
    if (seq === loadSeq.current) setLoading(false)
  }, [date])

  useEffect(() => { load() }, [load])
  // Cross-window refresh + writes nudge (debounced so rapid saves don't flicker).
  useEffect(() => {
    if (!window.api.dailyRegister?.onChanged) return undefined
    return window.api.dailyRegister.onChanged(() => {
      clearTimeout(reloadTimer.current)
      reloadTimer.current = setTimeout(load, 400)
    })
  }, [load])
  // Kill any pending debounced reload when the screen unmounts.
  useEffect(() => () => clearTimeout(reloadTimer.current), [])

  // Live sync — a POS bill or Bar Stock commit elsewhere nudges the register
  // too (service-changed fires on every stock/money commit).
  useServiceChanged(load)

  const status = data?.report_status || 'draft'
  const locked = status === 'closed'
  const items = data?.items || []
  const warnings = data?.warnings || {}
  const vs = data?.verification_summary || {}

  // Family falls back to the brand name when the item's category isn't a
  // family word (e.g. 'IMFL' shelves) — same text rules as the POS rail.
  const famOf = (r) => normalizeLiquorFamily(
    r.category && r.category !== 'Other' ? r.category : r.name)

  // Effective membership of a group: regex-matched ids ∪ manual
  // item_ids − excluded_ids. The pattern runs against the catalogue name
  // map (display + legal name), so a new SKU joins the moment it exists —
  // and rows only need their item_id to land in the set.
  const groupEff = useCallback((g) => {
    const s = new Set(g?.item_ids || [])
    const rx = grpRx(g?.match)
    if (rx) {
      if (itemNames) for (const [id, t] of itemNames) { if (rx.test(t)) s.add(id) }
      else for (const r of items) if (rx.test(grpRowText(r))) s.add(r.item_id)
    }
    for (const x of (g?.excluded_ids || [])) s.delete(x)
    return s
  }, [items, itemNames])

  // Active group's membership as a Set — null when 'all' or the group was
  // deleted out from under the select (shows everything rather than nothing).
  const grpSet = useMemo(() => {
    if (grpId === 'all') return null
    // '__ungrouped' — items that belong to no saved group; lets the operator
    // sweep leftover brands into groups before closing the day.
    if (grpId === '__ungrouped') {
      const u = new Set()
      for (const g of filterGroups) for (const id of groupEff(g)) u.add(id)
      const none = new Set()
      for (const r of items) if (!u.has(r.item_id)) none.add(r.item_id)
      return none
    }
    const g = filterGroups.find((x) => x.id === grpId)
    return g ? groupEff(g) : null
  }, [grpId, filterGroups, groupEff, items])

  // autoHasFor — does a match group's regex already cover this item? Used by
  // grpAddTo/grpRemoveFrom so moves write excluded_ids only when needed.
  const autoHasFor = useCallback((g, iid) => {
    const rx = grpRx(g?.match)
    if (!rx) return false
    return itemNames
      ? rx.test(itemNames.get(iid) || '')
      : items.some((r) => r.item_id === iid && rx.test(grpRowText(r)))
  }, [itemNames, items])

  // item_id → first matching saved-group name — drives the bold sub-brand
  // blocks inside each section (Grand Master, etc.). First group wins when
  // an item sits in more than one.
  const grpOf = useMemo(() => {
    const m = new Map()
    for (const g of filterGroups) {
      for (const id of groupEff(g)) if (!m.has(id)) m.set(id, g.name)
    }
    return m
  }, [filterGroups, groupEff])

  const filtered = useMemo(() => items.filter((r) => {
    if (category !== 'all' && r.category_key !== category) return false
    if (family !== 'all' && famOf(r) !== family) return false
    if (grpSet && !grpSet.has(r.item_id)) return false
    if (!matches(search, r.name, r.category, r.bottle_size_ml ? `${r.bottle_size_ml}ml` : '')) return false
    if (openBottles && !(r.pending_fraction > EPS)) return false
    // Pool pills — strict separation: TP shows only rows with TP stock or
    // TP activity today, NTP likewise. 'All' shows everything.
    if (!hideNonTp && poolSeg === 'tp' && ![r.tp_pool, r.tp_open, r.tp_recv, r.tp_sold, r.tp_out].some(nz)) return false
    if (!hideNonTp && poolSeg === 'ntp' && ![r.ntp_pool, r.ntp_open, r.ntp_recv, r.ntp_sold, r.ntp_out].some(nz)) return false
    if (segment === 'moved' && !(nz(r.received) || nz(r.sold_raw) || nz(r.breakage) || nz(r.other_out) || nz(r.c_in) || nz(r.c_ret))) return false
    if (segment === 'discrepancies' && !(r.verification && nz(r.verification.variance))) return false
    if (segment === 'needsCount' && r.verification && r.verification.status !== 'draft') return false
    return true
  }), [items, category, family, grpSet, search, openBottles, segment, poolSeg, hideNonTp])

  // Search ranking — while a query is typed, names that START with it lead
  // and the rest follow alphabetically ("o" → Old Monk before "Absolut
  // Orange"). Sections still group via bySection's category_key map.
  const ranked = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return filtered
    const prefix = (r) => (r.name || '').toLowerCase().startsWith(q) ? 0 : 1
    return [...filtered].sort((a, b) =>
      prefix(a) - prefix(b)
      || String(a.name || '').localeCompare(String(b.name || '')))
  }, [filtered, search])

  // Preserve section ordering (already sorted server-side).
  const bySection = useMemo(() => {
    const map = new Map()
    for (const r of filtered) {
      if (!map.has(r.category_key)) map.set(r.category_key, [])
      map.get(r.category_key).push(r)
    }
    return map
  }, [filtered])
  const sectionMeta = useMemo(() => new Map((data?.sections || []).map((s) => [s.key, s])), [data])

  // Rows the user can actually see — a collapsed section's rows stay in
  // `filtered`, and walking them moved the band onto INVISIBLE rows (the
  // "jumps up 3 rows near the end" report). Navigation skips them.
  const visibleRows = useMemo(
    () => filtered.filter((r) => !collapsed[r.category_key]),
    [filtered, collapsed],
  )

  const firstUncounted = useMemo(
    () => visibleRows.find((r) => !r.verification || r.verification.status === 'draft'),
    [visibleRows],
  )

  // focusCell: .focus() fires CountCell's onFocus → onFocusRow → selRow
  // follows automatically. One call moves cursor + band together.
  const focusCell = (id) => cellRefs.current[id]?.focus()
  const nextOf = (row, dir = 1) => {
    const i = visibleRows.indexOf(row)
    return i < 0 ? null : visibleRows[i + dir] || null
  }

  // ONE walk for band+box: ↓/↑ inside a Count box routes here, and so does
  // the page-level handler below. scrollIntoView keeps the row clear of
  // both edges (scrollPaddingTop/Bottom on the scrollport) — the band used
  // to pin itself to the bottom edge because focus() scrolls the minimum.
  const walkRow = useCallback((dir) => {
    if (!visibleRows.length) return
    const i = visibleRows.findIndex((r) => r.item_id === selRow)
    const n = i < 0
      ? (dir > 0 ? visibleRows[0] : visibleRows[visibleRows.length - 1])
      : visibleRows[i + dir]
    if (!n) return
    setSelRow(n.item_id)
    scrollRef.current?.querySelector(`tr[data-iid="${n.item_id}"]`)
      ?.scrollIntoView({ block: 'nearest' })
    if (!locked) cellRefs.current[n.item_id]?.focus()
  }, [visibleRows, selRow, locked])

  // Arrows outside a form field walked the PAGE before, not the band — same
  // ↓/↑ everywhere now. Skips inputs (the Count box handles its own) and
  // any open modal/menu so dialogs keep their native keys.
  const anyModalOpen = !!(setupOpen || reasonModal || confirm || missedBill
    || billPickDate || recvModal || outModal || billsOpen || verifyOpen || rowMenu || shiftRow)
  useEffect(() => {
    const nav = (e) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
      if (anyModalOpen) return
      if (e.target.closest?.('input,select,textarea,[contenteditable="true"]')) return
      e.preventDefault()
      walkRow(e.key === 'ArrowDown' ? 1 : -1)
    }
    document.addEventListener('keydown', nav)
    return () => document.removeEventListener('keydown', nav)
  }, [walkRow, anyModalOpen])

  // The band is a position marker for THIS day's book — carrying it onto a
  // different date/book leaves it glowing on the wrong product.
  useEffect(() => { setSelRow(null); setRowMenu(null) }, [date, book])

  // Filters (search / segment / pool pills) can drop the band's row from
  // the list entirely — clear it instead of haunting an invisible row.
  useEffect(() => {
    if (selRow != null && !filtered.some((r) => r.item_id === selRow)) setSelRow(null)
  }, [filtered, selRow])

  // Esc on the page body drops the band. CountCell's own Esc blurs the
  // input first; after the blur the event target is <body> so this fires.
  useEffect(() => {
    const esc = (e) => {
      if (e.key !== 'Escape' || e.target !== document.body) return
      // Expanded view restores the chrome first; a second Esc drops the band.
      if (expanded) { setExpanded(false); return }
      setSelRow(null)
    }
    document.addEventListener('keydown', esc)
    return () => document.removeEventListener('keydown', esc)
  }, [expanded])

  // --- actions -------------------------------------------------------------
  const saveCount = async (row, physical, reason) => {
    const res = await window.api.dailyRegister.savePhysical({
      date, itemId: row.item_id, physical, reason, userId: user?.id,
    })
    if (!res?.success) { toast.error(res?.error || t('dreg.saveFailed')); load(); return }
    if (Math.abs(res.variance) >= EPS) {
      setReasonModal({ row, physical })
      return
    }
    const nxt = nextOf(row)
    if (nxt) focusCell(nxt.item_id)
    load()
  }

  const pickReason = async (reason) => {
    const { row, physical } = reasonModal
    setReasonModal(null)
    const res = await window.api.dailyRegister.savePhysical({
      date, itemId: row.item_id, physical, reason, userId: user?.id,
    })
    if (!res?.success) toast.error(res?.error || t('dreg.saveFailed'))
    else if (res.status === 'draft') toast.error(`Variance ${res.variance} ${t('dreg.saveFailed')}`)
    const nxt = nextOf(row)
    if (nxt) focusCell(nxt.item_id)
    load()
  }

  const fixVariance = async (row, pin) => {
    setBusy(`fix-${row.item_id}`)
    const res = await window.api.dailyRegister.applyCorrection({
      date, itemId: row.item_id, idempotencyKey: crypto.randomUUID(), userId: user?.id, pin,
    })
    setBusy('')
    setConfirm(null)
    if (res?.success) toast.success(res.already_applied ? t('dreg.correctionApplied') : `Stock set to ${num(res.new_total)}`)
    else toast.error(res?.error || t('dreg.correctionFailed'))
    load()
  }

  const dayAction = async (action, label) => {
    setBusy(action)
    const res = await window.api.dailyRegister[action]({ date, userId: user?.id })
    setBusy('')
    if (res?.success) toast.success(`Day ${label}`)
    else toast.error(res?.error || `${label} failed`)
    load()
  }

  // Bulk accept — fills every UNCOUNTED row with the system closing.
  // Rows a person counted keep their entered values; zero-variance rows land
  // 'verified' and carry the user's id for the audit trail.
  const countAll = async () => {
    setBusy('countAll')
    const res = await window.api.dailyRegister.countAllAsSystem({ date, userId: user?.id })
    setBusy('')
    if (res?.success === false) toast.error(res.error || t('dreg.bulkCountFailed'))
    else toast.success(`${res.count} ${t('dreg.itemsCounted')}`)
    load()
  }

  const doExport = async (kind) => {
    setBusy(kind)
    // Export what you're looking at — a TP/NTP lens exports only that pool's rows.
    const res = await window.api.dailyRegister[kind](date, { pool: !hideNonTp && poolSeg !== 'all' ? poolSeg : null })
    setBusy('')
    if (res && res.success === false) toast.error(res.error || t('dreg.exportFailed'))
  }

  // --- render helpers --------------------------------------------------------
  const estCount = items.filter((r) => r.levels_estimated).length
  const warnChips = []
  if (estCount) warnChips.push(`${estCount} item(s) cross a manual stock-set — counter/godown split is approximate`)
  if (warnings.unlinked_sales?.length) {
    const qty = warnings.unlinked_sales.reduce((s, x) => s + x.qty_btl, 0)
    warnChips.push(`${num(qty)} btl sold with no bill line — amount excluded (${warnings.unlinked_sales.length} items)`)
  }
  if (warnings.voided_bill_movements) warnChips.push(`${warnings.voided_bill_movements} movement(s) on voided bills — sold counted, amount excluded`)
  if (warnings.opening_mismatches?.length) warnChips.push(`${warnings.opening_mismatches.length} opening(s) differ from last verified physical`)
  if (warnings.catalogue_issues?.length) warnChips.push(`${warnings.catalogue_issues.length} catalogue item(s) need attention`)
  if (warnings.count_mismatch) warnChips.push(`Catalogue ${warnings.count_mismatch.actual} ≠ expected ${warnings.count_mismatch.expected}`)
  if (warnings.other_outs?.length) warnChips.push(`${warnings.other_outs.length} non-sale outward movement(s)`)

  // Shared cell fragments — the physical count + variance work the same on
  // every book (a count is premises-level; the counter book is where staff
  // actually stand and count).
  const itemCell = (r) => (
    <td className="py-1.5 pr-2 pl-3">
      <div className="flex items-center gap-1.5">
        <span className="text-[13px] font-bold text-slate-800 leading-tight tracking-tight flex-1 min-w-0 line-clamp-2" title={r.name}>{r.name}</span>
      </div>
      {/* Meta keeps only what the row can't say elsewhere — category is
          already in the section band, so it drops out. */}
      <div className="text-[11px] text-slate-400 mt-px truncate">
        {r.bottle_size_ml || '—'}ml
        {r.pending_fraction > EPS ? <span className="text-amber-600 font-semibold"> · ~{r.open_ml_est}ml open</span> : ''}
        {r.unlinked_sales > EPS ? <span className="text-rose-500 font-semibold"> · {num(r.unlinked_sales)} unlinked</span> : ''}
        {r.levels_estimated ? <span className="text-amber-500 font-semibold" title="Manual stock-set touched this item — counter/godown split is approximate"> · ~est</span> : ''}
      </div>
    </td>
  )

  // Expected closing is the audit sentence made visible: bold result on top,
  // the open + in − sold − outs derivation right under it.
  const expectedCell = (r) => {
    const s = splitOf(r.closing_raw, r.bottle_size_ml)
    const neg = (Number(r.closing_raw) || 0) < -EPS
    const outs = (Number(r.breakage) || 0) + (Number(r.other_out) || 0)
    const math = `${splitText(r.opening_raw, r.bottle_size_ml)}+${num(r.received)}−${num(r.sold)}${nz(outs) ? `−${num(outs)}` : ''}`
    const label = r.sealed_only
      ? `${num(r.closing_raw)} btl`
      : s.openMl > 0 ? `${s.full} btl + ${s.openMl}ml` : `${num(s.full)} btl`
    // One line — the derivation stays on the tooltip; printing the math
    // inside every row is what made the column read crowded.
    return (
      <td className="text-right font-mono text-[12px] py-1.5 pl-1 pr-2 tabular-nums !border-l-2 !border-indigo-300"
        title={`Expected closing = ${math} (counter + godown)`}>
        <div className={`font-bold ${neg ? 'text-rose-600' : 'text-slate-800'}`}>
          {neg ? `${num(r.closing_raw)} short` : label}
        </div>
      </td>
    )
  }

  // The checking cell IS the audit surface now: expected sits above the
  // boxes (no separate Expected column), and Bill lives beside them —
  // count → bill happens in the same cell; nil is 0 + Enter.
  const countCellEl = (r) => {
    const s = splitOf(r.closing_raw, r.bottle_size_ml)
    const hint = r.sealed_only
      ? num(r.closing_raw)
      : s.openMl > 0 ? `${s.full}+${s.openMl}` : String(s.full)
    return (
      <td className="text-center py-1 bg-amber-50/40 !border-l-2 !border-indigo-300">
        <div className="flex flex-col items-center gap-0.5">
          <span className="text-[9px] font-bold uppercase tracking-wider text-slate-400"
            title={`Expected closing (system): ${hint} btl`}>exp {hint}</span>
          <div className="flex items-center gap-1">
            <CountCell
              row={r}
              locked={locked}
              expectedHint={hint}
              inputRef={(el) => { cellRefs.current[r.item_id] = el }}
              // The band rides the keyboard: arrows move the Count box AND the
              // selection together. onFocusRow covers the same on click/Next→.
              onNav={(dir) => walkRow(dir)}
              onFocusRow={(id) => setSelRow(id)}
              onSave={(row, phys) => saveCount(row, phys)}
            />
            {!locked && (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); setMissedBillDate(date); setMissedBill(r) }}
                title={`Bill a missed sale for ${r.name}`}
                className="inline-flex items-center gap-1 px-1.5 py-1 rounded-md bg-amber-500 border border-amber-500 text-white text-[10px] font-extrabold uppercase tracking-wide hover:bg-amber-600 hover:border-amber-600 transition-colors flex-shrink-0"
              >
                <Receipt className="w-3 h-3" /> Bill
              </button>
            )}
          </div>
        </div>
      </td>
    )
  }

  const varCellEl = (r) => {
    const ver = r.verification
    const hasVar = ver && nz(ver.variance)
    return (
      <td className="text-center py-1.5" title={ver?.reason || undefined}>
        {!ver ? (
          <span className="text-slate-200 text-xs">—</span>
        ) : hasVar ? (
          <div className="flex items-center justify-center gap-1">
            <span className={`font-mono text-xs font-bold ${ver.variance < 0 ? 'text-rose-600' : 'text-emerald-700'}`}>
              {ver.variance > 0 ? '+' : ''}{num(ver.variance)}
            </span>
            {ver.status === 'corrected'
              ? <span className="text-xs font-bold text-emerald-600 tracking-wide">FIXED</span>
              : !locked && (
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); setConfirm({ fix: r }) }}
                  disabled={busy === `fix-${r.item_id}`}
                  className="text-xs font-extrabold px-1.5 py-0.5 rounded-md bg-rose-600 text-white hover:bg-rose-700"
                >Fix</button>
              )}
          </div>
        ) : (
          <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-emerald-50 text-emerald-600 text-xs font-bold">✓</span>
        )}
        {ver?.reason ? <div className="hidden" title={ver.reason} /> : null}
      </td>
    )
  }

  // Act — the ⋯ stock actions menu (Bill moved next to the count cell).
  // The menu flips UP when the row sits near the viewport bottom — the
  // scrollport would otherwise clip Receive/Out on the last rows.
  const actCellEl = (r) => (
    <td className="py-1.5 pr-2 text-center">
      {!locked ? (
        <div className="flex items-center justify-center">
          <span className="relative inline-block" data-rowmenu>
            <button
              type="button"
              title="Row actions"
              onClick={(e) => {
                e.stopPropagation()
                if (rowMenu?.id === r.item_id) return setRowMenu(null)
                const rect = e.currentTarget.getBoundingClientRect()
                const portBottom = scrollRef.current?.getBoundingClientRect().bottom ?? window.innerHeight
                setRowMenu({ id: r.item_id, up: rect.bottom > portBottom - 180 })
              }}
              className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-slate-200 text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition-colors"
            >
              <MoreHorizontal className="w-3.5 h-3.5" />
            </button>
            {rowMenu?.id === r.item_id && (
              <div className={`absolute right-0 ${rowMenu.up ? 'bottom-full mb-1' : 'top-full mt-1'} z-30 w-52 bg-white border border-slate-200 rounded-lg shadow-xl py-1`}>
                {[
                  [Plus, 'text-emerald-600', 'Receive into godown (+R)', () => setRecvModal(r)],
                  [Minus, 'text-rose-500', 'Record breakage / out (+O)', () => setOutModal(r)],
                  ...(nz(r.sold) ? [[ArrowLeftRight, 'text-sky-600', 'Shift sale → brand (+S)', () => setShiftRow(r)]] : []),
                  [Tag, 'text-violet-600', 'Groups…', () => setGrpPickRow(r)],
                ].map(([Icon, cls, label, fn], i) => (
                  <button key={i} type="button"
                    onClick={() => { setRowMenu(null); fn() }}
                    className="w-full flex items-center gap-2 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 text-left">
                    <Icon className={`w-3.5 h-3.5 ${cls}`} /> {label}
                  </button>
                ))}
              </div>
            )}
          </span>
        </div>
      ) : null}
    </td>
  )

  // tr borders are dead under border-separate — separators live on the tds.
  // td+td = every column after Item gets a hairline — the uniform Excel
  // gridline. Group seams override it with !-important thick partitions.
  const rowCls = 'group [&>td]:border-b [&>td]:border-slate-200 hover:bg-slate-50/80 transition-colors'
  // Issue rows tint rose — a variance, a negative level, or unlinked sales
  // must be visible before anyone clicks the row.
  const rowHasIssue = (r) =>
    (r.verification && nz(r.verification.variance) && r.verification.status !== 'corrected')
    || [r.closing_raw, r.c_close, r.s_close, r.opening].some((v) => (Number(v) || 0) < -EPS)
    || nz(r.unlinked_sales)
  // Click a row → thick amber band. Same height as neighbours — NO padding
  // change (the row must not jump mid-count). Clicking also moves keyboard
  // focus to that row's count input so ↑/↓ walk rows immediately.
  const rowClsFor = (r) => selRow === r.item_id
    ? `group ${ROW_BAND} transition-colors cursor-pointer`
    : `${rowCls} cursor-pointer ${rowHasIssue(r) ? 'bg-rose-50/40 hover:bg-rose-100/50' : ''}`
  // Row click = SELECT only — never toggle-off, and never from a click that
  // landed inside an input/button/menu (that's what made the band flicker
  // off while typing in the Count cell of an already-selected row).
  // Selecting also moves keyboard focus to the count input so ↑/↓ walk rows.
  const selectRow = (r) => (e) => {
    if (e.target.closest('input,button,select,textarea,a,[data-rowmenu]')) return
    setSelRow(r.item_id)
    if (!locked) cellRefs.current[r.item_id]?.focus()
  }
  const numTd = 'text-right font-mono text-[13px] py-1.5 pl-1 pr-2 tabular-nums font-semibold text-slate-700'
  // Pool sub-cols run narrower + a touch smaller — '0+570' must fit ~44px.
  const poolTd = 'text-right font-mono text-[12px] py-1.5 pl-1 pr-1 tabular-nums font-semibold'
  const soldCell = (r) => (
    <td className={`${numTd} ${dim(r.sold)}`}>
      {zbtl(r.sold, r.bottle_size_ml)}
      {r.poured_ml > 0 ? <div className="text-xs text-gray-400">{r.poured_ml}ml</div> : null}
    </td>
  )

  // Day book — wine grammar: the stock journey stays plain columns, SOLD and
  // CLOSING split into Total/TP/NTP sub-columns. The pool lens only hides the
  // other pool's sub-column — the grid never swaps shape, so the eye always
  // knows where each number lives. Sub-cols vanish entirely under hide_non_tp.
  const showTpCols = !hideNonTp && poolSeg !== 'ntp'
  const showNtpCols = !hideNonTp && poolSeg !== 'tp'
  const nPoolCols = (showTpCols ? 1 : 0) + (showNtpCols ? 1 : 0)
  // Pool lens — under TP/NTP every visible number is that pool's (no leaks).
  // Pool buckets come from the exempt-counter ledger — pulls carry the
  // godown's exempt share, so Cop/God/G2C resolve per pool.
  const lens = hideNonTp ? 'all' : poolSeg
  const flowCols = showFlow ? 5 : 0
  // Nil pool figures print as a dim dash — an empty pool is '—', not '0'.
  const poolFig = (v, sizeMl) => nz(v) ? zbtl(v, sizeMl) : <span className="text-slate-300">—</span>
  // Missed-sale pool auto-pick — an item sitting in exactly ONE pool drains
  // that pool; a mixed item falls back to '' (auto = house sell order).
  const autoPoolFor = (r) => (r && nz(r.tp_pool) && !nz(r.ntp_pool)) ? 'tp'
    : (r && nz(r.ntp_pool) && !nz(r.tp_pool)) ? 'ntp' : ''

  const renderDayRow = (r) => (
    <tr key={r.item_id} data-iid={r.item_id} className={rowClsFor(r)} onClick={selectRow(r)}>
      {itemCell(r)}
      {/* Journey columns — audit context, hidden until the Flow toggle.
          Under a pool lens Open/Pur show that pool's figures; the godown /
          counter cells hide entirely (movements don't tag pools per bucket,
          so a premises number there would be a leak). */}
      {(!groupedHead || showFlow) && (<>
        {lens === 'all' ? (<>
          {/* COP — counter opening. 'now' = counter level after today's
              pulls/outs — that's tomorrow's COP, so the carry is visible
              on this row instead of only in the Counter book. */}
          <td className={`${numTd} ${dim(r.c_open_raw)}`} title="Counter opening this morning">
            {zbtl(r.c_open_raw, r.bottle_size_ml)}
            {Math.abs((Number(r.c_close_raw) || 0) - (Number(r.c_open_raw) || 0)) > EPS
              ? <div className="text-xs font-normal text-gray-400">now {btl(r.c_close_raw, r.bottle_size_ml)}</div> : null}
          </td>
          {/* GOD — godown opening this morning; 'now' = level after
              receipts and pulls. Client grammar reads the two morning
              levels left→right before the day's events. */}
          <td className={`${numTd} ${dim(r.s_open)}`}
            title={`Godown — open ${num(r.s_open)} + ${num(r.s_in)} received − ${num(r.c_in)} to counter${nz(r.c_ret) ? ` + ${num(r.c_ret)} back` : ''} = ${num(r.s_close)} now`}>
            {zbtl(r.s_open, r.bottle_size_ml)}
            {Math.abs((Number(r.s_close) || 0) - (Number(r.s_open) || 0)) > EPS
              ? <div className="text-xs font-normal text-gray-400">now {btl(r.s_close, r.bottle_size_ml)}</div> : null}
          </td>
          {/* TOT — premises opening = COP + GOD. */}
          <td className={`${numTd} ${dim(r.opening_raw)}`} title="Total premises opening this morning (counter + godown)">
            {zbtl(r.opening_raw, r.bottle_size_ml)}
          </td>
          {/* PUR — purchases received into godown today. */}
          <td className={`${numTd} ${dim(r.received)}`} title="Purchases received into godown today">
            {zbtl(r.received, r.bottle_size_ml)}
            {r.received_cases ? <div className="text-xs font-normal text-gray-400">{r.received_cases}</div> : null}
          </td>
          {/* G2C — bottles pulled godown → counter today (counter opening
              seeds land here too — they ARE a godown→counter move). */}
          <td className={`${numTd} ${dim(r.c_in)}`} title="Bottles pulled godown → counter today">
            {zbtl(r.c_in, r.bottle_size_ml)}
            {r.c_pulls > 0 ? <div className="text-xs font-normal text-gray-400">×{r.c_pulls} pull{r.c_pulls > 1 ? 's' : ''}</div> : null}
          </td>
        </>) : (<>
          {/* Same journey, pool-scoped: counter exempt ledger splits
              Cop/God/G2C; Tot/Pur already carry pool figures. */}
          <td className={`${numTd} ${dim(r[`${lens}_cop`])}`} title={`${lens.toUpperCase()} counter opening this morning`}>
            {zbtl(r[`${lens}_cop`], r.bottle_size_ml)}
            {Math.abs((Number(r[`${lens}_copnow`]) || 0) - (Number(r[`${lens}_cop`]) || 0)) > EPS
              ? <div className="text-xs font-normal text-gray-400">now {btl(r[`${lens}_copnow`], r.bottle_size_ml)}</div> : null}
          </td>
          <td className={`${numTd} ${dim(r[`${lens}_god`])}`} title={`${lens.toUpperCase()} godown opening this morning`}>
            {zbtl(r[`${lens}_god`], r.bottle_size_ml)}
            {Math.abs((Number(r[`${lens}_godnow`]) || 0) - (Number(r[`${lens}_god`]) || 0)) > EPS
              ? <div className="text-xs font-normal text-gray-400">now {btl(r[`${lens}_godnow`], r.bottle_size_ml)}</div> : null}
          </td>
          <td className={`${numTd} ${dim(r[`${lens}_open`])}`} title={`${lens.toUpperCase()} pool opening this morning`}>
            {zbtl(r[`${lens}_open`], r.bottle_size_ml)}
          </td>
          <td className={`${numTd} ${dim(r[`${lens}_recv`])}`} title={`${lens.toUpperCase()} pool received today`}>
            {zbtl(r[`${lens}_recv`], r.bottle_size_ml)}
          </td>
          <td className={`${numTd} ${dim(r[`${lens}_g2c`])}`} title={`${lens.toUpperCase()} bottles pulled godown → counter today`}>
            {zbtl(r[`${lens}_g2c`], r.bottle_size_ml)}
          </td>
        </>)}
      </>)}
      {/* SOLD group — the total anchors the row; pool shares sit beside it. */}
      <td className={`${numTd} !border-l-2 !border-indigo-300 ${nz(lens === 'all' ? r.sold : r[`${lens}_sold`]) ? 'bg-violet-50/60 text-violet-800 text-[15px] font-extrabold' : dim(lens === 'all' ? r.sold : r[`${lens}_sold`])}`}
        title={lens === 'all'
          ? (nz(r.sold) && !hideNonTp ? `Sold today · TP ${num(r.tp_sold)} · NTP ${num(r.ntp_sold)}` : 'Sold today (billed + unbilled pours)')
          : `Sold today from the ${lens.toUpperCase()} pool`}>
        {zbtl(lens === 'all' ? r.sold : r[`${lens}_sold`], r.bottle_size_ml)}
        {lens === 'all' && r.poured_ml > 0 ? <div className="text-xs font-normal text-gray-400">{r.poured_ml}ml</div> : null}
      </td>
      {showTpCols && (
        <td className={`${poolTd} text-indigo-700 !border-l !border-slate-200`} title="Sold from TP (excise-tracked) stock">{poolFig(r.tp_sold, r.bottle_size_ml)}</td>
      )}
      {showNtpCols && (
        <td className={`${poolTd} text-rose-700 !border-l !border-slate-200`} title="Sold from non-TP (direct) stock">{poolFig(r.ntp_sold, r.bottle_size_ml)}</td>
      )}
      {!groupedHead && expectedCell(r)}
      {countCellEl(r)}
      {/* CLOSING pool shares — COUNTER closing per pool (Cop + G2C −
          Sold). Godown-parked pool stock shows under God 'now', not
          here; each figure is tomorrow's Cop under the same lens. */}
      {showTpCols && (
        <td className={`${poolTd} text-indigo-700 !border-l !border-slate-200`} title="TP stock left at the counter tonight — tomorrow's counter TP opening">{poolFig(r.tp_copnow, r.bottle_size_ml)}</td>
      )}
      {showNtpCols && (
        <td className={`${poolTd} text-rose-700 !border-l !border-slate-200`} title="Non-TP stock left at the counter tonight — tomorrow's counter non-TP opening">{poolFig(r.ntp_copnow, r.bottle_size_ml)}</td>
      )}
      <td className="text-xs text-slate-400 py-1.5 pl-2 !border-l-2 !border-indigo-300">
        <div className="truncate" title={r.rates?.length ? r.rates.map((x) => `${x.unit} ${money(x.rate)}×${num(x.units)}`).join(', ') : ''}>
          {r.rates?.length ? r.rates.map((x) => `${x.unit} ${money(x.rate)}×${num(x.units)}`).join(', ') : '—'}
        </div>
      </td>
      <td className={`${numTd} font-semibold ${dim(lens === 'all' ? r.amount : r[`${lens}_amount`])}`}
        title={lens === 'all' && nz(r.amount) && !hideNonTp ? `TP ${money(r.tp_amount)} · NTP ${money(r.ntp_amount)}` : undefined}
      >{nz(lens === 'all' ? r.amount : r[`${lens}_amount`]) ? money(lens === 'all' ? r.amount : r[`${lens}_amount`]) : '—'}</td>
      {varCellEl(r)}
      {actCellEl(r)}
    </tr>
  )

  // Counter book — the shelf the barman runs: morning level, bottles pulled
  // up from the godown today, sales + breakage out, returns back down.
  const renderCounterRow = (r) => {
    const outs = (Number(r.breakage) || 0) + (Number(r.other_out) || 0)
    return (
      <tr key={r.item_id} data-iid={r.item_id} className={rowClsFor(r)} onClick={selectRow(r)}>
        {itemCell(r)}
        <td className={`${numTd} ${dim(r.c_open_raw)}`}>{zbtl(r.c_open_raw, r.bottle_size_ml)}</td>
        <td className={`${numTd} text-emerald-700 font-semibold ${dim(r.c_in)}`}>
          {zbtl(r.c_in, r.bottle_size_ml)}
          {r.c_pulls > 0 ? <div className="text-xs font-normal text-gray-400">×{r.c_pulls} pull{r.c_pulls > 1 ? 's' : ''}</div> : null}
        </td>
        {soldCell(r)}
        <td className={`${numTd} ${dim(outs)}`}>{zbtl(outs, r.bottle_size_ml)}</td>
        <td className={`${numTd} ${dim(r.c_ret)}`}>{zbtl(r.c_ret, r.bottle_size_ml)}</td>
        <td className={`${numTd} font-bold text-gray-900 ${dim(r.c_close_raw)}`}>{zbtl(r.c_close_raw, r.bottle_size_ml)}</td>
        {countCellEl(r)}
        {varCellEl(r)}
        {actCellEl(r)}
      </tr>
    )
  }

  // Godown book — purchases land here; stock leaves only via pulls to the
  // counter (returns come back). Read-only: counts happen on the counter.
  const renderGodownRow = (r) => (
    <tr key={r.item_id} data-iid={r.item_id} className={rowClsFor(r)} onClick={selectRow(r)}>
      {itemCell(r)}
      <td className={`${numTd} ${dim(r.s_open)}`}>{zbtl(r.s_open, r.bottle_size_ml)}</td>
      <td className={`${numTd} text-emerald-700 font-semibold ${dim(r.s_in)}`}>
        {zbtl(r.s_in, r.bottle_size_ml)}
        {r.received_cases ? <div className="text-xs font-normal text-gray-400">{r.received_cases}</div> : null}
      </td>
      <td className={`${numTd} ${dim(r.c_in)}`}>{zbtl(r.c_in, r.bottle_size_ml)}</td>
      <td className={`${numTd} ${dim(r.c_ret)}`}>{zbtl(r.c_ret, r.bottle_size_ml)}</td>
      <td className={`${numTd} font-bold text-gray-900 ${dim(r.s_close)}`}
        title={nz(r.s_in)
          ? `Godown now — open ${num(r.s_open)} + ${num(r.s_in)} received − ${num(r.c_in)} to counter${nz(r.c_ret) ? ` + ${num(r.c_ret)} back` : ''} = ${num(r.s_close)}`
          : 'Godown closing level'}>
        {zbtl(r.s_close, r.bottle_size_ml)}
        {nz(r.s_in) ? (
          <div className="mt-0.5">
            <span className="px-1 py-px rounded bg-emerald-100 text-emerald-700 text-[10px] font-extrabold font-normal"
              title={`+${num(r.s_in)} received into godown today${r.received_cases ? ` · ${r.received_cases}` : ''}`}>
              +{zbtl(r.s_in, r.bottle_size_ml)}
            </span>
          </div>
        ) : null}
      </td>
      {actCellEl(r)}
    </tr>
  )

  // Total book — premises-level stock & sales with the money columns.
  const renderTotalRow = (r) => (
    <tr key={r.item_id} data-iid={r.item_id} className={rowClsFor(r)} onClick={selectRow(r)}>
      {itemCell(r)}
      <td className={`${numTd} ${dim(r.opening_raw)}`}>{zbtl(r.opening_raw, r.bottle_size_ml)}</td>
      <td className={`${numTd} ${dim(r.received)}`}>
        {zbtl(r.received, r.bottle_size_ml)}
        {r.received_cases ? <div className="text-xs text-gray-400">{r.received_cases}</div> : null}
      </td>
      {countCellEl(r)}
      {soldCell(r)}
      <td className="text-xs text-gray-500 py-2 pl-2">
        <div className="truncate" title={r.rates?.length ? r.rates.map((x) => `${x.unit} ${money(x.rate)}×${num(x.units)}`).join(', ') : ''}>
          {r.rates?.length ? r.rates.map((x) => `${x.unit} ${money(x.rate)}×${num(x.units)}`).join(', ') : '—'}
        </div>
      </td>
      <td className={`${numTd} font-semibold ${dim(r.amount)}`}>{nz(r.amount) ? money(r.amount) : ''}</td>
      {varCellEl(r)}
      {actCellEl(r)}
    </tr>
  )

  const renderRow = book === 'day' ? renderDayRow : book === 'counter' ? renderCounterRow : book === 'godown' ? renderGodownRow : renderTotalRow

  // Per-book column headers + per-section/total sums computed client-side
  // from the filtered rows (server subtotals are premises-level only).
  const sumOf = (rows, key) => rows.reduce((s, r) => s + (Number(r[key]) || 0), 0)
  // Day book reads the audit sentence left→right: open + purchased − sold
  // − outs = expected → count it → variance. With pools visible the day book
  // gets a grouped two-row header: SOLD → Total|TP|NTP, CLOSING → Count|TP|NTP.
  const BOOK_COLS = {
    day: ['Item', 'Cop', 'God', 'Tot', 'Pur', 'G2C', 'Sold', 'Expected', 'Count', 'Rate', 'Amount', 'Var', 'Act'],
    counter: ['Item', 'Open', 'From Godown', 'Sold', 'Brk/Out', 'Returned', 'Closing', 'Physical', 'Variance', 'Act'],
    godown: ['Item', 'Open', 'Purchased', 'To Counter', 'From Counter', 'Closing', 'Act'],
    total: ['Item', 'Opening', 'Received', 'Physical', 'Sold', 'Rate', 'Amount', 'Variance', 'Act'],
  }
  const groupedHead = book === 'day' && !hideNonTp
  const isMobile = useIsMobile()
  const headCols = groupedHead ? null : BOOK_COLS[book]
  const tableCols = groupedHead ? flowCols + 7 + 2 * nPoolCols : BOOK_COLS[book].length
  const CENTER_COLS = new Set(['Counted', 'Variance', 'Var', 'Physical', 'On hand', 'Count', 'Act'])

  // Option C — the header lives in a STICKY DIV holding its own table, the
  // body in a second table below. Both share ONE colgroup + table-fixed, so
  // column geometry is identical by construction — no scrollLeft syncing,
  // no sticky-th repaint bugs (Chromium drops cell-sticky under fast
  // scroll; a sticky div never does). Widths are px; Item takes the rest.
  // Uniform grid — Item is FIXED 250px like every other column; leftover
  // space becomes a clean right margin, not dead space inside the name.
  const COL_W = {
    day13:    [250, 52, 52, 60, 52, 52, 52, 84, 104, 88, 82, 60, 90],
    counter10:[250, 60, 94, 64, 64, 70, 78, 104, 60, 88],
    godown7:  [250, 84, 96, 88, 92, 84, 88],
    total9:   [250, 76, 76, 104, 76, 96, 116, 60, 88],
  }
  // Pools-on day book: journey cols, SOLD group (Tot + pool sub-cols),
  // Expected, CLOSING group (Count + pool sub-cols), Rate, Amount, Var, Act.
  // Tuned so the pooled book fits ~1080px — the table must NOT h-scroll on
  // a 1366 client PC (sidebar 224 + px-6 padding + scrollbar ≈ 290 chrome).
  const dayPoolW = [
    250, ...(showFlow ? [44, 44, 44, 44, 44] : []),
    54, ...(showTpCols ? [46] : []), ...(showNtpCols ? [46] : []),
    150, ...(showTpCols ? [46] : []), ...(showNtpCols ? [46] : []),
    68, 68, 48, 34,
  ]
  const colWRaw = groupedHead ? dayPoolW
    : book === 'day' ? COL_W.day13
    : book === 'counter' ? COL_W.counter10 : book === 'godown' ? COL_W.godown7 : COL_W.total9
  // Phones get a ~72%-scaled column map — same columns, same editing
  // semantics, just dense enough to scan without much sideways scroll.
  const colW = isMobile ? colWRaw.map((w) => (w ? Math.round(w * 0.72) : w)) : colWRaw
  // Every column is fixed — the table width IS the column sum; a wider
  // viewport leaves a margin, a narrower one scrolls horizontally.
  const colMinW = colW.reduce((s, w) => s + (w || 0), 0)
  const sharedCols = (
    <colgroup>{colW.map((w, i) => <col key={i} style={w ? { width: w } : undefined} />)}</colgroup>
  )
  const secLine = (rows) =>
    book === 'day'
      ? lens === 'all'
        ? `COP ${num(sumOf(rows, 'c_open'))} · GOD ${num(sumOf(rows, 's_open'))} · TOT ${num(sumOf(rows, 'opening'))} · +${num(sumOf(rows, 'received'))} · G2C ${num(sumOf(rows, 'c_in'))} · −${num(sumOf(rows, 'sold'))} · = ${num(sumOf(rows, 'closing_raw'))}`
        : `${lens.toUpperCase()} COP ${num(sumOf(rows, `${lens}_cop`))} · GOD ${num(sumOf(rows, `${lens}_god`))} · TOT ${num(sumOf(rows, `${lens}_open`))} · +${num(sumOf(rows, `${lens}_recv`))} · G2C ${num(sumOf(rows, `${lens}_g2c`))} · −${num(sumOf(rows, `${lens}_sold`))} · = ${num(sumOf(rows, `${lens}_pool`))}`
      : book === 'counter'
        ? `O ${num(sumOf(rows, 'c_open'))} · +${num(sumOf(rows, 'c_in'))} · S ${num(sumOf(rows, 'sold'))} · C ${num(sumOf(rows, 'c_close'))}`
        : book === 'godown'
          ? `O ${num(sumOf(rows, 's_open'))} · +${num(sumOf(rows, 's_in'))} · →ctr ${num(sumOf(rows, 'c_in'))} · C ${num(sumOf(rows, 's_close'))}`
          : `O ${num(sumOf(rows, 'opening'))} · R ${num(sumOf(rows, 'received'))} · S ${num(sumOf(rows, 'sold'))} · C ${num(sumOf(rows, 'closing'))} · ${money(sumOf(rows, 'amount'))}`
  // One value per column after Item — null = empty cell.
  const secTotalCells = (rows) => ({
    day: groupedHead
      ? [
          ...(showFlow ? (lens === 'all'
            ? [sumOf(rows, 'c_open'), sumOf(rows, 's_open'), sumOf(rows, 'opening'),
              sumOf(rows, 'received'), sumOf(rows, 'c_in')]
            : [sumOf(rows, `${lens}_cop`), sumOf(rows, `${lens}_god`), sumOf(rows, `${lens}_open`),
              sumOf(rows, `${lens}_recv`), sumOf(rows, `${lens}_g2c`)]) : []),
          sumOf(rows, lens === 'all' ? 'sold' : `${lens}_sold`),
          ...(showTpCols ? [sumOf(rows, 'tp_sold')] : []),
          ...(showNtpCols ? [sumOf(rows, 'ntp_sold')] : []),
          null,
          ...(showTpCols ? [sumOf(rows, 'tp_copnow')] : []),
          ...(showNtpCols ? [sumOf(rows, 'ntp_copnow')] : []),
          null, sumOf(rows, lens === 'all' ? 'amount' : `${lens}_amount`), null, null,
        ]
      : [sumOf(rows, 'c_open'), sumOf(rows, 's_open'), sumOf(rows, 'opening'), sumOf(rows, 'received'), sumOf(rows, 'c_in'), sumOf(rows, 'sold'), sumOf(rows, 'closing_raw'), null, null, sumOf(rows, 'amount'), null, null],
    counter: [sumOf(rows, 'c_open'), sumOf(rows, 'c_in'), sumOf(rows, 'sold'), sumOf(rows, 'breakage') + sumOf(rows, 'other_out'), sumOf(rows, 'c_ret'), sumOf(rows, 'c_close'), null, null, null],
    godown: [sumOf(rows, 's_open'), sumOf(rows, 's_in'), sumOf(rows, 'c_in'), sumOf(rows, 'c_ret'), sumOf(rows, 's_close'), null],
    total: [sumOf(rows, 'opening'), sumOf(rows, 'received'), sumOf(rows, 'closing'), sumOf(rows, 'sold'), null, sumOf(rows, 'amount'), null, null],
  })[book]

  // Columns that print as money rather than bottle counts — drives both the
  // section-total rows and the footer so ₹ never goes missing mid-table.
  const moneyIdx = book === 'day' ? (groupedHead ? flowCols + 3 + 2 * nPoolCols : 9 + 2 * nPoolCols) : book === 'total' ? 5 : -1

  // --- views -----------------------------------------------------------------
  if (data?.status === 'setup_required') {
    // Fresh install — don't make the user walk a checklist. The service
    // already marks anything with stock/menu/movement as preselected; accept
    // that set in one click. Manual pick stays for the odd catalogue.
    const autoSetup = async () => {
      setSetupBusy(true)
      try {
        const sug = await window.api.dailyRegister.suggestCatalog()
        const ids = (sug?.items || []).filter((i) => i.preselected || i.in_catalogue).map((i) => i.item_id)
        if (!ids.length) { setSetupBusy(false); setSetupOpen(true); return }
        const res = await window.api.dailyRegister.saveCatalog({ itemIds: ids, expectedCount: ids.length })
        if (res?.success) { toast.success(`Register tracking ${res.count} items`); load(); return }
        toast.error((res?.errors || ['Setup failed']).join('; '))
      } catch (e) { toast.error(e.message || 'Setup failed') }
      setSetupBusy(false)
    }
    return (
      <div className="h-full flex flex-col bg-gray-50">
        <TopBar title="Daily Bar Register" subtitle="Set up once — track every bottle, every day" />
        <div className="flex-1 flex items-center justify-center p-8">
          <div className="bg-white border border-gray-200 rounded-2xl p-10 max-w-md text-center shadow-sm">
            <BookOpenCheck className="w-12 h-12 text-amber-500 mx-auto mb-4" />
            <h2 className="text-lg font-bold text-gray-900 mb-2">Set up the Daily Register</h2>
            <p className="text-sm text-gray-500 mb-6">
              {data.suggested_count
                ? `Found ${data.suggested_count} bar items — we'll track everything with stock or a menu link.`
                : 'No bar items yet — add stock or menu items first, then start the register.'}
            </p>
            <Button icon={BookOpenCheck} onClick={autoSetup} loading={setupBusy} disabled={!data.suggested_count}>
              Start register — track {data.suggested_count || ''} items
            </Button>
            <div>
              <button type="button" onClick={() => setSetupOpen(true)}
                className="mt-4 text-xs font-semibold text-slate-400 underline underline-offset-2 hover:text-slate-600">
                or pick products manually
              </button>
            </div>
          </div>
        </div>
        {setupOpen && <CatalogueSetup onClose={() => setSetupOpen(false)} onSaved={() => { setSetupOpen(false); load() }} />}
      </div>
    )
  }

  return (
    <div className={`h-full flex flex-col bg-slate-100/80 ${expanded ? 'fixed inset-0 z-50 overflow-hidden' : ''}`}>
      <TopBar
        title="Daily Bar Register"
        subtitle={`Physical stock & sales day book · ${fmtDate(date)}${data?.unpriced_count ? ` · ${data.unpriced_count} unpriced products` : ''}`}
        actions={<>
          {expanded && (
            <Button variant="secondary" size="sm" icon={Minimize2} onClick={() => setExpanded(false)}>Exit</Button>
          )}
          <div ref={exportRef} className="relative">
            <Button variant="secondary" size="sm" icon={Download}
              loading={busy === 'print' || busy === 'exportPDF' || busy === 'exportXlsx' || busy === 'exportCsv'}
              disabled={!items.length} onClick={() => setExportOpen((o) => !o)}>Export</Button>
            {exportOpen && (
              <div className="absolute right-0 top-full mt-1 z-30 w-44 bg-white border border-slate-200 rounded-xl shadow-lg py-1 overflow-hidden">
                {[[Printer, 'Print', 'print'], [Download, 'PDF (A4)', 'exportPDF'], [FileSpreadsheet, 'Excel', 'exportXlsx'], [FileText, 'CSV', 'exportCsv']].map(([Icon, l, k]) => (
                  <button key={k} type="button" onClick={() => { setExportOpen(false); doExport(k) }}
                    className="w-full flex items-center gap-2.5 px-3.5 py-2 text-sm font-semibold text-slate-700 hover:bg-amber-50 hover:text-amber-700 transition-colors">
                    <Icon className="w-4 h-4" /> {l}
                  </button>
                ))}
              </div>
            )}
          </div>
        </>}
      />

      {/* Prior unclosed day — the debt banner. Open it, or bill straight into it. */}
      {data?.prev_unclosed?.date && (
        <div className="bg-amber-50 border-b border-amber-200 px-3 sm:px-6 py-2.5 flex items-center gap-3 flex-wrap">
          <AlertTriangle className="w-4 h-4 text-amber-600 flex-shrink-0" />
          <span className="text-sm font-semibold text-amber-800">
            {data.prev_unclosed.date} register is not closed.
          </span>
          <button
            type="button"
            onClick={() => setDate(data.prev_unclosed.date)}
            className="text-xs font-bold text-amber-900 underline underline-offset-2 hover:text-amber-700"
          >Open it to verify & close</button>
          <div className="ml-auto">
            <Button variant="secondary" size="sm" icon={Receipt}
              onClick={() => { setBillPickDate(data.prev_unclosed.date); setPickSearch('') }}>
              Add bill to {data.prev_unclosed.date}
            </Button>
          </div>
        </div>
      )}


      {/* Control strip: ONE line — date nav + status + counts + day actions.
          Compressed chips so nothing wraps to a second row and eats table
          height; long labels shortened (full text stays in tooltips). */}
      {!expanded && (
      <div className="bg-white/90 backdrop-blur border-b border-slate-200/80 px-3 sm:px-6 py-2 flex items-center gap-2 flex-nowrap">
        <div className="flex items-center gap-1">
          <IconButton icon={ChevronLeft} onClick={() => setDate(shiftDate(date, -1))} />
          <div className="flex items-center gap-1.5 px-2.5 py-1 border border-slate-200 rounded-lg bg-slate-50">
            <Calendar className="w-3.5 h-3.5 text-slate-400" />
            <input
              type="date" value={date}
              onChange={(e) => e.target.value && setDate(e.target.value)}
              className="text-xs font-semibold outline-none bg-transparent text-slate-800"
            />
          </div>
          <IconButton icon={ChevronRight} onClick={() => setDate(shiftDate(date, 1))} />
          <Button variant="ghost" size="sm" onClick={() => setDate(todayStr())}>Today</Button>
        </div>

        <span className={`px-2 py-0.5 rounded-full border text-xs font-bold ${STATUS[status]?.cls || STATUS.draft.cls}`}>
          {STATUS[status]?.label || status}
        </span>
        <button
          type="button"
          onClick={() => setSegment('needsCount')}
          title={`Physical counts — ${vs.entered || 0}/${vs.total || items.length} entered · ${vs.verified + vs.corrected || 0} verified · ${vs.pending || 0} pending · ${vs.variance_count || 0} with variance. Click to show uncounted.`}
          className="px-2 py-0.5 rounded-lg bg-slate-100 border border-slate-200 text-xs font-semibold text-slate-500 hover:bg-slate-200 transition-colors tabular-nums"
        >
          Counted <span className="font-bold text-slate-800">{vs.entered || 0}/{vs.total || items.length}</span>
          {(vs.variance_count || 0) > 0 && <span className="font-bold text-rose-600"> · {vs.variance_count} var</span>}
          {warnings.uncounted ? <span className="font-bold text-amber-700"> · {warnings.uncounted} left</span> : null}
        </button>
        {firstUncounted && !locked && (
          <button
            onClick={() => focusCell(firstUncounted.item_id)}
            title="Jump to the first uncounted row"
            className="text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200/80 rounded-lg px-2 py-0.5 hover:bg-amber-100"
          >Next →</button>
        )}
        {warnings.uncounted > 0 && !locked && (
          <button
            onClick={() => setConfirm('countAll')}
            className="text-xs font-semibold text-slate-600 bg-slate-100 border border-slate-200 rounded-lg px-2 py-0.5 hover:bg-slate-200"
            title="Fill every uncounted row with the expected closing. Rows you already counted are untouched."
          >Accept rest</button>
        )}
        {!locked && (
          <button
            onClick={() => { setBillPickDate(date); setPickSearch('') }}
            className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 bg-white border border-slate-200 rounded-lg px-2 py-0.5 hover:bg-amber-50 hover:border-amber-200"
            title={`Add a missed bill to ${fmtDate(date)}`}
          >
            <Receipt className="w-3 h-3 text-amber-500" /> ₹ Bill
          </button>
        )}
        {data?.register_bills?.count > 0 && (
          <button
            type="button"
            onClick={() => setBillsOpen(true)}
            title="Bills recorded against this register day — open the list, void a wrong one"
            className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2 py-0.5 hover:bg-emerald-100 transition-colors"
          >
            <Receipt className="w-3 h-3" />
            <span className="font-bold">{data.register_bills.count} bills · {money(data.register_bills.amount)}</span>
          </button>
        )}

        <div className="ml-auto flex items-center gap-2">
          {!locked && (
            <button
              type="button"
              onClick={() => setShiftRow({})}
              title="Shift sale — a sale was rung on the wrong bottle/brand; return it and bill the correct one (owner PIN)"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors bg-sky-50 border-sky-200 text-sky-700 hover:bg-sky-100"
            >
              <ArrowLeftRight className="w-3.5 h-3.5" /> Shift
            </button>
          )}
          <button
            type="button"
            onClick={() => setExpanded(true)}
            title="Expand — the register table owns the screen; Esc or Exit restores the controls"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors bg-white border-slate-200 text-slate-600 hover:bg-slate-50"
          >
            <Maximize2 className="w-3.5 h-3.5" /> Expand
          </button>
          <Button variant="ghost" size="sm" icon={Settings2} onClick={() => setSetupOpen(true)}>Catalogue</Button>
          {status === 'draft' || status === 'stale' ? (
            <Button size="sm" icon={ClipboardCheck} loading={busy === 'verifyDay'} onClick={() => setVerifyOpen(true)}>
              {status === 'stale' ? 'Re-verify' : 'Verify day'}
            </Button>
          ) : null}
          {status === 'verified' && (
            <Button size="sm" variant="blue" icon={Lock} loading={busy === 'closeDay'} onClick={() => setConfirm('close')}>
              Close day
            </Button>
          )}
          {status === 'closed' && isOwner && (
            <Button size="sm" variant="danger" icon={LockOpen} loading={busy === 'reopenDay'} onClick={() => setConfirm('reopen')}>
              Reopen
            </Button>
          )}
        </div>
      </div>
      )}

      {/* Day KPI strip — the five numbers the register answers. Collapses
          to a one-line summary so the table owns the screen (remembered). */}
      {!expanded && (
      <div className="border-b border-slate-200/70 bg-gradient-to-b from-white to-slate-50/50">
        {kpiOpen ? (
          <div className="px-3 sm:px-6 pt-2.5 grid grid-cols-2 sm:grid-cols-5 gap-2">
            <Kpi label="Opening" value={num(sumOf(items, 'opening'))} sub={`counter ${num(sumOf(items, 'c_open'))}`} bar="border-l-slate-500" valCls="text-slate-700" />
            <Kpi label="Received" value={num(sumOf(items, 's_in'))} sub="bottles into godown" bar="border-l-emerald-500" valCls="text-emerald-700" />
            <Kpi label="Sold" value={num(sumOf(items, 'sold'))} sub="whole bottles" bar="border-l-indigo-500" valCls="text-indigo-700" />
            <Kpi label="Closing" value={num(sumOf(items, 'closing'))} sub={`counter ${num(sumOf(items, 'c_close'))}`} bar="border-l-blue-500" valCls="text-blue-700" />
            <Kpi label="Sales Amount" value={money(sumOf(items, 'amount'))}
              sub={hideNonTp ? 'billed value'
                : (nz(sumOf(items, 'amount'))
                  ? <>billed value · <span className="text-indigo-600 font-bold">TP {money(sumOf(items, 'tp_amount'))}</span> · <span className="text-rose-600 font-bold">NTP {money(sumOf(items, 'ntp_amount'))}</span></>
                  : 'billed value')}
              bar="border-l-amber-500" valCls="text-amber-700 text-3xl" />
          </div>
        ) : null}
        <button
          type="button"
          onClick={toggleKpi}
          title={kpiOpen ? 'Hide the day summary' : 'Show the day summary cards'}
          className="w-full px-3 sm:px-6 py-1 flex items-center justify-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-400 hover:text-slate-600 transition-colors"
        >
          <ChevronRight className={`w-3 h-3 transition-transform ${kpiOpen ? '-rotate-90' : 'rotate-90'}`} />
          {kpiOpen
            ? 'Hide summary'
            : <span className="normal-case tracking-normal tabular-nums font-semibold">
                O <span className="text-slate-600">{num(sumOf(items, 'opening'))}</span>
                {' · '}+<span className="text-emerald-700">{num(sumOf(items, 's_in'))}</span>
                {' · '}S <span className="text-indigo-700">{num(sumOf(items, 'sold'))}</span>
                {' · '}C <span className="text-blue-700">{num(sumOf(items, 'closing'))}</span>
                {' · '}<span className="text-amber-700">{money(sumOf(items, 'amount'))}</span>
              </span>}
        </button>
      </div>
      )}

      {/* Warnings banner */}
      {!expanded && warnChips.length > 0 && (
        <div className="bg-amber-50 border-b border-amber-200 px-3 sm:px-6 py-2 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-600 mt-0.5 flex-shrink-0" />
          <div className="text-xs text-amber-800 leading-relaxed">{warnChips.join(' · ')}</div>
        </div>
      )}

      {/* Filter strip */}
      {!expanded && (
      <div className="px-3 sm:px-6 pt-2 flex items-center gap-2 flex-wrap">
        <div className="relative">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            value={search} onChange={(e) => setSearch(e.target.value)}
            placeholder={t('dreg.searchProduct')}
            className="pl-9 pr-7 py-2 border border-slate-200 rounded-lg text-sm w-64 outline-none focus:border-amber-400 bg-white shadow-sm"
          />
          {search && (
            <button type="button" onClick={() => setSearch('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-300 hover:text-slate-500"
              title="Clear search">×</button>
          )}
        </div>
        <div className="flex bg-slate-900 rounded-lg overflow-hidden p-0.5 shadow-sm">
          {[['day', 'Day Book'], ['counter', 'Counter'], ['godown', 'Godown'], ['total', 'Total + ₹']].map(([k, l]) => (
            <button
              key={k}
              onClick={() => { setBook(k); if (k !== 'day') setPoolSeg('all') }}
              title={k === 'day' ? 'The full register — purchase → godown → counter → sale → count → amount'
                : k === 'counter' ? 'The barman\'s shelf — pulls from godown, sales, day-close counts'
                : k === 'godown' ? 'Store room — purchases in, issues to counter, returns back'
                : 'Whole-premises stock + billed amount'}
              className={`px-3 py-1.5 text-xs font-bold rounded-md transition-colors ${book === k ? 'bg-amber-500 text-white shadow' : 'text-slate-400 hover:text-white'}`}
            >{l}</button>
          ))}
        </div>
        <select
          value={category} onChange={(e) => setCategory(e.target.value)}
          className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs bg-white outline-none focus:border-amber-400 shadow-sm"
        >
          <option value="all">All categories</option>
          {(data?.sections || []).map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
        </select>
        <select
          value={family} onChange={(e) => setFamily(e.target.value)}
          title="Filter by liquor family — same families as the POS rail"
          className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs bg-white outline-none focus:border-amber-400 shadow-sm"
        >
          <option value="all">All families</option>
          {LIQUOR_FAMILY_ORDER.map((f) => <option key={f} value={f}>{f}</option>)}
        </select>
        <div className="flex bg-white border border-slate-200 rounded-lg overflow-hidden shadow-sm">
          {[['all', 'All'], ['moved', 'Moved'], ['discrepancies', 'Discrepancies'], ['needsCount', 'Needs count']].map(([k, l]) => (
            <button
              key={k}
              onClick={() => setSegment(k)}
              className={`px-3 py-1.5 text-xs font-semibold transition-colors ${segment === k ? 'bg-slate-800 text-white' : 'text-slate-600 hover:bg-slate-50'}`}
            >{l}</button>
          ))}
        </div>
        {!hideNonTp && book === 'day' && (
          <div className="flex bg-white border border-gray-200 rounded-lg overflow-hidden" title="Stock pool lens — TP = excise-tracked · Non-TP = direct purchase. Buttons carry today's closing in each pool.">
            {[
              ['all', 'All pools', sumOf(items, 'tp_pool') + sumOf(items, 'ntp_pool')],
              ['tp', 'TP', sumOf(items, 'tp_pool')],
              ['ntp', 'NTP', sumOf(items, 'ntp_pool')],
            ].map(([k, l, n]) => (
              <button
                key={k}
                onClick={() => setPoolSeg(k)}
                className={`px-3 py-1.5 text-xs font-semibold transition-colors tabular-nums ${
                  poolSeg === k
                    ? k === 'tp' ? 'bg-indigo-600 text-white' : k === 'ntp' ? 'bg-rose-600 text-white' : 'bg-gray-700 text-white'
                    : k === 'tp' ? 'text-indigo-700 hover:bg-indigo-50' : k === 'ntp' ? 'text-rose-700 hover:bg-rose-50' : 'text-gray-600 hover:bg-gray-50'}`}
              >{l} {num(n)}</button>
            ))}
          </div>
        )}
        <button
          onClick={() => setOpenBottles((v) => !v)}
          className={`px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors shadow-sm ${openBottles ? 'bg-violet-100 border-violet-300 text-violet-700' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'}`}
        >Open bottles</button>
        {groupedHead && (
          <button
            onClick={() => setShowFlow((v) => !v)}
            title="Show the stock journey columns — Cop, Godown, Total, Purch, G2C"
            className={`px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors shadow-sm ${showFlow ? 'bg-indigo-100 border-indigo-300 text-indigo-700' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'}`}
          >Flow</button>
        )}
        <select
          value={grpId} onChange={(e) => {
            const v = e.target.value
            if (v === '__new') { setGrpEdit({ name: '', ids: new Set() }); return }
            if (v === '__edit') {
              const g = filterGroups.find((x) => x.id === grpId)
              if (g) setGrpEdit({ id: g.id, name: g.name, match: g.match, ids: new Set(g.item_ids), excluded: new Set(g.excluded_ids || []) })
              return
            }
            setGrpId(v)
          }}
          title="Custom brand group — your own saved sets of brands"
          className={`px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors shadow-sm outline-none cursor-pointer ${grpId !== 'all' ? 'bg-violet-100 border-violet-300 text-violet-700' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'}`}
        >
          <option value="all">Group</option>
          {filterGroups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          <option value="__ungrouped">Ungrouped</option>
          {grpId !== 'all' && grpId !== '__ungrouped' && <option value="__edit">✎ Edit group…</option>}
          <option value="__new">+ New group…</option>
        </select>
        {!locked && (
          <button
            onClick={() => setAddOpen(true)}
            title="Track a brand that isn't in the register — it becomes a countable, billable row"
            className="px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors shadow-sm bg-white border-slate-200 text-slate-600 hover:bg-slate-50"
          >+ Item</button>
        )}
        <div className="relative ml-auto flex items-center gap-2">
          <button
            type="button"
            onClick={() => setLegendOpen((v) => !v)}
            title="What each column means"
            className={`w-5 h-5 rounded-full border text-[10px] font-extrabold transition-colors ${
              legendOpen ? 'border-amber-400 text-amber-600 bg-amber-50' : 'border-slate-300 text-slate-400 hover:text-amber-600 hover:border-amber-400'}`}>?</button>
          <button
            type="button"
            onClick={() => navigate('/history', { state: { date } })}
            title={`Sales history for ${fmtDate(date)} — all bills posted on this day`}
            className="inline-flex items-center gap-1 text-xs font-bold text-indigo-600 hover:text-indigo-800 transition-colors"
          >
            <History className="w-3.5 h-3.5" /> Bill history
          </button>
          <span className="text-xs font-semibold text-slate-400 tabular-nums">
            {filtered.length}/{items.length} shown — totals unchanged by filters
          </span>
          <IconButton icon={RefreshCw} onClick={load} title="Refresh" />
          {legendOpen && (
            <>
              <div className="fixed inset-0 z-10" onClick={() => setLegendOpen(false)} />
              <div className="absolute right-0 top-7 z-20 w-[36rem] bg-white border border-slate-200 rounded-xl shadow-xl p-4 text-[11px] text-slate-600 leading-relaxed grid grid-cols-2 gap-x-4 gap-y-2">
                <span><b className="text-slate-800">Cop / God / Tot / Pur / G2C</b> — the stock journey: counter opening, godown opening (with today's level below), premises total, purchases in, pulls godown → counter. 'now' under Cop is tonight's counter level — tomorrow's opening.</span>
                <span><b className="text-slate-800">Sold Tot|TP|NTP</b> — billed + unbilled sales, split by pool. TP is excise-tracked, NTP is direct stock.</span>
                <span><b className="text-slate-800">Expected</b> — open + purchased − sold − outs: what the book says should be on the premises.</span>
                <span><b className="text-slate-800">Closing Count</b> — type your count (2+450 = 2 bottles + 450ml open; c = case). Enter empty accepts expected. TP/NTP beside it are the computed pool closings that carry to tomorrow.</span>
                <span><b className="text-slate-800">Var</b> — count minus expected. Rose = shortfall; Fix posts an audited correction; ✓ = verified.</span>
                <span><b className="text-slate-800">Amount</b> — bill-line value sold today at realized rates; hover for the TP/NTP split.</span>
                {!locked && <span className="col-span-2"><b className="text-slate-800">Bill</b> — posts a missed sale onto this register day; receive/out live in the ⋯ menu.</span>}
                <span className="col-span-2 text-slate-400">Rose-tinted row = variance, negative stock, or unlinked sales — look there first.</span>
              </div>
            </>
          )}
        </div>
      </div>
      )}

      {/* Register table — Option C: the header is its own table inside a
          sticky DIV; the body is a second table below it. table-fixed +
          ONE shared colgroup = identical column geometry — nothing to
          sync, and Chromium's cell-sticky repaint bug can't apply (a
          sticky DIV is solid). scrollPaddingTop stops focus() landing a
          row under the ~64px header; no top padding on the scrollport =
          no see-through strip where rows used to peek ABOVE the header. */}
      <div ref={scrollRef} className="flex-1 overflow-auto px-3 sm:px-6 pb-2" style={{ scrollPaddingTop: 84, scrollPaddingBottom: 110 }}>
        {loading && !items.length ? (
          <div className="py-16 text-center text-sm text-slate-400">Loading register…</div>
        ) : !filtered.length ? (
          <EmptyState title="No rows match" description="Clear the search or filters." />
        ) : (
          // NO overflow-hidden on the card — it would become the sticky
          // boundary and kill the pinned header. mt-2 (not container
          // padding) gives the initial gap and scrolls away.
          <div className="rounded-2xl border border-slate-200/80 shadow-[0_8px_30px_rgba(15,23,42,0.04)] mt-2">
            {/* NO overflow-hidden here — it clips the header table's right
                side once h-scroll kicks in while the body keeps scrolling →
                columns split apart. Corners live on the th cells instead. */}
            <div className="sticky top-0 z-20">
              <table className="w-full table-fixed border-separate border-spacing-0 bg-white" style={{ minWidth: colMinW }}>
                {sharedCols}
                <thead>
                {groupedHead ? (
                  /* Wine grammar — two rows: group bands on top, sub-heads
                     under SOLD and CLOSING. The pinned DIV above means the
                     cells themselves need no sticky at all. */
                  <>
                    <tr className="text-xs uppercase tracking-[0.12em] text-slate-500">
                      <th rowSpan={2} className="text-left px-3 py-2.5 font-bold border-b-2 border-slate-200 bg-slate-50 rounded-tl-2xl">Item</th>
                      {showFlow && flowCols > 0 && (
                        <th colSpan={flowCols} className="text-center py-1.5 font-bold border-b border-slate-200 border-l-2 border-indigo-300 bg-slate-50 text-slate-500" title="Stock journey this morning → tonight">Flow</th>
                      )}
                      <th colSpan={1 + nPoolCols} className="text-center py-1.5 font-bold border-b border-slate-200 border-l-2 border-indigo-300 bg-violet-50/50 text-violet-700">Sold</th>
                      <th colSpan={1 + nPoolCols} className="text-center py-1.5 font-bold border-b border-slate-200 border-l-2 border-indigo-300 bg-amber-50 text-amber-700" title="Physical count — expected shows in-cell; Bill posts a missed sale; pool columns are the computed splits">Closing</th>
                      <th rowSpan={2} className="text-left pl-2 py-2.5 font-bold border-b-2 border-slate-200 border-l-2 border-indigo-300 bg-slate-50">Rate</th>
                      <th rowSpan={2} className="text-right pr-2 py-2.5 font-bold border-b-2 border-l border-slate-200 bg-slate-50">Amount</th>
                      <th rowSpan={2} className="text-center py-2.5 font-bold border-b-2 border-l border-slate-200 bg-slate-50">Var</th>
                      <th rowSpan={2} className="text-center py-2.5 font-bold border-b-2 border-l border-slate-200 bg-slate-50 rounded-tr-2xl">Act</th>
                    </tr>
                    <tr className="text-[10px] uppercase tracking-wider">
                      {showFlow && (<>
                        <>
                          <th className="text-right pr-1 py-1.5 font-bold border-b-2 border-slate-200 border-l-2 border-indigo-300 text-slate-500 bg-slate-50" title={lens === 'all' ? 'Counter opening this morning' : `${lens.toUpperCase()} counter opening this morning`}>Cop</th>
                          <th className="text-right pr-1 py-1.5 font-bold border-b-2 border-slate-200 !border-l !border-slate-200 text-slate-500 bg-slate-50" title={lens === 'all' ? 'Godown opening this morning — \'now\' inside the cell is the live level' : `${lens.toUpperCase()} godown opening this morning`}>God</th>
                          <th className="text-right pr-1 py-1.5 font-bold border-b-2 border-slate-200 !border-l !border-slate-200 text-slate-500 bg-slate-50" title={lens === 'all' ? 'Total premises opening (counter + godown)' : `${lens.toUpperCase()} pool total opening`}>Tot</th>
                          <th className="text-right pr-1 py-1.5 font-bold border-b-2 border-slate-200 !border-l !border-slate-200 text-slate-500 bg-slate-50" title={lens === 'all' ? 'Purchases into godown today' : `${lens.toUpperCase()} pool received today`}>Pur</th>
                          <th className="text-right pr-1 py-1.5 font-bold border-b-2 border-slate-200 !border-l !border-slate-200 text-slate-500 bg-slate-50" title={lens === 'all' ? 'Bottles pulled godown → counter today' : `${lens.toUpperCase()} bottles pulled godown → counter`}>G2C</th>
                        </>
                      </>)}
                      <th className="text-right pr-2 py-1.5 font-bold border-b-2 border-slate-200 border-l-2 border-indigo-300 text-violet-600 bg-violet-50/50" title="Total sold (billed + unbilled pours)">Tot</th>
                      {showTpCols && <th className="text-right pr-1 py-1.5 font-bold border-b-2 border-slate-200 !border-l !border-slate-200 text-indigo-500 bg-indigo-50/40" title="Sold from TP (excise-tracked) stock">TP</th>}
                      {showNtpCols && <th className="text-right pr-1 py-1.5 font-bold border-b-2 border-slate-200 !border-l !border-slate-200 text-rose-500 bg-rose-50/40" title="Sold from non-TP (direct) stock">NTP</th>}
                      <th className="text-center py-1.5 font-bold border-b-2 border-slate-200 border-l-2 border-indigo-300 text-amber-600 bg-amber-50" title="Sealed bottles + open ml; Enter empty accepts expected; Bill posts a missed sale">Count<span className="block normal-case tracking-normal text-[9px] font-semibold text-amber-500">exp · btl+ml</span></th>
                      {showTpCols && <th className="text-right pr-1 py-1.5 font-bold border-b-2 border-slate-200 !border-l !border-slate-200 text-indigo-500 bg-indigo-50/40" title="TP stock left at the counter — tomorrow's counter TP opening">TP</th>}
                      {showNtpCols && <th className="text-right pr-1 py-1.5 font-bold border-b-2 border-slate-200 !border-l !border-slate-200 text-rose-500 bg-rose-50/40" title="Non-TP stock left at the counter — tomorrow's counter non-TP opening">NTP</th>}
                    </tr>
                  </>
                ) : (
                  /* Single-row header — pinned by the DIV above it, so
                     the cells themselves need no sticky at all. */
                <tr className="text-xs uppercase tracking-[0.12em] text-slate-500">
                  {headCols.map((h, i) => (
                    <th
                      key={h}
                      className={`py-2.5 font-bold border-b-2 border-slate-200 ${i === 0 ? '' : 'border-l border-slate-200'} ${
                        i === 0 ? 'text-left px-3 rounded-tl-2xl'
                          : i === headCols.length - 1 ? 'text-center rounded-tr-2xl'
                          : h === 'Rate' ? 'text-left pl-2'
                          : CENTER_COLS.has(h) ? 'text-center'
                          : 'text-right pr-2'
                      } ${(h === 'Physical' || h === 'Count') ? 'text-amber-700 bg-amber-50' : 'bg-slate-50'} ${h === 'Expected' ? 'text-emerald-700 bg-emerald-50' : ''}`}
                      title={(h === 'Physical' || h === 'Count')
                        ? 'Bottles, or bottles+open ml (e.g. 2+450); c = case'
                        : h === 'Expected' ? 'Expected closing = open + purchased − sold − outs'
                        : h === 'Open' ? (book === 'counter' ? 'Counter opening this morning' : 'Godown opening this morning')
                        : h === 'Cop' ? 'Counter opening this morning'
                        : h === 'God' ? 'Godown opening this morning — the Godown book shows today\'s level'
                        : h === 'Tot' ? 'Total premises opening (counter + godown)'
                        : h === 'Pur' ? 'Purchases into godown today'
                        : h === 'G2C' ? 'Bottles pulled godown → counter today'
                        : h === 'Opening' ? 'Premises opening this morning (counter + godown)'
                        : undefined}
                    >{h}{(h === 'Physical' || h === 'Count') && (
                      <span className="block normal-case tracking-normal text-[9px] font-semibold text-amber-500">
                        btl+ml
                      </span>
                    )}</th>
                  ))}
                </tr>
                )}
                </thead>
              </table>
            </div>
            <table className="w-full table-fixed border-separate border-spacing-0 bg-white" style={{ minWidth: colMinW }}>
              {sharedCols}
              <tbody>
              {[...bySection.entries()].map(([key, rows]) => {
                const sec = sectionMeta.get(key) || { label: key, subtotal: {} }
                const isCollapsed = collapsed[key]
                return (
                  <React.Fragment key={key}>
                    <tr
                      onClick={() => {
                        // Collapsing the section holding the band drops the
                        // band — an invisible selRow would dim every row.
                        if (!collapsed[key] && selRow != null && rows.some((r) => r.item_id === selRow)) setSelRow(null)
                        setCollapsed((c) => ({ ...c, [key]: !c[key] }))
                      }}
                      className="bg-slate-100/90 cursor-pointer select-none [&>td]:border-t-2 [&>td]:border-t-slate-400 [&>td]:border-b [&>td]:border-b-slate-200/60"
                    >
                      <td colSpan={tableCols} className="px-3 py-2">
                        <div className="flex items-center gap-2">
                          <ChevronRight className={`w-3.5 h-3.5 text-slate-500 transition-transform ${isCollapsed ? '' : 'rotate-90'}`} />
                          <span className="text-xs font-extrabold tracking-[0.14em] text-slate-700 uppercase">{sec.label}</span>
                          <span className="text-xs text-slate-400 tabular-nums">{rows.length} items</span>
                          {isCollapsed ? (
                            <span className="ml-auto text-xs font-semibold text-slate-500 tabular-nums">
                              {secLine(rows)}
                            </span>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                    {!isCollapsed && (() => {
                      // Sub-brand blocks — saved groups with 2+ items in this
                      // section render under a bold sub-header + subtotal row;
                      // singletons and ungrouped items stay flat.
                      const byGrp = new Map()
                      for (const r of rows) {
                        const g = grpOf.get(r.item_id)
                        if (!g) continue
                        if (!byGrp.has(g)) byGrp.set(g, [])
                        byGrp.get(g).push(r)
                      }
                      const grpRows = new Set()
                      for (const m of byGrp.values()) if (m.length >= 2) m.forEach((r) => grpRows.add(r.item_id))
                      const emitted = new Set()
                      const blocks = []
                      for (const r of rows) {
                        const g = grpOf.get(r.item_id)
                        if (g && grpRows.has(r.item_id)) {
                          if (emitted.has(g)) continue
                          emitted.add(g)
                          blocks.push({ t: 'g', g, members: byGrp.get(g) })
                        } else blocks.push({ t: 'r', r })
                      }
                      return blocks.map((b, bi) => b.t === 'r' ? renderRow(b.r) : (
                        <React.Fragment key={`sg-${bi}`}>
                          <tr className="bg-amber-100 [&>td]:border-t-2 [&>td]:border-t-amber-400 [&>td]:border-b [&>td]:border-b-amber-200">
                            <td colSpan={tableCols} className="px-3 py-1.5">
                              <span className="pl-3 text-xs font-extrabold uppercase tracking-[0.1em] text-amber-900">{b.g}</span>
                              <span className="ml-2 text-[11px] font-bold text-amber-600 tabular-nums">{b.members.length} items</span>
                            </td>
                          </tr>
                          {b.members.map(renderRow)}
                          <tr className="bg-amber-100/80 text-xs font-black text-amber-950 [&>td]:border-t-2 [&>td]:border-t-amber-400">
                            <td className="px-3 py-1.5 pl-6 uppercase tracking-wide">{b.g} — subtotal</td>
                            {secTotalCells(b.members).map((v, i) => (
                              <td key={i} className="text-right font-mono tabular-nums pr-2">{v == null ? '' : (i === moneyIdx ? money(v) : num(v))}</td>
                            ))}
                          </tr>
                        </React.Fragment>
                      ))
                    })()}
                    {!isCollapsed && (
                      <tr className="bg-slate-50/80 [&>td]:border-t-2 [&>td]:border-t-slate-400 [&>td]:border-b-2 [&>td]:border-b-slate-300 text-xs font-bold text-slate-500">
                        <td className="px-3 py-1.5">Section total</td>
                        {secTotalCells(rows).map((v, i) => (
                          <td key={i} className="text-right font-mono tabular-nums pr-2">{v == null ? '' : (i === moneyIdx ? money(v) : num(v))}</td>
                        ))}
                      </tr>
                    )}
                  </React.Fragment>
                )
              })}
            </tbody>
            <tfoot>
              <tr className="bg-slate-900 text-sm font-black text-white [&>td:first-child]:rounded-bl-2xl [&>td:last-child]:rounded-br-2xl [&>td+td]:border-l [&>td+td]:border-slate-700">
                <td className="px-3 py-3">Totals ({items.length} products)</td>
                {secTotalCells(items).map((v, i) => (
                  <td key={i} className="text-right font-mono tabular-nums pr-2 text-slate-200">{v == null ? '' : (i === moneyIdx ? money(v) : num(v))}</td>
                ))}
              </tr>
            </tfoot>
          </table>
          </div>
        )}
        {data?.dataset_hash ? (
          <div className="py-1.5 pr-1 text-right text-xs text-slate-400 font-mono">
            Dataset fingerprint {String(data.dataset_hash).slice(0, 8)}
          </div>
        ) : null}
      </div>

      {/* Modals */}
      {setupOpen && <CatalogueSetup onClose={() => setSetupOpen(false)} onSaved={() => { setSetupOpen(false); load() }} />}
      {billsOpen && (
        <DayBillsModal
          date={date}
          locked={locked}
          isOwner={isOwner}
          onClose={() => setBillsOpen(false)}
          onChanged={() => load()}
        />
      )}
      {/* Pick the product first when adding a bill to a prior date. */}
      {billPickDate && (
        <Modal isOpen onClose={() => setBillPickDate(null)} title={`Add bill to ${billPickDate} — pick item`} size="md">
          <div className="relative mb-2">
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              autoFocus
              value={pickSearch}
              onChange={(e) => setPickSearch(e.target.value)}
              placeholder="Search item…"
              className="w-full pl-8 pr-3 py-2 border border-slate-200 rounded-lg text-sm outline-none focus:border-amber-400"
            />
          </div>
          <div className="max-h-80 overflow-auto border border-slate-100 rounded-xl divide-y divide-slate-50">
            {items
              .filter((r) => matches(pickSearch, r.name, r.category))
              .map((r) => (
                <button
                  key={r.item_id}
                  type="button"
                  onClick={() => { setMissedBillDate(billPickDate); setMissedBill(r); setBillPickDate(null) }}
                  className="w-full text-left px-3 py-2.5 hover:bg-amber-50 flex items-center gap-3"
                >
                  <span className="flex-1 min-w-0 text-sm font-semibold text-slate-800 line-clamp-2">{r.name}</span>
                  <span className="text-xs text-slate-400">{r.category}</span>
                </button>
              ))}
          </div>
        </Modal>
      )}
      {shiftRow && (
        <ShiftSaleModal
          row={shiftRow}
          date={date}
          userId={user?.id}
          targets={items}
          onClose={() => setShiftRow(null)}
          onSaved={() => { setShiftRow(null); load() }}
        />
      )}
      {missedBill && (
        <MissedBillModal
          row={missedBill}
          date={missedBillDate || date}
          userId={user?.id}
          defaultPool={poolSeg !== 'all' ? poolSeg : autoPoolFor(missedBill)}
          initialGap={missedGap}
          locked={missedBillDate === date || missedBillDate == null ? locked : false}
          onClose={() => { setMissedBill(null); setMissedGap(null) }}
          onSaved={() => { setMissedBill(null); setMissedGap(null); load() }}
        />
      )}
      {addOpen && (
        <AddItemModal
          userId={user?.id}
          onClose={() => setAddOpen(false)}
          onSaved={() => load()}
        />
      )}
      {grpEdit && (
        <GroupEditorModal
          groups={filterGroups}
          initial={grpEdit}
          onClose={() => setGrpEdit(null)}
          onDelete={grpEdit.id ? async () => {
            await saveGroups(filterGroups.filter((g) => g.id !== grpEdit.id))
            if (grpId === grpEdit.id) setGrpId('all')
            setGrpEdit(null)
            toast.success('Group deleted')
          } : null}
          onSave={async (g, moveIds) => {
            let next = [...filterGroups.filter((x) => x.id !== g.id), g]
            // Bulk move: pull the saved members out of every other group so
            // assignment stays exclusive instead of silently double-joining.
            if (moveIds?.length) {
              next = next.map((x) => {
                if (x.id === g.id) return x
                let y = x
                for (const iid of moveIds) if (groupEff(x).has(iid)) y = grpRemoveFrom(y, iid, autoHasFor(x, iid))
                return y
              })
            }
            await saveGroups(next)
            setGrpId(g.id)
            setGrpEdit(null)
            toast.success(`Group “${g.name}” saved — use it in the brand filter`)
          }}
        />
      )}
      {grpPickRow && (
        <GroupPickModal
          row={grpPickRow}
          groups={filterGroups}
          effOf={groupEff}
          onClose={() => setGrpPickRow(null)}
          onToggle={async (gid, on, keep) => {
            const iid = grpPickRow.item_id
            await saveGroups(filterGroups.map((g) => {
              if (g.id === gid) {
                return on ? grpAddTo(g, iid, autoHasFor(g, iid)) : grpRemoveFrom(g, iid, autoHasFor(g, iid))
              }
              // Move semantics: adding to the picked group removes the brand
              // from every other group unless 'Keep in other groups' is on.
              if (on && !keep && groupEff(g).has(iid)) {
                return grpRemoveFrom(g, iid, autoHasFor(g, iid))
              }
              return g
            }))
          }}
          onNew={(row) => { setGrpPickRow(null); setGrpEdit({ name: '', ids: new Set([row.item_id]) }) }}
        />
      )}
      {reasonModal && (
        <ReasonModal
          item={reasonModal.row}
          physical={reasonModal.physical}
          system={reasonModal.row.closing_raw}
          onPick={pickReason}
          onClose={() => setReasonModal(null)}
        />
      )}
      {recvModal && (
        <QuickReceiveModal
          row={recvModal}
          date={date}
          defaultPool={poolSeg === 'all' ? 'ntp' : poolSeg}
          userId={user?.id}
          onClose={() => setRecvModal(null)}
          onSaved={() => { setRecvModal(null); load() }}
        />
      )}
      {outModal && (
        <RecordOutModal
          row={outModal}
          date={date}
          userId={user?.id}
          onClose={() => setOutModal(null)}
          onSaved={() => { setOutModal(null); load() }}
        />
      )}
      {verifyOpen && (
        <VerifySheet
          items={items}
          warnings={warnings}
          busy={busy === 'verifyDay'}
          onClose={() => setVerifyOpen(false)}
          onConfirm={() => { setVerifyOpen(false); dayAction('verifyDay', 'verified') }}
        />
      )}
      <ConfirmDialog
        isOpen={confirm === 'close'}
        onClose={() => setConfirm(null)}
        onConfirm={() => { setConfirm(null); dayAction('closeDay', 'closed') }}
        title="Close this day?"
        message="The register is locked and the fingerprint is stored. Only the owner can reopen it."
        confirmLabel="Close day"
        confirmVariant="primary"
      />
      <ConfirmDialog
        isOpen={confirm === 'reopen'}
        onClose={() => setConfirm(null)}
        onConfirm={() => { setConfirm(null); dayAction('reopenDay', 'reopened') }}
        title="Reopen this day?"
        message="The day drops back to draft. You'll need to verify and close it again."
        confirmLabel="Reopen"
      />
      {confirm?.fix && (
        <FixChoiceModal
          row={confirm.fix}
          busy={busy.startsWith('fix-')}
          onClose={() => setConfirm(null)}
          onSold={(r) => {
            setConfirm(null)
            setMissedGap(Math.abs(Number(r.verification?.variance) || 0))
            setMissedBillDate(date)
            setMissedBill(r)
          }}
          onAdjust={(r, pin) => fixVariance(r, pin)}
        />
      )}
      <ConfirmDialog
        isOpen={confirm === 'countAll'}
        onClose={() => setConfirm(null)}
        onConfirm={() => { setConfirm(null); countAll() }}
        title="Accept remaining as expected?"
        message={`Fills ${warnings.uncounted} uncounted item(s) with the expected closing (counter + godown). Rows already counted are untouched.`}
        confirmLabel="Accept remaining"
        loading={busy === 'countAll'}
      />
    </div>
  )
}
