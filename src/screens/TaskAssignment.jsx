import React, { useState, useEffect } from 'react'
import { Plus, Check, Clock, X } from 'lucide-react'
import { TopBar } from '../components/TopBar'
import { Button } from '../components/shared/Button'
import { Badge } from '../components/shared/Badge'
import { Modal } from '../components/Modal'
import { Input, Select } from '../components/shared/Input'
import { useToast } from '../components/Toast'

const TASK_TYPES = [
  { value: 'serve', label: 'Serve Table' },
  { value: 'take_order', label: 'Take Order' },
  { value: 'clear_table', label: 'Clear Table' },
  { value: 'deliver_food', label: 'Deliver Food' },
  { value: 'deliver_drinks', label: 'Deliver Drinks' },
  { value: 'other', label: 'Other' },
]

const STATUS_VARIANT = {
  pending: 'amber',
  in_progress: 'blue',
  completed: 'green',
  cancelled: 'gray',
}

const emptyForm = () => ({
  waiter_id: '',
  table_id: '',
  task_type: 'serve',
  description: '',
  notes: '',
})

export function TaskAssignment() {
  const toast = useToast()
  const [tasks, setTasks] = useState([])
  const [waiters, setWaiters] = useState([])
  const [tables, setTables] = useState([])
  const [showAssign, setShowAssign] = useState(false)
  const [filterStatus, setFilterStatus] = useState('')
  const [form, setForm] = useState(emptyForm())
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    loadWaiters()
    loadTables()
  }, [])

  useEffect(() => {
    loadTasks()
    const off = window.api.waiterTasks?.onChanged?.(() => loadTasks())
    return () => { try { off?.() } catch (_) {} }
  }, [filterStatus])

  const loadTasks = async () => {
    setLoading(true)
    try {
      const data = await window.api.waiterTasks.list(null, filterStatus || null)
      setTasks(Array.isArray(data) ? data : [])
    } catch (_) {
      setTasks([])
    } finally {
      setLoading(false)
    }
  }

  const loadWaiters = async () => {
    try {
      const users = await window.api.users.getAll()
      setWaiters((users || []).filter(u => u.role === 'waiter' && u.is_active !== 0))
    } catch (_) {
      setWaiters([])
    }
  }

  const loadTables = async () => {
    try {
      const data = await window.api.tables.getAll()
      setTables(Array.isArray(data) ? data : [])
    } catch (_) {
      setTables([])
    }
  }

  const handleAssign = async () => {
    if (!form.waiter_id) { toast.error('Please select a waiter'); return }
    if (!form.task_type) { toast.error('Please select a task type'); return }
    setSaving(true)
    try {
      const r = await window.api.waiterTasks.assign({
        waiter_id: Number(form.waiter_id),
        table_id: form.table_id ? Number(form.table_id) : null,
        task_type: form.task_type,
        description: form.description,
        notes: form.notes,
      })
      if (!r?.success) { toast.error(r?.error || 'Failed to assign task'); return }
      toast.success('Task assigned')
      setShowAssign(false)
      setForm(emptyForm())
      loadTasks()
    } finally {
      setSaving(false)
    }
  }

  const handleUpdateStatus = async (taskId, status) => {
    const r = await window.api.waiterTasks.update(taskId, { status })
    if (r?.success) {
      toast.success('Task updated')
      loadTasks()
    } else {
      toast.error(r?.error || 'Failed to update task')
    }
  }

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <TopBar
        title="Task Assignment"
        subtitle="Assign and track waiter tasks"
        actions={<Button size="sm" icon={Plus} onClick={() => setShowAssign(true)}>Assign Task</Button>}
      />
      <div className="px-6 pt-4 bg-white border-b border-gray-200 pb-3">
        <div className="flex gap-2 max-w-xs">
          <Select value={filterStatus} onChange={e => setFilterStatus(e.target.value)}>
            <option value="">All Status</option>
            <option value="pending">Pending</option>
            <option value="in_progress">In Progress</option>
            <option value="completed">Completed</option>
            <option value="cancelled">Cancelled</option>
          </Select>
        </div>
      </div>
      <div className="flex-1 overflow-y-auto p-6">
        {loading ? (
          <div className="text-sm text-gray-400">Loading tasks…</div>
        ) : tasks.length === 0 ? (
          <div className="text-sm text-gray-400">No tasks yet — assign one to a waiter.</div>
        ) : (
          <div className="grid grid-cols-1 gap-3 max-w-4xl">
            {tasks.map(task => (
              <div key={task.id} className="bg-white border rounded-xl p-4 flex items-center gap-4">
                <div className="w-10 h-10 rounded-full flex items-center justify-center text-sm font-bold text-white flex-shrink-0 bg-blue-500">
                  {(task.waiter_name || '?').slice(0, 2).toUpperCase()}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-bold text-gray-900">{task.waiter_name || '—'}</span>
                    <Badge variant={STATUS_VARIANT[task.status] || 'gray'}>{task.status}</Badge>
                  </div>
                  <div className="text-xs text-gray-500 mt-0.5">
                    {TASK_TYPES.find(t => t.value === task.task_type)?.label || task.task_type}
                    {task.table_number ? ` — Table ${task.table_number}` : ''}
                    {task.floor_name ? ` · ${task.floor_name}` : ''}
                  </div>
                  {task.description ? <div className="text-xs text-gray-600 mt-1">{task.description}</div> : null}
                </div>
                <div className="flex items-center gap-1.5 flex-shrink-0">
                  {task.status === 'pending' && (
                    <button
                      type="button"
                      title="Start"
                      onClick={() => handleUpdateStatus(task.id, 'in_progress')}
                      className="p-2 rounded-lg text-gray-400 hover:text-blue-600 hover:bg-blue-50"
                    >
                      <Clock className="w-4 h-4" />
                    </button>
                  )}
                  {(task.status === 'pending' || task.status === 'in_progress') && (
                    <button
                      type="button"
                      title="Complete"
                      onClick={() => handleUpdateStatus(task.id, 'completed')}
                      className="p-2 rounded-lg text-gray-400 hover:text-green-600 hover:bg-green-50"
                    >
                      <Check className="w-4 h-4" />
                    </button>
                  )}
                  {(task.status === 'pending' || task.status === 'in_progress') && (
                    <button
                      type="button"
                      title="Cancel"
                      onClick={() => handleUpdateStatus(task.id, 'cancelled')}
                      className="p-2 rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <Modal
        isOpen={showAssign}
        onClose={() => setShowAssign(false)}
        title="Assign Task"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setShowAssign(false)}>Cancel</Button>
            <Button onClick={handleAssign} loading={saving}>Assign</Button>
          </>
        }
      >
        <div className="space-y-4">
          <Select
            label="Waiter *"
            value={form.waiter_id}
            onChange={e => setForm(f => ({ ...f, waiter_id: e.target.value }))}
          >
            <option value="">Select Waiter</option>
            {waiters.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
          </Select>
          {waiters.length === 0 && (
            <p className="text-xs text-amber-600 -mt-2">No active waiter users found. Add a user with role Waiter under Users first.</p>
          )}
          <Select
            label="Task Type *"
            value={form.task_type}
            onChange={e => setForm(f => ({ ...f, task_type: e.target.value }))}
          >
            {TASK_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
          </Select>
          <Select
            label="Table (Optional)"
            value={form.table_id}
            onChange={e => setForm(f => ({ ...f, table_id: e.target.value }))}
          >
            <option value="">No Table</option>
            {tables.map(t => (
              <option key={t.id} value={t.id}>
                {t.table_number}{t.floor_name ? ` · ${t.floor_name}` : ''}
              </option>
            ))}
          </Select>
          <Input
            label="Description"
            placeholder="Task details…"
            value={form.description}
            onChange={e => setForm(f => ({ ...f, description: e.target.value }))}
          />
          <Input
            label="Notes"
            placeholder="Additional notes…"
            value={form.notes}
            onChange={e => setForm(f => ({ ...f, notes: e.target.value }))}
          />
        </div>
      </Modal>
    </div>
  )
}
