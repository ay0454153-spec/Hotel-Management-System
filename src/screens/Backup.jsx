import React, { useState, useEffect } from 'react'
import { Database, Download, Upload, Trash2, CheckCircle, HardDrive, RefreshCw, AlertTriangle, Eraser } from 'lucide-react'
import { TopBar } from '../components/TopBar'
import { Button } from '../components/shared/Button'
import { Modal, ConfirmDialog } from '../components/Modal'
import { useToast } from '../components/Toast'
import { useT } from '../hooks/useT'
import { format, parseISO } from 'date-fns'

// Reset Center scope definitions — order matches the backend whitelist in
// electron/ipc/maintenance.js. Never includes stock/purchase/excise data.
const RESET_SCOPES = [
  { key: 'bills',     label: 'Bills & sales history',  desc: 'Bills, bill items, payment records' },
  { key: 'orders',    label: 'Orders & KOT',            desc: 'Open/billed orders, kitchen + bar tickets' },
  { key: 'customers', label: 'Customers & khata',       desc: 'Customer list and groups' },
  { key: 'expenses',  label: 'Expenses',                desc: 'Money-out register (categories kept)' },
  { key: 'shifts',    label: 'Shifts',                  desc: 'Day-close / shift history' },
  { key: 'staff',     label: 'Staff users',             desc: 'All non-owner logins (owner stays)' },
  { key: 'layout',    label: 'Table layout',            desc: 'All tables/floors — re-add afterwards' },
]

function fmtSize(bytes) {
  if (bytes > 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${(bytes / 1024).toFixed(1)} KB`
}

export function Backup() {
  const toast = useToast()
  const t = useT()
  const [info, setInfo] = useState(null)
  const [backups, setBackups] = useState([])
  const [loading, setLoading] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [deleting, setDeleting] = useState(false)

  // --- Reset Center ---
  const [resetPreview, setResetPreview] = useState(null)
  const [resetSel, setResetSel] = useState(new Set())
  const [restartNumbering, setRestartNumbering] = useState(false)
  const [resetOpen, setResetOpen] = useState(false)
  const [resetPin, setResetPin] = useState('')
  const [resetBusy, setResetBusy] = useState(false)
  const [resetErr, setResetErr] = useState('')

  const load = async () => {
    const [i, b, p] = await Promise.all([
      window.api.backup.getInfo(),
      window.api.backup.list(),
      window.api.admin?.resetPreview ? window.api.admin.resetPreview() : Promise.resolve(null),
    ])
    setInfo(i); setBackups(b); setResetPreview(p)
  }

  useEffect(() => { load() }, [])

  useEffect(() => {
    window.api.onDatabaseRestored?.(() => {
      toast.success('Database restored successfully. All data refreshed.')
      window.location.reload()
    })
  }, [])

  const handleCreate = async () => {
    setLoading(true)
    const r = await window.api.backup.create()
    setLoading(false)
    if (!r.success) { toast.error(r.error); return }
    toast.success(t('backup.created')); load()
  }

  const handleExport = async () => {
    setLoading(true)
    const r = await window.api.backup.exportToFolder()
    setLoading(false)
    if (r.canceled) return
    if (!r.success) { toast.error(r.error); return }
    toast.success(`${t('backup.exportedTo')}: ${r.path}`)
  }

  const handleRestore = async () => {
    setLoading(true)
    const r = await window.api.backup.restore()
    setLoading(false)
    if (r.canceled) return
    if (!r.success) { toast.error(r.error); return }
    toast.success(r.message)
  }

  const handleDelete = async () => {
    setDeleting(true)
    const r = await window.api.backup.deleteBackup(deleteTarget.path)
    setDeleting(false)
    if (!r.success) { toast.error(r.error); return }
    toast.success(t('backup.deleted')); setDeleteTarget(null); load()
  }

  const toggleScope = (key) => setResetSel(prev => {
    const next = new Set(prev)
    next.has(key) ? next.delete(key) : next.add(key)
    return next
  })

  const selectedCount = [...resetSel].reduce((n, k) => n + (resetPreview?.scopes?.[k]?.count || 0), 0)

  const runReset = async () => {
    if (!/^\d{4}$/.test(resetPin)) { setResetErr('Enter your 4-digit owner PIN'); return }
    setResetBusy(true); setResetErr('')
    try {
      const r = await window.api.admin.resetData({
        pin: resetPin,
        scopes: [...resetSel],
        restartNumbering,
      })
      setResetPin('')
      if (!r?.success) { setResetErr(r?.error || 'Reset failed'); return }
      const total = Object.values(r.deleted || {}).reduce((a, b) => a + b, 0)
      toast.success(`Reset complete — ${total} rows cleared. Backup saved before wiping.`)
      setResetOpen(false); setResetSel(new Set()); setRestartNumbering(false)
      load()
    } catch (e) { setResetErr(e.message) } finally { setResetBusy(false) }
  }

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <TopBar title={t('backup.title')} subtitle={t('backup.subtitle')}
        actions={<Button variant="secondary" size="sm" icon={RefreshCw} onClick={load}>{t('common.refresh')}</Button>}
      />
      <div className="flex-1 overflow-y-auto p-6 space-y-6">

        {/* DB Info */}
        {info && (
          <div className="bg-white border border-gray-200 rounded-xl p-5 shadow-sm">
            <div className="flex items-center gap-3 mb-4">
              <div className="w-10 h-10 bg-blue-100 rounded-xl flex items-center justify-center"><Database className="w-5 h-5 text-blue-600"/></div>
              <div>
                <div className="text-sm font-bold text-gray-900">{t('backup.databaseFile')}</div>
                <div className="text-xs text-gray-500 font-mono truncate max-w-xl">{info.path}</div>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-4">
              <div className="bg-gray-50 rounded-xl p-3">
                <div className="text-xs text-gray-500 mb-1">{t('backup.fileSize')}</div>
                <div className="text-sm font-bold text-gray-900">{info.size ? fmtSize(info.size) : '—'}</div>
              </div>
              <div className="bg-gray-50 rounded-xl p-3">
                <div className="text-xs text-gray-500 mb-1">{t('backup.lastModified')}</div>
                <div className="text-sm font-bold text-gray-900">{info.lastModified ? format(parseISO(info.lastModified), 'd MMM yyyy, h:mm a') : '—'}</div>
              </div>
              <div className="bg-gray-50 rounded-xl p-3">
                <div className="text-xs text-gray-500 mb-1">{t('backup.status')}</div>
                <div className="flex items-center gap-1.5 text-sm font-bold text-emerald-600"><CheckCircle className="w-4 h-4"/> {t('backup.active')}</div>
              </div>
            </div>
          </div>
        )}

        {/* Actions */}
        <div className="grid grid-cols-3 gap-4">
          <div className="bg-white border border-gray-200 rounded-xl p-5 shadow-sm">
            <div className="w-10 h-10 bg-amber-100 rounded-xl flex items-center justify-center mb-3"><HardDrive className="w-5 h-5 text-amber-600"/></div>
            <h3 className="text-sm font-bold text-gray-900 mb-1">{t('backup.createBackup')}</h3>
            <p className="text-xs text-gray-500 mb-4">{t('backup.createBackupDesc')}</p>
            <Button fullWidth loading={loading} onClick={handleCreate} icon={Database}>{t('backup.createBackupNow')}</Button>
          </div>

          <div className="bg-white border border-gray-200 rounded-xl p-5 shadow-sm">
            <div className="w-10 h-10 bg-blue-100 rounded-xl flex items-center justify-center mb-3"><Download className="w-5 h-5 text-blue-600"/></div>
            <h3 className="text-sm font-bold text-gray-900 mb-1">{t('backup.exportBackup')}</h3>
            <p className="text-xs text-gray-500 mb-4">{t('backup.exportBackupDesc')}</p>
            <Button fullWidth variant="secondary" loading={loading} onClick={handleExport} icon={Download}>{t('backup.exportToFolder')}</Button>
          </div>

          <div className="bg-white border border-gray-200 rounded-xl p-5 shadow-sm">
            <div className="w-10 h-10 bg-red-100 rounded-xl flex items-center justify-center mb-3"><Upload className="w-5 h-5 text-red-600"/></div>
            <h3 className="text-sm font-bold text-gray-900 mb-1">{t('backup.restoreBackup')}</h3>
            <p className="text-xs text-gray-500 mb-4">{t('backup.restoreBackupDesc')}</p>
            <Button fullWidth variant="danger" loading={loading} onClick={handleRestore} icon={Upload}>{t('backup.restoreFromFile')}</Button>
          </div>
        </div>

        {/* Backup history */}
        <div className="bg-white border border-gray-200 rounded-xl shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-gray-100">
            <h3 className="text-sm font-bold text-gray-900">{t('backup.backupHistory')}</h3>
            <p className="text-xs text-gray-500 mt-0.5">{t('backup.backupHistoryDesc')}</p>
          </div>
          {backups.length === 0 ? (
            <div className="py-12 flex flex-col items-center justify-center text-center">
              <Database className="w-10 h-10 text-gray-200 mb-2"/>
              <p className="text-sm text-gray-400">{t('backup.noBackups')}</p>
            </div>
          ) : (
            <div className="divide-y divide-gray-50">
              {backups.map((bkp, i) => (
                <div key={i} className="flex items-center justify-between px-5 py-4 hover:bg-gray-50 transition-colors group">
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 bg-emerald-100 rounded-lg flex items-center justify-center"><CheckCircle className="w-4 h-4 text-emerald-600"/></div>
                    <div>
                      <div className="text-sm font-semibold text-gray-900 font-mono">{bkp.name}</div>
                      <div className="text-xs text-gray-500">{bkp.created ? format(parseISO(bkp.created), 'd MMM yyyy · h:mm a') : '—'} · {fmtSize(bkp.size)}</div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button onClick={() => setDeleteTarget(bkp)} className="p-1.5 rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50 transition-colors" title={t('users.tooltipDeleteBackup')}><Trash2 className="w-3.5 h-3.5"/></button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Reset Center — selective wipe of billing/operational data.
            Stock, purchases, suppliers, menu, recipes, excise movements and
            settings are NEVER offered: deleting them would corrupt the
            excise register's stock_movements replay. */}
        <div className="bg-white border-2 border-red-100 rounded-xl shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-red-50 flex items-start gap-3">
            <div className="w-9 h-9 bg-red-50 rounded-xl flex items-center justify-center flex-shrink-0">
              <Eraser className="w-4.5 h-4.5 text-red-600" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-gray-900">Reset Center</h3>
              <p className="text-xs text-gray-500 mt-0.5">
                Clear selected billing & operational data. Stock, purchases, menu and excise records are never touched. A backup is taken automatically before anything is deleted.
              </p>
            </div>
          </div>

          {resetPreview && (
            <>
              {(resetPreview.warnings?.openOrders > 0 || resetPreview.warnings?.unpaidBills > 0 || resetPreview.warnings?.openShifts > 0) && (
                <div className="mx-5 mt-4 flex items-start gap-2 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600 mt-0.5 flex-shrink-0" />
                  <div className="text-xs text-amber-800">
                    {resetPreview.warnings.openOrders > 0 && <div><b>{resetPreview.warnings.openOrders}</b> order(s) still open will be discarded if Orders is selected.</div>}
                    {resetPreview.warnings.unpaidBills > 0 && <div><b>{resetPreview.warnings.unpaidBills}</b> unpaid bill(s) (khata dues) will be wiped if Bills is selected.</div>}
                    {resetPreview.warnings.openShifts > 0 && <div><b>{resetPreview.warnings.openShifts}</b> open shift(s) will be removed if Shifts is selected.</div>}
                  </div>
                </div>
              )}

              <div className="p-5 grid grid-cols-2 gap-2.5">
                {RESET_SCOPES.map(s => {
                  const info = resetPreview.scopes?.[s.key]
                  const active = resetSel.has(s.key)
                  const empty = !info || info.count === 0
                  return (
                    <label key={s.key}
                      className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition-all ${active ? 'border-red-400 bg-red-50' : 'border-gray-200 hover:border-red-200'} ${empty ? 'opacity-45' : ''}`}>
                      <input type="checkbox" checked={active} onChange={() => toggleScope(s.key)}
                        className="w-4 h-4 mt-0.5 accent-red-600" />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-bold text-gray-900">{s.label}</span>
                          <span className={`text-[11px] font-extrabold ${info?.count ? 'text-red-600' : 'text-gray-400'}`}>{info?.count ?? 0}</span>
                        </div>
                        <div className="text-[11px] text-gray-500 mt-0.5">{s.desc}</div>
                        {info?.detail && <div className="text-[10px] text-gray-400 mt-0.5 truncate" title={info.detail}>{info.detail}</div>}
                      </div>
                    </label>
                  )
                })}
              </div>

              <div className="px-5 pb-5 flex items-center justify-between gap-4">
                <label className={`flex items-center gap-2 cursor-pointer ${resetSel.has('bills') ? '' : 'opacity-40 pointer-events-none'}`}>
                  <input type="checkbox" checked={restartNumbering} onChange={e => setRestartNumbering(e.target.checked)}
                    disabled={!resetSel.has('bills')} className="w-4 h-4 accent-red-600" />
                  <span className="text-xs font-semibold text-gray-700">Restart bill numbering from 1</span>
                </label>
                <Button variant="danger" icon={Eraser} disabled={resetSel.size === 0 || selectedCount === 0}
                  onClick={() => { setResetPin(''); setResetErr(''); setResetOpen(true) }}>
                  Reset {selectedCount > 0 ? `${selectedCount} rows` : 'selected'}
                </Button>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Reset confirm — typed owner PIN is the second factor; server verifies
          it against active owner accounts and takes a backup before deleting. */}
      <Modal
        isOpen={resetOpen}
        onClose={() => { setResetOpen(false); setResetPin('') }}
        title="Confirm data reset"
        size="sm"
        onEnter={runReset}
        footer={
          <>
            <Button variant="secondary" onClick={() => { setResetOpen(false); setResetPin('') }}>{t('common.cancel')}</Button>
            <Button variant="danger" onClick={runReset} loading={resetBusy}>Wipe selected data</Button>
          </>
        }
      >
        <div className="space-y-3 py-2">
          <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-xs text-red-800">
            This permanently deletes <b>{selectedCount} rows</b> ({[...resetSel].map(k => RESET_SCOPES.find(s => s.key === k)?.label).join(', ')}).
            A backup file is created automatically first. This cannot be undone except by restoring that backup.
          </div>
          <div>
            <label className="block text-sm font-semibold text-gray-700 mb-1.5">Owner PIN</label>
            <input
              type="password" inputMode="numeric" maxLength={4} autoFocus
              value={resetPin}
              onChange={e => { setResetPin(e.target.value.replace(/\D/g, '').slice(0, 4)); setResetErr('') }}
              className="w-full px-3 py-2.5 border border-gray-300 rounded-lg text-center text-lg tracking-[0.5em] font-mono focus:outline-none focus:ring-2 focus:ring-red-400"
              placeholder="••••"
            />
          </div>
          {resetErr && <div className="text-xs text-red-600 text-center">{resetErr}</div>}
        </div>
      </Modal>

      <ConfirmDialog isOpen={!!deleteTarget} onClose={() => setDeleteTarget(null)} onConfirm={handleDelete} loading={deleting}
        title={t('backup.deleteBackup')} message={`${t('backup.deleteBackupConfirm')} "${deleteTarget?.name}"? ${t('backup.deleteBackupWarning')}`}
      />
    </div>
  )
}
