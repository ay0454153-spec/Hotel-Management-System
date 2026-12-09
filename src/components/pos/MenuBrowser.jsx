import React, { useState, useRef, useEffect } from 'react'
import { Plus, Search, Trash2, Grid3X3, Settings, PanelLeftClose, PanelLeftOpen, Wine, Table, SlidersHorizontal, MoreVertical } from 'lucide-react'
import { EmptyState } from '../EmptyState'
import { fmtPrice, LIQUOR_FAMILY_ORDER, LIQUOR_FAMILY_META, FOOD_GROUP_DEFS, BAR_GROUP_DEFS, isBarExtraCat } from './posUtils'
import { TILE_BAND, INSET_BAND } from '../../utils/rowNav'

// Compact bottle count for tile badges — whole bottles drop the decimal,
// an open bottle (fractional counter stock) keeps one decimal place.
const fmtQty = (n) => {
  const v = Number(n) || 0
  return Number.isInteger(v) ? String(v) : v.toFixed(1)
}

// Menu browser — search, category pills, liquor family pills and
// the item grid (normal + liquor family/brand grouped). Presentational only.
export function MenuBrowser({
  // search
  search,
  onSearchChange,
  searchPlaceholder,
  searchInputRef,
  scannerActive,
  // categories
  categories,
  activeCat,
  onCategoryChange,
  categoryCounts,
  allMenuItems,
  // liquor family nav
  isLiquorCategoryActive,
  activeLiquorFamily,
  onLiquorFamilyChange,
  liquorFamilyCounts,
  // items
  displayedItems,
  brandGroups,            // liquor browse: [{key,label,items,bottles,minPrice,sizeCount}] | null
  searchGroups,           // search rows folded by brand — multi-item rows open the variation modal | null
  searchRows,             // searchGroups with expanded-group size rows spliced in (flat nav order) | null
  expandedGroup,          // key of the brand whose sizes are expanded inline
  onToggleExpand,         // (groupKey) => void — expand/collapse inline sizes
  sizePickStyle,          // 'inline' | 'popup' — how multi-size brands open
  onSizePickStyle,        // (style) => void — cashier's persisted choice
  hotBrandKeys,           // Set<brandKey> — top sellers get a HOT tag on the row
  onOpenVariation,        // ({brandName, items, bottles, edit?}) => void
  onBrandRightClick,      // (group, singleItem|null, x, y) => void — right-click → options menu
  localCart,
  preparableMap,
  highlightedIdx,
  pulsedItem,
  onAddToCart,
  onItemRightClick,     // (item, x, y) => void — right-click → temp price override
  currency,
  navigate,
  t,
}) {
  // Rail grouping — visual only. BAR = categories holding liquor items
  // plus the Liquor category itself (its items are legacy is_liquor=0).
  // KITCHEN = everything else. No data/hardcoded-name changes.
  const liquorCatId = categories.find(c => c.name === 'Liquor')?.id
  const liquorCatIds = new Set(
    allMenuItems.filter(i => i.is_available && i.is_liquor).map(i => i.category_id)
  )
  // Explicitly bar-typed cats are bar-side even with no liquor items yet.
  categories.forEach(c => { if (c.item_type === 'bar') liquorCatIds.add(c.id) })
  if (liquorCatId) liquorCatIds.add(liquorCatId)
  // Rails show the REAL categories — the same names/order as the Menu
  // Items screen. Bar-side = cats holding liquor (or item_type 'bar') plus
  // bar-counter extras (CIGARETTES/BEVERAGES/COLD DRINKS name-matched out
  // of food). The virtual excise group buttons were cashier-friendly but
  // renamed the client's categories — dropped per client request.
  const barCats = categories.filter(c => liquorCatIds.has(c.id) || isBarExtraCat(c.name))
  const foodCats = categories.filter(c => !liquorCatIds.has(c.id) && !isBarExtraCat(c.name))
  const catCount = (c) => categoryCounts[c.id] || 0

  const renderCatButton = (c) => {
    const active = activeCat === c.id
    return (
      <button
        key={c.id}
        onClick={() => onCategoryChange(c.id)}
        className={`w-[calc(100%-8px)] mx-1 flex items-center justify-between px-2.5 py-2.5 text-left text-[13.5px] rounded-lg transition-all ${
          active
            ? 'bg-amber-500 text-white font-bold shadow-sm shadow-amber-200'
            : 'font-semibold text-gray-600 hover:bg-gray-100'
        }`}
      >
        <span className="truncate">{c.name}</span>
        <span className={`text-[11px] font-bold flex-shrink-0 ml-1 ${active ? 'text-amber-100' : 'text-gray-400'}`}>{catCount(c)}</span>
      </button>
    )
  }

  const renderCatButtonCollapsed = (c) => (
    <button
      key={c.id}
      onClick={() => onCategoryChange(c.id)}
      title={c.name}
      className={`w-full flex flex-col items-center py-1.5 border-l-4 transition-colors ${
        activeCat === c.id ? 'bg-amber-50 border-amber-500' : 'border-transparent hover:bg-gray-50'
      }`}
    >
      <span className="text-[10px] font-extrabold text-gray-500 leading-none uppercase">{String(c.name || '').slice(0, 3)}</span>
      <span className="text-[10px] font-bold text-gray-400 mt-0.5">{catCount(c)}</span>
    </button>
  )

  const renderSectionHeader = (label, tint, count) => (
    <div className={`px-2.5 pt-2.5 pb-1.5 text-[11px] font-extrabold uppercase tracking-[0.15em] border-t border-gray-100 mt-1 flex items-center justify-between ${tint}`}>
      <span>{label}</span>
      {count != null && <span className="text-[11px] font-bold opacity-70">{count}</span>}
    </div>
  )

  // Rail collapse — persisted; collapsed = 44px icon strip (icon + count).
  const [railCollapsed, setRailCollapsed] = useState(() => localStorage.getItem('pos_rail_collapsed') === '1')
  const toggleRail = () => setRailCollapsed(v => {
    localStorage.setItem('pos_rail_collapsed', v ? '0' : '1')
    return !v
  })

  // Price Board controls. Bottles toggle hides full-bottle columns so the
  // board can go two-up on narrower screens (families with ONLY bottles —
  // beer — keep theirs). Lanes = 2 when the board is wide enough.
  const [showBottles, setShowBottles] = useState(() => localStorage.getItem('pos_board_bottles') !== '0')
  const toggleBottles = () => setShowBottles(v => {
    localStorage.setItem('pos_board_bottles', v ? '0' : '1')
    return !v
  })

  // Liquor browse layout — the operator picks (ported from prince-bar).
  // 'tiles' = brand cards with their own size ladder; 'board' = one row
  // per brand under a shared size-column header. Persisted per machine.
  const [boardLayout, setBoardLayout] = useState(() => localStorage.getItem('pos_liquor_layout') === 'board')
  const toggleLayout = () => setBoardLayout(v => {
    localStorage.setItem('pos_liquor_layout', v ? 'tiles' : 'board')
    return !v
  })
  const layoutToggle = (
    <button
      onClick={toggleLayout}
      className="flex items-center gap-1.5 pl-1.5 pr-2 h-[24px] rounded-full text-[11px] font-black uppercase tracking-wider border transition-colors bg-white text-slate-500 border-slate-300 hover:border-slate-400"
      title={boardLayout ? 'Switch to brand tiles' : 'Switch to price board'}
    >
      {boardLayout ? <Grid3X3 className="w-3 h-3" /> : <Table className="w-3 h-3" />}
      {boardLayout ? 'Tiles' : 'Board'}
    </button>
  )

  // Search view options — everything stays available; the operator picks
  // what's on screen. Both persist per machine like the rail/board keys.
  const [showDropdown, setShowDropdown] = useState(() => localStorage.getItem('pos_search_dropdown') !== '0')
  const toggleDropdown = () => setShowDropdown(v => {
    localStorage.setItem('pos_search_dropdown', v ? '0' : '1')
    return !v
  })
  const [searchLayout, setSearchLayout] = useState(() => localStorage.getItem('pos_search_layout') === 'grid' ? 'grid' : 'list')
  const pickSearchLayout = (v) => { localStorage.setItem('pos_search_layout', v); setSearchLayout(v) }
  const [optsOpen, setOptsOpen] = useState(false)
  const optsRef = useRef(null)
  useEffect(() => {
    if (!optsOpen) return
    const close = (e) => { if (optsRef.current && !optsRef.current.contains(e.target)) setOptsOpen(false) }
    window.addEventListener('mousedown', close)
    return () => window.removeEventListener('mousedown', close)
  }, [optsOpen])

  const scrollRef = useRef(null)
  // Suggestion dropdown under the search input — follows input focus so any
  // click outside collapses it naturally. Esc dismisses it for the current
  // query (list surface takes over); typing restarts it.
  const [searchFocused, setSearchFocused] = useState(false)
  const [ddDismissed, setDdDismissed] = useState(false)
  useEffect(() => setDdDismissed(false), [search])
  const ddVisible = showDropdown && searchFocused && search.trim() && displayedItems.length > 0 && !ddDismissed

  // Bolds the typed substring inside a result name — eyes land on the match.
  const Hi = ({ text }) => {
    const q = search.trim().toLowerCase()
    const i = q ? String(text).toLowerCase().indexOf(q) : -1
    if (i < 0) return <>{text}</>
    return <>{String(text).slice(0, i)}<span className="bg-amber-200 rounded-sm">{String(text).slice(i, i + q.length)}</span>{String(text).slice(i + q.length)}</>
  }
  const [boardWidth, setBoardWidth] = useState(0)
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => setBoardWidth(entry.contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  // Lanes are decided per family section from its real column count
  // (see lanesFor) — a fixed width threshold overflowed wide families.
  const BOARD_NAME_MIN = 150, BOARD_CHIP_MIN = 46, BOARD_COL_GAP = 4, BOARD_LANE_GAP = 16, BOARD_PAD = 20
  const lanesFor = (nCols) => {
    const laneMin = BOARD_NAME_MIN + nCols * BOARD_CHIP_MIN + nCols * BOARD_COL_GAP + BOARD_PAD
    return boardWidth >= laneMin * 2 + BOARD_LANE_GAP ? 2 : 1
  }
  // Family pill in the All view = jump to that section (board stays whole).
  const jumpToFamily = (family) => {
    const el = scrollRef.current?.querySelector(`[data-board-family="${family}"]`)
    if (!el) return false
    el.scrollIntoView({ block: 'start', behavior: 'smooth' })
    return true
  }


  // Items NOT consumed by the brand grid — rendered as flat tiles after
  // the brands (mixed "All" view) or as the whole grid when brandGroups
  // is null. An item never renders twice.
  const groupedIds = new Set((brandGroups || []).flatMap(g => g.items.map(i => i.id)))
  const flatItems = brandGroups ? displayedItems.filter(i => !groupedIds.has(i.id)) : displayedItems

  // Shared item-tile renderer — used by the normal grid and the flat
  // tail of the brand grid. `idx` is the GLOBAL keyboard index: flat
  // tiles continue numbering after the brand tiles so arrow-nav and
  // Enter hit the right thing across both.
  const itemTile = (item, idx) => {
    const inOrder = localCart.find(i => i.menu_item_id === item.id)
    const noPrice = !item.price || Number(item.price) <= 0
    const noStock = preparableMap[item.id] === 0
    // noPrice = hard block (can't bill ₹0). noStock = warning only —
    // stock records may be stale; sale allowed, consumption goes negative.
    const disabled = noPrice
    // During focused search, row 0 is the armed Enter target even before the
    // user touches arrows — browse grids skip this (search is empty there).
    const highlighted = highlightedIdx < 0 ? (searchFocused && search.trim() && idx === 0) : idx === highlightedIdx
    return (
      <div
        key={item.id}
        data-item-idx={idx}
        onClick={() => !disabled && onAddToCart(item)}
        onContextMenu={(e) => { e.preventDefault(); onItemRightClick?.(item, e.clientX, e.clientY) }}
        className={`bg-white border rounded-lg p-1.5 text-left transition-all group relative h-16 flex flex-col ${
          disabled
            ? 'opacity-50 cursor-not-allowed border-gray-200'
            : `cursor-pointer hover:border-amber-300 ${inOrder ? 'border-l-4 border-l-emerald-500 hover:border-l-emerald-500 border-gray-200' : item.is_liquor ? 'border-l-4 border-l-purple-300 border-gray-200' : 'border-gray-200'} ${noStock ? 'opacity-60' : ''}`
        } ${highlighted ? TILE_BAND : ''}`}
      >
        {inOrder && (
          <div className="absolute top-1 right-1 w-6 h-6 bg-red-500 rounded-full flex items-center justify-center text-xs font-bold text-white">
            {inOrder.quantity}
          </div>
        )}
        {(noPrice || noStock) && (
          <div className={`h-[13px] mb-0.5 flex items-center justify-center rounded text-[9px] font-extrabold tracking-wide text-white ${inOrder ? 'pr-7' : ''} ${noPrice ? 'bg-gray-700' : 'bg-red-600'}`}>
            {noPrice ? 'NO PRICE' : 'NO STOCK'}
          </div>
        )}
        <div className={`font-bold text-gray-900 leading-tight text-[11px] ${inOrder ? 'pr-7' : ''} ${(noPrice || noStock) ? 'line-clamp-1' : 'line-clamp-2'}`} title={item.name}>
          {item.name}
          {item.peg_size_ml && !String(item.name).toLowerCase().includes(`${item.peg_size_ml}ml`) && <span className="ml-1 text-[9.5px] font-semibold text-gray-500">{item.peg_size_ml}ml</span>}
        </div>
        {search && (
          <div className="text-[9.5px] text-gray-500 truncate">{item.category_name}</div>
        )}
        <div className={`mt-auto pr-7 text-[12.5px] font-extrabold ${noPrice ? 'text-gray-400' : 'text-amber-600'}`}>{fmtPrice(item.price, currency)}</div>
        {onItemRightClick && (
          <button
            type="button"
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); onItemRightClick(item, e.clientX, e.clientY) }}
            title="Item options"
            className="absolute bottom-1 left-1 w-6 h-6 flex items-center justify-center rounded-md text-gray-300 hover:text-amber-600 hover:bg-amber-50 transition-colors"
          >
            <MoreVertical className="w-3.5 h-3.5" />
          </button>
        )}
        {!noPrice && (
          <button className={`absolute bottom-1 right-1 bg-amber-500 rounded-full flex items-center justify-center text-white hover:bg-amber-600 transition-colors ${pulsedItem === item.id ? 'btn-pulse-active' : ''}`} style={{ width: '26px', height: '26px', minWidth: '26px', minHeight: '26px' }}>
            <Plus className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    )
  }

  return (
    <div className="flex-1 flex overflow-hidden min-w-0">
      {/* CATEGORY RAIL — fixed left column, independent scroll; collapses to icon strip */}
      <div className={`${railCollapsed ? 'w-[44px]' : 'w-[160px]'} flex-shrink-0 bg-white border-r border-gray-200 overflow-y-auto py-2 transition-all`}>
        {railCollapsed ? (
          <>
            <button onClick={toggleRail} title="Expand categories" className="w-full py-1.5 flex justify-center text-gray-400 hover:text-amber-600">
              <PanelLeftOpen className="w-4 h-4" />
            </button>
            <button
              onClick={() => onCategoryChange('all')}
              title="All"
              className={`w-full flex flex-col items-center py-1.5 border-l-4 transition-colors ${
                activeCat === 'all' ? 'bg-amber-50 border-amber-500' : 'border-transparent hover:bg-gray-50'
              }`}
            >
              <Grid3X3 className="w-4 h-4 text-gray-600" />
              <span className="text-[9px] font-bold text-gray-400 mt-0.5">{allMenuItems.filter(i => i.is_available).length}</span>
            </button>
            {foodCats.length > 0 && <div className="border-t border-emerald-100 my-1" />}
            {foodCats.map(renderCatButtonCollapsed)}
            {barCats.length > 0 && <div className="border-t border-amber-100 my-1" />}
            {barCats.map(renderCatButtonCollapsed)}
          </>
        ) : (
          <>
            <div className="flex items-center justify-between px-2.5 pb-1">
              <span className="text-[10px] font-extrabold uppercase tracking-[0.15em] text-gray-400">Categories</span>
              <button onClick={toggleRail} title="Collapse categories" className="text-gray-400 hover:text-amber-600">
                <PanelLeftClose className="w-4 h-4" />
              </button>
            </div>
            <button
              onClick={() => onCategoryChange('all')}
              className={`w-[calc(100%-8px)] mx-1 flex items-center justify-between px-2.5 py-2.5 text-left text-[13.5px] rounded-lg transition-all ${
                activeCat === 'all'
                  ? 'bg-amber-500 text-white font-bold shadow-sm shadow-amber-200'
                  : 'font-semibold text-gray-600 hover:bg-gray-100'
              }`}
            >
              <span className="truncate">All</span>
              <span className={`text-[11px] font-bold flex-shrink-0 ml-1 ${activeCat === 'all' ? 'text-amber-100' : 'text-gray-400'}`}>
                {allMenuItems.filter(i => i.is_available).length}
              </span>
            </button>
            {foodCats.length > 0 && renderSectionHeader('🍽️ Food', 'text-emerald-600 bg-emerald-50/60', foodCats.reduce((s, c) => s + catCount(c), 0))}
            {foodCats.map(renderCatButton)}
            {barCats.length > 0 && renderSectionHeader('🥃 Bar', 'text-amber-600 bg-amber-50/60', barCats.reduce((s, c) => s + catCount(c), 0))}
            {barCats.map(renderCatButton)}
          </>
        )}
      </div>

      {/* CENTER — search + menu */}
      <div className="flex-1 flex flex-col overflow-hidden min-w-0">
      {/* Search bar */}
      <div className="p-1.5 bg-white border-b border-gray-200">
        <div className="flex items-center gap-1.5">
        <div className="relative flex-1">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            ref={searchInputRef}
            className="w-full pl-10 pr-10 py-1.5 text-sm font-medium bg-gray-50 border border-gray-200 rounded-lg focus:border-amber-500 outline-none"
            placeholder={searchPlaceholder}
            value={search}
            onChange={e => onSearchChange(e.target.value)}
            onFocus={() => setSearchFocused(true)}
            // Focus sliding into a row's qty box keeps the dropdown open —
            // blurring the search input for the box must not unmount the box.
            onBlur={(e) => { if (e.relatedTarget?.dataset?.qtyIdx !== undefined) return; setSearchFocused(false) }}
            style={{ height: '34px', fontSize: '14px' }}
          />
          {search && (
            <button onClick={() => onSearchChange('')} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600">
              <Trash2 className="w-4 h-4" />
            </button>
          )}
          {/* The dropdown IS the search surface while the input is focused —
              every match, click/Enter adds qty 1, no results list underneath
              (it renders only when the dropdown is hidden). data-menu-grid on
              the container keeps arrow-nav math + scrollIntoView working.
              mousedown is prevented so a row click keeps input focus. */}
          {ddVisible && (
            <div
              data-menu-grid
              className="absolute left-0 right-0 top-full mt-1 z-30 bg-white border border-gray-200 rounded-lg shadow-xl overflow-y-auto divide-y divide-gray-50"
              style={{ maxHeight: 'min(336px, calc(100vh - 140px))' }}
            >
              {(searchRows || searchGroups || displayedItems.map(item => ({ key: `item-${item.id}`, label: item.name, items: [item] }))).map((g, idx) => {
                const multi = g.items.length > 1
                const item = g.items[0]
                const inOrderQty = g.isSizeRow ? (localCart.find(i => i.menu_item_id === g.item.id)?.quantity || 0) : g.items.reduce((n, it) => n + (localCart.find(i => i.menu_item_id === it.id)?.quantity || 0), 0)
                const noPrice = !item.price || Number(item.price) <= 0
                const groupNoPrice = g.items.every(i => !i.price || Number(i.price) <= 0)
                const disabled = g.isSizeRow ? noPrice : (multi ? groupNoPrice : noPrice)
                const armed = highlightedIdx < 0 ? idx === 0 : idx === highlightedIdx
                const sizeLadder = [...new Set(g.items.map(i => Number(i.peg_size_ml || i.bottle_size_ml)).filter(Boolean))].sort((a, b) => a - b)
                const priced = g.items.map(i => Number(i.price)).filter(p => p > 0)
                const priceMin = priced.length ? Math.min(...priced) : 0
                const priceMax = priced.length ? Math.max(...priced) : 0
                const isExpanded = multi && expandedGroup === g.key
                // Expanded size child — slim amber row nested under the brand.
                if (g.isSizeRow) return (
                  <button
                    key={g.key}
                    type="button"
                    data-item-idx={idx}
                    disabled={disabled}
                    onMouseDown={e => e.preventDefault()}
                    onClick={() => { if (!disabled) onAddToCart(g.item) }}
                    className={`w-full flex items-center gap-2.5 pl-8 pr-3 py-1 text-left bg-amber-50/60 ${disabled ? 'opacity-50 cursor-not-allowed' : 'hover:bg-amber-100'} ${armed ? INSET_BAND : ''}`}
                  >
                    <span className="flex-1 min-w-0">
                      <span className="text-[12px] font-bold text-amber-900 truncate">
                        {item.peg_size_ml ? `${item.peg_size_ml}ml` : 'Bottle'}
                      </span>
                    </span>
                    {inOrderQty > 0 && <span className="w-5 h-5 bg-red-500 rounded-full flex items-center justify-center text-[11px] font-bold text-white flex-shrink-0">{inOrderQty}</span>}
                    <span className={`text-[13px] font-extrabold flex-shrink-0 ${disabled ? 'text-gray-400' : 'text-amber-600'}`}>
                      {fmtPrice(item.price, currency)}
                    </span>
                    {!noPrice && (
                      <input
                        type="text"
                        inputMode="numeric"
                        data-qty-idx={idx}
                        defaultValue="1"
                        title="Qty — type a number, Enter adds that many"
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => e.stopPropagation()}
                        onContextMenu={(e) => e.stopPropagation()}
                        onChange={(e) => { e.currentTarget.value = e.currentTarget.value.replace(/\D/g, '').slice(0, 3) }}
                        onBlur={(e) => { if (e.relatedTarget !== searchInputRef?.current) setSearchFocused(false) }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault(); e.stopPropagation()
                            const q = Math.max(1, Math.round(Number(e.currentTarget.value) || 1))
                            onAddToCart(g.item, q)
                          } else if (e.key === 'Escape') {
                            e.stopPropagation(); searchInputRef?.current?.focus()
                          }
                        }}
                        className="w-9 text-center text-[12px] font-bold text-gray-800 bg-gray-50 border border-gray-300 rounded-md py-0.5 flex-shrink-0 focus:border-amber-500 focus:bg-white outline-none"
                      />
                    )}
                  </button>
                )
                return (
                  <button
                    key={g.key}
                    type="button"
                    data-item-idx={idx}
                    disabled={disabled}
                    onMouseDown={e => e.preventDefault()}
                    onClick={() => {
                      if (disabled) return
                      // Multi-size brand → inline expand or variation popup
                      // (cashier's pick-style); single → direct add.
                      if (multi) {
                        if (sizePickStyle === 'inline') { onToggleExpand?.(g.key); return }
                        onOpenVariation?.({ brandName: g.label, items: g.items, bottles: g.bottles }); return
                      }
                      onAddToCart(item)
                    }}
                    onContextMenu={(e) => { e.preventDefault(); multi ? onBrandRightClick?.(g, null, e.clientX, e.clientY) : onItemRightClick?.(item, e.clientX, e.clientY) }}
                    className={`w-full flex items-center gap-2.5 px-3 py-1.5 text-left ${disabled ? 'opacity-50 cursor-not-allowed' : 'hover:bg-amber-50'} ${armed ? INSET_BAND : ''} ${isExpanded ? 'bg-amber-50' : ''}`}
                  >
                    <span className="text-base leading-none flex-shrink-0">{item.category_icon || '🍽️'}</span>
                    <span className="flex-1 min-w-0">
                      <span className="block text-[12.5px] font-bold text-gray-900 truncate">
                        <Hi text={multi ? g.label : item.name} />
                        {!multi && item.peg_size_ml && !String(item.name).toLowerCase().includes(`${item.peg_size_ml}ml`) && <span className="ml-1 text-[9.5px] font-semibold text-gray-500">{item.peg_size_ml}ml</span>}
                        {multi && sizeLadder.length > 0 && <span className="ml-1 text-[9.5px] font-semibold text-gray-500">{sizeLadder.join('/')}</span>}
                      </span>
                      <span className="block text-[9.5px] text-gray-500 truncate">
                        {item.short_code && <span className="font-bold text-gray-600 mr-1.5">{item.short_code}</span>}
                        {multi ? `${item.category_name} · ${g.items.length} sizes` : item.category_name}
                      </span>
                    </span>
                    {inOrderQty > 0 && <span className="w-5 h-5 bg-red-500 rounded-full flex items-center justify-center text-[11px] font-bold text-white flex-shrink-0">{inOrderQty}</span>}
                    <span className={`text-[13px] font-extrabold flex-shrink-0 ${disabled ? 'text-gray-400' : 'text-amber-600'}`}>
                      {multi && priceMax > priceMin ? `${fmtPrice(priceMin, currency)}–${fmtPrice(priceMax, currency)}` : fmtPrice(multi ? priceMin : item.price, currency)}
                    </span>
                    {multi
                      ? !disabled && <span className={`text-[10px] font-extrabold border rounded px-1.5 py-0.5 flex-shrink-0 ${isExpanded ? 'text-amber-700 bg-amber-100 border-amber-300' : 'text-purple-700 bg-purple-50 border-purple-200'}`}>{isExpanded ? '▴ SIZES' : '▾ SIZES'}</span>
                      : !noPrice && (
                      <input
                        type="text"
                        inputMode="numeric"
                        data-qty-idx={idx}
                        defaultValue="1"
                        title="Qty — type a number, Enter adds that many"
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => e.stopPropagation()}
                        onContextMenu={(e) => e.stopPropagation()}
                        onChange={(e) => { e.currentTarget.value = e.currentTarget.value.replace(/\D/g, '').slice(0, 3) }}
                        // Leaving the box anywhere but back to the search input
                        // collapses the dropdown — mirrors the search blur rule.
                        onBlur={(e) => { if (e.relatedTarget !== searchInputRef?.current) setSearchFocused(false) }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault(); e.stopPropagation()
                            const q = Math.max(1, Math.round(Number(e.currentTarget.value) || 1))
                            onAddToCart(item, q)
                          } else if (e.key === 'Escape') {
                            e.stopPropagation(); searchInputRef?.current?.focus()
                          }
                        }}
                        className="w-9 text-center text-[12px] font-bold text-gray-800 bg-gray-50 border border-gray-300 rounded-md py-0.5 flex-shrink-0 focus:border-amber-500 focus:bg-white outline-none"
                      />
                    )}
                  </button>
                )
              })}
              <div className="sticky bottom-0 px-3 py-1 text-[11px] font-semibold text-gray-400 text-center bg-gray-50 border-t border-gray-100">
                {(searchGroups || displayedItems).length} result{(searchGroups || displayedItems).length !== 1 ? 's' : ''} · Enter arms qty → Enter adds · ↑↓ pick · Esc list
              </div>
            </div>
          )}
        </div>
        {/* View options — suggestions dropdown on/off + results List/Grid.
            Everything stays available; the operator switches per machine. */}
        <div className="relative flex-shrink-0" ref={optsRef}>
          <button
            onClick={() => setOptsOpen(o => !o)}
            title="Search view options"
            className={`h-[34px] w-[34px] flex items-center justify-center rounded-lg border transition-colors ${optsOpen ? 'bg-amber-50 border-amber-400 text-amber-700' : 'bg-white border-gray-200 text-gray-500 hover:border-amber-400'}`}
          >
            <SlidersHorizontal className="w-4 h-4" />
          </button>
          {optsOpen && (
            <div className="absolute right-0 top-full mt-1 z-40 bg-white border border-gray-200 rounded-lg shadow-xl w-[215px] py-1.5">
              <div className="px-3 pb-1 text-[10px] font-extrabold uppercase tracking-[0.14em] text-gray-400">Search options</div>
              <button
                onClick={toggleDropdown}
                className="w-full flex items-center justify-between px-3 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-50"
              >
                Suggestions dropdown
                <span className={`w-7 h-4 rounded-full relative transition-colors flex-shrink-0 ${showDropdown ? 'bg-emerald-500' : 'bg-gray-300'}`}>
                  <span className={`absolute top-0.5 w-3 h-3 rounded-full bg-white transition-all ${showDropdown ? 'left-3.5' : 'left-0.5'}`} />
                </span>
              </button>
              <div className="px-3 pt-1 pb-1 text-[10px] font-extrabold uppercase tracking-[0.14em] text-gray-400">Results layout</div>
              <div className="flex gap-1 px-3 pb-1.5">
                {[['list', 'List'], ['grid', 'Grid']].map(([k, l]) => (
                  <button
                    key={k}
                    onClick={() => pickSearchLayout(k)}
                    className={`flex-1 py-1.5 rounded-md text-[11px] font-bold border transition-colors ${searchLayout === k ? 'bg-amber-500 text-white border-amber-500' : 'bg-white text-gray-500 border-gray-200 hover:border-amber-400'}`}
                  >{l}</button>
                ))}
              </div>
              <div className="px-3 pt-1 pb-1 text-[10px] font-extrabold uppercase tracking-[0.14em] text-gray-400">Size pick</div>
              <div className="flex gap-1 px-3 pb-1.5">
                {[['inline', 'Inline'], ['popup', 'Popup']].map(([k, l]) => (
                  <button
                    key={k}
                    onClick={() => onSizePickStyle?.(k)}
                    className={`flex-1 py-1.5 rounded-md text-[11px] font-bold border transition-colors ${sizePickStyle === k ? 'bg-amber-500 text-white border-amber-500' : 'bg-white text-gray-500 border-gray-200 hover:border-amber-400'}`}
                  >{l}</button>
                ))}
              </div>
            </div>
          )}
        </div>
        </div>
        {/* Barcode scanner indicator */}
        {scannerActive && (
          <div className="mt-1.5 flex items-center gap-2 bg-amber-50 border border-amber-200 rounded-lg px-3 py-1.5">
            <div className="w-2 h-2 bg-amber-500 rounded-full animate-pulse" />
            <span className="text-xs font-semibold text-amber-700">Barcode scanner active</span>
          </div>
        )}
      </div>

      {isLiquorCategoryActive && (
        <div className="px-3 py-2 bg-gradient-to-r from-amber-50 via-orange-50 to-rose-50 border-b border-gray-200">
          <div className="mb-1.5 text-[11px] font-black uppercase tracking-[0.18em] text-gray-500">
            Liquor families <span className="normal-case tracking-normal font-semibold text-gray-400">— {activeLiquorFamily === 'all' && brandGroups ? 'tap to jump · double-tap to show only that family' : 'pick a family'}</span>
          </div>
          <div onWheel={(e) => { e.currentTarget.scrollLeft += e.deltaY }} className="flex gap-2 overflow-x-auto pb-1" style={{ scrollBehavior: 'smooth', WebkitOverflowScrolling: 'touch' }}>
            <button
              onClick={() => onLiquorFamilyChange('all')}
              className={`px-3 py-1.5 rounded-full text-[11px] font-bold whitespace-nowrap border transition-all ${activeLiquorFamily === 'all' ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-600 border-gray-200'}`}
              style={{ minHeight: '28px' }}
            >
              All ({Object.values(liquorFamilyCounts).reduce((sum, count) => sum + count, 0)})
            </button>
            {LIQUOR_FAMILY_ORDER.map(family => {
              if (family !== 'Other' && !liquorFamilyCounts[family]) return null
              const meta = LIQUOR_FAMILY_META[family] || LIQUOR_FAMILY_META.Other
              return (
                <button
                  key={family}
                  onClick={() => {
                    // All view + board present → jump; otherwise filter.
                    if (activeLiquorFamily === 'all' && brandGroups && jumpToFamily(family)) return
                    onLiquorFamilyChange(family)
                  }}
                  onDoubleClick={() => onLiquorFamilyChange(family)}
                  title={activeLiquorFamily === 'all' ? `Jump to ${family} · double-click to show only ${family}` : family}
                  className={`px-3 py-1.5 rounded-full text-[11px] font-bold whitespace-nowrap border transition-all ${activeLiquorFamily === family ? 'bg-gray-900 text-white border-gray-900' : `${meta.chip}`}`}
                  style={{ minHeight: '28px' }}
                >
                  {family} ({liquorFamilyCounts[family] || 0})
                </button>
              )
            })}
          </div>
        </div>
      )}

      {/* Menu items grid */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto p-2">
        {categories.length === 0 ? (
          <EmptyState
            icon={Grid3X3}
            title="No menu categories found"
            description="Go to Settings to add categories first"
            action={() => navigate('/settings')}
            actionLabel="Go to Settings"
            actionIcon={Settings}
          />
        ) : displayedItems.length === 0 ? (
          search ? (
            <EmptyState
              icon={Search}
              title={`No items found for '${search}'`}
              description={isLiquorCategoryActive ? 'Try searching by brand, family, or item name' : 'Try searching by category name or item name'}
              action={() => onSearchChange('')}
              actionLabel="Clear search"
              actionIcon={Trash2}
            />
          ) : (
            <EmptyState
              icon={Grid3X3}
              title={`No items in ${categories.find(c => c.id === activeCat)?.name || [...FOOD_GROUP_DEFS, ...BAR_GROUP_DEFS].find(g => `grp:${g.key}` === activeCat)?.label || 'this category'} yet`}
              description="Go to Menu Items screen to add items"
              action={() => navigate('/menu')}
              actionLabel="Add Menu Items"
              actionIcon={Plus}
            />
          )
        ) : (
          search.trim() ? (
            ddVisible ? null : // dropdown owns the focused-search surface
            searchLayout === 'grid' ? (
            // Grid mode — same tiles as browse, filtered. Operator toggle.
            <div
              key={`search-grid-${activeCat}`}
              data-menu-grid
              className="menu-grid-fade"
              style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(104px, 1fr))', gap: '6px' }}
            >
              {flatItems.map((item, idx) => itemTile(item, idx))}
            </div>
            ) : (
            // Search results → compact list (name + price rows). Faster to
            // scan/tap than tiles. Reuses displayedItems; single column keeps
            // arrow-nav working (getMenuColumnCount returns 1).
            <div
              key={`search-list-${activeCat}`}
              data-menu-grid
              className="menu-grid-fade"
              style={{ display: 'grid', gridTemplateColumns: '1fr', gap: '6px' }}
            >
              {(searchRows || searchGroups || displayedItems.map(item => ({ key: `item-${item.id}`, label: item.name, items: [item] }))).map((g, idx) => {
                const multi = g.items.length > 1
                const item = g.items[0]
                // Any variant already on the bill shows as a summed badge on
                // the brand row; single rows keep the per-item badge.
                const inOrderQty = g.isSizeRow ? (localCart.find(i => i.menu_item_id === g.item.id)?.quantity || 0) : g.items.reduce((n, it) => n + (localCart.find(i => i.menu_item_id === it.id)?.quantity || 0), 0)
                const inOrder = inOrderQty > 0
                const noPrice = !item.price || Number(item.price) <= 0
                // A multi-size row is dead only when EVERY size lacks a price.
                const groupNoPrice = g.items.every(i => !i.price || Number(i.price) <= 0)
                const noStock = g.isSizeRow ? preparableMap[g.item.id] === 0 : (!multi && preparableMap[item.id] === 0)
                // noPrice = hard block. noStock = warning only — sale allowed.
                const disabled = g.isSizeRow ? noPrice : (multi ? groupNoPrice : noPrice)
                const highlighted = highlightedIdx < 0 ? (searchFocused && idx === 0) : idx === highlightedIdx
                const sizeLadder = [...new Set(g.items.map(i => Number(i.peg_size_ml || i.bottle_size_ml)).filter(Boolean))].sort((a, b) => a - b)
                const priced = g.items.map(i => Number(i.price)).filter(p => p > 0)
                const priceMin = priced.length ? Math.min(...priced) : 0
                const priceMax = priced.length ? Math.max(...priced) : 0
                const isExpanded = multi && expandedGroup === g.key
                // Expanded size child — slim amber row nested under the brand.
                if (g.isSizeRow) return (
                  <div
                    key={g.key}
                    data-item-idx={idx}
                    onClick={() => {
                      if (disabled) return
                      const box = document.querySelector(`input[data-qty-idx="${idx}"]`)
                      if (box) { box.focus(); box.select() } else onAddToCart(g.item)
                    }}
                    className={`flex items-center gap-3 bg-amber-50/60 border-l-4 border-l-amber-300 border border-amber-100 rounded-lg ml-6 px-3 py-1.5 text-left transition-all ${
                      disabled
                        ? 'opacity-50 cursor-not-allowed'
                        : `cursor-pointer hover:bg-amber-100 ${noStock ? 'opacity-60' : ''}`
                    } ${highlighted ? TILE_BAND : ''}`}
                  >
                    <div className="flex-1 min-w-0">
                      <div className="text-[13px] font-bold text-amber-900 truncate">
                        {item.peg_size_ml ? `${item.peg_size_ml}ml` : 'Bottle'}
                      </div>
                    </div>
                    {disabled && (
                      <span className="text-[10px] font-extrabold text-gray-500 bg-gray-100 rounded px-1.5 py-0.5 flex-shrink-0">NO PRICE</span>
                    )}
                    {noStock && !noPrice && (
                      <span className="text-[10px] font-extrabold text-red-600 bg-red-50 rounded px-1.5 py-0.5 flex-shrink-0">NO STOCK</span>
                    )}
                    <div className={`text-[14px] font-extrabold flex-shrink-0 ${disabled ? 'text-gray-400' : 'text-amber-600'}`}>
                      {fmtPrice(item.price, currency)}
                    </div>
                    {!noPrice && (
                      <input
                        type="text"
                        inputMode="numeric"
                        data-qty-idx={idx}
                        defaultValue="1"
                        title="Qty — type a number, Enter adds that many"
                        onClick={(e) => e.stopPropagation()}
                        onContextMenu={(e) => e.stopPropagation()}
                        onChange={(e) => { e.currentTarget.value = e.currentTarget.value.replace(/\D/g, '').slice(0, 3) }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault(); e.stopPropagation()
                            const q = Math.max(1, Math.round(Number(e.currentTarget.value) || 1))
                            onAddToCart(g.item, q)
                          } else if (e.key === 'Escape') {
                            e.stopPropagation(); searchInputRef?.current?.focus()
                          }
                        }}
                        className="w-10 text-center text-[12px] font-bold text-gray-800 bg-gray-50 border border-gray-300 rounded-md py-0.5 flex-shrink-0 focus:border-amber-500 focus:bg-white outline-none"
                      />
                    )}
                    {inOrder && (
                      <span className="w-5 h-5 bg-red-500 rounded-full flex items-center justify-center text-[11px] font-bold text-white flex-shrink-0">
                        {inOrderQty}
                      </span>
                    )}
                    {!noPrice && <Plus className="w-4 h-4 text-gray-400 flex-shrink-0" />}
                  </div>
                )
                return (
                  <div
                    key={g.key}
                    data-item-idx={idx}
                    onClick={() => {
                      if (disabled) return
                      // Multi-size brand → inline expand or the variation
                      // popup, per the cashier's size-pick style.
                      if (multi) {
                        if (sizePickStyle === 'inline') { onToggleExpand?.(g.key); return }
                        onOpenVariation?.({ brandName: g.label, items: g.items, bottles: g.bottles }); return
                      }
                      // Click = arm qty first, never instant-add — Enter in the
                      // box commits. Rows without a qty box (no price) fall back.
                      const box = document.querySelector(`input[data-qty-idx="${idx}"]`)
                      if (box) { box.focus(); box.select() } else onAddToCart(item)
                    }}
                    onContextMenu={(e) => { e.preventDefault(); multi ? onBrandRightClick?.(g, null, e.clientX, e.clientY) : onItemRightClick?.(item, e.clientX, e.clientY) }}
                    className={`flex items-center gap-3 bg-white border rounded-lg px-3 py-2 text-left transition-all ${
                      disabled
                        ? 'opacity-50 cursor-not-allowed border-gray-200'
                        : `cursor-pointer hover:bg-amber-50 hover:border-amber-300 ${inOrder ? 'border-l-4 border-l-emerald-500 border-gray-200' : item.is_liquor ? 'border-l-4 border-l-purple-300 border-gray-200' : 'border-gray-200'} ${noStock ? 'opacity-60' : ''}`
                    } ${highlighted ? TILE_BAND : ''}`}
                  >
                    <div className="text-lg leading-none flex-shrink-0">{item.category_icon || '🍽️'}</div>
                    <div className="flex-1 min-w-0">
                      <div className="text-[13px] font-bold text-gray-900 truncate">
                        {multi ? g.label : item.name}
                        {!multi && item.peg_size_ml && !String(item.name).toLowerCase().includes(`${item.peg_size_ml}ml`) && <span className="ml-1.5 text-[11px] font-semibold text-gray-500">{item.peg_size_ml}ml</span>}
                        {multi && sizeLadder.length > 0 && <span className="ml-1.5 text-[11px] font-semibold text-gray-500">{sizeLadder.join('/')}</span>}
                      </div>
                      <div className="text-[11px] text-gray-500 truncate">{multi ? `${item.category_name} · ${g.items.length} sizes` : item.category_name}</div>
                    </div>
                    {disabled && (
                      <span className="text-[10px] font-extrabold text-gray-500 bg-gray-100 rounded px-1.5 py-0.5 flex-shrink-0">NO PRICE</span>
                    )}
                    {noStock && !noPrice && (
                      <span className="text-[10px] font-extrabold text-red-600 bg-red-50 rounded px-1.5 py-0.5 flex-shrink-0">NO STOCK</span>
                    )}
                    <div className={`text-[14px] font-extrabold flex-shrink-0 ${disabled ? 'text-gray-400' : 'text-amber-600'}`}>
                      {multi && priceMax > priceMin ? `${fmtPrice(priceMin, currency)}–${fmtPrice(priceMax, currency)}` : fmtPrice(multi ? priceMin : item.price, currency)}
                    </div>
                    {!multi && !noPrice && (
                      <input
                        type="text"
                        inputMode="numeric"
                        data-qty-idx={idx}
                        defaultValue="1"
                        title="Qty — type a number, Enter adds that many"
                        onClick={(e) => e.stopPropagation()}
                        onContextMenu={(e) => e.stopPropagation()}
                        onChange={(e) => { e.currentTarget.value = e.currentTarget.value.replace(/\D/g, '').slice(0, 3) }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault(); e.stopPropagation()
                            const q = Math.max(1, Math.round(Number(e.currentTarget.value) || 1))
                            onAddToCart(item, q)
                          } else if (e.key === 'Escape') {
                            e.stopPropagation(); searchInputRef?.current?.focus()
                          }
                        }}
                        className="w-10 text-center text-[12px] font-bold text-gray-800 bg-gray-50 border border-gray-300 rounded-md py-0.5 flex-shrink-0 focus:border-amber-500 focus:bg-white outline-none"
                      />
                    )}
                    {inOrder && (
                      <span className="w-5 h-5 bg-red-500 rounded-full flex items-center justify-center text-[11px] font-bold text-white flex-shrink-0">
                        {inOrderQty}
                      </span>
                    )}
                    {multi
                      ? !disabled && <span className={`text-[10px] font-extrabold border rounded px-1.5 py-0.5 flex-shrink-0 ${isExpanded ? 'text-amber-700 bg-amber-100 border-amber-300' : 'text-purple-700 bg-purple-50 border-purple-200'}`}>{isExpanded ? '▴ SIZES' : '▾ SIZES'}</span>
                      : !noPrice && <Plus className="w-4 h-4 text-gray-400 flex-shrink-0" />}
                  </div>
                )
              })}
            </div>
            )
          ) : brandGroups ? (
            // Liquor browse — two layouts, operator picks via the toggle.
            boardLayout ? (
            // PRICE BOARD. One row per brand inside a family
            // section; the section header carries the size columns (pegs
            // small→big, then bottles small→big) so chips print price only.
            // Position encodes size: a brand lacking a size leaves the slot
            // empty, so "60 ml is always the 2nd column" holds on every row.
            // Chip tap adds; brand name opens the variation modal.
            <div
              key={`board-${activeCat}`}
              className="menu-grid-fade"
              style={{ display: 'grid', gridTemplateColumns: '1fr', gap: '10px' }}
            >
              {/* Board toolbar — sticky above the section bands */}
              <div className="sticky -top-2 z-20 -mx-2 -mt-2 px-3 pt-2 pb-1.5 bg-gray-50/95 backdrop-blur flex items-center justify-between">
                <div className="text-[11px] font-bold text-slate-400 uppercase tracking-[0.14em]">
                  Price board <span className="normal-case tracking-normal font-semibold text-slate-400/80">— tap a price to add · tap the name for stock &amp; details</span>
                </div>
                <div className="flex items-center gap-2">
                  {layoutToggle}
                  <button
                    onClick={toggleBottles}
                    className={`flex items-center gap-1.5 pl-1.5 pr-2 h-[24px] rounded-full text-[11px] font-black uppercase tracking-wider border transition-colors ${
                      showBottles ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-500 border-slate-300 hover:border-slate-400'
                    }`}
                    title={showBottles ? 'Hide full-bottle columns' : 'Show full-bottle columns'}
                  >
                    <Wine className="w-3 h-3" /> Bottles
                    <span className={`w-6 h-3.5 rounded-full relative transition-colors ${showBottles ? 'bg-emerald-500' : 'bg-slate-300'}`}>
                      <span className={`absolute top-0.5 w-2.5 h-2.5 rounded-full bg-white transition-all ${showBottles ? 'left-3' : 'left-0.5'}`} />
                    </span>
                  </button>
                </div>
              </div>
              {(() => {
                // Variant micro-badge (Mild/Strong, Sealed/Pack/Parcel) —
                // same-size SKUs share a slot and differ only by this tag.
                const variantOf = (item) => {
                  const n = `${item.name || ''} ${item.bottle_name || ''}`.toLowerCase()
                  return /\bsealed?\b/.test(n) ? 'S'
                    : /\bpk\b/.test(n) ? 'PK'
                    : /\bparcel\b/.test(n) ? 'P'
                    : /\b(strong|magnum)\b/.test(n) ? 'ST'
                    : /\bmild\b/.test(n) ? 'M' : ''
                }
                // Column kind by SIZE, the way the bar thinks: ≤180 ml is a
                // pour (30/60/90/quarter), anything bigger is a bottle (375
                // half, 750 full, beer 330/500/650). Some DBs store bottle
                // SKUs with peg_size_ml = bottle size, so the flag is unreliable.
                const colOf = (item) => {
                  const ml = Number(item.peg_size_ml) || Number(item.bottle_size_ml) || 0
                  if (!ml) return null // no size anywhere — orphan row, no column
                  const kind = ml <= 180 ? 'peg' : 'btl'
                  return { key: `${kind}${ml}`, kind, ml }
                }
                const VARIANT_CLS = {
                  ST: 'bg-orange-500 text-white', M: 'bg-teal-500 text-white',
                  PK: 'bg-violet-500 text-white', P: 'bg-stone-500 text-white', S: 'bg-slate-500 text-white',
                }
                const priceLabel = (p) => {
                  const n = Number(p)
                  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, '')
                }

                // Sections = one per family (Map, not contiguous runs — groups
                // arrive popularity-sorted so same-family rows can interleave).
                // Sections keep the fixed family order; rows inside stay ranked.
                const secMap = new Map()
                brandGroups.forEach((g, idx) => {
                  const f = g.family || 'Other'
                  if (!secMap.has(f)) secMap.set(f, { family: f, rows: [] })
                  secMap.get(f).rows.push({ g, idx })
                })
                const famIdx = (f) => { const i = LIQUOR_FAMILY_ORDER.indexOf(f); return i < 0 ? 999 : i }
                const sections = [...secMap.values()].sort((a, b) => famIdx(a.family) - famIdx(b.family))

                return sections.map((sec, si) => {
                  const meta = LIQUOR_FAMILY_META[sec.family] || LIQUOR_FAMILY_META.Other
                  const B = meta.board
                  // Column set for this family: union of sizes across its brands.
                  const colMap = new Map()
                  sec.rows.forEach(({ g }) => g.items.forEach(i => { const c = colOf(i); if (c && !colMap.has(c.key)) colMap.set(c.key, c) }))
                  let cols = [...colMap.values()].sort((a, b) =>
                    (a.kind === b.kind ? 0 : a.kind === 'peg' ? -1 : 1) || (a.ml - b.ml)
                  )
                  const hasPegs = cols.some(c => c.kind === 'peg')
                  // Bottles toggle hides bottle columns — unless the family is
                  // bottles-only (beer), which would otherwise vanish.
                  if (!showBottles && hasPegs) cols = cols.filter(c => c.kind === 'peg')
                  const firstBtl = cols.findIndex(c => c.kind === 'btl')
                  // Ladder index per column: pegs small→big = light→dark.
                  // Bottles-only families use the ladder on their bottles.
                  const ladderIdx = new Map()
                  cols.filter(c => hasPegs ? c.kind === 'peg' : true).forEach((c, i) => ladderIdx.set(c.key, Math.min(i, B.ladder.length - 1)))
                  const lanes = lanesFor(cols.length)
                  const template = `minmax(${BOARD_NAME_MIN}px, 2.2fr) repeat(${cols.length}, minmax(${BOARD_CHIP_MIN}px, 1fr))`
                  const laneCols = `repeat(${lanes}, minmax(0, 1fr))`
                  // Badge = brand initial on EVERY row — rows are popularity-sorted so
                  // the old first-of-letter A-Z index fired almost every row and was noise.

                  const headerLane = (first) => (
                    <div style={{ display: 'grid', gridTemplateColumns: template, columnGap: '4px', alignItems: 'end', padding: '0 10px' }}>
                      <div className="flex items-center gap-2 min-w-0">
                        {first ? (
                          <>
                            <span className="text-[12px] font-black uppercase tracking-[0.16em] text-white truncate">{sec.family}</span>
                            <span className="text-[11px] font-bold text-white/70 bg-white/15 rounded px-1">{sec.rows.length}</span>
                          </>
                        ) : null}
                      </div>
                      {cols.map((c, ci) => (
                        <div key={c.key} className={`text-center leading-none ${ci === firstBtl && firstBtl > 0 ? 'border-l border-white/30' : ci > 0 ? 'border-l border-white/15' : ''}`}>
                          <div className="text-[13px] font-black text-white tabular-nums">{c.ml || 'BTL'}</div>
                          <div className="text-[9px] font-bold uppercase tracking-wider text-white/60 mt-0.5">{c.kind === 'peg' ? 'ml' : 'btl'}</div>
                        </div>
                      ))}
                    </div>
                  )

                  return (
                    <section key={sec.family} data-board-family={sec.family} className="rounded-xl bg-white shadow-sm ring-1 ring-slate-200 overflow-visible">
                      {/* Sticky family band — repeats the size columns per lane */}
                      <div
                        className={`sticky z-10 ${B.header} text-white rounded-t-xl shadow-md`}
                        style={{ top: '30px', display: 'grid', gridTemplateColumns: laneCols, columnGap: '16px', padding: '7px 0 6px 0' }}
                      >
                        {Array.from({ length: lanes }, (_, li) => <React.Fragment key={li}>{headerLane(li === 0)}</React.Fragment>)}
                      </div>

                      {/* Rows — row-major across lanes so arrow-nav (+lanes) walks visually */}
                      <div
                        {...(si === 0 ? { 'data-menu-grid': true } : {})}
                        style={{ display: 'grid', gridTemplateColumns: laneCols, columnGap: '16px', padding: '2px 0' }}
                      >
                        {sec.rows.map(({ g, idx }, ri) => {
                          const highlighted = idx === highlightedIdx
                          const brandQty = g.items.reduce((s, i) => s + (localCart.find(c => c.menu_item_id === i.id)?.quantity || 0), 0)
                          // slot → chips (dedupe same size+variant; prefer priced / in-stock)
                          const slots = new Map()
                          g.items.forEach(item => {
                            const c = colOf(item)
                            if (!c) return
                            const k = c.key + '|' + variantOf(item)
                            const prev = slots.get(k)
                            const better = !prev
                              || (Number(prev.price) <= 0 && Number(item.price) > 0)
                              || (preparableMap[prev.id] === 0 && preparableMap[item.id] !== 0)
                            if (better) slots.set(k, item)
                          })
                          const chipsIn = (col) => [...slots.entries()]
                            .filter(([k]) => k.startsWith(col.key + '|'))
                            .map(([, item]) => item)
                            .sort((a, b) => variantOf(a).localeCompare(variantOf(b)))

                          const chip = (item, col) => {
                            const noPrice = !item.price || Number(item.price) <= 0
                            const out = preparableMap[item.id] === 0
                            const qty = localCart.find(c => c.menu_item_id === item.id)?.quantity || 0
                            const v = variantOf(item)
                            const isBottle = col.kind === 'btl' && hasPegs
                            const base = isBottle ? B.bottle : `${B.ladder[ladderIdx.get(col.key) ?? 0]} ${B.hover}`
                            const skin = noPrice
                              ? 'border-dashed border-slate-200 text-slate-300 cursor-not-allowed bg-white'
                              : qty > 0
                                ? 'bg-emerald-600 border-emerald-700 text-white hover:bg-emerald-700 shadow-sm'
                                : out
                                  ? `${base} opacity-50 saturate-50`
                                  : `${base} active:scale-95`
                            return (
                              <button
                                key={item.id}
                                onClick={(e) => { e.stopPropagation(); if (!noPrice) onAddToCart(item) }}
                                disabled={noPrice}
                                title={`${item.name} — ${noPrice ? 'no price set' : fmtPrice(item.price, currency)}${out ? ' · 0 stock (sale still allowed)' : ''}`}
                                className={`relative flex-1 min-w-0 h-[34px] rounded-md border-2 px-1 text-center leading-none transition-all ${skin} ${pulsedItem === item.id ? 'btn-pulse-active' : ''}`}
                              >
                                {qty > 0 && (
                                  <span className="absolute -top-2 -right-1.5 min-w-[16px] h-[16px] px-1 rounded-full bg-white text-emerald-700 border-2 border-emerald-600 text-[10px] font-black flex items-center justify-center shadow-sm">{qty}</span>
                                )}
                                {v && (
                                  <span className={`absolute -top-1.5 -left-1 px-1 h-[13px] rounded text-[9px] font-black leading-[13px] ${qty > 0 ? 'bg-white text-emerald-700' : VARIANT_CLS[v]}`}>{v}</span>
                                )}
                                <span className="text-[13.5px] font-extrabold tabular-nums">
                                  {noPrice ? '—' : priceLabel(item.price)}
                                </span>
                              </button>
                            )
                          }

                          const visualRow = Math.floor(ri / lanes)
                          const lastRow = visualRow === Math.floor((sec.rows.length - 1) / lanes)
                          return (
                            <div
                              key={g.key}
                              data-item-idx={idx}
                              onContextMenu={(e) => {
                                e.preventDefault()
                                onBrandRightClick?.(g, g.items.length === 1 ? g.items[0] : null, e.clientX, e.clientY)
                              }}
                              className={`items-center transition-colors ${visualRow % 2 ? 'bg-slate-50/80' : 'bg-white'} ${
                                highlighted ? INSET_BAND : B.rowHover
                              } ${brandQty > 0 ? 'shadow-[inset_3px_0_0_0_#059669]' : ''} ${lastRow ? 'rounded-b-xl' : ''}`}
                              style={{ display: 'grid', gridTemplateColumns: template, columnGap: '4px', padding: '4px 10px', minHeight: '42px', borderBottom: lastRow ? 'none' : '1px solid #f1f5f9' }}
                            >
                              {/* Brand header is inert — click does nothing. Edit lives on the
                                  right-click menu; pick mode lives on the +n badge and Enter. */}
                              <div className="relative flex items-center gap-1.5 text-left min-w-0 pr-1 select-none" title={g.label}>
                                {hotBrandKeys?.has(g.key) && (
                                  <span className="absolute -top-1.5 right-0 z-10 text-[8px] font-black tracking-wider text-amber-700 bg-amber-100 border border-amber-300 rounded px-1 py-px leading-none">HOT</span>
                                )}
                                {brandQty > 0 && (
                                  <span className="flex-shrink-0 text-[10px] font-black text-emerald-700 bg-emerald-100 border border-emerald-300 rounded px-1 py-px leading-none">×{brandQty}</span>
                                )}
                                <span className="min-w-0 block text-[14px] font-extrabold text-slate-900 leading-tight line-clamp-2">{g.label}</span>
                              </div>
                              {cols.map((c, ci) => {
                                const list = chipsIn(c)
                                return (
                                  <div key={c.key} className={`flex gap-1 min-w-0 ${ci === firstBtl && firstBtl > 0 ? 'border-l border-slate-300 pl-1' : 'border-l border-slate-100 pl-1'}`}>
                                    {!list.length ? (
                                      <div className="flex-1 h-[34px] flex items-center justify-center text-slate-200">·</div>
                                    ) : (
                                      <div className="relative flex-1 min-w-0 flex">
                                        {chip(list[0], c)}
                                        {/* Extra same-size variants (sealed/pack) hide behind a
                                            +n badge so one slot never squeezes two chips. */}
                                        {list.length > 1 && (
                                          <button
                                            onClick={(e) => { e.stopPropagation(); onOpenVariation?.({ brandName: g.label, items: g.items, bottles: g.bottles }) }}
                                            title={`${list.length - 1} more variant(s) — tap for all`}
                                            className="absolute -bottom-1 -right-1 min-w-[15px] h-[15px] px-0.5 rounded-full bg-slate-700 text-white text-[9px] font-black flex items-center justify-center shadow"
                                          >+{list.length - 1}</button>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                )
                              })}
                            </div>
                          )
                        })}
                      </div>
                    </section>
                  )
                })
              })()}

              {/* Flat tail — non-liquor items (All view) continue after the
                  board so arrow-nav indexes stay continuous. */}
              {flatItems.length > 0 && (
                <div className="flex items-center gap-2 pt-1">
                  <span className="text-[11px] font-extrabold uppercase tracking-[0.15em] text-emerald-600">🍽️ Food & others</span>
                  <div className="flex-1 border-t border-emerald-100" />
                </div>
              )}
              {flatItems.length > 0 && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(104px, 1fr))', gap: '6px' }}>
                  {flatItems.map((item, fi) => itemTile(item, brandGroups.length + fi))}
                </div>
              )}
            </div>
            ) : (
            // BRAND TILES — one card per brand carrying its full sellable
            // ladder (peg chips + bottle chips). Ported from prince-bar.
            <div
              key={`brands-${activeCat}`}
              className="menu-grid-fade"
              style={{ display: 'grid', gridTemplateColumns: '1fr', gap: '10px' }}
            >
              {/* Slim toolbar — mirrors the board's; layout switch lives here */}
              <div className="sticky -top-2 z-20 -mx-2 -mt-2 px-3 pt-2 pb-1.5 bg-gray-50/95 backdrop-blur flex items-center justify-between">
                <div className="text-[11px] font-bold text-slate-400 uppercase tracking-[0.14em]">
                  Brand tiles <span className="normal-case tracking-normal font-semibold text-slate-400/80">— tap a size to add · tap the name for stock &amp; details</span>
                </div>
                {layoutToggle}
              </div>
              <div
                data-menu-grid
                style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))', gap: '8px', gridAutoRows: 'min-content' }}
              >
              {brandGroups.map((g, idx) => {
                const highlighted = idx === highlightedIdx
                // Single-sellable brands skip the card chrome — a lone chip
                // inside a bordered tile is wasted space. itemTile is the
                // same renderer the flat tail uses.
                if (g.items.length === 1) return itemTile(g.items[0], idx)
                // Chip label split into variant prefix + size. Mild/Strong,
                // Sealed/Pack/Parcel SKUs fold to the same size on one tile.
                const chipParts = (item) => {
                  const n = `${item.name || ''} ${item.bottle_name || ''}`.toLowerCase()
                  const pre = /\bseal(?:ed)?\b/.test(n) ? 'S'
                    : /\bpk\b/.test(n) ? 'PK'
                    : /\bparcel\b/.test(n) ? 'P'
                    : /\b(strong|magnum)\b/.test(n) ? 'ST'
                    : /\bmild\b/.test(n) ? 'M' : ''
                  const ml = item.peg_size_ml
                    || (item.bottle_size_ml && !item.peg_size_ml ? item.bottle_size_ml : null)
                    || null
                  return { pre, ml: ml ? String(ml) : 'BTL' }
                }
                const chipKey = (item) => { const c = chipParts(item); return c.pre + c.ml }
                // One chip per sellable row; same-label dupes collapse —
                // prefer a priced/in-stock source.
                const makeChips = (list) => {
                  const seen = new Map()
                  for (const item of list) {
                    const lbl = chipKey(item)
                    const prev = seen.get(lbl)
                    const better = !prev
                      || (Number(prev.price) <= 0 && Number(item.price) > 0)
                      || (preparableMap[prev.id] === 0 && preparableMap[item.id] !== 0)
                    if (better) seen.set(lbl, item)
                  }
                  return [...seen.values()]
                }
                const pegChips = makeChips(
                  g.items.filter(i => i.peg_size_ml)
                    .sort((a, b) => chipKey(a).localeCompare(chipKey(b)) || (a.peg_size_ml - b.peg_size_ml))
                )
                const bottleChips = makeChips(
                  g.items.filter(i => !i.peg_size_ml)
                    .sort((a, b) => (a.bottle_size_ml || 9999) - (b.bottle_size_ml || 9999))
                )
                const allOut = g.items.every(i => preparableMap[i.id] === 0)
                const PRE_STYLE = {
                  ST: 'text-orange-600', M: 'text-teal-600',
                  PK: 'text-violet-600', P: 'text-stone-500', S: 'text-gray-500',
                }
                const chip = (item) => {
                  const noPrice = !item.price || Number(item.price) <= 0
                  const out = preparableMap[item.id] === 0
                  const qty = localCart.find(c => c.menu_item_id === item.id)?.quantity || 0
                  const { pre, ml } = chipParts(item)
                  const skin = noPrice
                    ? 'bg-gray-50 border-gray-200 text-gray-300 cursor-not-allowed'
                    : out
                      ? 'bg-gray-50 border-gray-200 text-gray-400 hover:bg-gray-100'
                      : qty > 0
                        ? 'bg-emerald-500 border-emerald-600 text-white hover:bg-emerald-600'
                        : 'bg-amber-50 border-amber-300 text-amber-900 hover:bg-amber-100 hover:border-amber-500'
                  const preCls = noPrice || out
                    ? 'opacity-70'
                    : qty > 0
                      ? 'text-emerald-100'
                      : PRE_STYLE[pre] || 'opacity-70'
                  return (
                    <button
                      key={item.id}
                      onClick={(e) => { e.stopPropagation(); if (!noPrice) onAddToCart(item) }}
                      disabled={noPrice}
                      title={`${item.name} — ${noPrice ? 'no price set' : fmtPrice(item.price, currency)}${out ? ' · 0 stock (sale still allowed)' : ''}`}
                      className={`relative flex-1 min-w-[44px] rounded-md border-2 px-1.5 py-1.5 text-center leading-none transition-colors ${skin} ${pulsedItem === item.id ? 'btn-pulse-active' : ''}`}
                    >
                      {qty > 0 && (
                        <span className="absolute -top-1.5 -right-1 min-w-[14px] h-[14px] px-0.5 rounded-full bg-white text-emerald-700 border border-emerald-500 text-[9px] font-extrabold flex items-center justify-center shadow-sm">{qty}</span>
                      )}
                      <div className="text-[12px] font-extrabold truncate">
                        {pre && <span className={`mr-0.5 font-extrabold ${preCls}`}>{pre}</span>}{ml}
                      </div>
                      <div className={`text-[11px] font-bold mt-px ${noPrice || out ? 'opacity-60' : 'opacity-90'}`}>
                        {noPrice ? '—' : fmtPrice(item.price, currency).replace(/^[^\d]*/, '')}
                      </div>
                    </button>
                  )
                }
                return (
                  <div
                    key={g.key}
                    data-item-idx={idx}
                    onContextMenu={(e) => {
                      e.preventDefault()
                      onBrandRightClick?.(g, g.items.length === 1 ? g.items[0] : null, e.clientX, e.clientY)
                    }}
                    className={`bg-white border-2 rounded-lg p-2 text-left transition-colors relative flex flex-col border-gray-300 ${
                      allOut ? 'opacity-60' : ''
                    } ${highlighted ? TILE_BAND : 'hover:border-amber-400'}`}
                  >
                    {onBrandRightClick && (
                      <button
                        type="button"
                        onClick={(e) => { e.preventDefault(); e.stopPropagation(); onBrandRightClick(g, g.items.length === 1 ? g.items[0] : null, e.clientX, e.clientY) }}
                        title="Brand options"
                        className="absolute top-1 right-1 w-6 h-6 flex items-center justify-center rounded-md text-gray-300 hover:text-amber-600 hover:bg-amber-50 transition-colors"
                      >
                        <MoreVertical className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {/* Brand name + counter stock — CTR is what the bartender
                        actually pours from; godown lives in the tile menu. */}
                    {(() => {
                      // Shell buckets already carry SUM(children) — a sibling
                      // SKU bucket under that same parent must not add again.
                      const shellIds = new Set(
                        (g.bottles || []).filter(b => b.items[0]?.is_parent_brand).map(b => Number(b.id))
                      )
                      const counted = (g.bottles || []).filter(b =>
                        b.items[0]?.is_parent_brand || !shellIds.has(Number(b.items[0]?.parent_item_id)))
                      const ctr = counted.reduce((s, b) => s + (Number(b.stock) || 0), 0)
                      const gdn = counted.reduce((s, b) => s + (Number(b.store) || 0), 0)
                      const out = ctr <= 0
                      return (
                        <div className="flex items-start justify-between gap-1 mb-1.5 pr-6">
                          <div className="font-bold text-gray-900 leading-tight text-[13px] line-clamp-2 min-w-0">
                            {g.label}
                            {hotBrandKeys?.has(g.key) && (
                              <span className="ml-1 align-middle text-[9px] font-black tracking-wider text-amber-700 bg-amber-100 border border-amber-300 rounded px-1 py-px">HOT</span>
                            )}
                          </div>
                          <div
                            title={`Counter ${fmtQty(ctr)} btl${gdn > 0 ? ` · Godown ${fmtQty(gdn)} btl` : ' · no godown stock'}`}
                            className={`flex-shrink-0 text-[9px] font-black tracking-wide rounded px-1 py-0.5 border tabular-nums leading-none mt-0.5 ${
                              out
                                ? 'text-red-700 bg-red-50 border-red-300'
                                : 'text-emerald-800 bg-emerald-50 border-emerald-300'
                            }`}
                          >
                            CTR&nbsp;{fmtQty(ctr)}
                          </div>
                        </div>
                      )
                    })()}
                    {pegChips.length > 0 && (
                      <div className={`flex gap-1.5 flex-wrap ${bottleChips.length ? 'mb-1.5' : ''}`}>
                        {pegChips.map(i => chip(i))}
                      </div>
                    )}
                    {bottleChips.length > 0 && (
                      <div className="flex gap-1.5 flex-wrap">{bottleChips.map(i => chip(i))}</div>
                    )}
                  </div>
                )
              })}
              {/* Divider + flat tail — non-liquor items continue in the
                  same grid so arrow-nav indexes stay continuous. */}
              {flatItems.length > 0 && (
                <div style={{ gridColumn: '1 / -1' }} className="flex items-center gap-2 pt-2 pb-0.5">
                  <span className="text-[11px] font-extrabold uppercase tracking-[0.15em] text-emerald-600">🍽️ Food & others</span>
                  <div className="flex-1 border-t border-emerald-100" />
                </div>
              )}
              {flatItems.map((item, fi) => itemTile(item, brandGroups.length + fi))}
              </div>
            </div>
            )
          ) : (
            // Normal grid for other categories or search — responsive
            // columns; arrow-nav reads the real column count at runtime.
            <div
              key={`${activeCat}-${search ? 'search' : 'browse'}`}
              data-menu-grid
              className="menu-grid-fade"
              style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(104px, 1fr))', gap: '6px' }}
            >
              {flatItems.map((item, idx) => itemTile(item, idx))}
            </div>
          )
        )}
      </div>
      </div>
    </div>
  )
}
