import React, { useState } from 'react'
import { Upload, CheckCircle, XCircle, AlertTriangle, FileSpreadsheet, ArrowRight } from 'lucide-react'
import { Modal } from '../Modal'
import { Button } from '../shared/Button'
import { useToast } from '../Toast'

// Menu CSV import — the Export CSV from this screen is the edit vehicle:
// client changes names/prices/codes in Excel, re-imports. Preview classifies
// every row (update/create/skip + per-field diff + warnings) BEFORE a single
// write; commit runs server-side inside one transaction with a DB snapshot.
export function MenuImportModal({ isOpen, onClose, onImported }) {
  const toast = useToast()
  const [filePath, setFilePath] = useState('')
  const [preview, setPreview] = useState(null)
  const [result, setResult] = useState(null)
  const [loading, setLoading] = useState(false)
  const [committing, setCommitting] = useState(false)

  const reset = () => { setFilePath(''); setPreview(null); setResult(null) }
  const close = () => { reset(); onClose() }

  const pick = async () => {
    setResult(null)
    const p = await window.api.importData.pickFile('spreadsheet')
    if (!p?.success || !p.filePath) return
    setFilePath(p.filePath)
    setLoading(true)
    setPreview(null)
    try {
      const r = await window.api.menu.importPreview(p.filePath)
      if (!r?.success) { toast.error(r?.error || 'Parse failed'); return }
      setPreview(r)
    } catch (e) { toast.error(e.message) }
    finally { setLoading(false) }
  }

  const commit = async () => {
    if (!preview) return
    setCommitting(true)
    try {
      const r = await window.api.menu.commitImport({ items: preview.items })
      if (!r?.success) { toast.error(r?.error || 'Import failed'); return }
      setResult(r)
      setPreview(null)
      toast.success(`Import done — ${r.updated} updated, ${r.created} created`)
      window.dispatchEvent(new Event('menu-changed'))
      onImported?.()
    } catch (e) { toast.error(e.message) }
    finally { setCommitting(false) }
  }

  const stat = (label, value, cls) => (
    <div className={`px-3 py-1.5 rounded-lg text-center ${cls}`}>
      <div className="text-base font-bold leading-tight">{value}</div>
      <div className="text-[10px] font-semibold">{label}</div>
    </div>
  )

  const actionBadge = (it) => {
    if (it.errors?.length) return <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-red-100 text-red-700">error</span>
    if (it.action === 'update') return <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-blue-100 text-blue-700">update</span>
    if (it.action === 'create') return <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-700">new</span>
    return <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-gray-100 text-gray-500">skip</span>
  }

  const applicable = preview ? preview.items.filter(i => (i.action === 'update' || i.action === 'create') && !i.errors?.length).length : 0

  return (
    <Modal isOpen={isOpen} onClose={close} title="Import Menu Items (CSV)" size="5xl"
      footer={
        <>
          <span className="text-[11px] text-gray-400 mr-auto">
            Tip: Export CSV from this screen, edit it, import it back here.
          </span>
          <Button variant="secondary" onClick={close}>{result ? 'Close' : 'Cancel'}</Button>
          {preview && !result && (
            <Button icon={CheckCircle} onClick={commit} loading={committing} disabled={!applicable}>
              Confirm Import ({applicable})
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4">
        {/* File pick */}
        <div className="flex items-center justify-between gap-3 bg-gray-50 border border-gray-200 rounded-xl px-4 py-3">
          <div className="min-w-0">
            <div className="text-sm font-bold text-gray-800">1. Pick the edited CSV</div>
            <div className="text-[11px] text-gray-500 truncate">{filePath || 'No file selected — columns are matched by header name'}</div>
          </div>
          <Button variant="secondary" size="sm" icon={Upload} onClick={pick} loading={loading}>
            {loading ? 'Parsing…' : 'Choose File'}
          </Button>
        </div>

        {/* Result summary */}
        {result && (
          <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4">
            <div className="flex items-center gap-2 font-bold text-emerald-800 mb-2">
              <CheckCircle className="w-4 h-4" /> Import complete
            </div>
            <div className="flex gap-2 flex-wrap">
              {stat('Updated', result.updated, 'bg-emerald-100 text-emerald-700')}
              {stat('Created', result.created, 'bg-emerald-100 text-emerald-700')}
              {stat('Skipped', result.skipped, 'bg-gray-100 text-gray-600')}
              {result.errors?.length > 0 && stat('Errors', result.errors.length, 'bg-red-100 text-red-700')}
            </div>
            {result.errors?.length > 0 && (
              <div className="mt-3 text-[11px] text-red-700 space-y-0.5 max-h-28 overflow-y-auto">
                {result.errors.map((e, i) => <div key={i}>Row {e.row} ({e.name}): {e.error}</div>)}
              </div>
            )}
          </div>
        )}

        {/* Preview */}
        {preview && (
          <div className="space-y-3">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-sm font-bold text-gray-800">2. Review</span>
              {stat('Rows', preview.total, 'bg-gray-100 text-gray-700')}
              {stat('Updates', preview.updates, 'bg-blue-100 text-blue-700')}
              {stat('New', preview.creates, 'bg-emerald-100 text-emerald-700')}
              {stat('Skipped', preview.skips, 'bg-gray-100 text-gray-500')}
              {preview.errors > 0 && stat('Errors', preview.errors, 'bg-red-100 text-red-700')}
            </div>

            <div className="border border-gray-200 rounded-lg overflow-hidden max-h-[50vh] overflow-y-auto">
              <table className="w-full text-xs">
                <thead className="bg-gray-50 sticky top-0">
                  <tr>
                    {['Row', 'Item', 'Action', 'Changes', 'Notes'].map(h => (
                      <th key={h} className="text-left px-3 py-2 font-bold text-gray-500 uppercase tracking-wider">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {preview.items.map((it, i) => (
                    <tr key={i} className={it.errors?.length ? 'bg-red-50/50' : it.action === 'create' ? 'bg-emerald-50/40' : ''}>
                      <td className="px-3 py-1.5 text-gray-400 tabular-nums">{it.row}</td>
                      <td className="px-3 py-1.5 font-semibold text-gray-800 max-w-[160px] truncate">{it.name || '—'}{it.id ? <span className="text-gray-400 font-normal"> #{it.id}</span> : ''}</td>
                      <td className="px-3 py-1.5">{actionBadge(it)}</td>
                      <td className="px-3 py-1.5 text-gray-600 max-w-[260px]">
                        {(it.changes || []).slice(0, 4).map((c, j) => (
                          <div key={j} className="flex items-center gap-1 truncate">
                            <span className="font-semibold">{c.field}:</span>
                            <span className="line-through text-gray-400 truncate">{String(c.from ?? '—')}</span>
                            <ArrowRight className="w-3 h-3 flex-shrink-0" />
                            <span className="truncate">{String(c.to ?? '—')}</span>
                          </div>
                        ))}
                        {(it.changes || []).length > 4 && <div className="text-gray-400">+{it.changes.length - 4} more</div>}
                      </td>
                      <td className="px-3 py-1.5 max-w-[220px]">
                        {(it.errors || []).map((e, j) => (
                          <div key={`e${j}`} className="flex items-start gap-1 text-red-600"><XCircle className="w-3 h-3 mt-0.5 flex-shrink-0" />{e}</div>
                        ))}
                        {(it.warnings || []).map((w, j) => (
                          <div key={`w${j}`} className="flex items-start gap-1 text-amber-600"><AlertTriangle className="w-3 h-3 mt-0.5 flex-shrink-0" />{w}</div>
                        ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-[11px] text-gray-400">
              Blank cells keep the current value. SCM Code / Excise / Stock columns are read-only — they come from Bar Stock, not the menu.
              A DB snapshot is taken automatically before anything is written.
            </p>
          </div>
        )}

        {!preview && !result && !loading && (
          <div className="flex flex-col items-center justify-center py-8 text-center">
            <FileSpreadsheet className="w-10 h-10 text-gray-300 mb-2" />
            <div className="text-sm font-semibold text-gray-600">No file loaded</div>
            <div className="text-[11px] text-gray-400 mt-1 max-w-sm">
              Rows with an ID update that menu item; rows without an ID create new items.
              Same name/short-code/barcode guards as the edit form apply.
            </div>
          </div>
        )}
      </div>
    </Modal>
  )
}
