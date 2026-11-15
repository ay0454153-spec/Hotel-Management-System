import React, { useState, useRef, useEffect } from 'react'
import { Download, Printer, FileText, FileSpreadsheet, ChevronDown } from 'lucide-react'
import { Button } from '../shared/Button'
import { useToast } from '../Toast'
import { docToCsv, docFileName } from '../../utils/reportDoc'

// Unified export control for every report: one menu → branded A4 PDF,
// OS print dialog, or save-dialog CSV — all from the same doc descriptor.
// `label` renames the trigger (e.g. 'Tools' when extras are attached);
// `extra` appends [{key,icon,label,onClick,disabled}] below the exports so
// rare one-off actions (imports etc.) share the same overflow menu.
export function ExportMenu({ doc, dateTag, disabled, label = 'Export', extra = [] }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(null) // 'pdf' | 'print' | 'thermal' | 'csv'
  const toast = useToast()
  const ref = useRef(null)

  useEffect(() => {
    if (!open) return
    const close = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])

  const run = async (kind) => {
    if (!doc || busy) return
    setOpen(false)
    setBusy(kind)
    try {
      const name = docFileName(doc, dateTag)
      let r
      if (kind === 'pdf') r = await window.api.docs.pdf(doc, name)
      else if (kind === 'print') r = await window.api.docs.print(doc)
      else if (kind === 'thermal') r = await window.api.docs.printThermal(doc)
      else if (kind === 'thermalDirect') r = await window.api.docs.printThermalDirect(doc)
      else r = await window.api.docs.saveCsv(docToCsv(doc), name)
      if (r?.success && kind === 'thermal') toast.success('Opened 80mm preview')
      else if (r?.success && kind === 'thermalDirect') toast.success('Sent to 80mm printer')
      else if (r?.success && kind !== 'print') toast.success(`Saved: ${r.path}`)
      else if (!r?.success && !r?.canceled) toast.error(r?.error || 'Export failed')
    } catch (e) {
      toast.error(e.message)
    } finally {
      setBusy(null)
    }
  }

  return (
    <div ref={ref} className="relative no-print">
      <Button variant="secondary" size="sm" icon={Download} loading={!!busy}
        disabled={disabled} onClick={() => setOpen((o) => !o)}>
        {label} <ChevronDown className="w-3 h-3 -ml-1" />
      </Button>
      {open && (
        <div className="absolute right-0 top-full mt-1 z-30 w-44 bg-white border border-gray-200 rounded-xl shadow-lg py-1 overflow-hidden">
          {[
            ['pdf', FileText, 'PDF (A4)'],
            ['print', Printer, 'Print'],
            ['thermal', Printer, 'Print 80mm'],
            ['thermalDirect', Printer, '80mm Direct'],
            ['csv', FileSpreadsheet, 'CSV'],
          ].map(([k, Icon, label]) => (
            <button key={k} onClick={() => run(k)}
              className="w-full flex items-center gap-2.5 px-3.5 py-2 text-sm font-semibold text-gray-700 hover:bg-amber-50 hover:text-amber-700 transition-colors">
              <Icon className="w-4 h-4" /> {label}
            </button>
          ))}
          {extra.length > 0 && <div className="my-1 border-t border-gray-100" />}
          {extra.map(({ key, icon: Icon, label, onClick, disabled: exDisabled }) => (
            <button key={key} disabled={exDisabled}
              onClick={() => { setOpen(false); onClick?.() }}
              className="w-full flex items-center gap-2.5 px-3.5 py-2 text-sm font-semibold text-gray-700 hover:bg-amber-50 hover:text-amber-700 transition-colors disabled:opacity-50">
              {Icon && <Icon className="w-4 h-4" />} {label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
