import React, { useState, useEffect } from 'react'
import { Database, Download, Upload, Trash2, CheckCircle, HardDrive, RefreshCw, AlertTriangle, Eraser, Repeat } from 'lucide-react'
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

  // --- Data Cycle (scheduled keep/wipe) ---
  const [cycle, setCycle] = useState(null)          // live status from cycle:status
  const [cycleDirty, setCycleDirty] = useState(false) // user is editing the draft
  const [cycEnabled, setCycEnabled] = useState(false)
  const [cycPeriod, setCycPeriod] = useState('15')
  const [cycSel, setCycSel] = useState(new Set())
  const [cycRestart, setCycRestart] = useState(true)
  const [cycleModal, setCycleModal] = useState(null) // 'save' | 'run'
  const [cyclePin, setCyclePin] = useState('')
  const [cycleBusy, setCycleBusy] = useState(false)
  const [cycleErr, setCycleErr] = useState('')

  const hydrateCycle = (c) => {
    if (!c?.success) return
    setCycle(c)
    if (!cycleDirty) {
      setCycEnabled(c.enabled)
      setCycPeriod(String(c.periodDays))
      setCycSel(new Set(c.scopes || []))
      setCycRestart(!!c.restartNumbering)
    }
  }

  const load = async () => {
    const [i, b, p, c] = await Promise.all([
      window.api.backup.getInfo(),
      window.api.backup.list(),
      window.api.admin?.resetPreview ? window.api.admin.resetPreview() : Promise.resolve(null),
      window.api.cycle?.status ? window.api.cycle.status() : Promise.resolve(null),
    ])
    // LAN client: backup:list is host-local (lan:false) → error object, not an
    // array. Guard before it reaches backups.map in the render below.
    setInfo(i); setBackups(Array.isArray(b) ? b : []); setResetPreview(p); hydrateCycle(c)
  }

  useEffect(() => { load() }, [])

  // Live refresh when a cycle run/config change lands (this or another window)
  useEffect(() => {
    const off1 = window.api.cycle?.onChanged?.(() => { setCycleDirty(false); load() })
    const off2 = window.api.cycle?.onDue?.(() => load())
    return () => { if (typeof off1 === 'function') off1(); if (typeof off2 === 'function') off2() }
  }, [])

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

  const toggleCycScope = (key) => { setCycleDirty(true); setCycSel(prev => {
    const next = new Set(prev)
    next.has(key) ? next.delete(key) : next.add(key)
    return next
  }) }

  // One PIN modal serves both cycle actions — 'save' pushes the config,
  // 'run' executes backup+wipe immediately.
  const submitCyclePin = async () => {
    if (!/^\d{4}$/.test(cyclePin)) { setCycleErr('Enter your 4-digit owner PIN'); return }
    setCycleBusy(true); setCycleErr('')
    try {
      const r = cycleModal === 'run'
        ? await window.api.cycle.run({ pin: cyclePin })
        : await window.api.cycle.setConfig({
            pin: cyclePin,
            enabled: cycEnabled,
            periodDays: Number(cycPeriod),
            scopes: [...cycSel],
            restartNumbering: cycRestart,
          })
      setCyclePin('')
      if (!r?.success) { setCycleErr(r?.error || 'Failed'); return }
      if (cycleModal === 'run') {
        toast.success(`Cycle reset done — ${r.total ?? 0} rows cleared. Backup saved.`)
      } else {
        toast.success(r.enabled ? `Cycle on — next reset ${r.nextDueAt ? format(parseISO(r.nextDueAt), 'd MMM yyyy') : 'scheduled'}` : 'Cycle turned off')
      }
      setCycleModal(null); setCycleDirty(false); load()
    } catch (e) { setCycleErr(e.message) } finally { setCycleBusy(false) }
  }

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

        {/* Data Cycle — the client's recurring keep/wipe schedule. Every
            N days: backup runs automatically, then the checked groups are
            cleared. The run itself still needs the owner PIN — the
            scheduler only flags that a cycle is due. */}
        <div className={`bg-white border-2 rounded-xl shadow-sm overflow-hidden ${cycle?.due ? 'border-amber-300' : 'border-gray-200'}`}>
          <div className="px-5 py-4 border-b border-gray-100 flex items-start gap-3">
            <div className="w-9 h-9 bg-indigo-50 rounded-xl flex items-center justify-center flex-shrink-0">
              <Repeat className="w-4.5 h-4.5 text-indigo-600" />
            </div>
            <div className="flex-1">
              <h3 className="text-sm font-bold text-gray-900">Data Cycle</h3>
              <p className="text-xs text-gray-500 mt-0.5">
                Every N days the app backs up the full database, then clears the checked groups — the app shows only the current period. Unchecked groups are kept. Stock, purchases, menu and excise records are never cleared.
              </p>
            </div>
            {cycle?.enabled && (
              <span className={`text-[11px] font-extrabold uppercase tracking-wider px-2 py-1 rounded-full ${cycle.due ? 'bg-amber-100 text-amber-700' : 'bg-emerald-50 text-emerald-700'}`}>
                {cycle.due ? 'Cycle due' : 'Scheduled'}
              </span>
            )}
          </div>

          <div className="p-5 space-y-4">
            <div className="flex flex-wrap items-center gap-4">
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={cycEnabled} onChange={e => { setCycleDirty(true); setCycEnabled(e.target.checked) }} className="w-4 h-4 accent-indigo-600" />
                <span className="text-sm font-semibold text-gray-900">Run data cycle</span>
              </label>
              <label className="flex items-center gap-2 text-sm text-gray-700">
                every
                <select value={cycPeriod} onChange={e => { setCycleDirty(true); setCycPeriod(e.target.value) }}
                  className="border border-gray-300 rounded-lg px-2 py-1 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-300">
                  <option value="7">7 days</option>
                  <option value="15">15 days</option>
                  <option value="30">30 days</option>
                  <option value="45">45 days</option>
                </select>
              </label>
              <label className={`flex items-center gap-2 cursor-pointer text-sm ${cycSel.has('bills') ? 'text-gray-700' : 'text-gray-400'}`}>
                <input type="checkbox" checked={cycRestart} onChange={e => { setCycleDirty(true); setCycRestart(e.target.checked) }}
                  disabled={!cycSel.has('bills')} className="w-4 h-4 accent-indigo-600" />
                Restart bill numbering each cycle
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              {RESET_SCOPES.map(s => {
                const info = resetPreview?.scopes?.[s.key]
                const active = cycSel.has(s.key)
                return (
                  <label key={s.key}
                    className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition-all ${active ? 'border-indigo-400 bg-indigo-50' : 'border-gray-200 hover:border-indigo-200'}`}>
                    <input type="checkbox" checked={active} onChange={() => toggleCycScope(s.key)}
                      className="w-4 h-4 mt-0.5 accent-indigo-600" />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-bold text-gray-900">{s.label}</span>
                        <span className={`text-[11px] font-extrabold ${info?.count ? 'text-indigo-600' : 'text-gray-400'}`}>{info?.count ?? 0}</span>
                      </div>
                      <div className="text-[11px] text-gray-500 mt-0.5">{s.desc}</div>
                    </div>
                  </label>
                )
              })}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-gray-100 pt-4">
              <div className="text-xs text-gray-500 space-y-0.5">
                {cycle?.lastResetAt && <div>Last reset: <b className="text-gray-700">{format(parseISO(cycle.lastResetAt), 'd MMM yyyy, h:mm a')}</b></div>}
                {cycle?.enabled && cycle?.nextDueAt && <div>Next reset: <b className="text-gray-700">{format(parseISO(cycle.nextDueAt), 'd MMM yyyy')}</b></div>}
                {!cycle?.enabled && <div>Cycle is off — nothing will be cleared automatically.</div>}
              </div>
              <div className="flex gap-2">
                <Button variant="secondary" size="sm" disabled={!cycleDirty}
                  onClick={() => { setCyclePin(''); setCycleErr(''); setCycleModal('save') }}>
                  Save cycle settings
                </Button>
                <Button variant="danger" size="sm" icon={Eraser}
                  disabled={!cycle?.enabled || (cycle?.scopes || []).length === 0}
                  onClick={() => { setCyclePin(''); setCycleErr(''); setCycleModal('run') }}>
                  Run cycle now
                </Button>
              </div>
            </div>
          </div>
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
                        {info?.detail && <div className="text-[11px] text-gray-400 mt-0.5 truncate" title={info.detail}>{info.detail}</div>}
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

      {/* Cycle PIN modal — same gate as the manual reset; 'save' writes the
          schedule config, 'run' executes backup+wipe right now. */}
      <Modal
        isOpen={!!cycleModal}
        onClose={() => { setCycleModal(null); setCyclePin('') }}
        title={cycleModal === 'run' ? 'Run data cycle now' : 'Confirm cycle settings'}
        size="sm"
        onEnter={submitCyclePin}
        footer={
          <>
            <Button variant="secondary" onClick={() => { setCycleModal(null); setCyclePin('') }}>{t('common.cancel')}</Button>
            <Button variant="danger" onClick={submitCyclePin} loading={cycleBusy}>
              {cycleModal === 'run' ? 'Back up & clear now' : 'Save settings'}
            </Button>
          </>
        }
      >
        <div className="space-y-3 py-2">
          <div className={`border rounded-lg px-3 py-2 text-xs ${cycleModal === 'run' ? 'bg-red-50 border-red-200 text-red-800' : 'bg-indigo-50 border-indigo-200 text-indigo-800'}`}>
            {cycleModal === 'run'
              ? `This backs up the database, then permanently clears: ${[...cycSel].map(k => RESET_SCOPES.find(s => s.key === k)?.label).join(', ') || 'nothing selected'}. Cannot be undone except by restoring the backup.`
              : `Saves the ${cycPeriod}-day cycle${cycEnabled ? ' and turns it ON' : ' (off)'}. Checked groups clear every cycle; unchecked are kept.`}
          </div>
          <div>
            <label className="block text-sm font-semibold text-gray-700 mb-1.5">Owner PIN</label>
            <input
              type="password" inputMode="numeric" maxLength={4} autoFocus
              value={cyclePin}
              onChange={e => { setCyclePin(e.target.value.replace(/\D/g, '').slice(0, 4)); setCycleErr('') }}
              className="w-full px-3 py-2.5 border border-gray-300 rounded-lg text-center text-lg tracking-[0.5em] font-mono focus:outline-none focus:ring-2 focus:ring-indigo-400"
              placeholder="••••"
            />
          </div>
          {cycleErr && <div className="text-xs text-red-600 text-center">{cycleErr}</div>}
        </div>
      </Modal>

      <ConfirmDialog isOpen={!!deleteTarget} onClose={() => setDeleteTarget(null)} onConfirm={handleDelete} loading={deleting}
        title={t('backup.deleteBackup')} message={`${t('backup.deleteBackupConfirm')} "${deleteTarget?.name}"? ${t('backup.deleteBackupWarning')}`}
      />
    </div>
  )
}
