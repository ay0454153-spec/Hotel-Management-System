import React from 'react'
import { ShoppingBag, Bike, Grid3X3, Plus, Circle, CircleDot, Clock, Bookmark, MoreVertical } from 'lucide-react'
import { formatDistanceToNow, parseISO } from 'date-fns'
import { fmtPrice, TABLE_STATUS_COLORS, TABLE_STATUS_TEXT } from './posUtils'
import { EmptyState } from '../EmptyState'
import { hasActiveForTable, tableCartStartTime } from '../../store/posCartRegistry'

// Status icon + label — never rely on color alone.
const STATUS_META = {
  available: { Icon: Circle, label: 'FREE' },
  occupied: { Icon: CircleDot, label: 'OCCUPIED' },
  billing: { Icon: Clock, label: 'BILL READY' },
  reserved: { Icon: Bookmark, label: 'RESERVED' },
}

// Table grid + quick-bill tiles — presentational. All state lives in the
// parent screen; selection/context-menu intents come back via callbacks.
export function TableGrid({
  tables,
  areaGroups,
  viewMode,
  loading,
  quickOrders,
  activeQuickType,      // quickBill type currently open in POS (highlight only)
  selectedTableId,      // table currently open in POS (highlight only)
  activeCartTables,     // Set of cartKeys with a non-empty local cart
  cartStartTime,        // ref object: cartKey -> ISO start time
  currency,
  tileZoom = 1,         // 0.6–1.4 — scales columns + tile contents proportionally
  hoveredTable,
  flashTable,
  onSelectTable,        // (table) => void
  onPay,                // (table) => void — collect a ready bill without opening POS
  onSelectQuickBill,    // (type) => void
  onContextMenu,        // (e, table) => void
  onHoverTable,         // (tableId|null) => void
  onAddTable,           // empty-state action
  t,
}) {
  // Shared per-table display state used by both tile and list renderers
  const getTableDisplay = (table) => {
    const isSelected = selectedTableId === table.id
    const hasLocalCart = hasActiveForTable(activeCartTables, table.id)
    const derivedStatus = table.order_status
      ? table.order_status === 'billed' ? 'billing' : 'occupied'
      : table.status
    const localStatus = hasLocalCart && derivedStatus !== 'billing'
      ? 'occupied'
      : derivedStatus
    return {
      isSelected,
      derivedStatus,
      localStatus,
      statusStyle: TABLE_STATUS_COLORS[localStatus] || TABLE_STATUS_COLORS.available,
      textStyle: TABLE_STATUS_TEXT[localStatus] || TABLE_STATUS_TEXT.available,
    }
  }

  const renderTableTile = (table) => {
    const { isSelected, derivedStatus, localStatus, statusStyle, textStyle } = getTableDisplay(table)
    const itemCount = Number(table.item_count || 0)
    const meta = STATUS_META[localStatus] || STATUS_META.available
    const StatusIcon = meta.Icon
    // Elapsed: prefer the real order timestamp; fall back to local-cart start.
    const elapsedIso = table.order_created_at || tableCartStartTime(table.id) || null
    const showElapsed = (localStatus === 'occupied' || derivedStatus === 'billing') && elapsedIso
    // >12h on an open order = forgotten — this is how tables 'stay green'.
    const ageMs = elapsedIso ? Date.now() - parseISO(elapsedIso).getTime() : 0
    const isStale = showElapsed && ageMs > 12 * 3600 * 1000
    return (
      <div
        key={table.id}
        onClick={() => onSelectTable(table)}
        onContextMenu={(e) => onContextMenu(e, table)}
        onMouseEnter={() => onHoverTable(table.id)}
        onMouseLeave={() => onHoverTable(null)}
        className={`${statusStyle} ${isSelected ? 'shadow-[0_0_0_3px_#fff,0_0_0_5px_#111827]' : ''} ${flashTable === table.id ? 'success-flash' : ''} rounded-xl p-2.5 cursor-pointer transition-all relative`}
        style={{
          zoom: tileZoom,
          minHeight: '96px',
          transition: 'transform 0.15s ease, box-shadow 0.15s ease',
          transform: hoveredTable === table.id && !isSelected ? 'translateY(-2px)' : 'translateY(0)',
          boxShadow: hoveredTable === table.id && !isSelected
            ? '0 6px 16px rgba(0,0,0,0.12)'
            : isSelected
              ? '0 0 0 3px #fff, 0 0 0 5px #111827'
              : '0 1px 3px rgba(0,0,0,0.06)',
        }}
      >
        <div
          onContextMenu={(e) => onContextMenu(e, table)}
          style={{ width: '100%', height: '100%' }}
        >
          {/* Name + status icon */}
          <div className="flex items-start justify-between gap-1">
            <div className="font-extrabold leading-tight" style={{ color: textStyle.color, fontSize: '16px' }}>{table.table_number}</div>
            <StatusIcon style={{ width: 14, height: 14, color: textStyle.color, opacity: 0.85, flexShrink: 0, marginTop: 2 }} />
          </div>
          <div className="h-px my-1" style={{ backgroundColor: localStatus === 'available' ? '#e5e7eb' : 'rgba(255,255,255,0.3)' }}></div>
          {/* Context line: items or seats */}
          <div className="font-semibold" style={{ color: textStyle.color, fontSize: '11px', opacity: localStatus === 'available' ? 0.75 : 1 }}>
            {itemCount > 0
              ? `${itemCount} item${itemCount !== 1 ? 's' : ''}`
              : `${table.capacity} seats`}
          </div>
          {table.current_bill > 0 && (
            <div style={{
              fontWeight: '700',
              fontSize: '14px',
              color: localStatus === 'available' ? '#111827' : '#fff',
              marginTop: '1px',
            }}>
              {fmtPrice(table.current_bill, currency)}
            </div>
          )}
          {showElapsed && (
            <div style={{
              fontSize: '10px',
              fontWeight: isStale ? 800 : 400,
              color: isStale ? '#fde047' : (localStatus === 'available' ? '#6b7280' : 'rgba(255,255,255,0.85)'),
              marginTop: '1px',
            }}>
              {isStale ? '⚠ ' : ''}{formatDistanceToNow(parseISO(elapsedIso), { addSuffix: true })}
            </div>
          )}
          {/* Status text badge — status is never color-only */}
          <span style={{
            display: 'inline-block',
            background: localStatus === 'available' ? '#f3f4f6' : 'rgba(255,255,255,0.25)',
            color: localStatus === 'available' ? '#374151' : '#fff',
            fontSize: '9px',
            fontWeight: '800',
            padding: '2px 6px',
            borderRadius: '4px',
            marginTop: '3px',
            letterSpacing: '0.05em',
            border: localStatus === 'available' ? '1px solid #e5e7eb' : '1px solid rgba(255,255,255,0.4)',
          }}>
            {meta.label}
          </span>
          {Number(table.bill_requested) > 0 && localStatus !== 'billing' && (
            <span style={{
              display: 'inline-block',
              background: '#f59e0b',
              color: '#1f2937',
              fontSize: '9px',
              fontWeight: '800',
              padding: '2px 6px',
              borderRadius: '4px',
              marginTop: '3px',
              marginLeft: '4px',
            }}>
              BILL
            </span>
          )}
          {table.waiter_name && (
            <span
              title={table.waiter_name}
              style={{
              display: 'inline-block',
              background: localStatus === 'available' ? '#dbeafe' : 'rgba(59, 130, 246, 0.3)',
              color: localStatus === 'available' ? '#1e40af' : '#bfdbfe',
              fontSize: '9px',
              fontWeight: '700',
              padding: '2px 6px',
              borderRadius: '4px',
              marginTop: '3px',
              marginLeft: '4px',
              maxWidth: '72px',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              verticalAlign: 'middle',
            }}>
              {table.waiter_name.slice(0, 10)}
            </span>
          )}
          {Number(table.active_order_count) > 1 && (
            <span style={{
              display: 'inline-block',
              background: '#7c3aed',
              color: '#fff',
              fontSize: '9px',
              fontWeight: '800',
              padding: '2px 6px',
              borderRadius: '4px',
              marginTop: '3px',
              marginLeft: '4px',
              letterSpacing: '0.05em',
            }}>
              ×{table.active_order_count} BILLS
            </span>
          )}
          {(table.merged_into || (table.merged_members || []).length > 0) && (
            <span style={{
              display: 'inline-block',
              background: '#0f766e',
              color: '#fff',
              fontSize: '9px',
              fontWeight: '800',
              padding: '2px 6px',
              borderRadius: '4px',
              marginTop: '3px',
              marginLeft: '4px',
              letterSpacing: '0.05em',
            }}>
              {table.merged_into
                ? `→ ${table.host_table_number || 'MERGED'}`
                : `+ ${table.merged_members.map(m => m.table_number).join(' + ')}`}
            </span>
          )}
        </div>
        {/* PAY — collect the ready bill straight from the grid */}
        {derivedStatus === 'billing' && onPay && (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); e.preventDefault(); onPay(table) }}
            title="Collect payment"
            className="absolute bottom-1.5 left-1.5 px-2.5 py-1 rounded-md bg-white/95 text-emerald-700 text-[10px] font-extrabold tracking-wide shadow hover:bg-white transition-colors"
          >
            {t ? t('pos.payHere') : 'PAY'}
          </button>
        )}
        {/* Visible options button — same menu as right-click, discoverable */}
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); e.preventDefault(); onContextMenu(e, table) }}
          title="Table options"
          className="absolute bottom-1.5 right-1.5 w-6 h-6 flex items-center justify-center rounded-md transition-colors hover:bg-black/10"
          style={{ color: localStatus === 'available' ? '#9ca3af' : 'rgba(255,255,255,0.9)' }}
        >
          <MoreVertical style={{ width: 14, height: 14 }} />
        </button>
      </div>
    )
  }

  const renderTableRow = (table) => {
    const { isSelected, derivedStatus, localStatus } = getTableDisplay(table)
    const itemCount = Number(table.item_count || 0)
    const statusDot = {
      available: '#9ca3af', occupied: '#059669', billing: '#dc2626',
      reserved: '#2563eb', inactive: '#d1d5db',
    }[localStatus] || '#9ca3af'
    const rowAgeMs = table.order_created_at ? Date.now() - parseISO(table.order_created_at).getTime() : 0
    const rowStale = rowAgeMs > 12 * 3600 * 1000
    return (
      <div
        key={table.id}
        onClick={() => onSelectTable(table)}
        onContextMenu={(e) => onContextMenu(e, table)}
        style={{ zoom: tileZoom }}
        className={`flex items-center justify-between px-2.5 py-2 rounded-lg cursor-pointer border transition-colors ${
          isSelected ? 'bg-amber-50 border-amber-400' : 'bg-white border-gray-200 hover:border-amber-300'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span style={{ width: 8, height: 8, borderRadius: '50%', background: statusDot, flexShrink: 0 }} />
          <span className="font-bold text-sm text-gray-900">{table.table_number}</span>
          <span className="text-[11px] text-gray-500 uppercase">{localStatus}</span>
          {derivedStatus === 'billing' && (
            <span className="text-[10px] font-extrabold text-red-700 bg-red-100 border border-red-300 rounded px-1">BILL</span>
          )}
          {rowStale && (
            <span className="text-[10px] font-extrabold text-amber-800 bg-amber-100 border border-amber-300 rounded px-1" title="Order open over 12h — forgotten order?">⚠ STALE</span>
          )}
          {Number(table.active_order_count) > 1 && (
            <span className="text-[10px] font-extrabold text-white bg-violet-600 rounded px-1">×{table.active_order_count}</span>
          )}
          {(table.merged_into || (table.merged_members || []).length > 0) && (
            <span className="text-[10px] font-extrabold text-white bg-teal-700 rounded px-1">
              {table.merged_into
                ? `→ ${table.host_table_number || 'MERGED'}`
                : `+ ${table.merged_members.map(m => m.table_number).join(' + ')}`}
            </span>
          )}
          {table.waiter_name && (
            <span className="text-[10px] font-extrabold text-blue-700 bg-blue-100 border border-blue-200 rounded px-1" title={`Waiter: ${table.waiter_name}`}>
              {table.waiter_name.slice(0, 10)}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1 flex-shrink-0">
          <div className="text-right">
            {itemCount > 0 ? (
              <>
                <div className="text-[11px] font-semibold text-gray-500">{itemCount} ITEM{itemCount !== 1 ? 'S' : ''}</div>
                <div className="text-xs font-bold text-gray-900">{fmtPrice(table.current_bill, currency)}</div>
              </>
            ) : (
              <span className="text-[11px] font-bold text-emerald-600">FREE</span>
            )}
          </div>
          {derivedStatus === 'billing' && onPay && (
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); e.preventDefault(); onPay(table) }}
              title="Collect payment"
              className="px-2 py-1 rounded-md bg-emerald-600 text-white text-[10px] font-extrabold hover:bg-emerald-700 transition-colors"
            >
              {t ? t('pos.payHere') : 'PAY'}
            </button>
          )}
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); e.preventDefault(); onContextMenu(e, table) }}
            title="Table options"
            className="p-1 rounded-md text-gray-400 hover:text-amber-600 hover:bg-amber-50 transition-colors"
          >
            <MoreVertical className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="flex-1 overflow-y-auto p-2">
      {/* QUICK BILL — takeaway / delivery (table-less orders) */}
      <div className="mb-3">
        <div className="flex items-center justify-between px-1 pb-1.5">
          <span className="text-[11px] font-extrabold text-gray-500 uppercase tracking-wider">Quick Bill</span>
        </div>
        <div className="grid grid-cols-2 gap-2">
          {[
            { type: 'takeaway', label: 'Takeaway', Icon: ShoppingBag,
              idle: 'bg-amber-50 border-amber-300 text-amber-700 hover:border-amber-400 hover:bg-amber-100',
              idleSub: 'text-amber-500' },
            { type: 'delivery', label: 'Delivery', Icon: Bike,
              idle: 'bg-sky-50 border-sky-300 text-sky-700 hover:border-sky-400 hover:bg-sky-100',
              idleSub: 'text-sky-500' },
          ].map(({ type, label, Icon, idle, idleSub }) => {
            const qo = quickOrders[type]
            const isActive = activeQuickType === type
            const running = !!qo
            const qoTotal = (qo?.items || []).reduce((s, i) => s + (i.quantity * i.unit_price), 0)
            const qoCount = (qo?.items || []).reduce((s, i) => s + i.quantity, 0)
            return (
              <button
                key={type}
                onClick={() => onSelectQuickBill(type)}
                className={`rounded-xl p-2.5 text-left border transition-all ${
                  isActive
                    ? 'bg-amber-500 border-amber-600 text-white shadow-md'
                    : running
                      ? 'bg-emerald-600 border-emerald-700 text-white'
                      : idle
                }`}
              >
                <div className="flex items-center gap-1.5">
                  <Icon className="w-4 h-4" />
                  <span className="text-xs font-bold">{label}</span>
                </div>
                <div className={`text-[11px] mt-1 font-semibold ${isActive || running ? 'text-white/85' : idleSub}`}>
                  {running
                    ? `${qoCount} item${qoCount !== 1 ? 's' : ''} · ${fmtPrice(qoTotal, currency)}`
                    : 'New order'}
                </div>
              </button>
            )
          })}
        </div>
      </div>
      {loading ? (
        <div className="flex items-center justify-center h-32"><div className="w-6 h-6 border-2 border-amber-500/30 border-t-amber-500 rounded-full animate-spin" /></div>
      ) : tables.length === 0 ? (
        <EmptyState icon={Grid3X3} title={t('tables.noTables')} description={t('tables.noTablesDesc')} action={onAddTable} actionLabel={t('tables.addTable')} actionIcon={Plus} />
      ) : areaGroups.length === 0 ? (
        <div className="flex items-center justify-center h-32 text-xs font-semibold text-gray-400">
          No tables match this filter
        </div>
      ) : (
        <div>
          {areaGroups.map(area => (
            <div key={area.name} className="mb-3">
              {/* Area summary header */}
              <div className="flex items-center justify-between px-1 pb-1.5">
                <span className="text-[11px] font-extrabold text-gray-500 uppercase tracking-wider">{area.name}</span>
                <span className="text-[11px] text-gray-400">
                  {area.tables.length} tables
                  {area.running > 0 && ` · ${area.running} running ${fmtPrice(area.runningValue, currency)}`}
                </span>
              </div>
              {viewMode === 'tiles' ? (
                <div style={{ display: 'grid', gridTemplateColumns: `repeat(auto-fill, minmax(${Math.round(140 * (tileZoom || 1))}px, 1fr))`, gap: '8px' }}>
                  {area.tables.map(renderTableTile)}
                </div>
              ) : (
                <div className="flex flex-col gap-1.5">
                  {area.tables.map(renderTableRow)}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
