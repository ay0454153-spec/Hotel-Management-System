import React, { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { UtensilsCrossed, ArrowLeft, Delete, Lock } from 'lucide-react'
import { useAuthStore } from '../store/authStore'
import { useSettingsStore } from '../store/settingsStore'
import { useToast } from '../components/Toast'
import { useT } from '../hooks/useT'

const ROLE_COLORS = {
  owner: 'bg-amber-500',
  manager: 'bg-blue-500',
  cashier: 'bg-emerald-500',
  kitchen: 'bg-orange-500',
  bar: 'bg-purple-500',
}

const ROLE_LABELS = {
  owner: 'Owner',
  manager: 'Manager',
  cashier: 'Cashier',
  kitchen: 'Kitchen',
  bar: 'Bar',
}

// Desktop PIN pad is for till staff only — waiters log in on their phones,
// kitchen/bar staff on the service board. Everyone else reaches the app
// through "Login with password" in the header.
const DESKTOP_ROLES = new Set(['owner', 'manager', 'cashier'])

export function PinScreen() {
  const navigate = useNavigate()
  const { setUser, saveSession } = useAuthStore()
  const { settings } = useSettingsStore()
  const toast = useToast()
  const t = useT()

  const [users, setUsers] = useState([])
  const [selectedUser, setSelectedUser] = useState(null)
  const [pin, setPin] = useState('')
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [wrongAttempts, setWrongAttempts] = useState(0)
  const [lockedUntil, setLockedUntil] = useState(null)
  const [showPasswordLogin, setShowPasswordLogin] = useState(false)
  const [forgotMode, setForgotMode] = useState(null) // 'pin' | 'password' | null
  const [shake, setShake] = useState(false)

  const restaurantName = settings?.restaurant_name || 'HotelBarDost POS'
  const restaurantLogo = settings?.last_restaurant_logo || '🍷'

  useEffect(() => {
    loadUsers()
  }, [])

  useEffect(() => {
    if (lockedUntil) {
      const interval = setInterval(() => {
        if (Date.now() > lockedUntil) {
          setLockedUntil(null)
          setWrongAttempts(0)
        }
      }, 1000)
      return () => clearInterval(interval)
    }
  }, [lockedUntil])

  const loadUsers = async () => {
    try {
      const res = await window.api.auth.getActiveUsers()
      if (res.success) {
        const desktop = (res.users || []).filter(u => DESKTOP_ROLES.has(u.role))
        setUsers(desktop)
        // No till-staff PIN users (e.g. roster is all waiters) — an empty
        // grid is a dead end, so go straight to password login.
        if (!desktop.length) setShowPasswordLogin(true)
      }
    } catch (e) {
      console.error('Failed to load users:', e)
    } finally {
      setLoading(false)
    }
  }

  const getGreeting = () => {
    const hour = new Date().getHours()
    if (hour < 12) return t('pin.goodMorning')
    if (hour < 17) return t('pin.goodAfternoon')
    return t('pin.goodEvening')
  }

  const handleUserSelect = (user) => {
    if (lockedUntil) return
    setSelectedUser(user)
    setPin('')
  }

  const handlePinDigit = (digit) => {
    if (lockedUntil) return
    // Functional guard — rapid keyboard repeats must not overshoot 4 digits
    // (the stale-closure length check could let 2 keys land on len 3).
    setPin(p => (p.length >= 4 ? p : p + digit))
  }

  const handleBackspace = () => {
    setPin(p => p.slice(0, -1))
  }

  const handleClear = () => {
    setPin('')
  }

  // Keyboard entry — digits fill the PIN, Backspace erases, Escape deselects
  // the user. Auto-submits at 4 digits via the effect below.
  useEffect(() => {
    if (!selectedUser || lockedUntil || submitting) return
    const onKey = (e) => {
      if (/^\d$/.test(e.key)) { e.preventDefault(); handlePinDigit(e.key) }
      else if (e.key === 'Backspace') { e.preventDefault(); handleBackspace() }
      else if (e.key === 'Escape') { e.preventDefault(); setSelectedUser(null); setPin('') }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selectedUser, lockedUntil, submitting])

  useEffect(() => {
    if (pin.length === 4 && selectedUser) {
      submitPin()
    }
  }, [pin, selectedUser])

  const submitPin = async () => {
    if (!selectedUser || pin.length !== 4) return

    setSubmitting(true)
    try {
      const res = await window.api.auth.loginWithPin({ userId: selectedUser.id, pin })
      if (res.success) {
        setUser(res.user)
        saveSession(res.user, restaurantName, parseInt(settings?.session_timeout_hours || '24'))
        navigate('/dashboard')
      } else {
        setShake(true)
        setTimeout(() => setShake(false), 500)
        toast.error(t(res.error === 'Incorrect PIN' ? 'pin.incorrectPin' : res.error === 'PIN not set. Please login with password.' ? 'pin.pinNotSet' : 'toast.error'))
        setPin('')
        setWrongAttempts(a => a + 1)
        if (wrongAttempts + 1 >= 5) {
          setLockedUntil(Date.now() + 30000) // 30 seconds
        }
      }
    } catch (e) {
      toast.error(e.message)
    } finally {
      setSubmitting(false)
    }
  }

  const getInitials = (name) => {
    return name.split(' ').map(n => n[0]).join('').toUpperCase().slice(0, 2)
  }

  if (loading) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-gradient-to-br from-gray-50 to-amber-50">
        <div className="flex flex-col items-center gap-3">
          <div className="w-10 h-10 bg-amber-500 rounded-xl flex items-center justify-center">
            <span className="text-white text-xl">🍷</span>
          </div>
          <div className="w-6 h-6 border-2 border-amber-500/30 border-t-amber-500 rounded-full animate-spin" />
        </div>
      </div>
    )
  }

  if (showPasswordLogin) {
    return (
      <div className="min-h-dvh bg-gradient-to-br from-gray-50 to-amber-50 flex p-6 overflow-y-auto">
        <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm overflow-hidden m-auto">
          <div className="bg-gradient-to-r from-amber-500 to-amber-600 px-8 py-6">
            <button onClick={() => setShowPasswordLogin(false)} className="text-white/80 hover:text-white mb-2 flex items-center gap-1 text-sm">
              <ArrowLeft className="w-4 h-4" /> {t('pin.backToPin')}
            </button>
            <div className="text-white font-extrabold text-xl">{restaurantName}</div>
          </div>
          <PasswordLogin
            onLogin={(user) => {
              setUser(user)
              saveSession(user, restaurantName, parseInt(settings?.session_timeout_hours || '24'))
              navigate('/dashboard')
            }}
            onForgot={() => { setShowPasswordLogin(false); setForgotMode('password') }}
          />
        </div>
      </div>
    )
  }

  if (forgotMode) {
    return (
      <div className="min-h-dvh bg-gradient-to-br from-gray-50 to-amber-50 flex p-6 overflow-y-auto">
        <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm overflow-hidden m-auto">
          <div className="bg-gradient-to-r from-amber-500 to-amber-600 px-8 py-6">
            <button onClick={() => setForgotMode(null)} className="text-white/80 hover:text-white mb-2 flex items-center gap-1 text-sm">
              <ArrowLeft className="w-4 h-4" /> {t('pin.backToPin')}
            </button>
            <div className="text-white font-extrabold text-xl">
              {forgotMode === 'pin' ? t('pin.resetPinTitle') : t('pin.resetPasswordTitle')}
            </div>
          </div>
          {forgotMode === 'pin'
            ? <ForgotPin onDone={() => setForgotMode(null)} />
            : <ForgotPassword onDone={() => setForgotMode(null)} />}
        </div>
      </div>
    )
  }

  const lockoutSeconds = lockedUntil ? Math.ceil((lockedUntil - Date.now()) / 1000) : 0

  return (
    <div className="min-h-dvh bg-gradient-to-br from-gray-50 to-amber-50 flex flex-col">
      {/* Header */}
      <div className="bg-white border-b border-gray-200 px-3 sm:px-6 py-4">
        <div className="max-w-4xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-amber-100 rounded-xl flex items-center justify-center text-2xl">
              {restaurantLogo}
            </div>
            <div>
              <h1 className="text-lg font-bold text-gray-900">{restaurantName}</h1>
              <p className="text-xs text-gray-500">{getGreeting()}</p>
            </div>
          </div>
          <button
            onClick={() => setShowPasswordLogin(true)}
            className="text-sm text-amber-600 hover:text-amber-700 font-medium"
          >
            {t('pin.loginWithPassword')}
          </button>
        </div>
      </div>

      {/* Main Content — scrolls internally when window is small (root is overflow:hidden) */}
      <div className="flex-1 overflow-y-auto p-6 flex">
        <div className="w-full max-w-4xl m-auto">
          <h2 className="text-2xl font-bold text-gray-900 text-center mb-2">{t('pin.title')}</h2>
          <p className="text-gray-500 text-center mb-8">{t('pin.subtitle')}</p>

          {/* Staff Grid */}
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 mb-8">
            {users.map(user => (
              <button
                key={user.id}
                onClick={() => handleUserSelect(user)}
                disabled={lockedUntil}
                className={`relative p-4 rounded-2xl border-2 transition-all ${
                  selectedUser?.id === user.id
                    ? 'border-amber-500 bg-amber-50 ring-2 ring-amber-200'
                    : 'border-gray-200 bg-white hover:border-amber-300 hover:shadow-md'
                } ${lockedUntil ? 'opacity-50 cursor-not-allowed' : ''}`}
              >
                <div className={`w-16 h-16 rounded-full ${ROLE_COLORS[user.role] || 'bg-gray-500'} flex items-center justify-center text-white text-xl font-bold mx-auto mb-3`}>
                  {getInitials(user.name)}
                </div>
                <div className="font-semibold text-gray-900 text-sm truncate">{user.name}</div>
                <div className="text-xs text-gray-500 capitalize">{ROLE_LABELS[user.role] || user.role}</div>
                {user.has_pin && (
                  <div className="absolute top-2 right-2 w-5 h-5 bg-emerald-500 rounded-full flex items-center justify-center">
                    <Lock className="w-3 h-3 text-white" />
                  </div>
                )}
              </button>
            ))}
          </div>

          {/* PIN Pad */}
          {selectedUser && (
            <div className="max-w-xs mx-auto">
              <div className="text-center mb-4">
                <p className="text-sm text-gray-600 mb-2">{t('pin.enterPinFor')} {selectedUser.name}</p>
                <div className={`flex justify-center gap-3 ${shake ? 'animate-shake' : ''}`}>
                  {[0, 1, 2, 3].map(i => (
                    <div
                      key={i}
                      className={`w-12 h-12 rounded-full border-2 flex items-center justify-center transition-all ${
                        i < pin.length
                          ? 'border-amber-500 bg-amber-500'
                          : 'border-gray-300 bg-white'
                      }`}
                    >
                      {i < pin.length && <div className="w-3 h-3 bg-white rounded-full" />}
                    </div>
                  ))}
                </div>
              </div>

              {lockedUntil && (
                <div className="text-center mb-4 p-3 bg-red-50 border border-red-200 rounded-xl">
                  <p className="text-sm text-red-700 font-medium">
                    {t('pin.tooManyAttempts')} {lockoutSeconds}{t('pin.seconds')}
                  </p>
                </div>
              )}

              <div className="grid grid-cols-3 gap-3">
                {[1, 2, 3, 4, 5, 6, 7, 8, 9].map(digit => (
                  <button
                    key={digit}
                    onClick={() => handlePinDigit(digit.toString())}
                    disabled={lockedUntil || submitting}
                    className="h-16 rounded-xl bg-white border-2 border-gray-200 hover:border-amber-400 hover:bg-amber-50 text-2xl font-bold text-gray-900 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {digit}
                  </button>
                ))}
                <button
                  onClick={handleClear}
                  disabled={lockedUntil || submitting || !pin}
                  className="h-16 rounded-xl bg-gray-100 border-2 border-gray-200 hover:border-gray-300 text-sm font-medium text-gray-600 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {t('common.clear')}
                </button>
                <button
                  onClick={() => handlePinDigit('0')}
                  disabled={lockedUntil || submitting}
                  className="h-16 rounded-xl bg-white border-2 border-gray-200 hover:border-amber-400 hover:bg-amber-50 text-2xl font-bold text-gray-900 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  0
                </button>
                <button
                  onClick={handleBackspace}
                  disabled={lockedUntil || submitting || !pin}
                  className="h-16 rounded-xl bg-gray-100 border-2 border-gray-200 hover:border-gray-300 flex items-center justify-center transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Delete className="w-5 h-5 text-gray-600" />
                </button>
              </div>

              <div className="flex items-center justify-between mt-4">
                <button
                  onClick={() => setSelectedUser(null)}
                  className="text-sm text-gray-500 hover:text-gray-700"
                >
                  {t('pin.cancel')}
                </button>
                <button
                  onClick={() => setForgotMode('pin')}
                  className="text-sm text-amber-600 hover:text-amber-700 font-medium"
                >
                  {t('pin.forgotPin')}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Footer */}
      <div className="bg-white border-t border-gray-200 px-3 sm:px-6 py-4">
        <div className="max-w-4xl mx-auto flex items-center justify-between text-xs text-gray-500">
          <div className="flex items-center gap-2">
            <UtensilsCrossed className="w-4 h-4" />
            <span className="font-semibold">HotelBarDost POS</span>
          </div>
          <span>v1.0.0</span>
        </div>
      </div>
    </div>
  )
}

function PasswordLogin({ onLogin, onForgot }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPwd, setShowPwd] = useState(false)
  const [loading, setLoading] = useState(false)
  const toast = useToast()
  const t = useT()

  const handleLogin = async (e) => {
    e.preventDefault()
    if (!email || !password) { toast.error(t('users.nameEmailRequired')); return }
    setLoading(true)
    try {
      const res = await window.api.auth.login({ email, password })
      if (!res.success) { toast.error(res.error); setLoading(false); return }
      onLogin(res.user)
    } catch (err) {
      toast.error(err.message)
      setLoading(false)
    }
  }

  return (
    <form onSubmit={handleLogin} className="px-8 py-6 space-y-4">
      <div>
        <label className="block text-xs font-semibold text-gray-700 mb-1.5">{t('common.email')}</label>
        <input
          type="email" required autoFocus
          className="w-full px-3 py-2.5 text-sm bg-gray-50 border border-gray-200 rounded-lg focus:border-amber-500 focus:ring-2 focus:ring-amber-100 outline-none transition-all"
          placeholder={t('login.emailPlaceholder')}
          value={email} onChange={e => setEmail(e.target.value)}
        />
      </div>
      <div>
        <label className="block text-xs font-semibold text-gray-700 mb-1.5">{t('common.password')}</label>
        <div className="relative">
          <input
            type={showPwd ? 'text' : 'password'} required
            className="w-full px-3 py-2.5 pr-10 text-sm bg-gray-50 border border-gray-200 rounded-lg focus:border-amber-500 focus:ring-2 focus:ring-amber-100 outline-none transition-all"
            placeholder={t('login.passwordPlaceholder')}
            value={password} onChange={e => setPassword(e.target.value)}
          />
          <button type="button" onClick={() => setShowPwd(!showPwd)} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600">
            {showPwd ? <Delete className="w-4 h-4" /> : <Delete className="w-4 h-4" />}
          </button>
        </div>
      </div>
      <button
        type="submit" disabled={loading}
        className="w-full py-2.5 bg-amber-500 hover:bg-amber-600 text-white rounded-lg text-sm font-bold transition-colors disabled:opacity-50"
      >
        {loading ? t('common.loading') : t('common.signIn')}
      </button>
      {onForgot && (
        <button
          type="button" onClick={onForgot}
          className="w-full text-center text-xs text-amber-600 hover:text-amber-700 font-medium"
        >
          {t('pin.forgotPassword')}
        </button>
      )}
    </form>
  )
}

// Forgot PIN — verify email + account password, then set a new PIN.
function ForgotPin({ onDone }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [newPin, setNewPin] = useState('')
  const [confirmPin, setConfirmPin] = useState('')
  const [loading, setLoading] = useState(false)
  const toast = useToast()
  const t = useT()

  const handleReset = async (e) => {
    e.preventDefault()
    if (!email || !password) { toast.error(t('users.nameEmailRequired')); return }
    if (!/^\d{4}$/.test(newPin)) { toast.error(t('pin.pinMustBe4Digits')); return }
    if (newPin !== confirmPin) { toast.error(t('pin.pinsDoNotMatch')); return }
    setLoading(true)
    try {
      const res = await window.api.auth.resetPin({ email, password, pin: newPin })
      if (!res.success) { toast.error(res.error); setLoading(false); return }
      toast.success(t('pin.pinResetDone'))
      onDone()
    } catch (err) {
      toast.error(err.message)
      setLoading(false)
    }
  }

  return (
    <form onSubmit={handleReset} className="px-8 py-6 space-y-4">
      <p className="text-xs text-gray-500">{t('pin.verifyWithPassword')}</p>
      <div>
        <label className="block text-xs font-semibold text-gray-700 mb-1.5">{t('common.email')}</label>
        <input
          type="email" required autoFocus
          className="w-full px-3 py-2.5 text-sm bg-gray-50 border border-gray-200 rounded-lg focus:border-amber-500 focus:ring-2 focus:ring-amber-100 outline-none transition-all"
          value={email} onChange={e => setEmail(e.target.value)}
        />
      </div>
      <div>
        <label className="block text-xs font-semibold text-gray-700 mb-1.5">{t('common.password')}</label>
        <input
          type="password" required
          className="w-full px-3 py-2.5 text-sm bg-gray-50 border border-gray-200 rounded-lg focus:border-amber-500 focus:ring-2 focus:ring-amber-100 outline-none transition-all"
          value={password} onChange={e => setPassword(e.target.value)}
        />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="block text-xs font-semibold text-gray-700 mb-1.5">{t('pin.newPin')}</label>
          <input
            type="password" inputMode="numeric" maxLength={4} required
            className="w-full px-3 py-2.5 text-sm bg-gray-50 border border-gray-200 rounded-lg focus:border-amber-500 focus:ring-2 focus:ring-amber-100 outline-none transition-all text-center tracking-widest"
            value={newPin} onChange={e => setNewPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-gray-700 mb-1.5">{t('pin.confirmPin')}</label>
          <input
            type="password" inputMode="numeric" maxLength={4} required
            className="w-full px-3 py-2.5 text-sm bg-gray-50 border border-gray-200 rounded-lg focus:border-amber-500 focus:ring-2 focus:ring-amber-100 outline-none transition-all text-center tracking-widest"
            value={confirmPin} onChange={e => setConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
          />
        </div>
      </div>
      <button
        type="submit" disabled={loading}
        className="w-full py-2.5 bg-amber-500 hover:bg-amber-600 text-white rounded-lg text-sm font-bold transition-colors disabled:opacity-50"
      >
        {loading ? t('common.loading') : t('pin.resetPinBtn')}
      </button>
    </form>
  )
}

// Forgot password — verify email + current PIN, then set a new password.
function ForgotPassword({ onDone }) {
  const [email, setEmail] = useState('')
  const [pin, setPin] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const toast = useToast()
  const t = useT()

  const handleReset = async (e) => {
    e.preventDefault()
    if (!email || !/^\d{4}$/.test(pin)) { toast.error(t('pin.pinMustBe4Digits')); return }
    if (newPassword.length < 4) { toast.error(t('pin.passwordTooShort')); return }
    if (newPassword !== confirmPassword) { toast.error(t('pin.pinsDoNotMatch')); return }
    setLoading(true)
    try {
      const res = await window.api.auth.resetPassword({ email, pin, password: newPassword })
      if (!res.success) { toast.error(res.error); setLoading(false); return }
      toast.success(t('pin.passwordResetDone'))
      onDone()
    } catch (err) {
      toast.error(err.message)
      setLoading(false)
    }
  }

  return (
    <form onSubmit={handleReset} className="px-8 py-6 space-y-4">
      <p className="text-xs text-gray-500">{t('pin.verifyWithPin')}</p>
      <div>
        <label className="block text-xs font-semibold text-gray-700 mb-1.5">{t('common.email')}</label>
        <input
          type="email" required autoFocus
          className="w-full px-3 py-2.5 text-sm bg-gray-50 border border-gray-200 rounded-lg focus:border-amber-500 focus:ring-2 focus:ring-amber-100 outline-none transition-all"
          value={email} onChange={e => setEmail(e.target.value)}
        />
      </div>
      <div>
        <label className="block text-xs font-semibold text-gray-700 mb-1.5">{t('pin.currentPin')}</label>
        <input
          type="password" inputMode="numeric" maxLength={4} required
          className="w-full px-3 py-2.5 text-sm bg-gray-50 border border-gray-200 rounded-lg focus:border-amber-500 focus:ring-2 focus:ring-amber-100 outline-none transition-all text-center tracking-widest"
          value={pin} onChange={e => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
        />
      </div>
      <div>
        <label className="block text-xs font-semibold text-gray-700 mb-1.5">{t('pin.newPassword')}</label>
        <input
          type="password" required
          className="w-full px-3 py-2.5 text-sm bg-gray-50 border border-gray-200 rounded-lg focus:border-amber-500 focus:ring-2 focus:ring-amber-100 outline-none transition-all"
          value={newPassword} onChange={e => setNewPassword(e.target.value)}
        />
      </div>
      <div>
        <label className="block text-xs font-semibold text-gray-700 mb-1.5">{t('pin.confirmPassword')}</label>
        <input
          type="password" required
          className="w-full px-3 py-2.5 text-sm bg-gray-50 border border-gray-200 rounded-lg focus:border-amber-500 focus:ring-2 focus:ring-amber-100 outline-none transition-all"
          value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)}
        />
      </div>
      <button
        type="submit" disabled={loading}
        className="w-full py-2.5 bg-amber-500 hover:bg-amber-600 text-white rounded-lg text-sm font-bold transition-colors disabled:opacity-50"
      >
        {loading ? t('common.loading') : t('pin.resetPasswordBtn')}
      </button>
    </form>
  )
}
