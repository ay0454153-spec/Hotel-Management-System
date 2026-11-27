import React, { useState, useEffect } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import {
  LayoutDashboard, Receipt, Grid3X3,
  Package, ShoppingCart, BarChart2, Users, Settings,
  Database, LogOut, UtensilsCrossed, FileText, BookOpen, LifeBuoy,
  Activity, Box, HelpCircle, Upload, Wallet,
  BookOpenCheck, ClipboardList, Wine, Landmark, Truck,
  Menu, X,
} from 'lucide-react'
import { useAuthStore } from '../store/authStore'
import { useSettingsStore } from '../store/settingsStore'
import { useT } from '../hooks/useT'

// Role visibility mirrors the documented 5-role permission matrix
// (docs/product-docs/04-USER-ROLES-PERMISSIONS.md §2) and the RoleGuard
// route rules in App.jsx. Items without `roles` are visible to all roles.
// Layout/IA matches hotel-sukhsagar; sarovar keeps Waiter Tasks + waiter on tables.
// Exported so Settings → Sidebar Layout edits the same source of truth.
// `gate` items are additionally hidden when their settings key is off.
// `perm` = the screen.* catalog key for the item; items without one are
// visible to every signed-in user (documentation/support).
export const NAV_ITEMS = [
  { group: 'nav.operations', items: [
    { to: '/dashboard', icon: LayoutDashboard, labelKey: 'nav.dashboard', roles: ['owner','manager','cashier'], perm: 'screen.dashboard' },
    { to: '/tables', icon: Grid3X3, labelKey: 'nav.tablesPos', roles: ['owner','manager','cashier','waiter'], perm: 'screen.tables' },
    { to: '/tasks', icon: ClipboardList, labelKey: 'nav.tasks', roles: ['owner','manager'], perm: 'screen.tasks' },
    // Single Service Board entry — the screen has Kitchen | Bar | History tabs;
    // match all three routes so the item stays highlighted on any of them.
    { to: '/kitchen', icon: Activity, labelKey: 'nav.serviceBoard', match: ['/kitchen','/bar','/history'], roles: ['owner','manager','cashier','kitchen','bar'], perm: 'screen.service' },
    { to: '/expenses', icon: Wallet, labelKey: 'nav.expenses', roles: ['owner','manager','cashier'], perm: 'screen.expenses' },
  ]},
  { group: 'nav.menu', items: [
    { to: '/menu', icon: UtensilsCrossed, labelKey: 'nav.menuItems', roles: ['owner','manager'], perm: 'screen.menu' },
    { to: '/recipes', icon: BookOpen, labelKey: 'nav.itemRecipes', roles: ['owner','manager'], perm: 'screen.recipes' },
  ]},
  { group: 'nav.inventory', items: [
    { to: '/bar-stock', icon: Box, labelKey: 'nav.barStock', roles: ['owner','manager'], perm: 'screen.bar_stock' },
    // Dedicated non-TP stock screen — hidden unless screen_ntp_stock is on
    // AND the client hasn't enabled hide_non_tp (owner-only visibility mode).
    { to: '/ntp-stock', icon: Wine, labelKey: 'nav.ntpStock', roles: ['owner','manager'], gate: 'ntp', perm: 'screen.ntp' },
    // Excise-tracked pool view — intentionally NOT gated on hide_non_tp:
    // TP is the allowed pool in hidden mode.
    { to: '/tp-stock', icon: Landmark, labelKey: 'nav.tpStock', roles: ['owner','manager'], perm: 'screen.tp' },
    { to: '/daily-report', icon: BookOpenCheck, labelKey: 'nav.dailyReport', roles: ['owner','manager'], perm: 'screen.daily_register' },
    { to: '/kitchen-stock', icon: Package, labelKey: 'nav.kitchenStock', roles: ['owner','manager'], perm: 'screen.kitchen_stock' },
    { to: '/purchases', icon: ShoppingCart, labelKey: 'nav.purchases', roles: ['owner','manager'], perm: 'screen.purchases' },
    { to: '/purchase-history', icon: Receipt, labelKey: 'nav.purchaseHistory', roles: ['owner','manager'], perm: 'screen.purchase_history' },
    { to: '/suppliers', icon: Truck, labelKey: 'nav.suppliers', roles: ['owner','manager'], perm: 'screen.suppliers' },
    { to: '/import', icon: Upload, labelKey: 'nav.import', roles: ['owner','manager'], perm: 'screen.import' },
  ]},
  { group: 'nav.finance', items: [
    { to: '/reports', icon: BarChart2, labelKey: 'nav.reports', roles: ['owner','manager','cashier'], perm: 'screen.reports' },
    { to: '/khata', icon: BookOpen, labelKey: 'nav.khata', roles: ['owner','manager','cashier'], perm: 'screen.khata' },
    { to: '/excise', icon: FileText, labelKey: 'nav.exciseRegister', roles: ['owner','manager'], perm: 'screen.excise' },
  ]},
  { group: 'nav.admin', items: [
    { to: '/users', icon: Users, labelKey: 'nav.users', roles: ['owner','manager'], perm: 'screen.users' },
    { to: '/settings', icon: Settings, labelKey: 'nav.settings', roles: ['owner'], perm: 'screen.settings' },
    { to: '/backup', icon: Database, labelKey: 'nav.backup', roles: ['owner'], perm: 'screen.backup' },
    { to: '/documentation', icon: HelpCircle, labelKey: 'nav.documentation' },
    { to: '/support', icon: LifeBuoy, labelKey: 'nav.support' },
    { to: '/diagnostics', icon: Activity, labelKey: 'nav.diagnostics', roles: ['owner','manager'], perm: 'screen.diagnostics' },
  ]},
]

// Back-compat alias — old name referenced below and by any importer
// that pre-dates the Settings layout editor.
const navItems = NAV_ITEMS

// Settings → Sidebar Layout persists two JSON keys:
//   sidebar_hidden — array of `to` keys hidden for this install
//   sidebar_order  — array of `to` keys in saved sequence (per group)
function parseNavJson(raw) {
  try { const v = JSON.parse(raw || '[]'); return Array.isArray(v) ? v : [] } catch (_) { return [] }
}

export function Sidebar() {
  const { user, logout, permOf } = useAuthStore()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const restaurantName = useSettingsStore(s => s.restaurantName())
  const getSetting = useSettingsStore(s => s.getSetting)
  const t = useT()

  // Mobile drawer — below md the sidebar floats over content; taps
  // navigate + auto-close. md+ is untouched (static column as before).
  const [navOpen, setNavOpen] = useState(false)
  useEffect(() => { setNavOpen(false) }, [pathname])

  // Sidebar customization — Settings → Sidebar Layout writes these keys.
  const hiddenSet = new Set(parseNavJson(getSetting('sidebar_hidden')))
  const orderList = parseNavJson(getSetting('sidebar_order'))
  const orderIdx = new Map(orderList.map((to, i) => [to, i]))

  // Browser LAN clients (the /app/ tablet build) can't run machine-local
  // features — every one of these routes is backed by lan:false channels
  // (file dialogs, Electron printing, license/backup/perm catalog, or the
  // host-local daily register). Hide them rather than render dead screens.
  const BROWSER_HIDDEN = new Set(['/backup', '/import', '/support'])
  const isBrowserClient = !!window.api?.isBrowserClient

  // Per-screen gates on top of the role filter.
  const gatedOff = (item) => {
    if (isBrowserClient && BROWSER_HIDDEN.has(item.to)) return true
    if (hiddenSet.has(item.to)) return true
    if (item.gate === 'ntp') {
      if (getSetting('screen_ntp_stock') === 'false') return true
      if (getSetting('hide_non_tp') === 'true') return true
    }
    return false
  }

  // Saved order applies within each group; unlisted items keep default
  // position so new screens still appear after upgrades.
  const orderItems = (items) => [...items].sort((a, b) => {
    const ia = orderIdx.has(a.to) ? orderIdx.get(a.to) : Number.MAX_SAFE_INTEGER
    const ib = orderIdx.has(b.to) ? orderIdx.get(b.to) : Number.MAX_SAFE_INTEGER
    return ia - ib
  })

  const handleLogout = () => {
    logout()
    navigate('/pin')
  }

  const roleColors = { owner: 'bg-purple-500', manager: 'bg-blue-500', cashier: 'bg-amber-500', kitchen: 'bg-orange-500', bar: 'bg-emerald-500', waiter: 'bg-teal-500' }

  return (
    <>
      {/* Mobile: hamburger — floats over the screen top-left, hidden on md+.
          Screens' own headers sit below it (safe because it's a small round
          button, not a bar — tap targets don't collide on real layouts). */}
      <button
        onClick={() => setNavOpen(true)}
        className="md:hidden fixed top-3 left-3 z-40 w-10 h-10 rounded-xl bg-slate-900/95 border border-slate-700 text-slate-200 flex items-center justify-center shadow-lg"
        aria-label="Open menu"
      >
        <Menu className="w-5 h-5" />
      </button>

      {/* Mobile: dim overlay while the drawer is open */}
      {navOpen && (
        <div
          className="md:hidden fixed inset-0 z-40 bg-black/50"
          onClick={() => setNavOpen(false)}
        />
      )}

      <aside className={`
        w-56 bg-gradient-to-b from-slate-900 via-slate-950 to-slate-900 border-r border-slate-800
        flex flex-col h-screen flex-shrink-0
        fixed inset-y-0 left-0 z-50 transform transition-transform duration-200
        md:static md:z-auto md:translate-x-0 md:transform-none
        ${navOpen ? 'translate-x-0' : '-translate-x-full'}
      `}>
      {/* Logo */}
      <div className="px-4 py-4 border-b border-slate-800/80">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 bg-gradient-to-br from-amber-400 to-amber-600 rounded-xl flex items-center justify-center shadow-lg shadow-amber-500/25">
            <UtensilsCrossed className="w-5 h-5 text-white" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-extrabold text-white truncate leading-tight">{restaurantName}</div>
            <div className="text-xs text-slate-500 font-medium">Management</div>
          </div>
          {/* Mobile close — only renders below md */}
          <button
            onClick={() => setNavOpen(false)}
            className="md:hidden w-8 h-8 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 flex items-center justify-center flex-shrink-0"
            aria-label="Close menu"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Navigation */}
      <nav className="flex-1 overflow-y-auto px-2.5 py-3">
        {navItems
          .map(group => ({
            ...group,
            items: orderItems(group.items.filter(item => {
              // Effective perm wins in both directions — denied hides a
              // screen the role would see, granted opens one the role lacks.
              const eff = item.perm ? permOf(item.perm) : null
              if (item.perm && eff === 0) return false
              if (item.roles && !item.roles.includes(user?.role) && !(item.perm && eff !== 0)) return false
              return !gatedOff(item)
            })),
          }))
          .filter(group => group.items.length > 0)
          .map(group => (
          <div key={group.group} className="mb-4">
            <div className="px-3 pb-1.5 text-[10px] font-bold text-slate-500 uppercase tracking-widest">{t(group.group)}</div>
            {group.items.map(item => {
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  onClick={() => setNavOpen(false)}
                  className={({ isActive }) => `
                    flex items-center gap-2.5 px-3 py-2 rounded-lg mb-0.5
                    text-sm font-medium transition-all duration-150
                    ${(isActive || (item.match || []).includes(pathname))
                      ? 'bg-slate-800 text-white shadow-[inset_3px_0_0_0_#f59e0b]'
                      : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-100'
                    }
                  `}
                >
                  {({ isActive }) => (
                    <>
                      <item.icon className={`w-4 h-4 flex-shrink-0 ${(isActive || (item.match || []).includes(pathname)) ? 'text-amber-400' : 'text-slate-500'}`} />
                      <span className="flex-1">{t(item.labelKey)}</span>
                    </>
                  )}
                </NavLink>
              )
            })}
          </div>
        ))}
      </nav>

      {/* User + Logout */}
      <div className="p-3 border-t border-slate-800/80 bg-slate-900/50">
        <div className="flex items-center gap-2.5 mb-2">
          <div className={`w-8 h-8 ${roleColors[user?.role] || 'bg-slate-500'} rounded-full flex items-center justify-center text-xs font-bold text-white flex-shrink-0`}>
            {user?.name?.slice(0, 2).toUpperCase() || 'US'}
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-xs font-bold text-white truncate">{user?.name}</div>
            <div className="text-[10px] text-slate-500 capitalize">{user?.role}</div>
          </div>
        </div>
        <button
          onClick={handleLogout}
          className="w-full flex items-center gap-2 px-3 py-2 text-xs font-semibold text-slate-400 hover:bg-slate-800 hover:text-red-400 rounded-lg transition-colors"
        >
          <LogOut className="w-3.5 h-3.5" /> {t('common.signOut')}
        </button>
      </div>
      </aside>
    </>
  )
}
