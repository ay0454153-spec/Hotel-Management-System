import React, { useState, useEffect, useCallback } from 'react'
import { Wine, RefreshCw, Clock, Armchair, User } from 'lucide-react'
import { TopBar } from '../components/TopBar'
import { Button } from '../components/shared/Button'
import { EmptyState } from '../components/EmptyState'
import { PaymentBadge } from '../components/shared/PaymentBadge'
import { FilterChips } from '../components/shared/FilterChips'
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
  const [payFilter, setPayFilter] = useState('all')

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

  const filteredBills = bills.filter(bill => {
    const isKhata = bill.khata_status === 'pending' ||
                    bill.khata_status === 'collected'
    if (payFilter === 'all') return true
    if (payFilter === 'khata') return isKhata
    // Khata bills store payment_method='cash' — keep them out of tender
    // filters so 'cash' reflects money actually received.
    return bill.payment_method === payFilter && !isKhata
  })

  const totalBills = filteredBills.length
  const totalAmount = filteredBills.reduce((sum, b) => sum + (b.grand_total || 0), 0)

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <TopBar
        title="Bar History"
        subtitle="Past liquor orders by date"
        actions={<Button variant="secondary" size="sm" icon={RefreshCw} onClick={load}>{t('common.refresh')}</Button>}
      />

      {/* Date filter */}
      <div className="px-6 py-3 bg-white border-b border-gray-200">
        <div className="flex items-center gap-2">
          <label className="text-xs font-semibold text-gray-700">Date:</label>
          <input
            type="date"
            value={selectedDate}
            max={new Date().toISOString().split('T')[0]}
            onChange={e => setSelectedDate(e.target.value)}
            className="px-2 py-1.5 text-xs border border-gray-200 rounded-lg focus:outline-none focus:border-amber-400"
          />
        </div>
        <FilterChips
          className="mt-2"
          options={['all', 'cash', 'upi', 'card', 'khata']}
          value={payFilter}
          onChange={setPayFilter}
        />
      </div>

      {/* Summary bar */}
      <div className="flex items-center justify-between px-4 py-2.5 bg-gray-50 border-b border-gray-200">
        <div className="text-[13px] font-bold text-gray-700">
          {filteredBills.length} bills
          {payFilter !== 'all'
            ? ` (${payFilter.toUpperCase()})` : ''}
        </div>
        <div className="text-base font-extrabold text-gray-900 tabular-nums">
          ₹{filteredBills.reduce(
            (sum, b) => sum + Number(b.grand_total), 0
          ).toFixed(2)}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-6">
        {loading ? (
          <div className="flex items-center justify-center h-48"><div className="w-6 h-6 border-2 border-amber-500/30 border-t-amber-500 rounded-full animate-spin" /></div>
        ) : filteredBills.length === 0 ? (
          <EmptyState 
            icon={Wine} 
            title="No bar orders found" 
            description="No liquor orders for this date"
          />
        ) : (
          <div className="space-y-4">
            {filteredBills.map(bill => (
              <div key={bill.id} className="bg-white border border-gray-200 rounded-xl p-5 shadow-sm hover:shadow-md transition-shadow">
                <div className="flex items-start justify-between mb-2">
                  <div>
                    <div className="text-[15px] font-extrabold text-gray-900 tracking-tight">
                      {bill.bill_number}
                    </div>
                    <div className="text-xs text-gray-500 mt-0.5 flex items-center gap-1.5">
                      <Armchair className="w-3.5 h-3.5 text-gray-400" />
                      <span>{bill.table_number}</span>
                      <span>·</span>
                      <span>{bill.floor_name}</span>
                    </div>
                    {bill.khata_customer_name && (
                      <div className="text-xs font-semibold text-orange-700 mt-0.5 flex items-center gap-1">
                        <User className="w-3.5 h-3.5" />
                        {bill.khata_customer_name}
                        {bill.khata_status === 'pending' && (
                          <span className="bg-red-100 text-red-600 text-[9px] font-extrabold px-1.5 py-0.5 rounded ml-1">UNPAID</span>
                        )}
                        {bill.khata_status === 'collected' && (
                          <span className="bg-emerald-100 text-emerald-700 text-[9px] font-extrabold px-1.5 py-0.5 rounded ml-1">COLLECTED</span>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="text-right">
                    <div className="text-lg font-extrabold text-gray-900 tabular-nums">
                      ₹{Number(bill.grand_total).toFixed(2)}
                    </div>
                    <div className="mt-1">
                      <PaymentBadge method={bill.payment_method} khataStatus={bill.khata_status} customerName={bill.khata_customer_name} />
                    </div>
                  </div>
                </div>
                <div className="border-t border-gray-100 pt-3">
                  <div className="text-xs font-semibold text-gray-700 mb-2">Items:</div>
                  <div className="space-y-1">
                    {bill.items?.map((item, i) => (
                      <div key={i} className="flex items-center justify-between py-0.5 text-[13px] text-gray-700">
                        <span className="flex items-center gap-1.5">
                          <Wine className="w-3.5 h-3.5 text-gray-400" />
                          {item.item_name}
                          {item.peg_size_ml && (
                            <span className="text-[10px] text-gray-500 ml-0.5 bg-gray-100 px-1 py-0.5 rounded">
                              {item.peg_size_ml}ml
                            </span>
                          )}
                        </span>
                        <span className="font-bold text-gray-500 text-xs">×{item.quantity}</span>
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
