import React from 'react'
import { X } from 'lucide-react'

// Shift history — list past shifts with opened/closed-by, times, cash.
export function ShiftHistoryModal({ isOpen, onClose, shiftHistory, loading }) {
  if (!isOpen) return null
  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto">
        <div className="p-6 border-b border-gray-200 flex items-center justify-between">
          <h2 className="text-lg font-bold text-gray-900">Shift History</h2>
          <button onClick={onClose} className="p-2 hover:bg-gray-100 rounded-lg">
            <X className="w-5 h-5 text-gray-500" />
          </button>
        </div>
        <div className="p-4">
          {loading ? (
            <div className="flex items-center justify-center h-32"><div className="w-6 h-6 border-2 border-amber-500/30 border-t-amber-500 rounded-full animate-spin" /></div>
          ) : shiftHistory.length === 0 ? (
            <div className="text-center text-gray-400 text-sm py-8">No past shifts</div>
          ) : (
            <div className="divide-y divide-gray-100">
              {shiftHistory.map(s => (
                <div key={s.id} className="py-3">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-bold text-gray-800">{s.shift_name || 'Shift'}</span>
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${s.status === 'open' ? 'bg-emerald-100 text-emerald-700' : 'bg-gray-100 text-gray-500'}`}>{s.status || 'closed'}</span>
                  </div>
                  <div className="text-xs text-gray-500 mt-1">
                    Opened {s.opening_time ? String(s.opening_time).slice(0, 16) : '—'}{s.opened_by_name ? ` by ${s.opened_by_name}` : ''}
                  </div>
                  {s.closing_time && (
                    <div className="text-xs text-gray-500">
                      Closed {String(s.closing_time).slice(0, 16)}{s.closed_by_name ? ` by ${s.closed_by_name}` : ''}
                    </div>
                  )}
                  {(s.opening_cash != null || s.closing_cash != null) && (
                    <div className="text-xs text-gray-400 mt-0.5">
                      Opening ₹{Number(s.opening_cash || 0).toFixed(0)}{s.closing_cash != null ? ` · Closing ₹${Number(s.closing_cash).toFixed(0)}` : ''}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
