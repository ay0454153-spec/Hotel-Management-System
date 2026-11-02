import React from 'react'
import { ChevronLeft, ChevronRight, FilePlus2, CheckCircle, X, BadgeCheck, XCircle, Trash2, Pencil } from 'lucide-react'

// ACTION BAR — sticky bottom bar for the purchase workstation.
// Two modes:
//   entry  — Prev / Next / New Bill / Close (save actions live in the rail)
//   view   — Prev / Next / status actions (Confirm, Paid, Cancel, Delete, Edit TP) / Close
// All actions call the parent's existing handlers — no new IPC, no fake state.
export function PurchaseActionBar({
  mode, // 'entry' | 'view'
  viewStatus, // draft|confirmed|paid|cancelled when mode==='view'
  canPrev, canNext, onPrev, onNext,
  onNewBill, onClose,
  onConfirm, onMarkPaid, onCancel, onDelete, onEditTp,
  saving, posting, actionLoading,
  currency, total, itemCount = 0, totalQty = 0,
}) {
  const btn = 'inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold transition-colors disabled:opacity-40 disabled:cursor-not-allowed'
  const nav = `${btn} bg-white border border-gray-200 text-gray-600 hover:bg-gray-50`
  const util = `${btn} bg-white border border-gray-200 text-gray-600 hover:bg-gray-50`
  const secondary = `${btn} bg-white border border-gray-300 text-gray-700 hover:bg-gray-50`
  const primary = `${btn} px-5 py-2.5 text-sm bg-amber-500 hover:bg-amber-600 text-white shadow-sm shadow-amber-200`
  const danger = `${btn} bg-red-50 border border-red-200 text-red-600 hover:bg-red-100`
  const success = `${btn} bg-emerald-50 border border-emerald-200 text-emerald-700 hover:bg-emerald-100`

  return (
    <div className="flex items-center gap-2 px-4 py-2.5 bg-slate-50 border-t-2 border-slate-300 flex-shrink-0">
      {/* Left — navigation */}
      <button className={nav} onClick={onPrev} disabled={!canPrev} title="Previous purchase">
        <ChevronLeft className="w-3.5 h-3.5" /> Prev
      </button>
      <button className={nav} onClick={onNext} disabled={!canNext} title="Next purchase">
        Next <ChevronRight className="w-3.5 h-3.5" />
      </button>

      <span className="flex-1" />

      {/* Center — live items/qty + running total */}
      {mode === 'entry' && itemCount > 0 && (
        <div className="flex items-center gap-1.5 mr-3">
          <span className="px-2 py-0.5 rounded text-[11px] font-extrabold bg-slate-200 text-slate-700 border border-slate-300">{itemCount} ITEM{itemCount !== 1 ? 'S' : ''}</span>
          <span className="px-2 py-0.5 rounded text-[11px] font-extrabold bg-slate-200 text-slate-700 border border-slate-300">{totalQty} QTY</span>
        </div>
      )}
      <div className="text-right mr-3">
        <div className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Bill Total</div>
        <div className="text-base font-extrabold text-gray-900 tabular-nums leading-tight">{currency}{Number(total || 0).toFixed(2)}</div>
      </div>

      {/* Right — contextual actions */}
      {mode === 'entry' ? (
        <button className={secondary} onClick={onNewBill} disabled={saving || posting}>
          <FilePlus2 className="w-3.5 h-3.5" /> New Bill
        </button>
      ) : (
        <>
          {viewStatus === 'draft' && (
            <>
              <button className={secondary} onClick={onEditTp}><Pencil className="w-3.5 h-3.5" /> Edit TP</button>
              <button className={danger} onClick={onDelete} disabled={actionLoading}><Trash2 className="w-3.5 h-3.5" /> Delete Draft</button>
              <button className={primary} onClick={onConfirm} disabled={actionLoading}>
                <CheckCircle className="w-4 h-4" /> Confirm &amp; Update Stock
              </button>
            </>
          )}
          {viewStatus === 'confirmed' && (
            <>
              <button className={secondary} onClick={onEditTp}><Pencil className="w-3.5 h-3.5" /> Edit TP</button>
              <button className={success} onClick={onMarkPaid} disabled={actionLoading}><BadgeCheck className="w-3.5 h-3.5" /> Mark Paid</button>
              <button className={danger} onClick={onCancel} disabled={actionLoading}><XCircle className="w-3.5 h-3.5" /> Cancel Purchase</button>
            </>
          )}
          {(viewStatus === 'paid' || viewStatus === 'cancelled') && (
            <button className={secondary} onClick={onEditTp}><Pencil className="w-3.5 h-3.5" /> Edit TP</button>
          )}
        </>
      )}
      <button className={util} onClick={onClose} title="Close this bill / back to entry">
        <X className="w-3.5 h-3.5" /> Close
      </button>
    </div>
  )
}
