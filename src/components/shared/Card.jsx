import React from 'react'

export function Card({ children, className = '', padding = true, onClick }) {
  return (
    <div
      onClick={onClick}
      className={`
        bg-white border border-gray-200 rounded-xl shadow-sm
        ${padding ? 'p-5' : ''}
        ${onClick ? 'cursor-pointer hover:shadow-md hover:border-amber-200 transition-all duration-150' : ''}
        ${className}
      `}
    >
      {children}
    </div>
  )
}

export function CardHeader({ title, subtitle, action, className = '' }) {
  return (
    <div className={`flex items-center justify-between mb-4 ${className}`}>
      <div>
        <h3 className="text-sm font-bold text-gray-900">{title}</h3>
        {subtitle && <p className="text-xs text-gray-500 mt-0.5">{subtitle}</p>}
      </div>
      {action && <div>{action}</div>}
    </div>
  )
}

export function KPICard({ title, value, icon: Icon, iconBg = 'bg-amber-100', iconColor = 'text-amber-600', trend, trendUp, onClick, accentColor = 'border-t-amber-500' }) {
  return (
    <div
      onClick={onClick}
      className={`bg-white border border-gray-200 border-t-4 ${accentColor} rounded-xl p-5 shadow-sm hover:shadow-md transition-all duration-150 ${onClick ? 'cursor-pointer' : ''}`}
    >
      <div className="flex items-start justify-between mb-3">
        <div className={`w-9 h-9 ${iconBg} rounded-lg flex items-center justify-center`}>
          <Icon className={`w-4 h-4 ${iconColor}`} />
        </div>
        {trend !== undefined && (
          <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${trendUp ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'}`}>
            {trendUp ? '↑' : '↓'} {trend}
          </span>
        )}
      </div>
      <div className="text-2xl font-extrabold text-gray-900 tracking-tight">{value}</div>
      <div className="text-xs text-gray-500 font-medium mt-1">{title}</div>
    </div>
  )
}
