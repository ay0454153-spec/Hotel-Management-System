import React, { useState, useEffect, useCallback } from 'react'
import { ShoppingCart, Plus, CheckCircle, Eye, Upload, Search, ChevronRight } from 'lucide-react'
import { TopBar } from '../components/TopBar'
import { Button, IconButton } from '../components/shared/Button'
import { EmptyState } from '../components/EmptyState'
import { Modal } from '../components/Modal'
import { Input, Select } from '../components/shared/Input'
import { StatusBadge } from '../components/shared/Badge'
import { PurchaseHeader } from '../components/purchases/PurchaseHeader'
import { PurchaseStockEntry } from '../components/purchases/PurchaseStockEntry'
import { PurchaseItemsGrid } from '../components/purchases/PurchaseItemsGrid'
import { PurchaseSummary } from '../components/purchases/PurchaseSummary'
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
  const [search, setSearch] = useState('')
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
  // Committed purchase lines — added via the Stock Entry composer, edited via the grid.
  const [lines, setLines] = useState([])
  // Stock Entry composer state — Type (Bar/Kitchen) → Category → Item cascade.
  const emptyEntry = { inventory_item_id: '', item_name: '', quantity: '1', unit: '', rate: '', tax_percent: '0', tp_no: '', qty_cases: '', batch_no: '', mfg_month: '', mrp: '' }
  const [entry, setEntry] = useState(emptyEntry)
  const [entryType, setEntryType] = useState('bar')
  const [entryCategory, setEntryCategory] = useState('')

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

  // Cascading Stock Entry selectors — categories and items derive from existing
  // inventory_items rows (is_liquor + category). Nothing is invented or renamed.
  const typeFilteredItems = inventoryItems.filter(i => entryType === 'bar' ? !!i.is_liquor : !i.is_liquor)
  const entryCategories = [...new Set(typeFilteredItems.map(i => i.category || 'General'))].sort()
  const categoryItems = entryCategory ? typeFilteredItems.filter(i => (i.category || 'General') === entryCategory) : []

  const onEntryChange = (key, val) => setEntry(prev => ({ ...prev, [key]: val }))

  const onTypeChange = (type) => {
    setEntryType(type)
    setEntryCategory('')
    setEntry({ ...emptyEntry, unit: type === 'bar' ? t('inventory.unitBottles') : 'units' })
  }

  const onCategoryChange = (cat) => {
    setEntryCategory(cat)
    setEntry(prev => ({ ...prev, inventory_item_id: '', item_name: '' }))
  }

  const addLine = () => {
    const item = inventoryItems.find(i => i.id === parseInt(entry.inventory_item_id))
    if (!item && !entry.item_name.trim()) { toast.error('Select an item or type a custom item name'); return }
    if (!(parseFloat(entry.quantity) > 0)) { toast.error('Enter a valid quantity'); return }
    if (entry.rate === '' || !(parseFloat(entry.rate) >= 0)) { toast.error('Enter a valid rate'); return }
    const q = parseFloat(entry.quantity) || 0
    const r = parseFloat(entry.rate) || 0
    const tx = parseFloat(entry.tax_percent) || 0
    setLines(prev => [...prev, {
      ...entry,
      item_name: item ? item.name : entry.item_name.trim(),
      stock_type: entryType,
      category: item ? (item.category || 'General') : (entryCategory || '—'),
      size_label: item?.is_liquor && item?.bottle_size_ml ? `${item.bottle_size_ml} ml` : '',
      total_amount: q * r * (1 + tx / 100),
    }])
    // Keep Type + Category for fast repeat entry; clear the rest.
    setEntry({ ...emptyEntry, unit: entryType === 'bar' ? t('inventory.unitBottles') : 'units' })
  }

  const editLine = (i) => {
    const l = lines[i]
    setEntryType(l.stock_type || 'kitchen')
    setEntryCategory(l.category === '—' ? '' : (l.category || ''))
    setEntry({
      inventory_item_id: l.inventory_item_id || '', item_name: l.item_name || '',
      quantity: l.quantity, unit: l.unit, rate: l.rate, tax_percent: l.tax_percent,
      tp_no: l.tp_no || '', qty_cases: l.qty_cases || '', batch_no: l.batch_no || '',
      mfg_month: l.mfg_month || '', mrp: l.mrp || '',
    })
    setLines(prev => prev.filter((_, j) => j !== i))
  }

  const removeLine = (i) => setLines(prev => prev.filter((_, j) => j !== i))

  // TP is required only when at least one committed line resolves to a liquor
  // inventory item (is_liquor=1). Custom/unlinked lines are never liquor.
  const hasLiquorLines = lines.some(l => {
    const it = inventoryItems.find(i => i.id === parseInt(l.inventory_item_id))
    return !!it?.is_liquor
  })

  const subtotal = lines.reduce((s, l) => s + (l.total_amount || 0), 0)
  const taxAmount = lines.reduce((s, l) => s + (parseFloat(l.quantity) || 0) * (parseFloat(l.rate) || 0) * (parseFloat(l.tax_percent) || 0) / 100, 0)

  const resetEntryState = () => {
    setLines([])
    setEntry({ ...emptyEntry, unit: t('inventory.unitBottles') })
    setEntryType('bar')
    setEntryCategory('')
  }

  const openNewPurchase = () => {
    resetEntryState()
    setForm({ ...emptyForm, tp_date: today, invoice_date: today })
    setShowAdd(true)
  }

  const handleSave = async (status) => {
    if (!form.supplier_id) { toast.error(t('purchases.selectSupplier')); return }
    if (lines.length === 0) { toast.error('Add at least one item to the purchase'); return }
    // Conditional TP gate (approved semantics): TP required only when at least
    // one committed line resolves to a liquor inventory item.
    if (status === 'confirmed' && hasLiquorLines && !form.tp_number.trim()) {
      toast.error('TP No is required for liquor purchase'); return
    }
    const r = await window.api.purchases.create({
      ...form,
      supplier_id: parseInt(form.supplier_id),
      items: lines.map(l => ({
        inventory_item_id: l.inventory_item_id || null,
        item_name: l.item_name,
        quantity: parseFloat(l.quantity),
        unit: l.unit,
        rate: parseFloat(l.rate),
        tax_percent: parseFloat(l.tax_percent || 0),
        total_amount: l.total_amount,
        tp_no: l.tp_no || '',
        qty_cases: l.qty_cases === '' || l.qty_cases == null ? null : parseFloat(l.qty_cases),
        batch_no: l.batch_no || '',
        mfg_month: l.mfg_month || '',
        mrp: l.mrp === '' || l.mrp == null ? null : parseFloat(l.mrp),
      })),
      status,
      created_by: user?.id,
    })
    if (!r.success) { toast.error(r.error); return }
    toast.success(status === 'confirmed' ? 'Purchase confirmed & inventory updated!' : 'Purchase saved as draft')
    setShowAdd(false)
    resetEntryState()
    setForm({ ...emptyForm, tp_date: today, invoice_date: today })
    load()
  }

  const confirmPurchase = async (id) => {
    const r = await window.api.purchases.updateStatus(id, 'confirmed', user?.id)
    if (!r.success) { toast.error(r.error); return }
    toast.success('Purchase confirmed & stock updated!'); load()
  }

  const openConfirmPurchase = async (purchase) => {
    if ((purchase.tp_number || '').trim()) {
      confirmPurchase(purchase.id)
      return
    }
    // TP required only if the draft contains liquor lines — resolve each line's
    // inventory_item_id against inventory_items.is_liquor (never item names).
    const full = await window.api.purchases.getById(purchase.id)
    const hasLiquor = (full?.items || []).some(it => {
      const inv = inventoryItems.find(i => i.id === it.inventory_item_id)
      return !!inv?.is_liquor
    })
    if (!hasLiquor) {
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
            <Button size="sm" icon={Plus} onClick={openNewPurchase}>{t('purchases.newPurchase')}</Button>
          </div>
        }
      />
      {/* Search */}
      <div className="px-6 py-3 bg-white border-b border-gray-200">
        <div className="relative max-w-xs">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search invoice, TP or supplier…"
            className="w-full pl-8 pr-3 py-1.5 text-xs border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400 focus:border-amber-400"
          />
        </div>
      </div>
      <div className="flex-1 overflow-y-auto">
        {loading ? (
          <div className="flex items-center justify-center h-48"><div className="w-6 h-6 border-2 border-amber-500/30 border-t-amber-500 rounded-full animate-spin" /></div>
        ) : purchases.length === 0 ? (
          <div className="p-6">
            {suppliers.length === 0 ? (
              <EmptyState icon={ShoppingCart} title="No suppliers found" description="Start by adding a supplier to record purchases." action={() => setShowSupplier(true)} actionLabel="Add Supplier" actionIcon={Plus} />
            ) : (
              <EmptyState icon={ShoppingCart} title={t('purchases.noPurchases')} description={t('purchases.noPurchasesDesc')} action={openNewPurchase} actionLabel={t('purchases.recordFirstPurchase')} actionIcon={Plus} />
            )}
          </div>
        ) : (
          <table className="w-full">
            <thead>
              <tr className="bg-gray-50 border-b border-gray-200">
                {[t('purchases.invoiceNo'),'TP No',t('purchases.supplier'),t('purchases.date'),t('purchases.total'),t('purchases.status'),t('common.actions')].map(h=>(
                  <th key={h} className={`px-5 py-3 text-[11px] font-bold text-gray-500 uppercase tracking-wider sticky top-0 bg-gray-50 z-10 ${h===t('purchases.total') ? 'text-right' : 'text-left'}`}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {purchases.filter(p => {
                const q = search.trim().toLowerCase()
                if (!q) return true
                return `${p.invoice_number||''} ${p.tp_number||''} ${p.supplier_name||''}`.toLowerCase().includes(q)
              }).map(p => (
                <tr key={p.id} className="hover:bg-gray-50 group">
                  <td className="px-5 py-4"><span className="text-sm font-bold text-gray-900 font-mono">{p.invoice_number || `PO-${String(p.id).padStart(4,'0')}`}</span></td>
                  <td className="px-5 py-4"><span className="text-sm font-semibold text-gray-700 font-mono">{p.tp_number || '—'}</span></td>
                  <td className="px-5 py-4 text-sm text-gray-700">{p.supplier_name}</td>
                  <td className="px-5 py-4 text-sm text-gray-500">{p.invoice_date}</td>
                  <td className="px-5 py-4 text-sm font-bold text-gray-900 text-right tabular-nums">{currency}{Number(p.total_amount).toFixed(2)}</td>
                  <td className="px-5 py-4"><StatusBadge status={p.status} /></td>
                  <td className="px-5 py-4">
                    <div className="flex items-center gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                      <IconButton icon={Eye} tone="blue" onClick={async () => { const full = await window.api.purchases.getById(p.id); setViewPurchase(full) }} title="View" />
                      {p.status === 'draft' && <button onClick={() => openConfirmPurchase(p)} className="flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 transition-colors"><CheckCircle className="w-3 h-3" /> {t('purchases.confirm')}</button>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* New Purchase modal — boxed Stock Entry workflow.
          Enter-to-add lives inside PurchaseStockEntry; modal-level onEnter
          intentionally removed so Enter never saves a partial purchase. */}
      <Modal isOpen={showAdd} onClose={() => setShowAdd(false)} title={t('purchases.newPurchaseEntry')} size="5xl"
        footer={
          <div className="flex items-center justify-between w-full">
            <div>
              <div className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider">Total</div>
              <div className="text-xl font-extrabold text-gray-900">{currency}{subtotal.toFixed(2)}</div>
            </div>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => setShowAdd(false)}>{t('common.cancel')}</Button>
              <Button variant="secondary" onClick={() => handleSave('draft')}>{t('purchases.saveDraft')}</Button>
              <Button onClick={() => handleSave('confirmed')}>{t('purchases.confirmUpdateStock')}</Button>
            </div>
          </div>
        }
      >
        <div className="space-y-5">
          <PurchaseHeader
            form={form}
            onChange={(k, v) => setForm(f => ({ ...f, [k]: v }))}
            suppliers={suppliers}
            onNewSupplier={() => setShowSupplier(true)}
            tpRelevant={hasLiquorLines || entryType === 'bar'}
            t={t}
          />

          {/* Transporter — collapsed by default, chevron toggle, 2-col grid. */}
          <details className="group rounded-xl border border-gray-200 bg-white">
            <summary className="flex items-center gap-2 px-4 py-2.5 cursor-pointer select-none list-none">
              <ChevronRight className="w-4 h-4 text-gray-400 transition-transform group-open:rotate-90" />
              <span className="text-xs font-bold text-gray-600 uppercase tracking-wider">Transporter Details</span>
              <span className="text-[11px] text-gray-400 font-normal">Optional</span>
            </summary>
            <div className="grid grid-cols-2 gap-4 px-4 pb-4 pt-1 border-t border-gray-100">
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

          <PurchaseStockEntry
            entryType={entryType}
            onTypeChange={onTypeChange}
            entryCategory={entryCategory}
            onCategoryChange={onCategoryChange}
            categories={entryCategories}
            items={categoryItems}
            entry={entry}
            onChange={onEntryChange}
            onAdd={addLine}
            currency={currency}
            t={t}
          />

          <PurchaseItemsGrid lines={lines} onEdit={editLine} onRemove={removeLine} currency={currency} t={t} />

          <PurchaseSummary subtotal={subtotal} taxAmount={taxAmount} form={form} onChange={(k, v) => setForm(f => ({ ...f, [k]: v }))} currency={currency} />
        </div>
      </Modal>

      {/* Add Supplier */}
      <Modal isOpen={showSupplier} onClose={() => setShowSupplier(false)} onEnter={handleAddSupplier} title={t('purchases.addSupplier')} size="sm"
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
