import React from 'react'
import { Loader2 } from 'lucide-react'

const variants = {
  primary: 'bg-amber-500 hover:bg-amber-600 text-white shadow-sm shadow-amber-200',
  secondary: 'bg-white border border-gray-200 text-gray-700 hover:bg-gray-50 hover:border-gray-300',
  danger: 'bg-red-50 border border-red-200 text-red-600 hover:bg-red-100',
  ghost: 'text-gray-600 hover:bg-gray-100 hover:text-gray-900',
  success: 'bg-emerald-50 border border-emerald-200 text-emerald-700 hover:bg-emerald-100',
}

const sizes = {
  xs: 'px-2.5 py-1.5 text-xs',
  sm: 'px-3 py-2 text-sm',
  md: 'px-4 py-2.5 text-sm',
  lg: 'px-5 py-3 text-base',
}

export function Button({
  children, variant = 'primary', size = 'md',
  loading = false, disabled = false, icon: Icon,
  className = '', fullWidth = false, onClick, type = 'button', ...props
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled || loading}
      className={`
        inline-flex items-center justify-center gap-2 font-semibold rounded-lg
        transition-all duration-150 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:ring-offset-1
        disabled:opacity-50 disabled:cursor-not-allowed
        ${variants[variant]}
        ${sizes[size]}
        ${fullWidth ? 'w-full' : ''}
        ${className}
      `}
      {...props}
    >
      {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : Icon ? <Icon className="w-4 h-4" /> : null}
      {children}
    </button>
  )
}
