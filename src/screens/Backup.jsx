import React, { useState, useEffect } from 'react'
import { Database, Download, Upload, Trash2, CheckCircle, HardDrive, RefreshCw } from 'lucide-react'
import { TopBar } from '../components/TopBar'
import { Button } from '../components/shared/Button'
import { ConfirmDialog } from '../components/Modal'
import { useToast } from '../components/Toast'
import { useT } from '../hooks/useT'
import { format, parseISO } from 'date-fns'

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

  const load = async () => {
    const [i, b] = await Promise.all([window.api.backup.getInfo(), window.api.backup.list()])
    setInfo(i); setBackups(b)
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
                  <div className="flex items-center gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                    <button onClick={() => setDeleteTarget(bkp)} className="p-1.5 rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50 transition-colors" title={t('users.tooltipDeleteBackup')}><Trash2 className="w-3.5 h-3.5"/></button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <ConfirmDialog isOpen={!!deleteTarget} onClose={() => setDeleteTarget(null)} onConfirm={handleDelete} loading={deleting}
        title={t('backup.deleteBackup')} message={`${t('backup.deleteBackupConfirm')} "${deleteTarget?.name}"? ${t('backup.deleteBackupWarning')}`}
      />
    </div>
  )
}
