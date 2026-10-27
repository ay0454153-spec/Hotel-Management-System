import React, { useMemo, useState } from 'react'
import { Printer, FileText, ArrowUp, Save, Send } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { Modal } from '../Modal'
import { Button } from '../shared/Button'
import { useToast } from '../Toast'
import { reportDoc } from '../../utils/reportDoc'
import { format } from 'date-fns'

// StockPullModal — the morning checklists, one modal two modes:
//
//   'counter' — counter pull list. Every liquor SKU under its counter_par:
//               brand | par | on counter | NEED (editable) — the runner ticks
//               rows, fixes a qty if par isn't perfect, prints A4/80mm, and
//               optionally fires issueAllToPar right from the list.
//   'godown'  — purchase list. Store Par (editable, saved via inventory.update)
//               | in godown | need | CASES (case_size rounding — how they
//               actually buy). Below-par rows pre-checked.
//
// Both reuse the docs.* export pipeline (A4 PDF / OS print / thermal preview)
// so the printed list matches the on-screen numbers exactly.
export function StockPullModal({ mode = 'counter', items = [], isOpen, onClose, user, dn, currency = '₹', onChanged }) {
  const toast = useToast()
  const navigate = useNavigate()
  const godown = mode === 'godown'

  // ---- row model ----------------------------------------------------------
  // counter: par>0 && counter<par. godown: every real item (par editable).
  const rows = useMemo(() => {
    const list = godown
      ? items.filter(i => !i.is_parent_brand)
      : items.filter(i => !i.is_parent_brand && (Number(i.counter_par) || 0) > 0 && Number(i.counter_stock) < Number(i.counter_par))
    return list.slice().sort((a, b) => (a.category || '').localeCompare(b.category || '') || String(dn(a)).localeCompare(String(dn(b))))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, godown, isOpen])

  const parOf = i => Number(godown ? i.store_par : i.counter_par) || 0
  const stockOf = i => Number(godown ? i.store_stock : i.counter_stock) || 0
  const calcNeed = i => { const p = parOf(i); return p > 0 ? Math.max(0, Math.ceil(p - stockOf(i))) : 0 }

  const [needs, setNeeds] = useState({})       // id -> qty override
  const [parDrafts, setParDrafts] = useState({}) // godown: id -> store_par draft
  const [checked, setChecked] = useState({})   // id -> bool
  const [busy, setBusy] = useState(null)

  // ---- godown → purchases connect -------------------------------------------
  // suppliers + lastRates come from the purchases side; supPick is the
  // operator's per-row override for THIS order. Resolution order per row:
  // explicit pick → pinned preferred_supplier_id → last-purchase supplier →
  // '' (unassigned). Sending saves the pick back as the pin, so the mapping
  // teaches itself with every order.
  const [suppliers, setSuppliers] = useState([])
  const [lastRates, setLastRates] = useState({})
  const [supPick, setSupPick] = useState({})   // id -> supplier_id | ''
  const [roundCase, setRoundCase] = useState(false)
  const [sent, setSent] = useState(false)

  // Seed defaults when the modal (re)opens or the list changes.
  React.useEffect(() => {
    if (!isOpen) return
    const n = {}, p = {}, c = {}
    for (const i of rows) {
      n[i.id] = calcNeed(i)
      c[i.id] = godown ? calcNeed(i) > 0 : true
      if (godown) p[i.id] = i.store_par ?? ''
    }
    setNeeds(n); setParDrafts(p); setChecked(c); setSupPick({}); setSent(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, rows])

  React.useEffect(() => {
    if (!isOpen || !godown) return
    Promise.all([window.api.purchases.getSuppliers(), window.api.purchases.lastRates()])
      .then(([s, lr]) => { setSuppliers(Array.isArray(s) ? s : []); setLastRates(lr || {}) })
      .catch(() => {})
  }, [isOpen, godown])

  const need = i => needs[i.id] ?? calcNeed(i)
  const csOf = i => Number(i.case_size) || Number(i.conversion_qty) || 0
  // Buyers think in cases — the toggle rounds every need up to a whole case.
  const effNeed = i => {
    const n = Number(need(i)) || 0
    return godown && roundCase && csOf(i) > 0 && n > 0 ? Math.ceil(n / csOf(i)) * csOf(i) : n
  }
  const rateOf = i => Number(lastRates[i.id]?.rate) || 0
  const supOf = i => {
    if (supPick[i.id] !== undefined) return supPick[i.id]
    if (i.preferred_supplier_id) return i.preferred_supplier_id
    return lastRates[i.id]?.supplier_id || ''
  }
  const supName = sid => {
    if (!sid) return '— unassigned —'
    return suppliers.find(s => Number(s.id) === Number(sid))?.name || `Supplier #${sid}`
  }

  const sel = rows.filter(i => checked[i.id] && effNeed(i) > 0)
  const totalNeed = sel.reduce((s, i) => s + effNeed(i), 0)
  const totalValue = sel.reduce((s, i) => s + effNeed(i) * rateOf(i), 0)
  const dirtyPars = godown ? rows.filter(i => parDrafts[i.id] !== undefined && String(parDrafts[i.id]) !== String(i.store_par ?? '')) : []
  const allChecked = sel.length === rows.filter(i => Number(need(i)) > 0).length && sel.length > 0

  // ---- export doc ----------------------------------------------------------
  const buildDoc = () => reportDoc({
    title: godown ? 'Godown Purchase List' : 'Counter Load List',
    subtitle: godown ? 'Order to reach godown par — bottles and cases' : 'Bottles to load the counter to par',
    meta: [
      ['Date', format(new Date(), 'dd MMM yyyy hh:mm a')],
      [godown ? 'Items to order' : 'Items to pull', sel.length],
      ['Total bottles', totalNeed],
    ],
    head: godown
      ? [{ label: 'Supplier' }, { label: 'Brand' }, { label: 'Size' }, { label: 'Store Par', right: true }, { label: 'In Godown', right: true }, { label: 'Need (btl)', right: true }, { label: 'Cases', right: true }, { label: 'Rate ₹', right: true }, { label: 'Amount ₹', right: true }]
      : [{ label: 'Brand' }, { label: 'Size' }, { label: 'Par', right: true }, { label: 'On Counter', right: true }, { label: 'Need (btl)', right: true }],
    rows: (godown
      ? sel.slice().sort((a, b) => supName(supOf(a)).localeCompare(supName(supOf(b))))
      : sel).map(i => godown
      ? [supName(supOf(i)), dn(i), `${i.bottle_size_ml || ''}ml`, parOf(i) || '—', stockOf(i), effNeed(i), csOf(i) > 0 ? `${Math.ceil(effNeed(i) / csOf(i))} cs` : '—', rateOf(i) || '—', effNeed(i) * rateOf(i) || '—']
      : [dn(i), `${i.bottle_size_ml || ''}ml`, parOf(i), stockOf(i), need(i)]),
    foot: godown
      ? [['Total', '', '', '', '', totalNeed, '', '', Math.round(totalValue)]]
      : [['Total', '', '', '', totalNeed]],
  })

  const doExport = async kind => {
    if (!sel.length) { toast.error('Nothing selected — tick rows with a need > 0'); return }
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
  const savePars = async () => {
    setBusy('save')
    try {
      let ok = 0
      for (const i of dirtyPars) {
        const r = await window.api.inventory.update(i.id, { store_par: parDrafts[i.id] === '' ? null : Number(parDrafts[i.id]) })
        if (r?.success) ok++; else { toast.error(r?.error || `Save failed on ${dn(i)}`); break }
      }
      if (ok) { toast.success(`${ok} godown par${ok !== 1 ? 's' : ''} saved`); onChanged?.() }
    } catch (e) { toast.error(e.message) } finally { setBusy(null) }
  }

  const issueAll = async () => {
    setBusy('issue')
    try {
      const r = await window.api.inventory.issueAllToPar(user?.id)
      if (!r?.success) { toast.error(r?.error || 'Issue failed'); return }
      const n = Array.isArray(r.issued) ? r.issued.length : 0
      const sk = Array.isArray(r.skipped) ? r.skipped.length : 0
      toast.success(`Issued to par — ${n} item${n === 1 ? '' : 's'}${sk ? ` · ${sk} skipped (store empty)` : ''}`)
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
    if (!sel.length) { toast.error('Nothing selected — tick rows with a need > 0'); return }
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
      for (const [sid, group] of groups) {
        const lines = group.map(i => ({
          inventory_item_id: i.id,
          item_name: dn(i),
          quantity: effNeed(i),
          unit: 'btl',
          rate: rateOf(i),
          tax_percent: 0,
          total_amount: effNeed(i) * rateOf(i),
          qty_cases: csOf(i) > 0 ? Math.ceil(effNeed(i) / csOf(i)) : null,
          case_size: csOf(i) || null,
          mrp: i.mrp ?? null,
        }))
        const r = await window.api.purchases.create({
          supplier_id: sid,
          invoice_number: '', tp_number: '', tp_date: '',
          invoice_date: today,
          items: lines,
          notes: `Godown indent ${tag}`,
          created_by: user?.id,
        })
        if (!r?.success) throw new Error(r?.error || 'Draft create failed')
        created++
      }
      // Learn the picks — a chosen supplier becomes the item's pinned vendor.
      for (const i of sel) {
        const sid = Number(supOf(i)) || null
        if (sid && sid !== Number(i.preferred_supplier_id || 0)) {
          await window.api.inventory.update(i.id, { preferred_supplier_id: sid }).catch(() => {})
        }
      }
      toast.success(`${created} draft purchase${created === 1 ? '' : 's'} created — review & confirm in Purchase History`)
      setSent(true)
      onChanged?.()
      navigate('/purchase-history')
    } catch (e) { toast.error(e.message) } finally { setBusy(null) }
  }

  const headCell = 'text-left px-3 py-2 text-[10px] font-extrabold text-gray-500 uppercase tracking-wider sticky top-0 bg-gray-50 z-10'

  return (
    <Modal isOpen={isOpen} onClose={onClose} size="3xl"
      title={godown ? 'Load Godown — purchase list' : 'Load Counter — morning pull list'}
      footer={<>
        <div className="flex items-center gap-2 mr-auto text-xs text-gray-500 font-semibold">
          {sel.length} selected · <span className="text-amber-700 font-extrabold">{totalNeed} btl</span>
          {godown && totalValue > 0 && <span>· est {currency}{Math.round(totalValue).toLocaleString('en-IN')}</span>}
        </div>
        {godown && (
          <label className="flex items-center gap-1.5 text-[11px] font-bold text-gray-500 cursor-pointer select-none" title="Round every need up to whole cases">
            <input type="checkbox" checked={roundCase} onChange={e => setRoundCase(e.target.checked)} className="w-3.5 h-3.5 accent-amber-500" />
            Whole cases
          </label>
        )}
        {godown && dirtyPars.length > 0 && (
          <Button size="sm" icon={Save} loading={busy === 'save'} onClick={savePars}>Save Par ({dirtyPars.length})</Button>
        )}
        {godown && sel.length > 0 && !sent && (
          <Button variant="blue" size="sm" icon={Send} loading={busy === 'send'} onClick={sendToPurchases}
            title="Create one draft purchase per supplier from the ticked rows — review & confirm in Purchase History">Send to Purchases</Button>
        )}
        {godown && sent && (
          <span className="text-[11px] font-extrabold text-emerald-600">Drafts sent ✓</span>
        )}
        {!godown && sel.length > 0 && (
          <Button size="sm" icon={ArrowUp} loading={busy === 'issue'} onClick={issueAll}
            title="Top every below-par brand up to its counter par — whole bottles from store">Issue to par</Button>
        )}
        <Button variant="secondary" size="sm" icon={Printer} loading={busy === 'thermal'} onClick={() => doExport('thermal')}>80mm</Button>
        <Button variant="secondary" size="sm" icon={Printer} loading={busy === 'print'} onClick={() => doExport('print')}>Print</Button>
        <Button size="sm" icon={FileText} loading={busy === 'pdf'} onClick={() => doExport('pdf')}>PDF (A4)</Button>
      </>}>
      {rows.length === 0 ? (
        <div className="py-10 text-center text-sm font-semibold text-gray-500">
          {godown ? 'No liquor items found.' : 'Counter is at par — nothing missing today.'}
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
        <div className="border border-gray-200 rounded-xl overflow-hidden max-h-[52vh] overflow-y-auto">
          <table className="w-full">
            <thead><tr className="bg-gray-50 border-b border-gray-200">
              <th className={`${headCell} w-8`}></th>
              <th className={headCell}>Brand</th>
              {godown && <th className={`${headCell} w-32`}>Supplier</th>}
              <th className={`${headCell} w-16`}>Size</th>
              <th className={`${headCell} w-20 text-center`}>{godown ? 'Store Par' : 'Par'}</th>
              <th className={`${headCell} w-20 text-center`}>{godown ? 'In Godown' : 'On Counter'}</th>
              <th className={`${headCell} w-24 text-center`}>Need</th>
              {godown && <th className={`${headCell} w-16 text-center`}>Cases</th>}
              {godown && <th className={`${headCell} w-14 text-center`}>Last ₹</th>}
              {godown && <th className={`${headCell} w-16 text-center`}>Est ₹</th>}
            </tr></thead>
            <tbody className="divide-y divide-gray-100">
              {rows.map(i => {
                const n = Number(need(i))
                const short = n > 0
                const cs = Number(i.case_size) || Number(i.conversion_qty) || 0
                return (
                  <tr key={i.id} className={`${checked[i.id] && short ? 'bg-amber-50/40' : ''} hover:bg-gray-50`}>
                    <td className="px-3 py-2 text-center">
                      <input type="checkbox" checked={!!checked[i.id]} onChange={e => setChecked(c => ({ ...c, [i.id]: e.target.checked }))}
                        className="w-4 h-4 accent-amber-500" />
                    </td>
                    <td className="px-3 py-2">
                      <div className="text-[13px] font-bold text-gray-900 leading-tight">{dn(i)}</div>
                      <div className="text-[10px] text-gray-400">{i.category}</div>
                    </td>
                    {godown && (
                      <td className="px-3 py-2">
                        <select value={supOf(i) || ''}
                          onChange={e => setSupPick(s => ({ ...s, [i.id]: e.target.value === '' ? '' : Number(e.target.value) }))}
                          className={`w-full text-[11px] font-bold border rounded-md py-1 px-1 outline-none focus:border-amber-500 ${supOf(i) ? 'text-gray-700 border-gray-300' : 'text-gray-400 border-dashed border-gray-300'}`}
                          title={i.preferred_supplier_id ? 'Pinned supplier — pick another to override for this order' : 'Pick the vendor for this order — remembered after Send'}>
                          <option value="">— assign —</option>
                          {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                        </select>
                      </td>
                    )}
                    <td className="px-3 py-2 text-xs text-gray-500">{i.bottle_size_ml ? `${i.bottle_size_ml}ml` : '—'}</td>
                    <td className="px-3 py-2 text-center">
                      {godown ? (
                        <input type="number" min="0" step="1" value={parDrafts[i.id] ?? (i.store_par ?? '')}
                          onChange={e => setParDrafts(p => ({ ...p, [i.id]: e.target.value }))}
                          className="w-16 text-center text-[13px] font-bold border border-gray-300 rounded-md py-1 focus:border-amber-500 outline-none" />
                      ) : (
                        <span className="text-[13px] font-bold text-gray-700">{parOf(i)}</span>
                      )}
                    </td>
                    <td className={`px-3 py-2 text-center text-[13px] font-bold ${stockOf(i) <= 0 ? 'text-red-600' : 'text-gray-700'}`}>{stockOf(i)}</td>
                    <td className="px-3 py-2 text-center">
                      <input type="number" min="0" step="1" value={need(i)}
                        onChange={e => setNeeds(s => ({ ...s, [i.id]: e.target.value === '' ? '' : Number(e.target.value) }))}
                        className={`w-20 text-center text-[13px] font-extrabold rounded-md py-1 border outline-none focus:border-amber-500 ${short ? 'text-amber-700 border-amber-300 bg-amber-50' : 'text-gray-500 border-gray-200'}`} />
                    </td>
                    {godown && (
                      <td className="px-3 py-2 text-center text-[12px] font-bold text-gray-600">
                        {cs > 0 && effNeed(i) > 0 ? `${Math.ceil(effNeed(i) / cs)} cs` : '—'}
                      </td>
                    )}
                    {godown && (
                      <td className="px-3 py-2 text-center text-[12px] text-gray-500">{rateOf(i) ? `₹${rateOf(i)}` : '—'}</td>
                    )}
                    {godown && (
                      <td className={`px-3 py-2 text-center text-[12px] font-bold ${effNeed(i) * rateOf(i) > 0 ? 'text-gray-800' : 'text-gray-300'}`}>
                        {effNeed(i) * rateOf(i) > 0 ? `₹${Math.round(effNeed(i) * rateOf(i)).toLocaleString('en-IN')}` : '—'}
                      </td>
                    )}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {godown && (
          <div className="mt-2 text-[11px] text-gray-400">
            Store Par = bottles to keep in the godown. Need = par − godown stock (editable). Supplier defaults to the pinned vendor, else who you last bought from — pick and it sticks after Send. Send to Purchases creates one draft per supplier; verify & confirm there to post stock in.
          </div>
        )}
      </>)}
    </Modal>
  )
}
