import React, { useState, useEffect } from 'react'
import { Lock, X } from 'lucide-react'
import { useAuthStore } from '../store/authStore'
import { useSettingsStore } from '../store/settingsStore'
import { useToast } from './Toast'
import { useT } from '../hooks/useT'

export function PinOverlay({ visible, onDismiss }) {
  const { user } = useAuthStore()
  const { settings } = useSettingsStore()
  const toast = useToast()
  const t = useT()
  
  const [pin, setPin] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [wrongAttempts, setWrongAttempts] = useState(0)
  const [lockedUntil, setLockedUntil] = useState(null)
  const [shake, setShake] = useState(false)

  useEffect(() => {
    if (visible) {
      setPin('')
      setWrongAttempts(0)
      setLockedUntil(null)

      // Safety: if user has no PIN configured, dismiss immediately
      // Prevents invisible overlay from blocking all input
      if (user) {
        window.api.auth.hasPin({ userId: user.id })
          .then(res => {
            if (!res.hasPin) onDismiss()
          })
          .catch(() => {})
      }
    }
  }, [visible, user, onDismiss])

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

  const handlePinDigit = (digit) => {
    if (lockedUntil || pin.length >= 4) return
    setPin(p => p + digit)
  }

  const handleBackspace = () => {
    setPin(p => p.slice(0, -1))
  }

  const handleClear = () => {
    setPin('')
  }

  useEffect(() => {
    if (pin.length === 4 && user) {
      submitPin()
    }
  }, [pin, user])

  const submitPin = async () => {
    if (!user || pin.length !== 4) return

    setSubmitting(true)
    try {
      const res = await window.api.auth.loginWithPin({ userId: user.id, pin })
      if (res.success) {
        onDismiss()
      } else {
        setShake(true)
        setTimeout(() => setShake(false), 500)
        toast.error(t(res.error === 'Incorrect PIN' ? 'pin.incorrectPin' : res.error === 'PIN not set. Please login with password.' ? 'pin.pinNotSet' : 'toast.error'))
        setPin('')
        setWrongAttempts(a => a + 1)
        if (wrongAttempts + 1 >= 5) {
          setLockedUntil(Date.now() + 30000)
        }
      }
    } catch (e) {
      toast.error(e.message)
    } finally {
      setSubmitting(false)
    }
  }

  if (!visible) return null

  const lockoutSeconds = lockedUntil ? Math.ceil((lockedUntil - Date.now()) / 1000) : 0

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-6">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm overflow-hidden">
        {/* Header */}
        <div className="bg-gradient-to-r from-amber-500 to-amber-600 px-6 py-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Lock className="w-5 h-5 text-white" />
            <span className="text-white font-semibold">{t('pin.sessionResumed')}</span>
          </div>
          <button 
            onClick={() => {
              onDismiss()
              // Navigate to full PIN screen as fallback
              window.location.href = '#/pin'
            }}
            className="text-white/80 hover:text-white"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="px-6 py-6">
          <p className="text-sm text-gray-600 mb-6 text-center">
            {t('pin.enterPinToContinue')}
          </p>

          {/* PIN dots */}
          <div className={`flex justify-center gap-3 mb-6 ${shake ? 'animate-shake' : ''}`}>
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

          {lockedUntil && (
            <div className="text-center mb-4 p-3 bg-red-50 border border-red-200 rounded-xl">
              <p className="text-sm text-red-700 font-medium">
                {t('pin.tooManyAttempts')} {lockoutSeconds}{t('pin.seconds')}
              </p>
            </div>
          )}

          {/* PIN pad */}
          <div className="grid grid-cols-3 gap-3">
            {[1, 2, 3, 4, 5, 6, 7, 8, 9].map(digit => (
              <button
                key={digit}
                onClick={() => handlePinDigit(digit.toString())}
                disabled={lockedUntil || submitting}
                className="h-14 rounded-xl bg-white border-2 border-gray-200 hover:border-amber-400 hover:bg-amber-50 text-2xl font-bold text-gray-900 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {digit}
              </button>
            ))}
            <button
              onClick={handleClear}
              disabled={lockedUntil || submitting || !pin}
              className="h-14 rounded-xl bg-gray-100 border-2 border-gray-200 hover:border-gray-300 text-sm font-medium text-gray-600 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {t('common.clear')}
            </button>
            <button
              onClick={() => handlePinDigit('0')}
              disabled={lockedUntil || submitting}
              className="h-14 rounded-xl bg-white border-2 border-gray-200 hover:border-amber-400 hover:bg-amber-50 text-2xl font-bold text-gray-900 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            >
              0
            </button>
            <button
              onClick={handleBackspace}
              disabled={lockedUntil || submitting || !pin}
              className="h-14 rounded-xl bg-gray-100 border-2 border-gray-200 hover:border-gray-300 flex items-center justify-center transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <X className="w-5 h-5 text-gray-600" />
            </button>
          </div>

          <button
            onClick={() => {
              onDismiss()
              window.location.href = '#/pin'
            }}
            className="w-full mt-4 text-sm text-gray-500 hover:text-gray-700"
          >
            {t('pin.useFullPinScreen')}
          </button>
        </div>
      </div>
    </div>
  )
}
