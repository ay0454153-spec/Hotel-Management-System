import React from 'react'

export function Input({ label, error, className = '', ...props }) {
  return (
    <div className="flex flex-col gap-1.5">
      {label && <label className="text-sm font-semibold text-gray-700">{label}</label>}
      <input
        className={`
          w-full px-3 py-2.5 text-sm bg-gray-50 border border-gray-200 rounded-lg
          text-gray-900 placeholder-gray-400
          transition-colors duration-150
          focus:bg-white focus:border-amber-500
          ${error ? 'border-red-400 bg-red-50' : ''}
          ${className}
        `}
        {...props}
      />
      {error && <p className="text-xs text-red-600">{error}</p>}
    </div>
  )
}

export function Select({ label, error, children, className = '', ...props }) {
  return (
    <div className="flex flex-col gap-1.5">
      {label && <label className="text-sm font-semibold text-gray-700">{label}</label>}
      <select
        className={`
          w-full px-3 py-2.5 text-sm bg-gray-50 border border-gray-200 rounded-lg
          text-gray-900 transition-colors duration-150
          focus:bg-white focus:border-amber-500
          ${error ? 'border-red-400' : ''}
          ${className}
        `}
        {...props}
      >
        {children}
      </select>
      {error && <p className="text-xs text-red-600">{error}</p>}
    </div>
  )
}

export function Textarea({ label, error, className = '', ...props }) {
  return (
    <div className="flex flex-col gap-1.5">
      {label && <label className="text-sm font-semibold text-gray-700">{label}</label>}
      <textarea
        className={`
          w-full px-3 py-2.5 text-sm bg-gray-50 border border-gray-200 rounded-lg
          text-gray-900 placeholder-gray-400 resize-none
          transition-colors duration-150
          focus:bg-white focus:border-amber-500
          ${error ? 'border-red-400 bg-red-50' : ''}
          ${className}
        `}
        {...props}
      />
      {error && <p className="text-xs text-red-600">{error}</p>}
    </div>
  )
}
