import React from 'react'
import { BookOpen, Receipt, Users, Layers } from 'lucide-react'

// Compact KPI strip — operational totals, deliberately small type.
function Kpi({ icon: Icon, label, value, accent }) {
  return (
    <div className="flex items-center gap-3 bg-white border border-gray-200 rounded-lg px-4 py-3 min-w-0">
      <div className={`w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0 ${accent}`}>
        <Icon className="w-4 h-4" />
      </div>
      <div className="min-w-0">
        <div className="text-[11px] font-medium text-gray-500 uppercase tracking-wide truncate">{label}</div>
        <div className="text-lg font-bold text-gray-900 leading-tight truncate">{value}</div>
      </div>
    </div>
  )
}

export function KhataSummary({ totalOutstanding, openBills, customersWithDue, groupCount, currency }) {
  const fmt = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`
  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
      <Kpi icon={BookOpen} label="Outstanding" value={fmt(totalOutstanding)} accent="bg-amber-100 text-amber-600" />
      <Kpi icon={Receipt} label="Open Bills" value={openBills} accent="bg-blue-100 text-blue-600" />
      <Kpi icon={Users} label="Customers With Due" value={customersWithDue} accent="bg-emerald-100 text-emerald-600" />
      <Kpi icon={Layers} label="Groups" value={groupCount} accent="bg-violet-100 text-violet-600" />
    </div>
  )
}
