import React, { useMemo, useState, useEffect } from 'react'
import { Plus, CheckCircle, AlertTriangle, Loader } from 'lucide-react'
import { Modal } from '../Modal'
import { Button } from '../shared/Button'
import { Input, Select } from '../shared/Input'
import { useToast } from '../Toast'

// Brand composer — one shot creation of a liquor brand's full menu card.
// Brand name → source bottles (inventory SKUs) → peg sizes per bottle with
// auto prices (menu:calculatePrice on cost+commission) → sealed-bottle rows.
// Writes through the existing menu:addItem IPC — no new backend.

const PEG_SIZES = [30, 60, 90, 120] // Indian peg ladder: small / regular / large / patiala

const clean = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/\(?\d+(?:\.\d+)?\s*ml\)?/g, ' ')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

export function BrandComposer({ isOpen, onClose, categories = [], liquorInv = [], menuItems = [], onDone }) {
  const toast = useToast()
  const barCats = categories.filter(c => c.item_type === 'bar')

  const [brandName, setBrandName] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [bottles, setBottles] = useState([])   // [{id,name,sizeMl,on,pegs:{ml:price},sellSealed,sealedPrice}]
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!isOpen) return
    setBrandName('')
    setCategoryId(barCats[0]?.id ? String(barCats[0].id) : '')
    setBottles([])
    setSaving(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen])

  // Auto-derive bottle rows whenever the brand name changes. Match =
  // cleaned brand name is a prefix/contained in the cleaned bottle name.
  useEffect(() => {
    const key = clean(brandName)
    if (!key) { setBottles([]); return }
    const matched = liquorInv
      .filter(i => {
        const bn = clean(i.name)
        return bn.includes(key) || key.includes(bn) || bn.split(' ').includes(key.split(' ')[0])
      })
      .sort((a, b) => (Number(a.bottle_size_ml) || 0) - (Number(b.bottle_size_ml) || 0))
    setBottles(prev => matched.map(inv => {
      const keep = prev.find(p => p.id === inv.id)
      if (keep) return keep
      // Pegs this bottle already feeds — mark so we don't recreate them.
      const existing = {}
      menuItems
        .filter(m => m.inventory_item_id === inv.id && m.peg_size_ml)
        .forEach(m => { existing[Number(m.peg_size_ml)] = { exists: true, price: m.price } })
      return {
        id: inv.id,
        name: inv.display_name || inv.name,
        sizeMl: Number(inv.bottle_size_ml) || 0,
        on: true,
        pegs: existing,
        sellSealed: menuItems.some(m => m.inventory_item_id === inv.id && !m.peg_size_ml)
          ? 'exists'
          : Number(inv.bottle_size_ml) > 250, // quarters rarely sold sealed to drink
        sealedPrice: inv.mrp ? String(inv.mrp) : '',
      }
    }))
  }, [brandName, liquorInv, menuItems])

  const togglePeg = async (bid, ml) => {
    const b = bottles.find(x => x.id === bid)
    if (!b || b.pegs[ml]?.exists) return
    const on = !b.pegs[ml]
    setBottles(prev => prev.map(x => x.id === bid
      ? { ...x, pegs: { ...x.pegs, [ml]: on ? { price: '' } : undefined } }
      : x))
    if (on) {
      const r = await window.api.menu.calculatePrice({ inventory_item_id: bid, peg_size_ml: ml })
      if (r?.success && r.price > 0) {
        setBottles(prev => prev.map(x => x.id === bid
          ? { ...x, pegs: { ...x.pegs, [ml]: { ...x.pegs[ml], price: String(Math.round(r.price)) } } }
          : x))
      }
    }
  }

  const setPegPrice = (bid, ml, price) =>
    setBottles(prev => prev.map(x => x.id === bid
      ? { ...x, pegs: { ...x.pegs, [ml]: { ...x.pegs[ml], price } } }
      : x))

  const patchBottle = (bid, patch) =>
    setBottles(prev => prev.map(x => x.id === bid ? { ...x, ...patch } : x))

  // Final creation plan — pegs first, sealed rows after.
  const plan = useMemo(() => {
    const out = []
    for (const b of bottles) {
      if (!b.on) continue
      for (const [ml, cfg] of Object.entries(b.pegs)) {
        if (!cfg || cfg.exists) continue
        const price = parseFloat(cfg.price)
        if (!Number.isFinite(price) || price <= 0) continue
        out.push({
          name: `${brandName.trim()} ${ml}ml`,
          price, inventory_item_id: b.id, peg_size_ml: Number(ml),
        })
      }
      if (b.sellSealed === true) {
        const price = parseFloat(b.sealedPrice)
        if (Number.isFinite(price) && price > 0) {
          out.push({
            name: b.name, price,
            inventory_item_id: b.id, peg_size_ml: null,
          })
        }
      }
    }
    return out
  }, [bottles, brandName])

  const missingPrice = bottles.some(b => b.on && Object.values(b.pegs).some(c => c && !c.exists && !(parseFloat(c.price) > 0)))

  const handleCreate = async () => {
    if (!brandName.trim()) { toast.error('Brand name required'); return }
    if (!plan.length) { toast.error('Nothing to create — pick peg sizes or sealed bottles'); return }
    setSaving(true)
    let ok = 0
    const errs = []
    for (const row of plan) {
      const r = await window.api.menu.addItem({
        category_id: categoryId ? Number(categoryId) : null,
        name: row.name,
        price: row.price,
        is_available: 1,
        inventory_item_id: row.inventory_item_id,
        peg_size_ml: row.peg_size_ml,
      })
      if (r?.success) ok++
      else errs.push(`${row.name}: ${r?.error || 'failed'}`)
    }
    setSaving(false)
    if (errs.length) toast.error(`${ok} created, ${errs.length} failed`)
    else toast.success(`${ok} menu item${ok !== 1 ? 's' : ''} created`)
    onDone?.()
    if (!errs.length) onClose()
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="New Liquor Brand"
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button icon={CheckCircle} onClick={handleCreate} disabled={saving || !plan.length || !brandName.trim()}>
            {saving ? 'Creating…' : `Create ${plan.length} item${plan.length !== 1 ? 's' : ''}`}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Input label="Brand name *" placeholder="e.g. Royal Stag" value={brandName}
            onChange={e => setBrandName(e.target.value)} autoFocus />
          <Select label="Category" value={categoryId} onChange={e => setCategoryId(e.target.value)}>
            {barCats.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </div>

        {!brandName.trim() ? (
          <p className="text-xs text-gray-500 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2">
            Type the brand — matching stock bottles appear below. Pegs pour fractionally
            from the bottle you tick; sealed rows sell the whole unit.
          </p>
        ) : bottles.length === 0 ? (
          <div className="flex items-start gap-2 px-3 py-2 bg-amber-50 border border-amber-200 rounded-lg text-[11px] text-amber-800">
            <AlertTriangle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
            No inventory bottle matches "{brandName.trim()}" — add it in Bar Stock first, then come back.
          </div>
        ) : (
          <div className="border border-gray-200 rounded-lg divide-y divide-gray-100 max-h-[380px] overflow-y-auto">
            {bottles.map(b => (
              <div key={b.id} className={`px-3 py-2.5 ${b.on ? '' : 'opacity-45'}`}>
                <div className="flex items-center gap-2">
                  <input type="checkbox" checked={b.on} onChange={e => patchBottle(b.id, { on: e.target.checked })}
                    className="w-3.5 h-3.5 accent-amber-500" />
                  <span className="text-xs font-bold text-gray-900">{b.name}</span>
                  <span className="text-[11px] font-bold text-gray-400">{b.sizeMl ? `${b.sizeMl}ml` : ''}</span>
                  {b.sellSealed !== 'exists' && (
                    <label className="ml-auto flex items-center gap-1.5 text-[11px] font-bold text-gray-500 cursor-pointer">
                      <input type="checkbox" checked={b.sellSealed === true}
                        onChange={e => patchBottle(b.id, { sellSealed: e.target.checked })}
                        className="w-3 h-3 accent-amber-500" />
                      sealed bottle
                      {b.sellSealed === true && (
                        <input type="number" min="0" value={b.sealedPrice}
                          onChange={e => patchBottle(b.id, { sealedPrice: e.target.value })}
                          className="w-16 px-1.5 py-0.5 text-right text-[11px] border border-gray-200 rounded outline-none focus:border-amber-500"
                          placeholder="₹" />
                      )}
                    </label>
                  )}
                  {b.sellSealed === 'exists' && <span className="ml-auto text-[11px] font-bold text-emerald-600">sealed ✓</span>}
                </div>
                {b.on && (
                  <div className="flex flex-wrap items-center gap-1.5 mt-2 ml-5">
                    {PEG_SIZES.map(ml => {
                      const cfg = b.pegs[ml]
                      const exists = cfg?.exists
                      return (
                        <div key={ml} className="flex items-center gap-1">
                          <button type="button" disabled={exists} onClick={() => togglePeg(b.id, ml)}
                            className={`px-2 py-1 text-[11px] font-extrabold rounded-lg border transition-colors ${
                              exists ? 'bg-emerald-50 text-emerald-600 border-emerald-200 cursor-default'
                              : cfg ? 'bg-amber-500 text-white border-amber-500'
                              : 'bg-white text-gray-500 border-gray-200 hover:border-amber-300'}`}>
                            {ml}ml{exists ? ' ✓' : ''}
                          </button>
                          {cfg && !exists && (
                            <input type="number" min="0" value={cfg.price}
                              onChange={e => setPegPrice(b.id, ml, e.target.value)}
                              className="w-16 px-1.5 py-1 text-right text-[11px] font-bold border border-gray-200 rounded outline-none focus:border-amber-500"
                              placeholder="₹" />
                          )}
                        </div>
                      )
                    })}
                    {/* custom peg size */}
                    <input type="number" min="1" placeholder="custom ml"
                      className="w-20 px-1.5 py-1 text-[11px] border border-dashed border-gray-300 rounded outline-none focus:border-amber-500"
                      onKeyDown={e => {
                        if (e.key !== 'Enter') return
                        const ml = parseInt(e.target.value, 10)
                        if (ml > 0 && !b.pegs[ml]) togglePeg(b.id, ml)
                        e.target.value = ''
                      }} />
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {missingPrice && (
          <div className="flex items-start gap-2 px-3 py-2 bg-amber-50 border border-amber-200 rounded-lg text-[11px] text-amber-800">
            <AlertTriangle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
            Some ticked pegs have no price — price-less rows are skipped.
          </div>
        )}

        {plan.length > 0 && (
          <div className="bg-gray-50 border border-gray-200 rounded-lg px-3 py-2 text-[11px] text-gray-600 max-h-24 overflow-y-auto">
            <span className="font-bold text-gray-800">Will create: </span>
            {plan.map(p => p.name).join(' · ')}
          </div>
        )}
      </div>
    </Modal>
  )
}
