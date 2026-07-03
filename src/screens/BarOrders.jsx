import React, { useState, useEffect, useCallback } from 'react'
import { Wine, RefreshCw, Clock } from 'lucide-react'
import { TopBar } from '../components/TopBar'
import { Button } from '../components/shared/Button'
import { EmptyState } from '../components/EmptyState'
import { useToast } from '../components/Toast'
import { useT } from '../hooks/useT'
import { formatDistanceToNow, parseISO } from 'date-fns'

export function BarOrders() {
  const toast = useToast()
  const t = useT()
  const [bills, setBills] = useState([])
  const [loading, setLoading] = useState(true)
  const [selectedDate, setSelectedDate] = useState(
    new Date().toISOString().split('T')[0]
  )

  const load = useCallback(async () => {
    try {
      const data = await window.api.billing.getBarHistory(selectedDate)
      setBills(data)
    } catch (e) {
      console.error(e)
      toast.error('Failed to load bar history')
    }
    setLoading(false)
  }, [selectedDate, toast])

  useEffect(() => {
    load()
  }, [load])

  const totalBills = bills.length
  const totalAmount = bills.reduce((sum, b) => sum + (b.grand_total || 0), 0)

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <TopBar
        title="Bar History"
        subtitle="Past liquor orders by date"
        actions={<Button variant="secondary" size="sm" icon={RefreshCw} onClick={load}>{t('common.refresh')}</Button>}
      />

      {/* Date filter */}
      <div className="px-6 py-3 bg-white border-b border-gray-200 flex items-center gap-2">
        <div className="flex items-center gap-2">
          <label style={{ fontSize: '12px', fontWeight: '600', color: '#374151' }}>Date:</label>
          <input
            type="date"
            value={selectedDate}
            max={new Date().toISOString().split('T')[0]}
            onChange={e => setSelectedDate(e.target.value)}
            style={{
              padding: '4px 8px',
              borderRadius: '6px',
              fontSize: '12px',
              border: '1.5px solid #e5e7eb',
              fontFamily: 'inherit',
              outline: 'none',
            }}
          />
        </div>
        <div className="ml-auto text-xs text-gray-500">
          {totalBills} bills · ₹{totalAmount.toFixed(2)}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-6">
        {loading ? (
          <div className="flex items-center justify-center h-48"><div className="w-6 h-6 border-2 border-amber-500/30 border-t-amber-500 rounded-full animate-spin" /></div>
        ) : bills.length === 0 ? (
          <EmptyState 
            icon={Wine} 
            title="No bar orders found" 
            description="No liquor orders for this date"
          />
        ) : (
          <div className="space-y-3">
            {bills.map(bill => (
              <div key={bill.id} className="bg-white border border-gray-200 rounded-xl p-4">
                <div className="flex items-center justify-between mb-3">
                  <div>
                    <div className="text-sm font-bold text-gray-900 font-mono">Bill #{bill.bill_number}</div>
                    <div className="text-xs text-gray-500">Table {bill.table_number} · {bill.floor_name}</div>
                  </div>
                  <div className="text-right">
                    <div className="text-sm font-bold text-gray-900">₹{(bill.grand_total || 0).toFixed(2)}</div>
                    <div className="text-xs text-gray-500">{bill.payment_method}</div>
                  </div>
                </div>
                <div className="border-t border-gray-100 pt-3">
                  <div className="text-xs font-semibold text-gray-700 mb-2">Items:</div>
                  <div className="space-y-1">
                    {bill.items?.map((item, i) => (
                      <div key={i} className="flex items-center justify-between text-sm">
                        <span className="text-gray-900">{item.item_name}</span>
                        <div className="flex items-center gap-2">
                          {item.peg_size_ml && (
                            <span className="text-xs text-gray-500 bg-gray-100 px-2 py-0.5 rounded">{item.peg_size_ml}ml</span>
                          )}
                          <span className="text-gray-600">×{item.quantity}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="flex items-center gap-1 text-xs text-gray-500 mt-3">
                  <Clock className="w-3 h-3" />
                  {bill.paid_at ? formatDistanceToNow(parseISO(bill.paid_at), { addSuffix: true }) : '—'}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
