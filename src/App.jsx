import React, { useEffect, useRef, useState } from 'react'
import { HashRouter, Routes, Route, Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { ToastProvider } from './components/Toast'
import { Sidebar } from './components/Sidebar'
import { PinOverlay } from './components/PinOverlay'
import { PinGateHost } from './components/PinGateHost'
import { ApprovalToasts } from './components/ApprovalToasts'
import { useAuthStore } from './store/authStore'
import { useSettingsStore } from './store/settingsStore'
import { useT } from './hooks/useT'
import { Login } from './screens/Login'
import { PinScreen } from './screens/PinScreen'
import { Activation } from './screens/Activation'
import { Dashboard } from './screens/Dashboard'
import { TablesScreen } from './screens/TablesScreen'
import { PosScreen } from './screens/PosScreen'
import { ServiceBoard } from './screens/ServiceBoard'
import { BarStock } from './screens/BarStock'
import { NtpStock } from './screens/NtpStock'
import { TpStock } from './screens/TpStock'
import { KitchenStock } from './screens/KitchenStock'
import { Purchases } from './screens/Purchases'
import { PurchaseHistory } from './screens/PurchaseHistory'
import { Suppliers } from './screens/Suppliers'
import { Expenses } from './screens/Expenses'
import { TaskAssignment } from './screens/TaskAssignment'
import { Reports } from './screens/Reports'
import { Users } from './screens/Users'
import { Settings } from './screens/Settings'
import { Backup } from './screens/Backup'
import { MenuItems } from './screens/MenuItems'
import { Recipes } from './screens/Recipes'
import { ExciseRegister } from './screens/ExciseRegister'
import { DailyReport } from './screens/DailyReport'
import { Khata } from './screens/Khata'
import { Import } from './screens/Import'
import { ErrorBoundary } from './components/ErrorBoundary'
import { LanBanner } from './components/LanBanner'
import { ShiftHandover } from './components/ShiftHandover'
import ContactSupport from './screens/ContactSupport'
import Diagnostics from './screens/Diagnostics'
import Documentation from './screens/Documentation'
import AboutDialog from './components/AboutDialog'

function AppShell() {
  const location = useLocation()
  const navigate = useNavigate()
  const { refreshSession, isSessionValid, user, updateLastActivity } = useAuthStore()
  const { settings } = useSettingsStore()
  const [showPinOverlay, setShowPinOverlay] = useState(false)
  const [showAboutDialog, setShowAboutDialog] = useState(false)

  useEffect(() => {
    // Help menu IPC listeners
    const handleShowAboutDialog = () => {
      setShowAboutDialog(true)
    }
    const handleShowUserGuide = () => {
      navigate('/documentation')
    }
    const handleShowContactSupport = () => {
      navigate('/support')
    }
    const handleShowDiagnostics = () => {
      navigate('/diagnostics')
    }

    window.api.onShowAboutDialog?.(handleShowAboutDialog)
    window.api.onShowUserGuide?.(handleShowUserGuide)
    window.api.onShowContactSupport?.(handleShowContactSupport)
    window.api.onShowDiagnostics?.(handleShowDiagnostics)

    return () => {
      // Cleanup listeners if needed
    }
  }, [navigate])

  useEffect(() => {
    // Refresh session on navigation if valid
    if (isSessionValid()) {
      const timeoutHours = parseInt(settings?.session_timeout_hours || '24')
      refreshSession(timeoutHours)
    }
    
    // Update last activity on navigation
    updateLastActivity()
  }, [location.pathname, refreshSession, isSessionValid, updateLastActivity, user, settings])

  // Perm grants made while a session is live should take effect without a
  // re-login — re-resolve the map whenever the window regains focus (cheap
  // single-row IPC; no-ops for owner and signed-out states).
  useEffect(() => {
    const onFocus = () => useAuthStore.getState().refreshPerms()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [])

  // Idle detection - track user activity. Throttled: mousemove fires every
  // frame — a localStorage write per event is needless churn.
  const lastActivityWrite = useRef(0)
  useEffect(() => {
    const handleActivity = () => {
      const now = Date.now()
      if (now - lastActivityWrite.current < 1000) return
      lastActivityWrite.current = now
      updateLastActivity()
    }

    const events = ['mousemove', 'keydown', 'click', 'scroll', 'touchstart']
    events.forEach(event => {
      window.addEventListener(event, handleActivity)
    })

    return () => {
      events.forEach(event => {
        window.removeEventListener(event, handleActivity)
      })
    }
  }, [updateLastActivity])

  // Lock screen after idle detection
  useEffect(() => {
    const lockScreenAfterIdle = settings?.lock_screen_after_idle === 'true'
    
    if (!lockScreenAfterIdle || !user) return

    const checkIdle = () => {
      const lastActivity = parseInt(localStorage.getItem('samindra_last_activity') || '0')
      const now = Date.now()
      const idleThreshold = 15 * 60 * 1000 // 15 minutes
      
      if (now - lastActivity > idleThreshold && !showPinOverlay) {
        setShowPinOverlay(true)
      }
    }

    const interval = setInterval(checkIdle, 10000) // Check every 10 seconds

    return () => clearInterval(interval)
  }, [settings, user, showPinOverlay])

  // Listen for window resume event
  useEffect(() => {
    const requirePinOnResume = settings?.require_pin_on_resume === 'true'
    
    if (requirePinOnResume && user) {
      const handleWindowResumed = (data) => {
        setShowPinOverlay(true)
      }
      
      const off = window.api.onWindowResumed?.(handleWindowResumed)

      return () => { if (typeof off === 'function') off() }
    }
  }, [settings, user])

  // POS is a dedicated billing workspace — hide the global sidebar so the
  // menu/cart get full width. Sidebar stays on /tables and management screens.
  const isPosRoute = location.pathname.startsWith('/pos/')

  return (
    <>
      <LanBanner />
      <div className="flex h-dvh overflow-hidden bg-gray-50">
      {!isPosRoute && <Sidebar />}
      <div className="flex-1 flex flex-col overflow-hidden">
        <Outlet />
      </div>
      {/* Shift follows the login — takeover/start prompts for owner/manager.
          Mounted BEFORE PinOverlay so the lock screen covers these prompts. */}
      <ShiftHandover />
      <PinOverlay 
        visible={showPinOverlay} 
        onDismiss={() => setShowPinOverlay(false)} 
      />
      <PinGateHost />
      {showAboutDialog && <AboutDialog onClose={() => setShowAboutDialog(false)} />}
      </div>
    </>
  )
}

function AuthGuard({ children, loginPath = '/login' }) {
  const { user, isSessionValid } = useAuthStore()
  if (!user) return <Navigate to={loginPath} replace />
  if (!isSessionValid()) return <Navigate to="/pin" replace />
  return children
}

function RoleGuard({ roles, perm, children }) {
  const { user, permOf } = useAuthStore()
  const t = useT()
  // Effective perm wins over the static role list in BOTH directions:
  // 0 hides a screen the role would see, 1/2 opens a screen the role lacks
  // (explicit owner grant). Roles prop is the fallback for un-keyed screens.
  const eff = perm ? permOf(perm) : null
  const denied = (perm && eff === 0) ||
    (roles && !roles.includes(user?.role) && !(perm && eff !== 0))
  if (denied) {
    return (
      <div className="flex items-center justify-center h-full">
        <div className="text-center">
          <div className="text-4xl mb-3">🔒</div>
          <h2 className="text-lg font-bold text-gray-900">{t('common.accessDenied')}</h2>
          <p className="text-sm text-gray-500 mt-1">{t('common.noPermission')}</p>
        </div>
      </div>
    )
  }
  return children
}

// Landing route per role — kitchen/bar staff land on their service board
// (they have no dashboard access per the documented matrix).
function RoleLanding() {
  const { user, can } = useAuthStore()
  // Ordered fallbacks — first allowed screen wins. Kitchen/bar staff keep
  // their service-board landing; a role denied its usual screen (per-user
  // override) walks down this list to the next screen it CAN open.
  const candidates = [
    user?.role === 'kitchen' && can('screen.service') && '/kitchen',
    user?.role === 'bar' && can('screen.service') && '/bar',
    user?.role === 'waiter' && can('screen.tables') && '/tables',
    can('screen.dashboard') && '/dashboard',
    can('screen.pos') && '/tables',          // POS workspace opens via tables
    can('screen.service') && '/kitchen',
    can('screen.khata') && '/khata',
    can('screen.reports') && '/reports',
    can('screen.daily_register') && '/daily-report',
    can('screen.settings') && '/settings',
  ]
  return <Navigate to={candidates.find(Boolean) || '/tables'} replace />
}

// Wrap a screen element in ErrorBoundary + RoleGuard per the documented
// 5-role permission matrix (docs/product-docs/04-USER-ROLES-PERMISSIONS.md §2).
// `perm` = the screen.* catalog key — a user override can widen or narrow
// access beyond their role preset.
function guarded(roles, element, perm) {
  return (
    <RoleGuard roles={roles} perm={perm}>
      <ErrorBoundary>{element}</ErrorBoundary>
    </RoleGuard>
  )
}

function AppLoader() {
  const { setLoading } = useAuthStore()
  const { loadSettings } = useSettingsStore()
  const [isSetup, setIsSetup] = useState(null)
  const [skipSetup, setSkipSetup] = useState(false)
  const [checking, setChecking] = useState(true)
  // Cold-launch landing for an unauthenticated boot. PIN pad when any
  // active user has a PIN set (password stays reachable via PinScreen's
  // "Login with password" link); otherwise the password form — covers
  // fresh installs and owners who skipped PIN in the setup wizard.
  const [loginPath, setLoginPath] = useState('/login')
  const [licenseChecked, setLicenseChecked] = useState(false)
  const [licenseValid, setLicenseValid] = useState(false)
  // Init reached a dead end (host unreachable / timed-out calls) — renders
  // the retry screen instead of an infinite spinner. initAttempt re-runs init.
  const [initError, setInitError] = useState(false)
  const [initAttempt, setInitAttempt] = useState(0)

  useEffect(() => {
    // Always reset last_activity on startup — prevents idle lock firing immediately
    // if the app was previously shut down without a clean exit
    localStorage.setItem('samindra_last_activity', Date.now().toString())
  }, [])

  // Bounded await — a dead/unreachable host must never leave init (and the
  // whole app) spinning forever. Resolves `fallback` after `ms`.
  const withTimeout = (p, ms, fallback) =>
    Promise.race([p, new Promise(res => setTimeout(() => res(fallback), ms))])

  useEffect(() => {
    const init = async () => {
      try {
        // Check license first with timeout. Fail CLOSED — but the reg.exe
        // fallback in getStatus can legitimately exceed 5s on a slow machine,
        // so a timeout must NOT immediately resolve 'expired': retry once
        // (also bounded) and only declare expired if the real status says so.
        let licenseStatus = await withTimeout(
          window.api.license.getStatus(), 5000, { status: '__timeout__' })
        if (licenseStatus.status === '__timeout__') {
          licenseStatus = await withTimeout(
            window.api.license.getStatus(), 8000, { status: '__timeout__' })
        }
        if (licenseStatus.status === '__timeout__') {
          // Host unreachable — don't guess expired (a licensed client must
          // not land on Activation just because the counter PC is off).
          setLicenseChecked(true)
          setInitError(true)
          setLoading(false); setChecking(false)
          return
        }
        const isValid = licenseStatus.status === 'activated'
        setLicenseValid(isValid)
        setLicenseChecked(true)

        // Continue with app initialization regardless of license status
        // (activation screen will be shown in render if not activated)

        // No auto-login: every fresh launch requires email + password once.
        // PIN covers everything after — idle lock, resume, session expiry.
        const setup = await withTimeout(
          window.api.auth.isSetupComplete(), 8000, '__timeout__')
        if (setup === '__timeout__') {
          setInitError(true)
          setLoading(false); setChecking(false)
          return
        }

        // Verify setup by checking if users exist (backup check)
        let setupComplete = false
        if (!setup) {
          const usersRes = await withTimeout(
            window.api.auth.getActiveUsers(), 8000, { success: false })
          setupComplete = !!(usersRes && usersRes.success && usersRes.users.length > 0)
        } else {
          setupComplete = true
        }

        setIsSetup(setupComplete)
        if (setupComplete) {
          await withTimeout(loadSettings(), 8000, null)
          const usersRes = await withTimeout(
            window.api.auth.getActiveUsers(), 8000, { success: false })
          if (usersRes && usersRes.success && usersRes.users.some(u => u.has_pin)) {
            setLoginPath('/pin')
          }
        }
      } catch (e) {
        // A rejected invoke on a LAN client IS the host being down — show
        // the unreachable screen with retry rather than dumping the user on
        // a login that can't work either.
        console.error('Init error:', e)
        setInitError(true)
        setLicenseChecked(true)
      }
      setLoading(false)
      setChecking(false)
    }
    init()
  }, [initAttempt])

  if (!licenseChecked) return (
    <div className="min-h-dvh flex items-center justify-center bg-gray-50">
      <div className="flex flex-col items-center gap-3">
        <div className="w-10 h-10 bg-amber-500 rounded-xl flex items-center justify-center">
          <span className="text-white text-xl">🍷</span>
        </div>
        <div className="w-6 h-6 border-2 border-amber-500/30 border-t-amber-500 rounded-full animate-spin" />
        <span className="text-sm text-gray-500">Loading HotelBarDost…</span>
      </div>
    </div>
  )

  if (initError) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-gray-50">
        <div className="flex flex-col items-center gap-3 max-w-sm text-center px-6">
          <div className="w-10 h-10 bg-amber-500 rounded-xl flex items-center justify-center">
            <span className="text-white text-xl">🍷</span>
          </div>
          <h2 className="text-lg font-bold text-gray-900">Can't reach the host PC</h2>
          <p className="text-sm text-gray-500">
            The counter computer is off, asleep, or unreachable on the network.
            Turn it on and make sure this PC is on the same network, then retry.
          </p>
          <button
            onClick={() => { setInitError(false); setChecking(true); setLicenseChecked(false); setInitAttempt(a => a + 1) }}
            className="mt-2 px-6 py-2.5 bg-amber-500 hover:bg-amber-600 text-white rounded-lg text-sm font-bold transition-colors"
          >
            Retry
          </button>
        </div>
      </div>
    )
  }

  if (!licenseValid) {
    return <Activation onActivated={() => setLicenseValid(true)} />
  }

  if (checking) return (
    <div className="min-h-dvh flex items-center justify-center bg-gray-50">
      <div className="flex flex-col items-center gap-3">
        <div className="w-10 h-10 bg-amber-500 rounded-xl flex items-center justify-center">
          <span className="text-white text-xl">🍷</span>
        </div>
        <div className="w-6 h-6 border-2 border-amber-500/30 border-t-amber-500 rounded-full animate-spin" />
        <span className="text-sm text-gray-500">Loading HotelBarDost…</span>
      </div>
    </div>
  )

  return (
    <HashRouter>
      <Routes>
        <Route path="/login" element={<Login isSetup={isSetup || skipSetup} onSkipSetup={() => setSkipSetup(true)} />} />
        <Route path="/pin" element={<PinScreen />} />
        <Route path="/" element={<AuthGuard loginPath={loginPath}><AppShell /></AuthGuard>}>
          <Route index element={<RoleLanding />} />
          <Route path="dashboard" element={guarded(['owner','manager','cashier'], <Dashboard />, 'screen.dashboard')} />
          <Route path="tables" element={guarded(['owner','manager','cashier','waiter'], <TablesScreen />, 'screen.tables')} />
          <Route path="pos/table/:tableId" element={guarded(['owner','manager','cashier','waiter'], <PosScreen />, 'screen.pos')} />
          <Route path="pos/quick/:quickType" element={guarded(['owner','manager','cashier','waiter'], <PosScreen />, 'screen.pos')} />
          <Route path="kitchen" element={guarded(['owner','manager','cashier','kitchen','bar'], <ServiceBoard />, 'screen.service')} />
          <Route path="bar" element={guarded(['owner','manager','cashier','kitchen','bar'], <ServiceBoard />, 'screen.service')} />
          <Route path="history" element={guarded(['owner','manager','cashier','kitchen','bar'], <ServiceBoard />, 'screen.service')} />
          <Route path="khata" element={guarded(['owner','manager','cashier'], <Khata />, 'screen.khata')} />
          <Route path="bar-stock" element={guarded(['owner','manager'], <BarStock />, 'screen.bar_stock')} />
          <Route path="ntp-stock" element={guarded(['owner','manager'], <NtpStock />, 'screen.ntp')} />
          <Route path="tp-stock" element={guarded(['owner','manager'], <TpStock />, 'screen.tp')} />
          <Route path="kitchen-stock" element={guarded(['owner','manager'], <KitchenStock />, 'screen.kitchen_stock')} />
          <Route path="purchase-history" element={guarded(['owner','manager'], <PurchaseHistory />, 'screen.purchase_history')} />
          <Route path="suppliers" element={guarded(['owner','manager'], <Suppliers />, 'screen.suppliers')} />
          <Route path="purchases" element={guarded(['owner','manager'], <Purchases />, 'screen.purchases')} />
          <Route path="expenses" element={guarded(['owner','manager','cashier'], <Expenses />, 'screen.expenses')} />
          <Route path="tasks" element={guarded(['owner','manager'], <TaskAssignment />, 'screen.tasks')} />
          <Route path="reports" element={guarded(['owner','manager','cashier'], <Reports />, 'screen.reports')} />
          <Route path="import" element={guarded(['owner','manager'], <Import />, 'screen.import')} />
          <Route path="recipes" element={guarded(['owner','manager'], <Recipes />, 'screen.recipes')} />
          <Route path="menu" element={guarded(['owner','manager'], <MenuItems />, 'screen.menu')} />
          <Route path="users" element={guarded(['owner','manager'], <Users />, 'screen.users')} />
          <Route path="settings" element={guarded(['owner'], <Settings />, 'screen.settings')} />
          <Route path="backup" element={guarded(['owner'], <Backup />, 'screen.backup')} />
          <Route path="excise" element={guarded(['owner','manager'], <ExciseRegister />, 'screen.excise')} />
          <Route path="daily-report" element={guarded(['owner','manager'], <DailyReport />, 'screen.daily_register')} />
          <Route path="support" element={<ErrorBoundary><ContactSupport /></ErrorBoundary>} />
          <Route path="diagnostics" element={guarded(['owner','manager'], <Diagnostics />, 'screen.diagnostics')} />
          <Route path="documentation" element={<ErrorBoundary><Documentation /></ErrorBoundary>} />
        </Route>
        <Route path="*" element={
          isSetup === false ? <Navigate to="/login" replace /> : <RoleLanding />
        } />
      </Routes>
    </HashRouter>
  )
}

export default function App() {
  return (
    <ToastProvider>
      <ApprovalToasts />
      <AppLoader />
    </ToastProvider>
  )
}
