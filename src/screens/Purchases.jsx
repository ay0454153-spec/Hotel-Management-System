import React, { useState, useEffect, useCallback } from 'react'
import { ShoppingCart, Plus, Trash2, CheckCircle, Eye, Upload } from 'lucide-react'
import { TopBar } from '../components/TopBar'
import { Button } from '../components/shared/Button'
import { EmptyState } from '../components/EmptyState'
import { Modal } from '../components/Modal'
import { Input, Select } from '../components/shared/Input'
import { StatusBadge } from '../components/shared/Badge'
import { useToast } from '../components/Toast'
import { useAuthStore } from '../store/authStore'
import { useSettingsStore } from '../store/settingsStore'
import { useT } from '../hooks/useT'
import { format } from 'date-fns'

export function Purchases() {
  const toast = useToast()
  const t = useT()
  const { user } = useAuthStore()
  const currency = useSettingsStore(s => s.currency())
  const [purchases, setPurchases] = useState([])
  const [suppliers, setSuppliers] = useState([])
  const [inventoryItems, setInventoryItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [showAdd, setShowAdd] = useState(false)
  const [showSupplier, setShowSupplier] = useState(false)
  const [showTpConfirm, setShowTpConfirm] = useState(false)
  const [viewPurchase, setViewPurchase] = useState(null)
  const [supplierForm, setSupplierForm] = useState({ name: '', phone: '', email: '', address: '', gstin: '' })
  const today = format(new Date(), 'yyyy-MM-dd')
  const emptyForm = { supplier_id: '', invoice_number: '', tp_number: '', tp_date: today, invoice_date: today, due_date: '', notes: '', status: 'draft',
    manual_tp_no: '', received_date: '', inward_no: '', inward_date: '',
    paid_amount: '', discount_amount: '', tcs_percent: '', extra_charges: '',
    transporter_name: '', transporter_address: '', transporter_route: '', vehicle_no: '',
    driver_name: '', driver_mobile: '', driver_license: '', transporter_city: '' }
  const [form, setForm] = useState(emptyForm)
  const [tpConfirmForm, setTpConfirmForm] = useState({ purchase_id: null, tp_number: '', tp_date: today })
  const [lines, setLines] = useState([{ inventory_item_id: '', item_name: '', quantity: '1', unit: t('inventory.unitBottles'), rate: '', tax_percent: '0', total_amount: 0 }])

  // TP import — staged preview -> commit as draft purchase(s).
  const [tpPreview, setTpPreview] = useState(null)
  const [tpLoading, setTpLoading] = useState(false)
  const [tpCommitting, setTpCommitting] = useState(false)
  const [tpDuplicates, setTpDuplicates] = useState([])

  const handleImportTP = async () => {
    const pick = await window.api.importData.pickFile('tp')
    if (!pick.success) return
    setTpLoading(true)
    try {
      const res = await window.api.importData.previewTP(pick.filePath)
      if (!res.success) { toast.error(res.error || 'TP parse failed'); return }
      setTpPreview(res)
    } catch (e) { toast.error(e.message) } finally { setTpLoading(false) }
  }

  const handleCommitTP = async () => {
    if (!tpPreview) return
    setTpCommitting(true)
    try {
      const res = await window.api.importData.commitTP({
        purchases: tpPreview.purchases.map(p => ({
          ...p,
          create_supplier: !p.supplier_match,
          created_by: user?.id || null,
          lines: p.lines.map(l => ({ ...l, create_new: !l.match })),
        })),
      })
      if (!res.success) { toast.error(res.error || 'TP import failed'); return }
      if (res.duplicates && res.duplicates.length > 0) {
        setTpDuplicates(res.duplicates)
      }
      if (res.created.length > 0) toast.success(`Imported ${res.created.length} draft purchase(s)`)
      setTpPreview(null)
      load()
    } catch (e) { toast.error(e.message) } finally { setTpCommitting(false) }
  }

  const load = useCallback(async () => {
    setLoading(true)
    const [p, s, inv] = await Promise.all([
      window.api.purchases.getAll(),
      window.api.purchases.getSuppliers(),
      window.api.inventory.getAll(),
    ])
    setPurchases(p); setSuppliers(s); setInventoryItems(inv); setLoading(false)
  }, [])

  useEffect(() => { load() }, [])

  const setLine = (i, key, val) => {
    setLines(prev => {
      const n = [...prev]
      n[i] = { ...n[i], [key]: val }
      const q = parseFloat(n[i].quantity) || 0
      const r = parseFloat(n[i].rate) || 0
      const tax = parseFloat(n[i].tax_percent) || 0
      n[i].total_amount = q * r * (1 + tax / 100)
      return n
    })
  }

  const pickInvItem = (lineIdx, itemId) => {
    const item = inventoryItems.find(i => i.id === parseInt(itemId))
    setLine(lineIdx, 'inventory_item_id', itemId)
    if (item) {
      setLines(prev => { const n=[...prev]; n[lineIdx] = {...n[lineIdx], inventory_item_id: itemId, item_name: item.name, unit: item.unit, rate: String(item.cost_per_unit || '')}; return n })
    }
  }

  const subtotal = lines.reduce((s, l) => s + (l.total_amount || 0), 0)

  const handleSave = async (status) => {
    if (!form.supplier_id) { toast.error(t('purchases.selectSupplier')); return }
    if (lines.some(l => !l.item_name || !l.quantity || !l.rate)) { toast.error(t('purchases.fillLineItems')); return }
    if (status === 'confirmed' && !form.tp_number.trim()) { toast.error('TP No is required for confirmed purchase'); return }
    const r = await window.api.purchases.create({
      ...form,
      supplier_id: parseInt(form.supplier_id),
      items: lines.map(l => ({ ...l, quantity: parseFloat(l.quantity), rate: parseFloat(l.rate), tax_percent: parseFloat(l.tax_percent || 0), total_amount: l.total_amount })),
      status,
      created_by: user?.id,
    })
    if (!r.success) { toast.error(r.error); return }
    toast.success(status === 'confirmed' ? 'Purchase confirmed & inventory updated!' : 'Purchase saved as draft')
    setShowAdd(false)
    setLines([{ inventory_item_id: '', item_name: '', quantity: '1', unit: t('inventory.unitBottles'), rate: '', tax_percent: '0', total_amount: 0 }])
    setForm({ ...emptyForm, tp_date: today, invoice_date: today })
    load()
  }

  const confirmPurchase = async (id) => {
    const r = await window.api.purchases.updateStatus(id, 'confirmed', user?.id)
    if (!r.success) { toast.error(r.error); return }
    toast.success('Purchase confirmed & stock updated!'); load()
  }

  const openConfirmPurchase = (purchase) => {
    if ((purchase.tp_number || '').trim()) {
      confirmPurchase(purchase.id)
      return
    }
    setTpConfirmForm({ purchase_id: purchase.id, tp_number: '', tp_date: today })
    setShowTpConfirm(true)
  }

  const confirmWithTp = async () => {
    if (!tpConfirmForm.tp_number.trim()) {
      toast.error('TP No is required to confirm purchase')
      return
    }
    const tpRes = await window.api.purchases.updateTp(
      tpConfirmForm.purchase_id,
      tpConfirmForm.tp_number.trim(),
      tpConfirmForm.tp_date || ''
    )
    if (!tpRes.success) {
      toast.error(tpRes.error || 'Failed to save TP details')
      return
    }
    await confirmPurchase(tpConfirmForm.purchase_id)
    setShowTpConfirm(false)
    setTpConfirmForm({ purchase_id: null, tp_number: '', tp_date: today })
  }

  const handleAddSupplier = async () => {
    if (!supplierForm.name) { toast.error(t('toast.required')); return }
    const r = await window.api.purchases.addSupplier(supplierForm)
    if (!r.success) { toast.error(r.error); return }
    toast.success('Supplier added'); setShowSupplier(false)
    setSupplierForm({ name: '', phone: '', email: '', address: '', gstin: '', scm_party_code: '', district: '' }); load()
  }

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <TopBar title={t('purchases.title')} subtitle={t('purchases.subtitle')}
        actions={
          <div className="flex items-center gap-2">
            <Button size="sm" variant="secondary" icon={Upload} onClick={handleImportTP} disabled={tpLoading}>
              {tpLoading ? 'Parsing…' : 'Import TP'}
            </Button>
            <Button size="sm" icon={Plus} onClick={() => setShowAdd(true)}>{t('purchases.newPurchase')}</Button>
          </div>
        }
      />
      <div className="flex-1 overflow-y-auto">
        {loading ? (
          <div className="flex items-center justify-center h-48"><div className="w-6 h-6 border-2 border-amber-500/30 border-t-amber-500 rounded-full animate-spin" /></div>
        ) : purchases.length === 0 ? (
          <div className="p-6">
            {suppliers.length === 0 ? (
              <EmptyState icon={ShoppingCart} title="No suppliers found" description="Start by adding a supplier to record purchases." action={() => setShowSupplier(true)} actionLabel="Add Supplier" actionIcon={Plus} />
            ) : (
              <EmptyState icon={ShoppingCart} title={t('purchases.noPurchases')} description={t('purchases.noPurchasesDesc')} action={() => setShowAdd(true)} actionLabel={t('purchases.recordFirstPurchase')} actionIcon={Plus} />
            )}
          </div>
        ) : (
          <table className="w-full">
            <thead>
              <tr className="bg-gray-50 border-b border-gray-200">
                {[t('purchases.invoiceNo'),'TP No',t('purchases.supplier'),t('purchases.date'),t('purchases.total'),t('purchases.status'),t('common.actions')].map(h=>(
                  <th key={h} className="text-left px-5 py-3 text-xs font-bold text-gray-500 uppercase tracking-wider">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {purchases.map(p => (
                <tr key={p.id} className="hover:bg-gray-50 group">
                  <td className="px-5 py-4"><span className="text-sm font-bold text-gray-900 font-mono">{p.invoice_number || `PO-${String(p.id).padStart(4,'0')}`}</span></td>
                  <td className="px-5 py-4"><span className="text-sm font-semibold text-gray-700 font-mono">{p.tp_number || '—'}</span></td>
                  <td className="px-5 py-4 text-sm text-gray-700">{p.supplier_name}</td>
                  <td className="px-5 py-4 text-sm text-gray-500">{p.invoice_date}</td>
                  <td className="px-5 py-4 text-sm font-bold text-gray-900">{currency}{Number(p.total_amount).toFixed(2)}</td>
                  <td className="px-5 py-4"><StatusBadge status={p.status} /></td>
                  <td className="px-5 py-4">
                    <div className="flex items-center gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                      <button onClick={async () => { const full = await window.api.purchases.getById(p.id); setViewPurchase(full) }} className="p-1.5 rounded-lg text-gray-400 hover:text-blue-600 hover:bg-blue-50 transition-colors"><Eye className="w-3.5 h-3.5" /></button>
                      {p.status === 'draft' && <button onClick={() => openConfirmPurchase(p)} className="flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 transition-colors"><CheckCircle className="w-3 h-3" /> {t('purchases.confirm')}</button>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* New Purchase modal */}
      <Modal isOpen={showAdd} onClose={() => setShowAdd(false)} title={t('purchases.newPurchaseEntry')} size="3xl"
        footer={
          <div className="flex items-center justify-between w-full">
            <div className="text-sm font-bold text-gray-900">Total: <span className="text-amber-600">{currency}{subtotal.toFixed(2)}</span></div>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => setShowAdd(false)}>{t('common.cancel')}</Button>
              <Button variant="secondary" onClick={() => handleSave('draft')}>{t('purchases.saveDraft')}</Button>
              <Button onClick={() => handleSave('confirmed')}>{t('purchases.confirmUpdateStock')}</Button>
            </div>
          </div>
        }
      >
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1.5">{t('purchases.supplier')} *</label>
              <div className="flex gap-2">
                <select className="flex-1 text-sm bg-gray-50 border border-gray-200 rounded-lg px-3 py-2.5 focus:border-amber-500 outline-none" value={form.supplier_id} onChange={e => setForm(f=>({...f,supplier_id:e.target.value}))}>
                  <option value="">{t('purchases.selectSupplier')}…</option>
                  {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
                <button onClick={() => setShowSupplier(true)} className="px-3 py-2 text-xs font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-lg hover:bg-amber-100 transition-colors whitespace-nowrap">+ {t('common.new')}</button>
              </div>
            </div>
            <Input label={t('purchases.invoiceNumber')} placeholder={t('purchases.invoiceNumberPlaceholder')} value={form.invoice_number} onChange={e => setForm(f=>({...f,invoice_number:e.target.value}))} />
          </div>
          <div className="grid grid-cols-3 gap-4">
            <Input label="TP Number" placeholder="Enter TP No" value={form.tp_number} onChange={e => setForm(f=>({...f,tp_number:e.target.value}))} />
            <Input label="TP Date" type="date" value={form.tp_date} onChange={e => setForm(f=>({...f,tp_date:e.target.value}))} />
            <Input label={t('purchases.invoiceDate')} type="date" value={form.invoice_date} onChange={e => setForm(f=>({...f,invoice_date:e.target.value}))} />
          </div>

          {/* TP / Inward details */}
          <div className="border border-gray-200 rounded-xl p-3 space-y-3">
            <div className="text-xs font-bold text-gray-500 uppercase tracking-wider">TP / Inward Details</div>
            <div className="grid grid-cols-4 gap-3">
              <Input label="Manual TP No" placeholder="Manual TP" value={form.manual_tp_no} onChange={e => setForm(f=>({...f,manual_tp_no:e.target.value}))} />
              <Input label="Received Date" type="date" value={form.received_date} onChange={e => setForm(f=>({...f,received_date:e.target.value}))} />
              <Input label="Inward No" placeholder="Inward #" value={form.inward_no} onChange={e => setForm(f=>({...f,inward_no:e.target.value}))} />
              <Input label="Inward Date" type="date" value={form.inward_date} onChange={e => setForm(f=>({...f,inward_date:e.target.value}))} />
            </div>
            <div className="grid grid-cols-4 gap-3">
              <Input label="Paid Amount (₹)" type="number" min="0" step="0.01" value={form.paid_amount} onChange={e => setForm(f=>({...f,paid_amount:e.target.value}))} />
              <Input label="Discount (₹)" type="number" min="0" step="0.01" value={form.discount_amount} onChange={e => setForm(f=>({...f,discount_amount:e.target.value}))} />
              <Input label="TCS %" type="number" min="0" step="0.01" value={form.tcs_percent} onChange={e => setForm(f=>({...f,tcs_percent:e.target.value}))} />
              <Input label="Extra Charges (₹)" type="number" min="0" step="0.01" value={form.extra_charges} onChange={e => setForm(f=>({...f,extra_charges:e.target.value}))} />
            </div>
          </div>

          {/* Transporter block */}
          <details className="border border-gray-200 rounded-xl p-3">
            <summary className="text-xs font-bold text-gray-500 uppercase tracking-wider cursor-pointer">Transporter Details (optional)</summary>
            <div className="grid grid-cols-4 gap-3 mt-3">
              <Input label="Transporter Name" value={form.transporter_name} onChange={e => setForm(f=>({...f,transporter_name:e.target.value}))} />
              <Input label="Vehicle No" value={form.vehicle_no} onChange={e => setForm(f=>({...f,vehicle_no:e.target.value}))} />
              <Input label="Driver Name" value={form.driver_name} onChange={e => setForm(f=>({...f,driver_name:e.target.value}))} />
              <Input label="Driver Mobile" value={form.driver_mobile} onChange={e => setForm(f=>({...f,driver_mobile:e.target.value}))} />
              <Input label="Driver License" value={form.driver_license} onChange={e => setForm(f=>({...f,driver_license:e.target.value}))} />
              <Input label="Route" value={form.transporter_route} onChange={e => setForm(f=>({...f,transporter_route:e.target.value}))} />
              <Input label="City" value={form.transporter_city} onChange={e => setForm(f=>({...f,transporter_city:e.target.value}))} />
              <Input label="Transporter Address" value={form.transporter_address} onChange={e => setForm(f=>({...f,transporter_address:e.target.value}))} />
            </div>
          </details>

          {/* Line items */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="text-xs font-bold text-gray-700 uppercase tracking-wider">{t('purchases.purchaseItems')}</label>
              <button onClick={() => setLines(p=>[...p,{inventory_item_id:'',item_name:'',quantity:'1',unit:t('inventory.unitBottles'),rate:'',tax_percent:'0',total_amount:0}])} className="text-xs font-semibold text-amber-600 hover:text-amber-700">+ {t('purchases.addLine')}</button>
            </div>
            <div className="border border-gray-200 rounded-xl overflow-hidden">
              <div className="grid grid-cols-12 gap-0 bg-gray-50 px-3 py-2 text-xs font-bold text-gray-500 uppercase tracking-wider">
                <div className="col-span-4">{t('purchases.item')}</div><div className="col-span-2">{t('purchases.qty')}</div><div className="col-span-2">{t('purchases.unit')}</div><div className="col-span-2">{t('purchases.rate')}</div><div className="col-span-1">{t('purchases.tax')}</div><div className="col-span-1">{t('purchases.total')}</div>
              </div>
              {lines.map((line, i) => (
                <div key={i} className="grid grid-cols-12 gap-2 px-3 py-2.5 border-t border-gray-100 items-center">
                  <div className="col-span-4">
                    <select className="w-full text-xs bg-gray-50 border border-gray-200 rounded-lg px-2 py-1.5 focus:border-amber-500 outline-none" value={line.inventory_item_id} onChange={e => pickInvItem(i, e.target.value)}>
                      <option value="">{t('purchases.selectTypeItem')}…</option>
                      <optgroup label="🍶 Bar / Liquor">
                        {inventoryItems.filter(i => i.is_liquor).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                      </optgroup>
                      <optgroup label="🥬 Kitchen / Food">
                        {inventoryItems.filter(i => !i.is_liquor).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                      </optgroup>
                    </select>
                    {!line.inventory_item_id && <input className="w-full mt-1 text-xs bg-gray-50 border border-gray-200 rounded-lg px-2 py-1.5 focus:border-amber-500 outline-none" placeholder={t('purchases.orTypeItemName')} value={line.item_name} onChange={e => setLine(i,'item_name',e.target.value)} />}
                  </div>
                  <div className="col-span-2"><input type="number" min="0" className="w-full text-xs bg-gray-50 border border-gray-200 rounded-lg px-2 py-1.5 focus:border-amber-500 outline-none" placeholder={t('purchases.qtyPlaceholder')} value={line.quantity} onChange={e => setLine(i,'quantity',e.target.value)} /></div>
                  <div className="col-span-2"><input className="w-full text-xs bg-gray-50 border border-gray-200 rounded-lg px-2 py-1.5 focus:border-amber-500 outline-none" value={line.unit} onChange={e => setLine(i,'unit',e.target.value)} /></div>
                  <div className="col-span-2"><input type="number" min="0" className="w-full text-xs bg-gray-50 border border-gray-200 rounded-lg px-2 py-1.5 focus:border-amber-500 outline-none" placeholder={t('purchases.ratePlaceholder')} value={line.rate} onChange={e => setLine(i,'rate',e.target.value)} /></div>
                  <div className="col-span-1"><input type="number" min="0" max="100" className="w-full text-xs bg-gray-50 border border-gray-200 rounded-lg px-2 py-1.5 focus:border-amber-500 outline-none" value={line.tax_percent} onChange={e => setLine(i,'tax_percent',e.target.value)} /></div>
                  <div className="col-span-1 flex items-center justify-between">
                    <span className="text-xs font-bold text-gray-900">{currency}{(line.total_amount||0).toFixed(0)}</span>
                    {lines.length > 1 && <button onClick={() => setLines(p=>p.filter((_,j)=>j!==i))} className="text-gray-300 hover:text-red-500 ml-1"><Trash2 className="w-3 h-3" /></button>}
                  </div>
                  <div className="col-span-12 grid grid-cols-5 gap-2">
                    <input className="text-xs bg-gray-50 border border-gray-200 rounded-lg px-2 py-1 focus:border-amber-500 outline-none" placeholder="Line TP No" value={line.tp_no || ''} onChange={e => setLine(i,'tp_no',e.target.value)} />
                    <input type="number" min="0" className="text-xs bg-gray-50 border border-gray-200 rounded-lg px-2 py-1 focus:border-amber-500 outline-none" placeholder="Qty (Cases)" value={line.qty_cases || ''} onChange={e => setLine(i,'qty_cases',e.target.value)} />
                    <input className="text-xs bg-gray-50 border border-gray-200 rounded-lg px-2 py-1 focus:border-amber-500 outline-none" placeholder="Batch No" value={line.batch_no || ''} onChange={e => setLine(i,'batch_no',e.target.value)} />
                    <input className="text-xs bg-gray-50 border border-gray-200 rounded-lg px-2 py-1 focus:border-amber-500 outline-none" placeholder="Mfg Month" value={line.mfg_month || ''} onChange={e => setLine(i,'mfg_month',e.target.value)} />
                    <input type="number" min="0" className="text-xs bg-gray-50 border border-gray-200 rounded-lg px-2 py-1 focus:border-amber-500 outline-none" placeholder="MRP" value={line.mrp || ''} onChange={e => setLine(i,'mrp',e.target.value)} />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </Modal>

      {/* Add Supplier */}
      <Modal isOpen={showSupplier} onClose={() => setShowSupplier(false)} title={t('purchases.addSupplier')} size="sm"
        footer={<><Button variant="secondary" onClick={() => setShowSupplier(false)}>{t('common.cancel')}</Button><Button onClick={handleAddSupplier}>{t('purchases.addSupplier')}</Button></>}
      >
        <div className="space-y-3">
          <Input label={`${t('purchases.supplierName')} *`} value={supplierForm.name} onChange={e=>setSupplierForm(f=>({...f,name:e.target.value}))} />
          <Input label={t('purchases.phone')} value={supplierForm.phone} onChange={e=>setSupplierForm(f=>({...f,phone:e.target.value}))} />
          <Input label={t('purchases.email')} type="email" value={supplierForm.email} onChange={e=>setSupplierForm(f=>({...f,email:e.target.value}))} />
          <Input label={t('purchases.address')} value={supplierForm.address} onChange={e=>setSupplierForm(f=>({...f,address:e.target.value}))} />
          <Input label={t('purchases.gstin')} value={supplierForm.gstin} onChange={e=>setSupplierForm(f=>({...f,gstin:e.target.value}))} />
          <Input label="SCM Party Code" value={supplierForm.scm_party_code || ''} onChange={e=>setSupplierForm(f=>({...f,scm_party_code:e.target.value}))} />
          <Input label="District" value={supplierForm.district || ''} onChange={e=>setSupplierForm(f=>({...f,district:e.target.value}))} />
        </div>
      </Modal>

      {/* View Purchase */}
      {viewPurchase && (
        <Modal isOpen={!!viewPurchase} onClose={() => setViewPurchase(null)} title={`${t('purchases.purchase')} — ${viewPurchase.invoice_number || `PO-${viewPurchase.id}`}`} size="lg"
          footer={<Button variant="secondary" onClick={() => setViewPurchase(null)}>{t('common.close')}</Button>}
        >
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-3 bg-gray-50 rounded-xl p-4 text-sm">
              <div><span className="text-gray-500">{t('purchases.supplier')}</span><div className="font-bold">{viewPurchase.supplier_name}</div></div>
              <div><span className="text-gray-500">{t('purchases.invoice')}</span><div className="font-bold font-mono">{viewPurchase.invoice_number}</div></div>
              <div><span className="text-gray-500">TP No</span><div className="font-bold font-mono">{viewPurchase.tp_number || '—'}</div></div>
              <div><span className="text-gray-500">TP Date</span><div className="font-bold">{viewPurchase.tp_date || '—'}</div></div>
              <div><span className="text-gray-500">{t('purchases.status')}</span><div className="mt-1"><StatusBadge status={viewPurchase.status} /></div></div>
              {viewPurchase.manual_tp_no && <div><span className="text-gray-500">Manual TP</span><div className="font-bold font-mono">{viewPurchase.manual_tp_no}</div></div>}
              {viewPurchase.inward_no && <div><span className="text-gray-500">Inward</span><div className="font-bold">{viewPurchase.inward_no}{viewPurchase.inward_date ? ` · ${viewPurchase.inward_date}` : ''}</div></div>}
              {viewPurchase.transporter_name && <div><span className="text-gray-500">Transporter</span><div className="font-bold">{viewPurchase.transporter_name}{viewPurchase.vehicle_no ? ` · ${viewPurchase.vehicle_no}` : ''}</div></div>}
            </div>
            <table className="w-full text-sm">
              <thead><tr className="border-b border-gray-200 text-xs text-gray-500 uppercase"><th className="py-2 text-left">{t('purchases.item')}</th><th className="py-2 text-right">{t('purchases.qty')}</th><th className="py-2 text-right">{t('purchases.rate')}</th><th className="py-2 text-right">{t('purchases.total')}</th></tr></thead>
              <tbody>{viewPurchase.items?.map((item,i) => (<tr key={i} className="border-b border-gray-100"><td className="py-2">{item.item_name}</td><td className="py-2 text-right">{item.quantity} {item.unit}</td><td className="py-2 text-right">{currency}{Number(item.rate).toFixed(2)}</td><td className="py-2 text-right font-bold">{currency}{Number(item.total_amount).toFixed(2)}</td></tr>))}</tbody>
              <tfoot><tr><td colSpan="3" className="pt-3 font-bold text-right text-gray-900">{t('purchases.grandTotal')}</td><td className="pt-3 font-extrabold text-right text-amber-600">{currency}{Number(viewPurchase.total_amount).toFixed(2)}</td></tr></tfoot>
            </table>
          </div>
        </Modal>
      )}

      {/* TP confirmation modal for legacy drafts */}
      <Modal
        isOpen={showTpConfirm}
        onClose={() => setShowTpConfirm(false)}
        title="Confirm Purchase with TP"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setShowTpConfirm(false)}>{t('common.cancel')}</Button>
            <Button onClick={confirmWithTp}>{t('purchases.confirm')}</Button>
          </>
        }
      >
        <div className="space-y-3">
          <Input
            label="TP Number *"
            placeholder="Enter TP No"
            value={tpConfirmForm.tp_number}
            onChange={e => setTpConfirmForm(f => ({ ...f, tp_number: e.target.value }))}
          />
          <Input
            label="TP Date"
            type="date"
            value={tpConfirmForm.tp_date}
            onChange={e => setTpConfirmForm(f => ({ ...f, tp_date: e.target.value }))}
          />
        </div>
      </Modal>

      {/* TP Import preview modal */}
      <Modal isOpen={!!tpPreview} onClose={() => setTpPreview(null)} title="Import TP — Review" size="3xl"
        footer={
          <div className="flex items-center justify-between w-full">
            <div className="text-xs text-gray-500">
              {tpPreview?.unmatched_suppliers > 0 && <span className="text-amber-600 font-semibold mr-3">{tpPreview.unmatched_suppliers} new supplier(s)</span>}
              {tpPreview?.unmatched_lines > 0 && <span className="text-amber-600 font-semibold">{tpPreview.unmatched_lines} new product(s)</span>}
            </div>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => setTpPreview(null)}>Cancel</Button>
              <Button icon={CheckCircle} onClick={handleCommitTP} disabled={tpCommitting}>
                {tpCommitting ? 'Importing…' : `Create ${tpPreview?.total_purchases || 0} Draft Purchase(s)`}
              </Button>
            </div>
          </div>
        }
      >
        {tpPreview && (
          <div className="space-y-4">
            <div className="text-xs text-gray-500">Licensee: <span className="font-semibold text-gray-800">{tpPreview.licensee}</span></div>
            {(tpPreview.purchases || []).map((p, pi) => (
              <div key={pi} className="border border-gray-200 rounded-lg overflow-hidden">
                <div className="bg-gray-50 px-3 py-2 flex items-center justify-between">
                  <div className="text-xs font-bold text-gray-900 font-mono">{p.auto_tp_no}</div>
                  <div className="text-xs text-gray-600">
                    {p.party_name}
                    {p.supplier_match
                      ? <span className="ml-2 text-[10px] font-bold text-green-700 bg-green-100 px-1.5 py-0.5 rounded">✓ {p.supplier_match.by}</span>
                      : <span className="ml-2 text-[10px] font-bold text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded">new supplier</span>}
                  </div>
                </div>
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-white border-b border-gray-100">
                      {['Item', 'Size', 'Qty', 'Batch', 'MRP', 'B.L.', 'Match'].map(h => (
                        <th key={h} className="text-left px-3 py-1.5 font-semibold text-gray-500">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {p.lines.map((l, li) => (
                      <tr key={li} className="border-t border-gray-50">
                        <td className="px-3 py-1.5 font-medium text-gray-900">{l.item_name}</td>
                        <td className="px-3 py-1.5 text-gray-600">{l.size}</td>
                        <td className="px-3 py-1.5 text-gray-900">{l.quantity}</td>
                        <td className="px-3 py-1.5 text-gray-600">{l.batch_no}</td>
                        <td className="px-3 py-1.5 text-gray-900">₹{l.mrp}</td>
                        <td className="px-3 py-1.5 text-gray-600">{l.bulk_liters}</td>
                        <td className="px-3 py-1.5">
                          {l.match
                            ? <span className="text-[10px] font-bold text-green-700 bg-green-100 px-1.5 py-0.5 rounded">✓ {l.match.by === 'name' ? 'name' : 'code'}</span>
                            : <span className="text-[10px] font-bold text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded">new</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
        )}
      </Modal>

      {/* TP duplicate notice modal */}
      <Modal isOpen={tpDuplicates.length > 0} onClose={() => setTpDuplicates([])} title="Duplicate TP Detected" size="md"
        footer={<Button variant="secondary" onClick={() => setTpDuplicates([])}>Close</Button>}
      >
        <div className="space-y-3 py-2">
          <p className="text-sm text-gray-700">This TP appears to have already been imported. No duplicate draft was created.</p>
          {tpDuplicates.map((d, i) => (
            <div key={i} className="border border-amber-200 bg-amber-50 rounded-lg p-3 flex items-center justify-between">
              <div>
                <div className="text-sm font-bold text-gray-900 font-mono">{d.auto_tp_no || '(no TP no)'}</div>
                <div className="text-xs text-gray-600">{d.party_name} · {d.tp_date}</div>
                <div className="text-[11px] text-gray-500">Existing purchase #{d.existing_purchase_id} — status: <span className="font-semibold">{d.existing_status}</span></div>
              </div>
              <Button size="sm" variant="secondary" icon={Eye} onClick={async () => {
                const full = await window.api.purchases.getById(d.existing_purchase_id)
                setViewPurchase(full)
                setTpDuplicates([])
              }}>View Existing</Button>
            </div>
          ))}
        </div>
      </Modal>
    </div>
  )
}
