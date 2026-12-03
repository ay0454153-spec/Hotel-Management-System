import React, { useMemo, useState } from 'react'
import { Printer, FileText, ArrowUp, ArrowLeft, Send, Plus } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { Modal } from '../Modal'
import { Button } from '../shared/Button'
import { useToast } from '../Toast'
import { reportDoc } from '../../utils/reportDoc'
import { PoolChips } from './PoolChips'
import { format } from 'date-fns'

// Header fields carried onto the godown draft — reset per supplier pass.
const emptyBill = () => ({ tp_number: '', tp_date: format(new Date(), 'yyyy-MM-dd'), invoice_number: '', excise_exempt: false, notes: `Godown indent ${format(new Date(), 'dd MMM')}` })

// StockPullModal — the morning checklists, one modal two modes:
//
//   'counter' — counter pull list. Every liquor SKU under its counter_par:
//               brand | par | on counter | NEED (editable) — the runner ticks
//               rows, fixes a qty if par isn't perfect, prints A4/80mm, and
//               optionally fires issueAllToPar right from the list.
//   'godown'  — purchase list. Operator orders in CASES (case_size bottles
//               each; btl fallback when no case size). Qty stored as bottles,
//               PO + receive show cases first.
//
// Both reuse the docs.* export pipeline (A4 PDF / OS print / thermal preview)
// so the printed list matches the on-screen numbers exactly.
export function StockPullModal({ mode = 'counter', items = [], isOpen, onClose, user, dn, currency = '₹', onChanged, pools = {}, hideNtp = false, initialSupplier = null, channel = null }) {
  const toast = useToast()
  const navigate = useNavigate()
  const godown = mode === 'godown'
  const poolOf = (i) => pools[i.id] || {}
  const chipsFor = (i) => <PoolChips tp={poolOf(i).tp} ntp={poolOf(i).non_tp} priority={poolOf(i).priority} hideNtp={hideNtp} sizeMl={poolOf(i).bottle_size_ml} />

  // ---- row model ----------------------------------------------------------
  // counter: par>0 && counter<par — split further by what the godown can
  // actually give. Client rule: only available stock is loadable, so
  // store-empty brands drop into the read-only noGodownRows footer (never
  // ticked, printed, or issued). godown: every real item (par editable).
  const { rows, noGodownRows } = useMemo(() => {
    const list = godown
      ? items.filter(i => !i.is_parent_brand)
      : items.filter(i => !i.is_parent_brand && (Number(i.counter_par) || 0) > 0 && Number(i.counter_stock) < Number(i.counter_par))
    if (godown) {
      // Godown order = store_sort (imported from the client's godown
      // register). Unsorted rows (NULL/0) tail off by name.
      return {
        rows: list.slice().sort((a, b) =>
          (Number(a.store_sort) > 0 ? 0 : 1) - (Number(b.store_sort) > 0 ? 0 : 1)
          || (Number(a.store_sort) || 0) - (Number(b.store_sort) || 0)
          || String(dn(a)).localeCompare(String(dn(b)))),
        noGodownRows: [],
      }
    }
    const sorted = list.slice().sort((a, b) => (a.category || '').localeCompare(b.category || '') || String(dn(a)).localeCompare(String(dn(b))))
    return {
      rows: sorted.filter(i => Math.floor(Number(i.store_stock) || 0) > 0),
      noGodownRows: sorted.filter(i => !(Math.floor(Number(i.store_stock) || 0) > 0)),
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, godown, isOpen])

  const parOf = i => Number(godown ? i.store_par : i.counter_par) || 0
  const stockOf = i => Number(godown ? i.store_stock : i.counter_stock) || 0
  // Godown bottles available to pull — store_stock covers TP + NTP godown.
  const godownAvail = i => Math.max(0, Math.floor(Number(i.store_stock) || 0))
  const calcNeed = i => {
    const p = parOf(i)
    if (p <= 0) return 0
    const short = Math.max(0, Math.ceil(p - stockOf(i)))
    // Pull need can never exceed what the godown holds.
    return godown ? short : Math.min(short, godownAvail(i))
  }

  const [needs, setNeeds] = useState({})       // id -> qty override
  const [checked, setChecked] = useState({})   // id -> bool
  const [busy, setBusy] = useState(null)

  // ---- godown → purchases connect -------------------------------------------
  // suppliers + lastRates come from the purchases side; supPick is the
  // operator's per-row override for THIS order. Resolution order per row:
  // explicit pick → pinned preferred_supplier_id → last-purchase supplier →
  // '' (unassigned). Sending saves the pick back as the pin, so the mapping
  // teaches itself with every order.
  const [suppliers, setSuppliers] = useState([])
  const [supScopes, setSupScopes] = useState({}) // sid → {kitchen,bar,signal} — bar-scope vendor filter
  const [lastRates, setLastRates] = useState({})
  const [supPick, setSupPick] = useState({})   // id -> supplier_id | ''
  const [sent, setSent] = useState(false)

  // Godown wizard — pick ONE supplier → order its brands → bill details →
  // the draft lands in Purchase History. pickSup = a supplier id, or
  // 'unassigned' for rows with no resolved vendor (per-row pick stays there).
  // rates = operator overrides (default = last purchase rate). bill carries
  // the TP/invoice/exempt header that goes on the created draft.
  const [step, setStep] = useState('supplier')
  const [pickSup, setPickSup] = useState(null)
  const [rates, setRates] = useState({})
  const [addQ, setAddQ] = useState('')
  const [bill, setBill] = useState(emptyBill())
  const [showNewSup, setShowNewSup] = useState(false)
  const [newSup, setNewSup] = useState({ name: '', phone: '' })
  const [sold, setSold] = useState({})         // item id -> { bottles, lastBuy }
  const [poIds, setPoIds] = useState([])       // created PO ids, for print
  const [orderQ, setOrderQ] = useState('')     // step-2 brand-name filter
  const [repeat, setRepeat] = useState({})     // iid -> { qty, rate } from last PO
  const [repeatInfo, setRepeatInfo] = useState(null) // { date, count } | null
  const repeatRef = React.useRef(null)         // supplier id the repeat was applied for
  const cellRefs = React.useRef({})  // `${id}-need` | `${id}-rate` → input

  // Seed defaults ONCE per open — guarded by a ref so a parent items
  // reload (onChanged → load, background refresh) can't bounce the
  // wizard back to step 1 and wipe qty/rates mid-flow. Godown seeds the
  // order qty from "sold since last buy"; counter seeds par-need + ticks.
  const seededRef = React.useRef(false)
  React.useEffect(() => {
    if (!isOpen) { seededRef.current = false; return }
    if (seededRef.current || !rows.length) return
    seededRef.current = true
    const n = {}, c = {}
    for (const i of rows) {
      n[i.id] = godown ? '' : calcNeed(i)
      c[i.id] = godown ? false : true
    }
    setNeeds(n); setChecked(c); setSupPick({}); setSent(false)
    // initialSupplier (Suppliers screen) skips the card grid — straight to
    // the order step for that vendor. Still reachable via the stepper.
    setRates({}); setAddQ(''); setOrderQ(''); setRepeat({}); setRepeatInfo(null); repeatRef.current = null
    setStep(initialSupplier ? 'items' : 'supplier'); setPickSup(initialSupplier || null); setBill(emptyBill()); setPoIds([])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, rows])

  React.useEffect(() => {
    if (!isOpen || !godown) return
    Promise.all([window.api.purchases.getSuppliers(), window.api.purchases.lastRates(), window.api.purchases.soldSince(),
      window.api.purchases.supplierScopes ? window.api.purchases.supplierScopes().catch(() => ({})) : Promise.resolve({})])
      .then(([s, lr, so, sc]) => {
        setSuppliers(Array.isArray(s) ? s : []); setLastRates(lr || {})
        setSold(so || {})
        setSupScopes(sc && typeof sc === 'object' && !Array.isArray(sc) ? sc : {})
        // Suggested qty = what sold since the last buy — only prefill rows
        // the operator hasn't typed into yet.
        setNeeds(n => {
          const next = { ...n }
          for (const i of rows) {
            if (next[i.id] === '' || next[i.id] === undefined) {
              const b = so?.[i.id]?.bottles || 0
              const cs = csOf(i)
              // Buyers order whole cases — round the suggestion UP to a case.
              next[i.id] = b > 0 ? (cs > 0 ? Math.ceil(b / cs) * cs : Math.ceil(b)) : ''
            }
          }
          return next
        })
      })
      .catch(() => {})
  }, [isOpen, godown])

  // Repeat order — entering step 2 for a supplier pulls their LAST PO's
  // lines and pre-selects exactly those brands (qty + rate carried over).
  // Non-repeat brands start unselected so the order = last order by default;
  // the operator ticks/searches to widen it. Applied once per supplier pick.
  React.useEffect(() => {
    if (!godown || step !== 'items' || !pickSup || pickSup === 'unassigned') return
    if (repeatRef.current === pickSup) return
    repeatRef.current = pickSup
    setRepeat({}); setRepeatInfo(null)
    window.api.purchases.lastOrderItems(pickSup).then(r => {
      const items = (r && r.items) || {}
      const ids = Object.keys(items).map(Number)
      if (!ids.length) return                       // first order from this vendor — keep sold-suggestion prefill
      setRepeat(items)
      setRepeatInfo({ date: r?.date || null, count: ids.length })
      setNeeds(n => {
        const next = { ...n }
        for (const i of orderRows) {
          const rep = items[i.id]
          if (rep && rep.qty > 0) {
            const cs = csOf(i)
            next[i.id] = cs > 0 ? Math.max(cs, Math.ceil(rep.qty / cs) * cs) : Math.ceil(rep.qty)
          } else {
            next[i.id] = ''                         // not on last PO — start unselected
          }
        }
        return next
      })
      setChecked(c => {
        const next = { ...c }
        for (const i of orderRows) next[i.id] = !!items[i.id]
        return next
      })
      setRates(rm => {
        const next = { ...rm }
        for (const i of orderRows) { const rep = items[i.id]; if (rep && rep.rate > 0) next[i.id] = rep.rate }
        return next
      })
    }).catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [godown, step, pickSup])

  // Enter step 2 → drop the cursor straight into the first Need cell.
  React.useEffect(() => {
    if (godown && step === 'items' && orderRows.length) {
      const t = setTimeout(() => focusCell(orderRows[0].id, 'need'), 60)
      return () => clearTimeout(t)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [godown, step])

  const need = i => godown ? (needs[i.id] ?? '') : (needs[i.id] ?? calcNeed(i))
  const soldOf = i => Number(sold[i.id]?.bottles) || 0
  const csOf = i => Number(i.case_size) || Number(i.conversion_qty) || 0
  // needs[] always stores BOTTLES — the input displays/accepts cases when
  // a case size exists (see renderOrderRow). effNeed = bottles to order.
  const effNeed = i => Number(need(i)) || 0
  // Display value for the qty input — cases for cased brands, else bottles.
  const needInput = i => {
    const n = need(i)
    if (n === '' || n === undefined) return ''
    const cs = csOf(i)
    return cs > 0 ? +(n / cs).toFixed(2) : n
  }
  // Write-back: cases in → bottles out. Typing a qty also ticks the row;
  // zeroing/blanking it unticks — the checkbox and qty can't disagree.
  const setNeedInput = (i, v) => {
    const cs = csOf(i)
    const num = v === '' ? '' : (cs > 0 ? Math.round(v * cs * 1000) / 1000 : Number(v))
    setNeeds(s => ({ ...s, [i.id]: num }))
    setChecked(c => ({ ...c, [i.id]: num !== '' && Number(num) > 0 }))
  }
  // Checkbox — godown step only. Tick = brand goes on this order (seeds the
  // suggested qty: last-PO qty first, then sold-since-last-buy); untick = off
  // the order entirely (qty wiped). This is what 'only those brands' means.
  const toggleOrderRow = (i, on) => {
    if (!on) {
      setChecked(c => ({ ...c, [i.id]: false }))
      setNeeds(n => ({ ...n, [i.id]: '' }))
      return
    }
    setChecked(c => ({ ...c, [i.id]: true }))
    if (!(effNeed(i) > 0)) {
      const cs = csOf(i)
      const rq = Number(repeat[i.id]?.qty) || 0
      const base = rq > 0 ? rq : soldOf(i)
      const sug = base > 0 ? (cs > 0 ? Math.max(cs, Math.ceil(base / cs) * cs) : Math.ceil(base)) : ''
      setNeeds(n => ({ ...n, [i.id]: sug }))
    }
    setTimeout(() => focusCell(i.id, 'need'), 40)
  }
  // Editable rate — seeded from the last purchase rate, overridable per row.
  const rateOf = i => rates[i.id] !== undefined ? Number(rates[i.id]) || 0 : (Number(lastRates[i.id]?.rate) || 0)
  const supOf = i => {
    if (supPick[i.id] !== undefined) return supPick[i.id]
    if (i.preferred_supplier_id) return i.preferred_supplier_id
    return lastRates[i.id]?.supplier_id || ''
  }
  const supName = sid => {
    if (!sid) return '— unassigned —'
    return suppliers.find(s => Number(s.id) === Number(sid))?.name || `Supplier #${sid}`
  }

  // Bar-scope vendors — mirror of the kitchen modal's rule: server-side
  // pin/bill scopes + local liquor-item pins. Kitchen-only vendors hide;
  // no-signal vendors stay visible for immediate use.
  const barVendors = useMemo(() => {
    const bar = new Set(), signal = new Set()
    for (const s of suppliers) {
      const sc = supScopes[Number(s.id)]
      if (!sc || !sc.signal) continue
      signal.add(Number(s.id))
      if (sc.bar) bar.add(Number(s.id))
    }
    for (const i of items) {
      const sid = Number(i.preferred_supplier_id)
      if (sid) { bar.add(sid); signal.add(sid) }
    }
    const liquorIids = new Set(items.map(i => Number(i.id)))
    for (const [iid, r] of Object.entries(lastRates)) {
      if (!liquorIids.has(Number(iid))) continue // kitchen-bought rates mustn't bar-scope a vendor
      const sid = Number(r?.supplier_id)
      if (sid) { bar.add(sid); signal.add(sid) }
    }
    return suppliers.filter(s => !signal.has(Number(s.id)) || bar.has(Number(s.id)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suppliers, items, lastRates, supScopes])

  // "Natively unassigned" = no pinned vendor and no last-purchase vendor.
  // Rows stay in the unassigned view after a per-row pick so the operator
  // can finish the whole card before drafts split by supplier on send.
  const nativeUnassigned = i => !i.preferred_supplier_id && !lastRates[i.id]?.supplier_id

  // Step-2 rows — only the picked supplier's brands. 'unassigned' shows the
  // vendor-less rows with a per-row supplier select.
  const orderRows = godown && pickSup
    ? rows.filter(i => pickSup === 'unassigned' ? nativeUnassigned(i) : String(supOf(i)) === String(pickSup))
    : rows
  // Brand filter — narrows what the table SHOWS; unticked rows are never on
  // the PO regardless of the filter.
  const oq = orderQ.trim().toLowerCase()
  const shownRows = oq ? orderRows.filter(i => String(dn(i)).toLowerCase().includes(oq)) : orderRows
  const viewRows = godown && pickSup ? orderRows : rows
  const sel = godown
    ? viewRows.filter(i => effNeed(i) > 0)
    : viewRows.filter(i => checked[i.id] && effNeed(i) > 0)
  const totalNeed = sel.reduce((s, i) => s + effNeed(i), 0)
  const totalCases = sel.reduce((s, i) => s + (csOf(i) > 0 ? effNeed(i) / csOf(i) : 0), 0)
  const totalValue = sel.reduce((s, i) => s + effNeed(i) * rateOf(i), 0)
  const allChecked = sel.length === viewRows.filter(i => Number(need(i)) > 0).length && sel.length > 0  // counter mode only

  // Step-1 supplier cards — every vendor that owns ≥1 item, sorted by the
  // suggested order size (sold since last buy). Stats preview the PO.
  // Liquor channel typing — TP/NTP stock screens pass their channel; vendors
  // typed for the other channel hide UNLESS a brand here is explicitly pinned
  // to them (pins win — the card stays, carrying a mismatch warning chip).
  // 'both'/untyped vendors and the unassigned card always show. Kitchen and
  // bar flows pass no channel — nothing filters.
  const chanOf = (sid) => {
    if (!sid) return 'both'
    const ch = suppliers.find(s => Number(s.id) === Number(sid))?.channel
    return ['tp', 'ntp'].includes(ch) ? ch : 'both'
  }
  const supCards = useMemo(() => {
    if (!godown) return []
    const m = new Map()
    for (const i of rows) {
      const sid = supOf(i) || ''
      if (!m.has(sid)) m.set(sid, [])
      m.get(sid).push(i)
    }
    return [...m.entries()].map(([sid, g]) => {
      const sug = g.filter(i => soldOf(i) > 0)
      const sugBtl = sug.reduce((s, i) => s + Math.ceil(soldOf(i)), 0)
      const est = sug.reduce((s, i) => s + Math.ceil(soldOf(i)) * rateOf(i), 0)
      // Channel visibility — mismatch tolerated only for an explicit pin.
      const vch = chanOf(sid)
      const mismatch = !!(channel && sid !== '' && vch !== 'both' && vch !== channel)
      const pinnedHere = mismatch && g.some(i => Number(i.preferred_supplier_id) === Number(sid))
      if (mismatch && !pinnedHere) return null
      return { sid, items: g.length, sug: sug.length, sugBtl, est, warn: mismatch ? vch : null }
    }).filter(Boolean)
      .sort((a, b) => (a.sid === '' ? 1 : b.sid === '' ? -1 : b.sugBtl - a.sugBtl || a.items - b.items))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [godown, rows, supPick, suppliers, lastRates, sold, channel])

  // "+ Add item" — any liquor SKU not already in this supplier's order can
  // be pulled in; the pick pins the supplier on send like a manual reassign.
  const addCandidates = useMemo(() => {
    if (!godown || !pickSup || pickSup === 'unassigned' || !addQ.trim()) return []
    const q = addQ.trim().toLowerCase()
    return rows
      .filter(i => String(supOf(i)) !== String(pickSup) && String(dn(i)).toLowerCase().includes(q))
      .slice(0, 8)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [godown, pickSup, addQ, rows, supPick, suppliers, lastRates])
  const addToOrder = (i) => {
    setSupPick(s => ({ ...s, [i.id]: Number(pickSup) }))
    setNeeds(n => ({ ...n, [i.id]: soldOf(i) > 0 ? Math.ceil(soldOf(i)) : '' }))
    setAddQ('')
    setTimeout(() => focusCell(i.id, 'need'), 60)
  }
  const focusCell = (id, cell) => cellRefs.current[`${id}-${cell}`]?.focus?.()

  // ---- export doc ----------------------------------------------------------
  const buildDoc = () => reportDoc({
    title: godown ? 'PURCHASE ORDER' : 'Counter Load List',
    subtitle: godown ? `${supName(pickSup)} · ${format(new Date(), 'dd MMM yyyy')}` : 'Bottles to load the counter to par',
    meta: [
      ['Date', format(new Date(), 'dd MMM yyyy hh:mm a')],
      ...(godown ? [
        ['Supplier', pickSup === 'unassigned' ? 'Various (per row)' : (supName(pickSup) || '—')],
        ...(poIds.length ? [['PO No', poIds.map(id => `PO-${String(id).padStart(4, '0')}`).join(', ')]] : []),
        ['TP', bill.excise_exempt ? 'DIRECT (no TP)' : (bill.tp_number || 'to follow')],
      ] : []),
      [godown ? 'Items to order' : 'Items to pull', sel.length],
      ...(!godown && noGodownRows.length ? [['Skipped — no godown stock', noGodownRows.length]] : []),
      ...(godown && totalCases > 0 ? [['Total cases', +totalCases.toFixed(2)]] : []),
      ['Total bottles', totalNeed],
      ...(godown && totalValue > 0 ? [['Est value', `${currency}${Math.round(totalValue).toLocaleString('en-IN')}`]] : []),
    ],
    head: godown
      ? [{ label: 'Brand' }, { label: 'Size' }, { label: 'In Godown', right: true }, { label: 'Cases', right: true }, { label: 'Qty (btl)', right: true }, { label: 'Rate ₹', right: true }, { label: 'Amount ₹', right: true }]
      : [{ label: 'Brand' }, { label: 'Size' }, { label: 'Par', right: true }, { label: 'On Counter', right: true }, { label: 'In Godown', right: true }, { label: 'Need (btl)', right: true }],
    rows: (godown
      ? sel.slice().sort((a, b) => supName(supOf(a)).localeCompare(supName(supOf(b))))
      : sel).map(i => godown
      ? [dn(i), `${i.bottle_size_ml || ''}ml`, stockOf(i), csOf(i) > 0 ? +(effNeed(i) / csOf(i)).toFixed(2) : '—', effNeed(i), rateOf(i) || '—', effNeed(i) * rateOf(i) || '—']
      : [dn(i), `${i.bottle_size_ml || ''}ml`, parOf(i), stockOf(i), godownAvail(i), need(i)]),
    foot: godown
      ? [['Total', '', '', totalCases > 0 ? +totalCases.toFixed(2) : '', totalNeed, '', Math.round(totalValue)]]
      : [['Total', '', '', '', '', totalNeed]],
  })

  const doExport = async kind => {
    if (!sel.length) { toast.error('Nothing to order — type a qty on the rows you need'); return }
    setBusy(kind)
    try {
      const doc = buildDoc()
      const name = `${godown ? 'godown-purchase' : 'counter-load'}-${format(new Date(), 'yyyy-MM-dd')}`
      const r = kind === 'pdf' ? await window.api.docs.pdf(doc, name)
        : kind === 'thermal' ? await window.api.docs.printThermal(doc)
        : await window.api.docs.print(doc)
      if (r?.success && kind === 'thermal') toast.success('Opened 80mm preview')
      else if (r?.success && kind === 'pdf') toast.success(`Saved: ${r.path}`)
      else if (!r?.success && !r?.canceled) toast.error(r?.error || 'Export failed')
    } catch (e) { toast.error(e.message) } finally { setBusy(null) }
  }

  // ---- actions -------------------------------------------------------------
  // Quick-add a supplier without leaving the flow — the new vendor is
  // auto-picked so its order can start immediately.
  const saveNewSup = async () => {
    if (!newSup.name.trim()) { toast.error('Supplier name required'); return }
    setBusy('sup')
    try {
      const r = await window.api.purchases.addSupplier({ name: newSup.name.trim(), phone: newSup.phone.trim() })
      if (!r?.success) { toast.error(r?.error || 'Add failed'); return }
      const s = await window.api.purchases.getSuppliers()
      const list = Array.isArray(s) ? s : []
      setSuppliers(list)
      const created = list.find(x => x.name === newSup.name.trim())
      setShowNewSup(false); setNewSup({ name: '', phone: '' })
      if (created) { setPickSup(created.id); setStep('items') }
      toast.success('Supplier added')
    } catch (e) { toast.error(e.message) } finally { setBusy(null) }
  }

  // Issue ONLY the ticked rows, at the Need the operator typed — the
  // checkboxes and edits are the instruction, not decoration. Unticked
  // rows never move; store-empty rows come back in `skipped`.
  const issueAll = async () => {
    if (!sel.length) { toast.error('Nothing ticked — check the rows to load'); return }
    setBusy('issue')
    try {
      const r = await window.api.inventory.issueAllToPar({
        userId: user?.id,
        items: sel.map(i => ({ id: i.id, qty: effNeed(i) })),
      })
      if (!r?.success) { toast.error(r?.error || 'Issue failed'); return }
      const n = Array.isArray(r.issued) ? r.issued.length : 0
      const sk = Array.isArray(r.skipped) ? r.skipped.length : 0
      toast.success(`Issued to counter — ${n} item${n === 1 ? '' : 's'}${sk ? ` · ${sk} skipped (store empty)` : ''}`)
      onChanged?.()
    } catch (e) { toast.error(e.message) } finally { setBusy(null) }
  }

  // ---- send to purchases -----------------------------------------------------
  // Splits the ticked rows by resolved supplier → one DRAFT purchase per
  // vendor at last rate. Drafts land in Purchase History where the operator
  // verifies against the delivery and confirms (existing confirm writes
  // store_stock — the godown — atomically). The chosen supplier is saved
  // back as each item's preferred pin so the next list groups itself.
  const sendToPurchases = async () => {
    if (!sel.length) { toast.error('Nothing to order — type a qty on the rows you need'); return }
    setBusy('send')
    try {
      const groups = new Map()
      for (const i of sel) {
        const sid = supOf(i) || null
        if (!groups.has(sid)) groups.set(sid, [])
        groups.get(sid).push(i)
      }
      const today = format(new Date(), 'yyyy-MM-dd')
      const tag = format(new Date(), 'dd MMM')
      let created = 0
      const ids = []
      const names = []
      for (const [sid, group] of groups) {
        const lines = group.map(i => ({
          inventory_item_id: i.id,
          item_name: dn(i),
          quantity: effNeed(i),
          ordered_qty: effNeed(i),
          unit: 'btl',
          rate: rateOf(i),
          tax_percent: 0,
          total_amount: effNeed(i) * rateOf(i),
          qty_cases: csOf(i) > 0 ? +(effNeed(i) / csOf(i)).toFixed(2) : null,
          case_size: csOf(i) || null,
          mrp: i.mrp ?? null,
        }))
        const r = await window.api.purchases.create({
          supplier_id: sid,
          invoice_number: bill.invoice_number || '',
          tp_number: bill.excise_exempt ? '' : (bill.tp_number || ''),
          tp_date: bill.excise_exempt ? '' : (bill.tp_date || ''),
          invoice_date: today,
          items: lines,
          notes: bill.notes || `Godown indent ${tag}`,
          excise_exempt: bill.excise_exempt ? 1 : 0,
          created_by: user?.id,
        })
        if (!r?.success) throw new Error(r?.error || 'Draft create failed')
        created++; if (r.id) ids.push(r.id)
        names.push(sid ? (suppliers.find(s => s.id === sid)?.name || `Supplier #${sid}`) : 'Unassigned')
      }
      // Learn the picks — a chosen supplier becomes the item's pinned vendor.
      for (const i of sel) {
        const sid = Number(supOf(i)) || null
        if (sid && sid !== Number(i.preferred_supplier_id || 0)) {
          await window.api.inventory.update(i.id, { preferred_supplier_id: sid }).catch(() => {})
        }
      }
      setPoIds(ids)
      const who = names.length ? ` — ${names.join(', ')}` : ''
      toast.success(`${created} draft PO${created === 1 ? '' : 's'} created${who} · review & confirm in Purchase History`)
      setSent(true)
      onChanged?.()
    } catch (e) { toast.error(e.message) } finally { setBusy(null) }
  }

  const headCell = 'text-left px-3 py-2 text-[11px] font-extrabold text-gray-500 uppercase tracking-wider sticky top-0 bg-gray-50 z-10'


  const renderRow = (i) => {
    const n = Number(need(i))
    const short = n > 0
    return (
      <tr key={i.id} className={`${checked[i.id] && short ? 'bg-amber-50/40' : ''} hover:bg-gray-50`}>
        <td className="px-3 py-2 text-center">
          <input type="checkbox" checked={!!checked[i.id]} onChange={e => setChecked(c => ({ ...c, [i.id]: e.target.checked }))}
            className="w-4 h-4 accent-amber-500" />
        </td>
        <td className="px-3 py-2">
          <div className="text-[13px] font-bold text-gray-900 leading-tight">{dn(i)}</div>
          <div className="text-[11px] text-gray-400">{i.category}</div>
          {chipsFor(i)}
        </td>
        <td className="px-3 py-2 text-xs text-gray-500">{i.bottle_size_ml ? `${i.bottle_size_ml}ml` : '—'}</td>
        <td className="px-3 py-2 text-center"><span className="text-[13px] font-bold text-gray-700">{parOf(i)}</span></td>
        <td className={`px-3 py-2 text-center text-[13px] font-bold ${stockOf(i) <= 0 ? 'text-red-600' : 'text-gray-700'}`}>{stockOf(i)}</td>
        <td className={`px-3 py-2 text-center text-[13px] font-bold ${godownAvail(i) <= 0 ? 'text-red-600' : 'text-emerald-700'}`}
          title="Bottles available in godown (TP + NTP)">{godownAvail(i)}</td>
        <td className="px-3 py-2 text-center">
          <input type="number" min="0" max={godownAvail(i)} step="1" value={need(i)}
            onChange={e => setNeeds(s => ({ ...s, [i.id]: e.target.value === '' ? '' : Math.min(Number(e.target.value), godownAvail(i)) }))}
            title={`Cannot exceed godown stock — ${godownAvail(i)} available`}
            className={`w-20 text-center text-[13px] font-extrabold rounded-md py-1 border outline-none focus:border-amber-500 ${short ? 'text-amber-700 border-amber-300 bg-amber-50' : 'text-gray-500 border-gray-200'}`} />
        </td>
      </tr>
    )
  }

  // Godown step-2 row — qty AND rate editable. Enter runs
  // Qty → Rate → next row's Qty; ↑/↓ walks the same cell across rows.
  const renderOrderRow = (i, idx) => {
    const n = effNeed(i)
    const ordered = n > 0
    const cs = csOf(i)
    const prev = orderRows[idx - 1], next = orderRows[idx + 1]
    const cellNav = (e, cell) => {
      if (e.key === 'Enter') {
        e.preventDefault()
        if (cell === 'need') focusCell(i.id, 'rate')
        else if (next) focusCell(next.id, 'need')
        else cellRefs.current['add-item']?.focus?.()
      } else if (e.key === 'ArrowDown' && next) { e.preventDefault(); focusCell(next.id, cell) }
      else if (e.key === 'ArrowUp' && prev) { e.preventDefault(); focusCell(prev.id, cell) }
    }
    const inOrder = ordered || !!checked[i.id]
    return (
      <tr key={i.id} className={`${ordered ? 'bg-amber-50/40' : ''} hover:bg-gray-50`}>
        <td className="px-3 py-2 text-center">
          <input type="checkbox" checked={inOrder}
            onChange={e => toggleOrderRow(i, e.target.checked)}
            title={inOrder ? 'On this order — untick to drop it' : 'Tick to add this brand to the order'}
            className="w-4 h-4 accent-amber-500" />
        </td>
        <td className="px-3 py-2">
          <div className="text-[13px] font-bold text-gray-900 leading-tight">{dn(i)}</div>
          <div className="text-[11px] text-gray-400">{i.category}{Number(i.mrp) > 0 ? ` · MRP ₹${Number(i.mrp).toLocaleString('en-IN')}` : ''}</div>
          {chipsFor(i)}
        </td>
        {pickSup === 'unassigned' && (
          <td className="px-3 py-2">
            <select value={supOf(i) || ''}
              onChange={e => setSupPick(s => ({ ...s, [i.id]: e.target.value === '' ? '' : Number(e.target.value) }))}
              className={`w-full text-[11px] font-bold border rounded-md py-1 px-1 outline-none focus:border-amber-500 ${supOf(i) ? 'text-gray-700 border-gray-300' : 'text-gray-400 border-dashed border-gray-300'}`}
              title="Pick the vendor for this order — remembered after the PO is created">
              <option value="">— assign —</option>
              {barVendors.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              {supOf(i) && !barVendors.some(s => Number(s.id) === Number(supOf(i))) && (
                <option value={supOf(i)}>{supName(supOf(i))}</option>
              )}
            </select>
          </td>
        )}
        <td className="px-3 py-2 text-xs text-gray-500">{i.bottle_size_ml ? `${i.bottle_size_ml}ml` : '—'}</td>
        <td className={`px-3 py-2 text-center text-[13px] font-bold ${stockOf(i) <= 0 ? 'text-red-600' : 'text-gray-700'}`}>{stockOf(i)}</td>
        <td className={`px-3 py-2 text-center text-[12px] font-bold ${soldOf(i) > 0 ? 'text-indigo-600' : 'text-gray-300'}`}
          title={sold[i.id]?.lastBuy ? `Sold since last buy (${sold[i.id].lastBuy})` : 'All-time sales — never purchased'}>
          {soldOf(i) > 0 ? soldOf(i) : '—'}
        </td>
        <td className="px-3 py-2 text-center">
          <div className="flex items-center justify-center gap-1">
            <input type="number" min="0" step={cs > 0 ? 0.5 : 1} value={needInput(i)}
              ref={el => { cellRefs.current[`${i.id}-need`] = el }}
              onKeyDown={e => cellNav(e, 'need')}
              onChange={e => setNeedInput(i, e.target.value)}
              placeholder="0"
              title={cs > 0 ? `Order in cases — 1 case = ${cs} bottles` : 'Order in bottles'}
              className={`w-16 text-center text-[13px] font-extrabold rounded-md py-1 border outline-none focus:border-amber-500 ${ordered ? 'text-amber-700 border-amber-300 bg-amber-50' : 'text-gray-500 border-gray-200'}`} />
            <span className="text-[11px] font-bold text-gray-400 w-7 text-left">{cs > 0 ? 'cs' : 'btl'}</span>
          </div>
        </td>
        <td className="px-3 py-2 text-center text-[12px] font-bold text-gray-600">
          {effNeed(i) > 0 ? effNeed(i) : '—'}
        </td>
        <td className="px-3 py-2 text-center">
          <input type="number" min="0" step="0.5" value={rates[i.id] !== undefined ? rates[i.id] : (lastRates[i.id]?.rate ?? '')}
            ref={el => { cellRefs.current[`${i.id}-rate`] = el }}
            onKeyDown={e => cellNav(e, 'rate')}
            onChange={e => setRates(s => ({ ...s, [i.id]: e.target.value === '' ? '' : Number(e.target.value) }))}
            placeholder={Number(i.mrp) > 0 ? `MRP ${i.mrp}` : '0'}
            title="Last purchase rate — overtype the real rate for this order (MRP shown as hint)"
            className="w-20 text-center text-[12px] font-bold text-gray-700 rounded-md py-1 border border-gray-200 outline-none focus:border-amber-500" />
        </td>
        <td className={`px-3 py-2 text-center text-[12px] font-bold ${effNeed(i) * rateOf(i) > 0 ? 'text-gray-800' : 'text-gray-300'}`}>
          {effNeed(i) * rateOf(i) > 0 ? `₹${Math.round(effNeed(i) * rateOf(i)).toLocaleString('en-IN')}` : '—'}
        </td>
      </tr>
    )
  }

  return (
    <Modal isOpen={isOpen} onClose={onClose} size="3xl"
      title={godown ? 'Load Godown — purchase list' : 'Load Counter — morning pull list'}
      footer={<>
        <div className="flex items-center gap-2 mr-auto text-xs text-gray-500 font-semibold">
          {godown && step === 'supplier' ? (
            <span>Pick a supplier — its brands load next · vendor-less items sit in the last card</span>
          ) : (
            <>{sel.length} to order · <span className="text-amber-700 font-extrabold">{totalNeed} btl</span>
            {godown && totalCases > 0 && <span className="text-amber-700 font-extrabold"> · {+totalCases.toFixed(2)} cs</span>}
            {godown && totalValue > 0 && <span>· est {currency}{Math.round(totalValue).toLocaleString('en-IN')}</span>}</>
          )}
        </div>
        {godown && step === 'items' && (
          <button onClick={() => setStep('supplier')}
            className="text-[11px] font-bold text-gray-500 hover:text-gray-800 flex items-center gap-1 mr-1">
            <ArrowLeft className="w-3.5 h-3.5" /> Suppliers
          </button>
        )}
        {(!godown || step !== 'supplier') && (<>
          <Button variant="secondary" size="sm" icon={Printer} loading={busy === 'thermal'} onClick={() => doExport('thermal')}>80mm</Button>
          <Button variant="secondary" size="sm" icon={Printer} loading={busy === 'print'} onClick={() => doExport('print')}>Print</Button>
          <Button size="sm" icon={FileText} loading={busy === 'pdf'} onClick={() => doExport('pdf')}>PDF (A4)</Button>
        </>)}
        {godown && step === 'items' && (
          <Button variant="blue" size="sm" disabled={!sel.length} onClick={() => setStep('bill')}
            title="TP, invoice and order summary for this draft">Next: bill details →</Button>
        )}
        {godown && step === 'bill' && !sent && (<>
          <Button variant="secondary" size="sm" icon={ArrowLeft} onClick={() => setStep('items')}>Back</Button>
          <Button variant="blue" size="sm" icon={Send} loading={busy === 'send'} onClick={sendToPurchases}
            title="Create the draft PO — verify & confirm it in Purchase History">Generate PO</Button>
        </>)}
        {godown && step === 'bill' && sent && (<>
          <Button variant="secondary" size="sm" icon={FileText} loading={busy === 'pdf'} onClick={() => doExport('pdf')}
            title="Print the PO for the delivery">Print PO</Button>
          <Button variant="secondary" size="sm" onClick={() => { setSent(false); setStep('supplier'); setPickSup(null); setBill(emptyBill()); setPoIds([]) }}>Next supplier</Button>
          <Button variant="blue" size="sm" onClick={() => { onClose?.(); navigate('/purchase-history') }}>Open Purchase History</Button>
        </>)}
        {!godown && sel.length > 0 && (
          <Button size="sm" icon={ArrowUp} loading={busy === 'issue'} onClick={issueAll}
            title="Top every below-par brand up to its counter par — whole bottles from store">Issue to par</Button>
        )}
      </>}>
      {rows.length === 0 && (godown || noGodownRows.length === 0) ? (
        <div className="py-10 text-center text-sm font-semibold text-gray-500">
          {godown ? 'No liquor items found.' : 'Counter is at par — nothing missing today.'}
        </div>
      ) : godown ? (<>
        {/* Stepper — the close-ritual for ordering: supplier → order → bill. */}
        <div className="flex items-center gap-2 mb-3">
          {[['supplier', '1 · Supplier'], ['items', '2 · Order'], ['bill', '3 · Bill details']].map(([k, l], ix) => (
            <React.Fragment key={k}>
              {ix > 0 && <span className="text-gray-300 text-xs">→</span>}
              <button type="button"
                onClick={() => { if (k === 'supplier') setStep('supplier'); else if (pickSup) setStep(k) }}
                disabled={k !== 'supplier' && !pickSup}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold transition-colors ${step === k ? 'bg-amber-500 text-white' : 'bg-gray-100 text-gray-500 disabled:opacity-50'}`}>
                {l}
              </button>
            </React.Fragment>
          ))}
          {pickSup && step !== 'supplier' && (
            <span className="ml-2 text-[11px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-full px-2.5 py-0.5">
              {pickSup === 'unassigned' ? 'Unassigned items' : supName(pickSup)} · {orderRows.length} brands
            </span>
          )}
        </div>

        {step === 'supplier' && (
          <div className="grid grid-cols-3 gap-2.5 max-h-[5] overflow-y-auto pr-1">
            {supCards.filter(c => c.sid !== '').map(c => (
              <button key={c.sid} type="button" onClick={() => { setPickSup(Number(c.sid)); setStep('items') }}
                className={`text-left rounded-xl border bg-white p-3.5 transition-colors ${c.warn ? 'border-amber-300 hover:border-amber-500' : 'border-gray-200 hover:border-amber-400'}`}>
                <div className="flex items-center gap-1.5">
                  <span className="text-sm font-extrabold text-gray-900 truncate">{supName(c.sid)}</span>
                  {c.warn && (
                    <span className="flex-shrink-0 px-1.5 py-0.5 rounded text-[9px] font-extrabold bg-amber-100 text-amber-700 border border-amber-200"
                      title={`This vendor is typed ${c.warn.toUpperCase()}-only — a pinned brand keeps them visible here. Retype the vendor or re-pin the brand.`}>
                      {c.warn.toUpperCase()} VENDOR
                    </span>
                  )}
                </div>
                <div className="mt-1 text-[11px] text-gray-500">{c.items} brands · {c.sug} sold since last buy</div>
                {c.sugBtl > 0 && (
                  <div className="mt-0.5 text-[11px] font-bold text-amber-700">
                    {c.sugBtl} btl suggested{c.est > 0 ? ` · est ₹${Math.round(c.est).toLocaleString('en-IN')}` : ''}
                  </div>
                )}
              </button>
            ))}
            {supCards.filter(c => c.sid === '').map(c => (
              <button key="unassigned" type="button" onClick={() => { setPickSup('unassigned'); setStep('items') }}
                className="text-left rounded-xl border border-rose-200 bg-rose-50/60 hover:border-rose-400 p-3.5 transition-colors">
                <div className="text-sm font-extrabold text-rose-700">Unassigned</div>
                <div className="mt-1 text-[11px] text-rose-500">{c.items} brands with no vendor — pick one per row</div>
              </button>
            ))}
            <button type="button" onClick={() => setShowNewSup(true)}
              className="text-left rounded-xl border-2 border-dashed border-gray-200 hover:border-amber-400 p-3.5 text-gray-400 hover:text-amber-700 transition-colors">
              <Plus className="w-4 h-4 mb-1" />
              <div className="text-sm font-extrabold">New supplier</div>
              <div className="mt-1 text-[11px]">Add a vendor, then order from them</div>
            </button>
          </div>
        )}

        {step === 'items' && (<>
          <div className="flex items-center gap-2 mb-2">
            <div className="flex items-center gap-2 border border-gray-200 rounded-lg px-2.5 py-1.5 w-64 focus-within:border-amber-400 bg-white">
              <input value={orderQ} onChange={e => setOrderQ(e.target.value)}
                onKeyDown={e => { if (e.key === 'Escape') setOrderQ('') }}
                placeholder="Search brands…"
                className="flex-1 text-xs outline-none bg-transparent" />
              {orderQ && <button onClick={() => setOrderQ('')} className="text-gray-300 hover:text-gray-600 text-xs font-bold">✕</button>}
            </div>
            {repeatInfo && (
              <span className="text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-full px-2.5 py-0.5"
                title="Brands from this supplier's last purchase order are pre-ticked — untick or widen with the checkboxes">
                ↺ {repeatInfo.count} brands repeated from last PO{repeatInfo.date ? ` · ${repeatInfo.date}` : ''}
              </span>
            )}
            <span className="text-[11px] text-gray-400">Tick = on the order · Qty pre-fills — overtype it · Enter moves Qty → Rate → next row</span>
          </div>
          <div className="border border-gray-200 rounded-xl overflow-hidden max-h-[4] overflow-y-auto">
            <table className="w-full">
              <thead><tr className="bg-gray-50 border-b border-gray-200">
                <th className={`${headCell} w-8 text-center`} title="Tick the brands that go on this order">✓</th>
                <th className={headCell}>Brand</th>
                {pickSup === 'unassigned' && <th className={`${headCell} w-32`}>Supplier</th>}
                <th className={`${headCell} w-16`}>Size</th>
                <th className={`${headCell} w-20 text-center`}>In Godown</th>
                <th className={`${headCell} w-14 text-center`} title="Bottles sold since last purchase of this brand">Sold</th>
                <th className={`${headCell} w-24 text-center`} title="Type cases for cased brands — 1 cs = case_size bottles; btl when no case size">Order</th>
                <th className={`${headCell} w-16 text-center`}>Bottles</th>
                <th className={`${headCell} w-20 text-center`}>Rate ₹</th>
                <th className={`${headCell} w-20 text-center`}>Amount</th>
              </tr></thead>
              <tbody className="divide-y divide-gray-100">
                {shownRows.map((i, idx) => renderOrderRow(i, idx, shownRows))}
              </tbody>
            </table>
          </div>
          {pickSup !== 'unassigned' && (
            <div className="relative mt-2">
              <div className="flex items-center gap-2 border border-dashed border-gray-300 rounded-lg px-3 py-2 focus-within:border-amber-400">
                <Plus className="w-3.5 h-3.5 text-gray-400 flex-shrink-0" />
                <input value={addQ} onChange={e => setAddQ(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter' && addCandidates[0]) { e.preventDefault(); addToOrder(addCandidates[0]) }
                    else if (e.key === 'Escape') setAddQ('')
                  }}
                  ref={el => { cellRefs.current['add-item'] = el }}
                  placeholder="Add another brand to this order — type to search, Enter adds the top match"
                  className="flex-1 text-xs outline-none bg-transparent" />
              </div>
              {addCandidates.length > 0 && (
                <div className="absolute left-0 right-0 bottom-full mb-1 bg-white border border-gray-200 rounded-lg shadow-lg max-h-48 overflow-y-auto z-20">
                  {addCandidates.map(i => (
                    <button key={i.id} type="button" onClick={() => addToOrder(i)}
                      className="w-full flex items-center justify-between gap-3 px-3 py-2 text-xs hover:bg-amber-50 text-left">
                      <span className="font-bold text-gray-800 truncate">{dn(i)}</span>
                      <span className="text-gray-400 flex-shrink-0">{supOf(i) ? supName(supOf(i)) : 'no vendor'} · {stockOf(i)} in godown</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          <div className="mt-2 text-[11px] text-gray-400">
            Sold = bottles sold since the last purchase (all-time if never bought). Rate = last purchase rate — overtype the real rate. Only rows with a qty go on the PO.
          </div>
        </>)}

        {step === 'bill' && (sent ? (
          <div className="py-10 text-center space-y-2">
            <div className="text-4xl">✓</div>
            <div className="text-sm font-extrabold text-gray-900">
              {poIds.length ? `PO ${poIds.map(id => `PO-${String(id).padStart(4, '0')}`).join(', ')} created` : 'PO created'} — waiting in Purchase History
            </div>
            <div className="text-xs text-gray-500">Print it for the delivery person · when goods arrive, open the PO, verify received qty, Confirm &amp; Post.</div>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-4 items-start">
            <div className="bg-gray-50 rounded-xl p-4 space-y-1.5 text-sm">
              <div className="text-[11px] font-extrabold uppercase tracking-widest text-gray-500 mb-2">Order summary</div>
              <div className="flex justify-between"><span className="text-gray-600">Supplier</span><span className="font-bold text-gray-900">{pickSup === 'unassigned' ? 'Split by row picks' : supName(pickSup)}</span></div>
              <div className="flex justify-between"><span className="text-gray-600">Items</span><span className="font-bold text-gray-900">{sel.length}</span></div>
              <div className="flex justify-between"><span className="text-gray-600">Bottles</span><span className="font-bold tabular-nums text-gray-900">{totalNeed}</span></div>
              <div className="flex justify-between"><span className="text-gray-600">Est value</span><span className="font-extrabold tabular-nums text-amber-700">{currency}{Math.round(totalValue).toLocaleString('en-IN')}</span></div>
              <div className="pt-2 mt-2 border-t border-gray-200 text-[11px] text-gray-400 leading-snug">
                Creates a DRAFT — no stock moves until you review &amp; confirm it in Purchase History.
              </div>
            </div>
            <div className="space-y-2.5">
              <label className="flex items-center gap-2 text-[12px] font-bold text-gray-700 cursor-pointer select-none">
                <input type="checkbox" checked={bill.excise_exempt}
                  onChange={e => setBill(b => ({ ...b, excise_exempt: e.target.checked }))}
                  className="w-4 h-4 accent-amber-500" />
                No TP — direct / permit purchase <span className="text-[11px] font-semibold text-gray-400">(stays out of the excise register)</span>
              </label>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-extrabold uppercase text-gray-500 mb-0.5">TP No</label>
                  <input value={bill.tp_number} disabled={bill.excise_exempt}
                    onChange={e => setBill(b => ({ ...b, tp_number: e.target.value }))}
                    placeholder="e.g. 123456"
                    className="w-full px-2.5 py-1.5 border border-gray-200 rounded-lg text-sm font-bold focus:border-amber-500 outline-none disabled:bg-gray-50 disabled:text-gray-300" />
                </div>
                <div>
                  <label className="block text-[11px] font-extrabold uppercase text-gray-500 mb-0.5">TP date</label>
                  <input type="date" value={bill.tp_date} disabled={bill.excise_exempt}
                    onChange={e => setBill(b => ({ ...b, tp_date: e.target.value }))}
                    className="w-full px-2.5 py-1.5 border border-gray-200 rounded-lg text-sm font-bold focus:border-amber-500 outline-none disabled:bg-gray-50 disabled:text-gray-300" />
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-extrabold uppercase text-gray-500 mb-0.5">Invoice no <span className="normal-case font-semibold text-gray-400">(optional)</span></label>
                <input value={bill.invoice_number}
                  onChange={e => setBill(b => ({ ...b, invoice_number: e.target.value }))}
                  placeholder="Supplier's bill number, if given"
                  className="w-full px-2.5 py-1.5 border border-gray-200 rounded-lg text-sm font-bold focus:border-amber-500 outline-none" />
              </div>
              <div>
                <label className="block text-[11px] font-extrabold uppercase text-gray-500 mb-0.5">Note</label>
                <input value={bill.notes}
                  onChange={e => setBill(b => ({ ...b, notes: e.target.value }))}
                  className="w-full px-2.5 py-1.5 border border-gray-200 rounded-lg text-sm focus:border-amber-500 outline-none" />
              </div>
            </div>
          </div>
        ))}
      </>) : (<>
        {/* Counter mode — morning pull list. Rows are godown-available only;
            store-empty brands sit in the collapsed footer below. */}
        {rows.length === 0 ? (
          <div className="py-8 text-center text-sm font-semibold text-gray-500">
            Every below-par brand has an empty godown — nothing to pull.
          </div>
        ) : (<>
          <div className="flex items-center gap-2 mb-2">
            <button onClick={() => {
              const next = {}; for (const i of rows) next[i.id] = !allChecked
              setChecked(next)
            }} className="text-[11px] font-bold text-amber-700 hover:underline">
              {allChecked ? 'Uncheck all' : 'Check all'}
            </button>
            <span className="text-[11px] text-gray-400">— tick the rows the runner should pull; edit Need before printing</span>
          </div>
          <div className="border border-gray-200 rounded-xl overflow-hidden max-h-[5] overflow-y-auto">
            <table className="w-full">
              <thead><tr className="bg-gray-50 border-b border-gray-200">
                <th className={`${headCell} w-8`}></th>
                <th className={headCell}>Brand</th>
                <th className={`${headCell} w-16`}>Size</th>
                <th className={`${headCell} w-20 text-center`}>Par</th>
                <th className={`${headCell} w-20 text-center`}>On Counter</th>
                <th className={`${headCell} w-20 text-center`} title="Bottles available to pull from the godown">In Godown</th>
                <th className={`${headCell} w-24 text-center`}>Need</th>
              </tr></thead>
              <tbody className="divide-y divide-gray-100">
                {rows.map(renderRow)}
              </tbody>
            </table>
          </div>
        </>)}
        {/* Store-empty below-par brands — read-only so the runner knows the
            shortfall exists; they can only be filled by purchasing first. */}
        {noGodownRows.length > 0 && (
          <details className="mt-2 border border-amber-200 rounded-lg bg-amber-50/50">
            <summary className="px-3 py-2 text-[11px] font-extrabold text-amber-700 cursor-pointer select-none">
              {noGodownRows.length} below-par brand{noGodownRows.length === 1 ? '' : 's'} skipped — no godown stock, buy first
            </summary>
            <div className="px-3 pb-2.5 -mt-0.5 space-y-1">
              {noGodownRows.map(i => (
                <div key={i.id} className="flex items-center justify-between text-[11px]">
                  <span className="font-bold text-gray-700 truncate">{dn(i)} <span className="font-medium text-gray-400">{i.category}</span></span>
                  <span className="text-gray-500 flex-shrink-0 pl-3">par {parOf(i)} · counter {stockOf(i)} · godown 0</span>
                </div>
              ))}
            </div>
          </details>
        )}
      </>)}

      {/* Quick-add supplier — stays inside the flow; created vendor auto-picked. */}
      <Modal isOpen={showNewSup} onClose={() => setShowNewSup(false)} title="New supplier" size="sm"
        footer={<>
          <Button variant="secondary" onClick={() => setShowNewSup(false)}>Cancel</Button>
          <Button loading={busy === 'sup'} onClick={saveNewSup}>Add &amp; order</Button>
        </>}>
        <div className="space-y-3">
          <div>
            <label className="block text-[11px] font-extrabold uppercase text-gray-500 mb-0.5">Name</label>
            <input autoFocus value={newSup.name} onChange={e => setNewSup(s => ({ ...s, name: e.target.value }))}
              placeholder="e.g. DVW Pvt Ltd"
              className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm font-bold focus:border-amber-500 outline-none" />
          </div>
          <div>
            <label className="block text-[11px] font-extrabold uppercase text-gray-500 mb-0.5">Phone <span className="normal-case font-semibold text-gray-400">(optional)</span></label>
            <input value={newSup.phone} onChange={e => setNewSup(s => ({ ...s, phone: e.target.value }))}
              className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:border-amber-500 outline-none" />
          </div>
        </div>
      </Modal>
    </Modal>
  )
}
