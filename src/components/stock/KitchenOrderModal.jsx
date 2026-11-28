import React, { useEffect, useMemo, useState } from 'react'
import { Send, ArrowLeft, Search, Package, History, Printer, FileText } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { Modal, ConfirmDialog } from '../Modal'
import { Button } from '../shared/Button'
import { useToast } from '../Toast'
import { reportDoc } from '../../utils/reportDoc'
import { format } from 'date-fns'

// Header fields carried onto each vendor's kitchen draft — one block per
// vendor group, so every PO carries its own bill reference.
const emptyBill = () => ({ invoice_number: '', invoice_date: format(new Date(), 'yyyy-MM-dd'), notes: `Kitchen indent ${format(new Date(), 'dd MMM')}` })

// KitchenOrderModal — items-first rewrite of the godown-parity indent:
//
//   'pick'  — ONE checkbox list for the whole kitchen: out-of-stock first,
//             then below-min, then the rest ('All items' + search cover
//             manual adds). Tick = select with a suggested qty (gap to min,
//             else the item's last ordered qty); typing qty ticks,
//             clearing unticks.
//   'order' — picked lines grouped vendor-wise. Every group keeps its own
//             vendor select (assign anytime — Unassigned can stay and post
//             as its own draft), bill block, 80mm/print/PDF and draft-PO
//             button. Vendor picks write back to preferred_supplier_id so
//             the next order groups itself.
export function KitchenOrderModal({ isOpen, onClose, items = [], dn, user, currency = '₹', onChanged }) {
  const toast = useToast()
  const navigate = useNavigate()

  const [suppliers, setSuppliers] = useState([])
  const [supScopes, setSupScopes] = useState({}) // sid → {kitchen,bar,signal} — kitchen-scope vendor detection
  const [lastRates, setLastRates] = useState({})     // iid → {rate,date,supplier_id}
  const [orderHist, setOrderHist] = useState({})     // iid → {qty,rate} — repeat-order memory
  const [step, setStep] = useState('pick')           // pick | order
  const [picked, setPicked] = useState(new Set())    // iids on the order
  const [qty, setQty] = useState({})
  const [rate, setRate] = useState({})
  const [assign, setAssign] = useState({})           // iid → supplier id | '' (operator override)
  const [bills, setBills] = useState({})             // group key → {invoice_number,invoice_date,notes}
  const [poIds, setPoIds] = useState({})             // group key → created purchase id
  const [sentLines, setSentLines] = useState(new Set()) // iids locked into a drafted PO
  const [openPo, setOpenPo] = useState({})           // iid → existing draft PO id (prior sessions)
  const [showDiscard, setShowDiscard] = useState(false)
  const [busy, setBusy] = useState(null)
  const [q, setQ] = useState('')
  const [needsOnly, setNeedsOnly] = useState(false)   // false = whole catalogue visible
  const [fCat, setFCat] = useState('all')             // category filter
  const [fSup, setFSup] = useState('all')             // supplier filter ('' = Unassigned)
  const [addingVendor, setAddingVendor] = useState(null) // {key, iids[]} — inline create under a group
  const [newVendor, setNewVendor] = useState({ name: '', phone: '' })

  // Stock-unit cost — cost_per_unit is stored per PURCHASE unit when pack
  // fields exist (same rule KitchenStock's Daily Buy uses).
  const cpuStock = (i) => {
    const cpu = Number(i?.cost_per_unit) || 0
    const conv = Number(i?.conversion_qty) || 0
    return i?.purchase_unit && conv > 0 ? cpu / conv : cpu
  }
  const rateOf = (i) => lastRates[i.id]?.rate ?? cpuStock(i)
  const curOf = (i) => Number(i.current_stock) || 0
  const minOf = (i) => Number(i.min_stock_level) || 0
  const needOf = (i) => {
    const min = minOf(i)
    return min > 0 ? Math.max(0, min - curOf(i)) : 0
  }
  const outOf = (i) => curOf(i) <= 0
  const belowMin = (i) => !outOf(i) && needOf(i) > 0
  const needsOrder = (i) => outOf(i) || belowMin(i)
  // Sort weight — empties shout loudest, below-min next, stocked last.
  const rank = (i) => outOf(i) ? 0 : belowMin(i) ? 1 : 2
  const packOf = (i) => {
    const conv = Number(i.conversion_qty) || 0
    return i.purchase_unit && conv > 0 ? { name: i.purchase_unit, conv } : null
  }
  const gkey = (sid) => String(sid ?? '')
  const supName = (sid) => sid === '' || sid == null ? 'Unassigned' : (suppliers.find(s => Number(s.id) === Number(sid))?.name || `Supplier #${sid}`)

  // Open: reset + fetch vendors/rates, pre-tick everything that needs
  // ordering. Each vendor's last PO lines (drafts count — same repeat rule
  // as godown) backfill qty for out-of-stock items with no min set.
  useEffect(() => {
    if (!isOpen) return
    setStep('pick')
    setPicked(new Set()); setQty({}); setRate({}); setAssign({})
    setBills({}); setPoIds({}); setSentLines(new Set()); setOpenPo({})
    setQ(''); setNeedsOnly(false); setFCat('all'); setFSup('all')
    setAddingVendor(null); setNewVendor({ name: '', phone: '' })
    setOrderHist({}); setShowDiscard(false)

    // Draft-awareness — items already sitting on an open draft PO lock
    // here so reopening the modal can't spawn a duplicate order for the
    // same stock. They still render (disabled) with their PO number.
    window.api.purchases.getAll()
      .then(rows => Promise.all((Array.isArray(rows) ? rows : [])
        .filter(p => p.status === 'draft')
        .map(d => window.api.purchases.getById(d.id).catch(() => null))))
      .then(fulls => {
        const map = {}
        for (const f of fulls) for (const it of (f?.items || [])) {
          if (it.inventory_item_id && map[it.inventory_item_id] == null) map[it.inventory_item_id] = f.id
        }
        const iids = Object.keys(map).map(Number)
        if (!iids.length) return
        setOpenPo(map)
        setSentLines(prev => new Set([...prev, ...iids]))
        setPicked(prev => { const n = new Set(prev); for (const id of iids) n.delete(id); return n })
      })
      .catch(() => {})
    Promise.all([window.api.purchases.getSuppliers(), window.api.purchases.lastRates(),
      window.api.purchases.supplierScopes ? window.api.purchases.supplierScopes().catch(() => ({})) : Promise.resolve({})])
      .then(([s, lr, sc]) => {
        const sup = Array.isArray(s) ? s : []
        setSuppliers(sup)
        setSupScopes(sc && typeof sc === 'object' && !Array.isArray(sc) ? sc : {})
        const lrMap = lr && lr.success !== false ? lr : {}
        setLastRates(lrMap)
        const init = new Set(items.filter(needsOrder).map(i => i.id))
        setPicked(init)
        setQty(() => {
          const m = {}
          for (const i of items) if (init.has(i.id) && needOf(i) > 0) m[i.id] = String(Math.round(needOf(i) * 100) / 100)
          return m
        })
        setRate(() => {
          const m = {}
          for (const i of items) if (init.has(i.id)) m[i.id] = String(Math.round((lrMap[i.id]?.rate ?? cpuStock(i)) * 100) / 100)
          return m
        })
        // Repeat-order memory — only picked lines get backfilled, so an
        // unticked row never carries a phantom qty.
        for (const sp of sup) {
          window.api.purchases.lastOrderItems(sp.id).then(r => {
            if (!r?.items) return
            setOrderHist(prev => {
              const n = { ...prev }
              for (const [iid, l] of Object.entries(r.items)) if (!n[iid]) n[iid] = l
              return n
            })
            setQty(prev => {
              const n = { ...prev }
              for (const [iid, l] of Object.entries(r.items)) {
                if (init.has(Number(iid)) && (n[iid] == null || n[iid] === '') && Number(l.qty) > 0) n[iid] = String(l.qty)
              }
              return n
            })
          }).catch(() => {})
        }
      })
      .catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen])

  // Effective vendor per item — operator assign wins, then the item's pin,
  // then its last-purchase supplier; '' means Unassigned.
  const supOf = (i) => assign[i.id] !== undefined ? assign[i.id]
    : (i.preferred_supplier_id != null && i.preferred_supplier_id !== '') ? Number(i.preferred_supplier_id)
    : (lastRates[i.id]?.supplier_id ?? '')

  // Kitchen-scope vendors — same rule the Suppliers screen uses, computed
  // server-side via purchases:supplierScopes (kitchen pin / kitchen bill →
  // kitchen scope). Local item pins + last-rate suppliers count as kitchen
  // signals on top; liquor-only vendors are hidden; vendors with no signal
  // at all stay visible so new vendors can be used immediately.
  const kitchenSuppliers = useMemo(() => {
    const kit = new Set(), signal = new Set()
    for (const s of suppliers) {
      const sc = supScopes[Number(s.id)]
      if (!sc || !sc.signal) continue
      signal.add(Number(s.id))
      if (sc.kitchen) kit.add(Number(s.id))
    }
    const kitchenIids = new Set(items.map(i => Number(i.id)))
    for (const i of items) {
      const sid = i.preferred_supplier_id != null && i.preferred_supplier_id !== '' ? Number(i.preferred_supplier_id) : null
      if (sid) { kit.add(sid); signal.add(sid) }
    }
    for (const [iid, r] of Object.entries(lastRates)) {
      if (kitchenIids.has(Number(iid)) && r?.supplier_id) { const sid = Number(r.supplier_id); kit.add(sid); signal.add(sid) }
    }
    return suppliers.filter(s => !signal.has(Number(s.id)) || kit.has(Number(s.id)))
  }, [suppliers, items, lastRates, supScopes])

  // Vendor options for a group's select — kitchen vendors plus the group's
  // own current vendor even if it fails the scope check (stale pin stays
  // visible/changeable rather than rendering a blank select).
  const groupVendorOptions = (g) => {
    const list = [...kitchenSuppliers]
    if (g.sid !== '' && g.sid != null && !list.some(s => Number(s.id) === Number(g.sid))) {
      const cur = suppliers.find(s => Number(s.id) === Number(g.sid))
      if (cur) list.push(cur)
    }
    return list
  }

  // Category options for the pick filter — same source list the grid uses.
  const catOptions = useMemo(() =>
    [...new Set(items.map(i => i.category || 'General'))].sort(), [items])

  // Pick list — the WHOLE catalogue, out of stock → below min → the rest.
  // Every row shows its supplier + category + stock flag so the operator
  // reads the list before ticking; the chips/dropdowns only narrow it.
  const pickList = useMemo(() => {
    const sorted = [...items].sort((a, b) => rank(a) - rank(b) || String(dn(a)).localeCompare(String(dn(b))))
    const needle = q.trim().toLowerCase()
    return sorted.filter(i => {
      if (needle && !`${dn(i)} ${i.category || ''} ${supName(supOf(i))}`.toLowerCase().includes(needle)) return false
      if (needsOnly && !needsOrder(i)) return false
      if (fCat !== 'all' && (i.category || 'General') !== fCat) return false
      if (fSup !== 'all' && String(supOf(i) || '') !== String(fSup)) return false
      return true
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, needsOnly, fCat, fSup, q, picked, assign, lastRates])

  const selItems = useMemo(() => items.filter(i => picked.has(i.id)), [items, picked])
  // A line is orderable once it has a qty — and isn't already sitting on
  // an open draft PO (prior-session drafts never join a new order).
  const readyItems = useMemo(() =>
    selItems.filter(i => (Number(qty[i.id]) || 0) > 0 && !openPo[i.id]), [selItems, qty, openPo])
  const missingQty = selItems.length - readyItems.length
  const estTotal = readyItems.reduce((s, i) => s + (Number(qty[i.id]) || 0) * (Number(rate[i.id]) || 0), 0)

  // Vendor groups — ready lines bucketed by effective vendor; named
  // vendors first, Unassigned last.
  const groups = useMemo(() => {
    const m = new Map()
    for (const i of readyItems) {
      const k = supOf(i) || ''
      if (!m.has(k)) m.set(k, [])
      m.get(k).push(i)
    }
    return [...m.entries()]
      .map(([sid, list]) => ({ sid, list: [...list].sort((a, b) => rank(a) - rank(b) || String(dn(a)).localeCompare(String(dn(b)))) }))
      .sort((a, b) => (a.sid === '' ? 1 : 0) - (b.sid === '' ? 1 : 0) || supName(a.sid).localeCompare(supName(b.sid)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readyItems, assign, lastRates, suppliers])

  // Tick = select with a suggested qty; untick clears the line. Sent lines
  // are locked — a drafted PO can't silently lose a line.
  const toggle = (i) => {
    if (sentLines.has(i.id)) return
    if (picked.has(i.id)) {
      setPicked(p => { const n = new Set(p); n.delete(i.id); return n })
      setQty(m => ({ ...m, [i.id]: '' }))
      return
    }
    setPicked(p => new Set(p).add(i.id))
    setQty(m => ({ ...m, [i.id]: String(needOf(i) > 0 ? Math.round(needOf(i) * 100) / 100 : (Number(orderHist[i.id]?.qty) || '')) }))
    setRate(m => ({ ...m, [i.id]: String(Math.round(rateOf(i) * 100) / 100) }))
  }
  // Typing a qty ticks the row; clearing it unticks.
  const setLineQty = (i, v) => {
    if (sentLines.has(i.id)) return
    setQty(m => ({ ...m, [i.id]: v }))
    setPicked(p => {
      const n = new Set(p)
      if ((Number(v) || 0) > 0) n.add(i.id); else n.delete(i.id)
      return n
    })
    if (rate[i.id] == null || rate[i.id] === '') setRate(m => ({ ...m, [i.id]: String(Math.round(rateOf(i) * 100) / 100) }))
  }
  const setLineRate = (i, v) => { if (!sentLines.has(i.id)) setRate(m => ({ ...m, [i.id]: v })) }

  // Group vendor — reassigns every line in the group at once; '' keeps the
  // Unassigned draft. Locked once the group's PO exists.
  const assignGroup = (g, sid) => {
    if (poIds[gkey(g.sid)]) return
    setAssign(a => {
      const n = { ...a }
      for (const i of g.list) n[i.id] = sid === '' || sid == null ? '' : Number(sid)
      return n
    })
  }
  const billOf = (sid) => bills[gkey(sid)] || emptyBill()
  const setBillField = (sid, f, v) => setBills(b => ({ ...b, [gkey(sid)]: { ...billOf(sid), [f]: v } }))

  // Create a vendor under its group — the group lines pick up the new
  // supplier immediately so the order doesn't stall on a Suppliers-screen
  // detour.
  const createVendor = async () => {
    const name = newVendor.name.trim()
    if (!name) { toast.error('Vendor name required'); return }
    setBusy('vendor')
    try {
      const r = await window.api.purchases.addSupplier({ name, phone: newVendor.phone.trim() })
      if (!r?.success) throw new Error(r?.error || 'Create failed')
      const s = await window.api.purchases.getSuppliers().catch(() => [])
      if (Array.isArray(s)) setSuppliers(s)
      const iids = addingVendor?.iids || []
      setAssign(a => {
        const n = { ...a }
        for (const id of iids) n[id] = Number(r.id)
        return n
      })
      setAddingVendor(null); setNewVendor({ name: '', phone: '' })
      toast.success(`Vendor “${name}” added — ${iids.length} line${iids.length === 1 ? '' : 's'} assigned`)
    } catch (e) { toast.error(e.message) } finally { setBusy(null) }
  }

  // ---- export doc — same docs.* pipeline as the godown purchase list,
  // one document per vendor group (Unassigned prints as its own order). ----
  const buildDoc = (g) => {
    const b = billOf(g.sid)
    const poId = poIds[gkey(g.sid)]
    const gEst = g.list.reduce((s, i) => s + (Number(qty[i.id]) || 0) * (Number(rate[i.id]) || 0), 0)
    return reportDoc({
      title: 'KITCHEN PURCHASE ORDER',
      subtitle: `${supName(g.sid)} · ${format(new Date(), 'dd MMM yyyy')}`,
      meta: [
        ['Date', format(new Date(), 'dd MMM yyyy hh:mm a')],
        ['Supplier', supName(g.sid)],
        ...(poId ? [['PO No', `PO-${String(poId).padStart(4, '0')}`]] : []),
        ...(b.invoice_number ? [['Invoice', b.invoice_number]] : []),
        ['Lines', g.list.length],
        ...(gEst > 0 ? [['Est value', `${currency}${Math.round(gEst).toLocaleString('en-IN')}`]] : []),
      ],
      head: [
        { label: 'Item' }, { label: 'Stock', right: true }, { label: 'Min', right: true },
        { label: 'Order qty', right: true }, { label: 'Rate ₹', right: true }, { label: 'Amount ₹', right: true },
      ],
      rows: g.list.map(i => [
        dn(i), curOf(i), minOf(i) || '—',
        `${Number(qty[i.id]) || 0} ${i.unit || ''}`.trim(),
        Number(rate[i.id]) || '—',
        Math.round((Number(qty[i.id]) || 0) * (Number(rate[i.id]) || 0)),
      ]),
      foot: [['Total', '', '', g.list.reduce((s, i) => s + (Number(qty[i.id]) || 0), 0), '', Math.round(gEst)]],
    })
  }

  const doExport = async (g, kind) => {
    if (!g.list.length) { toast.error('Nothing to print — no order lines'); return }
    setBusy(`${kind}:${gkey(g.sid)}`)
    try {
      const doc = buildDoc(g)
      const name = `kitchen-order-${supName(g.sid).replace(/\s+/g, '-').toLowerCase()}-${format(new Date(), 'yyyy-MM-dd')}`
      const r = kind === 'pdf' ? await window.api.docs.pdf(doc, name)
        : kind === 'thermal' ? await window.api.docs.printThermal(doc)
        : await window.api.docs.print(doc)
      if (r?.success && kind === 'thermal') toast.success('Opened 80mm preview')
      else if (r?.success && kind === 'pdf') toast.success(`Saved: ${r.path}`)
      else if (!r?.success && !r?.canceled) toast.error(r?.error || 'Export failed')
    } catch (e) { toast.error(e.message) } finally { setBusy(null) }
  }

  // Draft PO for one vendor group — supplier_id null stays an Unassigned
  // draft; the operator can attach a vendor on it in Purchase History.
  const sendGroup = async (g) => {
    const key = gkey(g.sid)
    const lines = g.list.filter(i => (Number(qty[i.id]) || 0) > 0)
    if (!lines.length) { toast.error('Nothing to order — type a qty on the rows you need'); return }
    if (poIds[key]) { toast.info('This group already has a draft PO'); return }
    setBusy(`send:${key}`)
    try {
      const b = billOf(g.sid)
      const r = await window.api.purchases.create({
        supplier_id: g.sid === '' || g.sid == null ? null : Number(g.sid),
        invoice_number: b.invoice_number || '',
        invoice_date: b.invoice_date || format(new Date(), 'yyyy-MM-dd'),
        items: lines.map(i => ({
          inventory_item_id: i.id,
          item_name: dn(i),
          quantity: Number(qty[i.id]),
          ordered_qty: Number(qty[i.id]),
          unit: i.unit || 'units',
          rate: Number(rate[i.id]) || 0,
          tax_percent: 0,
          total_amount: (Number(qty[i.id]) || 0) * (Number(rate[i.id]) || 0),
        })),
        notes: b.notes || `Kitchen indent ${format(new Date(), 'dd MMM')}`,
        created_by: user?.id,
      })
      if (!r?.success) throw new Error(r?.error || 'Draft create failed')
      // Learn the picks — a named vendor becomes each line's pin so the
      // next order groups itself. Unassigned drafts pin nothing.
      if (g.sid !== '' && g.sid != null) {
        for (const i of lines) {
          if (Number(g.sid) !== Number(i.preferred_supplier_id || 0)) {
            await window.api.inventory.update(i.id, { preferred_supplier_id: Number(g.sid) }).catch(() => {})
          }
        }
      }
      setPoIds(m => ({ ...m, [key]: r.id || null }))
      setSentLines(prev => { const n = new Set(prev); for (const i of lines) n.add(i.id); return n })
      toast.success(`Draft PO created — ${supName(g.sid)} · review & confirm in Purchase History`)
      onChanged?.()
    } catch (e) { toast.error(e.message) } finally { setBusy(null) }
  }

  const headCell = 'text-left px-3 py-2 text-[11px] font-extrabold text-gray-500 uppercase tracking-wider sticky top-0 bg-gray-50 z-10'
  const sentCount = Object.keys(poIds).length
  // Picked-but-undrafted lines — closing drops them, so ask first.
  const unsentCount = [...picked].filter(id => !sentLines.has(id)).length
  const requestClose = () => { if (unsentCount > 0) setShowDiscard(true); else onClose() }

  return (
    <Modal isOpen={isOpen} onClose={requestClose}
      title={step === 'pick' ? 'Kitchen Order — pick what you need'
        : `Order — ${readyItems.length} line${readyItems.length === 1 ? '' : 's'} · ${groups.length} vendor${groups.length === 1 ? '' : 's'}`}
      size="xl">
      <div className="h-full flex flex-col gap-4">

        {/* STEP 1 — pick items for the order */}
        {step === 'pick' && (
          <div className="flex-1 min-h-0 flex flex-col gap-4">
            <div className="flex items-center gap-2 flex-wrap shrink-0">
              <div className="relative flex-1 max-w-xs">
                <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
                <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search all items to add…"
                  className="w-full pl-8 pr-3 py-1.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-400" />
              </div>
              <button onClick={() => setNeedsOnly(s => !s)}
                title="Only out-of-stock and below-min items"
                className={`px-3 py-1.5 rounded-lg border text-xs font-bold transition-colors ${needsOnly ? 'bg-rose-100 border-rose-300 text-rose-700' : 'bg-white border-gray-300 text-gray-600 hover:bg-gray-50'}`}>
                Needs order
              </button>
              <select value={fCat} onChange={e => setFCat(e.target.value)}
                title="Filter by category"
                className={`px-2.5 py-1.5 rounded-lg border text-xs font-bold outline-none cursor-pointer ${fCat !== 'all' ? 'bg-blue-100 border-blue-300 text-blue-700' : 'bg-white border-gray-300 text-gray-600'}`}>
                <option value="all">All categories</option>
                {catOptions.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
              <select value={fSup} onChange={e => setFSup(e.target.value)}
                title="Filter by supplier"
                className={`px-2.5 py-1.5 rounded-lg border text-xs font-bold outline-none cursor-pointer ${fSup !== 'all' ? 'bg-violet-100 border-violet-300 text-violet-700' : 'bg-white border-gray-300 text-gray-600'}`}>
                <option value="all">All suppliers</option>
                {kitchenSuppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                <option value="">Unassigned</option>
              </select>
              <div className="ml-auto text-xs font-bold text-gray-500">
                {readyItems.length} line{readyItems.length === 1 ? '' : 's'} · est {currency}{Math.round(estTotal).toLocaleString('en-IN')}
                {missingQty > 0 && <span className="text-amber-600"> · {missingQty} need qty</span>}
              </div>
            </div>
            <div className="border border-gray-200 rounded-lg flex-1 min-h-0 overflow-auto">
              <table className="w-full text-sm">
                <thead><tr>
                  <th className={`${headCell} w-8`}></th>
                  <th className={headCell}>Item</th>
                  <th className={headCell}>Supplier</th>
                  <th className={headCell}>Category</th>
                  <th className={headCell}>Stock</th>
                  <th className={headCell}>Min</th>
                  <th className={`${headCell} w-28`}>Order qty</th>
                  <th className={`${headCell} w-24`}>Rate {currency}</th>
                  <th className={`${headCell} text-right`}>Amount</th>
                </tr></thead>
                <tbody>
                  {pickList.map(i => {
                    const p = packOf(i)
                    const qv = Number(qty[i.id]) || 0
                    const isPicked = picked.has(i.id)
                    const sent = sentLines.has(i.id)
                    return (
                      <tr key={i.id}
                        className={`border-t border-gray-100 ${outOf(i) ? 'bg-rose-50/50' : belowMin(i) ? 'bg-amber-50/40' : ''} ${sent ? 'opacity-60' : 'cursor-pointer'}`}
                        onClick={() => { if (!sent) toggle(i) }}>
                        <td className="px-3 py-2" onClick={e => e.stopPropagation()}>
                          <input type="checkbox" checked={isPicked} disabled={sent}
                            onChange={() => toggle(i)} className="accent-blue-600 w-4 h-4" />
                        </td>
                        <td className="px-3 py-2">
                          <div className="font-semibold text-gray-800">{dn(i)}</div>
                          <div className="text-[10px] text-gray-400">
                            {sent ? <span className="text-blue-600 font-bold">drafted{openPo[i.id] ? ` · PO-${String(openPo[i.id]).padStart(4, '0')}` : ''}</span>
                              : outOf(i) ? <span className="text-rose-600 font-bold">out of stock</span>
                              : belowMin(i) ? <span className="text-amber-600 font-bold">below min</span> : ''}
                          </div>
                        </td>
                        <td className="px-3 py-2 text-xs">
                          {supOf(i) === '' || supOf(i) == null
                            ? <span className="text-amber-600 font-semibold">Unassigned</span>
                            : <span className="text-violet-700 font-semibold">{supName(supOf(i))}</span>}
                        </td>
                        <td className="px-3 py-2 text-xs text-gray-500">{i.category || '—'}</td>
                        <td className="px-3 py-2 tabular-nums">{curOf(i)} {i.unit}</td>
                        <td className="px-3 py-2 tabular-nums text-gray-500">{minOf(i) || '—'}</td>
                        <td className="px-3 py-2" onClick={e => e.stopPropagation()}>
                          <input type="number" min="0" step="0.01" value={qty[i.id] ?? ''} placeholder="0" disabled={sent}
                            onChange={e => setLineQty(i, e.target.value)}
                            className="w-20 px-2 py-1 border border-gray-300 rounded-md text-sm text-right focus:outline-none focus:ring-2 focus:ring-blue-400 disabled:bg-gray-50" />
                          <div className="text-[10px] text-gray-400 mt-0.5">
                            {i.unit}{p && qv > 0 ? ` · ≈ ${(qv / p.conv).toFixed(1)} ${p.name}` : ''}
                            {isPicked && !(qv > 0) ? ' · type qty' : ''}
                          </div>
                        </td>
                        <td className="px-3 py-2" onClick={e => e.stopPropagation()}>
                          <input type="number" min="0" step="0.01" value={rate[i.id] ?? ''} placeholder="0" disabled={sent}
                            onChange={e => setLineRate(i, e.target.value)}
                            className="w-20 px-2 py-1 border border-gray-300 rounded-md text-sm text-right focus:outline-none focus:ring-2 focus:ring-blue-400 disabled:bg-gray-50" />
                        </td>
                        <td className="px-3 py-2 text-right font-bold tabular-nums">{currency}{Math.round(qv * (Number(rate[i.id]) || 0)).toLocaleString('en-IN')}</td>
                      </tr>
                    )
                  })}
                  {pickList.length === 0 && (
                    <tr><td colSpan={9} className="px-3 py-8 text-center text-gray-400">
                      No items match — loosen the filters or the search.
                    </td></tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="flex justify-end gap-2 shrink-0">
              <Button variant="secondary" onClick={requestClose}>Cancel</Button>
              <Button variant="blue" icon={Package} onClick={() => setStep('order')} disabled={!readyItems.length}
                title={missingQty > 0 ? `${missingQty} ticked row(s) have no qty — they won't join a vendor group` : ''}>
                Review — {readyItems.length} lines
              </Button>
            </div>
          </div>
        )}

        {/* STEP 2 — vendor-wise groups, each becomes one draft PO */}
        {step === 'order' && (
          <div className="flex-1 min-h-0 flex flex-col gap-4">
            <div className="flex items-center gap-2 flex-wrap shrink-0">
              <Button variant="secondary" size="sm" icon={ArrowLeft} onClick={() => setStep('pick')}>Items</Button>
              <div className="text-xs font-bold text-gray-500">
                {readyItems.length} lines · {groups.length} vendor{groups.length === 1 ? '' : 's'} · est {currency}{Math.round(estTotal).toLocaleString('en-IN')}
                {missingQty > 0 && <span className="text-amber-600"> · {missingQty} picked row(s) skipped — no qty</span>}
              </div>
            </div>
            <div className="space-y-3 flex-1 min-h-0 overflow-auto pr-1">
              {groups.map(g => {
                const key = gkey(g.sid)
                const poId = poIds[key]
                const gEst = g.list.reduce((s, i) => s + (Number(qty[i.id]) || 0) * (Number(rate[i.id]) || 0), 0)
                const sent = !!poId
                return (
                  <div key={key} className={`border rounded-xl overflow-hidden ${sent ? 'border-emerald-300 bg-emerald-50/30' : 'border-gray-200'}`}>
                    {/* group header — vendor pick or PO badge */}
                    <div className={`flex items-center gap-3 px-3 py-2.5 ${sent ? 'bg-emerald-50' : 'bg-gray-50'}`}>
                      <Package className={`w-4 h-4 ${sent ? 'text-emerald-600' : 'text-gray-400'}`} />
                      {sent ? (
                        <>
                          <span className="text-sm font-extrabold text-gray-800">{supName(g.sid)}</span>
                          <span className="text-[11px] font-extrabold text-emerald-700 bg-emerald-100 border border-emerald-200 rounded px-1.5 py-0.5">
                            PO-{String(poId).padStart(4, '0')} drafted
                          </span>
                        </>
                      ) : (
                        <select value={g.sid === '' ? '' : String(g.sid)}
                          onChange={e => {
                            const v = e.target.value
                            if (v === '__new') { setAddingVendor({ key, iids: g.list.map(i => i.id) }); return }
                            assignGroup(g, v === '' ? '' : Number(v))
                          }}
                          title="Vendor for this group — change it any time before drafting"
                          className={`px-2.5 py-1.5 border rounded-lg text-sm font-bold bg-white outline-none focus:border-blue-400 ${g.sid === '' ? 'border-amber-300 text-amber-700' : 'border-gray-300 text-gray-800'}`}>
                          <option value="">Unassigned — draft PO without vendor</option>
                          {groupVendorOptions(g).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                          <option value="__new">+ New vendor…</option>
                        </select>
                      )}
                      <span className="text-[11px] font-semibold text-gray-500">
                        {g.list.length} line{g.list.length === 1 ? '' : 's'} · est {currency}{Math.round(gEst).toLocaleString('en-IN')}
                      </span>
                    </div>
                    {/* inline new-vendor form under its group */}
                    {addingVendor?.key === key && (
                      <div className="mx-3 mt-2 rounded-lg border-2 border-blue-300 bg-blue-50/50 p-3 flex items-center gap-2">
                        <input value={newVendor.name} autoFocus
                          onChange={e => setNewVendor(v => ({ ...v, name: e.target.value }))}
                          onKeyDown={e => { if (e.key === 'Enter') createVendor() }}
                          placeholder="Vendor name"
                          className="flex-1 px-2.5 py-1.5 border border-blue-200 rounded-lg text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-blue-400 bg-white" />
                        <input value={newVendor.phone}
                          onChange={e => setNewVendor(v => ({ ...v, phone: e.target.value }))}
                          onKeyDown={e => { if (e.key === 'Enter') createVendor() }}
                          placeholder="Phone (optional)"
                          className="w-36 px-2.5 py-1.5 border border-blue-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 bg-white" />
                        <Button size="sm" variant="blue" loading={busy === 'vendor'} onClick={createVendor} disabled={!newVendor.name.trim()}>Add</Button>
                        <Button size="sm" variant="secondary" onClick={() => { setAddingVendor(null); setNewVendor({ name: '', phone: '' }) }}>Cancel</Button>
                      </div>
                    )}
                    {/* lines */}
                    <table className="w-full text-sm">
                      <tbody>
                        {g.list.map(i => {
                          const p = packOf(i)
                          const qv = Number(qty[i.id]) || 0
                          const locked = sent || sentLines.has(i.id)
                          return (
                            <tr key={i.id} className="border-t border-gray-100">
                              <td className="px-3 py-1.5">
                                <div className="font-semibold text-gray-800">{dn(i)}</div>
                                <div className="text-[10px] text-gray-400">
                                  {curOf(i)} {i.unit} on hand{minOf(i) ? ` · min ${minOf(i)}` : ''}
                                  {outOf(i) ? <span className="text-rose-600 font-bold"> · out of stock</span>
                                    : belowMin(i) ? <span className="text-amber-600 font-bold"> · below min</span> : ''}
                                </div>
                              </td>
                              <td className="px-3 py-1.5 w-28">
                                <input type="number" min="0" step="0.01" value={qty[i.id] ?? ''} placeholder="0" disabled={locked}
                                  onChange={e => setLineQty(i, e.target.value)}
                                  className="w-20 px-2 py-1 border border-gray-300 rounded-md text-sm text-right focus:outline-none focus:ring-2 focus:ring-blue-400 disabled:bg-gray-50" />
                                <div className="text-[10px] text-gray-400 mt-0.5">
                                  {i.unit}{p && qv > 0 ? ` · ≈ ${(qv / p.conv).toFixed(1)} ${p.name}` : ''}
                                </div>
                              </td>
                              <td className="px-3 py-1.5 w-24">
                                <input type="number" min="0" step="0.01" value={rate[i.id] ?? ''} placeholder="0" disabled={locked}
                                  onChange={e => setLineRate(i, e.target.value)}
                                  className="w-20 px-2 py-1 border border-gray-300 rounded-md text-sm text-right focus:outline-none focus:ring-2 focus:ring-blue-400 disabled:bg-gray-50" />
                                {!(Number(rate[i.id]) > 0) && (
                                  <div className="text-[10px] font-bold text-amber-600 mt-0.5">rate later</div>)}
                              </td>
                              <td className="px-3 py-1.5 w-24 text-right font-bold tabular-nums">{currency}{Math.round(qv * (Number(rate[i.id]) || 0)).toLocaleString('en-IN')}</td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                    {/* bill block + actions */}
                    <div className="px-3 py-2.5 border-t border-gray-100 bg-gray-50/50 space-y-2">
                      {!sent && (
                        <div className="flex gap-2 flex-wrap">
                          <input value={billOf(g.sid).invoice_number}
                            onChange={e => setBillField(g.sid, 'invoice_number', e.target.value)}
                            placeholder="Bill no (optional)"
                            className="w-36 px-2 py-1 border border-gray-300 rounded-md text-xs focus:outline-none focus:ring-1 focus:ring-blue-400" />
                          <input type="date" value={billOf(g.sid).invoice_date}
                            onChange={e => setBillField(g.sid, 'invoice_date', e.target.value)}
                            className="px-2 py-1 border border-gray-300 rounded-md text-xs focus:outline-none focus:ring-1 focus:ring-blue-400" />
                          <input value={billOf(g.sid).notes}
                            onChange={e => setBillField(g.sid, 'notes', e.target.value)}
                            placeholder="Notes"
                            className="flex-1 min-w-[10rem] px-2 py-1 border border-gray-300 rounded-md text-xs focus:outline-none focus:ring-1 focus:ring-blue-400" />
                        </div>
                      )}
                      <div className="flex items-center justify-end gap-2">
                        <Button variant="secondary" size="sm" icon={Printer} loading={busy === `thermal:${key}`} onClick={() => doExport(g, 'thermal')}>80mm</Button>
                        <Button variant="secondary" size="sm" icon={Printer} loading={busy === `print:${key}`} onClick={() => doExport(g, 'print')}>Print</Button>
                        <Button variant="secondary" size="sm" icon={FileText} loading={busy === `pdf:${key}`} onClick={() => doExport(g, 'pdf')}>PDF</Button>
                        {sent
                          ? <Button variant="secondary" size="sm" icon={History} onClick={() => { onClose(); navigate('/purchase-history') }}>Purchase History</Button>
                          : <Button variant="blue" size="sm" icon={Send} loading={busy === `send:${key}`} onClick={() => sendGroup(g)}>Create draft PO</Button>
                        }
                      </div>
                    </div>
                  </div>
                )
              })}
              {groups.length === 0 && (
                <div className="py-10 text-center text-sm text-gray-400">
                  No order lines yet — go back and tick items with a qty.
                </div>
              )}
            </div>
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="text-[11px] font-semibold text-gray-400">
                {sentCount > 0 ? `${sentCount} draft PO${sentCount === 1 ? '' : 's'} created — drafts post stock only on Confirm in Purchase History` : 'Each vendor group becomes its own draft PO — stock posts on Confirm in Purchase History'}
              </div>
              <div className="flex gap-2">
                {sentCount > 0 && (
                  <Button variant="secondary" icon={History} onClick={() => { onClose(); navigate('/purchase-history') }}>Open Purchase History</Button>
                )}
                <Button variant="secondary" onClick={requestClose}>Done</Button>
              </div>
            </div>
          </div>
        )}
      </div>
      <ConfirmDialog isOpen={showDiscard} onClose={() => setShowDiscard(false)}
        onConfirm={onClose} title="Discard order list?"
        message={`${unsentCount} picked item${unsentCount === 1 ? '' : 's'} haven't been drafted yet — leaving drops them.`}
        confirmLabel="Discard" confirmVariant="danger" />
    </Modal>
  )
}
