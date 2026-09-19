import React, { useState, useEffect } from 'react'
import { Modal, ConfirmDialog } from '../Modal'
import { Button } from '../shared/Button'
import { Pencil, Plus, Ban, CheckCircle2, Layers } from 'lucide-react'

// Group Manager — list all groups with member counts + derived outstanding,
// add / rename / deactivate / reactivate. Group IDs never change; renaming
// only updates customer_groups.name.
export function KhataGroupManager({ isOpen, onClose, groups, groupStats, onCreate, onRename, onSetActive, busy }) {
  const [newName, setNewName] = useState('')
  const [editing, setEditing] = useState(null) // {id, name}
  const [editName, setEditName] = useState('')
  const [deactivateTarget, setDeactivateTarget] = useState(null)

  useEffect(() => {
    if (!isOpen) return
    setNewName(''); setEditing(null); setEditName(''); setDeactivateTarget(null)
  }, [isOpen])

  const fmt = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`
  const input = "w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:border-amber-500 outline-none"

  const submitCreate = () => {
    if (!newName.trim()) return
    onCreate(newName.trim())
    setNewName('')
  }
  const submitRename = () => {
    if (!editName.trim() || !editing) return
    onRename(editing.id, editName.trim())
    setEditing(null)
  }

  return (
    <>
    <Modal isOpen={isOpen} onClose={onClose} title="Customer Groups" size="lg"
      footer={<Button variant="secondary" onClick={onClose}>Close</Button>}>
      <div className="space-y-4">
        {/* Add group */}
        <div className="flex gap-2">
          <input className={input} placeholder="New group name (e.g. Indian Oil - Red)"
            value={newName} onChange={e => setNewName(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') submitCreate() }} />
          <Button onClick={submitCreate} icon={Plus} disabled={!newName.trim() || busy}>Add</Button>
        </div>

        {/* Group list */}
        <div className="border border-gray-200 rounded-lg overflow-hidden">
          {groups.length === 0 ? (
            <div className="py-8 text-center text-sm text-gray-400">No customer groups yet</div>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 border-b border-gray-200 text-left">
                  <th className="px-4 py-2 text-[11px] font-semibold text-gray-500 uppercase">Group</th>
                  <th className="px-3 py-2 text-[11px] font-semibold text-gray-500 uppercase text-center">Customers</th>
                  <th className="px-3 py-2 text-[11px] font-semibold text-gray-500 uppercase text-right">Outstanding</th>
                  <th className="px-3 py-2 text-[11px] font-semibold text-gray-500 uppercase text-center">Status</th>
                  <th className="px-3 py-2 text-[11px] font-semibold text-gray-500 uppercase text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {groups.map(g => {
                  const stat = groupStats?.[g.id] || { outstanding: 0 }
                  const active = !!g.is_active
                  return (
                    <tr key={g.id} className={active ? '' : 'opacity-60'}>
                      <td className="px-4 py-2.5">
                        {editing?.id === g.id ? (
                          <div className="flex gap-2">
                            <input className={input} value={editName} onChange={e => setEditName(e.target.value)}
                              onKeyDown={e => { if (e.key === 'Enter') submitRename() }} autoFocus />
                            <Button size="xs" onClick={submitRename} disabled={!editName.trim()}>Save</Button>
                            <Button size="xs" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
                          </div>
                        ) : (
                          <span className="font-semibold text-gray-900 flex items-center gap-2">
                            <Layers className="w-3.5 h-3.5 text-violet-500" />{g.name}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-center text-gray-600">{g.customer_count ?? 0}</td>
                      <td className="px-3 py-2.5 text-right font-bold text-amber-600">{fmt(stat.outstanding)}</td>
                      <td className="px-3 py-2.5 text-center">
                        <span className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${active ? 'bg-emerald-100 text-emerald-700' : 'bg-gray-100 text-gray-500'}`}>
                          {active ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex items-center justify-end gap-1">
                          <button onClick={() => { setEditing(g); setEditName(g.name) }}
                            className="w-7 h-7 flex items-center justify-center rounded-md text-gray-400 hover:bg-gray-100 hover:text-gray-600" title="Rename">
                            <Pencil className="w-4 h-4" />
                          </button>
                          {active ? (
                            <button onClick={() => setDeactivateTarget(g)}
                              className="w-7 h-7 flex items-center justify-center rounded-md text-red-400 hover:bg-red-50 hover:text-red-600" title="Deactivate">
                              <Ban className="w-4 h-4" />
                            </button>
                          ) : (
                            <button onClick={() => onSetActive(g.id, true)}
                              className="w-7 h-7 flex items-center justify-center rounded-md text-emerald-500 hover:bg-emerald-50 hover:text-emerald-600" title="Reactivate">
                              <CheckCircle2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </div>
        <p className="text-[11px] text-gray-400">
          Groups are organizational labels only — outstanding is derived from member customers' Khata. Deactivating hides a group from filters and assignment; members stay linked.
        </p>
      </div>
    </Modal>
    <ConfirmDialog
      isOpen={!!deactivateTarget}
      onClose={() => setDeactivateTarget(null)}
      onConfirm={() => { onSetActive(deactivateTarget.id, false); setDeactivateTarget(null) }}
      title="Deactivate Group"
      message={`Deactivate "${deactivateTarget?.name}"? It'll be hidden from filters and assignment. Members stay linked and you can reactivate it anytime.`}
      confirmLabel="Deactivate"
      confirmVariant="danger"
    />
    </>
  )
}
