import React, { useMemo, useState } from 'react'
import { Printer, FileText, ArrowUp, Save } from 'lucide-react'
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

  // Seed defaults when the modal (re)opens or the list changes.
  React.useEffect(() => {
    if (!isOpen) return
    const n = {}, p = {}, c = {}
    for (const i of rows) {
      n[i.id] = calcNeed(i)
      c[i.id] = godown ? calcNeed(i) > 0 : true
      if (godown) p[i.id] = i.store_par ?? ''
    }
    setNeeds(n); setParDrafts(p); setChecked(c)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, rows])

  const need = i => needs[i.id] ?? calcNeed(i)
  const sel = rows.filter(i => checked[i.id] && Number(need(i)) > 0)
  const totalNeed = sel.reduce((s, i) => s + Number(need(i)), 0)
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
      ? [{ label: 'Brand' }, { label: 'Size' }, { label: 'Store Par', right: true }, { label: 'In Godown', right: true }, { label: 'Need (btl)', right: true }, { label: 'Cases', right: true }]
      : [{ label: 'Brand' }, { label: 'Size' }, { label: 'Par', right: true }, { label: 'On Counter', right: true }, { label: 'Need (btl)', right: true }],
    rows: sel.map(i => godown
      ? [dn(i), `${i.bottle_size_ml || ''}ml`, parOf(i) || '—', stockOf(i), need(i), (Number(i.case_size) || Number(i.conversion_qty)) > 0 ? Math.ceil(Number(need(i)) / (Number(i.case_size) || Number(i.conversion_qty))) : '—']
      : [dn(i), `${i.bottle_size_ml || ''}ml`, parOf(i), stockOf(i), need(i)]),
    foot: godown
      ? [['Total', '', '', '', totalNeed, '']]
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

  const headCell = 'text-left px-3 py-2 text-[10px] font-extrabold text-gray-500 uppercase tracking-wider sticky top-0 bg-gray-50 z-10'

  return (
    <Modal isOpen={isOpen} onClose={onClose} size="3xl"
      title={godown ? 'Load Godown — purchase list' : 'Load Counter — morning pull list'}
      footer={<>
        <div className="flex items-center gap-2 mr-auto text-xs text-gray-500 font-semibold">
          {sel.length} selected · <span className="text-amber-700 font-extrabold">{totalNeed} btl</span>
        </div>
        {godown && dirtyPars.length > 0 && (
          <Button size="sm" icon={Save} loading={busy === 'save'} onClick={savePars}>Save Par ({dirtyPars.length})</Button>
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
              <th className={`${headCell} w-16`}>Size</th>
              <th className={`${headCell} w-20 text-center`}>{godown ? 'Store Par' : 'Par'}</th>
              <th className={`${headCell} w-20 text-center`}>{godown ? 'In Godown' : 'On Counter'}</th>
              <th className={`${headCell} w-24 text-center`}>Need</th>
              {godown && <th className={`${headCell} w-16 text-center`}>Cases</th>}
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
                        {cs > 0 && n > 0 ? `${Math.ceil(n / cs)} cs` : '—'}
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
            Store Par = bottles to keep in the godown. Need = par − godown stock (editable). Cases uses each item's case size. Only ticked rows print.
          </div>
        )}
      </>)}
    </Modal>
  )
}
