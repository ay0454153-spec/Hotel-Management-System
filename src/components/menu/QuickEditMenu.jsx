import React, { useState, useEffect, useRef } from 'react'
import { Zap, Wine } from 'lucide-react'
import { Modal } from '../Modal'
import { Button } from '../shared/Button'
import { Input, Select } from '../shared/Input'
import { useToast } from '../Toast'
import { useSettingsStore } from '../../store/settingsStore'

// Fast edit surface for one menu row — the fields an operator touches daily,
// without opening the full editor. Batches every change into one save:
//   menu:updateItem   → name, category, price, available, codes, link
//   menu:setTier      → MRP (mirrors to inventory_items.mrp)
//   inventory:update  → display_name (short name on the SKU)
//   inventory:adjust  → TP / NTP stock adds (real movements; TP carries tp_no)
// [tier, formField, input label] — every floor in settings.area_price_map
// gets an editable rate here; blank charges the row's base price in that area.
const AREA_FIELDS = [
  ['ac', 'ac_price', 'AC ₹'],
  ['restaurant', 'restaurant_price', 'Restaurant ₹'],
  ['lobby', 'lobby_price', 'Lobby ₹'],
  ['counter', 'counter_price', 'Counter ₹'],
  ['hut', 'hut_price', 'Hut ₹'],
  ['parcel', 'parcel_price', 'Parcel ₹'],
]

export function QuickEditMenu({ item, categories, inventoryItems, onClose, onSaved }) {
  const toast = useToast()
  const hideNonTp = useSettingsStore(s => s.getSetting('hide_non_tp')) === 'true'

  const linked = item?.inventory_item_id
    ? (inventoryItems || []).find(i => Number(i.id) === Number(item.inventory_item_id))
    : null
  const isShell = !!linked?.is_parent_brand
  // MRP tier lives on the sealed row — pegs don't carry it.
  const showMrp = !item?.peg_size_ml

  const catType = { }
  ;(categories || []).forEach(c => { catType[c.id] = c.item_type })
  const isBar = !!item?.is_liquor || catType[item?.category_id] === 'bar'
  const catOptions = (categories || []).filter(c => c.item_type === (isBar ? 'bar' : 'kitchen'))

  const [f, setF] = useState(() => ({
    name: item?.name || '',
    category_id: item?.category_id ? String(item.category_id) : '',
    price: item?.price != null ? String(item.price) : '',
    is_available: !!item?.is_available,
    barcode: item?.barcode || '',
    short_code: item?.short_code || '',
    display_name: linked?.display_name || '',
    mrp: '',
    ac_price: '', restaurant_price: '', lobby_price: '', counter_price: '', hut_price: '', parcel_price: '',
    tpAdd: '', tpNo: '', ntpAdd: '',
  }))
  const [origMrp, setOrigMrp] = useState('')
  const [origArea, setOrigArea] = useState(Object.fromEntries(AREA_FIELDS.map(([, k]) => [k, ''])))
  const [pool, setPool] = useState(null)
  const [saving, setSaving] = useState(false)
  const busyRef = useRef(false)

  // Load the MRP tier + TP/NTP pool for the linked SKU once on open.
  useEffect(() => {
    if (!item) return
    window.api.menu.getTiers(item.id).then(t => {
      const mrp = t && t.mrp != null ? String(t.mrp) : ''
      const str = v => (v != null && v !== '') ? String(v) : ''
      const area = Object.fromEntries(AREA_FIELDS.map(([tier, k]) => [k, str(t?.[tier])]))
      setOrigMrp(mrp)
      setOrigArea(area)
      setF(prev => ({ ...prev, mrp, ...area }))
    }).catch(() => {})
    if (linked && window.api.inventory.getStockPools) {
      window.api.inventory.getStockPools()
        .then(list => setPool((Array.isArray(list) ? list : []).find(p => Number(p.inventory_item_id) === Number(linked.id)) || null))
        .catch(() => {})
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item?.id])

  const save = async () => {
    if (busyRef.current) return
    if (!f.name.trim()) { toast.error('Name is required'); return }
    if (f.price === '' || isNaN(parseFloat(f.price)) || parseFloat(f.price) < 0) { toast.error('Enter a valid price'); return }
    busyRef.current = true
    setSaving(true)
    try {
      const calls = []
      calls.push(window.api.menu.updateItem(item.id, {
        category_id: f.category_id ? parseInt(f.category_id) : null,
        name: f.name.trim(),
        description: item.description || '',
        price: parseFloat(f.price),
        is_available: f.is_available,
        inventory_item_id: item.inventory_item_id || null,
        peg_size_ml: item.peg_size_ml || null,
        barcode: f.barcode.trim() || null,
        short_code: f.short_code.trim() || null,
      }))
      if (showMrp && f.mrp !== origMrp) {
        calls.push(window.api.menu.setTier(item.id, 'mrp', f.mrp === '' ? null : parseFloat(f.mrp)))
      }
      // Area rates — all 6 floor tiers, same keys the Bar Stock ladder
      // writes; a changed-to-blank cell clears that tier.
      for (const [tier, k] of AREA_FIELDS) {
        if (f[k] !== origArea[k]) {
          calls.push(window.api.menu.setTier(item.id, tier, f[k] === '' ? null : parseFloat(f[k])))
        }
      }
      if (linked && f.display_name !== (linked.display_name || '')) {
        // Send ONLY the changed field — update() preserves every omitted
        // column. Spreading the stale `linked` row could write back a
        // current_stock snapshot older than intervening pour deductions.
        calls.push(window.api.inventory.update(linked.id, { display_name: f.display_name }))
      }
      const tpQty = parseFloat(f.tpAdd) || 0
      const ntpQty = hideNonTp ? 0 : (parseFloat(f.ntpAdd) || 0)
      if (linked && !isShell && tpQty > 0) {
        const tpNo = f.tpNo.trim()
        calls.push(window.api.inventory.adjust({
          inventory_item_id: linked.id, movement_type: 'in', quantity: tpQty,
          reference_type: 'purchase', reason: 'manual_tp_in', tp_no: tpNo || undefined,
          notes: `Quick add (TP)${tpNo ? ` · TP ${tpNo}` : ''}`,
        }))
      }
      if (linked && !isShell && ntpQty > 0) {
        calls.push(window.api.inventory.adjust({
          inventory_item_id: linked.id, movement_type: 'in', quantity: ntpQty,
          reason: 'manual_ntp_in', notes: 'Quick add (direct)',
        }))
      }
      const results = await Promise.all(calls)
      const bad = results.find(r => r && r.success === false)
      if (bad) { toast.error(bad.error || 'Save failed'); return }
      toast.success(`${f.name.trim()} updated`)
      onSaved()
    } finally {
      busyRef.current = false
      setSaving(false)
    }
  }

  const tpNow = Number(pool?.tp) || 0
  const ntpNow = Number(pool?.non_tp) || 0

  return (
    <Modal isOpen={!!item} onClose={onClose} title={<span className="inline-flex items-center gap-2"><Zap className="w-4 h-4 text-amber-500" />Quick Edit</span>} size="lg" onEnter={save}
      footer={<>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button onClick={save} loading={saving}>Save</Button>
      </>}
    >
      <div className="grid grid-cols-2 gap-3">
        <div className="col-span-2"><Input label="Name" value={f.name} onChange={e => setF(p => ({ ...p, name: e.target.value }))} /></div>

        <Input label="Price ₹" type="number" min="0" step="0.01" value={f.price} onChange={e => setF(p => ({ ...p, price: e.target.value }))} />
        {showMrp
          ? <Input label="MRP ₹" type="number" min="0" step="0.01" placeholder="—" value={f.mrp} onChange={e => setF(p => ({ ...p, mrp: e.target.value }))} />
          : <span />}
        <Select label="Category" value={f.category_id} onChange={e => setF(p => ({ ...p, category_id: e.target.value }))}>
          <option value="">— None —</option>
          {catOptions.map(c => <option key={c.id} value={c.id}>{c.icon ? `${c.icon} ` : ''}{c.name}</option>)}
        </Select>
        <Input label="Short code" placeholder="e.g. RS750" value={f.short_code} onChange={e => setF(p => ({ ...p, short_code: e.target.value }))} />
        <Input label="Barcode" placeholder="scan / type" value={f.barcode} onChange={e => setF(p => ({ ...p, barcode: e.target.value }))} />

        <div className="col-span-2">
          <span className="block text-[11px] font-black uppercase tracking-wider text-sky-600 mb-1">Area rates — blank charges base price</span>
          <div className="grid grid-cols-3 gap-2">
            {AREA_FIELDS.map(([tier, k, label]) => (
              <Input key={tier} label={label} type="number" min="0" step="0.01" placeholder="—" value={f[k]} onChange={e => setF(p => ({ ...p, [k]: e.target.value }))} />
            ))}
          </div>
        </div>
        {linked && (
          <div className="col-span-2">
            <Input label="POS name — short label on Bar Stock & POS (blank = excise name)" placeholder="leave blank to use the excise name" value={f.display_name} onChange={e => setF(p => ({ ...p, display_name: e.target.value }))} />
          </div>
        )}

        <label className="col-span-2 flex items-center gap-2.5 cursor-pointer p-2.5 bg-gray-50 rounded-xl border border-gray-200 hover:border-amber-200 transition-colors">
          <input type="checkbox" checked={f.is_available} onChange={e => setF(p => ({ ...p, is_available: e.target.checked }))} className="w-4 h-4 accent-amber-500" />
          <span className="text-sm font-semibold text-gray-700">Available on menu</span>
        </label>

        {linked && !isShell && (
          <div className="col-span-2 bg-indigo-50/60 border border-indigo-100 rounded-xl p-3">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-indigo-700 inline-flex items-center gap-1.5"><Wine className="w-3.5 h-3.5" />{(linked.display_name || '').trim() || linked.name}</span>
              <span className="text-[11px] font-bold text-gray-500 tabular-nums">
                {Number(linked.current_stock).toFixed(2)} btl{!hideNonTp && ` · TP ${tpNow.toFixed(2)} · NTP ${ntpNow.toFixed(2)}`}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <Input label="Add TP btl" type="number" min="0" step="0.01" placeholder="0" value={f.tpAdd} onChange={e => setF(p => ({ ...p, tpAdd: e.target.value }))} />
              <Input label="TP no — optional" placeholder="TP ref" value={f.tpNo} onChange={e => setF(p => ({ ...p, tpNo: e.target.value }))} />
              {!hideNonTp
                ? <Input label="Add NTP btl" type="number" min="0" step="0.01" placeholder="0" value={f.ntpAdd} onChange={e => setF(p => ({ ...p, ntpAdd: e.target.value }))} />
                : <span />}
            </div>
            <p className="text-[11px] text-gray-400 font-semibold mt-1.5">Adds land in store stock as real movements — TP with a no also files a purchase record.</p>
          </div>
        )}
        {linked && isShell && (
          <p className="col-span-2 text-[11px] font-semibold text-violet-600 -mt-1">Brand shell — stock lives on its sub-brands; adjust those from Bar Stock.</p>
        )}
      </div>
    </Modal>
  )
}
