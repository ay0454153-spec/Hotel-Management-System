import React from 'react'
import { useT } from '../../hooks/useT'

const variants = {
  green:  'bg-emerald-50 text-emerald-700 border border-emerald-200',
  red:    'bg-red-50 text-red-700 border border-red-200',
  orange: 'bg-orange-50 text-orange-700 border border-orange-200',
  blue:   'bg-blue-50 text-blue-700 border border-blue-200',
  amber:  'bg-amber-50 text-amber-700 border border-amber-200',
  purple: 'bg-purple-50 text-purple-700 border border-purple-200',
  gray:   'bg-gray-100 text-gray-600 border border-gray-200',
}

export function Badge({ children, variant = 'gray', className = '' }) {
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold ${variants[variant]} ${className}`}>
      {children}
    </span>
  )
}

export function StatusBadge({ status }) {
  const t = useT()
  const map = {
    available:  { label: t('status.available'),  variant: 'green' },
    occupied:   { label: t('status.occupied'),   variant: 'red' },
    billing:    { label: t('status.billing'),    variant: 'orange' },
    reserved:   { label: t('status.reserved'),   variant: 'blue' },
    open:       { label: t('status.open'),       variant: 'blue' },
    held:       { label: t('status.held'),       variant: 'amber' },
    billed:     { label: t('status.billed'),     variant: 'orange' },
    paid:       { label: t('status.paid'),       variant: 'green' },
    cancelled:  { label: t('status.cancelled'),  variant: 'gray' },
    new:        { label: t('status.new'),        variant: 'blue' },
    preparing:  { label: t('status.preparing'),  variant: 'orange' },
    ready:      { label: t('status.ready'),      variant: 'green' },
    delivered:  { label: t('status.delivered'),  variant: 'gray' },
    served:     { label: t('status.served'),     variant: 'gray' },
    draft:      { label: t('status.draft'),      variant: 'gray' },
    confirmed:  { label: t('status.confirmed'),  variant: 'green' },
    active:     { label: t('status.active'),     variant: 'green' },
    inactive:   { label: t('status.inactive'),   variant: 'gray' },
    cash:       { label: t('status.cash'),       variant: 'green' },
    upi:        { label: t('status.upi'),        variant: 'blue' },
    card:       { label: t('status.card'),       variant: 'purple' },
    split:      { label: t('status.split'),      variant: 'orange' },
  }
  const { label, variant } = map[status] || { label: status, variant: 'gray' }
  return <Badge variant={variant}>{label}</Badge>
}
