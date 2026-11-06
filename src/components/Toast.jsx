import React, { createContext, useContext, useState, useCallback, useMemo } from 'react'
import { CheckCircle, XCircle, Info, AlertTriangle, X } from 'lucide-react'

const ToastContext = createContext(null)

export function useToast() {
  const ctx = useContext(ToastContext)
  if (!ctx) throw new Error('useToast must be used within ToastProvider')
  return ctx
}

let toastId = 0

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([])

  const addToast = useCallback((message, type = 'info', duration = 3000) => {
    const id = ++toastId
    setToasts(prev => {
      // Same message already on screen → extend it, don't stack a twin.
      if (prev.some(t => t.message === message && t.type === type)) return prev
      // Cap the stack — a repeating error must not flood the corner.
      const next = [...prev, { id, message, type }]
      return next.length > 5 ? next.slice(next.length - 5) : next
    })
    setTimeout(() => setToasts(prev => prev.filter(t => t.id !== id)), duration)
    return id
  }, [])

  const removeToast = useCallback((id) => {
    setToasts(prev => prev.filter(t => t.id !== id))
  }, [])

  // Memoized so the context value is stable — a fresh object each render
  // would retrigger every consumer's useCallback/useEffect that deps on toast.
  const toast = useMemo(() => ({
    success: (msg, dur) => addToast(msg, 'success', dur),
    error:   (msg, dur) => addToast(msg, 'error', dur || 4000),
    info:    (msg, dur) => addToast(msg, 'info', dur),
    warning: (msg, dur) => addToast(msg, 'warning', dur),
  }), [addToast])

  const icons = {
    success: <CheckCircle className="w-4 h-4 text-emerald-500" />,
    error:   <XCircle className="w-4 h-4 text-red-500" />,
    info:    <Info className="w-4 h-4 text-blue-500" />,
    warning: <AlertTriangle className="w-4 h-4 text-amber-500" />,
  }

  const bgColors = {
    success: 'bg-white border-l-4 border-emerald-500',
    error:   'bg-white border-l-4 border-red-500',
    info:    'bg-white border-l-4 border-blue-500',
    warning: 'bg-white border-l-4 border-amber-500',
  }

  return (
    <ToastContext.Provider value={toast}>
      {children}
      <div className="fixed top-5 right-5 z-[9999] flex flex-col gap-2 max-w-sm pointer-events-none">
        {toasts.map(t => (
          <div key={t.id} className={`flex items-start gap-3 px-4 py-3 rounded-xl shadow-lg pointer-events-auto ${bgColors[t.type]} toast-enter`}>
            <div className="flex-shrink-0 mt-0.5">{icons[t.type]}</div>
            <p className="text-sm font-medium text-gray-900 flex-1">{t.message}</p>
            <button onClick={() => removeToast(t.id)} className="flex-shrink-0 text-gray-400 hover:text-gray-600">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}
