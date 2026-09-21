import React from 'react'
import { Loader2 } from 'lucide-react'

const variants = {
  primary: 'bg-amber-500 hover:bg-amber-600 text-white shadow-sm shadow-amber-200',
  secondary: 'bg-white border border-gray-200 text-gray-700 hover:bg-gray-50 hover:border-gray-300',
  danger: 'bg-red-50 border border-red-200 text-red-600 hover:bg-red-100',
  ghost: 'text-gray-600 hover:bg-gray-100 hover:text-gray-900',
  success: 'bg-emerald-50 border border-emerald-200 text-emerald-700 hover:bg-emerald-100',
  blue: 'bg-blue-600 hover:bg-blue-700 text-white shadow-sm shadow-blue-200',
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

// Large POS action tile — icon over label, rounded-xl, colored shadow.
// Used for the CartPanel action grid (Send / eBill / Generate Bill).
const tileColors = {
  amber:   'bg-amber-500 hover:bg-amber-600 text-white shadow-sm shadow-amber-200',
  indigo:  'bg-indigo-500 hover:bg-indigo-600 text-white shadow-sm shadow-indigo-200',
  emerald: 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm shadow-emerald-200',
  red:     'bg-red-500 hover:bg-red-600 text-white shadow-sm shadow-red-200',
  rose:    'bg-rose-500 hover:bg-rose-600 text-white shadow-md shadow-rose-200',
}

export function TileButton({
  children, color = 'amber', icon: Icon,
  disabled = false, className = '', ...props
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      className={`py-3 text-[11px] font-extrabold rounded-xl flex flex-col items-center justify-center gap-1 transition-colors ${
        disabled ? 'bg-gray-100 text-gray-400 cursor-not-allowed' : tileColors[color]
      } ${className}`}
      {...props}
    >
      {Icon && <Icon className="w-4 h-4" />}
      {children}
    </button>
  )
}

// Compact icon-only button — the hover-reveal row-action pattern used in
// stock/purchase tables and toolbars.
const iconTones = {
  gray:    'hover:text-gray-700 hover:bg-gray-100',
  indigo:  'hover:text-indigo-600 hover:bg-indigo-50',
  blue:    'hover:text-blue-600 hover:bg-blue-50',
  amber:   'hover:text-amber-600 hover:bg-amber-50',
  emerald: 'hover:text-emerald-600 hover:bg-emerald-50',
  red:     'hover:text-red-600 hover:bg-red-50',
}

export function IconButton({
  icon: Icon, tone = 'gray', iconClassName = 'w-3.5 h-3.5',
  className = '', ...props
}) {
  return (
    <button
      type="button"
      className={`p-1.5 rounded-lg text-gray-400 transition-colors ${iconTones[tone]} ${className}`}
      {...props}
    >
      <Icon className={iconClassName} />
    </button>
  )
}
