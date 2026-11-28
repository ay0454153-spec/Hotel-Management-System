import React, { useState, useEffect } from 'react'
import { Plus, Check, Clock, X, UserPlus, Users, ClipboardList, LayoutGrid } from 'lucide-react'
import { TopBar } from '../components/TopBar'
import { Button } from '../components/shared/Button'
import { Badge } from '../components/shared/Badge'
import { Modal } from '../components/Modal'
import { Input, Select } from '../components/shared/Input'
import { useToast } from '../components/Toast'
import { useAuthStore } from '../store/authStore'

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

const emptyWaiterForm = () => ({ name: '', pin: '', email: '', password: '' })

const AVATAR_COLORS = ['bg-blue-500', 'bg-violet-500', 'bg-emerald-500', 'bg-orange-500', 'bg-pink-500', 'bg-cyan-500']

// Staff roles ordered for assignment pickers — matches Users.jsx ROLES.
const ROLE_ORDER = ['owner', 'manager', 'cashier', 'kitchen', 'bar', 'waiter']
const ROLE_LABEL = { owner: 'Owner', manager: 'Manager', cashier: 'Cashier', kitchen: 'Kitchen', bar: 'Bar', waiter: 'Waiter' }

export function TaskAssignment() {
  const toast = useToast()
  const { user } = useAuthStore()
  // users:add is owner-only in the ops map — the Add Waiter affordances are
  // hidden for non-owners rather than failing at the server.
  const isOwner = user?.role === 'owner'
  const [tasks, setTasks] = useState([])
  const [waiters, setWaiters] = useState([])
  const [tables, setTables] = useState([])
  const [showAssign, setShowAssign] = useState(false)
  const [showWaiter, setShowWaiter] = useState(false)
  const [showTables, setShowTables] = useState(false)
  const [tableSel, setTableSel] = useState({ waiter_id: '', table_ids: [] })
  const [savingTables, setSavingTables] = useState(false)
  const [filterStatus, setFilterStatus] = useState('')
  const [filterWaiter, setFilterWaiter] = useState('')
  const [form, setForm] = useState(emptyForm())
  const [waiterForm, setWaiterForm] = useState(emptyWaiterForm())
  const [saving, setSaving] = useState(false)
  const [savingWaiter, setSavingWaiter] = useState(false)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    loadWaiters()
    loadTables()
    const off = window.api.tables?.onChanged?.(() => loadTables())
    return () => { try { off?.() } catch (_) {} }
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
      // users:listStaff is the staff-scoped roster — getAll is admin-gated and
      // a denial object there silently emptied this list.
      const users = await window.api.users.listStaff()
      if (!Array.isArray(users)) {
        toast.error(users?.error || 'Could not load the staff roster')
        setWaiters([])
        return
      }
      setWaiters(users
        .filter(u => u.is_active !== 0)
        .sort((a, b) => (ROLE_ORDER.indexOf(a.role) + 9) - (ROLE_ORDER.indexOf(b.role) + 9) || a.name.localeCompare(b.name)))
    } catch (_) {
      toast.error('Could not load the staff roster')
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

  const handleAddWaiter = async () => {
    const name = waiterForm.name.trim()
    if (!name) { toast.error('Waiter name is required'); return }
    if (waiterForm.pin && !/^\d{4}$/.test(waiterForm.pin)) { toast.error('PIN must be exactly 4 digits'); return }
    // users:add requires email + password — auto-fill sensible defaults so a
    // floor manager can add a waiter with just a name (and optional PIN).
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.+|\.+$/g, '') || 'waiter'
    const email = waiterForm.email.trim() || `${slug}@waiter.local`
    const password = waiterForm.password || waiterForm.pin || 'waiter123'
    setSavingWaiter(true)
    try {
      const r = await window.api.users.add({ name, email, password, role: 'waiter', pin: waiterForm.pin || null })
      if (!r?.success) { toast.error(r?.error || 'Failed to add waiter'); return }
      toast.success(`Waiter "${name}" added`)
      setShowWaiter(false)
      setWaiterForm(emptyWaiterForm())
      loadWaiters()
    } finally {
      setSavingWaiter(false)
    }
  }

  const openTableAssign = () => {
    setTableSel({ waiter_id: waiters[0]?.id ? String(waiters[0].id) : '', table_ids: [] })
    setShowTables(true)
  }

  const handleAssignTables = async () => {
    if (!tableSel.waiter_id) { toast.error('Please select a waiter'); return }
    if (!tableSel.table_ids.length) { toast.error('Select at least one table'); return }
    setSavingTables(true)
    try {
      const r = await window.api.tables.assignWaiter(tableSel.table_ids.map(Number), Number(tableSel.waiter_id))
      if (!r?.success) { toast.error(r?.error || 'Failed to assign tables'); return }
      const w = waiters.find(x => String(x.id) === tableSel.waiter_id)
      toast.success(`${r.assigned} table${r.assigned === 1 ? '' : 's'} assigned to ${w?.name || 'waiter'}`)
      setShowTables(false)
      loadTables()
    } finally {
      setSavingTables(false)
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

  const handleUnassignTable = async (tableId) => {
    const r = await window.api.tables.setWaiter(tableId, null)
    if (r?.success) { toast.success('Table unassigned'); loadTables() }
    else toast.error(r?.error || 'Failed to unassign')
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
        actions={
          <div className="flex items-center gap-2">
            {isOwner && <Button size="sm" variant="secondary" icon={UserPlus} onClick={() => setShowWaiter(true)}>Add Waiter</Button>}
            <Button size="sm" variant="secondary" icon={LayoutGrid} onClick={openTableAssign}>Assign Tables</Button>
            <Button size="sm" icon={Plus} onClick={() => setShowAssign(true)}>Assign Task</Button>
          </div>
        }
      />
      <div className="px-3 sm:px-6 pt-4 bg-white border-b border-gray-200 pb-3">
        <div className="flex items-center gap-3 flex-wrap">
          <div className="max-w-xs">
            <Select value={filterStatus} onChange={e => setFilterStatus(e.target.value)}>
              <option value="">All Status</option>
              <option value="pending">Pending</option>
              <option value="in_progress">In Progress</option>
              <option value="completed">Completed</option>
              <option value="cancelled">Cancelled</option>
            </Select>
          </div>
          {/* Waiter roster — horizontal chips, click to filter tasks by waiter */}
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => setFilterWaiter('')}
              className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
                !filterWaiter ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-600 border-gray-300 hover:border-gray-400'
              }`}
            >
              All Waiters
            </button>
            {waiters.map((w, i) => {
              const open = tasks.filter(t => t.waiter_id === w.id && (t.status === 'pending' || t.status === 'in_progress')).length
              const tableCount = tables.filter(t => t.current_waiter_id === w.id).length
              const active = String(w.id) === filterWaiter
              return (
                <button
                  key={w.id}
                  type="button"
                  onClick={() => setFilterWaiter(active ? '' : String(w.id))}
                  className={`flex items-center gap-1.5 pl-1 pr-3 py-1 rounded-full border transition-colors ${
                    active ? 'bg-blue-50 border-blue-400 text-blue-800' : 'bg-white border-gray-300 text-gray-700 hover:border-gray-400'
                  }`}
                >
                  <span className={`w-6 h-6 rounded-full text-[10px] font-bold text-white flex items-center justify-center ${AVATAR_COLORS[i % AVATAR_COLORS.length]}`}>
                    {(w.name || '?').slice(0, 2).toUpperCase()}
                  </span>
                  <span className="text-xs font-semibold">{w.name}</span>
                  <span className="text-[9px] font-bold uppercase text-gray-400">{ROLE_LABEL[w.role] || w.role}</span>
                  {tableCount > 0 && <span className="text-[10px] font-bold bg-blue-100 text-blue-800 rounded-full px-1.5" title="Assigned tables">{tableCount} tbl</span>}
                  {open > 0 && <span className="text-[10px] font-bold bg-amber-100 text-amber-800 rounded-full px-1.5" title="Open tasks">{open}</span>}
                </button>
              )
            })}
            {isOwner && (
              <button
                type="button"
                onClick={() => setShowWaiter(true)}
                className="flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-semibold border border-dashed border-gray-300 text-gray-500 hover:text-blue-600 hover:border-blue-400"
              >
                <UserPlus className="w-3.5 h-3.5" /> Add Waiter
              </button>
            )}
          </div>
        </div>
        {/* Selected waiter's section — the actual table list behind the
            {N} tbl badge on their chip. × unassigns in place. */}
        {filterWaiter && (() => {
          const w = waiters.find(x => String(x.id) === filterWaiter)
          const mine = tables.filter(t => t.current_waiter_id === Number(filterWaiter))
          return (
            <div className="flex items-center gap-2 flex-wrap mt-3 pt-3 border-t border-gray-100">
              <span className="text-xs font-bold text-gray-500">{w?.name || 'Waiter'} — assigned tables:</span>
              {mine.length === 0 && <span className="text-xs text-gray-400">none — use Assign Tables</span>}
              {mine.map(t => (
                <span key={t.id} className="inline-flex items-center gap-1 pl-2.5 pr-1 py-1 rounded-full bg-blue-50 border border-blue-200 text-xs font-semibold text-blue-800">
                  {t.table_number}
                  {t.status !== 'available' && <span className="text-[9px] uppercase text-blue-400">{t.status}</span>}
                  <button
                    type="button"
                    title="Unassign"
                    onClick={() => handleUnassignTable(t.id)}
                    className="w-4 h-4 rounded-full text-blue-400 hover:text-white hover:bg-blue-500 flex items-center justify-center text-[10px] leading-none"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
          )
        })()}
      </div>
      <div className="flex-1 overflow-y-auto p-6">
        {loading ? (
          <div className="text-sm text-gray-400">Loading tasks…</div>
        ) : waiters.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-center">
            <div className="w-14 h-14 rounded-full bg-gray-100 flex items-center justify-center mb-3">
              <Users className="w-7 h-7 text-gray-400" />
            </div>
            <div className="text-sm font-semibold text-gray-700">No waiters on the roster</div>
            <div className="text-xs text-gray-400 mt-1 mb-4">{isOwner ? 'Add your first waiter to start assigning tasks.' : 'Ask the owner to add waiters from the Users screen.'}</div>
            {isOwner && <Button size="sm" icon={UserPlus} onClick={() => setShowWaiter(true)}>Add Waiter</Button>}
          </div>
        ) : (() => {
          const visible = filterWaiter ? tasks.filter(t => String(t.waiter_id) === filterWaiter) : tasks
          return visible.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-center">
              <div className="w-14 h-14 rounded-full bg-gray-100 flex items-center justify-center mb-3">
                <ClipboardList className="w-7 h-7 text-gray-400" />
              </div>
              <div className="text-sm font-semibold text-gray-700">No tasks {filterWaiter ? 'for this waiter' : 'yet'}</div>
              <div className="text-xs text-gray-400 mt-1 mb-4">Assign a task to get started.</div>
              <Button size="sm" icon={Plus} onClick={() => setShowAssign(true)}>Assign Task</Button>
            </div>
          ) : (
          <div className="grid grid-cols-1 gap-3 max-w-4xl">
            {visible.map(task => (
              <div key={task.id} className="bg-white border rounded-xl p-4 flex items-center gap-4">
                <div className="w-10 h-10 rounded-full flex items-center justify-center text-sm font-bold text-white flex-shrink-0 bg-blue-500">
                  {(task.waiter_name || '?').slice(0, 2).toUpperCase()}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-bold text-gray-900">{task.waiter_name || '—'}</span>
                    {task.waiter_role && (
                      <span className="text-[9px] font-bold uppercase tracking-wide bg-gray-100 text-gray-500 rounded px-1.5 py-0.5">
                        {ROLE_LABEL[task.waiter_role] || task.waiter_role}
                      </span>
                    )}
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
          )
        })()}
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
            <div className="flex items-center justify-between -mt-1 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2">
              <p className="text-xs text-amber-700">No waiters yet.</p>
              {isOwner && (
                <button type="button" className="text-xs font-semibold text-blue-600 hover:underline" onClick={() => { setShowAssign(false); setShowWaiter(true); }}>
                  Add Waiter
                </button>
              )}
            </div>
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

      <Modal
        isOpen={showWaiter}
        onClose={() => setShowWaiter(false)}
        title="Add Waiter"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setShowWaiter(false)}>Cancel</Button>
            <Button onClick={handleAddWaiter} loading={savingWaiter} icon={UserPlus}>Add Waiter</Button>
          </>
        }
      >
        <div className="space-y-4">
          <Input
            label="Name *"
            placeholder="e.g. Ravi"
            value={waiterForm.name}
            onChange={e => setWaiterForm(f => ({ ...f, name: e.target.value }))}
            autoFocus
          />
          <Input
            label="Login PIN (4 digits, optional)"
            placeholder="1234"
            inputMode="numeric"
            maxLength={4}
            value={waiterForm.pin}
            onChange={e => setWaiterForm(f => ({ ...f, pin: e.target.value.replace(/\D/g, '').slice(0, 4) }))}
          />
          <Input
            label="Email (optional)"
            placeholder="auto-generated if blank"
            type="email"
            value={waiterForm.email}
            onChange={e => setWaiterForm(f => ({ ...f, email: e.target.value }))}
          />
          <Input
            label="Password (optional)"
            placeholder="defaults to PIN or waiter123"
            type="password"
            value={waiterForm.password}
            onChange={e => setWaiterForm(f => ({ ...f, password: e.target.value }))}
          />
          <p className="text-xs text-gray-400">
            Just a name is enough — the waiter can be assigned tasks immediately. PIN lets them log in via the PIN screen.
          </p>
        </div>
      </Modal>

      <Modal
        isOpen={showTables}
        onClose={() => setShowTables(false)}
        title="Assign Tables to Waiter"
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setShowTables(false)}>Cancel</Button>
            <Button onClick={handleAssignTables} loading={savingTables} icon={LayoutGrid}>Assign {tableSel.table_ids.length ? `(${tableSel.table_ids.length})` : ''}</Button>
          </>
        }
      >
        <div className="space-y-4">
          <Select
            label="Waiter *"
            value={tableSel.waiter_id}
            onChange={e => setTableSel(f => ({ ...f, waiter_id: e.target.value }))}
          >
            <option value="">Select Waiter</option>
            {waiters.filter(w => w.role === 'waiter').map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
          </Select>
          <div>
            <div className="text-xs font-semibold text-gray-600 mb-2">Tables *</div>
            <div className="max-h-[5] overflow-y-auto border border-gray-200 rounded-lg divide-y">
              {(() => {
                const floors = [...new Set(tables.map(t => t.floor_name || 'Tables'))]
                return floors.map(floor => (
                  <div key={floor}>
                    <div className="px-3 py-1.5 bg-gray-50 text-[11px] font-bold text-gray-500 uppercase tracking-wide sticky top-0">{floor}</div>
                    {tables.filter(t => (t.floor_name || 'Tables') === floor).map(t => {
                      const checked = tableSel.table_ids.includes(t.id)
                      const owner = t.current_waiter_id ? waiters.find(w => w.id === t.current_waiter_id)?.name : null
                      return (
                        <label key={t.id} className="flex items-center gap-2.5 px-3 py-2 hover:bg-gray-50 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => setTableSel(f => ({
                              ...f,
                              table_ids: checked ? f.table_ids.filter(x => x !== t.id) : [...f.table_ids, t.id]
                            }))}
                            className="w-4 h-4 accent-blue-600"
                          />
                          <span className="text-sm font-medium text-gray-800 flex-1">{t.table_number}</span>
                          {t.status !== 'available' && <span className="text-[10px] text-gray-400">{t.status}</span>}
                          {owner && <span className="text-[10px] font-semibold text-gray-500">→ {owner}</span>}
                        </label>
                      )
                    })}
                  </div>
                ))
              })()}
              {tables.length === 0 && <div className="px-3 py-4 text-xs text-gray-400">No tables configured.</div>}
            </div>
            <p className="text-xs text-gray-400 mt-1.5">
              Selected tables become this waiter's section — their phone shows only these. Live orders follow the new waiter.
            </p>
          </div>
        </div>
      </Modal>
    </div>
  )
}
