import React, { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { BookOpen, CheckCircle2, ChevronDown, ChevronUp, RefreshCw, Search, X, Clock, AlertTriangle, User, Calendar, Receipt } from 'lucide-react'
import { TopBar } from '../components/TopBar'
import { Button } from '../components/shared/Button'
import { useAuthStore } from '../store/authStore'
import { useSettingsStore } from '../store/settingsStore'
import { useToast } from '../components/Toast'
import { formatDistanceToNow, parseISO, differenceInDays, isValid } from 'date-fns'

function safeDate(value) {
  if (!value) return null
  const d = parseISO(value)
  return isValid(d) ? d : null
}
import { EmptyState } from '../components/EmptyState'

function fmtPrice(n, sym = '₹') { return `${sym}${Number(n || 0).toFixed(2)}` }

function getAgingColor(days) {
  if (days > 30) return 'text-red-600 bg-red-50 border-red-200'
  if (days > 7) return 'text-amber-600 bg-amber-50 border-amber-200'
  return 'text-emerald-600 bg-emerald-50 border-emerald-200'
}

function getAgingLabel(days) {
  if (days > 30) return 'Overdue'
  if (days > 7) return 'Pending'
  return 'Recent'
}

export function Khata() {
  const navigate = useNavigate()
  const toast = useToast()
  const { user } = useAuthStore()
  const currency = useSettingsStore(s => s.currency())
  
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [selectedCustomer, setSelectedCustomer] = useState(null)
  const [customerFilter, setCustomerFilter] = useState('')
  const [collectingBill, setCollectingBill] = useState(null)
  const [partialAmount, setPartialAmount] = useState('')
  const [showRecentlyCollected, setShowRecentlyCollected] = useState(false)
  const [lastUpdated, setLastUpdated] = useState(null)

  const load = async () => {
    setLoading(true)
    try {
      const d = await window.api.billing.getKhataSummary()
      // Log only aggregate counts — never customer names/phones (PII).
      console.log('Khata load:', { customers: d?.byCustomer?.length || 0, pending: d?.pendingCount || 0 })
      setData(d)
      setLastUpdated(new Date())
    } catch (e) {
      console.error('Khata load error:', e)
      toast.error('Failed to load: ' + e.message)
    }
    setLoading(false)
  }

  useEffect(() => { load() }, [])

  // Auto-refresh when window gains focus
  useEffect(() => {
    const handleFocus = () => {
      load()
    }

    window.addEventListener('focus', handleFocus)
    return () => window.removeEventListener('focus', handleFocus)
  }, [])

  const handleCollect = async (billId, method) => {
    try {
      const amount = partialAmount ? parseFloat(partialAmount) : null
      const res = await window.api.billing.collectKhata(billId, user?.id, method, amount)
      if (res.success) {
        const name = selectedGroup?.customer || 'customer'
        toast.success(`₹${amount != null ? amount : (res.collected ?? 0)} collected from ${name}`)
        setCollectingBill(null)
        setPartialAmount('')
        await load()
      } else {
        toast.error(res.error || 'Failed to collect payment')
      }
    } catch (e) {
      toast.error('Failed to collect payment')
    }
  }

  // Stable group key: customer_id when linked, else the normalized legacy name.
  const groupKey = (c) => (c.customer_id != null ? `id:${c.customer_id}` : `name:${(c.customer || 'Unknown').toLowerCase().trim()}`)

  const filteredCustomers = data?.byCustomer?.filter(c => {
    const matchesSelection = !selectedCustomer || groupKey(c) === selectedCustomer
    const q = customerFilter.toLowerCase().trim()
    const matchesFilter = !q || (c.customer || '').toLowerCase().includes(q) || (c.phone || '').includes(q)
    return matchesSelection && matchesFilter
  }) || []

  const totalBillCount = filteredCustomers.reduce((sum, c) => sum + (c.bills?.length || 0), 0)
  const selectedGroup = data?.byCustomer?.find(c => groupKey(c) === selectedCustomer) || null

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-2 border-amber-500/30 border-t-amber-500 rounded-full animate-spin" />
          <span className="text-sm text-gray-500">Loading...</span>
        </div>
      </div>
    )
  }

  if (!data || (data.pendingCount === 0 && !showRecentlyCollected)) {
    return (
      <div className="flex flex-col h-full overflow-hidden">
        <TopBar
        title="Khata"
        subtitle="Credit management"
        actions={
          <div className="flex items-center gap-3">
            {lastUpdated && (
              <span className="text-xs text-gray-500">
                Updated {formatDistanceToNow(lastUpdated, { addSuffix: true })}
              </span>
            )}
            <Button
              variant={showRecentlyCollected ? "primary" : "secondary"}
              size="sm"
              icon={showRecentlyCollected ? BookOpen : CheckCircle2}
              onClick={() => setShowRecentlyCollected(!showRecentlyCollected)}
            >
              {showRecentlyCollected ? 'Show Pending' : 'Show Collected'}
            </Button>
            <Button variant="primary" size="sm" icon={RefreshCw} onClick={load}>Refresh</Button>
          </div>
        }
      />
        <div className="flex-1 flex items-center justify-center">
          <EmptyState icon={CheckCircle2} title="No pending khata" subtitle="All bills have been collected" />
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <TopBar
        title="Khata"
        subtitle="Credit management"
        actions={
          <div className="flex items-center gap-3">
            {lastUpdated && (
              <span className="text-xs text-gray-500">
                Updated {formatDistanceToNow(lastUpdated, { addSuffix: true })}
              </span>
            )}
            <Button
              variant={showRecentlyCollected ? "primary" : "secondary"}
              size="sm"
              icon={showRecentlyCollected ? BookOpen : CheckCircle2}
              onClick={() => setShowRecentlyCollected(!showRecentlyCollected)}
            >
              {showRecentlyCollected ? 'Show Pending' : 'Show Collected'}
            </Button>
            <Button variant="primary" size="sm" icon={RefreshCw} onClick={load}>Refresh</Button>
          </div>
        }
      />

      <div className="flex-1 flex overflow-hidden">
        {!showRecentlyCollected ? (
          <>
            {/* LEFT: Customer summary (40%) */}
            <div className="w-2/5 border-r border-gray-200 overflow-y-auto p-6 bg-gray-50">
              <div className="mb-6 p-4 bg-gradient-to-br from-amber-500 to-orange-600 rounded-xl text-white shadow-lg">
                <div className="flex items-center gap-2 mb-2">
                  <BookOpen className="w-5 h-5" />
                  <span className="text-sm font-medium opacity-90">Total Outstanding</span>
                </div>
                <div className="text-4xl font-extrabold">{fmtPrice(data.totalPending, currency)}</div>
                <div className="text-sm opacity-80 mt-1">{data.pendingCount} pending bill{data.pendingCount !== 1 ? 's' : ''}</div>
              </div>

              <div className="mb-4">
                <div className="relative">
                  <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                  <input
                    type="text"
                    value={customerFilter}
                    onChange={e => setCustomerFilter(e.target.value)}
                    placeholder="Search customers..."
                    className="w-full pl-10 pr-10 py-2.5 rounded-lg border border-gray-200 bg-white text-sm outline-none focus:border-amber-400 focus:ring-2 focus:ring-amber-100"
                  />
                  {customerFilter && (
                    <button
                      onClick={() => setCustomerFilter('')}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>

              <div className="space-y-2">
                <button
                  onClick={() => setSelectedCustomer(null)}
                  className={`w-full text-left px-4 py-3 rounded-lg transition-all border-2 ${!selectedCustomer ? 'bg-amber-500 border-amber-500 text-white shadow-md' : 'bg-white border-gray-200 hover:border-amber-300 hover:bg-amber-50'}`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <User className="w-4 h-4" />
                      <span className="font-semibold">All Customers</span>
                    </div>
                    <div className="text-sm font-bold">{fmtPrice(data.totalPending, currency)}</div>
                  </div>
                  <div className="text-sm opacity-80 mt-1">{data.pendingCount} bill{data.pendingCount !== 1 ? 's' : ''}</div>
                </button>

                {filteredCustomers.map((c) => {
                  const oldestDate = safeDate(c.oldest_bill)
                  const days = oldestDate ? differenceInDays(new Date(), oldestDate) : 0
                  const agingColor = getAgingColor(days)
                  const agingLabel = getAgingLabel(days)
                  const key = groupKey(c)
                  return (
                    <button
                      key={key}
                      onClick={() => setSelectedCustomer(key)}
                      className={`w-full text-left px-4 py-3 rounded-lg transition-all border-2 ${selectedCustomer === key ? 'bg-amber-500 border-amber-500 text-white shadow-md' : 'bg-white border-gray-200 hover:border-amber-300 hover:bg-amber-50'}`}
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <User className="w-4 h-4" />
                          <span className="font-semibold">{c.customer}</span>
                        </div>
                        <div className="text-sm font-bold">{fmtPrice(c.total_amount, currency)}</div>
                      </div>
                      {c.phone && <div className="text-xs opacity-80 mt-0.5">{c.phone}</div>}
                      <div className="flex items-center justify-between mt-1">
                        <div className="text-sm opacity-80">{c.bill_count} bill{c.bill_count !== 1 ? 's' : ''}</div>
                        <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${agingColor}`}>
                          {agingLabel}
                        </span>
                      </div>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* RIGHT: Bills list (60%) */}
            <div className="w-3/5 overflow-y-auto p-6">
              <div className="mb-4 flex items-center justify-between">
                <div>
                  <h2 className="text-lg font-bold text-gray-900">
                    {selectedGroup ? selectedGroup.customer : 'All Customers'}
                  </h2>
                  <p className="text-sm text-gray-500">
                    {totalBillCount} pending bill{totalBillCount !== 1 ? 's' : ''}
                    {selectedGroup?.phone ? ` · ${selectedGroup.phone}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-2 text-sm text-gray-500">
                  <Calendar className="w-4 h-4" />
                  <span>{new Date().toLocaleDateString()}</span>
                </div>
              </div>

              <div className="space-y-4">
                {filteredCustomers.map(customer => (
                  <div key={groupKey(customer)}>
                    {customer.bill_count > 0 && (
                      <>
                        {selectedCustomer && (
                          <div className="text-sm font-semibold text-gray-700 mb-2 flex items-center gap-2">
                            <User className="w-4 h-4" />
                            {customer.customer}
                          </div>
                        )}
                        <div className="space-y-3">
                          {customer.bills?.filter(b => b.khata_status === 'pending')
                            .map(bill => {
                              const billPaidAt = safeDate(bill.paid_at)
                              const days = billPaidAt ? differenceInDays(new Date(), billPaidAt) : 0
                              const agingColor = getAgingColor(days)
                              const agingLabel = getAgingLabel(days)
                              return (
                                <div key={bill.id} className="bg-white border border-gray-200 rounded-xl p-4 shadow-sm hover:shadow-md transition-shadow">
                                  <div className="flex items-start justify-between mb-3">
                                    <div className="flex-1">
                                      <div className="flex items-center gap-2 mb-1">
                                        <Receipt className="w-4 h-4 text-gray-400" />
                                        <span className="text-xs text-gray-500 font-mono">{bill.bill_number}</span>
                                        <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${agingColor}`}>
                                          {agingLabel}
                                        </span>
                                      </div>
                                      <div className="text-sm text-gray-700 mt-1 flex items-center gap-2">
                                        {bill.table_number ? (
                                          <>
                                            <span className="font-medium">Table {bill.table_number}</span>
                                          </>
                                        ) : (
                                          <span className="font-medium">Takeaway</span>
                                        )}
                                      </div>
                                      <div className="text-xs text-gray-400 mt-1 flex items-center gap-1">
                                        <Clock className="w-3 h-3" />
                                        {billPaidAt ? formatDistanceToNow(billPaidAt, { addSuffix: true }) : 'Unknown date'}
                                      </div>
                                    </div>
                                    <div className="text-right ml-4">
                                      <div className="text-2xl font-bold text-amber-600">{fmtPrice(bill.outstanding, currency)}</div>
                                      {Number(bill.collected) > 0 && (
                                        <div className="text-[11px] text-gray-400">of {fmtPrice(bill.grand_total, currency)}</div>
                                      )}
                                      {bill.khata_customer_name && (
                                        <div className="text-xs text-gray-500 mt-1">{bill.khata_customer_name}</div>
                                      )}
                                    </div>
                                  </div>

                                  {collectingBill === bill.id ? (
                                    <div className="mt-4 pt-4 border-t border-gray-200 bg-gradient-to-r from-emerald-50 to-teal-50 rounded-lg p-4">
                                      <div className="text-sm font-semibold text-gray-700 mb-3 flex items-center gap-2">
                                        <AlertTriangle className="w-4 h-4 text-amber-500" />
                                        Collect Payment
                                      </div>

                                      {/* Customer info — who you're collecting from */}
                                      <div className="mb-3 bg-white border border-emerald-200 rounded-lg p-3">
                                        <div className="flex items-center gap-2 text-sm font-bold text-gray-800">
                                          <User className="w-4 h-4 text-emerald-600" />
                                          {customer.customer || bill.khata_customer_name || 'Walk-in customer'}
                                        </div>
                                        {(customer.phone || customer.address) && (
                                          <div className="mt-1.5 ml-6 space-y-0.5">
                                            {customer.phone && (
                                              <div className="text-xs text-gray-600 flex items-center gap-1.5">
                                                <span className="text-gray-400">📞</span>{customer.phone}
                                              </div>
                                            )}
                                            {customer.address && (
                                              <div className="text-xs text-gray-600 flex items-center gap-1.5">
                                                <span className="text-gray-400">📍</span>{customer.address}
                                              </div>
                                            )}
                                          </div>
                                        )}
                                      </div>

                                      <div className="mb-3">
                                        <label className="text-xs text-gray-500 mb-1 block">Amount (optional for partial payment)</label>
                                        <input
                                          type="number"
                                          value={partialAmount}
                                          onChange={e => setPartialAmount(e.target.value)}
                                          placeholder={`Full amount: ${bill.grand_total.toFixed(2)}`}
                                          className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100"
                                          max={bill.grand_total}
                                          min={0}
                                          step={0.01}
                                        />
                                        {partialAmount && (
                                          <div className="text-xs text-gray-500 mt-1">
                                            Remaining: {fmtPrice(bill.grand_total - parseFloat(partialAmount), currency)}
                                          </div>
                                        )}
                                      </div>

                                      <div className="flex gap-2">
                                        {['cash', 'upi', 'card'].map(method => (
                                          <button
                                            key={method}
                                            onClick={() => handleCollect(bill.id, method)}
                                            className="flex-1 py-2 px-4 rounded-lg text-sm font-bold capitalize transition-all bg-white border border-gray-200 hover:border-emerald-400 hover:bg-emerald-50 hover:text-emerald-700"
                                          >
                                            {method}
                                          </button>
                                        ))}
                                      </div>
                                      <button
                                        onClick={() => {
                                          setCollectingBill(null)
                                          setPartialAmount('')
                                        }}
                                        className="mt-3 w-full py-2 text-sm text-gray-500 hover:text-gray-700 font-medium"
                                      >
                                        Cancel
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      onClick={() => setCollectingBill(bill.id)}
                                      className="mt-3 w-full py-2.5 bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-600 hover:to-teal-600 text-white text-sm font-bold rounded-lg transition-all shadow-md hover:shadow-lg flex items-center justify-center gap-2"
                                    >
                                      <BookOpen className="w-4 h-4" />
                                      Collect Payment
                                    </button>
                                  )}
                                </div>
                              )
                            })}
                        </div>
                      </>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </>
        ) : (
          /* Recently Collected View */
          <div className="w-full overflow-y-auto p-6">
            <div className="mb-6">
              <h2 className="text-lg font-bold text-gray-900">Recently Collected</h2>
              <p className="text-sm text-gray-500">
                {data.recentlyCollected?.length || 0} collected bill{data.recentlyCollected?.length !== 1 ? 's' : ''}
              </p>
            </div>

            {data.recentlyCollected && data.recentlyCollected.length > 0 ? (
              <div className="space-y-3">
                {data.recentlyCollected.map(bill => (
                  <div key={bill.id} className="bg-white border border-gray-200 rounded-xl p-4 shadow-sm">
                    <div className="flex items-start justify-between">
                      <div className="flex-1">
                        <div className="flex items-center gap-2 mb-1">
                          <Receipt className="w-4 h-4 text-gray-400" />
                          <span className="text-xs text-gray-500 font-mono">{bill.bill_number}</span>
                          <span className="text-xs px-2 py-0.5 rounded-full font-medium bg-emerald-100 text-emerald-700">
                            Collected
                          </span>
                        </div>
                        <div className="text-sm text-gray-700 mt-1">
                          {bill.khata_customer_name || 'Customer'}
                        </div>
                        <div className="text-xs text-gray-500 mt-1">
                          {bill.collection_method?.toUpperCase() || 'CASH'} · Collected by {bill.collected_by_name || 'Unknown'}
                        </div>
                        <div className="text-xs text-gray-400 mt-1 flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {(() => {
                            const collectedAt = safeDate(bill.collected_at)
                            return collectedAt ? formatDistanceToNow(collectedAt, { addSuffix: true }) : 'Unknown date'
                          })()}
                        </div>
                      </div>
                      <div className="text-right ml-4">
                        <div className="text-2xl font-bold text-emerald-600">{fmtPrice(bill.grand_total, currency)}</div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="flex items-center justify-center py-12">
                <EmptyState icon={CheckCircle2} title="No collected bills" subtitle="No payments have been collected yet" />
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
