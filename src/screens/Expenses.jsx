import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import { useServiceChanged } from '../hooks/useServiceChanged'
import { useNavigate } from 'react-router-dom'
import {
  Wallet, Plus, Search, Eye, Pencil, Trash2, XCircle,
  Paperclip, IndianRupee, AlertTriangle, FileText,
  Users, UserPlus, Repeat, CheckCircle2, Clock, Pause, Play, ChefHat, Zap,
  PieChart
} from 'lucide-react'
import { TopBar } from '../components/TopBar'
import { Button } from '../components/shared/Button'
import { EmptyState } from '../components/EmptyState'
import { Modal, ConfirmDialog } from '../components/Modal'
import { PinConfirmModal } from '../components/PinConfirmModal'
import { Input, Select, Textarea } from '../components/shared/Input'
import { Badge } from '../components/shared/Badge'
import { PaymentBadge } from '../components/shared/PaymentBadge'
import { useToast } from '../components/Toast'
import { useAuthStore } from '../store/authStore'
import { useSettingsStore } from '../store/settingsStore'
import { useT } from '../hooks/useT'
import { ExportMenu } from '../components/reports/ExportMenu'
import { reportDoc } from '../utils/reportDoc'
import { format, startOfWeek, endOfWeek, startOfMonth, endOfMonth, subMonths } from 'date-fns'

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
  category_id: '', payee: '', supplier_id: '', staff_id: '',
  amount: '', payment_method: 'cash', status: 'recorded',
  bill_ref: '', notes: '', attachment_path: '',
  bank_account: '', ifsc: '', upi_id: '', txn_ref: '',
})

const GROUPS = ['staff', 'kitchen', 'premises', 'admin', 'finance']
// Quick-entry group tiles — same groups the reports pivot on, so the word
// the cashier taps is the word the accountant reads.
const GROUP_TILES = [
  { grp: 'staff',    label: 'People',   icon: Users },
  { grp: 'kitchen',  label: 'Kitchen',  icon: ChefHat },
  { grp: 'premises', label: 'Premises', icon: Zap },
  { grp: 'admin',    label: 'Admin',    icon: FileText },
  { grp: 'finance',  label: 'Money',    icon: Wallet },
]
const STAFF_ROLES = ['Cook', 'Waiter', 'Cleaner', 'Helper', 'Driver', 'Manager']
const emptyStaffForm = () => ({ id: null, name: '', role_label: '', phone: '', joined_on: '', pay_type: 'monthly', monthly_salary: '', daily_rate: '', is_active: 1, user_id: '' })
const emptyTplForm = () => ({ name: '', category_id: '', staff_id: '', payee: '', amount: '', recur: 'monthly', day_of_month: '1' })

export function Expenses() {
  const toast = useToast()
  const t = useT()
  const navigate = useNavigate()
  const { user } = useAuthStore()
  const currency = useSettingsStore(s => s.currency())
  const today = format(new Date(), 'yyyy-MM-dd')
  const isCashier = user?.role === 'cashier'

  const [expenses, setExpenses] = useState([])
  const [categories, setCategories] = useState([])
  const [suppliers, setSuppliers] = useState([])
  const [summary, setSummary] = useState(null)
  const [staffList, setStaffList] = useState([])
  const [loginUsers, setLoginUsers] = useState([])
  const [templates, setTemplates] = useState([])
  const [drawerNow, setDrawerNow] = useState(null)
  const [loading, setLoading] = useState(true)

  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [categoryFilter, setCategoryFilter] = useState('')
  const [methodFilter, setMethodFilter] = useState('')
  const [groupFilter, setGroupFilter] = useState('')
  const [staffFilter, setStaffFilter] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [salaryDay, setSalaryDay] = useState(1)      // pay day of month (this client: 5th)
  const [staffForm, setStaffForm] = useState(null)   // add/edit staff
  const [tplForm, setTplForm] = useState(null)       // add regular expense
  const [postingTpl, setPostingTpl] = useState(null) // { tpl, amount } confirm
  const [showStaff, setShowStaff] = useState(true)
  const [showRegular, setShowRegular] = useState(true)

  const [form, setForm] = useState(null)          // add/edit modal
  const [newCategory, setNewCategory] = useState('')
  const [newCategoryGrp, setNewCategoryGrp] = useState('admin')
  const [viewing, setViewing] = useState(null)
  const [voiding, setVoiding] = useState(null)    // { expense, reason }
  const [payModal, setPayModal] = useState(null)  // { expense, paid_date, bank fields }
  const [confirm, setConfirm] = useState(null)      // { title, message, label, run }
  const [delTarget, setDelTarget] = useState(null)  // expense — delete runs via PinConfirmModal
  const [delPinErr, setDelPinErr] = useState('')
  const [actionLoading, setActionLoading] = useState(false)
  const [attachBusy, setAttachBusy] = useState(false)

  // Simple view = the daily path (quick add + due + today); Register view =
  // the full filtered register for reconciliation. Persisted per machine.
  const [simpleView, setSimpleView] = useState(() => {
    try { return localStorage.getItem('exp_simple_view') !== '0' } catch (_) { return true }
  })
  const toggleSimpleView = () => setSimpleView(v => {
    try { localStorage.setItem('exp_simple_view', v ? '0' : '1') } catch (_) {}
    return !v
  })
  const [quick, setQuick] = useState({ grp: null, category_id: '', staff_id: '', payee: '', amount: '', method: 'cash' })
  const [showReport, setShowReport] = useState(false)
  const [repPeriod, setRepPeriod] = useState('month')
  const payeeRef = useRef(null)
  const amountRef = useRef(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [e, c, s, sum, st, tp] = await Promise.all([
        window.api.expenses.getAll(),
        window.api.expenses.getCategories(),
        window.api.purchases.getSuppliers(),
        window.api.expenses.getSummary(),
        window.api.staff?.list?.() || Promise.resolve([]),
        window.api.expenses.templates?.() || Promise.resolve([]),
      ])
      // Gated reads return { success:false, ... } on deny — truthy objects,
      // so || [] is NOT a guard; Array.isArray is.
      const denied = [e, c, s, sum, st, tp].find(r => r && r.success === false)
      if (denied) toast.error(denied.error || 'Insufficient permission for this action')
      setExpenses(Array.isArray(e) ? e : []); setCategories(Array.isArray(c) ? c : [])
      setSuppliers(Array.isArray(s) ? s : []); setSummary(sum && sum.success !== false ? sum : null)
      setStaffList(Array.isArray(st) ? st : []); setTemplates(Array.isArray(tp) ? tp : [])
      try { setSalaryDay(await window.api.staff?.getSalaryDay?.() || 1) } catch (_) {}
      // users:getAll is owner/manager only — don't fail Expenses for cashiers
      try {
        const users = await window.api.users?.getAll?.()
        setLoginUsers((users || []).filter(u => u.is_active !== 0))
      } catch (_) {
        setLoginUsers([])
      }
      // Live drawer figure — same inputs as EOD (float + cash sales − cash out).
      try {
        const sh = await window.api.shifts.getCurrent()
        if (sh?.id) {
          const stats = await window.api.shifts.getStats(sh.id)
          setDrawerNow((Number(sh.opening_cash) || 0) + (Number(stats?.cash_sales) || 0) - (Number(stats?.cash_expenses) || 0))
        } else setDrawerNow(null)
      } catch (_) { setDrawerNow(null) }
    } catch (err) {
      toast.error(err?.message || t('exp.failedLoad'))
    } finally {
      setLoading(false)
    }
  }, [toast])

  useEffect(() => { load() }, [])

  // Expense + bill writes broadcast service-changed (LAN included) — reload so
  // an entry posted on another screen/PC lands here instantly, not on remount.
  useServiceChanged(load)

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return expenses.filter(e => {
      if (q && !`${e.expense_number} ${e.payee} ${e.supplier_name || ''} ${e.category_name || ''} ${e.bill_ref} ${e.notes}`.toLowerCase().includes(q)) return false
      if (statusFilter !== 'all' && e.status !== statusFilter) return false
      if (categoryFilter && String(e.category_id) !== categoryFilter) return false
      if (methodFilter && e.payment_method !== methodFilter) return false
      if (groupFilter && (e.category_grp || 'admin') !== groupFilter) return false
      if (staffFilter && String(e.staff_id) !== staffFilter) return false
      if (dateFrom && (e.expense_date || '') < dateFrom) return false
      if (dateTo && (e.expense_date || '') > dateTo) return false
      return true
    })
  }, [expenses, search, statusFilter, categoryFilter, methodFilter, groupFilter, staffFilter, dateFrom, dateTo])

  const filteredTotal = useMemo(
    () => filtered.reduce((a, e) => a + (e.status !== 'void' ? Number(e.amount) || 0 : 0), 0),
    [filtered])

  // ---------- money report — the organized money-out view ----------
  // Everything below derives client-side from `expenses`, `templates` and
  // `staffList` — no new backend reads. Void rows are excluded everywhere.
  const REP_PERIODS = [
    { key: 'today', label: 'Today' },
    { key: 'week', label: 'This week' },
    { key: 'month', label: 'This month' },
    { key: 'last', label: 'Last month' },
    { key: 'all', label: 'All time' },
  ]
  const repRange = useMemo(() => {
    const d = new Date()
    const f = (x) => format(x, 'yyyy-MM-dd')
    switch (repPeriod) {
      case 'today': return [today, today]
      case 'week': return [f(startOfWeek(d, { weekStartsOn: 1 })), f(endOfWeek(d, { weekStartsOn: 1 }))]
      case 'last': { const lm = subMonths(d, 1); return [f(startOfMonth(lm)), f(endOfMonth(lm))] }
      case 'all': return ['', '']
      default: return [f(startOfMonth(d)), f(endOfMonth(d))]
    }
  }, [repPeriod, today])
  const repRangeLabel = useMemo(() => {
    if (repPeriod === 'all') return t('exp.p_all')
    if (repRange[0] === repRange[1]) return repRange[0]
    return `${repRange[0]} → ${repRange[1]}`
  }, [repPeriod, repRange, t])
  const repRows = useMemo(
    () => expenses.filter(e => e.status !== 'void'
      && (!repRange[0] || (e.expense_date || '') >= repRange[0])
      && (!repRange[1] || (e.expense_date || '') <= repRange[1])),
    [expenses, repRange])
  const repSum = (rows) => rows.reduce((a, e) => a + (Number(e.amount) || 0), 0)
  const repTotal = useMemo(() => repSum(repRows), [repRows])
  const repPaid = useMemo(() => repSum(repRows.filter(e => e.status === 'paid')), [repRows])
  const repPendingRows = useMemo(() => repRows.filter(e => e.status === 'pending').sort((a, b) => (a.expense_date || '').localeCompare(b.expense_date || '')), [repRows])
  const repPendingTotal = useMemo(() => repSum(repPendingRows), [repPendingRows])
  const repGroups = useMemo(() => {
    const m = {}
    repRows.forEach(e => { const g = e.category_grp || 'admin'; m[g] = (m[g] || 0) + (Number(e.amount) || 0) })
    return GROUP_TILES.map(gt => ({ ...gt, amt: m[gt.grp] || 0 })).filter(g => g.amt > 0).sort((a, b) => b.amt - a.amt)
  }, [repRows])
  const repMethods = useMemo(() => {
    const m = {}
    repRows.forEach(e => { m[e.payment_method] = (m[e.payment_method] || 0) + (Number(e.amount) || 0) })
    return METHODS.map(mm => ({ ...mm, amt: m[mm.value] || 0 }))
  }, [repRows])
  const repPayees = useMemo(() => {
    const m = {}
    repRows.forEach(e => { const k = e.payee || e.staff_name || e.supplier_name || '—'; m[k] = (m[k] || 0) + (Number(e.amount) || 0) })
    return Object.entries(m).map(([name, amt]) => ({ name, amt })).sort((a, b) => b.amt - a.amt).slice(0, 6)
  }, [repRows])
  const repDays = useMemo(() => {
    const m = {}
    repRows.forEach(e => { const k = e.expense_date || ''; m[k] = (m[k] || 0) + (Number(e.amount) || 0) })
    return Object.entries(m).map(([date, amt]) => ({ date, amt })).sort((a, b) => a.date.localeCompare(b.date))
  }, [repRows])
  const repDaysMax = useMemo(() => Math.max(1, ...repDays.map(d => d.amt)), [repDays])
  const repGroupMax = useMemo(() => Math.max(1, ...repGroups.map(g => g.amt)), [repGroups])
  const repDoc = useMemo(() => reportDoc({
    title: 'Money Out Report',
    subtitle: 'Expenses — bills, wages & running costs',
    landscape: true,
    meta: [
      ['Period', repRangeLabel],
      ['Entries', repRows.length],
      ['Total', `${currency}${repTotal.toFixed(2)}`],
      ['Paid', `${currency}${repPaid.toFixed(2)}`],
      ['Pending', `${currency}${repPendingTotal.toFixed(2)}`],
    ],
    head: [
      { label: 'EXP #' }, { label: 'Date' }, { label: 'Category' }, { label: 'Group' }, { label: 'Payee' },
      { label: 'Amount', right: true }, { label: 'Method' }, { label: 'Status' },
    ],
    rows: repRows.map(e => [
      e.expense_number, e.expense_date || '—', e.category_name || '—',
      (e.category_grp || 'admin').toUpperCase(),
      e.payee || e.staff_name || e.supplier_name || '—',
      `${currency}${Number(e.amount).toFixed(2)}`, e.payment_method.toUpperCase(), e.status,
    ]),
    foot: [['Total', '', '', '', '', `${currency}${repTotal.toFixed(2)}`, '', '']],
  }), [repRows, repRangeLabel, repTotal, repPaid, repPendingTotal, currency])

  // Quick-add helpers — categories of the picked group, recurring items
  // still due, and today's rows for the simple list.
  const quickCats = useMemo(
    () => categories.filter(c => c.is_active && (c.grp || 'admin') === quick.grp),
    [categories, quick.grp])
  const dueTpls = useMemo(() => templates.filter(t => t.is_active && !t.posted), [templates])
  const todayRows = useMemo(
    () => expenses.filter(e => e.expense_date === today).sort((a, b) => b.id - a.id),
    [expenses, today])
  const todayTotal = useMemo(
    () => todayRows.reduce((a, e) => a + (e.status !== 'void' ? Number(e.amount) || 0 : 0), 0),
    [todayRows])

  const openView = async (e) => {
    const full = await window.api.expenses.getById(e.id)
    if (full) setViewing(full)
  }

  // ---------- actions ----------
  const doStatus = async (id, status, msg, voidReason, opts) => {
    setActionLoading(true)
    const r = await window.api.expenses.updateStatus(id, status, user?.id, voidReason, opts)
    setActionLoading(false)
    if (!r.success) { toast.error(r.error); return }
    toast.success(msg)
    setConfirm(null); setViewing(null); setVoiding(null); setPayModal(null)
    load()
  }

  const doDelete = async (id, pin) => {
    setActionLoading(true)
    const r = await window.api.expenses.delete(id, pin)
    setActionLoading(false)
    if (!r.success) { setDelPinErr(r.error || 'Delete failed'); return }
    setDelPinErr('')
    toast.success(t('exp.expenseDeleted'))
    setDelTarget(null); setViewing(null)
    load()
  }

  // Mark Paid = capture HOW + WHEN the money left — method, pay date and
  // transfer refs at pay time, not a blind status flip. 'credit' was the
  // intent; the real method is chosen here (defaults to cash — pending
  // payables are most often settled from the drawer).
  const askPaid = (e) => setPayModal({
    expense: e, paid_date: today,
    method: e.payment_method !== 'credit' ? e.payment_method : 'cash',
    bank_account: e.bank_account || '', ifsc: e.ifsc || '',
    upi_id: e.upi_id || '', txn_ref: e.txn_ref || '',
  })

  const confirmPaid = () => doStatus(payModal.expense.id, 'paid', 'Expense marked paid', '', {
    payment_method: payModal.method,
    paid_date: payModal.paid_date,
    bank_account: payModal.bank_account,
    ifsc: payModal.ifsc,
    upi_id: payModal.upi_id,
    txn_ref: payModal.txn_ref,
  })

  const askDelete = (e) => { setDelPinErr(''); setDelTarget(e) }

  const canEdit = (e) => e.status === 'recorded' || e.status === 'pending'

  const openEdit = (e) => setForm({
    id: e.id, expense_date: e.expense_date, category_id: e.category_id || '',
    payee: e.payee || '', supplier_id: e.supplier_id || '', staff_id: e.staff_id || '',
    amount: String(e.amount), payment_method: e.payment_method,
    status: e.status, bill_ref: e.bill_ref || '', notes: e.notes || '',
    attachment_path: e.attachment_path || '',
    bank_account: e.bank_account || '', ifsc: e.ifsc || '',
    upi_id: e.upi_id || '', txn_ref: e.txn_ref || '',
  })

  const saveForm = async () => {
    const amount = parseFloat(form.amount)
    if (!(amount > 0)) { toast.error(t('exp.enterValidAmount')); return }
    if (!form.payee.trim() && !form.supplier_id && !form.staff_id) { toast.error(t('exp.enterPayee')); return }
    if (!form.category_id) { toast.error(t('exp.pickCategory')); return }
    setActionLoading(true)
    const payload = {
      expense_date: form.expense_date,
      category_id: Number(form.category_id),
      payee: form.payee.trim(),
      supplier_id: form.supplier_id ? Number(form.supplier_id) : null,
      staff_id: form.staff_id ? Number(form.staff_id) : null,
      amount,
      payment_method: form.payment_method,
      status: form.status,
      bill_ref: form.bill_ref.trim(),
      notes: form.notes.trim(),
      attachment_path: form.attachment_path,
      bank_account: form.bank_account?.trim() || '',
      ifsc: form.ifsc?.trim() || '',
      upi_id: form.upi_id?.trim() || '',
      txn_ref: form.txn_ref?.trim() || '',
      created_by: user?.id,
    }
    const r = form.id
      ? await window.api.expenses.update(form.id, payload)
      : await window.api.expenses.create(payload)
    setActionLoading(false)
    if (!r.success) { toast.error(r.error); return }
    toast.success(form.id ? t('exp.expenseUpdated') : `${t('exp.expensePrefix')} ${r.expense_number || ''} ${t('exp.savedWord')}`)
    setForm(null); setNewCategory('')
    load()
  }

  // Quick save — the daily path. Money already left, so cash/UPI/card/bank
  // post straight to 'paid' with today's paid_date; credit waits as pending.
  const saveQuick = async () => {
    const amount = parseFloat(quick.amount)
    if (!quick.category_id) { toast.error(t('exp.pickWhatFor')); return }
    if (!(amount > 0)) { toast.error(t('exp.enterAmount')); return }
    if (!quick.payee.trim() && !quick.staff_id) { toast.error(t('exp.whoWasPaid')); return }
    setActionLoading(true)
    const r = await window.api.expenses.create({
      expense_date: today,
      category_id: Number(quick.category_id),
      payee: quick.payee.trim(),
      supplier_id: null,
      staff_id: quick.staff_id ? Number(quick.staff_id) : null,
      amount,
      payment_method: quick.method,
      status: quick.method === 'credit' ? 'pending' : 'paid',
      paid_date: today,
      bill_ref: '', notes: '', attachment_path: '',
      bank_account: '', ifsc: '', upi_id: '', txn_ref: '',
      created_by: user?.id,
    })
    setActionLoading(false)
    if (!r.success) { toast.error(r.error); return }
    toast.success(`${currency}${amount.toFixed(0)} — ${r.expense_number || t('exp.savedWord')}`)
    // Keep the group open — same-kind entries often come in runs.
    setQuick(q => ({ ...q, category_id: '', staff_id: '', payee: '', amount: '' }))
    load()
  }

  const addCategory = async () => {
    const name = newCategory.trim()
    if (!name) return
    const r = await window.api.expenses.addCategory(name, newCategoryGrp)
    if (!r.success) { toast.error(r.error); return }
    setNewCategory(''); setNewCategoryGrp('admin')
    const cats = await window.api.expenses.getCategories()
    setCategories(cats)
    setForm(f => ({ ...f, category_id: String(r.id) }))
  }

  const pickAttachment = async (expenseId) => {
    setAttachBusy(true)
    const r = await window.api.expenses.pickAttachment(expenseId || null)
    setAttachBusy(false)
    if (r?.canceled) return
    if (!r?.success) { toast.error(r?.error || t('exp.attachFailed')); return }
    if (expenseId) {
      toast.success(t('exp.billAttached'))
      if (viewing?.id === expenseId) openView(viewing)
      load()
    } else {
      setForm(f => ({ ...f, attachment_path: r.fileName }))
    }
  }

  const openAttachment = async (fileName) => {
    const r = await window.api.expenses.openAttachment(fileName)
    if (!r?.success) toast.error(r?.error || t('exp.couldNotOpenFile'))
  }

  const removeAttachment = async (expenseId) => {
    const r = await window.api.expenses.removeAttachment(expenseId)
    if (!r.success) { toast.error(r.error); return }
    toast.success(t('exp.attachmentRemoved'))
    if (viewing?.id === expenseId) openView(viewing)
    load()
  }

  const hasFilters = search || statusFilter !== 'all' || categoryFilter || methodFilter || groupFilter || staffFilter || dateFrom || dateTo

  // ---------- staff + regular-expense actions ----------
  const saveStaff = async () => {
    if (!staffForm?.name?.trim()) { toast.error(t('exp.enterName')); return }
    setActionLoading(true)
    const payload = {
      name: staffForm.name.trim(), role_label: staffForm.role_label.trim(),
      phone: staffForm.phone.trim(), joined_on: staffForm.joined_on,
      pay_type: staffForm.pay_type || 'monthly',
      monthly_salary: staffForm.pay_type === 'daily' ? 0 : (parseFloat(staffForm.monthly_salary) || 0),
      daily_rate: staffForm.pay_type === 'daily' ? (parseFloat(staffForm.daily_rate) || 0) : 0,
      is_active: staffForm.is_active ? 1 : 0,
      user_id: staffForm.user_id ? Number(staffForm.user_id) : null,
    }
    const r = staffForm.id
      ? await window.api.staff.update(staffForm.id, payload)
      : await window.api.staff.add(payload)
    setActionLoading(false)
    if (!r.success) { toast.error(r.error); return }
    toast.success(staffForm.id ? t('exp.staffUpdated') : t('exp.staffAdded'))
    setStaffForm(null)
    load()
  }

  const saveTpl = async () => {
    if (!tplForm?.name?.trim()) { toast.error(t('exp.enterName')); return }
    setActionLoading(true)
    const r = await window.api.expenses.addTemplate({
      name: tplForm.name.trim(),
      category_id: tplForm.category_id ? Number(tplForm.category_id) : null,
      staff_id: tplForm.staff_id ? Number(tplForm.staff_id) : null,
      payee: tplForm.payee.trim(),
      amount: parseFloat(tplForm.amount) || 0,
      recur: tplForm.recur,
      day_of_month: parseInt(tplForm.day_of_month) || 1,
    })
    setActionLoading(false)
    if (!r.success) { toast.error(r.error); return }
    toast.success(t('exp.regularAdded'))
    setTplForm(null)
    load()
  }

  // Salary templates post the remaining due — if ₹3,500 in advances already
  // went out this month, the settlement is ₹7,500 not the full ₹11,000.
  const openPostTpl = (tpl) => {
    let amount = tpl.amount > 0 ? String(tpl.amount) : ''
    if (tpl.staff_id) {
      const s = staffList.find(x => x.id === tpl.staff_id)
      const due = Math.max(0, (Number(s?.monthly_salary) || 0) - (Number(s?.paid_this_month) || 0))
      if (s && due < (Number(tpl.amount) || 0)) amount = due > 0 ? String(due) : ''
    }
    setPostingTpl({ tpl, amount, method: 'cash' })
  }

  const postTpl = async () => {
    const tpl = postingTpl?.tpl
    if (!tpl) return
    setActionLoading(true)
    const r = await window.api.expenses.postTemplate(tpl.id, user?.id, { amount: postingTpl.amount, payment_method: postingTpl.method || 'cash' })
    setActionLoading(false)
    if (!r.success) { toast.error(r.error); return }
    toast.success(`${t('exp.postedPrefix')} ${r.expense_number} — ${tpl.name}`)
    setPostingTpl(null)
    load()
  }

  const toggleTpl = async (t) => {
    const r = await window.api.expenses.toggleTemplate(t.id, !t.is_active)
    if (!r.success) { toast.error(r.error); return }
    load()
  }

  // Day-worked mark — tap the staff chip's ✓ at end of day. Idempotent
  // server-side (UNIQUE staff+date); untap removes the mark.
  const markAtt = async (s) => {
    const r = await window.api.staff.markAttendance(s.id, today, !s.present_today, user?.id)
    if (!r?.success) { toast.error(r?.error || t('exp.couldNotMarkDay')); return }
    load()
  }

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
      { label: 'EXP #' }, { label: 'Date' }, { label: 'Paid On' }, { label: 'Category' }, { label: 'Payee' },
      { label: 'Bill Ref' }, { label: 'Txn / UTR' }, { label: 'Amount', right: true }, { label: 'Method' }, { label: 'Status' },
    ],
    rows: filtered.map(e => [
      e.expense_number,
      e.expense_date || '—',
      e.status === 'paid' ? (e.paid_date || '—') : '—',
      e.category_name || '—',
      e.payee || e.supplier_name || '—',
      e.bill_ref || '—',
      e.txn_ref || '—',
      `${currency}${Number(e.amount).toFixed(2)}`,
      e.payment_method.toUpperCase(),
      e.status,
    ]),
    foot: [['Total', '', '', '', '', '', '', `${currency}${filteredTotal.toFixed(2)}`, '', '']],
  })

  // ---------- row actions ----------
  // Labeled action buttons — icons carry tiny word labels so a low-literacy
  // user never has to guess (or hover for a tooltip) what a row button does.
  const RowAction = ({ icon: Icon, label, onClick, cls }) => (
    <button onClick={onClick} title={label}
      className={`p-1 rounded flex flex-col items-center gap-0.5 min-w-[38px] transition-colors ${cls}`}>
      <Icon className="w-4 h-4" />
      <span className="text-[8.5px] font-bold leading-none">{label}</span>
    </button>
  )
  const RowActions = ({ e }) => (
    <div className="flex items-center justify-end gap-0.5">
      <RowAction icon={Eye} label="View" onClick={(ev) => { ev.stopPropagation(); openView(e) }}
        cls="text-slate-500 hover:bg-slate-100" />
      {!isCashier && canEdit(e) && (
        <RowAction icon={Pencil} label="Edit" onClick={(ev) => { ev.stopPropagation(); openEdit(e) }}
          cls="text-sky-600 hover:bg-sky-50" />
      )}
      {!isCashier && e.status !== 'paid' && e.status !== 'void' && (
        <RowAction icon={IndianRupee} label="Pay" onClick={(ev) => { ev.stopPropagation(); askPaid(e) }}
          cls="text-emerald-600 hover:bg-emerald-50" />
      )}
      {!e.attachment_path && e.status !== 'void' && (
        <RowAction icon={Paperclip} label="Photo" onClick={(ev) => { ev.stopPropagation(); pickAttachment(e.id) }}
          cls="text-violet-600 hover:bg-violet-50" />
      )}
      {e.attachment_path && (
        <RowAction icon={FileText} label="Bill" onClick={(ev) => { ev.stopPropagation(); openAttachment(e.attachment_path) }}
          cls="text-violet-700 bg-violet-50 hover:bg-violet-100" />
      )}
      {!isCashier && e.status !== 'void' && (
        <RowAction icon={XCircle} label="Void" onClick={(ev) => { ev.stopPropagation(); setVoiding({ expense: e, reason: '' }) }}
          cls="text-red-500 hover:bg-red-50" />
      )}
      {!isCashier && e.status === 'recorded' && (
        <RowAction icon={Trash2} label="Delete" onClick={(ev) => { ev.stopPropagation(); askDelete(e) }}
          cls="text-red-500 hover:bg-red-50" />
      )}
    </div>
  )

  return (
    <div className="flex flex-col h-full">
      <TopBar title="Expenses" subtitle="money out — bills, wages & running costs"
        actions={
          <div className="flex items-center gap-2">
            <button onClick={toggleSimpleView}
              className="px-3 py-1.5 rounded-lg text-xs font-extrabold border border-gray-200 bg-white text-gray-600 hover:border-amber-300 transition-colors">
              {simpleView ? 'Register view' : 'Simple view'}
            </button>
            <Button size="sm" variant="secondary" icon={PieChart} onClick={() => setShowReport(true)}>{t('exp.reportBtn')}</Button>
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
                <div className="text-[10px] font-extrabold uppercase tracking-wider opacity-80">{c.label}</div>
                <div className="text-sm font-extrabold tabular-nums">{currency}{Number(c.value || 0).toFixed(2)}</div>
              </div>
            ))}
            <div className="px-3 py-2 rounded-lg border bg-slate-50 border-slate-200 text-slate-600">
              <div className="text-[10px] font-extrabold uppercase tracking-wider opacity-80">Entries</div>
              <div className="text-sm font-extrabold tabular-nums">{summary?.count ?? '—'}</div>
            </div>
            {drawerNow != null && (
              <div className="px-3 py-2 rounded-lg border bg-emerald-50 border-emerald-200 text-emerald-700" title="Opening float + cash sales − cash expenses (open shift)">
                <div className="text-[10px] font-extrabold uppercase tracking-wider opacity-80">Drawer now</div>
                <div className="text-sm font-extrabold tabular-nums">{currency}{Number(drawerNow).toFixed(2)}</div>
              </div>
            )}
          </div>

          {/* ======= QUICK ADD — the daily path =======
              Group tile → category → amount → method → Save. The group
              words match the report groups the accountant reads. */}
          {simpleView && (
          <div className="rounded-xl border-2 border-rose-200 bg-white p-4 space-y-3">
            <div className="flex items-center gap-2">
              <Wallet className="w-5 h-5 text-rose-500" />
              <span className="text-base font-extrabold text-gray-800">New expense</span>
              <span className="flex-1" />
              <button onClick={() => setForm({ ...emptyForm(), category_id: quick.category_id, staff_id: quick.staff_id, payee: quick.payee, amount: quick.amount, payment_method: quick.method })}
                className="text-xs font-bold text-sky-600 hover:text-sky-700">More options →</button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
              {GROUP_TILES.map(g => { const Icon = g.icon; return (
                <button key={g.grp} onClick={() => setQuick(q => ({ ...q, grp: q.grp === g.grp ? null : g.grp, category_id: '' }))}
                  className={`flex flex-col items-center gap-1 py-3 rounded-xl border-2 text-sm font-extrabold transition-colors ${
                    quick.grp === g.grp ? 'border-rose-500 bg-rose-50 text-rose-700' : 'border-gray-200 bg-gray-50 text-gray-500 hover:border-rose-200'}`}>
                  <Icon className="w-6 h-6" />{g.label}
                </button>) })}
            </div>
            {quick.grp === 'staff' && staffList.filter(s => s.is_active).length > 0 && (
              <div className="flex flex-wrap gap-2">
                {staffList.filter(s => s.is_active).map(s => (
                  <button key={s.id} onClick={() => setQuick(q => ({ ...q, staff_id: String(s.id), payee: s.name }))}
                    className={`px-3 py-2 rounded-lg border-2 text-sm font-bold transition-colors ${
                      quick.staff_id === String(s.id) ? 'border-rose-500 bg-rose-50 text-rose-700' : 'border-gray-200 bg-gray-50 text-gray-600 hover:border-rose-200'}`}>
                    {s.name}{s.role_label && <span className="ml-1 text-[11px] font-semibold text-gray-400">{s.role_label}</span>}
                  </button>))}
              </div>)}
            {quick.grp && (
              <div className="flex flex-wrap gap-2">
                {quickCats.map(c => (
                  <button key={c.id} onClick={() => { setQuick(q => ({ ...q, category_id: String(c.id) })); amountRef.current?.focus() }}
                    className={`px-4 py-2.5 rounded-lg border-2 text-sm font-extrabold transition-colors ${
                      quick.category_id === String(c.id) ? 'border-rose-500 bg-rose-50 text-rose-700' : 'border-gray-200 bg-white text-gray-600 hover:border-rose-200'}`}>
                    {c.name}
                  </button>))}
                {quickCats.length === 0 && (
                  <span className="py-2 text-sm font-semibold text-gray-400">No categories here yet — use More options → to add one.</span>)}
              </div>)}
            <div className="flex flex-wrap items-center gap-2">
              <input ref={payeeRef} value={quick.payee}
                onChange={e => setQuick(q => ({ ...q, payee: e.target.value }))}
                onKeyDown={e => { if (e.key === 'Enter') amountRef.current?.focus() }}
                placeholder="Paid to — name"
                className="flex-1 min-w-[160px] px-3 py-2.5 text-base font-semibold border-2 border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-rose-400" />
              <div className="flex items-stretch border-2 border-gray-200 rounded-lg overflow-hidden focus-within:ring-2 focus-within:ring-rose-400">
                <span className="px-3 flex items-center text-lg font-extrabold text-gray-400 bg-gray-50 border-r border-gray-200">{currency}</span>
                <input ref={amountRef} value={quick.amount}
                  onChange={e => setQuick(q => ({ ...q, amount: e.target.value }))}
                  onKeyDown={e => { if (e.key === 'Enter') saveQuick() }}
                  placeholder="0" inputMode="decimal"
                  className="w-32 px-3 py-2.5 text-xl font-extrabold tabular-nums focus:outline-none" />
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {METHODS.map(m => (
                <button key={m.value} onClick={() => setQuick(q => ({ ...q, method: m.value }))}
                  className={`px-4 py-2.5 rounded-lg border-2 text-sm font-extrabold transition-colors ${
                    quick.method === m.value ? 'border-emerald-500 bg-emerald-50 text-emerald-700' : 'border-gray-200 bg-white text-gray-500 hover:border-emerald-200'}`}>
                  {m.label}
                </button>))}
              <span className="flex-1" />
              <button onClick={saveQuick} disabled={actionLoading}
                className="px-8 py-3 rounded-xl bg-rose-600 text-white text-base font-extrabold hover:bg-rose-700 disabled:opacity-50 shadow-sm transition-colors">
                {actionLoading ? 'Saving…' : 'Save'}
              </button>
            </div>
          </div>)}

          {/* Due to pay — today's checklist from the Regular expenses.
              Monthly items whose due day hasn't arrived stay visible but
              dimmed so the 5th-of-month salary run reads as "upcoming". */}
          {simpleView && (dueTpls.length > 0 || !isCashier) && (
            <div className="rounded-xl border-2 border-violet-200 bg-violet-50/40 px-4 py-3">
              <div className="flex items-center gap-2 mb-2">
                <Clock className="w-4 h-4 text-violet-500" />
                <span className="text-sm font-extrabold text-gray-700">Due to pay</span>
                <span className="flex-1" />
                {!isCashier && (
                  <label className="flex items-center gap-1.5 text-[11px] font-bold text-gray-500">
                    Pay day
                    <select value={salaryDay}
                      onChange={async (e) => {
                        const r = await window.api.staff.setSalaryDay(Number(e.target.value))
                        if (r?.success) { setSalaryDay(r.day); load() }
                        else toast.error(r?.error || 'Could not save')
                      }}
                      className="border border-gray-200 rounded-md px-1.5 py-1 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-violet-300">
                      {Array.from({ length: 31 }, (_, i) => i + 1).map(d => <option key={d} value={d}>{d}</option>)}
                    </select>
                  </label>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {dueTpls.map(t => {
                  const upcoming = t.recur === 'monthly' && (t.day_of_month || 1) > new Date().getDate()
                  return (
                    <button key={t.id} onClick={() => openPostTpl(t)}
                      title={upcoming ? `Due on the ${t.day_of_month}th` : undefined}
                      className={`flex items-center gap-2.5 px-4 py-2.5 rounded-lg border-2 transition-colors ${
                        upcoming
                          ? 'border-violet-200 bg-white/60 opacity-60 hover:opacity-100 hover:border-violet-400'
                          : 'border-violet-300 bg-white hover:border-violet-500'}`}>
                      <span className="text-sm font-extrabold text-gray-800">{t.name}</span>
                      {upcoming && <span className="text-[10px] font-bold text-violet-400 uppercase">due {t.day_of_month}th</span>}
                      {t.amount > 0 && <span className="text-sm font-bold text-gray-500 tabular-nums">{currency}{Number(t.amount).toFixed(0)}</span>}
                      <span className="px-2 py-0.5 rounded-md bg-violet-600 text-white text-xs font-extrabold">Pay</span>
                    </button>
                  )
                })}
                {dueTpls.length === 0 && <span className="text-[11px] text-gray-400">Nothing due.</span>}
              </div>
            </div>)}

          {/* Staff strip — owner-managed people, paid/salary this month */}
          <div className="rounded-xl border border-rose-200 bg-white">
            <button onClick={() => setShowStaff(v => !v)}
              className="w-full flex items-center gap-2 px-4 py-2.5 text-left">
              <Users className="w-4 h-4 text-rose-500" />
              <span className="text-xs font-extrabold text-gray-700 uppercase tracking-wider">Staff</span>
              <span className="text-[11px] font-bold text-gray-400">{staffList.filter(s => s.is_active).length} people</span>
              <span className="flex-1" />
              {!isCashier && (
                <span onClick={(ev) => { ev.stopPropagation(); setStaffForm(emptyStaffForm()) }}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-extrabold text-rose-700 bg-rose-50 border border-rose-200 hover:bg-rose-100 cursor-pointer">
                  <UserPlus className="w-3 h-3" /> Add Staff
                </span>
              )}
              <span className="text-[11px] text-gray-400">{showStaff ? '▲' : '▼'}</span>
            </button>
            {showStaff && (
              <div className="px-4 pb-3 flex flex-wrap gap-2">
                {staffList.length === 0 && (
                  <div className="text-[11px] text-gray-400 py-1">No staff yet — add cooks, waiters, cleaners; salaries auto-appear in the Regular list.</div>
                )}
                {staffList.map(s => {
                  const paid = Number(s.paid_this_month) || 0
                  const sal = Number(s.monthly_salary) || 0
                  const isDaily = s.pay_type === 'daily'
                  const rate = Number(s.daily_rate) || 0
                  const days = Number(s.present_days) || 0
                  const earned = isDaily ? rate * days : 0
                  const due = Math.max(0, (isDaily ? earned : sal) - paid)
                  return (
                    <button key={s.id} title="Open payment history"
                      onClick={() => navigate('/reports', { state: { report: 'staffledger', staffId: s.id } })}
                      className={`flex items-center gap-2.5 px-3 py-2 rounded-lg border text-left transition-colors ${
                        'border-gray-200 bg-gray-50 hover:border-rose-300 hover:bg-rose-50/60'}
                        ${s.is_active ? '' : 'opacity-50'}`}>
                      <span className="w-7 h-7 rounded-full bg-rose-100 text-rose-700 flex items-center justify-center text-[11px] font-extrabold uppercase">
                        {(s.name || '?').slice(0, 1)}
                      </span>
                      <span>
                        <span className="block text-xs font-extrabold text-gray-800">{s.name}
                          {s.role_label && <span className="ml-1 text-[10px] font-bold text-gray-400 uppercase">{s.role_label}</span>}
                          {isDaily && <span className="ml-1 text-[10px] font-black text-sky-500 uppercase">daily</span>}
                        </span>
                        <span className="block text-[11px] font-bold tabular-nums">
                          {isDaily ? (
                            <><span className="text-sky-600">{currency}{rate}/day · {days}d</span>
                            {due > 0 ? <span className="text-rose-600"> · {currency}{due} due</span> : earned > 0 ? <span className="text-emerald-600"> · paid</span> : null}</>
                          ) : sal > 0 ? (
                            due > 0
                              ? <><span className="text-emerald-600">{currency}{paid}</span><span className="text-gray-400"> / {currency}{sal} · </span><span className="text-rose-600">{currency}{due} due</span></>
                              : <span className="text-emerald-600">{currency}{paid} paid</span>
                          ) : <span className="text-gray-400">{currency}{paid} paid</span>}
                        </span>
                      </span>
                      {isDaily && s.is_active && (
                        <span onClick={(ev) => { ev.stopPropagation(); markAtt(s) }}
                          title={s.present_today ? 'Worked today — tap to unmark' : 'Mark today as worked'}
                          className={`w-[18px] h-[18px] rounded-full flex items-center justify-center cursor-pointer transition-colors ${
                            s.present_today ? 'bg-emerald-500 text-white' : 'border-2 border-gray-300 hover:border-emerald-400'}`}>
                          {s.present_today ? <CheckCircle2 className="w-3 h-3" /> : null}
                        </span>
                      )}
                      {!isCashier && (
                        <span onClick={(ev) => { ev.stopPropagation(); setStaffForm({ id: s.id, name: s.name, role_label: s.role_label || '', phone: s.phone || '', joined_on: s.joined_on || '', pay_type: s.pay_type || 'monthly', monthly_salary: String(s.monthly_salary || ''), daily_rate: String(s.daily_rate || ''), is_active: s.is_active, user_id: s.user_id ? String(s.user_id) : '' }) }}
                          className="p-1 rounded text-gray-300 hover:text-sky-600 hover:bg-sky-50 cursor-pointer" title="Edit staff">
                          <Pencil className="w-3 h-3" />
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
            )}
          </div>

          {/* Regular expenses — the monthly checklist */}
          <div className="rounded-xl border border-gray-200 bg-white">
            <button onClick={() => setShowRegular(v => !v)}
              className="w-full flex items-center gap-2 px-4 py-2.5 text-left">
              <Repeat className="w-4 h-4 text-violet-500" />
              <span className="text-xs font-extrabold text-gray-700 uppercase tracking-wider">Regular expenses</span>
              <span className="text-[11px] font-bold text-gray-400">
                {templates.filter(t => t.is_active && !t.posted).length} due · {templates.filter(t => t.is_active && t.posted).length} posted
              </span>
              <span className="flex-1" />
              {!isCashier && (
                <span onClick={(ev) => { ev.stopPropagation(); setTplForm(emptyTplForm()) }}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-extrabold text-violet-700 bg-violet-50 border border-violet-200 hover:bg-violet-100 cursor-pointer">
                  <Plus className="w-3 h-3" /> Add Regular
                </span>
              )}
              <span className="text-[11px] text-gray-400">{showRegular ? '▲' : '▼'}</span>
            </button>
            {showRegular && (
              <div className="px-4 pb-3 flex flex-wrap gap-2">
                {templates.length === 0 && (
                  <div className="text-[11px] text-gray-400 py-1">Nothing recurring yet — rent, electricity, salaries appear here once added (or when staff get a salary).</div>
                )}
                {templates.map(t => (
                  <div key={t.id} className={`flex items-center gap-2.5 px-3 py-2 rounded-lg border ${
                    !t.is_active ? 'border-gray-200 bg-gray-50 opacity-50'
                    : t.posted ? 'border-emerald-200 bg-emerald-50/60'
                    : 'border-violet-200 bg-violet-50/40'}`}>
                    {t.posted ? <CheckCircle2 className="w-4 h-4 text-emerald-500 flex-shrink-0" /> : <Clock className="w-4 h-4 text-violet-500 flex-shrink-0" />}
                    <div>
                      <div className="text-xs font-extrabold text-gray-800">{t.name}</div>
                      <div className="text-[11px] font-semibold text-gray-400">
                        {t.amount > 0 ? `${currency}${Number(t.amount).toFixed(0)} · ` : ''}{t.recur}{t.recur === 'monthly' ? ` · day ${t.day_of_month}` : ''}
                        {t.category_name ? ` · ${t.category_name}` : ''}
                      </div>
                    </div>
                    {t.is_active && !t.posted && (
                      <button onClick={() => setPostingTpl({ tpl: t, amount: t.amount > 0 ? String(t.amount) : '', method: 'cash' })}
                        className="ml-1 px-2 py-1 rounded-lg text-[11px] font-extrabold text-white bg-violet-600 hover:bg-violet-700">Post</button>
                    )}
                    {t.posted && <span className="ml-1 text-[10px] font-extrabold text-emerald-600 uppercase">Done</span>}
                    {!isCashier && (
                      <button onClick={() => toggleTpl(t)} title={t.is_active ? 'Pause' : 'Resume'}
                        className="p-1 rounded text-gray-300 hover:text-gray-600 hover:bg-gray-100">
                        {t.is_active ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {!simpleView && (<>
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
                  className={`px-2.5 py-1 rounded-full text-[11px] font-bold transition-colors ${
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
            <select value={groupFilter} onChange={e => setGroupFilter(e.target.value)}
              className="text-xs border border-gray-200 rounded-lg px-2 py-1.5 bg-white focus:outline-none focus:ring-2 focus:ring-amber-400">
              <option value="">All groups</option>
              {GROUPS.map(g => <option key={g} value={g}>{g.charAt(0).toUpperCase() + g.slice(1)}</option>)}
            </select>
            {staffList.length > 0 && (
              <select value={staffFilter} onChange={e => setStaffFilter(e.target.value)}
                className="text-xs border border-gray-200 rounded-lg px-2 py-1.5 bg-white focus:outline-none focus:ring-2 focus:ring-amber-400 max-w-[140px]">
                <option value="">All staff</option>
                {staffList.filter(s => s.is_active).map(s => <option key={s.id} value={String(s.id)}>{s.name}</option>)}
              </select>
            )}
            <div className="flex items-center gap-1 text-xs text-gray-500">
              <input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)}
                className="border border-gray-200 rounded-lg px-1.5 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-amber-400" />
              <span>–</span>
              <input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)}
                className="border border-gray-200 rounded-lg px-1.5 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-amber-400" />
            </div>
            {hasFilters && (
              <button onClick={() => { setSearch(''); setStatusFilter('all'); setCategoryFilter(''); setMethodFilter(''); setGroupFilter(''); setStaffFilter(''); setDateFrom(''); setDateTo('') }}
                className="text-[11px] font-semibold text-amber-600 hover:text-amber-700">Clear</button>
            )}
            <span className="flex-1" />
            <div className="flex items-center gap-1.5">
              <span className="px-2 py-0.5 rounded text-[11px] font-extrabold bg-slate-100 text-slate-600 border border-slate-200">{filtered.length} ENTR{filtered.length !== 1 ? 'IES' : 'Y'}</span>
              <span className="px-2 py-0.5 rounded text-[11px] font-extrabold bg-rose-50 text-rose-700 border border-rose-200">{currency}{filteredTotal.toFixed(2)}</span>
            </div>
          </div>

          {/* Table */}
          <div className="rounded-xl border border-gray-200 bg-white overflow-x-auto">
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
                      <th key={i} className={`px-3 py-2.5 text-[11px] font-extrabold uppercase tracking-wider sticky top-0 bg-slate-700 z-10 ${h === 'Amount' ? 'text-right' : 'text-left'}`}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {filtered.map(e => (
                    <tr key={e.id} onClick={() => openView(e)} className={`hover:bg-rose-50/40 cursor-pointer ${e.status === 'void' ? 'opacity-50' : ''}`}>
                      <td className="px-3 py-2.5">
                        <span className="text-[12.5px] font-bold text-rose-700 font-mono">{e.expense_number}</span>
                      </td>
                      <td className="px-3 py-2.5 text-xs text-gray-500 whitespace-nowrap">
                        {e.expense_date || '—'}
                        {e.status === 'paid' && e.paid_date && <div className="text-[10px] font-bold text-emerald-600">paid {e.paid_date}</div>}
                      </td>
                      <td className="px-3 py-2.5">
                        <span className="px-1.5 py-0.5 rounded text-[11px] font-bold bg-slate-100 text-slate-700">{e.category_name || '—'}</span>
                      </td>
                      <td className="px-3 py-2.5 text-xs font-semibold text-gray-800">
                        {e.payee || e.staff_name || e.supplier_name || '—'}
                        {e.staff_name && <div className="text-[10px] font-extrabold text-rose-500 uppercase">staff{e.staff_role ? ` · ${e.staff_role}` : ''}</div>}
                        {e.notes && <div className="text-[11px] font-normal text-gray-400 truncate max-w-[180px]">{e.notes}</div>}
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
          </>)}

          {/* Today's entries — the simple list for the daily view */}
          {simpleView && (
            <div className="rounded-xl border border-gray-200 bg-white overflow-hidden">
              <div className="px-4 py-2.5 border-b border-gray-100 flex items-center gap-2">
                <span className="text-sm font-extrabold text-gray-700">Today's entries</span>
                <span className="text-xs font-bold text-gray-400">{todayRows.length}</span>
                <span className="flex-1" />
                <span className="text-sm font-extrabold text-rose-700 tabular-nums">{currency}{todayTotal.toFixed(0)}</span>
              </div>
              {loading ? (
                <div className="flex items-center justify-center h-32"><div className="w-6 h-6 border-2 border-amber-500/30 border-t-amber-500 rounded-full animate-spin" /></div>
              ) : todayRows.length === 0 ? (
                <div className="px-4 py-6 text-sm font-semibold text-gray-400 text-center">Nothing recorded today yet — use New expense above.</div>
              ) : (
                <div className="divide-y divide-gray-100">
                  {todayRows.map(e => (
                    <button key={e.id} onClick={() => openView(e)}
                      className={`w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-rose-50/40 transition-colors ${e.status === 'void' ? 'opacity-50' : ''}`}>
                      <span className="px-2 py-1 rounded-lg text-xs font-extrabold bg-slate-100 text-slate-700 whitespace-nowrap">{e.category_name || '—'}</span>
                      <span className="flex-1 min-w-0">
                        <span className="block text-sm font-bold text-gray-800 truncate">{e.payee || e.staff_name || e.supplier_name || '—'}</span>
                        {e.notes && <span className="block text-[11px] text-gray-400 truncate">{e.notes}</span>}
                      </span>
                      <span className="text-base font-extrabold tabular-nums text-gray-900">
                        {e.status === 'void' ? <s>{currency}{Number(e.amount).toFixed(0)}</s> : `${currency}${Number(e.amount).toFixed(0)}`}
                      </span>
                      <PaymentBadge method={e.payment_method} />
                      <ExpStatusBadge status={e.status} />
                    </button>))}
                </div>)}
            </div>)}
        </div>
      </div>

      {/* ============ MONEY REPORT — organized money-out view ============ */}
      <Modal isOpen={showReport} onClose={() => setShowReport(false)} size="5xl"
        title={t('exp.repTitle')}
        footer={
          <div className="flex items-center justify-between w-full">
            <span className="text-[11px] font-bold text-gray-400">{repRangeLabel} · {repRows.length} {t('exp.repEntries')}</span>
            <ExportMenu doc={repDoc} dateTag={repPeriod === 'all' ? 'all' : repRange[0]} label={t('exp.repExport')} />
          </div>
        }>
        <div className="space-y-4">
          {/* Period pills */}
          <div className="flex flex-wrap gap-1.5">
            {REP_PERIODS.map(p => (
              <button key={p.key} onClick={() => setRepPeriod(p.key)}
                className={`px-3.5 py-1.5 rounded-full text-xs font-extrabold transition-colors ${
                  repPeriod === p.key ? 'bg-rose-600 text-white' : 'bg-gray-100 text-gray-500 hover:bg-gray-200'}`}>
                {t(`exp.p_${p.key}`)}
              </button>))}
          </div>

          {/* Totals */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {[
              { label: t('exp.repTotalOut'), value: repTotal, cls: 'bg-rose-50 border-rose-200 text-rose-700' },
              { label: t('exp.repPaid'), value: repPaid, cls: 'bg-emerald-50 border-emerald-200 text-emerald-700' },
              { label: t('exp.repPending'), value: repPendingTotal, cls: 'bg-orange-50 border-orange-200 text-orange-700' },
            ].map(c => (
              <div key={c.label} className={`px-3 py-2 rounded-lg border ${c.cls}`}>
                <div className="text-[10px] font-extrabold uppercase tracking-wider opacity-80">{c.label}</div>
                <div className="text-base font-extrabold tabular-nums">{currency}{c.value.toFixed(0)}</div>
              </div>))}
            <div className="px-3 py-2 rounded-lg border bg-slate-50 border-slate-200 text-slate-600">
              <div className="text-[10px] font-extrabold uppercase tracking-wider opacity-80">{t('exp.repEntries')}</div>
              <div className="text-base font-extrabold tabular-nums">{repRows.length}</div>
            </div>
          </div>

          {repRows.length === 0 ? (
            <div className="text-center text-sm font-semibold text-gray-400 py-10">{t('exp.repEmpty')}</div>
          ) : (<>

          {/* Where the money went — group split */}
          <div className="rounded-xl border border-gray-200 bg-white p-4">
            <div className="text-xs font-extrabold text-gray-500 uppercase tracking-wider mb-3">{t('exp.repWent')}</div>
            <div className="space-y-2">
              {repGroups.map(g => { const Icon = g.icon; return (
                <div key={g.grp} className="flex items-center gap-3">
                  <Icon className="w-4 h-4 text-rose-400 flex-shrink-0" />
                  <span className="w-24 text-xs font-extrabold text-gray-700">{t(`exp.grp_${g.grp}`)}</span>
                  <div className="flex-1 h-4 rounded bg-gray-100 overflow-hidden">
                    <div className="h-full bg-rose-400/80 rounded" style={{ width: `${(g.amt / repGroupMax) * 100}%` }} />
                  </div>
                  <span className="w-24 text-right text-xs font-extrabold tabular-nums text-gray-800">{currency}{g.amt.toFixed(0)}</span>
                  <span className="w-10 text-right text-[11px] font-bold tabular-nums text-gray-400">{repTotal ? Math.round((g.amt / repTotal) * 100) : 0}%</span>
                </div>) })}
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            {/* Paid via — method split */}
            <div className="rounded-xl border border-gray-200 bg-white p-4">
              <div className="text-xs font-extrabold text-gray-500 uppercase tracking-wider mb-3">{t('exp.repPaidVia')}</div>
              <div className="space-y-1.5">
                {repMethods.map(m => (
                  <div key={m.value} className="flex items-center gap-2">
                    <span className="w-16 text-xs font-bold text-gray-500 uppercase">{t(`exp.m_${m.value}`)}</span>
                    <div className="flex-1 h-3.5 rounded bg-gray-100 overflow-hidden">
                      {m.amt > 0 && <div className={`h-full rounded ${m.value === 'cash' ? 'bg-amber-400/90' : 'bg-sky-400/80'}`} style={{ width: `${(m.amt / repTotal) * 100}%` }} />}
                    </div>
                    <span className="w-20 text-right text-xs font-extrabold tabular-nums text-gray-800">{m.amt > 0 ? `${currency}${m.amt.toFixed(0)}` : '—'}</span>
                  </div>))}
              </div>
            </div>

            {/* Top payees */}
            <div className="rounded-xl border border-gray-200 bg-white p-4">
              <div className="text-xs font-extrabold text-gray-500 uppercase tracking-wider mb-3">{t('exp.repTopPayees')}</div>
              <div className="space-y-1.5">
                {repPayees.map((p, i) => (
                  <div key={p.name} className="flex items-center gap-2">
                    <span className="w-5 text-[10px] font-extrabold text-gray-300">{i + 1}</span>
                    <span className="flex-1 text-xs font-bold text-gray-700 truncate">{p.name}</span>
                    <span className="text-xs font-extrabold tabular-nums text-gray-800">{currency}{p.amt.toFixed(0)}</span>
                  </div>))}
              </div>
            </div>
          </div>

          {/* Still to pay — pending rows + unposted regulars */}
          <div className="rounded-xl border-2 border-orange-200 bg-orange-50/40 p-4">
            <div className="flex items-center gap-2 mb-3">
              <Clock className="w-4 h-4 text-orange-500" />
              <span className="text-xs font-extrabold text-orange-700 uppercase tracking-wider">{t('exp.repStill')}</span>
              <span className="flex-1" />
              <span className="text-xs font-extrabold tabular-nums text-orange-700">{currency}{repPendingTotal.toFixed(0)}</span>
            </div>
            {repPendingRows.length === 0 && dueTpls.length === 0 ? (
              <div className="text-xs font-semibold text-gray-400">{t('exp.repAllSettled')}</div>
            ) : (
              <div className="space-y-1.5">
                {repPendingRows.map(e => (
                  <div key={e.id} className="flex items-center gap-2 bg-white rounded-lg border border-orange-100 px-3 py-2">
                    <span className="text-xs font-bold text-rose-700 font-mono">{e.expense_number}</span>
                    <span className="text-[11px] text-gray-400">{e.expense_date}</span>
                    <span className="flex-1 text-xs font-bold text-gray-700 truncate">{e.payee || e.staff_name || e.supplier_name || '—'}</span>
                    <span className="text-xs font-extrabold tabular-nums">{currency}{Number(e.amount).toFixed(0)}</span>
                    {!isCashier && (
                      <button onClick={() => { setShowReport(false); askPaid(e) }}
                        className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-extrabold hover:bg-emerald-700">{t('exp.repPay')}</button>)}
                  </div>))}
                {dueTpls.map(t => (
                  <div key={`tpl-${t.id}`} className="flex items-center gap-2 bg-white/70 rounded-lg border border-dashed border-violet-200 px-3 py-2">
                    <Repeat className="w-3.5 h-3.5 text-violet-400" />
                    <span className="flex-1 text-xs font-bold text-gray-600 truncate">{t.name}</span>
                    <span className="text-[11px] font-bold text-violet-400">{t.recur}{t.recur === 'monthly' ? ` · day ${t.day_of_month}` : ''}</span>
                    {t.amount > 0 && <span className="text-xs font-extrabold tabular-nums text-gray-700">{currency}{Number(t.amount).toFixed(0)}</span>}
                  </div>))}
              </div>)}
          </div>

          {/* Day-by-day spend */}
          {repDays.length > 1 && (
            <div className="rounded-xl border border-gray-200 bg-white p-4">
              <div className="text-xs font-extrabold text-gray-500 uppercase tracking-wider mb-3">{t('exp.repDayByDay')}</div>
              <div className="space-y-1">
                {repDays.map(d => (
                  <div key={d.date} className="flex items-center gap-2">
                    <span className="w-20 text-[11px] font-bold text-gray-500 tabular-nums">{d.date.slice(5).split('-').reverse().join('-')}</span>
                    <div className="flex-1 h-3.5 rounded bg-gray-100 overflow-hidden">
                      <div className="h-full bg-rose-300 rounded" style={{ width: `${(d.amt / repDaysMax) * 100}%` }} />
                    </div>
                    <span className="w-20 text-right text-xs font-extrabold tabular-nums text-gray-800">{currency}{d.amt.toFixed(0)}</span>
                  </div>))}
              </div>
            </div>)}
          </>)}
        </div>
      </Modal>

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
                  {newCategory.trim() && (<>
                    <select value={newCategoryGrp} onChange={e => setNewCategoryGrp(e.target.value)}
                      title="Category group"
                      className="text-[11px] font-bold border border-gray-200 rounded-lg px-1.5 py-1 bg-white focus:outline-none focus:border-amber-400">
                      {GROUPS.map(g => <option key={g} value={g}>{g}</option>)}
                    </select>
                    <button onClick={addCategory} className="text-[11px] font-extrabold text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1 hover:bg-amber-100">Add</button>
                  </>)}
                </div>
              </div>
              {categories.find(c => String(c.id) === String(form.category_id))?.grp === 'staff' ? (
                <div>
                  <Select label="Staff" value={form.staff_id || ''} onChange={e => {
                    const st = staffList.find(x => String(x.id) === e.target.value)
                    setForm(f => ({ ...f, staff_id: e.target.value, payee: st ? st.name : f.payee }))
                  }}>
                    <option value="">Pick staff…</option>
                    {staffList.filter(s => s.is_active).map(s => (
                      <option key={s.id} value={s.id}>{s.name}{s.role_label ? ` · ${s.role_label}` : ''}</option>
                    ))}
                  </Select>
                  <input value={form.payee} onChange={e => setForm(f => ({ ...f, payee: e.target.value }))}
                    placeholder="Payee name (auto-filled from staff)"
                    className="mt-1.5 w-full px-2.5 py-1.5 text-xs border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400" />
                </div>
              ) : (
                <Input label="Payee / Paid To" value={form.payee} onChange={e => setForm(f => ({ ...f, payee: e.target.value }))}
                  placeholder="e.g. MSEB, Ramesh (staff), landlord" />
              )}
              <Select label="Link Supplier (optional)" value={form.supplier_id} onChange={e => setForm(f => ({ ...f, supplier_id: e.target.value }))}>
                <option value="">None</option>
                {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
              <div>
                <Input label={`Amount (${currency})`} type="number" min="0" step="0.01" value={form.amount}
                  onChange={e => setForm(f => ({ ...f, amount: e.target.value }))} autoFocus />
                {Number(form.amount) > 10000 && form.payment_method === 'cash' && (
                  <p className="flex items-center gap-1 text-[11px] font-semibold text-amber-700 mt-1">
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
                <p className="text-[11px] text-violet-600 font-semibold mt-1.5">
                  Cash expenses auto-link to the open shift and reduce day-close expected cash.
                </p>
              )}
            </div>

            {/* Transfer details — bank/UPI/card payments leave an audit trail */}
            {['bank', 'upi', 'card'].includes(form.payment_method) && (
              <div className="grid grid-cols-2 gap-3 p-3 bg-sky-50/60 border border-sky-100 rounded-xl">
                {form.payment_method === 'bank' && (<>
                  <Input label="Account No." value={form.bank_account}
                    onChange={e => setForm(f => ({ ...f, bank_account: e.target.value }))}
                    placeholder="Payee account number" />
                  <Input label="IFSC" value={form.ifsc} maxLength={11}
                    onChange={e => setForm(f => ({ ...f, ifsc: e.target.value.toUpperCase() }))}
                    placeholder="e.g. SBIN0001234" />
                </>)}
                {['bank', 'upi'].includes(form.payment_method) && (
                  <Input label="UPI ID" value={form.upi_id}
                    onChange={e => setForm(f => ({ ...f, upi_id: e.target.value }))}
                    placeholder="payee@bank (if used)" />
                )}
                <Input label={form.payment_method === 'card' ? 'Card / Txn Ref' : 'UTR / Txn Ref'} value={form.txn_ref}
                  onChange={e => setForm(f => ({ ...f, txn_ref: e.target.value }))}
                  placeholder="Transfer reference no." />
              </div>
            )}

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
                      className="text-[11px] font-extrabold text-violet-700 hover:text-violet-900">Open</button>
                  )}
                  <button onClick={() => setForm(f => ({ ...f, attachment_path: '' }))}
                    className="text-[11px] font-extrabold text-red-500 hover:text-red-700">Remove</button>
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
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
              <div><span className="text-[11px] font-bold text-gray-400 uppercase">Amount</span>
                <div className="text-lg font-extrabold text-rose-700 tabular-nums">{currency}{Number(viewing.amount).toFixed(2)}</div></div>
              <div><span className="text-[11px] font-bold text-gray-400 uppercase">Date</span><div className="font-bold">{viewing.expense_date}</div></div>
              <div><span className="text-[11px] font-bold text-gray-400 uppercase">Method</span><div><PaymentBadge method={viewing.payment_method} /></div></div>
              <div><span className="text-[11px] font-bold text-gray-400 uppercase">Paid On</span><div className="font-bold">{viewing.paid_date || '—'}</div></div>
              <div><span className="text-[11px] font-bold text-gray-400 uppercase">Payee</span><div className="font-bold">{viewing.payee || '—'}</div></div>
              <div><span className="text-[11px] font-bold text-gray-400 uppercase">Supplier</span><div className="font-bold">{viewing.supplier_name || '—'}</div></div>
              <div><span className="text-[11px] font-bold text-gray-400 uppercase">Bill Ref</span><div className="font-bold font-mono">{viewing.bill_ref || '—'}</div></div>
              {viewing.bank_account && <div><span className="text-[11px] font-bold text-gray-400 uppercase">Account</span><div className="font-bold font-mono">{viewing.bank_account}</div></div>}
              {viewing.ifsc && <div><span className="text-[11px] font-bold text-gray-400 uppercase">IFSC</span><div className="font-bold font-mono">{viewing.ifsc}</div></div>}
              {viewing.upi_id && <div><span className="text-[11px] font-bold text-gray-400 uppercase">UPI ID</span><div className="font-bold font-mono">{viewing.upi_id}</div></div>}
              {viewing.txn_ref && <div><span className="text-[11px] font-bold text-gray-400 uppercase">Txn / UTR Ref</span><div className="font-bold font-mono">{viewing.txn_ref}</div></div>}
              <div><span className="text-[11px] font-bold text-gray-400 uppercase">Recorded By</span><div className="font-semibold">{viewing.created_by_name || '—'} · {(viewing.created_at || '').slice(0, 16)}</div></div>
              {viewing.shift_id && <div><span className="text-[11px] font-bold text-gray-400 uppercase">Shift</span><div className="font-semibold">#{viewing.shift_id} (till cash)</div></div>}
              {viewing.notes && <div className="col-span-3"><span className="text-[11px] font-bold text-gray-400 uppercase">Notes</span><div className="font-semibold text-gray-700">{viewing.notes}</div></div>}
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

      {/* ============ MARK PAID MODAL — pay date + transfer refs ============ */}
      <Modal isOpen={!!payModal} onClose={() => setPayModal(null)} onEnter={confirmPaid} size="sm"
        title={`Mark ${payModal?.expense?.expense_number || ''} as paid`}
        footer={<>
          <Button variant="secondary" onClick={() => setPayModal(null)}>{t('common.cancel')}</Button>
          <Button onClick={confirmPaid} disabled={actionLoading || !payModal?.paid_date} loading={actionLoading}>Mark Paid</Button>
        </>}
      >
        {payModal && (
          <div className="space-y-3">
            <p className="text-sm text-gray-600">
              {currency}{Number(payModal.expense.amount).toFixed(2)} to <b>{payModal.expense.payee || payModal.expense.supplier_name}</b>
              {payModal.expense.payment_method === 'credit' && <span className="text-orange-600 font-semibold"> — booked on credit</span>}.
            </p>
            <div>
              <div className="text-[11px] font-bold text-gray-500 mb-1">Paid via</div>
              <div className="flex gap-1.5">
                {METHODS.filter(m => m.value !== 'credit').map(m => (
                  <button key={m.value} type="button"
                    onClick={() => setPayModal(p => ({ ...p, method: m.value }))}
                    className={`flex-1 py-1.5 rounded-lg text-[11px] font-extrabold uppercase border transition-colors ${
                      payModal.method === m.value ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-white text-gray-500 border-gray-200 hover:border-emerald-300 hover:text-emerald-700'}`}>
                    {m.label}
                  </button>
                ))}
              </div>
              {payModal.method === 'cash'
                ? <p className="text-[11px] text-amber-600 font-semibold mt-1">Comes out of today's cash drawer.</p>
                : <p className="text-[11px] text-sky-600 font-semibold mt-1">Paid outside the drawer — does not touch cash.</p>}
            </div>
            <Input label="Paid on (money left on)" type="date" value={payModal.paid_date}
              onChange={e => setPayModal(p => ({ ...p, paid_date: e.target.value }))} autoFocus />
            {payModal.method === 'bank' && (
              <div className="grid grid-cols-2 gap-3">
                <Input label="Account No." value={payModal.bank_account}
                  onChange={e => setPayModal(p => ({ ...p, bank_account: e.target.value }))} />
                <Input label="IFSC" value={payModal.ifsc} maxLength={11}
                  onChange={e => setPayModal(p => ({ ...p, ifsc: e.target.value.toUpperCase() }))} />
              </div>
            )}
            {['bank', 'upi'].includes(payModal.method) && (
              <Input label="UPI ID" value={payModal.upi_id}
                onChange={e => setPayModal(p => ({ ...p, upi_id: e.target.value }))} placeholder="payee@bank (if used)" />
            )}
            {payModal.method !== 'cash' && (
              <Input label={payModal.method === 'card' ? 'Card / Txn Ref' : 'UTR / Txn Ref'} value={payModal.txn_ref}
                onChange={e => setPayModal(p => ({ ...p, txn_ref: e.target.value }))} placeholder="Transfer reference no." />
            )}
            {payModal.expense.purchase_id && (
              <p className="text-[11px] font-semibold text-violet-700 bg-violet-50 border border-violet-200 rounded-lg px-3 py-2">
                Settles the linked purchase bill{payModal.expense.bill_ref ? ` (${payModal.expense.bill_ref})` : ''} — it flips to paid with this.
              </p>
            )}
          </div>
        )}
      </Modal>

      {/* ============ STAFF MODAL ============ */}
      <Modal isOpen={!!staffForm} onClose={() => setStaffForm(null)} onEnter={saveStaff}
        title={staffForm?.id ? `Edit — ${staffForm.name}` : 'Add Staff'} size="md"
        footer={<>
          <Button variant="secondary" onClick={() => setStaffForm(null)}>{t('common.cancel')}</Button>
          <Button onClick={saveStaff} loading={actionLoading}>{staffForm?.id ? 'Save' : 'Add Staff'}</Button>
        </>}
      >
        {staffForm && (
          <div className="space-y-3">
            <Input label="Name" value={staffForm.name} onChange={e => setStaffForm(f => ({ ...f, name: e.target.value }))}
              placeholder="e.g. Ramesh" autoFocus />
            <div>
              <label className="text-sm font-semibold text-gray-700 block mb-1.5">Role</label>
              <div className="flex flex-wrap gap-1.5 mb-1.5">
                {STAFF_ROLES.map(r => (
                  <button key={r} type="button" onClick={() => setStaffForm(f => ({ ...f, role_label: r }))}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition-colors ${
                      staffForm.role_label === r ? 'bg-rose-500 border-rose-500 text-white' : 'bg-white border-gray-200 text-gray-500 hover:border-rose-300'}`}>
                    {r}
                  </button>
                ))}
              </div>
              <input value={staffForm.role_label} onChange={e => setStaffForm(f => ({ ...f, role_label: e.target.value }))}
                placeholder="or type a role…"
                className="w-full px-2.5 py-1.5 text-xs border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Input label="Phone" value={staffForm.phone} onChange={e => setStaffForm(f => ({ ...f, phone: e.target.value }))} placeholder="optional" />
              <Input label="Joined on" type="date" value={staffForm.joined_on} onChange={e => setStaffForm(f => ({ ...f, joined_on: e.target.value }))} />
            </div>
            <div>
              <label className="text-sm font-semibold text-gray-700 block mb-1.5">Pay type</label>
              <div className="flex gap-1.5">
                {[['monthly', 'Monthly salary'], ['daily', 'Daily wage']].map(([pt, l]) => (
                  <button key={pt} type="button" onClick={() => setStaffForm(f => ({ ...f, pay_type: pt }))}
                    className={`flex-1 py-1.5 rounded-lg text-[11px] font-extrabold border transition-colors ${
                      (staffForm.pay_type || 'monthly') === pt ? 'bg-rose-600 text-white border-rose-600' : 'bg-white text-gray-500 border-gray-200 hover:border-rose-300'}`}>
                    {l}
                  </button>
                ))}
              </div>
              {(staffForm.pay_type || 'monthly') === 'daily'
                ? <p className="text-[11px] font-semibold text-sky-600 mt-1">Mark days worked (✓ on the staff chip) — the salary sheet earns rate × days.</p>
                : <p className="text-[11px] font-semibold text-gray-400 mt-1">Accrues day-wise; pro-rated automatically from join date.</p>}
            </div>
            {(staffForm.pay_type || 'monthly') === 'monthly' ? (
              <div>
                <Input label={`Monthly salary (${currency})`} type="number" min="0" value={staffForm.monthly_salary}
                  onChange={e => setStaffForm(f => ({ ...f, monthly_salary: e.target.value }))}
                  placeholder="0 = no fixed salary" />
                {Number(staffForm.monthly_salary) > 0 && (
                  <p className="text-[11px] font-semibold text-violet-600 mt-1">
                    A monthly salary entry will appear in the Regular expenses checklist automatically.
                  </p>
                )}
              </div>
            ) : (
              <div>
                <Input label={`Daily rate (${currency})`} type="number" min="0" value={staffForm.daily_rate}
                  onChange={e => setStaffForm(f => ({ ...f, daily_rate: e.target.value }))}
                  placeholder="₹ per day worked" />
              </div>
            )}
            <Select
              label="Link to login user (optional)"
              value={staffForm.user_id || ''}
              onChange={e => setStaffForm(f => ({ ...f, user_id: e.target.value }))}
            >
              <option value="">No linked user</option>
              {loginUsers
                .filter(u => u.role === 'waiter' || String(u.id) === String(staffForm.user_id))
                .map(u => (
                  <option key={u.id} value={u.id}>{u.name} ({u.role})</option>
                ))}
            </Select>
            {staffForm.id && (
              <label className="flex items-center gap-2 text-xs font-semibold text-gray-600 cursor-pointer">
                <input type="checkbox" checked={!!staffForm.is_active} onChange={e => setStaffForm(f => ({ ...f, is_active: e.target.checked ? 1 : 0 }))} />
                Active (inactive staff stay on past expense rows but can't be picked)
              </label>
            )}
          </div>
        )}
      </Modal>

      {/* ============ REGULAR EXPENSE MODAL ============ */}
      <Modal isOpen={!!tplForm} onClose={() => setTplForm(null)} onEnter={saveTpl}
        title="Add Regular Expense" size="md"
        footer={<>
          <Button variant="secondary" onClick={() => setTplForm(null)}>{t('common.cancel')}</Button>
          <Button onClick={saveTpl} loading={actionLoading}>Add to Checklist</Button>
        </>}
      >
        {tplForm && (
          <div className="space-y-3">
            <Input label="Name" value={tplForm.name} onChange={e => setTplForm(f => ({ ...f, name: e.target.value }))}
              placeholder="e.g. Rent, Electricity bill, Gas cylinder" autoFocus />
            <div className="grid grid-cols-2 gap-3">
              <Select label="Category" value={tplForm.category_id} onChange={e => setTplForm(f => ({ ...f, category_id: e.target.value }))}>
                <option value="">No category</option>
                {categories.filter(c => c.is_active).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
              <Input label={`Amount (${currency})`} type="number" min="0" value={tplForm.amount}
                onChange={e => setTplForm(f => ({ ...f, amount: e.target.value }))} placeholder="usual amount" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-sm font-semibold text-gray-700 block mb-1.5">Repeats</label>
                <div className="flex gap-1.5">
                  {[['monthly', 'Monthly'], ['weekly', 'Weekly'], ['daily', 'Daily']].map(([v, l]) => (
                    <button key={v} type="button" onClick={() => setTplForm(f => ({ ...f, recur: v }))}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition-colors ${
                        tplForm.recur === v ? 'bg-violet-600 border-violet-600 text-white' : 'bg-white border-gray-200 text-gray-500 hover:border-violet-300'}`}>
                      {l}
                    </button>
                  ))}
                </div>
              </div>
              {tplForm.recur === 'monthly' && (
                <Input label="Due on day" type="number" min="1" max="31" value={tplForm.day_of_month}
                  onChange={e => setTplForm(f => ({ ...f, day_of_month: e.target.value }))} />
              )}
            </div>
            {staffList.length > 0 && (
              <Select label="Link staff (optional — e.g. salary)" value={tplForm.staff_id} onChange={e => setTplForm(f => ({ ...f, staff_id: e.target.value }))}>
                <option value="">None</option>
                {staffList.filter(s => s.is_active).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
            )}
            <Input label="Payee (optional)" value={tplForm.payee} onChange={e => setTplForm(f => ({ ...f, payee: e.target.value }))}
              placeholder="e.g. MSEB, landlord" />
          </div>
        )}
      </Modal>

      {/* ============ POST REGULAR EXPENSE ============ */}
      <Modal isOpen={!!postingTpl} onClose={() => setPostingTpl(null)} onEnter={postTpl} size="sm"
        title={`Post — ${postingTpl?.tpl?.name || ''}`}
        footer={<>
          <Button variant="secondary" onClick={() => setPostingTpl(null)}>{t('common.cancel')}</Button>
          <Button onClick={postTpl} loading={actionLoading} disabled={!(Number(postingTpl?.amount) > 0)}>Post Expense</Button>
        </>}
      >
        {postingTpl && (
          <div className="space-y-3">
            <p className="text-xs text-gray-500">
              Creates today's expense{postingTpl.tpl.staff_name ? ` for ${postingTpl.tpl.staff_name}` : ''}
              {postingTpl.tpl.category_name ? ` under ${postingTpl.tpl.category_name}` : ''}.
            </p>
            <Input label={`Amount (${currency})`} type="number" min="0" value={postingTpl.amount}
              onChange={e => setPostingTpl(p => ({ ...p, amount: e.target.value }))} autoFocus />
            <div>
              <div className="text-[11px] font-bold text-gray-500 mb-1">Paid via</div>
              <div className="flex gap-1.5">
                {[['cash', 'Cash'], ['upi', 'UPI'], ['card', 'Card'], ['credit', 'Credit — pay later']].map(([m, l]) => (
                  <button key={m} type="button"
                    onClick={() => setPostingTpl(p => ({ ...p, method: m }))}
                    className={`flex-1 py-1.5 rounded-lg text-[11px] font-extrabold uppercase border transition-colors ${
                      (postingTpl.method || 'cash') === m ? 'bg-violet-600 text-white border-violet-600' : 'bg-white text-gray-500 border-gray-200 hover:border-violet-300 hover:text-violet-700'}`}>
                    {l}
                  </button>
                ))}
              </div>
              {(postingTpl.method || 'cash') === 'credit'
                ? <p className="text-[11px] text-orange-600 mt-1">Stays pending — Mark Paid when the money actually leaves.</p>
                : (postingTpl.method || 'cash') === 'cash'
                ? <p className="text-[11px] text-amber-600 mt-1">Comes out of today's cash drawer.</p>
                : <p className="text-[11px] text-sky-600 mt-1">Paid outside the drawer — does not touch cash.</p>}
            </div>
          </div>
        )}
      </Modal>

      {/* ============ CONFIRM DIALOG ============ */}
      <ConfirmDialog isOpen={!!confirm} onClose={() => setConfirm(null)} onConfirm={confirm?.run}
        title={confirm?.title} message={confirm?.message} confirmLabel={confirm?.label} loading={actionLoading} />

      {/* Delete is destructive — owner PIN, logged to the audit feed */}
      <PinConfirmModal isOpen={!!delTarget} onClose={() => { setDelTarget(null); setDelPinErr('') }}
        onSubmit={(pin) => doDelete(delTarget.id, pin)} busy={actionLoading} error={delPinErr}
        title={`Delete ${delTarget?.expense_number}?`}
        message="This expense will be permanently removed — logged with your PIN. Use Void to keep an audit trail."
        confirmLabel="Delete" />
    </div>
  )
}
