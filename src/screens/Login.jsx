import React, { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { UtensilsCrossed, Eye, EyeOff, ArrowRight, ArrowLeft, CheckCircle2 } from 'lucide-react'
import { useAuthStore } from '../store/authStore'
import { useSettingsStore } from '../store/settingsStore'
import { useToast } from '../components/Toast'
import { useT } from '../hooks/useT'

// ─── Setup Wizard ────────────────────────────────────────────────────
function SetupWizard({ onComplete, onSkip }) {
  const toast = useToast()
  const t = useT()
  const [step, setStep] = useState(1)
  const [loading, setLoading] = useState(false)
  const [form, setForm] = useState({
    restaurantName: '', address: '', phone: '', email: '', gstin: '',
    ownerName: '', ownerEmail: '', ownerPassword: '', ownerConfirm: '',
    pin: '', pinConfirm: '',
    foodGst: '5', liquorGst: '28', currency: '₹',
  })

  const set = (k) => (e) => setForm(f => ({ ...f, [k]: e.target.value }))

  const steps = [
    { n: 1, label: 'Welcome' },
    { n: 2, label: 'Restaurant' },
    { n: 3, label: 'Owner Account' },
    { n: 4, label: 'PIN Setup' },
    { n: 5, label: 'Tax Settings' },
    { n: 6, label: 'Done' },
  ]

  const next = () => {
    if (step === 2 && !form.restaurantName.trim()) { toast.error(t('toast.required')); return }
    if (step === 3) {
      if (!form.ownerName || !form.ownerEmail || !form.ownerPassword) { toast.error(t('toast.required')); return }
      if (form.ownerPassword !== form.ownerConfirm) { toast.error('Passwords do not match'); return }
      if (form.ownerPassword.length < 6) { toast.error('Password must be at least 6 characters'); return }
    }
    if (step === 4) {
      if (form.pin && form.pin !== form.pinConfirm) { toast.error(t('setup.pinMatch')); return }
      if (form.pin && !/^\d{4}$/.test(form.pin)) { toast.error(t('setup.pinInvalid')); return }
    }
    setStep(s => s + 1)
  }

  const finish = async () => {
    setLoading(true)
    try {
      const res = await window.api.auth.setup(form)
      if (!res.success) { toast.error(res.error || t('toast.error')); setLoading(false); return }
      
      // Save PIN if provided
      if (form.pin && res.user) {
        await window.api.auth.setPin({ userId: res.user.id, pin: form.pin })
      }
      
      toast.success('Setup complete! Welcome to Samindra.')
      onComplete(res.user)
    } catch (e) {
      toast.error(e.message)
    }
    setLoading(false)
  }

  const inputCls = 'w-full px-3 py-2.5 text-sm bg-white border border-gray-200 rounded-lg focus:border-amber-500 focus:ring-2 focus:ring-amber-100 outline-none transition-all'

  return (
    <div className="min-h-screen bg-gradient-to-br from-amber-50 to-orange-50 flex items-center justify-center p-6">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg overflow-hidden">
        {/* Header */}
        <div className="bg-gradient-to-r from-amber-500 to-amber-600 px-8 py-6">
          <div className="flex items-center gap-3 mb-4">
            <div className="w-10 h-10 bg-white/20 rounded-xl flex items-center justify-center">
              <UtensilsCrossed className="w-6 h-6 text-white" />
            </div>
            <div>
              <div className="text-white font-extrabold text-lg">Samindra</div>
              <div className="text-amber-100 text-xs">{t('setup.step1')}</div>
            </div>
          </div>
          {/* Step indicators */}
          <div className="flex items-center gap-1">
            {steps.map((s, i) => (
              <React.Fragment key={s.n}>
                <div className={`flex items-center justify-center w-7 h-7 rounded-full text-xs font-bold transition-all ${step > s.n ? 'bg-white text-amber-600' : step === s.n ? 'bg-white text-amber-600 ring-2 ring-white ring-offset-2 ring-offset-amber-500' : 'bg-white/30 text-white'}`}>
                  {step > s.n ? <CheckCircle2 className="w-4 h-4" /> : s.n}
                </div>
                {i < steps.length - 1 && <div className={`flex-1 h-0.5 ${step > s.n ? 'bg-white' : 'bg-white/30'}`} />}
              </React.Fragment>
            ))}
          </div>
        </div>

        <div className="px-8 py-6">
          {/* Step 1: Welcome */}
          {step === 1 && (
            <div className="text-center py-4">
              <div className="text-4xl mb-4">🍷</div>
              <h2 className="text-xl font-extrabold text-gray-900 mb-2">{t('login.title')}</h2>
              <p className="text-gray-500 text-sm">{t('setup.setupDescription')}</p>
            </div>
          )}

          {/* Step 2: Restaurant details */}
          {step === 2 && (
            <div className="space-y-4">
              <h2 className="text-base font-bold text-gray-900">{t('setup.step1')}</h2>
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">{t('setup.restaurantName')} *</label>
                <input className={inputCls} placeholder={t('setup.restaurantNamePlaceholder')} value={form.restaurantName} onChange={set('restaurantName')} />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">{t('setup.address')}</label>
                <input className={inputCls} placeholder={t('setup.addressPlaceholder')} value={form.address} onChange={set('address')} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1.5">{t('setup.phone')}</label>
                  <input className={inputCls} placeholder={t('setup.phonePlaceholder')} value={form.phone} onChange={set('phone')} />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1.5">{t('setup.email')}</label>
                  <input className={inputCls} type="email" placeholder={t('setup.emailPlaceholder')} value={form.email} onChange={set('email')} />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">{t('setup.gstin')}</label>
                <input className={inputCls} placeholder={t('setup.gstinPlaceholder')} value={form.gstin} onChange={set('gstin')} />
              </div>
            </div>
          )}

          {/* Step 3: Owner account */}
          {step === 3 && (
            <div className="space-y-4">
              <h2 className="text-base font-bold text-gray-900">{t('setup.step2')}</h2>
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">{t('setup.ownerName')} *</label>
                <input className={inputCls} placeholder={t('setup.ownerNamePlaceholder')} value={form.ownerName} onChange={set('ownerName')} />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">{t('setup.ownerEmail')} *</label>
                <input className={inputCls} type="email" placeholder={t('setup.ownerEmailPlaceholder')} value={form.ownerEmail} onChange={set('ownerEmail')} />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">{t('setup.ownerPassword')} *</label>
                <input className={inputCls} type="password" placeholder={t('setup.passwordPlaceholder')} value={form.ownerPassword} onChange={set('ownerPassword')} />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">{t('setup.confirmPassword')} *</label>
                <input className={inputCls} type="password" placeholder={t('setup.confirmPasswordPlaceholder')} value={form.ownerConfirm} onChange={set('ownerConfirm')} />
              </div>
            </div>
          )}

          {/* Step 4: PIN Setup */}
          {step === 4 && (
            <div className="space-y-4">
              <h2 className="text-base font-bold text-gray-900">{t('setup.pinSetup')}</h2>
              <p className="text-sm text-gray-500">{t('setup.pinSetupDesc')}</p>
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">{t('setup.pinDigits')}</label>
                <input 
                  className={inputCls} 
                  type="text" 
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={4}
                  placeholder={t('setup.pinPlaceholder')} 
                  value={form.pin} 
                  onChange={set('pin')} 
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">{t('setup.confirmPin')}</label>
                <input 
                  className={inputCls} 
                  type="text" 
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={4}
                  placeholder={t('setup.pinPlaceholder')} 
                  value={form.pinConfirm} 
                  onChange={set('pinConfirm')} 
                />
              </div>
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-4">
                <p className="text-xs text-amber-700 font-medium">{t('setup.pinSkip')}</p>
              </div>
            </div>
          )}

          {/* Step 5: Tax settings */}
          {step === 5 && (
            <div className="space-y-4">
              <h2 className="text-base font-bold text-gray-900">{t('setup.step3')}</h2>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1.5">{t('setup.foodGst')}</label>
                  <input className={inputCls} type="number" min="0" max="100" value={form.foodGst} onChange={set('foodGst')} />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1.5">{t('setup.liquorGst')}</label>
                  <input className={inputCls} type="number" min="0" max="100" value={form.liquorGst} onChange={set('liquorGst')} />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">{t('setup.currency')}</label>
                <select className={inputCls} value={form.currency} onChange={set('currency')}>
                  <option value="₹">₹ Indian Rupee</option>
                  <option value="$">$ US Dollar</option>
                  <option value="€">€ Euro</option>
                  <option value="£">£ British Pound</option>
                </select>
              </div>
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-4">
                <p className="text-xs text-amber-700 font-medium">These settings can be changed later in Settings → GST Settings.</p>
              </div>
            </div>
          )}

          {/* Step 6: Done */}
          {step === 6 && (
            <div className="text-center py-4">
              <div className="w-16 h-16 bg-emerald-100 rounded-full flex items-center justify-center mx-auto mb-4">
                <CheckCircle2 className="w-8 h-8 text-emerald-600" />
              </div>
              <h2 className="text-xl font-extrabold text-gray-900 mb-2">{t('setup.step5')}</h2>
              <p className="text-gray-500 text-sm mb-4">Your restaurant system is ready. Start by adding your menu categories and items.</p>
              <div className="bg-gray-50 rounded-xl p-4 text-left text-sm space-y-2">
                <div className="flex items-center gap-2 text-gray-700"><CheckCircle2 className="w-4 h-4 text-emerald-500" /> Restaurant: <span className="font-semibold">{form.restaurantName}</span></div>
                <div className="flex items-center gap-2 text-gray-700"><CheckCircle2 className="w-4 h-4 text-emerald-500" /> Owner: <span className="font-semibold">{form.ownerName}</span></div>
                <div className="flex items-center gap-2 text-gray-700"><CheckCircle2 className="w-4 h-4 text-emerald-500" /> GST: <span className="font-semibold">Food {form.foodGst}% / Liquor {form.liquorGst}%</span></div>
              </div>
            </div>
          )}

          {/* Navigation */}
          <div className="flex items-center justify-between mt-8">
            {step > 1 && step < 6 ? (
              <button onClick={() => setStep(s => s - 1)} className="flex items-center gap-1.5 text-sm text-gray-600 hover:text-gray-900 font-medium">
                <ArrowLeft className="w-4 h-4" /> {t('setup.back')}
              </button>
            ) : <div />}

            {step < 5 ? (
              <button onClick={next} className="flex items-center gap-2 px-5 py-2.5 bg-amber-500 hover:bg-amber-600 text-white rounded-lg text-sm font-bold transition-colors">
                {t('setup.next')} <ArrowRight className="w-4 h-4" />
              </button>
            ) : step === 5 ? (
              <button onClick={next} className="flex items-center gap-2 px-5 py-2.5 bg-amber-500 hover:bg-amber-600 text-white rounded-lg text-sm font-bold transition-colors">
                {t('setup.step4')} <ArrowRight className="w-4 h-4" />
              </button>
            ) : (
              <button onClick={finish} disabled={loading} className="flex items-center gap-2 px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-sm font-bold transition-colors disabled:opacity-50">
                {loading ? t('common.loading') : t('setup.complete')}
              </button>
            )}
          </div>

          {/* Skip option */}
          {step === 1 && (
            <div style={{
              textAlign: 'center',
              marginTop: '20px',
              paddingTop: '16px',
              borderTop: '1px solid #f3f4f6',
            }}>
              <div style={{
                fontSize: '12px',
                color: '#6b7280',
                marginBottom: '8px',
              }}>
                Already set up before?
              </div>
              <button
                onClick={() => onSkip?.()}
                style={{
                  background: 'none',
                  border: 'none',
                  color: '#f59e0b',
                  fontSize: '13px',
                  fontWeight: '700',
                  cursor: 'pointer',
                  textDecoration: 'underline',
                }}
              >
                Sign in with existing account
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

// ─── Login Screen ─────────────────────────────────────────────────────
export function Login({ isSetup, onSkipSetup }) {
  const navigate = useNavigate()
  const { setUser } = useAuthStore()
  const { loadSettings } = useSettingsStore()
  const toast = useToast()
  const t = useT()

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPwd, setShowPwd] = useState(false)
  const [loading, setLoading] = useState(false)

  const handleLogin = async (e) => {
    e.preventDefault()
    console.log('Login button clicked:', { email, passwordLength: password?.length })
    if (!email || !password) { toast.error(t('toast.required')); return }
    setLoading(true)
    try {
      console.log('Calling auth.login with:', { email, password: '***' })
      const res = await window.api.auth.login({ email, password })
      console.log('Login response:', res)
      if (!res.success) { toast.error(res.error); setLoading(false); return }
      setUser(res.user)
      await loadSettings()
      navigate('/dashboard')
    } catch (err) {
      console.error('Login error:', err)
      toast.error(err.message)
    }
    setLoading(false)
  }

  const handleSetupComplete = async (user) => {
    setUser(user)
    await loadSettings()
    navigate('/dashboard')
  }

  const handleSkipSetup = () => {
    // Call parent callback to set skipSetup to true
    if (onSkipSetup) {
      onSkipSetup()
    }
  }

  if (!isSetup) return <SetupWizard onComplete={handleSetupComplete} onSkip={handleSkipSetup} />

  return (
    <div className="min-h-screen bg-gradient-to-br from-gray-50 to-amber-50 flex items-center justify-center p-6">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm overflow-hidden">
        <div className="bg-gradient-to-r from-amber-500 to-amber-600 px-8 py-8 text-center">
          <div className="w-14 h-14 bg-white/20 rounded-2xl flex items-center justify-center mx-auto mb-3">
            <UtensilsCrossed className="w-8 h-8 text-white" />
          </div>
          <div className="text-white font-extrabold text-xl">Samindra</div>
          <div className="text-amber-100 text-xs mt-1">{t('login.subtitle')}</div>
        </div>

        <form onSubmit={handleLogin} className="px-8 py-7 space-y-5">
          <div>
            <h2 className="text-lg font-extrabold text-gray-900 mb-1">{t('login.title')}</h2>
            <p className="text-sm text-gray-500">{t('login.enterCredentials')}</p>
          </div>

          <div className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1.5">{t('login.email')}</label>
              <input
                type="email" required autoFocus
                className="w-full px-3 py-2.5 text-sm bg-gray-50 border border-gray-200 rounded-lg focus:border-amber-500 focus:ring-2 focus:ring-amber-100 outline-none transition-all"
                placeholder={t('login.emailPlaceholder')}
                value={email} onChange={e => setEmail(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1.5">{t('login.password')}</label>
              <div className="relative">
                <input
                  type={showPwd ? 'text' : 'password'} required
                  className="w-full px-3 py-2.5 pr-10 text-sm bg-gray-50 border border-gray-200 rounded-lg focus:border-amber-500 focus:ring-2 focus:ring-amber-100 outline-none transition-all"
                  placeholder={t('login.passwordPlaceholder')}
                  value={password} onChange={e => setPassword(e.target.value)}
                />
                <button type="button" onClick={() => setShowPwd(!showPwd)} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600">
                  {showPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
          </div>

          <button
            type="submit" disabled={loading}
            className="w-full py-2.5 bg-amber-500 hover:bg-amber-600 text-white rounded-lg text-sm font-bold transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
          >
            {loading ? <><span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" /> {t('login.loading')}</> : t('login.login')}
          </button>
        </form>
      </div>
    </div>
  )
}
