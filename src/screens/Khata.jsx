import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import { useServiceChanged } from '../hooks/useServiceChanged'
import { useNavigate } from 'react-router-dom'
import { RefreshCw, Search, X, UserPlus, Layers, CheckCircle2 } from 'lucide-react'
import { TopBar } from '../components/TopBar'
import { Button } from '../components/shared/Button'
import { EmptyState } from '../components/EmptyState'
import { useAuthStore } from '../store/authStore'
import { useSettingsStore } from '../store/settingsStore'
import { useToast } from '../components/Toast'
import { waMeUrl, smsUrl, buildKhataShareText, buildKhataReminderText } from '../utils/billShare'
import { KhataSummary } from '../components/khata/KhataSummary'
import { KhataGroupFilters } from '../components/khata/KhataGroupFilters'
import { KhataCustomerTable } from '../components/khata/KhataCustomerTable'
import { KhataCustomerDetail } from '../components/khata/KhataCustomerDetail'
import { KhataGroupManager } from '../components/khata/KhataGroupManager'
import { KhataCustomerModal } from '../components/khata/KhataCustomerModal'
import { KhataReminderModal } from '../components/khata/KhataReminderModal'
import { ExportMenu } from '../components/reports/ExportMenu'
import { reportDoc } from '../utils/reportDoc'
import { format } from 'date-fns'

const MANAGE_ROLES = ['owner', 'manager']

export function Khata() {
  const navigate = useNavigate()
  const toast = useToast()
  const { user } = useAuthStore()
  const currency = useSettingsStore(s => s.currency())
  const restaurantName = useSettingsStore(s => s.restaurantName())
  const canManage = MANAGE_ROLES.includes(user?.role)

  const [data, setData] = useState(null)
  const [groups, setGroups] = useState([])
  const [customers, setCustomers] = useState([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [selectedGroup, setSelectedGroup] = useState('all')
  const [lastUpdated, setLastUpdated] = useState(null)

  // Modals / panels
  const [detailCustomer, setDetailCustomer] = useState(null)
  const [detailHistory, setDetailHistory] = useState(null)
  const [historyLoading, setHistoryLoading] = useState(false)
  const [customerModal, setCustomerModal] = useState({ open: false, customer: null })
  const [groupManagerOpen, setGroupManagerOpen] = useState(false)
  const [reminderCustomer, setReminderCustomer] = useState(null)
  const [saving, setSaving] = useState(false)
  const [collecting, setCollecting] = useState(false)
  // Collect retry identity — a double-fire replays the stored payment result
  // instead of posting a second collection row.
  const collectIdemKeyRef = useRef(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [summary, groupList, customerList] = await Promise.all([
        window.api.billing.getKhataSummary(),
        window.api.customerGroups?.list?.() ?? [],
        window.api.customers.list(),
      ])
      setData(summary)
      setGroups(Array.isArray(groupList) ? groupList : [])
      setCustomers(Array.isArray(customerList) ? customerList : [])
      setLastUpdated(new Date())
    } catch (e) {
      console.error('Khata load error:', e)
      toast.error('Failed to load: ' + e.message)
    }
    setLoading(false)
  }, [])

  useEffect(() => { load() }, [load])
  useEffect(() => {
    const onFocus = () => load()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [load])

  // Refetches the open detail panel's history — collect + the service-changed
  // push both land here so a bill written on another screen shows instantly.
  const refreshDetail = async (customer) => {
    if (!customer || customer.legacy || !customer.id) return
    try {
      const res = await window.api.customers.history(customer.id)
      setDetailHistory(Array.isArray(res) ? res : (res?.bills || []))
    } catch { /* keep stale rows — the next refresh retries */ }
  }

  // completePayment/collectKhata broadcast service-changed from every screen;
  // without this the grid only refreshed on mount/focus/manual Refresh.
  useServiceChanged(() => { load(); refreshDetail(detailCustomer) })

  // ---- Merge: all active customers + khata overlay + legacy unlinked ----
  const rows = useMemo(() => {
    const byCustomer = data?.byCustomer || []
    const khataById = new Map(byCustomer.filter(c => c.linked && c.customer_id != null).map(c => [c.customer_id, c]))
    const merged = customers
      .filter(c => c.is_active !== 0)
      .map(c => {
        const k = khataById.get(c.id)
        return {
          id: c.id,
          customer: c.name,
          name: c.name,
          phone: c.phone || '',
          address: c.address || '',
          group_id: c.group_id ?? null,
          group_name: c.group_name || null,
          permit_holder: c.permit_holder,
          permit_number: c.permit_number,
          notes: c.notes,
          is_active: c.is_active,
          bill_count: k?.bill_count || 0,
          total_amount: k?.total_amount || 0,
          oldest_bill: k?.oldest_bill || null,
          bills: k?.bills || [],
          linked: true,
          legacy: false,
        }
      })
    // Legacy unlinked khata entries — no customer_id, never auto-assigned.
    const legacy = byCustomer.filter(c => !c.linked).map(c => ({
      id: null,
      customer: c.customer,
      name: c.customer,
      phone: c.phone || '',
      address: '',
      group_id: null,
      group_name: null,
      bill_count: c.bill_count,
      total_amount: c.total_amount,
      oldest_bill: c.oldest_bill,
      bills: c.bills || [],
      linked: false,
      legacy: true,
    }))
    return [...merged, ...legacy]
  }, [data, customers])

  // ---- Group stats (derived — never stored) ----
  const groupStats = useMemo(() => {
    const stats = {}
    for (const r of rows) {
      if (r.group_id == null) continue
      if (!stats[r.group_id]) stats[r.group_id] = { outstanding: 0, openBills: 0, withDue: 0 }
      stats[r.group_id].outstanding += Number(r.total_amount || 0)
      stats[r.group_id].openBills += Number(r.bill_count || 0)
      if (Number(r.total_amount) > 0) stats[r.group_id].withDue += 1
    }
    return stats
  }, [rows])

  const activeGroups = useMemo(() => groups.filter(g => g.is_active), [groups])

  // ---- Filtering ----
  const filteredRows = useMemo(() => {
    const q = search.toLowerCase().trim()
    return rows.filter(r => {
      if (selectedGroup !== 'all' && r.group_id !== selectedGroup) return false
      if (!q) return true
      return (r.customer || '').toLowerCase().includes(q)
        || (r.phone || '').includes(q)
        || (r.group_name || '').toLowerCase().includes(q)
    })
  }, [rows, selectedGroup, search])

  // Arrow-key nav — ↑/↓ highlight a customer row, Enter opens the detail panel.
  const [highlightedIdx, setHighlightedIdx] = useState(-1)
  useEffect(() => { setHighlightedIdx(-1) }, [search, selectedGroup])
  const modalOpen = detailCustomer || customerModal.open || groupManagerOpen || reminderCustomer
  const navKey = (e) => {
    if (modalOpen) return
    if (e.key === 'ArrowDown') { e.preventDefault(); setHighlightedIdx(i => Math.min(i + 1, filteredRows.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHighlightedIdx(i => Math.max(i - 1, 0)) }
    else if (e.key === 'Enter') {
      const idx = highlightedIdx < 0 ? 0 : highlightedIdx
      if (filteredRows[idx]) { e.preventDefault(); openDetail(filteredRows[idx]) }
    }
  }
  useEffect(() => {
    const onKey = (e) => {
      const tag = (e.target?.tagName || '').toLowerCase()
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable) return
      if (modalOpen) return
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter') navKey(e)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [filteredRows, highlightedIdx, modalOpen])
  useEffect(() => {
    if (highlightedIdx < 0) return
    document.querySelector(`[data-row-idx="${highlightedIdx}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [highlightedIdx])

  // ---- KPIs ----
  const customersWithDue = useMemo(() => rows.filter(r => Number(r.total_amount) > 0).length, [rows])
  const selectedGroupObj = selectedGroup === 'all' ? null : groups.find(g => g.id === selectedGroup)

  // ---- Detail modal ----
  const openDetail = async (r) => {
    if (r.legacy || !r.id) {
      // Legacy unlinked — no customer record; show its khata bills only.
      setDetailCustomer(r)
      setDetailHistory((r.bills || []).map(b => ({ ...b, collected: b.collected ?? 0 })))
      return
    }
    setDetailCustomer(r)
    setHistoryLoading(true)
    try {
      const res = await window.api.customers.history(r.id)
      setDetailHistory(Array.isArray(res) ? res : (res?.bills || []))
    } catch { setDetailHistory([]) }
    finally { setHistoryLoading(false) }
  }

  // ---- Collect ----
  const handleCollect = async (billId, method, amount) => {
    setCollecting(true)
    try {
      const res = await window.api.billing.collectKhata(
        billId, user?.id, method, amount,
        (collectIdemKeyRef.current ||= crypto.randomUUID())
      )
      collectIdemKeyRef.current = null // outcome arrived — next collect is a new attempt
      if (res.success) {
        toast.success(`₹${amount != null ? amount : (res.collected ?? 0)} collected`)
        await load()
        await refreshDetail(detailCustomer)
      } else {
        toast.error(res.error || 'Failed to collect payment')
      }
    } catch (e) {
      toast.error('Failed to collect payment')
    }
    setCollecting(false)
  }

  // ---- Customer save (add/edit) ----
  const handleSaveCustomer = async (form) => {
    setSaving(true)
    try {
      const isEdit = !!customerModal.customer?.id
      const res = isEdit
        ? await window.api.customers.update(customerModal.customer.id, form)
        : await window.api.customers.create(form)
      if (res.success) {
        toast.success(isEdit ? 'Customer updated' : 'Customer added')
        setCustomerModal({ open: false, customer: null })
        await load()
      } else {
        toast.error(res.error || 'Failed to save customer')
      }
    } catch (e) {
      toast.error('Failed to save customer')
    }
    setSaving(false)
  }

  // ---- Group ops ----
  const handleCreateGroup = async (name) => {
    const res = await window.api.customerGroups.create({ name })
    if (res.success) { toast.success('Group created'); await load() }
    else toast.error(res.error || 'Failed to create group')
  }
  const handleRenameGroup = async (id, name) => {
    const res = await window.api.customerGroups.update(id, { name })
    if (res.success) { toast.success('Group updated'); await load() }
    else toast.error(res.error || 'Failed to update group')
  }
  const handleSetGroupActive = async (id, active) => {
    const res = active
      ? await window.api.customerGroups.reactivate(id)
      : await window.api.customerGroups.deactivate(id)
    if (res.success) { toast.success(active ? 'Group reactivated' : 'Group deactivated'); await load() }
    else toast.error(res.error || 'Failed to update group')
  }

  // ---- Share helpers ----
  const pendingBillsFor = (r) => (r.bills || []).filter(b => b.khata_status === 'pending')
  const shareText = (r) => buildKhataShareText({
    restaurantName,
    customerName: r.customer || r.name,
    groupName: r.group_name,
    bills: pendingBillsFor(r),
    totalOutstanding: r.total_amount,
  })
  const reminderText = (r) => buildKhataReminderText({
    restaurantName,
    customerName: r.customer || r.name,
    groupName: r.group_name,
    totalOutstanding: r.total_amount,
  })
  const openExternal = async (url, errMsg) => {
    if (!url) { toast.error(errMsg || 'Customer phone number is not available.'); return }
    const res = await window.api.app?.openExternal?.(url)
    if (res && res.success === false) toast.error(res.error || 'Could not open')
  }
  const handleWhatsApp = (r) => openExternal(waMeUrl(r.phone, shareText(r)), 'Customer phone number is not available.')
  const handleSms = (r) => openExternal(smsUrl(r.phone, shareText(r)), 'Customer phone number is not available.')
  const handleReminderWhatsApp = (r) => openExternal(waMeUrl(r.phone, reminderText(r)), 'Customer phone number is not available.')
  const handleReminderSms = (r) => openExternal(smsUrl(r.phone, reminderText(r)), 'Customer phone number is not available.')
  const handlePdf = async (r) => {
    if (!r.id) { toast.error('PDF statement is only available for saved customers'); return }
    const res = await window.api.billing.khataStatementToPDF(r.id)
    if (res?.success) toast.success('Statement saved')
    else if (!res?.cancelled) toast.error(res?.error || 'Failed to generate statement')
  }

  // ---- Render ----
  if (loading && !data) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-2 border-amber-500/30 border-t-amber-500 rounded-full animate-spin" />
          <span className="text-sm text-gray-500">Loading...</span>
        </div>
      </div>
    )
  }

  const empty = rows.length === 0

  // Unified export doc — mirrors the filtered outstanding table exactly.
  const outstandingDoc = reportDoc({
    title: 'Customer Outstanding (Khata)',
    subtitle: 'Pending khata balances',
    meta: [
      ...(selectedGroupObj ? [['Group', selectedGroupObj.name]] : []),
      ...(search.trim() ? [['Search', search.trim()]] : []),
      ['Customers', filteredRows.length],
      ['Total Outstanding', `${currency}${filteredRows.reduce((s, r) => s + Number(r.total_amount || 0), 0).toLocaleString('en-IN')}`],
    ],
    head: [
      { label: 'Customer' }, { label: 'Phone' }, { label: 'Group' },
      { label: 'Open Bills', right: true }, { label: 'Outstanding', right: true },
      { label: 'Oldest Bill' },
    ],
    rows: filteredRows.map(r => [
      r.customer, r.phone || '—', r.group_name || '—',
      r.bill_count || 0,
      `${currency}${Number(r.total_amount || 0).toLocaleString('en-IN')}`,
      r.oldest_bill || '—',
    ]),
    foot: [[
      'Total', '', '',
      filteredRows.reduce((s, r) => s + (r.bill_count || 0), 0),
      `${currency}${filteredRows.reduce((s, r) => s + Number(r.total_amount || 0), 0).toLocaleString('en-IN')}`,
      '',
    ]],
  })

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <TopBar
        title="Khata"
        subtitle="Customer Credit & Collections"
        actions={
          <div className="flex items-center gap-2">
            {lastUpdated && <span className="text-xs text-gray-400 mr-1">Updated {lastUpdated.toLocaleTimeString()}</span>}
            <ExportMenu doc={outstandingDoc} dateTag={format(new Date(), 'yyyy-MM-dd')} />
            <Button size="sm" variant="secondary" icon={UserPlus} onClick={() => setCustomerModal({ open: true, customer: null })}>Add Customer</Button>
            {canManage && <Button size="sm" variant="secondary" icon={Layers} onClick={() => setGroupManagerOpen(true)}>Groups</Button>}
            <Button size="sm" icon={RefreshCw} onClick={load}>Refresh</Button>
          </div>
        }
      />

      <div className="flex-1 overflow-y-auto p-4 space-y-4" style={{ scrollPaddingTop: 52, scrollPaddingBottom: 72 }}>
        <KhataSummary
          totalOutstanding={data?.totalPending || 0}
          openBills={data?.pendingCount || 0}
          customersWithDue={customersWithDue}
          groupCount={activeGroups.length}
          currency={currency}
        />

        {/* Search + group filters */}
        <div className="flex flex-col gap-3">
          <div className="relative max-w-md">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              type="text" value={search} onChange={e => setSearch(e.target.value)}
              onKeyDown={navKey}
              placeholder="Search customer / phone / group... (↑↓ Enter)"
              className="w-full pl-9 pr-8 py-2 text-sm rounded-lg border border-gray-200 bg-white outline-none focus:border-amber-400 focus:ring-2 focus:ring-amber-100"
            />
            {search && (
              <button onClick={() => setSearch('')} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600">
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
          <KhataGroupFilters
            groups={activeGroups}
            selected={selectedGroup}
            onSelect={setSelectedGroup}
            totalCount={rows.length}
          />
        </div>

        {/* Selected group summary */}
        {selectedGroupObj && (
          <div className="flex items-center justify-between bg-violet-50/60 border border-violet-100 rounded-lg px-4 py-2.5">
            <div className="flex items-center gap-4">
              <span className="text-sm font-bold text-violet-800 uppercase tracking-wide">{selectedGroupObj.name}</span>
              <span className="text-xs text-gray-600">{selectedGroupObj.customer_count ?? 0} customers</span>
              <span className="text-xs text-gray-600">{groupStats[selectedGroup]?.withDue ?? 0} with outstanding</span>
              <span className="text-xs font-bold text-amber-600">₹{Number(groupStats[selectedGroup]?.outstanding || 0).toLocaleString('en-IN')} outstanding</span>
              <span className="text-xs text-gray-600">{groupStats[selectedGroup]?.openBills ?? 0} open bills</span>
            </div>
            {canManage && (
              <Button size="xs" variant="secondary" onClick={() => setGroupManagerOpen(true)}>Edit Group</Button>
            )}
          </div>
        )}

        {/* Customer table */}
        {empty ? (
          <div className="bg-white border border-gray-200 rounded-lg py-16">
            <EmptyState icon={CheckCircle2} title="No customers yet" description="Add a customer to start tracking Khata" />
            <div className="flex justify-center mt-3">
              <Button size="sm" icon={UserPlus} onClick={() => setCustomerModal({ open: true, customer: null })}>Add Customer</Button>
            </div>
          </div>
        ) : filteredRows.length === 0 ? (
          <div className="bg-white border border-gray-200 rounded-lg py-16">
            <EmptyState icon={CheckCircle2}
              title={selectedGroup !== 'all' ? 'No customers in this group' : 'No matching customers'}
              description={selectedGroup !== 'all' ? 'Assign customers to this group or pick another filter' : 'Try a different search'} />
          </div>
        ) : (
          <KhataCustomerTable
            rows={filteredRows}
            highlightedIdx={highlightedIdx}
            currency={currency}
            canManage={canManage}
            onView={openDetail}
            onCollect={(r) => openDetail(r)}
            onEdit={(r) => setCustomerModal({ open: true, customer: r })}
            onPdf={handlePdf}
            onWhatsApp={handleWhatsApp}
            onSms={handleSms}
            onReminder={(r) => setReminderCustomer(r)}
          />
        )}
      </div>

      {/* Modals */}
      <KhataCustomerDetail
        isOpen={!!detailCustomer}
        onClose={() => { setDetailCustomer(null); setDetailHistory(null) }}
        customer={detailCustomer}
        history={detailHistory}
        historyLoading={historyLoading}
        currency={currency}
        collecting={collecting}
        user={user}
        onCollect={handleCollect}
        onPdf={handlePdf}
        onWhatsApp={handleWhatsApp}
        onSms={handleSms}
        onReminder={(r) => setReminderCustomer(r)}
      />
      <KhataCustomerModal
        isOpen={customerModal.open}
        onClose={() => setCustomerModal({ open: false, customer: null })}
        customer={customerModal.customer}
        groups={activeGroups}
        onSave={handleSaveCustomer}
        saving={saving}
      />
      <KhataGroupManager
        isOpen={groupManagerOpen}
        onClose={() => setGroupManagerOpen(false)}
        groups={groups}
        groupStats={groupStats}
        onCreate={handleCreateGroup}
        onRename={handleRenameGroup}
        onSetActive={handleSetGroupActive}
        busy={saving}
      />
      <KhataReminderModal
        isOpen={!!reminderCustomer}
        onClose={() => setReminderCustomer(null)}
        customer={reminderCustomer}
        message={reminderCustomer ? reminderText(reminderCustomer) : ''}
        currency={currency}
        onWhatsApp={handleReminderWhatsApp}
        onSms={handleReminderSms}
      />
    </div>
  )
}
