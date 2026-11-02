import React, { useState } from 'react'
import { Upload, FileSpreadsheet, CheckCircle, AlertTriangle, XCircle, Loader } from 'lucide-react'
import { TopBar } from '../components/TopBar'
import { Button } from '../components/shared/Button'
import { EmptyState } from '../components/EmptyState'
import { useToast } from '../components/Toast'

// Staged import: pick file -> parse -> preview (match/flag) -> commit.
// Unmatched rows are surfaced for review, never silently discarded.

const TYPES = {
  rawmaterials: {
    label: 'Raw Materials',
    desc: 'Import kitchen/bar raw materials from the client RawMaterial report (.xlsx). Matched items are updated, new items created.',
    pick: 'spreadsheet',
    preview: 'previewRawMaterials',
    commit: 'commitRawMaterials',
  },
  recipes: {
    label: 'Menu + Recipes',
    desc: 'Import menu items and their recipes (BOM) from the client Recipe report (.xls). Missing menu items are created (price 0 — set prices after).',
    pick: 'spreadsheet',
    preview: 'previewRecipes',
    commit: 'commitRecipes',
  },
}

function Stat({ label, value, tone = 'gray' }) {
  const tones = {
    gray: 'bg-gray-100 text-gray-700',
    green: 'bg-green-100 text-green-700',
    amber: 'bg-amber-100 text-amber-700',
    red: 'bg-red-100 text-red-700',
  }
  return (
    <div className={`px-3 py-2 rounded-lg text-center ${tones[tone]}`}>
      <div className="text-lg font-bold">{value}</div>
      <div className="text-[11px] font-medium">{label}</div>
    </div>
  )
}

function MatchBadge({ match, extra }) {
  if (match) return <span className="text-[11px] font-bold text-green-700 bg-green-100 px-1.5 py-0.5 rounded">✓ {match.by === 'name' ? 'name' : match.by}</span>
  return <span className="text-[11px] font-bold text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded">{extra || 'new'}</span>
}

export function Import() {
  const toast = useToast()
  const [activeType, setActiveType] = useState('rawmaterials')
  const [preview, setPreview] = useState(null)
  const [loading, setLoading] = useState(false)
  const [committing, setCommitting] = useState(false)
  const [result, setResult] = useState(null)
  const [filePath, setFilePath] = useState('')

  const cfg = TYPES[activeType]

  const handlePick = async () => {
    setResult(null)
    const pick = await window.api.importData.pickFile(cfg.pick)
    if (!pick.success) return
    setFilePath(pick.filePath)
    setLoading(true)
    setPreview(null)
    try {
      const res = await window.api.importData[cfg.preview](pick.filePath)
      if (!res.success) {
        toast.error(res.error || 'Parse failed')
        return
      }
      setPreview(res)
    } catch (e) {
      toast.error(e.message)
    } finally {
      setLoading(false)
    }
  }

  const handleCommit = async () => {
    if (!preview) return
    setCommitting(true)
    try {
      const payload = activeType === 'rawmaterials'
        ? { items: preview.items }
        : { items: preview.items }
      const res = await window.api.importData[cfg.commit](payload)
      if (!res.success) {
        toast.error(res.error || 'Import failed')
        return
      }
      setResult(res)
      setPreview(null)
      toast.success('Import complete')
    } catch (e) {
      toast.error(e.message)
    } finally {
      setCommitting(false)
    }
  }

  return (
    <div className="flex flex-col h-full">
      <TopBar title="Data Import" subtitle="Import client menu, raw materials and recipes" />
      <div className="flex-1 overflow-auto p-6 space-y-5">
        {/* Type selector */}
        <div className="flex gap-3">
          {Object.entries(TYPES).map(([key, t]) => (
            <button
              key={key}
              onClick={() => { setActiveType(key); setPreview(null); setResult(null) }}
              className={`flex-1 text-left p-4 rounded-xl border-2 transition-colors ${
                activeType === key ? 'border-amber-500 bg-amber-50' : 'border-gray-200 bg-white hover:border-gray-300'
              }`}
            >
              <div className="flex items-center gap-2 font-bold text-gray-900">
                <FileSpreadsheet className="w-4 h-4 text-amber-600" /> {t.label}
              </div>
              <div className="text-xs text-gray-500 mt-1">{t.desc}</div>
            </button>
          ))}
        </div>

        {/* Pick file */}
        <div className="bg-white border border-gray-200 rounded-xl p-5 flex items-center justify-between">
          <div>
            <div className="font-bold text-gray-900">1. Select {cfg.label} file</div>
            <div className="text-xs text-gray-500 mt-0.5">{filePath ? filePath : 'No file selected'}</div>
          </div>
          <Button icon={Upload} onClick={handlePick} disabled={loading}>
            {loading ? 'Parsing…' : 'Choose File & Preview'}
          </Button>
        </div>

        {/* Result */}
        {result && (
          <div className="bg-green-50 border border-green-200 rounded-xl p-5">
            <div className="flex items-center gap-2 font-bold text-green-800 mb-3">
              <CheckCircle className="w-5 h-5" /> Import complete
            </div>
            <div className="flex gap-3 flex-wrap">
              {Object.entries(result).filter(([k]) => !['success'].includes(k)).map(([k, v]) => (
                <Stat key={k} label={k.replace(/_/g, ' ')} value={v} tone="green" />
              ))}
            </div>
          </div>
        )}

        {/* Preview */}
        {preview && (
          <div className="bg-white border border-gray-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="font-bold text-gray-900">2. Review & Import</div>
              <Button icon={CheckCircle} onClick={handleCommit} disabled={committing}>
                {committing ? 'Importing…' : 'Confirm Import'}
              </Button>
            </div>

            {/* Stats */}
            <div className="flex gap-3 flex-wrap">
              <Stat label="Total rows" value={preview.total} />
              {preview.matched !== undefined && <Stat label="Matched" value={preview.matched} tone="green" />}
              {preview.matched_menu !== undefined && <Stat label="Menu matched" value={preview.matched_menu} tone="green" />}
              {preview.new_items !== undefined && <Stat label="New" value={preview.new_items} tone="amber" />}
              {preview.new_menu !== undefined && <Stat label="New menu items" value={preview.new_menu} tone="amber" />}
              {preview.duplicates !== undefined && <Stat label="Duplicates" value={preview.duplicates} tone="amber" />}
              {preview.inactive !== undefined && <Stat label="Inactive" value={preview.inactive} />}
              {preview.unmatched_ingredients !== undefined && <Stat label="Unmatched ingredients" value={preview.unmatched_ingredients} tone="red" />}
              {preview.missing_qty !== undefined && <Stat label="Missing qty" value={preview.missing_qty} tone="red" />}
            </div>

            {/* Table */}
            <div className="border border-gray-200 rounded-lg overflow-hidden max-h-96 overflow-y-auto">
              <table className="w-full text-xs">
                <thead className="bg-gray-50 sticky top-0">
                  <tr>
                    {activeType === 'rawmaterials' ? (
                      <>
                        <th className="text-left px-3 py-2 font-semibold text-gray-600">Name</th>
                        <th className="text-left px-3 py-2 font-semibold text-gray-600">Category</th>
                        <th className="text-left px-3 py-2 font-semibold text-gray-600">Purchase→Consumption</th>
                        <th className="text-right px-3 py-2 font-semibold text-gray-600">Price</th>
                        <th className="text-left px-3 py-2 font-semibold text-gray-600">Status</th>
                      </>
                    ) : (
                      <>
                        <th className="text-left px-3 py-2 font-semibold text-gray-600">Menu Item</th>
                        <th className="text-left px-3 py-2 font-semibold text-gray-600">Ingredients</th>
                        <th className="text-left px-3 py-2 font-semibold text-gray-600">Status</th>
                      </>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {(preview.items || []).map((it, i) => (
                    <tr key={i} className={`border-t border-gray-100 ${it.duplicate_in_file ? 'bg-amber-50' : ''}`}>
                      {activeType === 'rawmaterials' ? (
                        <>
                          <td className="px-3 py-2 font-medium text-gray-900">{it.name}</td>
                          <td className="px-3 py-2 text-gray-600">{it.category}{it.is_liquor ? ' 🍷' : ''}</td>
                          <td className="px-3 py-2 text-gray-600">{it.purchase_unit || '—'} → {it.consumption_qty || it.conversion_qty || '—'} {it.consumption_unit || ''}</td>
                          <td className="px-3 py-2 text-right text-gray-900">₹{it.purchase_price}</td>
                          <td className="px-3 py-2">
                            <MatchBadge match={it.match} extra={it.duplicate_in_file ? 'dup' : 'new'} />
                            {!it.active && <span className="ml-1 text-[11px] text-gray-400">inactive</span>}
                          </td>
                        </>
                      ) : (
                        <>
                          <td className="px-3 py-2 font-medium text-gray-900">{it.name}</td>
                          <td className="px-3 py-2 text-gray-600">
                            {(it.ingredients || []).map((ing, j) => (
                              <div key={j} className="flex items-center gap-1">
                                <span className={ing.match ? '' : 'text-red-600 font-semibold'}>{ing.raw_material}</span>
                                <span className="text-gray-400">{ing.quantity ?? '?'}{ing.unit}</span>
                                {!ing.match && <XCircle className="w-3 h-3 text-red-500" />}
                              </div>
                            ))}
                          </td>
                          <td className="px-3 py-2"><MatchBadge match={it.menu_match} extra="new item" /></td>
                        </>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-[11px] text-gray-500">
              Unmatched ingredients are imported with their source name and flagged — link them to raw materials later from the recipe editor.
            </p>
          </div>
        )}

        {!preview && !result && !loading && (
          <EmptyState icon={FileSpreadsheet} title="No file loaded" description={`Choose a ${cfg.label} file to preview its contents before importing.`} />
        )}
      </div>
    </div>
  )
}
