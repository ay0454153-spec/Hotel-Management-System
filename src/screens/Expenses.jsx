import React, { useState, useEffect, useMemo, useCallback } from 'react'
import {
  Wallet, Plus, Search, Eye, Pencil, Trash2, XCircle,
  Paperclip, IndianRupee, AlertTriangle, FileText
} from 'lucide-react'
import { TopBar } from '../components/TopBar'
import { Button } from '../components/shared/Button'
import { EmptyState } from '../components/EmptyState'
import { Modal, ConfirmDialog } from '../components/Modal'
import { Input, Select, Textarea } from '../components/shared/Input'
import { Badge } from '../components/shared/Badge'
import { PaymentBadge } from '../components/shared/PaymentBadge'
import { useToast } from '../components/Toast'
import { useAuthStore } from '../store/authStore'
import { useSettingsStore } from '../store/settingsStore'
import { useT } from '../hooks/useT'
import { ExportMenu } from '../components/reports/ExportMenu'
import { reportDoc } from '../utils/reportDoc'
import { format } from 'date-fns'

// EXPENSES — money-out register. Every rupee leaving the business that is
// NOT a stock purchase: bills, wages, rent, utilities, petty cash. Cash
// expenses auto-link to the open shift so day-close expected cash subtracts
// them. Void keeps the row for audit; delete only recorded mistakes.
const METHODS = [
  { value: 'cash', label: 'Cash' },
  { value: 'upi', label: 'UPI' },
  { value: 'card', label: 'Card' },
  { value: 'bank', label: 'Bank' },
  { value: 'credit', label: 'Credit' },
]

const STATUS_BADGE = {
  recorded: 'gray',
  pending: 'amber',
  paid: 'green',
  void: 'red',
}

function ExpStatusBadge({ status }) {
  return <Badge variant={STATUS_BADGE[status] || 'gray'}>{status}</Badge>
}

const emptyForm = () => ({
  id: null, expense_date: format(new Date(), 'yyyy-MM-dd'),
  category_id: '', payee: '', supplier_id: '',
  amount: '', payment_method: 'cash', status: 'recorded',
  bill_ref: '', notes: '', attachment_path: '',
})

export function Expenses() {
  const toast = useToast()
  const t = useT()
  const { user } = useAuthStore()
  const currency = useSettingsStore(s => s.currency())
  const today = format(new Date(), 'yyyy-MM-dd')
  const isCashier = user?.role === 'cashier'

  const [expenses, setExpenses] = useState([])
  const [categories, setCategories] = useState([])
  const [suppliers, setSuppliers] = useState([])
  const [summary, setSummary] = useState(null)
  const [loading, setLoading] = useState(true)

  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [categoryFilter, setCategoryFilter] = useState('')
  const [methodFilter, setMethodFilter] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')

  const [form, setForm] = useState(null)          // add/edit modal
  const [newCategory, setNewCategory] = useState('')
  const [viewing, setViewing] = useState(null)
  const [voiding, setVoiding] = useState(null)    // { expense, reason }
  const [confirm, setConfirm] = useState(null)    // { title, message, label, run }
  const [actionLoading, setActionLoading] = useState(false)
  const [attachBusy, setAttachBusy] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [e, c, s, sum] = await Promise.all([
        window.api.expenses.getAll(),
        window.api.expenses.getCategories(),
        window.api.purchases.getSuppliers(),
        window.api.expenses.getSummary(),
      ])
      setExpenses(e); setCategories(c); setSuppliers(s); setSummary(sum)
    } catch (err) {
      toast.error(err?.message || 'Failed to load expenses')
    } finally {
      setLoading(false)
    }
  }, [toast])

  useEffect(() => { load() }, [])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return expenses.filter(e => {
      if (q && !`${e.expense_number} ${e.payee} ${e.supplier_name || ''} ${e.category_name || ''} ${e.bill_ref} ${e.notes}`.toLowerCase().includes(q)) return false
      if (statusFilter !== 'all' && e.status !== statusFilter) return false
      if (categoryFilter && String(e.category_id) !== categoryFilter) return false
      if (methodFilter && e.payment_method !== methodFilter) return false
      if (dateFrom && (e.expense_date || '') < dateFrom) return false
      if (dateTo && (e.expense_date || '') > dateTo) return false
      return true
    })
  }, [expenses, search, statusFilter, categoryFilter, methodFilter, dateFrom, dateTo])

  const filteredTotal = useMemo(
    () => filtered.reduce((a, e) => a + (e.status !== 'void' ? Number(e.amount) || 0 : 0), 0),
    [filtered])

  const openView = async (e) => {
    const full = await window.api.expenses.getById(e.id)
    if (full) setViewing(full)
  }

  // ---------- actions ----------
  const doStatus = async (id, status, msg, voidReason) => {
    setActionLoading(true)
    const r = await window.api.expenses.updateStatus(id, status, user?.id, voidReason)
    setActionLoading(false)
    if (!r.success) { toast.error(r.error); return }
    toast.success(msg)
    setConfirm(null); setViewing(null); setVoiding(null)
    load()
  }

  const doDelete = async (id) => {
    setActionLoading(true)
    const r = await window.api.expenses.delete(id)
    setActionLoading(false)
    if (!r.success) { toast.error(r.error); return }
    toast.success('Expense deleted')
    setConfirm(null); setViewing(null)
    load()
  }

  const askPaid = (e) => setConfirm({
    title: 'Mark as paid?',
    message: `${e.expense_number} (${currency}${Number(e.amount).toFixed(2)}) will be marked paid.`,
    label: 'Mark Paid',
    run: () => doStatus(e.id, 'paid', 'Expense marked paid'),
  })

  const askDelete = (e) => setConfirm({
    title: 'Delete this expense?',
    message: `${e.expense_number} will be permanently removed. Use Void to keep an audit trail.`,
    label: 'Delete',
    run: () => doDelete(e.id),
  })

  const canEdit = (e) => e.status === 'recorded' || e.status === 'pending'

  const openEdit = (e) => setForm({
    id: e.id, expense_date: e.expense_date, category_id: e.category_id || '',
    payee: e.payee || '', supplier_id: e.supplier_id || '',
    amount: String(e.amount), payment_method: e.payment_method,
    status: e.status, bill_ref: e.bill_ref || '', notes: e.notes || '',
    attachment_path: e.attachment_path || '',
  })

  const saveForm = async () => {
    const amount = parseFloat(form.amount)
    if (!(amount > 0)) { toast.error('Enter a valid amount'); return }
    if (!form.payee.trim() && !form.supplier_id) { toast.error('Enter payee or pick a supplier'); return }
    if (!form.category_id) { toast.error('Pick a category'); return }
    setActionLoading(true)
    const payload = {
      expense_date: form.expense_date,
      category_id: Number(form.category_id),
      payee: form.payee.trim(),
      supplier_id: form.supplier_id ? Number(form.supplier_id) : null,
      amount,
      payment_method: form.payment_method,
      status: form.status,
      bill_ref: form.bill_ref.trim(),
      notes: form.notes.trim(),
      attachment_path: form.attachment_path,
      created_by: user?.id,
    }
    const r = form.id
      ? await window.api.expenses.update(form.id, payload)
      : await window.api.expenses.create(payload)
    setActionLoading(false)
    if (!r.success) { toast.error(r.error); return }
    toast.success(form.id ? 'Expense updated' : `Expense ${r.expense_number || ''} saved`)
    setForm(null); setNewCategory('')
    load()
  }

  const addCategory = async () => {
    const name = newCategory.trim()
    if (!name) return
    const r = await window.api.expenses.addCategory(name)
    if (!r.success) { toast.error(r.error); return }
    setNewCategory('')
    const cats = await window.api.expenses.getCategories()
    setCategories(cats)
    setForm(f => ({ ...f, category_id: String(r.id) }))
  }

  const pickAttachment = async (expenseId) => {
    setAttachBusy(true)
    const r = await window.api.expenses.pickAttachment(expenseId || null)
    setAttachBusy(false)
    if (r?.canceled) return
    if (!r?.success) { toast.error(r?.error || 'Attach failed'); return }
    if (expenseId) {
      toast.success('Bill attached')
      if (viewing?.id === expenseId) openView(viewing)
      load()
    } else {
      setForm(f => ({ ...f, attachment_path: r.fileName }))
    }
  }

  const openAttachment = async (fileName) => {
    const r = await window.api.expenses.openAttachment(fileName)
    if (!r?.success) toast.error(r?.error || 'Could not open file')
  }

  const removeAttachment = async (expenseId) => {
    const r = await window.api.expenses.removeAttachment(expenseId)
    if (!r.success) { toast.error(r.error); return }
    toast.success('Attachment removed')
    if (viewing?.id === expenseId) openView(viewing)
    load()
  }

  const hasFilters = search || statusFilter !== 'all' || categoryFilter || methodFilter || dateFrom || dateTo

  // ---------- export doc ----------
  const registerDoc = reportDoc({
    title: 'Expense Register',
    subtitle: 'Money out — bills, wages & running costs',
    landscape: true,
    meta: [
      ...(statusFilter !== 'all' ? [['Status', statusFilter]] : []),
      ...(categoryFilter ? [['Category', categories.find(c => String(c.id) === categoryFilter)?.name || categoryFilter]] : []),
      ...(methodFilter ? [['Method', methodFilter.toUpperCase()]] : []),
      ...(dateFrom || dateTo ? [['Period', `${dateFrom || '…'} to ${dateTo || '…'}`]] : []),
      ['Entries', filtered.length],
      ['Total', `${currency}${filteredTotal.toFixed(2)}`],
    ],
    head: [
      { label: 'EXP #' }, { label: 'Date' }, { label: 'Category' }, { label: 'Payee' },
      { label: 'Bill Ref' }, { label: 'Amount', right: true }, { label: 'Method' }, { label: 'Status' },
    ],
    rows: filtered.map(e => [
      e.expense_number,
      e.expense_date || '—',
      e.category_name || '—',
      e.payee || e.supplier_name || '—',
      e.bill_ref || '—',
      `${currency}${Number(e.amount).toFixed(2)}`,
      e.payment_method.toUpperCase(),
      e.status,
    ]),
    foot: [['Total', '', '', '', '', `${currency}${filteredTotal.toFixed(2)}`, '', '']],
  })

  // ---------- row actions ----------
  const RowActions = ({ e }) => (
    <div className="flex items-center justify-end gap-0.5">
      <button onClick={(ev) => { ev.stopPropagation(); openView(e) }} title="View"
        className="p-1.5 rounded text-slate-500 hover:bg-slate-100 transition-colors"><Eye className="w-4 h-4" /></button>
      {!isCashier && canEdit(e) && (
        <button onClick={(ev) => { ev.stopPropagation(); openEdit(e) }} title="Edit"
          className="p-1.5 rounded text-sky-600 hover:bg-sky-50 transition-colors"><Pencil className="w-4 h-4" /></button>
      )}
      {!isCashier && e.status !== 'paid' && e.status !== 'void' && (
        <button onClick={(ev) => { ev.stopPropagation(); askPaid(e) }} title="Mark paid"
          className="p-1.5 rounded text-emerald-600 hover:bg-emerald-50 transition-colors"><IndianRupee className="w-4 h-4" /></button>
      )}
      {!e.attachment_path && e.status !== 'void' && (
        <button onClick={(ev) => { ev.stopPropagation(); pickAttachment(e.id) }} title="Attach bill photo"
          className="p-1.5 rounded text-violet-600 hover:bg-violet-50 transition-colors"><Paperclip className="w-4 h-4" /></button>
      )}
      {e.attachment_path && (
        <button onClick={(ev) => { ev.stopPropagation(); openAttachment(e.attachment_path) }} title="Open attached bill"
          className="p-1.5 rounded text-violet-700 bg-violet-50 hover:bg-violet-100 transition-colors"><FileText className="w-4 h-4" /></button>
      )}
      {!isCashier && e.status !== 'void' && (
        <button onClick={(ev) => { ev.stopPropagation(); setVoiding({ expense: e, reason: '' }) }} title="Void expense"
          className="p-1.5 rounded text-red-500 hover:bg-red-50 transition-colors"><XCircle className="w-4 h-4" /></button>
      )}
      {!isCashier && e.status === 'recorded' && (
        <button onClick={(ev) => { ev.stopPropagation(); askDelete(e) }} title="Delete"
          className="p-1.5 rounded text-red-500 hover:bg-red-50 transition-colors"><Trash2 className="w-4 h-4" /></button>
      )}
    </div>
  )

  return (
    <div className="flex flex-col h-full">
      <TopBar title="Expenses" subtitle="money out — bills, wages & running costs"
        actions={
          <div className="flex items-center gap-2">
            <ExportMenu doc={registerDoc} dateTag={today} />
            <Button size="sm" icon={Plus} onClick={() => setForm(emptyForm())}>Add Expense</Button>
          </div>
        }
      />

      <div className="flex-1 overflow-y-auto p-4">
        <div className="max-w-7xl mx-auto space-y-3">

          {/* Summary chips — rose accent = money out */}
          <div className="flex flex-wrap gap-2">
            {[
              { label: 'Today', value: summary?.today_total, cls: 'bg-amber-50 border-amber-200 text-amber-700' },
              { label: 'This Month', value: summary?.month_total, cls: 'bg-rose-50 border-rose-200 text-rose-700' },
              { label: 'Pending', value: summary?.pending_total, cls: 'bg-orange-50 border-orange-200 text-orange-700' },
              { label: 'Cash Out Today', value: summary?.cash_today, cls: 'bg-violet-50 border-violet-200 text-violet-700' },
            ].map(c => (
              <div key={c.label} className={`px-3 py-2 rounded-lg border ${c.cls}`}>
                <div className="text-[9px] font-extrabold uppercase tracking-wider opacity-80">{c.label}</div>
                <div className="text-sm font-extrabold tabular-nums">{currency}{Number(c.value || 0).toFixed(2)}</div>
              </div>
            ))}
            <div className="px-3 py-2 rounded-lg border bg-slate-50 border-slate-200 text-slate-600">
              <div className="text-[9px] font-extrabold uppercase tracking-wider opacity-80">Entries</div>
              <div className="text-sm font-extrabold tabular-nums">{summary?.count ?? '—'}</div>
            </div>
          </div>

          {/* Filters */}
          <div className="rounded-xl border border-gray-200 bg-white px-4 py-3 flex flex-wrap items-center gap-2">
            <div className="relative w-56">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
              <input value={search} onChange={e => setSearch(e.target.value)}
                placeholder="Payee, bill ref, category…"
                className="w-full pl-8 pr-3 py-1.5 text-xs border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400" />
            </div>
            <div className="flex items-center gap-1">
              {['all', 'recorded', 'pending', 'paid', 'void'].map(s => (
                <button key={s} onClick={() => setStatusFilter(s)}
                  className={`px-2.5 py-1 rounded-full text-[10px] font-bold transition-colors ${
                    statusFilter === s ? 'bg-amber-500 text-white' : 'bg-gray-100 text-gray-500 hover:bg-gray-200'}`}>
                  {s === 'all' ? 'All' : s.charAt(0).toUpperCase() + s.slice(1)}
                </button>
              ))}
            </div>
            <select value={categoryFilter} onChange={e => setCategoryFilter(e.target.value)}
              className="text-xs border border-gray-200 rounded-lg px-2 py-1.5 bg-white focus:outline-none focus:ring-2 focus:ring-amber-400 max-w-[150px]">
              <option value="">All categories</option>
              {categories.filter(c => c.is_active).map(c => <option key={c.id} value={String(c.id)}>{c.name}</option>)}
            </select>
            <select value={methodFilter} onChange={e => setMethodFilter(e.target.value)}
              className="text-xs border border-gray-200 rounded-lg px-2 py-1.5 bg-white focus:outline-none focus:ring-2 focus:ring-amber-400">
              <option value="">All methods</option>
              {METHODS.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
            </select>
            <div className="flex items-center gap-1 text-xs text-gray-500">
              <input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)}
                className="border border-gray-200 rounded-lg px-1.5 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-amber-400" />
              <span>–</span>
              <input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)}
                className="border border-gray-200 rounded-lg px-1.5 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-amber-400" />
            </div>
            {hasFilters && (
              <button onClick={() => { setSearch(''); setStatusFilter('all'); setCategoryFilter(''); setMethodFilter(''); setDateFrom(''); setDateTo('') }}
                className="text-[11px] font-semibold text-amber-600 hover:text-amber-700">Clear</button>
            )}
            <span className="flex-1" />
            <div className="flex items-center gap-1.5">
              <span className="px-2 py-0.5 rounded text-[10px] font-extrabold bg-slate-100 text-slate-600 border border-slate-200">{filtered.length} ENTR{filtered.length !== 1 ? 'IES' : 'Y'}</span>
              <span className="px-2 py-0.5 rounded text-[10px] font-extrabold bg-rose-50 text-rose-700 border border-rose-200">{currency}{filteredTotal.toFixed(2)}</span>
            </div>
          </div>

          {/* Table */}
          <div className="rounded-xl border border-gray-200 bg-white overflow-hidden">
            {loading ? (
              <div className="flex items-center justify-center h-48"><div className="w-6 h-6 border-2 border-amber-500/30 border-t-amber-500 rounded-full animate-spin" /></div>
            ) : filtered.length === 0 ? (
              <div className="p-6">
                <EmptyState icon={Wallet} title="No expenses recorded"
                  description="Record every rupee going out — bills, wages, utilities, petty cash."
                  action={() => setForm(emptyForm())} actionLabel="Add First Expense" actionIcon={Plus} />
              </div>
            ) : (
              <table className="w-full">
                <thead>
                  <tr className="bg-slate-700 text-white">
                    {['EXP #', 'Date', 'Category', 'Payee', 'Bill Ref', 'Amount', 'Method', 'Status', ''].map((h, i) => (
                      <th key={i} className={`px-3 py-2.5 text-[10px] font-extrabold uppercase tracking-wider sticky top-0 bg-slate-700 z-10 ${h === 'Amount' ? 'text-right' : 'text-left'}`}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {filtered.map(e => (
                    <tr key={e.id} onClick={() => openView(e)} className={`hover:bg-rose-50/40 cursor-pointer ${e.status === 'void' ? 'opacity-50' : ''}`}>
                      <td className="px-3 py-2.5">
                        <span className="text-[12.5px] font-bold text-rose-700 font-mono">{e.expense_number}</span>
                      </td>
                      <td className="px-3 py-2.5 text-xs text-gray-500 whitespace-nowrap">{e.expense_date || '—'}</td>
                      <td className="px-3 py-2.5">
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-700">{e.category_name || '—'}</span>
                      </td>
                      <td className="px-3 py-2.5 text-xs font-semibold text-gray-800">
                        {e.payee || e.supplier_name || '—'}
                        {e.notes && <div className="text-[10px] font-normal text-gray-400 truncate max-w-[180px]">{e.notes}</div>}
                      </td>
                      <td className="px-3 py-2.5 text-xs font-mono text-gray-600">{e.bill_ref || '—'}</td>
                      <td className="px-3 py-2.5 text-right text-xs font-extrabold text-gray-900 tabular-nums">
                        {e.status === 'void' ? <s>{currency}{Number(e.amount).toFixed(2)}</s> : `${currency}${Number(e.amount).toFixed(2)}`}
                      </td>
                      <td className="px-3 py-2.5"><PaymentBadge method={e.payment_method} /></td>
                      <td className="px-3 py-2.5"><ExpStatusBadge status={e.status} /></td>
                      <td className="px-3 py-2.5"><RowActions e={e} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>

      {/* ============ ADD / EDIT MODAL ============ */}
      <Modal isOpen={!!form} onClose={() => setForm(null)} onEnter={saveForm}
        title={form?.id ? `Edit ${expenses.find(e => e.id === form.id)?.expense_number || 'Expense'}` : 'Add Expense'}
        size="lg"
        footer={<>
          <Button variant="secondary" onClick={() => setForm(null)}>{t('common.cancel')}</Button>
          <Button onClick={saveForm} disabled={actionLoading} loading={actionLoading}>{form?.id ? 'Save Changes' : 'Save Expense'}</Button>
        </>}
      >
        {form && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <Input label="Date" type="date" value={form.expense_date} onChange={e => setForm(f => ({ ...f, expense_date: e.target.value }))} />
              <div>
                <Select label="Category" value={form.category_id} onChange={e => setForm(f => ({ ...f, category_id: e.target.value }))}>
                  <option value="">Pick category…</option>
                  {categories.filter(c => c.is_active).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </Select>
                <div className="flex items-center gap-1.5 mt-1.5">
                  <input value={newCategory} onChange={e => setNewCategory(e.target.value)}
                    placeholder="+ New category" onKeyDown={e => { if (e.key === 'Enter') { e.stopPropagation(); addCategory() } }}
                    className="flex-1 px-2 py-1 text-[11px] border border-dashed border-gray-300 rounded-lg focus:outline-none focus:border-amber-400" />
                  {newCategory.trim() && (
                    <button onClick={addCategory} className="text-[10px] font-extrabold text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1 hover:bg-amber-100">Add</button>
                  )}
                </div>
              </div>
              <Input label="Payee / Paid To" value={form.payee} onChange={e => setForm(f => ({ ...f, payee: e.target.value }))}
                placeholder="e.g. MSEB, Ramesh (staff), landlord" />
              <Select label="Link Supplier (optional)" value={form.supplier_id} onChange={e => setForm(f => ({ ...f, supplier_id: e.target.value }))}>
                <option value="">None</option>
                {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
              <div>
                <Input label={`Amount (${currency})`} type="number" min="0" step="0.01" value={form.amount}
                  onChange={e => setForm(f => ({ ...f, amount: e.target.value }))} autoFocus />
                {Number(form.amount) > 10000 && form.payment_method === 'cash' && (
                  <p className="flex items-center gap-1 text-[10px] font-semibold text-amber-700 mt-1">
                    <AlertTriangle className="w-3 h-3" /> Cash &gt; ₹10,000/day to one payee isn't IT-deductible (40A(3))
                  </p>
                )}
              </div>
              <Input label="Bill / Voucher Ref" value={form.bill_ref} onChange={e => setForm(f => ({ ...f, bill_ref: e.target.value }))}
                placeholder="Vendor bill no. (optional)" />
            </div>

            <div>
              <label className="text-sm font-semibold text-gray-700 block mb-1.5">Payment Method</label>
              <div className="flex gap-1.5 flex-wrap">
                {METHODS.map(m => (
                  <button key={m.value} type="button" onClick={() => setForm(f => ({ ...f, payment_method: m.value }))}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-bold border transition-colors ${
                      form.payment_method === m.value
                        ? 'bg-amber-500 border-amber-500 text-white'
                        : 'bg-white border-gray-200 text-gray-600 hover:border-amber-300'}`}>
                    {m.label}
                  </button>
                ))}
              </div>
              {form.payment_method === 'cash' && (
                <p className="text-[10px] text-violet-600 font-semibold mt-1.5">
                  Cash expenses auto-link to the open shift and reduce day-close expected cash.
                </p>
              )}
            </div>

            <div>
              <label className="text-sm font-semibold text-gray-700 block mb-1.5">Status</label>
              <div className="flex gap-1.5">
                {['recorded', 'pending'].map(s => (
                  <button key={s} type="button" onClick={() => setForm(f => ({ ...f, status: s }))}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-bold border transition-colors ${
                      form.status === s
                        ? s === 'pending' ? 'bg-orange-500 border-orange-500 text-white' : 'bg-slate-600 border-slate-600 text-white'
                        : 'bg-white border-gray-200 text-gray-600 hover:border-amber-300'}`}>
                    {s === 'recorded' ? 'Paid / Recorded' : 'Pending (pay later)'}
                  </button>
                ))}
              </div>
            </div>

            <Textarea label="Notes" rows={2} value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))}
              placeholder="Purpose, period covered, anything to remember…" />

            {/* Attachment */}
            <div>
              <label className="text-sm font-semibold text-gray-700 block mb-1.5">Bill / Receipt Photo or PDF</label>
              {form.attachment_path ? (
                <div className="flex items-center gap-2 px-3 py-2 bg-violet-50 border border-violet-200 rounded-lg">
                  <Paperclip className="w-4 h-4 text-violet-600" />
                  <span className="text-xs font-semibold text-violet-800 truncate flex-1">{form.attachment_path}</span>
                  {form.id && (
                    <button onClick={() => openAttachment(form.attachment_path)}
                      className="text-[10px] font-extrabold text-violet-700 hover:text-violet-900">Open</button>
                  )}
                  <button onClick={() => setForm(f => ({ ...f, attachment_path: '' }))}
                    className="text-[10px] font-extrabold text-red-500 hover:text-red-700">Remove</button>
                </div>
              ) : (
                <button type="button" onClick={() => pickAttachment(form.id || null)} disabled={attachBusy}
                  className="w-full flex items-center justify-center gap-2 px-3 py-2.5 border border-dashed border-violet-300 rounded-lg text-xs font-bold text-violet-600 hover:bg-violet-50 transition-colors">
                  <Paperclip className="w-4 h-4" />
                  {attachBusy ? 'Copying…' : form.id ? 'Attach Bill / Receipt' : 'Pick File (attached after save)'}
                </button>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* ============ VIEW MODAL ============ */}
      <Modal isOpen={!!viewing} onClose={() => setViewing(null)} size="xl"
        title={viewing ? `${viewing.expense_number} — ${viewing.category_name || 'Expense'}` : ''}
        footer={viewing && (
          <div className="flex items-center gap-2 w-full">
            <ExpStatusBadge status={viewing.status} />
            <span className="flex-1" />
            {!isCashier && canEdit(viewing) && (
              <Button variant="secondary" size="sm" icon={Pencil} onClick={() => { setViewing(null); openEdit(viewing) }}>Edit</Button>
            )}
            {!isCashier && viewing.status !== 'paid' && viewing.status !== 'void' && (
              <Button size="sm" icon={IndianRupee} onClick={() => askPaid(viewing)}>Mark Paid</Button>
            )}
            {!isCashier && viewing.status !== 'void' && (
              <Button variant="danger" size="sm" icon={XCircle} onClick={() => setVoiding({ expense: viewing, reason: '' })}>Void</Button>
            )}
          </div>
        )}
      >
        {viewing && (
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-3 text-sm">
              <div><span className="text-[10px] font-bold text-gray-400 uppercase">Amount</span>
                <div className="text-lg font-extrabold text-rose-700 tabular-nums">{currency}{Number(viewing.amount).toFixed(2)}</div></div>
              <div><span className="text-[10px] font-bold text-gray-400 uppercase">Date</span><div className="font-bold">{viewing.expense_date}</div></div>
              <div><span className="text-[10px] font-bold text-gray-400 uppercase">Method</span><div><PaymentBadge method={viewing.payment_method} /></div></div>
              <div><span className="text-[10px] font-bold text-gray-400 uppercase">Payee</span><div className="font-bold">{viewing.payee || '—'}</div></div>
              <div><span className="text-[10px] font-bold text-gray-400 uppercase">Supplier</span><div className="font-bold">{viewing.supplier_name || '—'}</div></div>
              <div><span className="text-[10px] font-bold text-gray-400 uppercase">Bill Ref</span><div className="font-bold font-mono">{viewing.bill_ref || '—'}</div></div>
              <div><span className="text-[10px] font-bold text-gray-400 uppercase">Recorded By</span><div className="font-semibold">{viewing.created_by_name || '—'} · {(viewing.created_at || '').slice(0, 16)}</div></div>
              {viewing.shift_id && <div><span className="text-[10px] font-bold text-gray-400 uppercase">Shift</span><div className="font-semibold">#{viewing.shift_id} (till cash)</div></div>}
              {viewing.notes && <div className="col-span-3"><span className="text-[10px] font-bold text-gray-400 uppercase">Notes</span><div className="font-semibold text-gray-700">{viewing.notes}</div></div>}
            </div>

            {viewing.status === 'void' && (
              <div className="text-[11px] font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                Voided{viewing.voided_at ? ` on ${viewing.voided_at.slice(0, 16)}` : ''}{viewing.voided_by_name ? ` by ${viewing.voided_by_name}` : ''}
                {viewing.void_reason ? ` — ${viewing.void_reason}` : ''}. Excluded from all totals.
              </div>
            )}
            {viewing.status === 'pending' && (
              <div className="text-[11px] font-semibold text-orange-700 bg-orange-50 border border-orange-200 rounded-lg px-3 py-2">
                Pending — not yet paid. Mark Paid when the money actually leaves.
              </div>
            )}

            {/* Attachment */}
            {viewing.attachment_path ? (
              <div className="flex items-center gap-2 px-3 py-2.5 bg-violet-50 border border-violet-200 rounded-lg">
                <Paperclip className="w-4 h-4 text-violet-600" />
                <span className="text-xs font-semibold text-violet-800 truncate flex-1">{viewing.attachment_path}</span>
                <Button variant="secondary" size="sm" onClick={() => openAttachment(viewing.attachment_path)}>Open</Button>
                {!isCashier && viewing.status !== 'void' && (
                  <Button variant="danger" size="sm" onClick={() => removeAttachment(viewing.id)}>Remove</Button>
                )}
              </div>
            ) : viewing.status !== 'void' && (
              <button onClick={() => pickAttachment(viewing.id)} disabled={attachBusy}
                className="w-full flex items-center justify-center gap-2 px-3 py-2.5 border border-dashed border-violet-300 rounded-lg text-xs font-bold text-violet-600 hover:bg-violet-50 transition-colors">
                <Paperclip className="w-4 h-4" /> {attachBusy ? 'Copying…' : 'Attach Bill / Receipt'}
              </button>
            )}
          </div>
        )}
      </Modal>

      {/* ============ VOID MODAL ============ */}
      <Modal isOpen={!!voiding} onClose={() => setVoiding(null)} size="sm"
        title={`Void ${voiding?.expense?.expense_number || ''}?`}
        footer={<>
          <Button variant="secondary" onClick={() => setVoiding(null)}>{t('common.cancel')}</Button>
          <Button variant="danger" onClick={() => doStatus(voiding.expense.id, 'void', 'Expense voided', voiding.reason)}
            disabled={actionLoading || !voiding?.reason?.trim()}>Void Expense</Button>
        </>}
      >
        {voiding && (
          <div className="space-y-3">
            <p className="text-sm text-gray-600">
              {currency}{Number(voiding.expense.amount).toFixed(2)} to <b>{voiding.expense.payee || voiding.expense.supplier_name}</b>.
              Voided expenses stay in the register but are excluded from all totals and shift cash.
            </p>
            <Textarea label="Reason (required)" rows={2} value={voiding.reason}
              onChange={e => setVoiding(v => ({ ...v, reason: e.target.value }))}
              placeholder="e.g. entered twice, wrong amount…" autoFocus />
          </div>
        )}
      </Modal>

      {/* ============ CONFIRM DIALOG ============ */}
      <ConfirmDialog isOpen={!!confirm} onClose={() => setConfirm(null)} onConfirm={confirm?.run}
        title={confirm?.title} message={confirm?.message} confirmLabel={confirm?.label} loading={actionLoading} />
    </div>
  )
}
