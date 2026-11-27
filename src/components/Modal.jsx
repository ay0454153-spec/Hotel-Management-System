import React, { useEffect, useRef } from 'react'
import { X } from 'lucide-react'
import { useT } from '../hooks/useT'

export function Modal({ isOpen, onClose, title, children, footer, size = 'md', className = '', onEnter }) {
  const sizes = { sm: 'max-w-sm', md: 'max-w-md', lg: 'max-w-lg', xl: 'max-w-xl', '2xl': 'max-w-2xl', '3xl': 'max-w-3xl', '5xl': 'max-w-5xl' }
  const dialogRef = useRef(null)
  const titleId = useRef(`modal-title-${Math.random().toString(36).slice(2, 9)}`).current
  // Backdrop-close only when the press STARTED on the backdrop — a
  // text-selection drag that ends outside must not dismiss the dialog.
  const backdropDown = useRef(false)

  useEffect(() => {
    if (!isOpen) return
    const handler = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [isOpen, onClose])

  useEffect(() => {
    if (!isOpen || !dialogRef.current) return
    const focusable = dialogRef.current.querySelectorAll(
      'input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])'
    )
    // Prefer the first text-like field — checkboxes/radios/buttons shouldn't steal
    // initial focus (e.g. the exempt toggle sitting above ingredient pickers).
    const first = Array.from(focusable).find(
      el => !['checkbox', 'radio', 'button', 'submit'].includes((el.type || '').toLowerCase())
    ) || focusable[0]
    if (first) setTimeout(() => first.focus(), 50)
  }, [isOpen])

  const handleKeyDown = (e) => {
    // Enter in a text-like field → focus the NEXT field (select/textarea/input);
    // Enter on the LAST field → save (opt-in via onEnter). Skip textarea/select/
    // button/checkbox/radio so those keep their native Enter behavior.
    if (e.key === 'Enter') {
      const tag = (e.target?.tagName || '').toLowerCase()
      const type = (e.target?.type || '').toLowerCase()
      if (tag === 'input' && !['checkbox', 'radio', 'button', 'submit', 'file'].includes(type)) {
        e.preventDefault()
        const fields = Array.from(dialogRef.current.querySelectorAll(
          'input:not([disabled]), select:not([disabled]), textarea:not([disabled])'
        )).filter(el => el.type !== 'hidden')
        const i = fields.indexOf(e.target)
        if (i >= 0 && i < fields.length - 1) {
          const next = fields[i + 1]
          next.focus(); next.select?.()
        } else {
          onEnter?.()
        }
        return
      }
    }
    if (e.key !== 'Tab' || !dialogRef.current) return
    const focusable = Array.from(dialogRef.current.querySelectorAll(
      'input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])'
    ))
    if (focusable.length === 0) return
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (e.shiftKey) {
      if (document.activeElement === first) { e.preventDefault(); last.focus() }
    } else {
      if (document.activeElement === last) { e.preventDefault(); first.focus() }
    }
  }

  if (!isOpen) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-0 sm:p-4"
      style={{ background: 'rgba(0,0,0,0.3)', backdropFilter: 'blur(2px)' }}
      onMouseDown={(e) => { backdropDown.current = e.target === e.currentTarget }}
      onClick={(e) => { if (e.target === e.currentTarget && backdropDown.current) onClose() }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={handleKeyDown}
        className={`bg-white rounded-none sm:rounded-2xl shadow-2xl w-full ${sizes[size]} h-full sm:h-auto max-h-full sm:max-h-[90vh] flex flex-col animate-scaleIn ${className}`}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100 flex-shrink-0">
          <h2 id={titleId} className="text-base font-bold text-gray-900">{title}</h2>
          <button onClick={onClose} className="w-8 h-8 flex items-center justify-center rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-600 transition-colors">
            <X className="w-4 h-4" />
          </button>
        </div>
        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5" style={{ scrollPaddingTop: 56, scrollPaddingBottom: 56 }}>{children}</div>
        {/* Footer */}
        {footer && <div className="px-6 py-4 border-t border-gray-100 flex items-center justify-end gap-3 flex-shrink-0">{footer}</div>}
      </div>
    </div>
  )
}

export function ConfirmDialog({ isOpen, onClose, onConfirm, title, message, confirmLabel = 'Delete', confirmVariant = 'danger', loading = false }) {
  const t = useT()

  useEffect(() => {
    if (!isOpen) return
    const handler = (e) => {
      if (e.key === 'Escape') { onClose(); return }
      if (e.key === 'Enter' && !loading) onConfirm()
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [isOpen, onClose, onConfirm, loading])

  if (!isOpen) return null
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.35)', backdropFilter: 'blur(2px)' }}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm animate-scaleIn">
        <div className="p-6">
          <div className="w-12 h-12 bg-red-100 rounded-full flex items-center justify-center mx-auto mb-4">
            <span className="text-2xl">⚠️</span>
          </div>
          <h3 className="text-base font-bold text-gray-900 text-center">{title}</h3>
          <p className="text-sm text-gray-500 text-center mt-2">{message}</p>
        </div>
        <div className="px-6 pb-6 flex gap-3">
          <button onClick={onClose} className="flex-1 px-4 py-2.5 border border-gray-200 rounded-lg text-sm font-semibold text-gray-700 hover:bg-gray-50 transition-colors">{t('common.cancel')}</button>
          <button
            onClick={onConfirm}
            disabled={loading}
            autoFocus
            className={`flex-1 px-4 py-2.5 ${
              confirmVariant === 'primary'
                ? 'bg-amber-500 hover:bg-amber-600'
                : 'bg-red-600 hover:bg-red-700'
            } text-white rounded-lg text-sm font-semibold transition-colors disabled:opacity-50`}
          >
            {loading ? t('common.deleting') : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
