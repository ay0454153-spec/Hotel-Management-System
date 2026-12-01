import React, { useEffect, useRef, useState } from 'react'
import {
  Plus, Minus, CreditCard, Banknote, Smartphone, Tag, BookOpen,
  User, Send, RefreshCw, Receipt, Split, MoreVertical, BedDouble,
  ListChecks, Eye,
} from 'lucide-react'
import { Button, TileButton } from '../shared/Button'
import { fmtPrice } from './posUtils'
import { useListNav } from './useListNav'

// Right-hand live order panel — cart lines, customer button, discount,
// totals, payment method, khata picker, bartender selector, action buttons.
// Presentational only; every handler is owned by the parent screen.
export function CartPanel({
  // context
  hasContext,               // selectedTable || quickBill
  selectedTable,
  tableLabel,               // "G5 + G6" for a merged group; falls back to table_number
  quickBill,
  lodgingLinked,              // settings key stored → show the 'room' tender
  customerForm,
  onOpenCustomerModal,
  // cart lines
  localCart,
  flashLine,                // {key, n} | null — bump n to flash + scroll that line into view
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
  onLineContextMenu,        // (item, idx, x, y) => void — right-click a cart line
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
  onKhataCreate,           // () => void — persists the typed name via customers:create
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
  onQuickPay,               // quickBill fast lane — generate bill + collect in one tap
  onRegenerateBill,
  onOpenPayModal,
  onOpenPayModalManual, // always opens the Record Payment modal (discount/split/custom amt)
  onOpenEBill,
  onViewBill,            // opens the live bill preview (draft pre-bill, real bill after)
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

  // Arrow/Enter picker for the khata customer dropdown — same contract as
  // every other list picker (useListNav).
  const { navIdx: khataNavIdx, resetNav: resetKhataNav, onListKeyDown: onKhataKeyDown } = useListNav(
    khataCustResults.length, i => onKhataSelect(khataCustResults[i]))
  const khataListRef = useRef(null)
  useEffect(() => { resetKhataNav() }, [khataCustomerName])
  useEffect(() => {
    if (khataNavIdx < 0 || !khataListRef.current) return
    khataListRef.current.children[khataNavIdx]?.scrollIntoView({ block: 'nearest' })
  }, [khataNavIdx])

  // Flash + scroll-to-line on every add/qty-bump — keyed by line id, so
  // re-adding an existing item (no length change) still gives feedback.
  const [flashKey, setFlashKey] = useState(null)
  useEffect(() => {
    if (!flashLine || flashLine.key == null) return
    setFlashKey(flashLine.key)
    const el = itemsRef.current?.querySelector(`[data-line-key="${CSS.escape(String(flashLine.key))}"]`)
    el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    const t = setTimeout(() => setFlashKey(null), 750)
    return () => clearTimeout(t)
  }, [flashLine])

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
      <div className={`px-3 py-1.5 border-b flex items-center justify-between flex-shrink-0 shadow-[inset_0_-2px_0_0_rgba(245,158,11,0.35)] ${
        quickBill === 'takeaway'
          ? 'border-amber-200 bg-amber-50'
          : quickBill === 'delivery'
            ? 'border-sky-200 bg-sky-50'
            : 'border-gray-200 bg-gray-50'
      }`}>
        <div className="min-w-0">
          <div className="text-[14px] font-extrabold text-gray-900 leading-tight truncate">
            {selectedTable
              ? (tableLabel || selectedTable.table_number)
              : quickBill === 'delivery' ? 'Delivery' : 'Takeaway'}
          </div>
          <div className="text-[11px] font-semibold text-gray-500 truncate">
            {selectedTable
              ? `${selectedTable.floor_name} · ${selectedTable.capacity} seats`
              : (customerForm.customer_name || 'Quick bill')}
          </div>
        </div>
        <div className="flex items-center gap-2 flex-shrink-0 ml-2">
          {/* View Bill — live customer-facing preview: the persisted bill
              once billed, a draft estimate while items are still being
              added. Next to the customer/table strip per client ask. */}
          {onViewBill && (
            <button
              onClick={onViewBill}
              disabled={!generatedBillId && localCart.length === 0}
              className="flex items-center gap-1 text-[11px] font-extrabold text-indigo-700 bg-indigo-100 hover:bg-indigo-200 border border-indigo-200 rounded-lg px-2 py-1 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
              title="Show the bill on screen — live preview for the customer"
            >
              <Eye className="w-3 h-3" /> Bill
            </button>
          )}
          <button
            onClick={onAddCustom}
            className="flex items-center gap-1 text-[11px] font-extrabold text-amber-700 bg-amber-100 hover:bg-amber-200 border border-amber-200 rounded-lg px-2 py-1 transition-colors"
            title="Add a custom line — type name and price right here in the bill"
          >
            <Plus className="w-3 h-3" /> Custom
          </button>
          <div className="text-[11px] font-bold text-gray-400 uppercase tracking-wider text-right">
            Current Bill
            {localCart.length > 0 && (
              <span className="block normal-case text-amber-600 tracking-normal tabular-nums">
                {localCart.length} lines · {fmtPrice(grandTotal, currency)}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Order items — auto-scrolls to the newest line; 45% height floor
          so the billed-state action zone can never crush it. */}
      <div ref={itemsRef} className="flex-1 min-h-0 overflow-y-auto p-2">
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
          <div className="space-y-1.5">
            {/* Section header — sticky so the bill shape stays visible
                while scrolling long orders. -top-2/-mx-2 + matching padding
                covers the scroll container's p-2 so rows hide behind it. */}
            <div className="sticky -top-2 z-10 -mx-2 flex items-center justify-between bg-gray-50 px-2 pb-1 pt-2">
              <span className="text-[11px] font-extrabold text-gray-400 uppercase tracking-wider">
                Items · {localCart.length} {localCart.length === 1 ? 'line' : 'lines'}
              </span>
              <span className="text-[11px] font-bold text-gray-400 tabular-nums">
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
                <div
                  key={`local-${idx}`}
                  data-line-key={lineKey}
                  className={`bg-white border border-gray-200 border-l-4 ${rail} rounded-lg px-2 py-2 scroll-mt-8 ${flashKey === lineKey ? 'cart-line-flash' : ''}`}
                  onContextMenu={e => { e.preventDefault(); onLineContextMenu?.(item, idx, e.clientX, e.clientY) }}
                >
                  {/* Single row — # · name+rate cell · qty stepper · line total */}
                  <div className="flex items-center gap-1.5">
                    <span className="w-4 flex-shrink-0 text-[10px] font-bold text-gray-300 tabular-nums">{idx + 1}</span>
                    <div className="min-w-0 flex-1">
                      <div className="text-[14px] font-semibold text-gray-900 leading-tight truncate" title={item.item_name || undefined}>
                        {item.line_key && editingNameIdx === idx ? (
                          <input
                            autoFocus
                            type="text"
                            placeholder="Item name…"
                            className="w-full text-[12px] bg-white border border-amber-400 rounded px-1.5 py-0.5 outline-none font-semibold"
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
                            className="inline-block w-1.5 h-1.5 rounded-full bg-amber-400 ml-1 align-middle"
                            title={`${unsentQty} not sent to kitchen/bar yet`}
                          />
                        )}
                      </div>
                      {editingRateIdx === idx ? (
                        <input
                          autoFocus
                          type="number"
                          min="0"
                          step="0.01"
                          className="w-20 text-[12px] bg-white border border-amber-400 rounded px-1.5 py-0.5 outline-none"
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
                          className={`text-[12px] font-bold tabular-nums leading-tight hover:text-rose-600 ${item.price_overridden ? 'text-rose-600' : 'text-gray-500 hover:text-amber-600'} ${generatedBillId ? 'opacity-50 cursor-not-allowed' : ''}`}
                          title={generatedBillId ? 'Regenerate bill to change price' : (item.price_overridden ? `Rate overridden — was ${fmtPrice(item.original_price ?? item.unit_price, currency)}` : 'Tap to edit rate')}
                          onClick={() => { if (!generatedBillId) onRateEditStart(idx, String(item.unit_price)) }}
                        >
                          {item.price_overridden && item.original_price != null && (
                            <span className="line-through opacity-60 mr-1">{fmtPrice(item.original_price, currency)}</span>
                          )}
                          {item.unit_price > 0
                            ? `${item.price_overridden ? '→ ' : '@ '}${fmtPrice(item.unit_price, currency)}`
                            : 'Set price'}
                        </button>
                      )}
                    </div>
                    <div className="flex items-center gap-1 flex-shrink-0">
                      <button
                        onClick={() => onUpdateQty(item, -1)}
                        title={generatedBillId ? 'Regenerate bill to reduce or remove' : undefined}
                        className={`w-[30px] h-[30px] flex items-center justify-center rounded-md transition-colors ${
                          generatedBillId
                            ? 'bg-gray-100 text-gray-300 cursor-not-allowed'
                            : confirmRemoveId === lineKey
                              ? 'bg-red-500 hover:bg-red-600 text-white'
                              : 'bg-gray-100 hover:bg-gray-200 text-gray-600'
                        }`}
                      >
                        {confirmRemoveId === lineKey && !generatedBillId ? <span className="text-[11px] font-bold">?</span> : <Minus className="w-3.5 h-3.5" />}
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
                          className="min-w-[28px] text-center text-[15px] font-extrabold text-gray-900 bg-gray-100 rounded-md px-1 py-0.5 cursor-pointer hover:bg-amber-100 hover:text-amber-700 tabular-nums transition-colors"
                          title="Tap to edit quantity"
                          onClick={() => onQtyEditStart(idx, String(item.quantity))}
                        >
                          {item.quantity}
                        </span>
                      )}
                      <button onClick={() => onUpdateQty(item, 1)} className="w-[30px] h-[30px] flex items-center justify-center rounded-md bg-amber-100 hover:bg-amber-200 text-amber-700 transition-colors">
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="text-[15px] font-extrabold text-gray-900 tabular-nums whitespace-nowrap flex-shrink-0 w-[80px] text-right">
                      {fmtPrice(item.unit_price * item.quantity, currency)}
                    </div>
                    {onLineContextMenu && (
                      <button
                        type="button"
                        onClick={(e) => { e.preventDefault(); e.stopPropagation(); onLineContextMenu(item, idx, e.clientX, e.clientY) }}
                        title="Line options"
                        className="w-6 h-6 flex items-center justify-center rounded-md text-gray-300 hover:text-amber-600 hover:bg-amber-50 flex-shrink-0 transition-colors"
                      >
                        <MoreVertical className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Bill summary — fixed totals strip + capped action zone. The items
          list keeps a height floor: this block never exceeds ~55% of the
          panel and the action zone scrolls internally if it overflows. */}
      {localCart.length > 0 && (
        <div className="border-t border-gray-200 bg-gray-50 max-h-[55%] min-h-0 flex flex-col">
        {/* Totals strip — fixed */}
        <div className="px-3 pt-2 pb-1.5 space-y-2 flex-shrink-0">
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
          {/* Discount — boxed control; amber tint + live amount when active */}
          <div className={`flex items-center gap-2 rounded-lg border px-2.5 py-1 transition-colors ${
            discountType !== 'none' ? 'bg-amber-50 border-amber-300' : 'bg-white border-gray-200'
          }`}>
            <Tag className={`w-3.5 h-3.5 ${discountType !== 'none' ? 'text-amber-600' : 'text-gray-400'}`} />
            <select className="text-[12px] font-semibold bg-transparent outline-none cursor-pointer text-gray-700" value={discountType} onChange={e => onDiscountTypeChange(e.target.value)}>
              <option value="none">{t('pos.noDiscount')}</option>
              <option value="percent">{t('pos.discount')} %</option>
              <option value="fixed">{t('pos.fixedAmount')}</option>
            </select>
            {discountType !== 'none' && (
              <>
                <input
                  type="number" min="0" placeholder={discountType === 'percent' ? '%' : currency}
                  className="w-20 text-[12px] font-semibold bg-white border border-amber-200 rounded-lg px-2 py-0.5 focus:border-amber-500 outline-none"
                  value={discountValue} onChange={e => onDiscountValueChange(e.target.value)}
                />
                {discountAmount > 0 && (
                  <span className="ml-auto text-[12px] font-extrabold text-emerald-600">−{fmtPrice(discountAmount, currency)}</span>
                )}
              </>
            )}
          </div>

          {/* Totals — full-width breakdown; Grand Total becomes a
              full-width amber band below, biggest number on screen. */}
          <div className="space-y-1 text-xs">
            <div className="space-y-0.5">
              {/* Show split only if both food and liquor exist */}
              {foodSubtotal > 0 && liquorSubtotal > 0 ? (
                <>
                  <div className="flex justify-between text-[12px] text-gray-700">
                    <span className="font-semibold text-emerald-700">🍛 Food</span>
                    <span className="font-semibold text-emerald-700">{fmtPrice(foodSubtotal, currency)}</span>
                  </div>
                  <div className="flex justify-between text-[12px] text-gray-700">
                    <span className="font-semibold text-purple-700">🥃 Liquor</span>
                    <span className="font-semibold text-purple-700">{fmtPrice(liquorSubtotal, currency)}</span>
                  </div>
                  <div className="flex justify-between text-[12px] text-gray-700 border-t border-gray-200 pt-1 mt-0.5">
                    <span className="font-semibold">{t('pos.subtotal')}</span>
                    <span className="font-bold">{fmtPrice(subtotal, currency)}</span>
                  </div>
                </>
              ) : (
                <div className="flex justify-between text-[12px] text-gray-700">
                  <span className="font-semibold">{t('pos.subtotal')}</span>
                  <span className="font-semibold">{fmtPrice(subtotal, currency)}</span>
                </div>
              )}
              {discountAmount > 0 && <div className="flex justify-between text-emerald-600"><span>{t('pos.discount')}</span><span className="font-semibold">−{fmtPrice(discountAmount, currency)}</span></div>}
              {foodTax > 0 && <div className="flex justify-between text-gray-700"><span>Food GST ({foodGst}%)</span><span className="font-semibold">{fmtPrice(foodTax, currency)}</span></div>}
              {liquorTax > 0 && <div className="flex justify-between text-gray-700"><span>Excise ({liquorGst}%)</span><span className="font-semibold">{fmtPrice(liquorTax, currency)}</span></div>}
            </div>
            <div className="mt-1.5 bg-gradient-to-r from-amber-500 to-amber-600 rounded-lg text-white px-3 py-1.5 flex items-center justify-between shadow-sm shadow-amber-200">
              <span className="text-[11px] font-bold uppercase tracking-wider text-amber-100">{t('pos.grandTotal')}</span>
              <span className="text-[22px] font-extrabold leading-none tracking-tight tabular-nums">{fmtPrice(grandTotal, currency)}</span>
            </div>
          </div>
        </div>

        {/* Action zone — swaps by bill state; fixed footer, never scrolls.
            Items region above is the only scroll area in the cart. */}
        <div className="px-3 pb-2.5 pt-1 space-y-1.5 flex-1 min-h-0 overflow-y-auto">

          {/* Method tiles — selectable pre-bill too, so choosing UPI/Khata
              before Generate Bill stamps payment_method on the bill (UPI gets
              its printed QR; khata opens the customer modal). Partial and Room
              need a persisted bill — disabled until one exists. */}
          <div className={`grid ${lodgingLinked ? 'grid-cols-6' : 'grid-cols-5'} gap-1.5`}>
            {[
              { value: 'cash', icon: Banknote, label: t('pos.cash'), sel: 'bg-emerald-500 border-emerald-500 text-white', un: 'bg-emerald-50/70 border-emerald-200 text-emerald-700 hover:bg-emerald-100 hover:border-emerald-300' },
              { value: 'upi', icon: Smartphone, label: t('pos.upi'), sel: 'bg-indigo-500 border-indigo-500 text-white', un: 'bg-indigo-50/70 border-indigo-200 text-indigo-700 hover:bg-indigo-100 hover:border-indigo-300' },
              { value: 'card', icon: CreditCard, label: t('pos.card'), sel: 'bg-sky-500 border-sky-500 text-white', un: 'bg-sky-50/70 border-sky-200 text-sky-700 hover:bg-sky-100 hover:border-sky-300' },
              { value: 'khata', icon: BookOpen, label: t('pos.khata') || 'Khata', sel: 'bg-amber-500 border-amber-500 text-white', un: 'bg-amber-50/70 border-amber-200 text-amber-700 hover:bg-amber-100 hover:border-amber-300' },
              ...(lodgingLinked ? [{ value: 'room', icon: BedDouble, label: t('pos.room') || 'Room', sel: 'bg-violet-500 border-violet-500 text-white', un: 'bg-violet-50/70 border-violet-200 text-violet-700 hover:bg-violet-100 hover:border-violet-300' }] : []),
              { value: 'partial', icon: Split, label: 'Partial', sel: 'bg-rose-500 border-rose-500 text-white', un: 'bg-rose-50/70 border-rose-200 text-rose-700 hover:bg-rose-100 hover:border-rose-300' },
            ].map(pm => {
              const needsBill = (pm.value === 'partial' || pm.value === 'room') && !generatedBillId
              return (
                <button key={pm.value} disabled={needsBill} onClick={() => onPaymentMethodChange(pm.value)}
                  className={`flex flex-col items-center gap-0.5 py-1.5 rounded-lg text-[10px] font-extrabold border-2 transition-all ${
                    paymentMethod === pm.value ? pm.sel : pm.un
                  } ${needsBill ? 'opacity-40 cursor-not-allowed' : ''}`}
                >
                  <pm.icon className="w-4 h-4" />
                  {pm.label}
                </button>
              )
            })}
          </div>

          {/* Payment method */}
          {generatedBillId && (
            <>
              {/* Status strip — one 28px line: billed state + total +
                  remaining + khata warning (was a ~70px card + banner). */}
              <div className="flex items-center justify-between bg-emerald-50 border border-emerald-200 rounded-lg px-2.5" style={{ height: '26px' }}>
                <span className="text-[11px] font-bold text-emerald-700 flex items-center gap-1.5">
                  ✓ Billed
                  {tableKhataInfo?.pendingCount > 0 && (
                    <span
                      className="text-amber-600"
                      title={`${tableKhataInfo.pendingCount} pending khata bill(s) — ${fmtPrice(tableKhataInfo.totalPending, currency)} unpaid`}
                    >
                      ⚠ {tableKhataInfo.pendingCount} khata
                    </span>
                  )}
                </span>
                <span className="text-[12px] font-extrabold text-emerald-700 tabular-nums">
                  {fmtPrice(grandTotal, currency)}
                  {billPayments?.paid_amount > 0 && (
                    <span className="text-amber-700 font-bold"> · {fmtPrice(billPayments.remaining, currency)} left</span>
                  )}
                </span>
              </div>

              {/* Customer / partial + primary action — one row. The wide
                  cart has room, so nothing stacks or scrolls. */}
              <div className="flex gap-2 items-stretch">
                <div className="flex-1 min-w-0 flex flex-col justify-center">
                  {paymentMethod === 'partial' ? (
                    <div className="rounded-xl border-2 border-rose-200 bg-rose-50/60 p-2">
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
                            className="w-full pl-6 pr-2 py-1.5 text-base font-extrabold text-gray-900 border-2 border-rose-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-rose-400 focus:border-rose-400 bg-white no-spin"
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
                              className={`px-2 py-1.5 rounded-lg text-[11px] font-extrabold border-2 transition-all ${
                                partialTender === td.id
                                  ? 'bg-rose-500 border-rose-500 text-white'
                                  : 'bg-white border-rose-200 text-rose-600 hover:bg-rose-50'
                              }`}
                            >{td.label}</button>
                          ))}
                        </div>
                      </div>
                      {Number(partialAmount) > 0 && Number(partialAmount) < billRemaining - 0.001 && (
                        <div className="text-[11px] text-rose-700 mt-1.5 text-center font-bold">
                          {fmtPrice(billRemaining - Number(partialAmount), currency)} will remain
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="relative">
                      <input
                        type="text"
                        placeholder="Customer name (optional)"
                        value={khataCustomerName}
                        onChange={e => onKhataSearch(e.target.value)}
                        onKeyDown={onKhataKeyDown}
                        className="w-full px-2.5 text-[12px] bg-white border border-gray-200 rounded-lg focus:border-amber-500 outline-none"
                        style={{ height: '28px' }}
                      />
                      {khataCustomerName.trim().length >= 2 && !khataCustomerId && (
                        <div ref={khataListRef} className="absolute top-full left-0 right-0 mt-1 border border-gray-200 rounded-lg bg-white shadow-lg z-20" style={{ maxHeight: '140px', overflowY: 'auto' }}>
                          {khataCustResults.map((c, i) => (
                            <button key={c.id} onClick={() => onKhataSelect(c)}
                              className={`block w-full text-left px-2.5 py-1.5 text-[12px] ${i === khataNavIdx ? 'bg-amber-100' : 'hover:bg-amber-50'}`}>
                              {c.name}{c.phone ? ` · ${c.phone}` : ''}
                            </button>
                          ))}
                          {/* Typed name isn't a saved customer — offer to
                              save it so khata reports group by this person
                              and the name is reusable next time. */}
                          {onKhataCreate && !khataCustResults.some(c => c.name.trim().toLowerCase() === khataCustomerName.trim().toLowerCase()) && (
                            <button onClick={onKhataCreate}
                              className="block w-full text-left px-2.5 py-1.5 text-[12px] font-bold text-emerald-700 bg-emerald-50/60 border-t border-gray-100 hover:bg-emerald-50">
                              + Save “{khataCustomerName.trim()}” as new customer
                            </button>
                          )}
                        </div>
                      )}
                      {(khataCustomerId || paymentMethod === 'khata') && (
                        <div className="text-[11px] mt-0.5 flex items-center gap-2">
                          {khataCustomerId && <span className="text-emerald-600">Linked #{khataCustomerId}</span>}
                          {paymentMethod === 'khata' && <span className="text-amber-600">🪙 Saved as pending — table freed</span>}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
              {paymentMethod === 'partial' && (
                <>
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
              )}
              {/* PRIMARY — full-width CTA, always at bottom of the footer.
                  Partial records the entered amount directly (cash/card) or
                  routes to the UPI QR modal; other methods open the pay modal. */}
              {paymentMethod === 'partial' ? (
                <button
                  onClick={() => onRecordPartial(Number(partialAmount), partialTender)}
                  disabled={!Number.isFinite(Number(partialAmount)) || Number(partialAmount) <= 0 || Number(partialAmount) > billRemaining + 0.001}
                  className={`w-full py-2 text-[13px] font-extrabold rounded-xl flex items-center justify-center gap-2 transition-colors shadow-md ${
                    Number.isFinite(Number(partialAmount)) && Number(partialAmount) > 0 && Number(partialAmount) <= billRemaining + 0.001
                      ? 'bg-rose-500 hover:bg-rose-600 text-white shadow-rose-200'
                      : 'bg-gray-100 text-gray-400 cursor-not-allowed shadow-none'
                  }`}
                >
                  <Split className="w-4 h-4" /> {Number(partialAmount) >= billRemaining - 0.001 ? 'Complete Payment' : 'Record'} {fmtPrice(Number(partialAmount) || 0, currency)}{partialTender === 'upi' ? ' via UPI' : ''}
                </button>
              ) : (
                <div className="flex gap-1.5">
                  <button
                    onClick={() => onOpenPayModal()}
                    className="flex-1 py-2 bg-amber-500 hover:bg-amber-600 text-white text-[13px] font-bold rounded-xl flex items-center justify-center gap-2 transition-colors shadow-sm shadow-amber-200"
                  >
                    <CreditCard className="w-4 h-4" /> {t('pos.completePayment')} · {fmtPrice(billPayments ? billPayments.remaining : grandTotal, currency)}
                  </button>
                  {onOpenPayModalManual && (
                    <button
                      onClick={onOpenPayModalManual}
                      title="Payment details — discount, split or a custom amount"
                      className="px-2 py-1.5 rounded-xl border-2 border-amber-300 text-amber-600 hover:bg-amber-50 transition-colors flex flex-col items-center justify-center gap-0.5"
                    >
                      <ListChecks className="w-4 h-4" />
                      <span className="text-[8px] font-extrabold leading-none tracking-wide">MORE</span>
                    </button>
                  )}
                </div>
              )}
              {/* SECONDARY — eBill + Regen under the CTA, small, same row for
                  both partial and non-partial modes. */}
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  onClick={onOpenEBill}
                  title="Preview the bill on screen"
                  className="flex items-center justify-center gap-1.5 py-1 rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-700 text-[11px] font-bold hover:bg-indigo-100 hover:border-indigo-300 transition-colors"
                >
                  <Receipt className="w-3 h-3" /> eBill
                </button>
                <button
                  onClick={onRegenerateBill}
                  title="Regenerate the bill"
                  className="flex items-center justify-center gap-1 py-1 rounded-lg border border-slate-300 bg-slate-100 text-slate-700 text-[11px] font-bold hover:bg-slate-200 transition-colors"
                >
                  <RefreshCw className="w-3 h-3" /> Regen
                </button>
              </div>
            </>
          )}

          {/* Action buttons — unbilled state: bartender (conditional) +
              3 tall tiles. Everything visible, no scroll. */}
          {!generatedBillId && (
            <div className="space-y-1.5">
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
              {/* Counter fast lane — one tap collects the selected method.
                  Cash/card settle instantly; UPI/Khata still open the modal
                  (QR confirm / customer name). Print stays optional after. */}
              {quickBill && localCart.length > 0 && onQuickPay && (
                <button
                  onClick={onQuickPay}
                  title="Generate the bill and collect payment in one step — print is optional after"
                  className="w-full h-11 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[13px] font-extrabold flex items-center justify-center gap-2 shadow-md shadow-emerald-200 transition-colors"
                >
                  <Banknote className="w-4 h-4" />
                  Collect {fmtPrice(grandTotal, currency)}{{ cash: ' — Cash', upi: ' via UPI', card: ' — Card', khata: ' → Khata' }[paymentMethod] || ' — Cash'}
                </button>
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
                  className="h-11"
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
                  className="h-11"
                >
                  eBill
                </TileButton>
                <TileButton
                  color="amber"
                  icon={Tag}
                  onClick={onGenerateBill}
                  title="Generate the bill and print the receipt"
                  className="h-11"
                >
                  {t('pos.generateBill')}
                </TileButton>
              </div>
            </div>
          )}
        </div>
        </div>
      )}

    </>
  )
}
