import React, { useEffect, useRef } from 'react'
import {
  Plus, Minus, CreditCard, Banknote, Smartphone, Tag, BookOpen,
  User, Send, RefreshCw, Receipt, Split,
} from 'lucide-react'
import { Button, TileButton } from '../shared/Button'
import { fmtPrice } from './posUtils'

// Right-hand live order panel — cart lines, customer button, discount,
// totals, payment method, khata picker, bartender selector, action buttons.
// Presentational only; every handler is owned by the parent screen.
export function CartPanel({
  // context
  hasContext,               // selectedTable || quickBill
  selectedTable,
  quickBill,
  customerForm,
  onOpenCustomerModal,
  // cart lines
  localCart,
  liquorKeys,               // Set<line_key|menu_item_id> — liquor lines get the indigo rail
  sentMap,                  // {line_key|menu_item_id: qty} — lines with unsent qty get a dot
  onUpdateQty,              // (item, delta) => void
  confirmRemoveId,
  editingRateIdx,
  editingRateValue,
  onRateEditStart,          // (idx, currentValue) => void
  onRateEditChange,         // (value) => void
  onRateEditCommit,         // (idx) => void
  onRateEditCancel,         // () => void
  editingQtyIdx,
  editingQtyValue,
  onQtyEditStart,           // (idx, currentValue) => void
  onQtyEditChange,          // (value) => void
  onQtyEditCommit,          // (idx) => void
  onQtyEditCancel,          // () => void
  // custom lines — '+ Custom' inserts a blank line, name/rate edited inline
  onAddCustom,              // () => void
  editingNameIdx,
  editingNameValue,
  onNameEditStart,          // (idx, currentValue) => void
  onNameEditChange,         // (value) => void
  onNameEditCommit,         // (idx) => void
  onNameEditCancel,         // () => void
  // discount
  discountType,
  discountValue,
  onDiscountTypeChange,     // (type) => void
  onDiscountValueChange,    // (value) => void
  // totals
  subtotal,
  foodSubtotal,
  liquorSubtotal,
  discountAmount,
  foodTax,
  liquorTax,
  foodGst,
  liquorGst,
  grandTotal,
  // payment
  generatedBillId,
  tableKhataInfo,
  paymentMethod,
  onPaymentMethodChange,
  khataCustomerName,
  khataCustResults,
  khataCustomerId,
  onKhataSearch,
  onKhataSelect,
  // actions
  hasLiquorInCart,
  bartenders,
  selectedBartender,
  onBartenderChange,
  unsentCount,
  onSendToKitchenBar,
  onSaveBill,
  onShowHeldOrders,
  onGenerateBill,
  onRegenerateBill,
  onOpenPayModal,
  onOpenEBill,
  billPayments,           // {paid_amount, remaining, payments[]} | null — partial-pay progress
  // partial payment — 'partial' is a UI-only method mode; partialTender is
  // the real tender (cash/upi/card) the amount is recorded under.
  partialTender,            // 'cash' | 'upi' | 'card'
  onPartialTenderChange,    // (tender) => void
  partialAmount,            // string — editable, defaults to remaining
  onPartialAmountChange,    // (value) => void
  onRecordPartial,          // (amount, tender) => void — direct record, no modal
  billRemaining,            // number — remaining balance on the bill
  // misc
  lastUpdated,
  currency,
  t,
}) {
  // Auto-scroll the items list to the newest line when the cart grows.
  const itemsRef = useRef(null)
  const prevCountRef = useRef(0)
  useEffect(() => {
    if (localCart.length > prevCountRef.current && itemsRef.current) {
      itemsRef.current.scrollTo({ top: itemsRef.current.scrollHeight, behavior: 'smooth' })
    }
    prevCountRef.current = localCart.length
  }, [localCart.length])

  if (!hasContext) {
    return (
      <div style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        height: '100%',
        padding: '40px 20px',
        textAlign: 'center',
      }}>
        <div style={{
          width: '64px',
          height: '64px',
          borderRadius: '18px',
          background: '#f3f4f6',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: '28px',
          marginBottom: '14px',
        }}>
          🪑
        </div>
        <div style={{
          fontSize: '14px',
          fontWeight: '700',
          color: '#374151',
          marginBottom: '6px',
        }}>
          Select a table
        </div>
        <div style={{
          fontSize: '12px',
          color: '#9ca3af',
          lineHeight: '1.5',
          maxWidth: '160px',
        }}>
          Choose a table from the left panel to
          start taking orders
        </div>
      </div>
    )
  }

  return (
    <>
      {/* Cart identity — the bill is always self-labeled so two open
          contexts can't be confused. Mirrors the POS header context. */}
      <div className={`px-3 py-2 border-b flex items-center justify-between flex-shrink-0 ${
        quickBill === 'takeaway'
          ? 'border-amber-200 bg-amber-50'
          : quickBill === 'delivery'
            ? 'border-sky-200 bg-sky-50'
            : 'border-gray-200 bg-gray-50'
      }`}>
        <div className="min-w-0">
          <div className="text-[14px] font-extrabold text-gray-900 leading-tight truncate">
            {selectedTable
              ? selectedTable.table_number
              : quickBill === 'delivery' ? 'Delivery' : 'Takeaway'}
          </div>
          <div className="text-[10px] font-semibold text-gray-500 truncate">
            {selectedTable
              ? `${selectedTable.floor_name} · ${selectedTable.capacity} seats`
              : (customerForm.customer_name || 'Quick bill')}
          </div>
        </div>
        <div className="flex items-center gap-2 flex-shrink-0 ml-2">
          <button
            onClick={onAddCustom}
            className="flex items-center gap-1 text-[10px] font-extrabold text-amber-700 bg-amber-100 hover:bg-amber-200 border border-amber-200 rounded-lg px-2 py-1 transition-colors"
            title="Add a custom line — type name and price right here in the bill"
          >
            <Plus className="w-3 h-3" /> Custom
          </button>
          <div className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">
            Current Bill
          </div>
        </div>
      </div>

      {/* Order items — auto-scrolls to the newest line */}
      <div ref={itemsRef} className="flex-1 overflow-y-auto p-3">
        {localCart.length === 0 ? (
          <div style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            flex: 1,
            padding: '24px 16px',
            textAlign: 'center',
          }}>
            <div style={{
              width: '56px',
              height: '56px',
              borderRadius: '16px',
              background: '#fef9c3',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: '26px',
              marginBottom: '12px',
            }}>
              🍽️
            </div>
            <div style={{
              fontSize: '13px',
              fontWeight: '700',
              color: '#111827',
              marginBottom: '5px',
            }}>
              No items added yet
            </div>
            <div style={{
              fontSize: '11px',
              color: '#9ca3af',
              lineHeight: '1.5',
              maxWidth: '140px',
            }}>
              Tap + on any item from the menu to add it
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            {/* Section header — bill shape at a glance */}
            <div className="flex items-center justify-between px-0.5">
              <span className="text-[10px] font-extrabold text-gray-400 uppercase tracking-wider">
                Items · {localCart.length} {localCart.length === 1 ? 'line' : 'lines'}
              </span>
              <span className="text-[10px] font-bold text-gray-400 tabular-nums">
                {localCart.reduce((s, i) => s + i.quantity, 0)} qty
              </span>
            </div>
            {localCart.map((item, idx) => {
              const lineKey = item.line_key || item.menu_item_id
              const isLiquor = liquorKeys?.has(lineKey)
              const unsentQty = item.quantity - ((sentMap && sentMap[lineKey]) || 0)
              // Left rail — amber food / indigo liquor / rose custom-price.
              const rail = item.line_key
                ? 'border-l-rose-400'
                : isLiquor ? 'border-l-indigo-400' : 'border-l-amber-400'
              return (
                <div key={`local-${idx}`} className={`bg-white border border-gray-200 border-l-4 ${rail} rounded-xl shadow-sm p-2.5`}>
                  {/* Row 1 — name + line total (the money pops) */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="text-[14px] font-semibold text-gray-900 leading-snug line-clamp-2 min-w-0 flex-1">
                      {item.line_key && editingNameIdx === idx ? (
                        <input
                          autoFocus
                          type="text"
                          placeholder="Item name…"
                          className="w-full text-[13px] bg-white border border-amber-400 rounded px-1.5 py-0.5 outline-none font-semibold"
                          value={editingNameValue}
                          onChange={e => onNameEditChange(e.target.value)}
                          onBlur={() => onNameEditCommit(idx)}
                          onKeyDown={e => {
                            if (e.key === 'Enter') onNameEditCommit(idx)
                            if (e.key === 'Escape') onNameEditCancel()
                          }}
                        />
                      ) : item.line_key ? (
                        <span
                          className={`cursor-pointer hover:text-amber-600 ${!item.item_name ? 'text-amber-600 font-bold' : ''}`}
                          title="Tap to edit name"
                          onClick={() => onNameEditStart(idx, item.item_name || '')}
                        >
                          {item.item_name || 'Tap to name…'}
                        </span>
                      ) : (
                        item.item_name
                      )}
                      {unsentQty > 0 && (
                        <span
                          className="inline-block w-1.5 h-1.5 rounded-full bg-amber-400 ml-1.5 align-middle"
                          title={`${unsentQty} not sent to kitchen/bar yet`}
                        />
                      )}
                    </div>
                    <div className="text-[15px] font-extrabold text-gray-900 tabular-nums whitespace-nowrap flex-shrink-0">
                      {fmtPrice(item.unit_price * item.quantity, currency)}
                    </div>
                  </div>
                  {/* Row 2 — rate chip + qty stepper */}
                  <div className="flex items-center justify-between mt-1.5 gap-2">
                    {editingRateIdx === idx ? (
                      <input
                        autoFocus
                        type="number"
                        min="0"
                        step="0.01"
                        className="w-20 text-[13px] bg-white border border-amber-400 rounded px-1.5 py-0.5 outline-none"
                        value={editingRateValue}
                        onChange={e => onRateEditChange(e.target.value)}
                        onBlur={() => onRateEditCommit(idx)}
                        onKeyDown={e => {
                          if (e.key === 'Enter') onRateEditCommit(idx)
                          if (e.key === 'Escape') onRateEditCancel()
                        }}
                      />
                    ) : (
                      <button
                        className="text-[11px] font-bold text-gray-500 bg-gray-100 hover:bg-amber-100 hover:text-amber-700 rounded-lg px-2 py-1 transition-colors tabular-nums"
                        title="Tap to edit rate"
                        onClick={() => onRateEditStart(idx, String(item.unit_price))}
                      >
                        {item.unit_price > 0
                          ? `${fmtPrice(item.unit_price, currency)} each`
                          : 'Set price'}
                      </button>
                    )}
                    <div className="flex items-center gap-1.5 flex-shrink-0">
                      <button
                        onClick={() => onUpdateQty(item, -1)}
                        className={`w-9 h-9 flex items-center justify-center rounded-lg transition-colors ${
                          confirmRemoveId === lineKey
                            ? 'bg-red-500 hover:bg-red-600 text-white'
                            : 'bg-gray-100 hover:bg-gray-200 text-gray-600'
                        }`}
                      >
                        {confirmRemoveId === lineKey ? <span className="text-[10px] font-bold">?</span> : <Minus className="w-4 h-4" />}
                      </button>
                      {editingQtyIdx === idx ? (
                        <input
                          autoFocus
                          type="number"
                          min="1"
                          step="1"
                          className="w-10 text-[13px] font-bold text-center bg-white border border-amber-400 rounded px-1 py-0.5 outline-none"
                          value={editingQtyValue}
                          onChange={e => onQtyEditChange(e.target.value)}
                          onFocus={e => e.target.select()}
                          onBlur={() => onQtyEditCommit(idx)}
                          onKeyDown={e => {
                            if (e.key === 'Enter') onQtyEditCommit(idx)
                            if (e.key === 'Escape') onQtyEditCancel()
                          }}
                        />
                      ) : (
                        <span
                          className="min-w-[30px] text-center text-[14px] font-extrabold text-gray-900 bg-gray-100 rounded-lg px-1.5 py-1 cursor-pointer hover:bg-amber-100 hover:text-amber-700 tabular-nums transition-colors"
                          title="Tap to edit quantity"
                          onClick={() => onQtyEditStart(idx, String(item.quantity))}
                        >
                          {item.quantity}
                        </span>
                      )}
                      <button onClick={() => onUpdateQty(item, 1)} className="w-9 h-9 flex items-center justify-center rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-700 transition-colors">
                        <Plus className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Bill summary */}
      {localCart.length > 0 && (
        <div className="border-t border-gray-200 p-4 space-y-3 bg-gray-50">
          {/* Customer details (quick bill only) */}
          {quickBill && (
            <button
              onClick={onOpenCustomerModal}
              className="w-full flex items-center justify-between px-2.5 py-2 text-xs font-semibold bg-white border border-dashed border-amber-400 rounded-lg text-amber-700 hover:bg-amber-50 transition-colors"
            >
              <span className="flex items-center gap-1.5">
                <User className="w-3.5 h-3.5" />
                {customerForm.customer_name || '+ Add Customer'}
              </span>
              {customerForm.customer_phone && (
                <span className="text-gray-500">{customerForm.customer_phone}</span>
              )}
            </button>
          )}
          {/* Discount */}
          <div className="flex items-center gap-2">
            <Tag className="w-3.5 h-3.5 text-gray-400" />
            <select className="text-xs bg-white border border-gray-200 rounded-lg px-2 py-1.5 focus:border-amber-500 outline-none" value={discountType} onChange={e => onDiscountTypeChange(e.target.value)}>
              <option value="none">{t('pos.noDiscount')}</option>
              <option value="percent">{t('pos.discount')} %</option>
              <option value="fixed">{t('pos.fixedAmount')}</option>
            </select>
            {discountType !== 'none' && (
              <input
                type="number" min="0" placeholder={discountType === 'percent' ? '%' : currency}
                className="w-20 text-xs bg-white border border-gray-200 rounded-lg px-2 py-1.5 focus:border-amber-500 outline-none"
                value={discountValue} onChange={e => onDiscountValueChange(e.target.value)}
              />
            )}
          </div>

          {/* Totals */}
          <div className="space-y-1.5 text-xs">
            {/* Show split only if both food and liquor exist */}
            {foodSubtotal > 0 && liquorSubtotal > 0 ? (
              <>
                <div style={{ display:'flex', justifyContent:'space-between', fontSize:'13px', color:'#374151' }}>
                  <span className="font-semibold text-emerald-700">🍛 Food</span>
                  <span className="font-semibold text-emerald-700">{fmtPrice(foodSubtotal, currency)}</span>
                </div>
                <div style={{ display:'flex', justifyContent:'space-between', fontSize:'13px', color:'#374151' }}>
                  <span className="font-semibold text-purple-700">🥃 Liquor</span>
                  <span className="font-semibold text-purple-700">{fmtPrice(liquorSubtotal, currency)}</span>
                </div>
                <div style={{ display:'flex', justifyContent:'space-between', fontSize:'13px', color:'#374151', borderTop:'1px solid #e5e7eb', paddingTop:'4px', marginTop:'2px' }}>
                  <span className="font-semibold">{t('pos.subtotal')}</span>
                  <span className="font-bold">{fmtPrice(subtotal, currency)}</span>
                </div>
              </>
            ) : (
              <div style={{ display:'flex', justifyContent:'space-between', fontSize:'13px', color:'#374151' }}>
                <span className="font-semibold">{t('pos.subtotal')}</span>
                <span className="font-semibold">{fmtPrice(subtotal, currency)}</span>
              </div>
            )}
            {discountAmount > 0 && <div className="flex justify-between text-emerald-600"><span>{t('pos.discount')}</span><span className="font-semibold">−{fmtPrice(discountAmount, currency)}</span></div>}
            {foodTax > 0 && <div className="flex justify-between text-gray-700"><span>Food GST ({foodGst}%)</span><span className="font-semibold">{fmtPrice(foodTax, currency)}</span></div>}
            {liquorTax > 0 && <div className="flex justify-between text-gray-700"><span>Excise ({liquorGst}%)</span><span className="font-semibold">{fmtPrice(liquorTax, currency)}</span></div>}
            <div className="flex justify-between text-base font-extrabold text-gray-900 pt-2 border-t-2 border-gray-200 bg-amber-50 px-2 py-1 rounded-lg">
              <span>{t('pos.grandTotal')}</span><span className="text-amber-600" style={{ fontSize: '16px' }}>{fmtPrice(grandTotal, currency)}</span>
            </div>
          </div>

          {/* Payment method */}
          {generatedBillId && (
            <>
              <div style={{
                background: '#f0fdf4',
                border: '1.5px solid #bbf7d0',
                borderRadius: '10px',
                padding: '12px',
                marginBottom: '10px',
              }}>
                <div style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                }}>
                  <span style={{
                    fontSize: '12px',
                    fontWeight: '600',
                    color: '#15803d',
                  }}>
                    Bill Generated ✓
                  </span>
                  <span style={{
                    fontSize: '16px',
                    fontWeight: '700',
                    color: '#15803d',
                    fontFamily: 'monospace',
                  }}>
                    ₹{grandTotal?.toFixed(2) || '0.00'}
                  </span>
                </div>
                <div style={{
                  fontSize: '11px',
                  color: '#6b7280',
                  marginTop: '4px',
                }}>
                  Select payment method and complete payment
                </div>
              </div>
              {tableKhataInfo?.pendingCount > 0 && (
                <div style={{
                  background: '#fff7ed',
                  border: '1.5px solid #fed7aa',
                  borderRadius: '8px',
                  padding: '8px 12px',
                  marginBottom: '8px',
                  fontSize: '11px',
                  color: '#92400e',
                }}>
                  ⚠️ {tableKhataInfo.pendingCount} pending khata bill(s) — ₹{tableKhataInfo.totalPending.toFixed(0)} unpaid
                </div>
              )}
              {/* Method tiles — per-method brand colors. 'partial' is a
                  UI-only mode: it reveals an inline amount + tender picker
                  below and records directly (no modal) for cash/card. */}
              <div className="grid grid-cols-5 gap-1.5">
                {[
                  { value: 'cash', icon: Banknote, label: t('pos.cash'), sel: 'bg-emerald-500 border-emerald-500 text-white shadow-md shadow-emerald-200 scale-[1.04]', un: 'bg-emerald-50/70 border-emerald-200 text-emerald-700 hover:bg-emerald-100 hover:border-emerald-300' },
                  { value: 'upi', icon: Smartphone, label: t('pos.upi'), sel: 'bg-indigo-500 border-indigo-500 text-white shadow-md shadow-indigo-200 scale-[1.04]', un: 'bg-indigo-50/70 border-indigo-200 text-indigo-700 hover:bg-indigo-100 hover:border-indigo-300' },
                  { value: 'card', icon: CreditCard, label: t('pos.card'), sel: 'bg-sky-500 border-sky-500 text-white shadow-md shadow-sky-200 scale-[1.04]', un: 'bg-sky-50/70 border-sky-200 text-sky-700 hover:bg-sky-100 hover:border-sky-300' },
                  { value: 'khata', icon: BookOpen, label: t('pos.khata') || 'Khata', sel: 'bg-amber-500 border-amber-500 text-white shadow-md shadow-amber-200 scale-[1.04]', un: 'bg-amber-50/70 border-amber-200 text-amber-700 hover:bg-amber-100 hover:border-amber-300' },
                  { value: 'partial', icon: Split, label: 'Partial', sel: 'bg-rose-500 border-rose-500 text-white shadow-md shadow-rose-200 scale-[1.04]', un: 'bg-rose-50/70 border-rose-200 text-rose-700 hover:bg-rose-100 hover:border-rose-300' },
                ].map(pm => (
                  <button key={pm.value} onClick={() => onPaymentMethodChange(pm.value)}
                    className={`flex flex-col items-center gap-1 py-2.5 rounded-xl text-[10px] font-extrabold border-2 transition-all ${
                      paymentMethod === pm.value ? pm.sel : pm.un
                    }`}
                  >
                    <pm.icon className="w-5 h-5" />
                    {pm.label}
                  </button>
                ))}
              </div>

              {/* Partial — one compact row: ₹ amount + tender chips. */}
              {paymentMethod === 'partial' && (
                <div className="mt-2 rounded-xl border-2 border-rose-200 bg-rose-50/60 p-2.5">
                  <div className="flex items-center gap-1.5">
                    <div className="relative flex-1 min-w-0">
                      <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-sm font-extrabold text-rose-400">₹</span>
                      <input
                        type="number" min="0" step="0.01"
                        value={partialAmount}
                        onChange={e => onPartialAmountChange(e.target.value)}
                        onKeyDown={e => {
                          if (e.key === 'Enter') {
                            const amt = Number(partialAmount)
                            if (Number.isFinite(amt) && amt > 0 && amt <= billRemaining + 0.001) onRecordPartial(amt, partialTender)
                          }
                        }}
                        className="w-full pl-6 pr-2 py-2 text-lg font-extrabold text-gray-900 border-2 border-rose-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-rose-400 focus:border-rose-400 bg-white"
                        autoFocus
                      />
                    </div>
                    <div className="flex gap-1 shrink-0">
                      {[
                        { id: 'cash', label: 'Cash' },
                        { id: 'upi', label: 'UPI' },
                        { id: 'card', label: 'Card' },
                      ].map(td => (
                        <button key={td.id} onClick={() => onPartialTenderChange(td.id)}
                          className={`px-2 py-2 rounded-lg text-[10px] font-extrabold border-2 transition-all ${
                            partialTender === td.id
                              ? 'bg-rose-500 border-rose-500 text-white'
                              : 'bg-white border-rose-200 text-rose-600 hover:bg-rose-50'
                          }`}
                        >{td.label}</button>
                      ))}
                    </div>
                  </div>
                  {Number(partialAmount) > 0 && Number(partialAmount) < billRemaining - 0.001 && (
                    <div className="text-[10px] text-rose-700 mt-1.5 text-center font-bold">
                      {fmtPrice(billRemaining - Number(partialAmount), currency)} will remain
                    </div>
                  )}
                </div>
              )}

              {/* Customer name input - show for all payment methods */}
              <div style={{
                marginTop: '10px',
                padding: '8px',
                background: '#fff',
                border: '1px solid #e5e7eb',
                borderRadius: '10px',
              }}>
                <input
                  type="text"
                  placeholder="Customer name (optional)"
                  value={khataCustomerName}
                  onChange={e => onKhataSearch(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '8px 12px',
                    border: '1px solid #d1d5db',
                    borderRadius: '6px',
                    fontSize: '13px',
                    fontFamily: 'inherit',
                    outline: 'none',
                    background: '#fff',
                  }}
                />
                {khataCustResults.length > 0 && (
                  <div style={{ marginTop: '4px', border: '1px solid #e5e7eb', borderRadius: '6px', background: '#fff', maxHeight: '140px', overflowY: 'auto' }}>
                    {khataCustResults.map(c => (
                      <button key={c.id} onClick={() => onKhataSelect(c)}
                        style={{ display: 'block', width: '100%', textAlign: 'left', padding: '6px 10px', fontSize: '12px', border: 'none', background: 'none', cursor: 'pointer' }}
                        onMouseEnter={e => e.currentTarget.style.background = '#fef3c7'}
                        onMouseLeave={e => e.currentTarget.style.background = 'none'}>
                        {c.name}{c.phone ? ` · ${c.phone}` : ''}
                      </button>
                    ))}
                  </div>
                )}
                {khataCustomerId && <div style={{ fontSize: '11px', color: '#059669', marginTop: '4px' }}>Linked to saved customer #{khataCustomerId}</div>}
                {paymentMethod === 'khata' && (
                  <div style={{
                    fontSize: '10px',
                    color: '#ca8a04',
                    marginTop: '6px',
                  }}>
                    🪙 Khata — Bill will be saved as pending. Table will be freed.
                  </div>
                )}
              </div>
            </>
          )}

          {/* Action buttons */}
          <div className="space-y-2">
            {!generatedBillId && (
              <>
                {hasLiquorInCart && bartenders.length > 0 && (
                  <div className="flex items-center gap-2 px-1">
                    <span className="text-[11px] font-semibold text-gray-500 whitespace-nowrap">Bartender:</span>
                    <select
                      value={selectedBartender || ''}
                      onChange={e => onBartenderChange(Number(e.target.value))}
                      className="flex-1 px-2 py-1.5 text-xs border border-gray-200 rounded-lg bg-white outline-none focus:border-indigo-400"
                    >
                      {bartenders.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                    </select>
                  </div>
                )}
                {/* 3-tile action grid — Send / eBill / Generate Bill.
                    eBill = save bill (no print) + show the bill on screen;
                    Generate Bill = save + auto-print receipt. */}
                <div className="grid grid-cols-3 gap-2">
                  <TileButton
                    color="indigo"
                    icon={Send}
                    onClick={onSendToKitchenBar}
                    disabled={unsentCount === 0}
                    title="Send new items to kitchen (food) and bar (liquor)"
                  >
                    Send{unsentCount > 0 ? ` (${unsentCount})` : ''}
                  </TileButton>
                  {/* Held Orders list button hidden per client request — the
                      feature itself is unchanged (F8 hold, orders:getHeld,
                      HeldOrdersModal, resumeHeldOrder all still work). */}
                  <TileButton
                    color="red"
                    icon={Receipt}
                    onClick={onSaveBill}
                    title="Save the bill and show it on screen (no print)"
                  >
                    eBill
                  </TileButton>
                  <TileButton
                    color="amber"
                    icon={Tag}
                    onClick={onGenerateBill}
                    title="Generate the bill and print the receipt"
                  >
                    {t('pos.generateBill')}
                  </TileButton>
                </div>
              </>
            )}
            {generatedBillId && (
              <>
                {/* Partial-payment progress — derived from the payments
                    ledger; only shown once money has been recorded. */}
                {billPayments && billPayments.paid_amount > 0 && (
                  <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-xs space-y-0.5">
                    <div className="flex justify-between">
                      <span className="text-amber-800 font-semibold">Paid</span>
                      <span className="font-bold text-amber-900">{fmtPrice(billPayments.paid_amount, currency)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-amber-800 font-semibold">Remaining</span>
                      <span className="font-bold text-amber-900">{fmtPrice(billPayments.remaining, currency)}</span>
                    </div>
                  </div>
                )}
                {/* PRIMARY — record/complete payment. Partial mode records
                    the entered amount directly (cash/card) or routes to the
                    UPI QR modal; other methods open the pay modal. */}
                {paymentMethod === 'partial' ? (
                  <>
                    <button
                      onClick={() => onRecordPartial(Number(partialAmount), partialTender)}
                      disabled={!Number.isFinite(Number(partialAmount)) || Number(partialAmount) <= 0 || Number(partialAmount) > billRemaining + 0.001}
                      className={`w-full py-3 text-sm font-extrabold rounded-xl flex items-center justify-center gap-2 transition-colors shadow-md ${
                        Number.isFinite(Number(partialAmount)) && Number(partialAmount) > 0 && Number(partialAmount) <= billRemaining + 0.001
                          ? 'bg-rose-500 hover:bg-rose-600 text-white shadow-rose-200'
                          : 'bg-gray-100 text-gray-400 cursor-not-allowed shadow-none'
                      }`}
                    >
                      <Split className="w-4 h-4" /> {Number(partialAmount) >= billRemaining - 0.001 ? 'Complete Payment' : 'Record'} {fmtPrice(Number(partialAmount) || 0, currency)}{partialTender === 'upi' ? ' via UPI' : ''}
                    </button>
                    {Number(partialAmount) > billRemaining + 0.001 && (
                      <div className="text-[11px] text-red-600 font-semibold text-center -mt-1">
                        Exceeds remaining {fmtPrice(billRemaining, currency)}
                      </div>
                    )}
                    <button
                      onClick={() => onOpenPayModal('split')}
                      className="w-full text-[11px] font-semibold text-indigo-600 hover:text-indigo-800 text-center underline underline-offset-2 -mt-0.5"
                    >
                      Split across methods…
                    </button>
                  </>
                ) : (
                  <button
                    onClick={() => onOpenPayModal()}
                    className="w-full py-3 bg-amber-500 hover:bg-amber-600 text-white text-sm font-bold rounded-xl flex items-center justify-center gap-2 transition-colors shadow-sm shadow-amber-200"
                  >
                    <CreditCard className="w-4 h-4" /> {t('pos.completePayment')} · {fmtPrice(billPayments ? billPayments.remaining : grandTotal, currency)}
                  </button>
                )}
                {/* SECONDARY — preview + regenerate, lower emphasis */}
                <div className="grid grid-cols-2 gap-2">
                  <Button variant="secondary" size="sm" icon={Receipt} onClick={onOpenEBill} className="font-bold">eBill</Button>
                  <Button variant="secondary" size="sm" icon={RefreshCw} onClick={onRegenerateBill} className="font-bold">Regenerate</Button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Last updated */}
      <div className="px-3 py-2 border-t border-gray-200 text-xs text-gray-400 text-center">
        {t('pos.lastUpdated')} {Math.floor((Date.now() - lastUpdated) / 1000)}s
      </div>
    </>
  )
}
