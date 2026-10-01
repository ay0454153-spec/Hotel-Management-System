import React, { useState } from 'react'
import { Plus, Search, Trash2, Grid3X3, Settings, PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import { EmptyState } from '../EmptyState'
import { fmtPrice, LIQUOR_FAMILY_ORDER, LIQUOR_FAMILY_META, FOOD_GROUP_DEFS, BAR_GROUP_DEFS, foodGroupCatIds, barGroupCatIds, isBarExtraCat } from './posUtils'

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
  onOpenVariation,        // ({brandName, items, bottles}) => void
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
  // Bar rail = VIRTUAL group buttons (excise_class-driven — see posUtils).
  // CIGARETTES/BEVERAGES are bar-counter cats: name-matched out of food.
  const barGroupIds = barGroupCatIds(categories, liquorCatIds, allMenuItems)
  const barGroups = BAR_GROUP_DEFS
    .map(g => ({
      ...g,
      count: [...(barGroupIds[g.key] || [])].reduce((s, id) => s + (categoryCounts[id] || 0), 0),
    }))
    .filter(g => g.count > 0)
  const foodCats = categories.filter(c => !liquorCatIds.has(c.id) && !isBarExtraCat(c.name))

  // Food rail = VIRTUAL group buttons (Veg / Non-Veg / Snacks / Roti-Naan).
  // One tap shows every item from all member categories — the 20 real food
  // cats never render as rail buttons. Bar grouping is a later phase.
  const foodGroupIds = foodGroupCatIds(foodCats)
  const foodGroups = FOOD_GROUP_DEFS
    .map(g => ({
      ...g,
      count: [...(foodGroupIds[g.key] || [])].reduce((s, id) => s + (categoryCounts[id] || 0), 0),
    }))
    .filter(g => g.count > 0)

  const renderGroupButton = (g) => {
    const active = activeCat === `grp:${g.key}`
    return (
      <button
        key={g.key}
        onClick={() => onCategoryChange(`grp:${g.key}`)}
        className={`w-[calc(100%-8px)] mx-1 flex items-center justify-between px-2.5 py-2.5 text-left text-[13.5px] rounded-lg transition-all ${
          active
            ? 'bg-amber-500 text-white font-bold shadow-sm shadow-amber-200'
            : 'font-semibold text-gray-600 hover:bg-gray-100'
        }`}
      >
        <span className="truncate">{g.icon} {g.label}</span>
        <span className={`text-[11px] font-bold flex-shrink-0 ml-1 ${active ? 'text-amber-100' : 'text-gray-400'}`}>{g.count}</span>
      </button>
    )
  }

  const renderGroupButtonCollapsed = (g) => (
    <button
      key={g.key}
      onClick={() => onCategoryChange(`grp:${g.key}`)}
      title={g.label}
      className={`w-full flex flex-col items-center py-1.5 border-l-4 transition-colors ${
        activeCat === `grp:${g.key}` ? 'bg-amber-50 border-amber-500' : 'border-transparent hover:bg-gray-50'
      }`}
    >
      <span className="text-base leading-none">{g.icon}</span>
      <span className="text-[9px] font-bold text-gray-400 mt-0.5">{g.count}</span>
    </button>
  )

  const renderSectionHeader = (label, tint, count) => (
    <div className={`px-2.5 pt-2.5 pb-1.5 text-[10px] font-extrabold uppercase tracking-[0.15em] border-t border-gray-100 mt-1 flex items-center justify-between ${tint}`}>
      <span>{label}</span>
      {count != null && <span className="text-[10px] font-bold opacity-70">{count}</span>}
    </div>
  )

  // Rail collapse — persisted; collapsed = 44px icon strip (icon + count).
  const [railCollapsed, setRailCollapsed] = useState(() => localStorage.getItem('pos_rail_collapsed') === '1')
  const toggleRail = () => setRailCollapsed(v => {
    localStorage.setItem('pos_rail_collapsed', v ? '0' : '1')
    return !v
  })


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
    const highlighted = idx === highlightedIdx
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
        } ${highlighted ? 'ring-2 ring-amber-500 border-amber-500' : ''}`}
      >
        {inOrder && (
          <div className="absolute top-1 right-1 w-6 h-6 bg-red-500 rounded-full flex items-center justify-center text-xs font-bold text-white">
            {inOrder.quantity}
          </div>
        )}
        {(noPrice || noStock) && (
          <div className={`h-[13px] mb-0.5 flex items-center justify-center rounded text-[8px] font-extrabold tracking-wide text-white ${inOrder ? 'pr-7' : ''} ${noPrice ? 'bg-gray-700' : 'bg-red-600'}`}>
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
              <span className="text-[8px] font-bold text-gray-400 mt-0.5">{allMenuItems.filter(i => i.is_available).length}</span>
            </button>
            {foodGroups.length > 0 && <div className="border-t border-emerald-100 my-1" />}
            {foodGroups.map(renderGroupButtonCollapsed)}
            {barGroups.length > 0 && <div className="border-t border-amber-100 my-1" />}
            {barGroups.map(renderGroupButtonCollapsed)}
          </>
        ) : (
          <>
            <div className="flex items-center justify-between px-2.5 pb-1">
              <span className="text-[9px] font-extrabold uppercase tracking-[0.15em] text-gray-400">Categories</span>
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
            {foodGroups.length > 0 && renderSectionHeader('🍽️ Food', 'text-emerald-600 bg-emerald-50/60', foodGroups.reduce((s, g) => s + g.count, 0))}
            {foodGroups.map(renderGroupButton)}
            {barGroups.length > 0 && renderSectionHeader('🥃 Bar', 'text-amber-600 bg-amber-50/60', barGroups.reduce((s, g) => s + g.count, 0))}
            {barGroups.map(renderGroupButton)}
          </>
        )}
      </div>

      {/* CENTER — search + menu */}
      <div className="flex-1 flex flex-col overflow-hidden min-w-0">
      {/* Search bar */}
      <div className="p-1.5 bg-white border-b border-gray-200">
        <div className="relative">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            ref={searchInputRef}
            className="w-full pl-10 pr-10 py-1.5 text-sm font-medium bg-gray-50 border border-gray-200 rounded-lg focus:border-amber-500 outline-none"
            placeholder={searchPlaceholder}
            value={search}
            onChange={e => onSearchChange(e.target.value)}
            style={{ height: '34px', fontSize: '14px' }}
          />
          {search && (
            <button onClick={() => onSearchChange('')} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600">
              <Trash2 className="w-4 h-4" />
            </button>
          )}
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
            Liquor families <span className="normal-case tracking-normal font-semibold text-gray-400">— pick a family first</span>
          </div>
          <div className="flex gap-2 overflow-x-auto pb-1" style={{ scrollBehavior: 'smooth', WebkitOverflowScrolling: 'touch' }}>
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
                  onClick={() => onLiquorFamilyChange(family)}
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
      <div className="flex-1 overflow-y-auto p-2">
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
            // Search results → compact list (name + price rows). Faster to
            // scan/tap than tiles. Reuses displayedItems; single column keeps
            // arrow-nav working (getMenuColumnCount returns 1).
            <div
              key={`search-list-${activeCat}`}
              data-menu-grid
              className="menu-grid-fade"
              style={{ display: 'grid', gridTemplateColumns: '1fr', gap: '6px' }}
            >
              {displayedItems.map((item, idx) => {
                const inOrder = localCart.find(i => i.menu_item_id === item.id)
                const noPrice = !item.price || Number(item.price) <= 0
                const noStock = preparableMap[item.id] === 0
                // noPrice = hard block. noStock = warning only — sale allowed.
                const disabled = noPrice
                const highlighted = idx === highlightedIdx
                return (
                  <div
                    key={item.id}
                    data-item-idx={idx}
                    onClick={() => !disabled && onAddToCart(item)}
                    onContextMenu={(e) => { e.preventDefault(); onItemRightClick?.(item, e.clientX, e.clientY) }}
                    className={`flex items-center gap-3 bg-white border rounded-lg px-3 py-2 text-left transition-all ${
                      disabled
                        ? 'opacity-50 cursor-not-allowed border-gray-200'
                        : `cursor-pointer hover:bg-amber-50 hover:border-amber-300 ${inOrder ? 'border-l-4 border-l-emerald-500 border-gray-200' : item.is_liquor ? 'border-l-4 border-l-purple-300 border-gray-200' : 'border-gray-200'} ${noStock ? 'opacity-60' : ''}`
                    } ${highlighted ? 'ring-2 ring-amber-500 border-amber-500' : ''}`}
                  >
                    <div className="text-lg leading-none flex-shrink-0">{item.category_icon || '🍽️'}</div>
                    <div className="flex-1 min-w-0">
                      <div className="text-[13px] font-bold text-gray-900 truncate">
                        {item.name}
                        {item.peg_size_ml && !String(item.name).toLowerCase().includes(`${item.peg_size_ml}ml`) && <span className="ml-1.5 text-[10px] font-semibold text-gray-500">{item.peg_size_ml}ml</span>}
                      </div>
                      <div className="text-[10px] text-gray-500 truncate">{item.category_name}</div>
                    </div>
                    {noPrice && (
                      <span className="text-[9px] font-extrabold text-gray-500 bg-gray-100 rounded px-1.5 py-0.5 flex-shrink-0">NO PRICE</span>
                    )}
                    {noStock && !noPrice && (
                      <span className="text-[9px] font-extrabold text-red-600 bg-red-50 rounded px-1.5 py-0.5 flex-shrink-0">NO STOCK</span>
                    )}
                    <div className={`text-[14px] font-extrabold flex-shrink-0 ${noPrice ? 'text-gray-400' : 'text-amber-600'}`}>{fmtPrice(item.price, currency)}</div>
                    {inOrder && (
                      <span className="w-5 h-5 bg-red-500 rounded-full flex items-center justify-center text-[10px] font-bold text-white flex-shrink-0">
                        {inOrder.quantity}
                      </span>
                    )}
                    {!noPrice && <Plus className="w-4 h-4 text-gray-400 flex-shrink-0" />}
                  </div>
                )
              })}
            </div>
          ) : brandGroups ? (
            // Liquor browse — one tile per brand with the FULL size ladder
            // on the tile (peg chips + bottle/pack chips). Chip tap adds
            // directly — no popup in the happy path. Brand name opens the
            // variation modal for the detail/edit view.
            <div
              key={`brands-${activeCat}`}
              data-menu-grid
              className="menu-grid-fade"
              style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))', gap: '8px', gridAutoRows: 'min-content' }}
            >
              {brandGroups.map((g, idx) => {
                const highlighted = idx === highlightedIdx
                // Single-sellable brands skip the card chrome — a lone chip
                // inside a bordered tile is wasted space. itemTile is the
                // same renderer the flat tail uses. Dynamic: the moment a
                // second SKU/peg exists for the brand it flips back to the
                // chip-ladder card on the next render.
                if (g.items.length === 1) return itemTile(g.items[0], idx)
                // Chip label split into variant prefix + size. The prefix
                // exists because Mild/Strong, Sealed/Pack/Parcel SKUs can
                // fold to the same size on one tile — it renders as a
                // colored micro-badge, not glued into the ml number.
                const chipParts = (item) => {
                  const n = `${item.name || ''} ${item.bottle_name || ''}`.toLowerCase()
                  const pre = /\bsealed?\b/.test(n) ? 'S'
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
                // One chip per sellable row; same-label dupes (same size on
                // two SKUs) collapse — prefer a priced/in-stock source.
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
                // Ice-blue chips on a light canvas — neutral-light surfaces
                // with color reserved for state (POS convention): emerald
                // = in cart, grays = out / no price, sky = tappable.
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
                        : 'bg-sky-50 border-sky-300 text-sky-900 hover:bg-sky-100 hover:border-sky-400'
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
                      className={`relative flex-1 min-w-[38px] rounded-md border px-1.5 py-1 text-center leading-none transition-colors ${skin} ${pulsedItem === item.id ? 'btn-pulse-active' : ''}`}
                    >
                      {qty > 0 && (
                        <span className="absolute -top-1.5 -right-1 min-w-[14px] h-[14px] px-0.5 rounded-full bg-white text-emerald-700 border border-emerald-500 text-[8px] font-extrabold flex items-center justify-center shadow-sm">{qty}</span>
                      )}
                      <div className="text-[11px] font-bold truncate">
                        {pre && <span className={`mr-0.5 font-extrabold ${preCls}`}>{pre}</span>}{ml}
                      </div>
                      <div className={`text-[9px] font-medium mt-px ${noPrice || out ? 'opacity-60' : 'opacity-75'}`}>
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
                    } ${highlighted ? 'ring-2 ring-amber-500 border-amber-500' : 'hover:border-amber-400'}`}
                  >
                    <div
                      onClick={() => onOpenVariation?.({ brandName: g.label, items: g.items, bottles: g.bottles })}
                      className="font-bold text-gray-900 leading-tight text-[13px] line-clamp-2 mb-1.5 pr-1 cursor-pointer hover:text-gray-600"
                      title={`${g.label} — all sizes & stock`}
                    >
                      {g.label}
                    </div>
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
                  <span className="text-[10px] font-extrabold uppercase tracking-[0.15em] text-emerald-600">🍽️ Food & others</span>
                  <div className="flex-1 border-t border-emerald-100" />
                </div>
              )}
              {flatItems.map((item, fi) => itemTile(item, brandGroups.length + fi))}
            </div>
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
