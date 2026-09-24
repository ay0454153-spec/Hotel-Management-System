import React, { useState } from 'react'
import { Plus, Search, Trash2, Grid3X3, Settings, PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import { EmptyState } from '../EmptyState'
import { fmtPrice, LIQUOR_FAMILY_ORDER, LIQUOR_FAMILY_META } from './posUtils'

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
  groupedLiquorByFamily,
  // items
  displayedItems,
  localCart,
  preparableMap,
  highlightedIdx,
  pulsedItem,
  onAddToCart,
  onItemRightClick,     // (item, x, y) => void — right-click → temp price override
  onOpenVariation,      // ({ brandName, family, items }) => void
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
  if (liquorCatId) liquorCatIds.add(liquorCatId)
  const barCats = categories
    .filter(c => liquorCatIds.has(c.id))
    .sort((a, b) => (categoryCounts[b.id] || 0) - (categoryCounts[a.id] || 0))
  const foodCats = categories.filter(c => !liquorCatIds.has(c.id))

  const renderCatButton = (cat) => (
    <button
      key={cat.id}
      onClick={() => onCategoryChange(cat.id)}
      className={`w-full flex items-center justify-between px-3 py-2 text-left text-[13px] transition-colors border-l-4 ${
        activeCat === cat.id
          ? 'bg-amber-50 border-amber-500 font-bold text-gray-900'
          : 'border-transparent font-semibold text-gray-600 hover:bg-gray-50'
      }`}
    >
      <span className="truncate">{cat.icon ? `${cat.icon} ` : ''}{cat.name}</span>
      <span className="text-[10px] font-semibold text-gray-400 flex-shrink-0 ml-1">
        {categoryCounts[cat.id] || 0}
      </span>
    </button>
  )

  const renderSectionHeader = (label, tint) => (
    <div className={`px-3 pt-2.5 pb-1.5 text-[9px] font-extrabold uppercase tracking-[0.15em] border-t border-gray-100 mt-1 ${tint}`}>
      {label}
    </div>
  )

  // Rail collapse — persisted; collapsed = 44px icon strip (icon + count).
  const [railCollapsed, setRailCollapsed] = useState(() => localStorage.getItem('pos_rail_collapsed') === '1')
  const toggleRail = () => setRailCollapsed(v => {
    localStorage.setItem('pos_rail_collapsed', v ? '0' : '1')
    return !v
  })

  const renderCatButtonCollapsed = (cat) => (
    <button
      key={cat.id}
      onClick={() => onCategoryChange(cat.id)}
      title={cat.name}
      className={`w-full flex flex-col items-center py-1.5 border-l-4 transition-colors ${
        activeCat === cat.id
          ? 'bg-amber-50 border-amber-500'
          : 'border-transparent hover:bg-gray-50'
      }`}
    >
      <span className="text-sm leading-none">{cat.icon || cat.name?.[0] || '·'}</span>
      <span className="text-[8px] font-bold text-gray-400 mt-0.5">{categoryCounts[cat.id] || 0}</span>
    </button>
  )

  return (
    <div className="flex-1 flex overflow-hidden min-w-0">
      {/* CATEGORY RAIL — fixed left column, independent scroll; collapses to icon strip */}
      <div className={`${railCollapsed ? 'w-[44px]' : 'w-[170px]'} flex-shrink-0 bg-white border-r border-gray-200 overflow-y-auto py-2 transition-all`}>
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
            {barCats.length > 0 && <div className="border-t border-amber-100 my-1" />}
            {barCats.map(renderCatButtonCollapsed)}
            {foodCats.length > 0 && <div className="border-t border-emerald-100 my-1" />}
            {foodCats.map(renderCatButtonCollapsed)}
          </>
        ) : (
          <>
            <div className="flex items-center justify-between px-3 pb-1">
              <span className="text-[9px] font-extrabold uppercase tracking-[0.15em] text-gray-400">Categories</span>
              <button onClick={toggleRail} title="Collapse categories" className="text-gray-400 hover:text-amber-600">
                <PanelLeftClose className="w-4 h-4" />
              </button>
            </div>
            <button
              onClick={() => onCategoryChange('all')}
              className={`w-full flex items-center justify-between px-3 py-2 text-left text-[13px] transition-colors border-l-4 ${
                activeCat === 'all'
                  ? 'bg-amber-50 border-amber-500 font-bold text-gray-900'
                  : 'border-transparent font-semibold text-gray-600 hover:bg-gray-50'
              }`}
            >
              <span className="truncate">All</span>
              <span className="text-[10px] font-semibold text-gray-400 flex-shrink-0 ml-1">
                {allMenuItems.filter(i => i.is_available).length}
              </span>
            </button>
            {barCats.length > 0 && renderSectionHeader('🥃 Bar', 'text-amber-600 bg-amber-50/60')}
            {barCats.map(renderCatButton)}
            {foodCats.length > 0 && renderSectionHeader('🍽️ Kitchen', 'text-emerald-600 bg-emerald-50/60')}
            {foodCats.map(renderCatButton)}
          </>
        )}
      </div>

      {/* CENTER — search + menu */}
      <div className="flex-1 flex flex-col overflow-hidden min-w-0">
      {/* Search bar */}
      <div className="p-2 bg-white border-b border-gray-200">
        <div className="relative">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            ref={searchInputRef}
            className="w-full pl-10 pr-10 py-2 text-sm font-medium bg-gray-50 border border-gray-200 rounded-lg focus:border-amber-500 outline-none"
            placeholder={searchPlaceholder}
            value={search}
            onChange={e => onSearchChange(e.target.value)}
            style={{ height: '38px', fontSize: '14px' }}
          />
          {search && (
            <button onClick={() => onSearchChange('')} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600">
              <Trash2 className="w-4 h-4" />
            </button>
          )}
        </div>
        {/* Barcode scanner indicator */}
        {scannerActive && (
          <div className="mt-2 flex items-center gap-2 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            <div className="w-2 h-2 bg-amber-500 rounded-full animate-pulse" />
            <span className="text-xs font-semibold text-amber-700">Barcode scanner active</span>
          </div>
        )}
      </div>

      {isLiquorCategoryActive && (
        <div className="px-3 py-3 bg-gradient-to-r from-amber-50 via-orange-50 to-rose-50 border-b border-gray-200">
          <div className="flex items-center justify-between mb-2">
            <div>
              <div className="text-[11px] font-black uppercase tracking-[0.18em] text-gray-500">Liquor families</div>
              <div className="text-[12px] text-gray-600">Pick whisky, rum, beer, or another family first</div>
            </div>
          </div>
          <div className="flex gap-2 overflow-x-auto pb-1" style={{ scrollBehavior: 'smooth', WebkitOverflowScrolling: 'touch' }}>
            <button
              onClick={() => onLiquorFamilyChange('all')}
              className={`px-3 py-2 rounded-full text-[11px] font-bold whitespace-nowrap border transition-all ${activeLiquorFamily === 'all' ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-600 border-gray-200'}`}
              style={{ minHeight: '32px' }}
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
                  className={`px-3 py-2 rounded-full text-[11px] font-bold whitespace-nowrap border transition-all ${activeLiquorFamily === family ? 'bg-gray-900 text-white border-gray-900' : `${meta.chip}`}`}
                  style={{ minHeight: '32px' }}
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
              title={`No items in ${categories.find(c => c.id === activeCat)?.name || 'this category'} yet`}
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
                        {item.peg_size_ml && <span className="ml-1.5 text-[10px] font-semibold text-gray-500">{item.peg_size_ml}ml</span>}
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
          ) : groupedLiquorByFamily ? (
            <div className="space-y-4">
              {LIQUOR_FAMILY_ORDER.map(family => {
                const familyGroups = groupedLiquorByFamily[family]
                if (!familyGroups) return null
                const familyMeta = LIQUOR_FAMILY_META[family] || LIQUOR_FAMILY_META.Other
                const brands = Object.entries(familyGroups).sort((a, b) => a[0].localeCompare(b[0]))
                return (
                  <div key={family} className="rounded-2xl border border-gray-200 bg-white p-3 shadow-sm">
                    <div className="flex items-center justify-between mb-3">
                      <div>
                        <div className={`inline-flex items-center px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-[0.12em] border ${familyMeta.chip}`}>{family}</div>
                        <div className="text-[11px] text-gray-500 mt-1">{familyGroups ? Object.values(familyGroups).reduce((sum, items) => sum + items.length, 0) : 0} size options</div>
                      </div>
                    </div>
                    <div className="space-y-2">
                      {brands.map(([brandName, items]) => {
                        const sortedItems = [...items].sort((a, b) => (a.peg_size_ml || 0) - (b.peg_size_ml || 0))
                        const inOrderCount = sortedItems.reduce((s, it) => {
                          const ci = localCart.find(i => i.menu_item_id === it.id)
                          return s + (ci?.quantity || 0)
                        }, 0)
                        const minPrice = Math.min(...sortedItems.map(i => i.price))
                        return (
                          <button
                            key={brandName}
                            onClick={() => onOpenVariation({ brandName, family, items: sortedItems })}
                            className="w-full text-left bg-gray-50 hover:bg-amber-50 border border-gray-200 hover:border-amber-300 rounded-xl px-3 py-2.5 transition-all flex items-center justify-between"
                          >
                            <div className="min-w-0">
                              <div className="font-bold text-gray-900 truncate" style={{ fontSize: '13px' }}>{brandName}</div>
                              <div className="text-[10px] text-gray-500 mt-0.5">
                                {sortedItems.length} size{sortedItems.length !== 1 ? 's' : ''} · from {fmtPrice(minPrice, currency)}
                              </div>
                            </div>
                            <div className="flex items-center gap-2 flex-shrink-0">
                              {inOrderCount > 0 && (
                                <span className="w-5 h-5 bg-red-500 rounded-full flex items-center justify-center text-[10px] font-bold text-white">
                                  {inOrderCount}
                                </span>
                              )}
                              <Plus className="w-4 h-4 text-gray-400" />
                            </div>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )
              })}
            </div>
          ) : (
            // Normal grid for other categories or search — responsive
            // columns; arrow-nav reads the real column count at runtime.
            <div
              key={`${activeCat}-${search ? 'search' : 'browse'}`}
              data-menu-grid
              className="menu-grid-fade"
              style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(105px, 1fr))', gap: '6px' }}
            >
              {displayedItems.map((item, idx) => {
                const inOrder = localCart.find(i => i.menu_item_id === item.id)
                const noPrice = !item.price || Number(item.price) <= 0
                const noStock = preparableMap[item.id] === 0
                // noPrice = hard block (can't bill ₹0). noStock = warning
                // only — stock records may be stale; sale still allowed and
                // consumption deducts into negative at billing if needed.
                const disabled = noPrice
                const highlighted = idx === highlightedIdx
                return (
                  <div
                    key={item.id}
                    data-item-idx={idx}
                    onClick={() => !disabled && onAddToCart(item)}
                    onContextMenu={(e) => { e.preventDefault(); onItemRightClick?.(item, e.clientX, e.clientY) }}
                    className={`bg-white border rounded-lg p-1.5 text-left transition-all group relative ${
                      disabled
                        ? 'opacity-50 cursor-not-allowed border-gray-200'
                        : `cursor-pointer hover:shadow-md hover:-translate-y-0.5 ${inOrder ? 'border-l-4 border-l-emerald-500 border-gray-200' : item.is_liquor ? 'border-l-4 border-l-purple-300 border-gray-200 hover:border-amber-300' : 'border-gray-200 hover:border-amber-300'} ${noStock ? 'opacity-60' : ''}`
                    } ${highlighted ? 'ring-2 ring-amber-500 border-amber-500 shadow-md' : ''}`}
                  >
                    {inOrder && (
                      <div className="absolute -top-2 -right-2 w-6 h-6 bg-red-500 rounded-full flex items-center justify-center text-xs font-bold text-white">
                        {inOrder.quantity}
                      </div>
                    )}
                    {noPrice && (
                      <div className="absolute top-2 right-2 bg-gray-700 text-white rounded px-1.5 py-0.5 text-[9px] font-extrabold tracking-wide">
                        NO PRICE
                      </div>
                    )}
                    {noStock && !noPrice && (
                      <div className="absolute top-2 right-2 bg-red-600 text-white rounded px-1.5 py-0.5 text-[9px] font-extrabold tracking-wide">
                        NO STOCK
                      </div>
                    )}
                    <div className="font-bold text-gray-900 leading-tight mb-0.5 line-clamp-2" style={{ fontSize: '11.5px' }}>{item.name}</div>
                    {search && (
                      <div className="text-[10px] text-gray-500 mb-1">{item.category_name}</div>
                    )}
                    {item.peg_size_ml && (
                      <span style={{ fontSize: '10px', color: '#6b7280', fontWeight: '600' }}>
                        {item.peg_size_ml}ml
                      </span>
                    )}
                    <div className={`text-[12.5px] font-extrabold ${noPrice ? 'text-gray-400' : 'text-amber-600'}`}>{fmtPrice(item.price, currency)}</div>
                    {!noPrice && (
                      <button className={`absolute bottom-1 right-1 bg-amber-500 rounded-full flex items-center justify-center text-white hover:bg-amber-600 transition-colors ${pulsedItem === item.id ? 'btn-pulse-active' : ''}`} style={{ width: '26px', height: '26px', minWidth: '26px', minHeight: '26px' }}>
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                )
              })}
            </div>
          )
        )}
      </div>
      </div>
    </div>
  )
}
