import React, { useEffect, useRef, useState } from 'react'
import { HashRouter, Routes, Route, Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { ToastProvider } from './components/Toast'
import { Sidebar } from './components/Sidebar'
import { PinOverlay } from './components/PinOverlay'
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
import { DailyReport } from './screens/DailyReport'
import { KitchenStock } from './screens/KitchenStock'
import { Purchases } from './screens/Purchases'
import { PurchaseHistory } from './screens/PurchaseHistory'
import { Expenses } from './screens/Expenses'
import { Reports } from './screens/Reports'
import { Users } from './screens/Users'
import { Settings } from './screens/Settings'
import { Backup } from './screens/Backup'
import { MenuItems } from './screens/MenuItems'
import { Recipes } from './screens/Recipes'
import { ExciseRegister } from './screens/ExciseRegister'
import { Khata } from './screens/Khata'
import { Import } from './screens/Import'
import { ErrorBoundary } from './components/ErrorBoundary'
import ContactSupport from './screens/ContactSupport'
import Diagnostics from './screens/Diagnostics'
import Documentation from './screens/Documentation'
import AboutDialog from './components/AboutDialog'
import { ShiftHandover } from './components/ShiftHandover'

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
    <div className="flex h-screen overflow-hidden bg-gray-50">
      {!isPosRoute && <Sidebar />}
      <div className="flex-1 flex flex-col overflow-hidden">
        <Outlet />
      </div>
      {/* Shift follows the login — takeover/start prompts for owner/manager.
          Mounted BEFORE PinOverlay so the z-50 lock screen covers these
          prompts when the app locks, not the other way around. */}
      <ShiftHandover />
      <PinOverlay
        visible={showPinOverlay}
        onDismiss={() => setShowPinOverlay(false)}
      />
      {showAboutDialog && <AboutDialog onClose={() => setShowAboutDialog(false)} />}
    </div>
  )
}

function AuthGuard({ children, loginPath = '/login' }) {
  const { user, isSessionValid } = useAuthStore()
  if (!user) return <Navigate to={loginPath} replace />
  if (!isSessionValid()) return <Navigate to="/pin" replace />
  return children
}

function RoleGuard({ roles, children }) {
  const { user } = useAuthStore()
  const t = useT()
  if (roles && !roles.includes(user?.role)) {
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

// Business-mode route map — a route hidden by business_mode bounces to
// RoleLanding instead of rendering (sidebar hides the nav item; this keeps
// the URL itself unreachable).
const MODE_HIDDEN_ROUTES = {
  '/bar': 'restaurant', '/bar-stock': 'restaurant', '/ntp-stock': 'restaurant',
  '/tp-stock': 'restaurant', '/daily-report': 'restaurant', '/excise': 'restaurant',
  '/kitchen': 'bar', '/recipes': 'bar', '/kitchen-stock': 'bar',
}
function ModeGuard({ path, children }) {
  const mode = useSettingsStore(s => s.businessMode())
  if (MODE_HIDDEN_ROUTES[path] === mode) return <Navigate to="/" replace />
  return children
}

// Landing route per role — kitchen/bar staff land on their service board
// (they have no dashboard access per the documented matrix). When the
// business mode hides their board they land on /history (their role's
// remaining screen).
function RoleLanding() {
  const { user } = useAuthStore()
  const mode = useSettingsStore(s => s.businessMode())
  const landing = { kitchen: '/kitchen', bar: '/bar' }
  let to = landing[user?.role] || '/dashboard'
  if (MODE_HIDDEN_ROUTES[to] === mode) to = '/history'
  return <Navigate to={to} replace />
}

// Wrap a screen element in ErrorBoundary + RoleGuard per the documented
// 5-role permission matrix (docs/product-docs/04-USER-ROLES-PERMISSIONS.md §2).
function guarded(roles, element) {
  return (
    <RoleGuard roles={roles}>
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

  useEffect(() => {
    // Always reset last_activity on startup — prevents idle lock firing immediately
    // if the app was previously shut down without a clean exit
    localStorage.setItem('samindra_last_activity', Date.now().toString())
  }, [])

  useEffect(() => {
    const init = async () => {
      try {
        // Check license first with timeout. Fail CLOSED — but the reg.exe
        // fallback in getStatus can legitimately exceed 5s on a slow machine,
        // so a timeout must NOT immediately resolve 'expired': retry once
        // uncapped and only declare expired if the real status says so.
        let licenseStatus = await Promise.race([
          window.api.license.getStatus(),
          new Promise(resolve =>
            setTimeout(() => resolve({ status: '__timeout__' }), 5000)
          )
        ])
        if (licenseStatus.status === '__timeout__') {
          try { licenseStatus = await window.api.license.getStatus() }
          catch { licenseStatus = { status: 'expired' } }
        }
        const isValid = licenseStatus.status === 'activated'
        setLicenseValid(isValid)
        setLicenseChecked(true)

        // Continue with app initialization regardless of license status
        // (activation screen will be shown in render if not activated)

        // No auto-login: every fresh launch requires email + password once.
        // PIN covers everything after — idle lock, resume, session expiry.
        const setup = await window.api.auth.isSetupComplete()
        
        // Verify setup by checking if users exist (backup check)
        let setupComplete = false
        if (!setup) {
          const usersRes = await window.api.auth.getActiveUsers()
          if (usersRes.success && usersRes.users.length > 0) {
            // Users exist but flag is wrong, fix it
            setupComplete = true
          } else {
            setupComplete = false
          }
        } else {
          setupComplete = true
        }

        setIsSetup(setupComplete)
        if (setupComplete) {
          await loadSettings()
          const usersRes = await window.api.auth.getActiveUsers()
          if (usersRes.success && usersRes.users.some(u => u.has_pin)) {
            setLoginPath('/pin')
          }
        }
      } catch (e) {
        console.error('Init error:', e)
      }
      setLoading(false)
      setChecking(false)
    }
    init()
  }, [])

  if (!licenseChecked) return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50">
      <div className="flex flex-col items-center gap-3">
        <div className="w-10 h-10 bg-amber-500 rounded-xl flex items-center justify-center">
          <span className="text-white text-xl">🍷</span>
        </div>
        <div className="w-6 h-6 border-2 border-amber-500/30 border-t-amber-500 rounded-full animate-spin" />
        <span className="text-sm text-gray-500">Loading HotelBarDost…</span>
      </div>
    </div>
  )

  if (!licenseValid) {
    return <Activation onActivated={() => setLicenseValid(true)} />
  }

  if (checking) return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50">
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
          <Route path="dashboard" element={guarded(['owner','manager','cashier'], <Dashboard />)} />
          <Route path="tables" element={guarded(['owner','manager','cashier'], <TablesScreen />)} />
          <Route path="pos/table/:tableId" element={guarded(['owner','manager','cashier'], <PosScreen />)} />
          <Route path="pos/quick/:quickType" element={guarded(['owner','manager','cashier'], <PosScreen />)} />
          <Route path="kitchen" element={guarded(['owner','manager','cashier','kitchen'], <ModeGuard path="/kitchen"><ServiceBoard key="kitchen" /></ModeGuard>)} />
          <Route path="bar" element={guarded(['owner','manager','cashier','bar'], <ModeGuard path="/bar"><ServiceBoard key="bar" /></ModeGuard>)} />
          <Route path="history" element={guarded(['owner','manager','cashier','kitchen','bar'], <ServiceBoard key="history" />)} />
          <Route path="khata" element={guarded(['owner','manager','cashier'], <Khata />)} />
          <Route path="bar-stock" element={guarded(['owner','manager'], <ModeGuard path="/bar-stock"><BarStock /></ModeGuard>)} />
<Route path="ntp-stock" element={guarded(['owner','manager'], <ModeGuard path="/ntp-stock"><NtpStock /></ModeGuard>)} />
<Route path="tp-stock" element={guarded(['owner','manager'], <ModeGuard path="/tp-stock"><TpStock /></ModeGuard>)} />
          <Route path="daily-report" element={guarded(['owner','manager'], <ModeGuard path="/daily-report"><DailyReport /></ModeGuard>)} />
          <Route path="kitchen-stock" element={guarded(['owner','manager'], <ModeGuard path="/kitchen-stock"><KitchenStock /></ModeGuard>)} />
          <Route path="purchase-history" element={guarded(['owner','manager'], <PurchaseHistory />)} />
          <Route path="purchases" element={guarded(['owner','manager'], <Purchases />)} />
          <Route path="expenses" element={guarded(['owner','manager','cashier'], <Expenses />)} />
          <Route path="reports" element={guarded(['owner','manager','cashier'], <Reports />)} />
          <Route path="import" element={guarded(['owner','manager'], <Import />)} />
          <Route path="recipes" element={guarded(['owner','manager'], <ModeGuard path="/recipes"><Recipes /></ModeGuard>)} />
          <Route path="menu" element={guarded(['owner','manager'], <MenuItems />)} />
          <Route path="users" element={guarded(['owner','manager'], <Users />)} />
          <Route path="settings" element={guarded(['owner'], <Settings />)} />
          <Route path="backup" element={guarded(['owner'], <Backup />)} />
          <Route path="excise" element={guarded(['owner','manager'], <ModeGuard path="/excise"><ExciseRegister /></ModeGuard>)} />
          <Route path="support" element={<ErrorBoundary><ContactSupport /></ErrorBoundary>} />
          <Route path="diagnostics" element={guarded(['owner','manager'], <Diagnostics />)} />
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
      <AppLoader />
    </ToastProvider>
  )
}
