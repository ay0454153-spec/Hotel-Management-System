import React, { useState, useEffect, useCallback } from 'react'
import { Wine, RefreshCw, Clock } from 'lucide-react'
import { TopBar } from '../components/TopBar'
import { Button } from '../components/shared/Button'
import { EmptyState } from '../components/EmptyState'
import { useToast } from '../components/Toast'
import { useT } from '../hooks/useT'
import { formatDistanceToNow, parseISO } from 'date-fns'

const getPaymentBadge = (method, khataStatus, customerName) => {
  if (method === 'cash' && khataStatus === 'pending') {
    return (
      <span style={{
        background: '#fff7ed',
        color: '#c2410c',
        border: '1px solid #fed7aa',
        borderRadius: '6px',
        padding: '2px 8px',
        fontSize: '10px',
        fontWeight: '700',
        display: 'inline-flex',
        alignItems: 'center',
        gap: '3px',
      }}>
        🪙 KHATA
        {customerName ? ` — ${customerName}` : ''}
      </span>
    )
  }
  const styles = {
    cash: {
      bg: '#f0fdf4', color: '#15803d',
      border: '#bbf7d0', label: '💵 CASH'
    },
    upi: {
      bg: '#eff6ff', color: '#1d4ed8',
      border: '#bfdbfe', label: '📱 UPI'
    },
    card: {
      bg: '#faf5ff', color: '#7e22ce',
      border: '#e9d5ff', label: '💳 CARD'
    },
  }
  const s = styles[method] || {
    bg: '#f9fafb', color: '#374151',
    border: '#e5e7eb', label: method?.toUpperCase()
  }
  return (
    <span style={{
      background: s.bg,
      color: s.color,
      border: `1px solid ${s.border}`,
      borderRadius: '6px',
      padding: '2px 8px',
      fontSize: '10px',
      fontWeight: '700',
    }}>
      {s.label}
    </span>
  )
}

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
    if (payFilter === 'all') return true
    if (payFilter === 'khata')
      return bill.khata_status === 'pending' ||
             bill.khata_status === 'collected'
    return bill.payment_method === payFilter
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
        <div style={{
          display: 'flex',
          gap: '6px',
          marginTop: '8px',
          flexWrap: 'wrap',
        }}>
          {['all', 'cash', 'upi', 'card', 'khata'].map(f => (
            <button
              key={f}
              onClick={() => setPayFilter(f)}
              style={{
                padding: '4px 10px',
                borderRadius: '6px',
                border: '1.5px solid',
                borderColor: payFilter === f
                  ? '#f59e0b' : '#e5e7eb',
                background: payFilter === f
                  ? '#fef3c7' : '#f9fafb',
                color: payFilter === f
                  ? '#92400e' : '#6b7280',
                fontSize: '11px',
                fontWeight: '700',
                cursor: 'pointer',
                textTransform: 'capitalize',
              }}
            >
              {f === 'all' ? 'All' : f.toUpperCase()}
            </button>
          ))}
        </div>
      </div>

      {/* Summary bar */}
      <div style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        padding: '10px 16px',
        background: '#f9fafb',
        borderBottom: '1px solid #e5e7eb',
        marginBottom: '12px',
      }}>
        <div style={{
          fontSize: '13px',
          fontWeight: '700',
          color: '#374151',
        }}>
          {filteredBills.length} bills
          {payFilter !== 'all'
            ? ` (${payFilter.toUpperCase()})` : ''}
        </div>
        <div style={{
          fontSize: '16px',
          fontWeight: '800',
          color: '#111827',
          fontFamily: 'monospace',
        }}>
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
                <div style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'flex-start',
                  marginBottom: '8px',
                }}>
                  <div>
                    <div style={{
                      fontSize: '15px',
                      fontWeight: '800',
                      color: '#111827',
                      letterSpacing: '-0.3px',
                    }}>
                      {bill.bill_number}
                    </div>
                    <div style={{
                      fontSize: '12px',
                      color: '#6b7280',
                      marginTop: '2px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                    }}>
                      <span>🪑 {bill.table_number}</span>
                      <span>·</span>
                      <span>{bill.floor_name}</span>
                    </div>
                    {bill.khata_customer_name && (
                      <div style={{
                        fontSize: '12px',
                        fontWeight: '600',
                        color: '#c2410c',
                        marginTop: '2px',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '4px',
                      }}>
                        👤 {bill.khata_customer_name}
                        {bill.khata_status === 'pending' && (
                          <span style={{
                            background: '#fee2e2',
                            color: '#dc2626',
                            fontSize: '9px',
                            fontWeight: '800',
                            padding: '1px 5px',
                            borderRadius: '4px',
                            marginLeft: '4px',
                          }}>UNPAID</span>
                        )}
                        {bill.khata_status === 'collected' && (
                          <span style={{
                            background: '#f0fdf4',
                            color: '#15803d',
                            fontSize: '9px',
                            fontWeight: '800',
                            padding: '1px 5px',
                            borderRadius: '4px',
                            marginLeft: '4px',
                          }}>COLLECTED</span>
                        )}
                      </div>
                    )}
                  </div>
                  <div style={{textAlign: 'right'}}>
                    <div style={{
                      fontSize: '18px',
                      fontWeight: '800',
                      color: '#111827',
                      fontFamily: 'monospace',
                    }}>
                      ₹{Number(bill.grand_total).toFixed(2)}
                    </div>
                    <div style={{marginTop: '4px'}}>
                      {getPaymentBadge(bill.payment_method, bill.khata_status, bill.khata_customer_name)}
                    </div>
                  </div>
                </div>
                <div className="border-t border-gray-100 pt-3">
                  <div className="text-xs font-semibold text-gray-700 mb-2">Items:</div>
                  <div className="space-y-1">
                    {bill.items?.map((item, i) => (
                      <div key={i} style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        padding: '3px 0',
                        fontSize: '13px',
                        color: '#374151',
                      }}>
                        <span>
                          <span style={{marginRight: '5px'}}>🥃</span>
                          {item.item_name}
                          {item.peg_size_ml && (
                            <span style={{
                              fontSize: '10px',
                              color: '#6b7280',
                              marginLeft: '4px',
                              background: '#f3f4f6',
                              padding: '1px 4px',
                              borderRadius: '3px',
                            }}>
                              {item.peg_size_ml}ml
                            </span>
                          )}
                        </span>
                        <span style={{
                          fontWeight: '700',
                          color: '#6b7280',
                          fontSize: '12px',
                        }}>×{item.quantity}</span>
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
