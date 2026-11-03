import React from 'react'
import { NavLink, useNavigate } from 'react-router-dom'
import {
  LayoutDashboard, Receipt, Grid3X3, Wine,
  Package, ShoppingCart, BarChart2, Users, Settings,
  Database, LogOut, UtensilsCrossed, FileText, BookOpen, LifeBuoy,
  Activity, Box, HelpCircle, Lock, Upload, ChefHat, History, Wallet,
  BookOpenCheck, ClipboardList,
} from 'lucide-react'
import { useAuthStore } from '../store/authStore'
import { useSettingsStore } from '../store/settingsStore'
import { useT } from '../hooks/useT'

// Role visibility mirrors the documented 5-role permission matrix
// (docs/product-docs/04-USER-ROLES-PERMISSIONS.md §2) and the RoleGuard
// route rules in App.jsx. Items without `roles` are visible to all roles.
// Layout/IA matches hotel-sukhsagar; sarovar keeps Waiter Tasks + waiter on tables.
const navItems = [
  { group: 'nav.operations', items: [
    { to: '/dashboard', icon: LayoutDashboard, labelKey: 'nav.dashboard', roles: ['owner','manager','cashier'] },
    { to: '/tables', icon: Grid3X3, labelKey: 'nav.tablesPos', roles: ['owner','manager','cashier','waiter'] },
    { to: '/tasks', icon: ClipboardList, labelKey: 'nav.tasks', roles: ['owner','manager'] },
    { to: '/bar', icon: Wine, labelKey: 'nav.liveBar', roles: ['owner','manager','cashier','bar'] },
    { to: '/kitchen', icon: ChefHat, labelKey: 'nav.kitchenBoard', roles: ['owner','manager','cashier','kitchen'] },
    { to: '/history', icon: History, labelKey: 'nav.orderHistory', roles: ['owner','manager','cashier','kitchen','bar'] },
  ]},
  { group: 'nav.menu', items: [
    { to: '/menu', icon: UtensilsCrossed, labelKey: 'nav.menuItems', roles: ['owner','manager'] },
    { to: '/recipes', icon: BookOpen, labelKey: 'nav.itemRecipes', roles: ['owner','manager'] },
  ]},
  { group: 'nav.inventory', items: [
    { to: '/bar-stock', icon: Box, labelKey: 'nav.barStock', roles: ['owner','manager'] },
    { to: '/daily-report', icon: BookOpenCheck, labelKey: 'nav.dailyReport', roles: ['owner','manager'] },
    { to: '/kitchen-stock', icon: Package, labelKey: 'nav.kitchenStock', roles: ['owner','manager'] },
    { to: '/purchases', icon: ShoppingCart, labelKey: 'nav.purchases', roles: ['owner','manager'] },
    { to: '/purchase-history', icon: Receipt, labelKey: 'nav.purchaseHistory', roles: ['owner','manager'] },
    { to: '/import', icon: Upload, labelKey: 'nav.import', roles: ['owner','manager'] },
  ]},
  { group: 'nav.finance', items: [
    { to: '/reports', icon: BarChart2, labelKey: 'nav.reports', roles: ['owner','manager','cashier'] },
    { to: '/expenses', icon: Wallet, labelKey: 'nav.expenses', roles: ['owner','manager','cashier'] },
    { to: '/khata', icon: BookOpen, labelKey: 'nav.khata', roles: ['owner','manager','cashier'] },
    { to: '/excise', icon: FileText, labelKey: 'nav.exciseRegister', roles: ['owner','manager'] },
  ]},
  { group: 'nav.admin', items: [
    { to: '/users', icon: Users, labelKey: 'nav.users', roles: ['owner','manager'] },
    { to: '/settings', icon: Settings, labelKey: 'nav.settings', roles: ['owner'] },
    { to: '/backup', icon: Database, labelKey: 'nav.backup', roles: ['owner'] },
    { to: '/documentation', icon: HelpCircle, labelKey: 'nav.documentation' },
    { to: '/support', icon: LifeBuoy, labelKey: 'nav.support' },
    { to: '/diagnostics', icon: Activity, labelKey: 'nav.diagnostics', roles: ['owner','manager'] },
  ]},
]

export function Sidebar() {
  const { user, logout } = useAuthStore()
  const navigate = useNavigate()
  const restaurantName = useSettingsStore(s => s.restaurantName())
  const t = useT()

  const handleLogout = () => {
    logout()
    navigate('/pin')
  }

  const roleColors = { owner: 'bg-purple-500', manager: 'bg-blue-500', cashier: 'bg-amber-500', kitchen: 'bg-orange-500', bar: 'bg-emerald-500', waiter: 'bg-teal-500' }

  return (
    <aside className="w-56 bg-gradient-to-b from-slate-900 via-slate-950 to-slate-900 border-r border-slate-800 flex flex-col h-screen flex-shrink-0">
      {/* Logo */}
      <div className="px-4 py-4 border-b border-slate-800/80">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 bg-gradient-to-br from-amber-400 to-amber-600 rounded-xl flex items-center justify-center shadow-lg shadow-amber-500/25">
            <UtensilsCrossed className="w-5 h-5 text-white" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-extrabold text-white truncate leading-tight">{restaurantName}</div>
            <div className="text-xs text-slate-500 font-medium">Management</div>
          </div>
        </div>
      </div>

      {/* Navigation */}
      <nav className="flex-1 overflow-y-auto px-2.5 py-3">
        {navItems.map(group => (
          <div key={group.group} className="mb-4">
            <div className="px-3 pb-1.5 text-[10px] font-bold text-slate-500 uppercase tracking-widest">{t(group.group)}</div>
            {group.items.map(item => {
              if (item.roles && !item.roles.includes(user?.role)) return null
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  className={({ isActive }) => `
                    flex items-center gap-2.5 px-3 py-2 rounded-lg mb-0.5
                    text-sm font-medium transition-all duration-150
                    ${isActive
                      ? 'bg-slate-800 text-white shadow-[inset_3px_0_0_0_#f59e0b]'
                      : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-100'
                    }
                  `}
                >
                  {({ isActive }) => (
                    <>
                      <item.icon className={`w-4 h-4 flex-shrink-0 ${isActive ? 'text-amber-400' : 'text-slate-500'}`} />
                      <span className="flex-1">{t(item.labelKey)}</span>
                      {item.roles && user?.role !== 'owner' && <Lock className="w-3 h-3 text-slate-600" />}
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
  )
}
