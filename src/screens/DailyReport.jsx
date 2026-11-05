import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ChevronLeft, ChevronRight, Calendar, Search, Printer, Download,
  FileSpreadsheet, ClipboardCheck, Lock, LockOpen, Settings2,
  CheckCircle2, AlertTriangle, RefreshCw, BookOpenCheck, X, FileText, Receipt,
} from 'lucide-react'
import { TopBar } from '../components/TopBar'
import { Button, IconButton } from '../components/shared/Button'
import { Modal, ConfirmDialog } from '../components/Modal'
import { EmptyState } from '../components/EmptyState'
import { useToast } from '../components/Toast'
import { useAuthStore } from '../store/authStore'
import { useSettingsStore } from '../store/settingsStore'
import { useT } from '../hooks/useT'
import { PoolChips } from '../components/stock/PoolChips'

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
// Zero shows as a blank cell — the eye should land on numbers that moved.
const zb = (v) => (nz(v) ? num(v) : '')

// Count grammar (mirrors services/register/DailyRegisterService.parseCountInput):
//   9 | 9+420 | 2c | 2c+3 | 2c+3+400   — bottles + open-bottle ml, c = case.
function parseCount(raw, sizeMl, caseSize) {
  const s = String(raw == null ? '' : raw).trim().toLowerCase().replace(/\s+/g, '')
  if (!s) return { ok: false, empty: true }
  const size = Number(sizeMl) || 1
  const parts = s.split('+')
  if (parts.length > 3) return { ok: false }
  const hasCase = parts[0].endsWith('c')
  let full = 0; let openMl = 0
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
      if (n >= size) return { ok: false }
      openMl = n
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
const splitText = (total, sizeMl) => {
  const s = splitOf(total, sizeMl)
  return s.openMl > 0 ? `${s.full} + ${s.openMl}ml` : `${s.full}`
}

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
function CountCell({ row, locked, onSave, inputRef, onNav }) {
  const [text, setText] = useState('')
  const [state, setState] = useState('idle') // idle | editing | error
  const sys = row.closing_raw
  const ver = row.verification

  // Reflect the saved value whenever the server payload refreshes (but not mid-typing).
  useEffect(() => {
    if (state === 'editing') return
    setText(ver ? splitText(ver.physical_closing, row.bottle_size_ml) : '')
    setState('idle')
  }, [ver ? ver.physical_closing : null, ver ? ver.status : null])

  const sysSplit = splitOf(sys, row.bottle_size_ml)
  const expectedHint = row.sealed_only
    ? num(sys)
    : sysSplit.openMl > 0 ? `${sysSplit.full}+${sysSplit.openMl}` : String(sysSplit.full)
  const sealedOnly = row.sealed_only
  const hasVar = ver && nz(ver.variance)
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
    const parsed = parseCount(text, row.bottle_size_ml, row.case_size)
    if (parsed.empty) {
      // Empty Enter = accept expected. Clamp at 0 — physical can't go below zero.
      const v = Math.max(0, Number(sys) || 0)
      setText(splitText(v, row.bottle_size_ml)); onSave(row, v, ''); return
    }
    if (!parsed.ok || (sealedOnly && Math.abs(parsed.total - Math.round(parsed.total)) > EPS)) {
      setState('error')
      return
    }
    const physical = sealedOnly ? Math.round(parsed.total) : parsed.total
    setState('idle')
    onSave(row, physical, '')
  }

  return (
    <input
      ref={inputRef}
      value={text}
      disabled={locked}
      spellCheck={false}
      autoComplete="off"
      placeholder={ver ? '' : 'Count'}
      title={locked
        ? 'Day is locked'
        : `Physical count (bottles + open ml). Expected ${expectedHint}. Enter empty to accept expected.`}
      onFocus={(e) => { setState('editing'); e.target.select() }}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => { if (state !== 'editing') setState('idle') }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { e.preventDefault(); commit() }
        else if (e.key === 'ArrowDown') { e.preventDefault(); onNav?.(1) }
        else if (e.key === 'ArrowUp') { e.preventDefault(); onNav?.(-1) }
        else if (e.key === 'Escape') { setText(ver ? splitText(ver.physical_closing, row.bottle_size_ml) : ''); setState('idle'); e.target.blur() }
      }}
      className={`w-[5.5rem] text-right px-2.5 py-1.5 rounded-md border text-[13px] font-semibold font-mono tracking-tight
        outline-none focus:ring-2 focus:ring-amber-400/60 focus:border-amber-400 ${tone}
        ${state === 'error' ? 'ring-2 ring-rose-400 border-rose-400' : ''}
        placeholder:text-slate-300 placeholder:font-medium`}
    />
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
function OtherReason({ onPick }) {
  const [v, setV] = useState('')
  return (
    <div className="flex gap-2 items-center" onClick={(e) => e.stopPropagation()}>
      <input
        value={v}
        onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && v.trim()) onPick(v.trim()) }}
        placeholder="Type reason…"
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
    }).catch(() => toast.error('Failed to load products'))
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
    const q = search.toLowerCase()
    return (items || []).filter((i) => {
      if (tab === 'stock' && !hasStock(i)) return false
      if (tab === 'tracked' && !i.in_catalogue) return false
      return !q || `${i.name} ${i.category}`.toLowerCase().includes(q)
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
    if (res?.success) { toast.success(`Register tracking ${res.count} items`); onSaved() }
    else toast.error((res?.errors || ['Save failed']).join('; '))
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
            placeholder="Expected count"
            className="w-28 px-2.5 py-1.5 border border-gray-200 rounded-lg text-xs outline-none focus:border-amber-400"
          />
        </div>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button onClick={save} loading={saving} disabled={!sel.size}>Save catalogue</Button>
      </>}>
      <div className="flex items-center gap-2 mb-2">
        <div className="flex-1 relative">
          <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search product or category…"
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
        <span className="ml-auto text-[11px] text-gray-400">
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
        <div className="max-h-[55vh] overflow-y-auto border border-gray-100 rounded-xl">
          {groups.map(([cat, rows]) => {
            const catSel = rows.filter((i) => sel.has(i.item_id)).length
            return (
              <div key={cat}>
                <div className="sticky top-0 z-10 flex items-center gap-2 px-3 py-1.5 bg-gray-50 border-b border-gray-100">
                  <span className="text-[11px] font-bold uppercase tracking-wide text-gray-500">{cat}</span>
                  <span className="text-[11px] text-gray-400">{catSel}/{rows.length}</span>
                  <button onClick={() => toggleGroup(rows, true)}
                    className="ml-auto text-[11px] font-semibold text-amber-700 hover:underline">all</button>
                  <button onClick={() => toggleGroup(rows, false)}
                    className="text-[11px] font-semibold text-gray-400 hover:underline">none</button>
                </div>
                <div className="divide-y divide-gray-50">
                  {rows.map((i) => (
                    <label key={i.item_id} className="flex items-center gap-3 px-4 py-2 hover:bg-gray-50 cursor-pointer">
                      <input type="checkbox" checked={sel.has(i.item_id)} onChange={() => toggle(i.item_id)}
                        className="w-4 h-4 accent-amber-500" />
                      <span className="flex-1 min-w-0 text-sm font-medium text-gray-800 truncate">{i.name}</span>
                      <span className="text-xs text-gray-400 shrink-0">{i.bottle_size_ml || '—'}ml</span>
                      {hasStock(i) ? (
                        <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded shrink-0"
                          title={`counter ${num(i.counter_stock)} · store ${num(i.store_stock)}`}>
                          {num(i.current_stock)} btl
                        </span>
                      ) : (
                        <span className="text-[11px] text-gray-300 shrink-0">no stock</span>
                      )}
                      {i.in_catalogue && <span className="text-[11px] font-bold text-blue-600 bg-blue-50 px-1.5 py-0.5 rounded shrink-0">TRACKED</span>}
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
function MissedBillModal({ row, date, userId, locked, onClose, onSaved }) {
  const toast = useToast()
  const [options, setOptions] = useState(null)
  const [bills, setBills] = useState([])
  const [qty, setQty] = useState({})
  const [pay, setPay] = useState('cash')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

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
        setBills(billRes?.bills || [])
        const init = {}
        for (const o of (optRes?.options || [])) init[o.menu_item_id] = ''
        // Pre-fill from the unlinked-sales shortfall: convert the missing
        // bottles to the best-fit sale option (sealed first, else largest peg).
        const gap = Number(row.unlinked_sales) || 0
        const opts = optRes?.options || []
        if (gap > EPS && opts.length) {
          const sealed = opts.find((o) => !o.peg_size_ml) || opts[opts.length - 1]
          const sizeMl = sealed.peg_size_ml || (row.bottle_size_ml || 750)
          init[sealed.menu_item_id] = String(Math.max(1, Math.ceil(gap * (row.bottle_size_ml || 750) / sizeMl - EPS)))
        }
        setQty(init)
      } catch (e) {
        if (alive) setErr(e.message || 'Load failed')
      }
    })()
    return () => { alive = false }
  }, [row.item_id, date])

  const lines = (options || [])
    .map((o) => ({ menu_item_id: o.menu_item_id, quantity: parseFloat(qty[o.menu_item_id]), meta: o }))
    .filter((l) => Number.isFinite(l.quantity) && l.quantity > 0)

  const preview = lines.reduce((s, l) => s + l.quantity * (l.meta.price || 0), 0)

  const submit = async () => {
    if (locked) return
    if (!lines.length) { setErr('Enter quantity for at least one size'); return }
    setBusy(true); setErr('')
    try {
      const res = await window.api.dailyRegister.createMissedSale({
        date,
        itemId: row.item_id,
        lines: lines.map(({ menu_item_id, quantity }) => ({ menu_item_id, quantity })),
        userId,
        paymentMethod: pay,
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
          <div className="text-xs text-gray-500">
            {lines.length ? <>Est. {money(preview)} · tax added on bill</> : 'Pick peg or bottle qty'}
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
        {err ? <div className="text-sm text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2">{err}</div> : null}
        {options == null ? (
          <div className="py-6 text-center text-sm text-gray-400">Loading sizes…</div>
        ) : options.length === 0 ? (
          <div className="py-4 text-sm text-amber-700 bg-amber-50 border border-amber-100 rounded-lg px-3">
            No menu peg/bottle linked to this brand. Add sizes under Menu first.
          </div>
        ) : (
          <div className="border border-gray-100 rounded-xl divide-y divide-gray-50 overflow-hidden">
            {options.map((o) => (
              <div key={o.menu_item_id} className="flex items-center gap-3 px-3 py-2.5">
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-semibold text-gray-800">{o.unit_label}</div>
                  <div className="text-[11px] text-gray-400 truncate">{o.name}</div>
                </div>
                <div className="text-sm font-mono font-semibold text-gray-700 w-16 text-right">{money(o.price)}</div>
                <input
                  type="number"
                  min="0"
                  step="1"
                  inputMode="numeric"
                  disabled={locked || busy}
                  value={qty[o.menu_item_id] ?? ''}
                  onChange={(e) => setQty((q) => ({ ...q, [o.menu_item_id]: e.target.value }))}
                  placeholder="0"
                  className="w-16 px-2 py-1.5 text-sm font-mono text-right border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400"
                />
              </div>
            ))}
          </div>
        )}
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-extrabold tracking-wider text-gray-400 uppercase">Pay</span>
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
          <div className="text-[11px] font-extrabold tracking-wider text-gray-400 uppercase mb-1.5">
            Today&apos;s bills for this brand
          </div>
          {!bills.length ? (
            <div className="text-xs text-gray-400 py-2">No bills attributed yet on {fmtDate(date)}.</div>
          ) : (
            <div className="max-h-36 overflow-y-auto border border-gray-100 rounded-xl divide-y divide-gray-50">
              {bills.map((b) => (
                <div key={b.id} className={`flex items-center gap-2 px-3 py-1.5 text-xs ${b.is_voided ? 'opacity-50 line-through' : ''}`}>
                  <span className="font-mono font-semibold text-gray-700">{b.bill_number}</span>
                  <span className="text-gray-400">{b.sizes}</span>
                  <span className="ml-auto font-mono text-gray-800">{money(b.amount || b.grand_total)}</span>
                </div>
              ))}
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
function QuickReceiveModal({ row, defaultPool, userId, onClose, onSaved }) {
  const toast = useToast()
  const [qty, setQty] = useState('')
  const [pool, setPool] = useState(defaultPool === 'tp' ? 'tp' : 'ntp')
  const [tpNo, setTpNo] = useState('')
  const [tpDt, setTpDt] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async () => {
    const q = parseFloat(qty)
    if (!Number.isFinite(q) || q <= 0) { toast.error('Enter bottles received'); return }
    setBusy(true)
    const res = await window.api.dailyRegister.quickReceive({
      itemId: row.item_id, qty: q, pool, tpNumber: tpNo, tpDate: tpDt, userId, note,
    })
    setBusy(false)
    if (res?.success) { toast.success(`${num(q)} × ${row.name} → godown (${pool.toUpperCase()})`); onSaved() }
    else toast.error(res?.error || 'Receive failed')
  }

  return (
    <Modal isOpen onClose={onClose} title={`Receive — ${row.name}`} size="sm"
      footer={<>
        <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button onClick={submit} loading={busy}>Add to godown</Button>
      </>}>
      <div className="space-y-4">
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-extrabold tracking-wider text-gray-400 uppercase">Pool</span>
          {[['tp', 'TP (excise-tracked)'], ['ntp', 'Non-TP (direct)']].map(([k, l]) => (
            <button key={k} type="button" onClick={() => setPool(k)}
              className={`px-3 py-1.5 text-xs font-bold rounded-lg border ${pool === k
                ? k === 'tp' ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-rose-600 text-white border-rose-600'
                : 'bg-white text-gray-600 border-gray-200'}`}>{l}</button>
          ))}
        </div>
        <div>
          <div className="text-[11px] font-extrabold tracking-wider text-gray-400 uppercase mb-1.5">Bottles received</div>
          <input
            autoFocus type="number" min="0" step="any" value={qty}
            onChange={(e) => setQty(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && submit()}
            placeholder={row.case_size ? `${row.case_size} = one case` : '0'}
            className="w-full px-3 py-2 border border-gray-200 rounded-lg text-lg font-mono font-bold text-right outline-none focus:border-amber-400"
          />
          {row.case_size ? <div className="text-[11px] text-gray-400 mt-1">case size {row.case_size} btl</div> : null}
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
              <div className="mt-1.5 text-[11px] font-bold text-amber-600">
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
        <p className="text-[11px] text-gray-400">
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
function RecordOutModal({ row, userId, onClose, onSaved }) {
  const toast = useToast()
  const [qty, setQty] = useState('')
  const [reason, setReason] = useState('breakage')
  const [source, setSource] = useState('counter')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async () => {
    const q = parseFloat(qty)
    if (!Number.isFinite(q) || q <= 0) { toast.error('Enter the quantity out'); return }
    setBusy(true)
    const res = await window.api.dailyRegister.recordOut({
      itemId: row.item_id, qty: q, reason, source, userId, note,
    })
    setBusy(false)
    if (res?.success) { toast.success(`${num(q)} × ${row.name} out (${reason})`); onSaved() }
    else toast.error(res?.error || 'Out failed')
  }

  return (
    <Modal isOpen onClose={onClose} title={`Out — ${row.name}`} size="sm"
      footer={<>
        <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="danger" onClick={submit} loading={busy}>Record out</Button>
      </>}>
      <div className="space-y-4">
        <div>
          <div className="text-[11px] font-extrabold tracking-wider text-gray-400 uppercase mb-1.5">Reason</div>
          <div className="flex flex-wrap gap-1.5">
            {OUT_REASONS.map(([k, l]) => (
              <button key={k} type="button" onClick={() => setReason(k)}
                className={`px-2.5 py-1 text-xs font-bold rounded-lg border ${reason === k ? 'bg-rose-600 text-white border-rose-600' : 'bg-white text-gray-600 border-gray-200'}`}>{l}</button>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-extrabold tracking-wider text-gray-400 uppercase">From</span>
          {[['counter', 'Counter'], ['store', 'Godown']].map(([k, l]) => (
            <button key={k} type="button" onClick={() => setSource(k)}
              className={`px-3 py-1.5 text-xs font-bold rounded-lg border ${source === k ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-600 border-gray-200'}`}>{l}</button>
          ))}
        </div>
        <div>
          <div className="text-[11px] font-extrabold tracking-wider text-gray-400 uppercase mb-1.5">Bottles out</div>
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
  const pending = items.filter((r) => !r.verification || r.verification.status === 'draft').length
  const openVar = items.filter((r) => r.verification && nz(r.verification.variance) && r.verification.status === 'draft').length
  const unlinked = warnings.unlinked_sales?.length || 0
  const tpTotal = items.reduce((s, r) => s + (Number(r.tp_pool) || 0), 0)
  const ntpTotal = items.reduce((s, r) => s + (Number(r.ntp_pool) || 0), 0)
  return (
    <Modal isOpen onClose={onClose} title="Verify this day?" size="sm"
      footer={<>
        <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button onClick={onConfirm} loading={busy} icon={ClipboardCheck}>Verify day</Button>
      </>}>
      <div className="space-y-3 text-sm">
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-lg border border-gray-200 px-3 py-2">
            <div className="text-[10px] font-extrabold tracking-widest text-gray-400 uppercase">Counted</div>
            <div className="text-lg font-extrabold">{items.length - pending}<span className="text-xs text-gray-400 font-semibold">/{items.length}</span></div>
          </div>
          <div className={`rounded-lg border px-3 py-2 ${pending ? 'border-amber-200 bg-amber-50' : 'border-emerald-200 bg-emerald-50'}`}>
            <div className="text-[10px] font-extrabold tracking-widest text-gray-400 uppercase">Pending counts</div>
            <div className={`text-lg font-extrabold ${pending ? 'text-amber-700' : 'text-emerald-700'}`}>{pending}</div>
          </div>
          <div className={`rounded-lg border px-3 py-2 ${openVar ? 'border-red-200 bg-red-50' : 'border-emerald-200 bg-emerald-50'}`}>
            <div className="text-[10px] font-extrabold tracking-widest text-gray-400 uppercase">Open variances</div>
            <div className={`text-lg font-extrabold ${openVar ? 'text-red-700' : 'text-emerald-700'}`}>{openVar}</div>
          </div>
          <div className={`rounded-lg border px-3 py-2 ${unlinked ? 'border-amber-200 bg-amber-50' : 'border-gray-200'}`}>
            <div className="text-[10px] font-extrabold tracking-widest text-gray-400 uppercase">Unlinked sales</div>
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

// KPI tile — the five numbers the day book answers at a glance.
function Kpi({ label, value, sub, accent, money: isMoney }) {
  return (
    <div className={`rounded-xl px-4 py-3 border ${
      accent
        ? 'bg-gradient-to-br from-emerald-50 to-white border-emerald-200/80'
        : 'bg-white border-slate-200/80 shadow-[0_1px_0_rgba(15,23,42,0.04)]'
    }`}>
      <div className="text-[10px] font-bold tracking-[0.14em] text-slate-400 uppercase">{label}</div>
      <div className={`mt-1 font-extrabold tabular-nums tracking-tight leading-none text-slate-900 ${isMoney ? 'text-lg' : 'text-[1.35rem]'}`}>{value}</div>
      <div className="mt-1 text-[11px] text-slate-400 font-medium truncate">{sub}</div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Main screen
// ---------------------------------------------------------------------------
export function DailyReport() {
  const t = useT()
  const toast = useToast()
  const navigate = useNavigate()
  const { user } = useAuthStore()
  const isOwner = user?.role === 'owner'

  const [date, setDate] = useState(todayStr())
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState('')
  const [dates, setDates] = useState([])

  // view filters
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('all')
  const [segment, setSegment] = useState('all') // all | moved | discrepancies | needsCount
  const [book, setBook] = useState('day')       // day (merged) | counter | godown | total — which stock book the grid shows
  // Pool view filter — display-only: which pool holds stock end-of-day.
  // tp = excise-tracked · ntp = direct purchase. Never alters the math.
  const [poolSeg, setPoolSeg] = useState('all') // all | tp | ntp
  const hideNonTp = useSettingsStore(s => s.getSetting('hide_non_tp')) === 'true'
  const [openBottles, setOpenBottles] = useState(false)
  const [collapsed, setCollapsed] = useState({})

  // flows
  const [setupOpen, setSetupOpen] = useState(false)
  const [reasonModal, setReasonModal] = useState(null) // {row, physical}
  const [confirm, setConfirm] = useState(null)        // 'close' | 'reopen' | {fix: row}
  const [missedBill, setMissedBill] = useState(null)  // row → MissedBillModal
  const [recvModal, setRecvModal] = useState(null)    // row → QuickReceiveModal
  const [outModal, setOutModal] = useState(null)      // row → RecordOutModal
  const [verifyOpen, setVerifyOpen] = useState(false)
  const cellRefs = useRef({})
  const reloadTimer = useRef(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const rep = await window.api.dailyRegister.getReport(date)
      setData(rep)
    } catch (e) {
      toast.error(e.message || 'Failed to load register')
    }
    setLoading(false)
  }, [date])

  useEffect(() => { load() }, [load])
  useEffect(() => {
    window.api.dailyRegister.getDates?.().then((r) => r?.success && setDates(r.dates)).catch(() => {})
  }, [])
  // Cross-window refresh + writes nudge (debounced so rapid saves don't flicker).
  useEffect(() => {
    if (!window.api.dailyRegister?.onChanged) return undefined
    return window.api.dailyRegister.onChanged(() => {
      clearTimeout(reloadTimer.current)
      reloadTimer.current = setTimeout(load, 400)
    })
  }, [load])

  // Live sync — a POS bill or Bar Stock commit elsewhere nudges the register
  // too (service-changed fires on every stock/money commit).
  useEffect(() => {
    if (!window.api.service?.onChanged) return undefined
    return window.api.service.onChanged(() => {
      clearTimeout(reloadTimer.current)
      reloadTimer.current = setTimeout(load, 400)
    })
  }, [load])

  const status = data?.report_status || 'draft'
  const locked = status === 'closed'
  const items = data?.items || []
  const warnings = data?.warnings || {}
  const vs = data?.verification_summary || {}

  const filtered = useMemo(() => items.filter((r) => {
    if (category !== 'all' && r.category_key !== category) return false
    if (search && !`${r.name} ${r.category}`.toLowerCase().includes(search.toLowerCase())) return false
    if (openBottles && !(r.pending_fraction > EPS)) return false
    // Pool pills — strict separation: TP shows only rows with TP stock or
    // TP activity today, NTP likewise. 'All' shows everything.
    if (!hideNonTp && poolSeg === 'tp' && ![r.tp_pool, r.tp_open, r.tp_recv, r.tp_sold, r.tp_out].some(nz)) return false
    if (!hideNonTp && poolSeg === 'ntp' && ![r.ntp_pool, r.ntp_open, r.ntp_recv, r.ntp_sold, r.ntp_out].some(nz)) return false
    if (segment === 'moved' && !(nz(r.received) || nz(r.sold_raw) || nz(r.breakage) || nz(r.other_out) || nz(r.c_in) || nz(r.c_ret))) return false
    if (segment === 'discrepancies' && !(r.verification && nz(r.verification.variance))) return false
    if (segment === 'needsCount' && r.verification && r.verification.status !== 'draft') return false
    return true
  }), [items, category, search, openBottles, segment, poolSeg, hideNonTp])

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

  const firstUncounted = useMemo(
    () => filtered.find((r) => !r.verification || r.verification.status === 'draft'),
    [filtered],
  )

  const focusCell = (id) => cellRefs.current[id]?.focus()
  const nextOf = (row, dir = 1) => {
    const i = filtered.indexOf(row)
    return filtered[i + dir] || null
  }

  // --- actions -------------------------------------------------------------
  const saveCount = async (row, physical, reason) => {
    const res = await window.api.dailyRegister.savePhysical({
      date, itemId: row.item_id, physical, reason, userId: user?.id,
    })
    if (!res?.success) { toast.error(res?.error || 'Save failed'); load(); return }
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
    if (!res?.success) toast.error(res?.error || 'Save failed')
    else if (res.status === 'draft') toast.error(`Variance ${res.variance} saved — needs FIX or reason change`)
    const nxt = nextOf(row)
    if (nxt) focusCell(nxt.item_id)
    load()
  }

  const fixVariance = async (row) => {
    setBusy(`fix-${row.item_id}`)
    const res = await window.api.dailyRegister.applyCorrection({
      date, itemId: row.item_id, idempotencyKey: crypto.randomUUID(), userId: user?.id,
    })
    setBusy('')
    setConfirm(null)
    if (res?.success) toast.success(res.already_applied ? 'Correction already applied' : `Stock set to ${num(res.new_total)}`)
    else toast.error(res?.error || 'Correction failed')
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
    if (res?.success === false) toast.error(res.error || 'Bulk count failed')
    else toast.success(`${res.count} item(s) counted at system closing`)
    load()
  }

  const doExport = async (kind) => {
    setBusy(kind)
    const res = await window.api.dailyRegister[kind](date)
    setBusy('')
    if (res && res.success === false) toast.error(res.error || 'Export failed')
  }

  // --- render helpers --------------------------------------------------------
  const estCount = items.filter((r) => r.levels_estimated).length
  const warnChips = []
  if (book !== 'total' && estCount) warnChips.push(`${estCount} item(s) cross a manual stock-set — counter/godown split is approximate`)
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
    <td className="py-2 pr-3 pl-3">
      <div className="text-[13px] font-semibold text-slate-800 leading-snug tracking-tight">{r.name}</div>
      <div className="text-[11px] text-slate-400 mt-0.5">
        {r.bottle_size_ml || '—'}ml{r.mrp ? ` · MRP ${money(r.mrp)}` : ''}
        {r.pending_fraction > EPS ? <span className="text-amber-600 font-semibold"> · open ~{r.open_ml_est}ml</span> : ''}
        {r.unlinked_sales > EPS ? <span className="text-rose-500 font-semibold"> · {num(r.unlinked_sales)} unlinked</span> : ''}
        {r.levels_estimated ? <span className="text-amber-500 font-semibold" title="Manual stock-set touched this item — counter/godown split is approximate"> · ~est</span> : ''}
      </div>
      <PoolChips tp={r.tp_pool} ntp={r.ntp_pool} priority={r.sell_priority} hideNtp={hideNonTp} className="mt-0.5" />
    </td>
  )

  const expectedCell = (r) => {
    const s = splitOf(r.closing_raw, r.bottle_size_ml)
    const label = r.sealed_only
      ? num(r.closing_raw)
      : s.openMl > 0 ? `${s.full}+${s.openMl}` : String(s.full)
    return (
      <td
        className="text-right font-mono text-[12px] py-2 text-slate-400 tabular-nums"
        title="System expected closing (counter + godown)"
      >{nz(r.closing_raw) || s.openMl ? label : '—'}</td>
    )
  }

  const countCellEl = (r) => (
    <td className="text-center py-2 bg-amber-50/40">
      <CountCell
        row={r}
        locked={locked}
        inputRef={(el) => { cellRefs.current[r.item_id] = el }}
        onNav={(dir) => { const n = nextOf(r, dir); if (n) focusCell(n.item_id) }}
        onSave={(row, phys) => saveCount(row, phys)}
      />
    </td>
  )

  const varCellEl = (r) => {
    const ver = r.verification
    const hasVar = ver && nz(ver.variance)
    const short = hasVar && ver.variance < 0
    // Always visible — shortfall gets stronger fill so missed sales stand out.
    const billBtn = !locked ? (
      <button
        type="button"
        onClick={() => setMissedBill(r)}
        title="Missed sale — create peg/bottle bill"
        className={`inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded-md
          ${short
            ? 'bg-amber-500 text-white hover:bg-amber-600'
            : 'bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-500 hover:text-white hover:border-amber-500'}`}
      >
        <Receipt className="w-3 h-3" /> Bill
      </button>
    ) : null
    // +R godown-in · +O write-off — inline row actions, pool-aware receive.
    const recvBtn = !locked ? (
      <button
        type="button"
        onClick={() => setRecvModal(r)}
        title="Quick receive into godown (TP / Non-TP)"
        className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-emerald-600 text-white hover:bg-emerald-700"
      >+R</button>
    ) : null
    const outBtn = !locked ? (
      <button
        type="button"
        onClick={() => setOutModal(r)}
        title="Record breakage / other outward"
        className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-rose-500 text-white hover:bg-rose-600"
      >+O</button>
    ) : null
    return (
      <td className="text-center py-2 w-28">
        {!ver ? (
          <div className="flex items-center justify-center gap-1.5">
            <span className="text-slate-200 text-xs">—</span>
            {billBtn}{recvBtn}{outBtn}
          </div>
        ) : hasVar ? (
          <div className="flex items-center justify-center gap-1.5 flex-wrap">
            <span className={`font-mono text-xs font-bold ${ver.variance < 0 ? 'text-rose-600' : 'text-emerald-700'}`}>
              {ver.variance > 0 ? '+' : ''}{num(ver.variance)}
            </span>
            {ver.status === 'corrected'
              ? <span className="text-[10px] font-bold text-emerald-600 tracking-wide">FIXED</span>
              : !locked && (
                <button
                  type="button"
                  onClick={() => setConfirm({ fix: r })}
                  disabled={busy === `fix-${r.item_id}`}
                  className="text-[10px] font-extrabold px-1.5 py-0.5 rounded-md bg-rose-600 text-white hover:bg-rose-700"
                >Fix</button>
              )}
            {billBtn}{recvBtn}{outBtn}
          </div>
        ) : (
          <div className="flex items-center justify-center gap-1.5">
            <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-emerald-50 text-emerald-600 text-[11px] font-bold">✓</span>
            {billBtn}{recvBtn}{outBtn}
          </div>
        )}
        {ver?.reason ? <div className="text-[10px] text-slate-400 leading-tight mt-0.5">{ver.reason}</div> : null}
      </td>
    )
  }

  const rowCls = 'group border-b border-slate-100/80 hover:bg-slate-50/80 transition-colors'
  const numTd = 'text-right font-mono text-[12px] py-2 tabular-nums text-slate-700'
  const soldCell = (r) => (
    <td className={`${numTd} ${dim(r.sold)}`}>
      {num(r.sold)}
      {r.poured_ml > 0 ? <div className="text-[11px] text-gray-400">{r.poured_ml}ml</div> : null}
    </td>
  )

  // Day book — the merged register, one row per SKU tracking the whole
  // journey: purchase → godown → counter → sale → count → money.
  // In TP/NTP view the numeric columns switch to that pool's share only —
  // strict separation, nothing mixed.
  const poolPfx = poolSeg === 'tp' ? 'tp' : 'ntp'
  const poolView = book === 'day' && poolSeg !== 'all' && !hideNonTp
  const renderDayRow = (r) => (
    <tr key={r.item_id} className={rowCls}>
      {itemCell(r)}
      {poolView ? (
        <>
          <td className={`${numTd} font-semibold`} title={`${poolSeg === 'tp' ? 'TP' : 'Non-TP'} opening`}>{zb(r[`${poolPfx}_open`])}</td>
          <td className={`${numTd} font-bold text-emerald-700`} title={`${poolSeg === 'tp' ? 'TP (purchase) stock' : 'Non-TP (direct) stock'} received today`}>{zb(r[`${poolPfx}_recv`])}</td>
          <td className={`${numTd} font-bold text-gray-900`} title={`Sold from the ${poolSeg === 'tp' ? 'TP' : 'Non-TP'} pool today`}>{zb(r[`${poolPfx}_sold`])}</td>
          <td className={`${numTd} ${dim(r[`${poolPfx}_out`])}`} title={`Breakage/other outs from the ${poolSeg === 'tp' ? 'TP' : 'Non-TP'} pool`}>{zb(r[`${poolPfx}_out`])}</td>
          <td className={`${numTd} font-bold ${(Number(r[`${poolPfx}_pool`]) || 0) < -EPS ? 'text-red-600' : 'text-gray-900'}`} title={`${poolSeg === 'tp' ? 'TP' : 'Non-TP'} stock on hand now`}>{zb(r[`${poolPfx}_pool`])}</td>
          {countCellEl(r)}
          {varCellEl(r)}
        </>
      ) : (
        <>
          <td className={`${numTd} font-bold text-emerald-700`} title="Stock received into godown today (confirmed purchases + direct adds)">{zb(r.s_in)}</td>
          <td className={`${numTd} font-semibold text-gray-600`} title="Godown level now">{zb(r.s_close)}</td>
          <td className={`${numTd} font-semibold`} title="Counter opening this morning">{zb(r.c_open)}</td>
          <td className={`${numTd} font-bold text-emerald-700`} title="Bottles pulled from godown to the counter today">
            {zb(r.c_in)}
            {r.c_pulls > 0 ? <div className="text-[10px] font-normal text-gray-400">×{r.c_pulls} pull{r.c_pulls > 1 ? 's' : ''}</div> : null}
          </td>
          <td className={`${numTd} font-bold ${(Number(r.c_close) || 0) < -EPS ? 'text-red-600' : 'text-gray-900'}`} title="Counter level now (whole bottles)">{zb(r.c_close)}</td>
          <td className={`${numTd} font-bold text-gray-900`}>
            {zb(r.sold)}
            {r.poured_ml > 0 ? <div className="text-[11px] font-normal text-gray-400">{r.poured_ml}ml</div> : null}
          </td>
          {expectedCell(r)}
          {countCellEl(r)}
          <td className="text-[11px] text-slate-400 py-2 pr-2 max-w-[110px]">
            {r.rates?.length ? r.rates.map((x) => `${x.unit} ${money(x.rate)}×${num(x.units)}`).join(', ') : '—'}
          </td>
          <td className={`${numTd} font-semibold ${dim(r.amount)}`}>{zb(r.amount)}</td>
          {varCellEl(r)}
        </>
      )}
    </tr>
  )

  // Counter book — the shelf the barman runs: morning level, bottles pulled
  // up from the godown today, sales + breakage out, returns back down.
  const renderCounterRow = (r) => {
    const outs = (Number(r.breakage) || 0) + (Number(r.other_out) || 0)
    return (
      <tr key={r.item_id} className={rowCls}>
        {itemCell(r)}
        <td className={`${numTd} ${dim(r.c_open)}`}>{num(r.c_open)}</td>
        <td className={`${numTd} text-emerald-700 font-semibold ${dim(r.c_in)}`}>
          {num(r.c_in)}
          {r.c_pulls > 0 ? <div className="text-[10px] font-normal text-gray-400">×{r.c_pulls} pull{r.c_pulls > 1 ? 's' : ''}</div> : null}
        </td>
        {soldCell(r)}
        <td className={`${numTd} ${dim(outs)}`}>{outs ? num(outs) : ''}</td>
        <td className={`${numTd} ${dim(r.c_ret)}`}>{r.c_ret ? num(r.c_ret) : ''}</td>
        <td className={`${numTd} font-bold text-gray-900 ${dim(r.c_close)}`}>{num(r.c_close)}</td>
        {countCellEl(r)}
        {varCellEl(r)}
      </tr>
    )
  }

  // Godown book — purchases land here; stock leaves only via pulls to the
  // counter (returns come back). Read-only: counts happen on the counter.
  const renderGodownRow = (r) => (
    <tr key={r.item_id} className={rowCls}>
      {itemCell(r)}
      <td className={`${numTd} ${dim(r.s_open)}`}>{num(r.s_open)}</td>
      <td className={`${numTd} text-emerald-700 font-semibold ${dim(r.s_in)}`}>
        {num(r.s_in)}
        {r.received_cases ? <div className="text-[11px] font-normal text-gray-400">{r.received_cases}</div> : null}
      </td>
      <td className={`${numTd} ${dim(r.c_in)}`}>{r.c_in ? num(r.c_in) : ''}</td>
      <td className={`${numTd} ${dim(r.c_ret)}`}>{r.c_ret ? num(r.c_ret) : ''}</td>
      <td className={`${numTd} font-bold text-gray-900 ${dim(r.s_close)}`}>{num(r.s_close)}</td>
    </tr>
  )

  // Total book — premises-level stock & sales with the money columns.
  const renderTotalRow = (r) => (
    <tr key={r.item_id} className={rowCls}>
      {itemCell(r)}
      <td className={`${numTd} ${dim(r.opening)}`}>{num(r.opening)}</td>
      <td className={`${numTd} ${dim(r.received)}`}>
        {num(r.received)}
        {r.received_cases ? <div className="text-[11px] text-gray-400">{r.received_cases}</div> : null}
      </td>
      {countCellEl(r)}
      {soldCell(r)}
      <td className={`${numTd} ${dim(r.amount)}`}>{nz(r.amount) ? num(r.amount) : ''}</td>
      <td className="text-[11px] text-gray-500 py-1.5 pr-2 max-w-[130px]">
        {r.rates?.length ? r.rates.map((x) => `${x.unit} ${money(x.rate)}×${num(x.units)}`).join(', ') : '—'}
      </td>
      {varCellEl(r)}
    </tr>
  )

  const renderRow = book === 'day' ? renderDayRow : book === 'counter' ? renderCounterRow : book === 'godown' ? renderGodownRow : renderTotalRow

  // Per-book column headers + per-section/total sums computed client-side
  // from the filtered rows (server subtotals are premises-level only).
  const sumOf = (rows, key) => rows.reduce((s, r) => s + (Number(r[key]) || 0), 0)
  const POOL_COLS = ['Item', 'Open', 'Received', 'Sold', 'Outs', 'On hand', 'Physical', 'Var']
  const BOOK_COLS = {
    day: poolView ? POOL_COLS : ['Item', 'Purchase', 'Godown', 'Ctr Op', 'Ctr Recv', 'Ctr Cl', 'Sold', 'Expected', 'Physical', 'Rate', 'Amount', 'Var'],
    counter: ['Item', 'Open', 'From Godown', 'Sold', 'Brk/Out', 'Returned', 'Closing', 'Physical', 'Variance'],
    godown: ['Item', 'Open', 'Purchased', 'To Counter', 'From Counter', 'Closing'],
    total: ['Item', 'Opening', 'Received', 'Physical', 'Sold', 'Amount', 'Rate', 'Variance'],
  }
  const CENTER_COLS = new Set(['Closing', 'Counted', 'Variance', 'Var', 'Physical', 'Expected', 'On hand'])
  const secLine = (rows) => poolView
    ? `O ${num(sumOf(rows, `${poolPfx}_open`))} · +${num(sumOf(rows, `${poolPfx}_recv`))} · S ${num(sumOf(rows, `${poolPfx}_sold`))} · C ${num(sumOf(rows, `${poolPfx}_pool`))}`
    : book === 'day'
      ? `P ${num(sumOf(rows, 's_in'))} · G ${num(sumOf(rows, 's_close'))} · O ${num(sumOf(rows, 'c_open'))} · +${num(sumOf(rows, 'c_in'))} · S ${num(sumOf(rows, 'sold'))} · ${money(sumOf(rows, 'amount'))}`
      : book === 'counter'
        ? `O ${num(sumOf(rows, 'c_open'))} · +${num(sumOf(rows, 'c_in'))} · S ${num(sumOf(rows, 'sold'))} · C ${num(sumOf(rows, 'c_close'))}`
        : book === 'godown'
          ? `O ${num(sumOf(rows, 's_open'))} · +${num(sumOf(rows, 's_in'))} · →ctr ${num(sumOf(rows, 'c_in'))} · C ${num(sumOf(rows, 's_close'))}`
          : `O ${num(sumOf(rows, 'opening'))} · R ${num(sumOf(rows, 'received'))} · S ${num(sumOf(rows, 'sold'))} · C ${num(sumOf(rows, 'closing'))} · ${money(sumOf(rows, 'amount'))}`
  // One value per column after Item — null = empty cell.
  const secTotalCells = (rows) => ({
    day: poolView
      ? [sumOf(rows, `${poolPfx}_open`), sumOf(rows, `${poolPfx}_recv`), sumOf(rows, `${poolPfx}_sold`), sumOf(rows, `${poolPfx}_out`), sumOf(rows, `${poolPfx}_pool`), null, null]
      : [sumOf(rows, 's_in'), sumOf(rows, 's_close'), sumOf(rows, 'c_open'), sumOf(rows, 'c_in'), sumOf(rows, 'c_close'), sumOf(rows, 'sold'), sumOf(rows, 'closing_raw'), null, null, sumOf(rows, 'amount'), null],
    counter: [sumOf(rows, 'c_open'), sumOf(rows, 'c_in'), sumOf(rows, 'sold'), sumOf(rows, 'breakage') + sumOf(rows, 'other_out'), sumOf(rows, 'c_ret'), sumOf(rows, 'c_close'), null, null],
    godown: [sumOf(rows, 's_open'), sumOf(rows, 's_in'), sumOf(rows, 'c_in'), sumOf(rows, 'c_ret'), sumOf(rows, 's_close')],
    total: [sumOf(rows, 'opening'), sumOf(rows, 'received'), sumOf(rows, 'closing'), sumOf(rows, 'sold'), sumOf(rows, 'amount'), null, null],
  })[book]

  // --- views -----------------------------------------------------------------
  if (data?.status === 'setup_required') {
    return (
      <div className="h-full flex flex-col bg-gray-50">
        <TopBar title="Daily Bar Register" subtitle="Set up once — track every bottle, every day" />
        <div className="flex-1 flex items-center justify-center p-8">
          <div className="bg-white border border-gray-200 rounded-2xl p-10 max-w-md text-center shadow-sm">
            <BookOpenCheck className="w-12 h-12 text-amber-500 mx-auto mb-4" />
            <h2 className="text-lg font-bold text-gray-900 mb-2">Set up the Daily Register</h2>
            <p className="text-sm text-gray-500 mb-6">
              Pick the products this register tracks. We pre-selected everything with
              stock, menu rows or movement history — adjust and save once.
            </p>
            <Button icon={Settings2} onClick={() => setSetupOpen(true)}>Choose products to track</Button>
            <div className="text-xs text-gray-400 mt-3">{data.suggested_count} sellable bar items found</div>
          </div>
        </div>
        {setupOpen && <CatalogueSetup onClose={() => setSetupOpen(false)} onSaved={() => { setSetupOpen(false); load() }} />}
      </div>
    )
  }

  return (
    <div className="h-full flex flex-col bg-slate-100/80">
      <TopBar
        title="Daily Bar Register"
        subtitle={`Physical stock & sales day book · ${fmtDate(date)}`}
        actions={<>
          <Button variant="secondary" size="sm" icon={Printer} loading={busy === 'print'} onClick={() => doExport('print')} disabled={!items.length}>Print</Button>
          <Button variant="secondary" size="sm" icon={Download} loading={busy === 'exportPDF'} onClick={() => doExport('exportPDF')} disabled={!items.length}>PDF</Button>
          <Button variant="secondary" size="sm" icon={FileSpreadsheet} loading={busy === 'exportXlsx'} onClick={() => doExport('exportXlsx')} disabled={!items.length}>Excel</Button>
          <Button variant="secondary" size="sm" icon={FileText} loading={busy === 'exportCsv'} onClick={() => doExport('exportCsv')} disabled={!items.length}>CSV</Button>
        </>}
      />

      {/* Control strip: date nav + status + day actions */}
      <div className="bg-white/90 backdrop-blur border-b border-slate-200/80 px-6 py-3 flex items-center gap-3 flex-wrap">
        <div className="flex items-center gap-1">
          <IconButton icon={ChevronLeft} onClick={() => setDate(shiftDate(date, -1))} />
          <div className="flex items-center gap-1.5 px-3 py-1.5 border border-slate-200 rounded-lg bg-slate-50">
            <Calendar className="w-3.5 h-3.5 text-slate-400" />
            <input
              type="date" value={date}
              onChange={(e) => e.target.value && setDate(e.target.value)}
              className="text-sm font-semibold outline-none bg-transparent text-slate-800"
            />
          </div>
          <IconButton icon={ChevronRight} onClick={() => setDate(shiftDate(date, 1))} />
          <Button variant="ghost" size="sm" onClick={() => setDate(todayStr())}>Today</Button>
        </div>

        <span className={`px-3 py-1 rounded-full border text-xs font-bold ${STATUS[status]?.cls || STATUS.draft.cls}`}>
          {STATUS[status]?.label || status}
        </span>
        <span className="text-xs text-slate-500 tabular-nums">
          <span className="font-semibold text-slate-700">{vs.verified + vs.corrected || 0}</span> verified
          <span className="mx-1.5 text-slate-300">·</span>
          <span className="font-semibold text-slate-700">{vs.pending || 0}</span> pending
          <span className="mx-1.5 text-slate-300">·</span>
          <span className={`font-semibold ${(vs.variance_count || 0) ? 'text-rose-600' : 'text-slate-700'}`}>{vs.variance_count || 0}</span> variance
          {warnings.uncounted ? (
            <>
              <span className="mx-1.5 text-slate-300">·</span>
              <span className="font-semibold text-amber-700">{warnings.uncounted}</span> uncounted
            </>
          ) : null}
        </span>
        {firstUncounted && !locked && (
          <button
            onClick={() => focusCell(firstUncounted.item_id)}
            className="text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200/80 rounded-lg px-2.5 py-1 hover:bg-amber-100"
          >Next uncounted →</button>
        )}
        {warnings.uncounted > 0 && !locked && (
          <button
            onClick={() => setConfirm('countAll')}
            className="text-xs font-semibold text-slate-600 bg-slate-100 border border-slate-200 rounded-lg px-2.5 py-1 hover:bg-slate-200"
            title="Fill every uncounted row with the expected closing. Rows you already counted are untouched."
          >Accept remaining</button>
        )}

        <div className="ml-auto flex items-center gap-2">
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

      {/* Day KPI strip — the five numbers the register answers */}
      <div className="px-6 py-3 grid grid-cols-2 sm:grid-cols-5 gap-2.5 border-b border-slate-200/70 bg-gradient-to-b from-white to-slate-50/50">
        <Kpi label="Opening" value={num(sumOf(items, 'opening'))} sub={`counter ${num(sumOf(items, 'c_open'))}`} />
        <Kpi label="Received" value={num(sumOf(items, 's_in'))} sub="bottles into godown" accent />
        <Kpi label="Sold" value={num(sumOf(items, 'sold'))} sub="whole bottles" />
        <Kpi label="Closing" value={num(sumOf(items, 'closing'))} sub={`counter ${num(sumOf(items, 'c_close'))}`} />
        <Kpi label="Sales Amount" value={money(sumOf(items, 'amount'))} sub="billed value" money />
      </div>

      {/* Warnings banner */}
      {warnChips.length > 0 && (
        <div className="bg-amber-50 border-b border-amber-200 px-6 py-2 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-600 mt-0.5 flex-shrink-0" />
          <div className="text-xs text-amber-800 leading-relaxed">{warnChips.join(' · ')}</div>
        </div>
      )}

      {/* Filter strip */}
      <div className="px-6 pt-3 flex items-center gap-2 flex-wrap">
        <div className="flex bg-slate-900 rounded-lg overflow-hidden p-0.5 shadow-sm">
          {[['day', 'Day Book'], ['counter', 'Counter'], ['godown', 'Godown'], ['total', 'Total + ₹']].map(([k, l]) => (
            <button
              key={k}
              onClick={() => setBook(k)}
              title={k === 'day' ? 'The full register — purchase → godown → counter → sale → count → amount'
                : k === 'counter' ? 'The barman\'s shelf — pulls from godown, sales, day-close counts'
                : k === 'godown' ? 'Store room — purchases in, issues to counter, returns back'
                : 'Whole-premises stock + billed amount'}
              className={`px-3 py-1.5 text-xs font-bold rounded-md transition-colors ${book === k ? 'bg-amber-500 text-white shadow' : 'text-slate-400 hover:text-white'}`}
            >{l}</button>
          ))}
        </div>
        <div className="relative">
          <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            value={search} onChange={(e) => setSearch(e.target.value)}
            placeholder="Search product…"
            className="pl-8 pr-3 py-1.5 border border-slate-200 rounded-lg text-xs w-44 outline-none focus:border-amber-400 bg-white shadow-sm"
          />
        </div>
        <select
          value={category} onChange={(e) => setCategory(e.target.value)}
          className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs bg-white outline-none focus:border-amber-400 shadow-sm"
        >
          <option value="all">All categories</option>
          {(data?.sections || []).map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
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
        {!hideNonTp && (
          <div className="flex bg-white border border-gray-200 rounded-lg overflow-hidden" title="Filter by stock pool — TP = excise-tracked · Non-TP = direct purchase">
            {[['all', 'All'], ['tp', 'TP'], ['ntp', 'Non-TP']].map(([k, l]) => (
              <button
                key={k}
                onClick={() => setPoolSeg(k)}
                className={`px-3 py-1.5 text-xs font-semibold transition-colors ${
                  poolSeg === k
                    ? k === 'tp' ? 'bg-indigo-600 text-white' : k === 'ntp' ? 'bg-rose-600 text-white' : 'bg-gray-700 text-white'
                    : 'text-gray-600 hover:bg-gray-50'}`}
              >{l}</button>
            ))}
          </div>
        )}
        <button
          onClick={() => setOpenBottles((v) => !v)}
          className={`px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors shadow-sm ${openBottles ? 'bg-violet-100 border-violet-300 text-violet-700' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'}`}
        >Open bottles</button>
        <div className="ml-auto">
          <IconButton icon={RefreshCw} onClick={load} title="Refresh" />
        </div>
      </div>

      {/* Register table */}
      <div className="flex-1 overflow-auto px-6 py-3">
        {loading && !items.length ? (
          <div className="py-16 text-center text-sm text-slate-400">Loading register…</div>
        ) : !filtered.length ? (
          <EmptyState title="No rows match" message="Clear the search or filters." />
        ) : (
          <table className="w-full bg-white border border-slate-200/80 rounded-2xl overflow-hidden shadow-[0_8px_30px_rgba(15,23,42,0.04)]">
            <thead className="sticky top-0 z-10">
              <tr className="bg-slate-900 text-[10px] uppercase tracking-[0.12em] text-slate-400">
                {BOOK_COLS[book].map((h, i) => (
                  <th
                    key={h}
                    className={`py-2.5 font-bold ${
                      i === 0 ? 'text-left px-3'
                        : h === 'Rate' ? 'text-left pl-2'
                        : CENTER_COLS.has(h) ? 'text-center'
                        : 'text-right pr-2'
                    } ${h === 'Physical' ? 'text-amber-400 bg-slate-800/80' : ''} ${h === 'Expected' ? 'text-slate-500' : ''}`}
                  >{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...bySection.entries()].map(([key, rows]) => {
                const sec = sectionMeta.get(key) || { label: key, subtotal: {} }
                const isCollapsed = collapsed[key]
                return (
                  <React.Fragment key={key}>
                    <tr
                      onClick={() => setCollapsed((c) => ({ ...c, [key]: !c[key] }))}
                      className="bg-slate-100/90 cursor-pointer select-none border-y border-slate-200/60"
                    >
                      <td colSpan={BOOK_COLS[book].length} className="px-3 py-2">
                        <div className="flex items-center gap-2">
                          <ChevronRight className={`w-3.5 h-3.5 text-slate-500 transition-transform ${isCollapsed ? '' : 'rotate-90'}`} />
                          <span className="text-[11px] font-extrabold tracking-[0.14em] text-slate-700 uppercase">{sec.label}</span>
                          <span className="text-[11px] text-slate-400 tabular-nums">{rows.length} items</span>
                          {isCollapsed ? (
                            <span className="ml-auto text-[11px] font-semibold text-slate-500 tabular-nums">
                              {secLine(rows)}
                            </span>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                    {!isCollapsed && rows.map(renderRow)}
                    {!isCollapsed && (
                      <tr className="bg-slate-50/80 border-b border-slate-200 text-[11px] font-bold text-slate-500">
                        <td className="px-3 py-1.5">Section total</td>
                        {secTotalCells(rows).map((v, i) => (
                          <td key={i} className="text-right font-mono tabular-nums pr-2">{v == null ? '' : num(v)}</td>
                        ))}
                      </tr>
                    )}
                  </React.Fragment>
                )
              })}
            </tbody>
            <tfoot>
              <tr className="bg-slate-900 text-xs font-extrabold text-white">
                <td className="px-3 py-2.5">TOTAL</td>
                {secTotalCells(items).map((v, i) => (
                  <td key={i} className="text-right font-mono tabular-nums pr-2 text-slate-200">{v == null ? '' : ((book === 'day' && i === 9) || (book === 'total' && i === 4) ? money(v) : num(v))}</td>
                ))}
              </tr>
            </tfoot>
          </table>
        )}
      </div>

      {/* Modals */}
      {setupOpen && <CatalogueSetup onClose={() => setSetupOpen(false)} onSaved={() => { setSetupOpen(false); load() }} />}
      {missedBill && (
        <MissedBillModal
          row={missedBill}
          date={date}
          userId={user?.id}
          locked={locked}
          onClose={() => setMissedBill(null)}
          onSaved={() => { setMissedBill(null); load() }}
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
          defaultPool={poolSeg === 'all' ? 'ntp' : poolSeg}
          userId={user?.id}
          onClose={() => setRecvModal(null)}
          onSaved={() => { setRecvModal(null); load() }}
        />
      )}
      {outModal && (
        <RecordOutModal
          row={outModal}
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
      <ConfirmDialog
        isOpen={!!confirm?.fix}
        onClose={() => setConfirm(null)}
        onConfirm={() => fixVariance(confirm.fix)}
        title="Apply correction?"
        message={`${confirm?.fix?.name}: set system stock to physical ${num(confirm?.fix?.verification?.physical_closing)} — writes an audited adjustment movement.`
          + ((confirm?.fix?.verification?.physical_closing ?? 0) < (Number(confirm?.fix?.c_close) || 0)
            ? ' ⚠ The count is below the counter level alone — it looks like a counter-only count. Applying it will also reset the godown stock for this item.'
            : '')}
        confirmLabel="Apply fix"
        loading={busy.startsWith('fix-')}
      />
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
