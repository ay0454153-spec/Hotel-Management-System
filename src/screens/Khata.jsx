import React, { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { BookOpen, CheckCircle2, ChevronDown, ChevronUp, RefreshCw, X } from 'lucide-react'
import { TopBar } from '../components/TopBar'
import { Button } from '../components/shared/Button'
import { useAuthStore } from '../store/authStore'
import { useSettingsStore } from '../store/settingsStore'
import { useToast } from '../components/Toast'
import { formatDistanceToNow, parseISO } from 'date-fns'
import { EmptyState } from '../components/EmptyState'

function fmtPrice(n, sym = '₹') { return `${sym}${Number(n || 0).toFixed(2)}` }

export function Khata() {
  const navigate = useNavigate()
  const toast = useToast()
  const { user } = useAuthStore()
  const currency = useSettingsStore(s => s.currency())
  
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [selectedCustomer, setSelectedCustomer] = useState(null)
  const [collectingBill, setCollectingBill] = useState(null)
  const [showRecentlyCollected, setShowRecentlyCollected] = useState(false)

  const load = async () => {
    setLoading(true)
    try {
      const d = await window.api.billing.getKhataSummary()
      setData(d)
    } catch (e) {
      console.error('Khata load error:', e)
      toast.error('Failed to load: ' + e.message)
    }
    setLoading(false)
  }

  useEffect(() => { load() }, [])

  const handleCollect = async (billId, method) => {
    try {
      const res = await window.api.billing.collectKhata(billId, user?.id, method)
      if (res.success) {
        toast.success(`₹${data?.byCustomer.find(c => selectedCustomer ? c.customer === selectedCustomer : true)?.total_amount || 0} collected from ${selectedCustomer || 'customer'}`)
        setCollectingBill(null)
        await load()
      } else {
        toast.error(res.error || 'Failed to collect payment')
      }
    } catch (e) {
      toast.error('Failed to collect payment')
    }
  }

  const filteredBills = data?.byCustomer?.filter(c => !selectedCustomer || c.customer === selectedCustomer) || []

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

  if (!data || data.pendingCount === 0) {
    return (
      <div className="flex flex-col h-full overflow-hidden">
        <TopBar title="Khata" subtitle="Credit management" actions={<Button variant="secondary" size="sm" icon={RefreshCw} onClick={load}>Refresh</Button>} />
        <div className="flex-1 flex items-center justify-center">
          <EmptyState icon={CheckCircle2} title="No pending khata" subtitle="All bills have been collected" />
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <TopBar title="Khata" subtitle="Credit management" actions={<Button variant="secondary" size="sm" icon={RefreshCw} onClick={load}>Refresh</Button>} />
      
      <div className="flex-1 flex overflow-hidden">
        {/* LEFT: Customer summary (40%) */}
        <div className="w-2/5 border-r border-gray-200 overflow-y-auto p-6 bg-gray-50">
          <div className="mb-6">
            <div className="text-sm text-gray-500 mb-1">Total Pending</div>
            <div className="text-4xl font-extrabold text-amber-600">{fmtPrice(data.totalPending, currency)}</div>
            <div className="text-sm text-gray-500 mt-1">{data.pendingCount} bill{data.pendingCount !== 1 ? 's' : ''}</div>
          </div>

          <div className="space-y-2">
            <button
              onClick={() => setSelectedCustomer(null)}
              className={`w-full text-left px-4 py-3 rounded-lg transition-all ${!selectedCustomer ? 'bg-amber-500 text-white' : 'bg-white hover:bg-gray-100'}`}
            >
              <div className="font-semibold">All Customers</div>
              <div className="text-sm opacity-80">{fmtPrice(data.totalPending, currency)} · {data.pendingCount} bills</div>
            </button>

            {data.byCustomer.map((c, idx) => (
              <button
                key={idx}
                onClick={() => setSelectedCustomer(c.customer)}
                className={`w-full text-left px-4 py-3 rounded-lg transition-all ${selectedCustomer === c.customer ? 'bg-amber-500 text-white' : 'bg-white hover:bg-gray-100'}`}
              >
                <div className="font-semibold">{c.customer}</div>
                <div className="text-sm opacity-80">{fmtPrice(c.total_amount, currency)} · {c.bill_count} bill{c.bill_count !== 1 ? 's' : ''}</div>
              </button>
            ))}
          </div>
        </div>

        {/* RIGHT: Bills list (60%) */}
        <div className="w-3/5 overflow-y-auto p-6">
          <div className="mb-4">
            <h2 className="text-lg font-bold text-gray-900">
              {selectedCustomer ? selectedCustomer : 'All Customers'}
            </h2>
            <p className="text-sm text-gray-500">
              {filteredBills.reduce((sum, c) => sum + c.bill_count, 0)} pending bill{filteredBills.reduce((sum, c) => sum + c.bill_count, 0) !== 1 ? 's' : ''}
            </p>
          </div>

          <div className="space-y-4">
            {filteredBills.map(customer => (
              <div key={customer.customer}>
                {data.byCustomer.find(c => c.customer === customer.customer)?.bill_count > 0 && (
                  <>
                    {selectedCustomer && (
                      <div className="text-sm font-semibold text-gray-700 mb-2">{customer.customer}</div>
                    )}
                    <div className="space-y-3">
                      {data?.byCustomer
                        .find(c => c.customer === customer.customer)
                        ?.bills?.filter(b => b.khata_status === 'pending')
                        .map(bill => (
                          <div key={bill.id} className="bg-white border border-gray-200 rounded-xl p-4 shadow-sm">
                            <div className="flex items-start justify-between mb-3">
                              <div>
                                <div className="text-xs text-gray-500 font-mono">{bill.bill_number}</div>
                                <div className="text-sm text-gray-700 mt-1">
                                  {bill.table_number ? `Table ${bill.table_number}` : 'Takeaway'}
                                </div>
                                <div className="text-xs text-gray-400 mt-1">
                                  {formatDistanceToNow(parseISO(bill.paid_at), { addSuffix: true })}
                                </div>
                              </div>
                              <div className="text-right">
                                <div className="text-xl font-bold text-amber-600">{fmtPrice(bill.grand_total, currency)}</div>
                                {bill.khata_customer_name && (
                                  <div className="text-xs text-gray-500 mt-1">{bill.khata_customer_name}</div>
                                )}
                              </div>
                            </div>

                            {collectingBill === bill.id ? (
                              <div className="mt-4 pt-4 border-t border-gray-200 bg-gray-50 rounded-lg p-4">
                                <div className="text-sm font-semibold text-gray-700 mb-3">
                                  Collect ₹{bill.grand_total.toFixed(2)}
                                </div>
                                <div className="flex gap-2">
                                  {['cash', 'upi', 'card'].map(method => (
                                    <button
                                      key={method}
                                      onClick={() => handleCollect(bill.id, method)}
                                      className="flex-1 py-2 px-4 rounded-lg text-sm font-bold capitalize transition-all bg-white border border-gray-200 hover:border-amber-400 hover:bg-amber-50"
                                    >
                                      {method}
                                    </button>
                                  ))}
                                </div>
                                <button
                                  onClick={() => setCollectingBill(null)}
                                  className="mt-3 w-full py-2 text-sm text-gray-500 hover:text-gray-700"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button
                                onClick={() => setCollectingBill(bill.id)}
                                className="mt-3 w-full py-2 bg-emerald-500 hover:bg-emerald-600 text-white text-sm font-bold rounded-lg transition-colors"
                              >
                                Collect Payment
                              </button>
                            )}
                          </div>
                        ))}
                    </div>
                  </>
                )}
              </div>
            ))}
          </div>

          {/* Recently Collected */}
          {data.recentlyCollected && data.recentlyCollected.length > 0 && (
            <div className="mt-8 border-t border-gray-200 pt-6">
              <button
                onClick={() => setShowRecentlyCollected(!showRecentlyCollected)}
                className="flex items-center gap-2 text-sm font-semibold text-gray-700 mb-4"
              >
                {showRecentlyCollected ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                Recently Collected ({data.recentlyCollected.length})
              </button>

              {showRecentlyCollected && (
                <div className="space-y-3">
                  {data.recentlyCollected.map(bill => (
                    <div key={bill.id} className="bg-gray-50 border border-gray-200 rounded-lg p-3">
                      <div className="flex items-start justify-between">
                        <div>
                          <div className="text-xs text-gray-500 font-mono">{bill.bill_number}</div>
                          <div className="text-sm text-gray-700 mt-1">
                            {bill.khata_customer_name || 'Customer'} · {bill.collection_method?.toUpperCase() || 'CASH'}
                          </div>
                          <div className="text-xs text-gray-400 mt-1">
                            Collected {formatDistanceToNow(parseISO(bill.collected_at), { addSuffix: true })}
                          </div>
                        </div>
                        <div className="text-sm font-bold text-emerald-600">
                          {fmtPrice(bill.grand_total, currency)}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
