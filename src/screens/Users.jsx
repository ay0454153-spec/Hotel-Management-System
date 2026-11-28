import React, { useState, useEffect, useCallback, useMemo } from 'react'
import { useServiceChanged } from '../hooks/useServiceChanged'
import { Users as UsersIcon, Plus, Edit2, UserX, UserCheck, Key, Lock, Search, Shield } from 'lucide-react'
import { TopBar } from '../components/TopBar'
import { Button } from '../components/shared/Button'
import { EmptyState } from '../components/EmptyState'
import { Modal } from '../components/Modal'
import { Input, Select } from '../components/shared/Input'
import { Badge } from '../components/shared/Badge'
import { useToast } from '../components/Toast'
import { useAuthStore } from '../store/authStore'
import { useT } from '../hooks/useT'
import { TILE_BAND } from '../utils/rowNav'

const ROLES = ['owner','manager','cashier','kitchen','bar','waiter']
const ROLE_COLORS = { owner:'purple', manager:'blue', cashier:'amber', kitchen:'orange', bar:'green', waiter:'gray' }
const ROLE_DESC = { owner:'Full access to all features', manager:'All except system settings', cashier:'POS, tables, billing only', kitchen:'Kitchen orders view', bar:'Bar orders view', waiter:'Table orders via phone/PWA — no billing' }

export function Users() {
  const toast = useToast()
  const t = useT()
  const { user: currentUser } = useAuthStore()
  const [users, setUsers] = useState([])
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [showAdd, setShowAdd] = useState(false)
  const [editUser, setEditUser] = useState(null)
  const [showPwd, setShowPwd] = useState(null)
  const [showPin, setShowPin] = useState(null)
  const [pwdForm, setPwdForm] = useState({ password: '', confirm: '' })
  const [pinForm, setPinForm] = useState({ pin: '', confirm: '' })
  const [form, setForm] = useState({ name: '', email: '', phone: '', password: '', role: 'cashier', pin: '', pinConfirm: '' })
  // Access drawer — preset + per-key overrides for one target user.
  const [accessUser, setAccessUser] = useState(null)
  const [catalog, setCatalog] = useState(null)
  const [accessPreset, setAccessPreset] = useState('cashier')
  const [accessOverrides, setAccessOverrides] = useState({})
  const [accessSaving, setAccessSaving] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const data = await window.api.users.getAll()
      if (data && data.success === false) toast.error(data.error || 'Insufficient permission for this action')
      setUsers(Array.isArray(data) ? data : [])
    } catch (e) {
      // A thrown IPC call must never wedge the spinner — show the error and
      // render the empty state so the screen stays usable.
      toast.error(e?.message || 'Failed to load users')
      setUsers([])
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [])

  // users:* writes broadcast service-changed — staff edits on another
  // screen/PC refresh this list instantly.
  useServiceChanged(load)

  const handleSave = async () => {
    if (!form.name || !form.email) { toast.error(t('users.nameEmailRequired')); return }
    if (!editUser && !form.password) { toast.error(t('users.passwordRequired')); return }
    if (!editUser && form.password.length < 6) { toast.error(t('users.passwordMinLength')); return }
    if (!editUser && form.pin !== form.pinConfirm) { toast.error(t('pin.pinsDoNotMatch')); return }
    if (!editUser && form.pin && !/^\d{4}$/.test(form.pin)) { toast.error(t('pin.pinMustBe4Digits')); return }

    if (editUser) {
      const r = await window.api.users.update(editUser.id, form)
      if (!r.success) { toast.error(r.error); return }
      toast.success(t('users.userUpdated'))
    } else {
      const r = await window.api.users.add(form)
      if (!r.success) { toast.error(r.error); return }
      toast.success(t('users.userCreated'))
    }
    setShowAdd(false); setEditUser(null)
    setForm({ name: '', email: '', phone: '', password: '', role: 'cashier', pin: '', pinConfirm: '' }); load()
  }

  const handleToggle = async (user) => {
    const r = await window.api.users.toggleActive(user.id)
    if (!r.success) { toast.error(r.error); return }
    toast.success(r.newState ? t('users.userActivated') : t('users.userDeactivated')); load()
  }

  const handleResetPwd = async () => {
    if (!pwdForm.password || pwdForm.password.length < 6) { toast.error(t('users.passwordMinLength')); return }
    if (pwdForm.password !== pwdForm.confirm) { toast.error(t('users.passwordsDoNotMatch')); return }
    const r = await window.api.users.resetPassword(showPwd.id, pwdForm.password)
    if (!r.success) { toast.error(r.error); return }
    toast.success(t('users.passwordReset')); setShowPwd(null); setPwdForm({ password: '', confirm: '' })
  }

  const handleSetPin = async () => {
    if (!pinForm.pin || !/^\d{4}$/.test(pinForm.pin)) { toast.error(t('pin.pinMustBe4Digits')); return }
    if (pinForm.pin !== pinForm.confirm) { toast.error(t('pin.pinsDoNotMatch')); return }
    const r = await window.api.auth.setPin({ userId: showPin.id, pin: pinForm.pin })
    if (!r.success) { toast.error(r.error); return }
    toast.success(t('pin.pinSetSuccessfully')); setShowPin(null); setPinForm({ pin: '', confirm: '' }); load()
  }

  const openEdit = (user) => { setEditUser(user); setForm({ name: user.name, email: user.email, phone: user.phone || '', password: '', role: user.role, pin: '', pinConfirm: '' }); setShowAdd(true) }

  // ── Access drawer ──────────────────────────────────────────────────────
  // Owner-only editing of a user's preset + overrides. Effective value per
  // key = override ?? preset — toggles write the override; "default" clears it.
  const openAccess = async (user) => {
    try {
      let cat = catalog
      if (!cat) {
        cat = await window.api.users.getPermissionCatalog()
        if (!cat?.keys?.length) { toast.error(t('users.accessCatalogUnavailable')); return }
        setCatalog(cat)
      }
      let stored = {}
      try { stored = user.permissions ? JSON.parse(user.permissions) : {} } catch (_) {}
      setAccessPreset(stored.preset || user.role || 'cashier')
      setAccessOverrides(stored.overrides || {})
      setAccessUser(user)
    } catch (e) { toast.error(e.message) }
  }

  // Effective value shown on the toggle row.
  const accessEff = useMemo(() => {
    if (!catalog) return {}
    const eff = {}
    for (const d of catalog.keys) {
      const o = accessOverrides[d.key]
      if (o === 0 || o === 1 || o === 2) eff[d.key] = o
      else eff[d.key] = catalog.presets?.[accessPreset]?.[d.key] ?? 0
    }
    return eff
  }, [catalog, accessPreset, accessOverrides])

  const setAccess = (key, v) => {
    const presetVal = catalog.presets?.[accessPreset]?.[key] ?? 0
    // Same as preset → clear the override (row inherits the baseline).
    setAccessOverrides(prev => {
      const next = { ...prev }
      if (v === presetVal) delete next[key]
      else next[key] = v
      return next
    })
  }

  const saveAccess = async () => {
    setAccessSaving(true)
    const r = await window.api.users.setPermissions(accessUser.id, { preset: accessPreset, overrides: accessOverrides })
    setAccessSaving(false)
    if (!r?.success) { toast.error(r?.error || 'Save failed'); return }
    toast.success(`${t('users.accessSaved')} — ${accessUser.name}`)
    // Editing the currently signed-in user? Refresh the live perm map so
    // nav/routes re-gate without a re-login. (Self-edit is blocked server-side.)
    const { refreshPerms } = useAuthStore.getState()
    if (accessUser.id === currentUser?.id) refreshPerms()
    setAccessUser(null); load()
  }

  // Arrow-key nav — ↑/↓ move the highlighted card, Enter opens edit.
  // Works while typing in search (input onKeyDown) and after (window listener).
  const filteredUsers = users.filter(u => {
    const q = search.trim().toLowerCase()
    if (!q) return true
    return `${u.name||''} ${u.email||''} ${u.phone||''} ${u.role||''}`.toLowerCase().includes(q)
  })
  const [highlightedIdx, setHighlightedIdx] = useState(-1)
  useEffect(() => { setHighlightedIdx(-1) }, [search])
  const modalOpen = showAdd || editUser || showPwd || showPin || accessUser
  const navKey = (e) => {
    if (modalOpen) return
    if (e.key === 'ArrowDown') { e.preventDefault(); setHighlightedIdx(i => Math.min(i + 1, filteredUsers.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHighlightedIdx(i => Math.max(i - 1, 0)) }
    else if (e.key === 'Enter') {
      const idx = highlightedIdx < 0 ? 0 : highlightedIdx
      if (filteredUsers[idx]) { e.preventDefault(); openEdit(filteredUsers[idx]) }
    }
  }
  useEffect(() => {
    const onKey = (e) => {
      const tag = (e.target?.tagName || '').toLowerCase()
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable) return
      if (modalOpen) return
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter') navKey(e)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [filteredUsers, highlightedIdx, modalOpen])
  useEffect(() => {
    if (highlightedIdx < 0) return
    document.querySelector(`[data-row-idx="${highlightedIdx}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [highlightedIdx])

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <TopBar title={t('users.title')} subtitle={t('users.subtitle')}
        actions={<Button size="sm" icon={Plus} onClick={() => { setEditUser(null); setForm({ name:'',email:'',phone:'',password:'',role:'cashier',pin:'',pinConfirm:'' }); setShowAdd(true) }}>{t('users.addUser')}</Button>}
      />
      <div className="px-3 sm:px-6 pt-4 bg-white border-b border-gray-200 pb-3">
        <div className="relative max-w-xs">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            onKeyDown={navKey}
            placeholder="Search name, email or role… (↑↓ Enter)"
            className="w-full pl-8 pr-3 py-1.5 text-xs border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400 focus:border-amber-400"
          />
        </div>
      </div>
      <div className="flex-1 overflow-y-auto p-6" style={{ scrollPaddingTop: 52, scrollPaddingBottom: 72 }}>
        {loading ? (
          <div className="flex items-center justify-center h-48"><div className="w-6 h-6 border-2 border-amber-500/30 border-t-amber-500 rounded-full animate-spin"/></div>
        ) : users.length === 0 ? (
          <EmptyState icon={UsersIcon} title={t('users.noUsers')} description={t('users.noUsersDesc')} action={() => setShowAdd(true)} actionLabel={t('users.addFirstUser')} actionIcon={Plus} />
        ) : (
          <div className="grid grid-cols-1 gap-3 max-w-3xl">
            {filteredUsers.map((user, nIdx) => (
              <div key={user.id} data-row-idx={nIdx} className={`bg-white border rounded-xl p-4 flex items-center gap-4 ${!user.is_active ? 'opacity-60' : ''} ${nIdx === highlightedIdx ? TILE_BAND : 'border-gray-200'}`}>
                <div className={`w-10 h-10 rounded-full flex items-center justify-center text-sm font-bold text-white flex-shrink-0 ${
                  user.role==='owner'?'bg-purple-500':user.role==='manager'?'bg-blue-500':user.role==='cashier'?'bg-amber-500':user.role==='kitchen'?'bg-orange-500':user.role==='waiter'?'bg-teal-500':'bg-emerald-500'
                }`}>{user.name?.slice(0,2).toUpperCase()}</div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold text-gray-900">{user.name}</span>
                    {user.id === currentUser?.id && <span className="text-xs text-amber-600 bg-amber-50 px-1.5 py-0.5 rounded font-semibold">{t('users.you')}</span>}
                    <Badge variant={ROLE_COLORS[user.role] || 'gray'}>{user.role}</Badge>
                    {!user.is_active && <Badge variant="gray">{t('users.inactive')}</Badge>}
                  </div>
                  <div className="text-xs text-gray-500 mt-0.5">{user.email}{user.phone ? ` · ${user.phone}` : ''}</div>
                </div>
                <div className="flex items-center gap-1.5 flex-shrink-0">
                  {currentUser?.role === 'owner' && user.role !== 'owner' && user.id !== currentUser?.id && (
                    <button onClick={() => openAccess(user)} className="p-2 rounded-lg text-gray-400 hover:text-purple-600 hover:bg-purple-50 transition-colors" title={t('users.accessTooltip')}><Shield className="w-3.5 h-3.5"/></button>
                  )}
                  <button onClick={() => { setShowPin(user); setPinForm({pin:'',confirm:''}) }} className="p-2 rounded-lg text-gray-400 hover:text-emerald-600 hover:bg-emerald-50 transition-colors" title={t('users.tooltipSetPin')}><Lock className="w-3.5 h-3.5"/></button>
                  <button onClick={() => { setShowPwd(user); setPwdForm({password:'',confirm:''}) }} className="p-2 rounded-lg text-gray-400 hover:text-blue-600 hover:bg-blue-50 transition-colors" title={t('users.tooltipResetPassword')}><Key className="w-3.5 h-3.5"/></button>
                  <button onClick={() => openEdit(user)} className="p-2 rounded-lg text-gray-400 hover:text-amber-600 hover:bg-amber-50 transition-colors" title={t('users.tooltipEdit')}><Edit2 className="w-3.5 h-3.5"/></button>
                  {user.id !== currentUser?.id && (
                    <button onClick={() => handleToggle(user)} className={`p-2 rounded-lg transition-colors ${user.is_active ? 'text-gray-400 hover:text-red-600 hover:bg-red-50' : 'text-gray-400 hover:text-emerald-600 hover:bg-emerald-50'}`} title={user.is_active ? t('users.deactivate') : t('users.activate')}>
                      {user.is_active ? <UserX className="w-3.5 h-3.5"/> : <UserCheck className="w-3.5 h-3.5"/>}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Role permission matrix */}
        <div className="mt-8 max-w-3xl">
          <h3 className="text-sm font-bold text-gray-900 mb-3">{t('users.rolePermissions')}</h3>
          <div className="bg-white border border-gray-200 rounded-xl overflow-hidden overflow-x-auto">
            <div className="grid grid-cols-7 min-w-[560px] bg-gray-50 px-4 py-2.5 text-xs font-bold text-gray-500 uppercase tracking-wider border-b border-gray-200">
              <div>{t('users.permission')}</div>{ROLES.map(r=><div key={r} className="capitalize">{r}</div>)}
            </div>
            {[
              ['POS Billing', true,true,true,false,false,false],
              ['Table Management', true,true,true,false,false,true],
              ['Kitchen Orders', true,true,false,true,false,false],
              ['Bar Orders', true,true,false,false,true,false],
              ['Waiter PWA (phone ordering)', true,true,true,false,false,true],
              ['Inventory', true,true,false,false,false,false],
              ['Reports', true,true,false,false,false,false],
              ['Users', true,true,false,false,false,false],
              ['Settings', true,false,false,false,false,false],
              ['Backup', true,false,false,false,false,false],
            ].map(([label,...perms]) => (
              <div key={label} className="grid grid-cols-7 min-w-[560px] px-4 py-2.5 border-b border-gray-100 last:border-0 text-sm">
                <div className="text-gray-700 font-medium">{label}</div>
                {perms.map((p,i) => <div key={i}>{p ? '✅' : '—'}</div>)}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Add/Edit User modal */}
      <Modal isOpen={showAdd} onClose={() => { setShowAdd(false); setEditUser(null) }} title={editUser ? t('users.editUser') : t('users.addNewUser')} size="sm" onEnter={handleSave}
        footer={<><Button variant="secondary" onClick={() => { setShowAdd(false); setEditUser(null) }}>{t('common.cancel')}</Button><Button onClick={handleSave}>{editUser ? t('common.save') : t('users.createUser')}</Button></>}
      >
        <div className="space-y-4">
          <Input label={`${t('users.fullName')} *`} placeholder={t('users.fullNamePlaceholder')} value={form.name} onChange={e=>setForm(f=>({...f,name:e.target.value}))} />
          <Input label={`${t('users.email')} *`} type="email" placeholder={t('users.emailPlaceholder')} value={form.email} onChange={e=>setForm(f=>({...f,email:e.target.value}))} />
          <Input label={t('users.phone')} type="tel" inputMode="tel" placeholder={t('users.phonePlaceholder')} value={form.phone} onChange={e=>setForm(f=>({...f,phone:e.target.value.replace(/[^\d+\-\s()]/g,'')}))} />
          {!editUser && <Input label={`${t('users.password')} *`} type="password" placeholder={t('users.min6Chars')} value={form.password} onChange={e=>setForm(f=>({...f,password:e.target.value}))} />}
          {!editUser && <>
            <Input label={`${t('pin.newPin')}`} type="password" inputMode="numeric" pattern="[0-9]*" maxLength={4} placeholder={t('login.pinPlaceholder')} value={form.pin} onChange={e=>setForm(f=>({...f,pin:e.target.value.replace(/\D/g,'')}))} />
            <Input label={`${t('pin.confirmPin')}`} type="password" inputMode="numeric" pattern="[0-9]*" maxLength={4} placeholder={t('login.pinPlaceholder')} value={form.pinConfirm} onChange={e=>setForm(f=>({...f,pinConfirm:e.target.value.replace(/\D/g,'')}))} />
          </>}
          <Select label={`${t('users.role')} *`} value={form.role} onChange={e=>setForm(f=>({...f,role:e.target.value}))}>
            {ROLES.map(r => <option key={r} value={r}>{r.charAt(0).toUpperCase()+r.slice(1)} — {ROLE_DESC[r]}</option>)}
          </Select>
        </div>
      </Modal>

      {/* Reset Password modal */}
      <Modal isOpen={!!showPwd} onClose={() => setShowPwd(null)} title={`${t('users.resetPassword')} — ${showPwd?.name}`} size="sm"
        footer={<><Button variant="secondary" onClick={() => setShowPwd(null)}>{t('common.cancel')}</Button><Button onClick={handleResetPwd}>{t('users.resetPassword')}</Button></>}
      >
        <div className="space-y-4">
          <Input label={t('users.newPassword')} type="password" placeholder={t('users.min6Chars')} value={pwdForm.password} onChange={e=>setPwdForm(f=>({...f,password:e.target.value}))} />
          <Input label={t('users.confirmPassword')} type="password" placeholder={t('users.repeatPassword')} value={pwdForm.confirm} onChange={e=>setPwdForm(f=>({...f,confirm:e.target.value}))} />
        </div>
      </Modal>

      {/* Set PIN modal */}
      <Modal isOpen={!!showPin} onClose={() => setShowPin(null)} title={`${t('pin.setPin')} — ${showPin?.name}`} size="sm"
        footer={<><Button variant="secondary" onClick={() => setShowPin(null)}>{t('common.cancel')}</Button><Button onClick={handleSetPin}>{t('pin.setPin')}</Button></>}
      >
        <div className="space-y-4">
          <Input label={t('setup.pinDigits')} type="text" inputMode="numeric" pattern="[0-9]*" maxLength={4} placeholder={t('login.pinPlaceholder')} value={pinForm.pin} onChange={e=>setPinForm(f=>({...f,pin:e.target.value}))} />
          <Input label={t('setup.confirmPin')} type="text" inputMode="numeric" pattern="[0-9]*" maxLength={4} placeholder={t('login.pinPlaceholder')} value={pinForm.confirm} onChange={e=>setPinForm(f=>({...f,confirm:e.target.value}))} />
          <p className="text-xs text-gray-500">{t('setup.pinSetupDesc')}</p>
        </div>
      </Modal>

      {/* Access drawer — preset + per-key overrides (owner only) */}
      <Modal isOpen={!!accessUser} onClose={() => setAccessUser(null)} title={`${t('users.accessTitle')} — ${accessUser?.name || ''}`} size="xl"
        footer={
          <>
            <span className="mr-auto text-xs text-gray-400">
              {Object.keys(accessOverrides).length ? `${Object.keys(accessOverrides).length} ${t('users.accessOverrides')}` : t('users.accessDefaults')}
            </span>
            <Button variant="secondary" onClick={() => setAccessUser(null)}>{t('common.cancel')}</Button>
            <Button onClick={saveAccess} disabled={accessSaving}>{accessSaving ? t('users.accessSaving') : t('users.accessSave')}</Button>
          </>
        }
      >
        {catalog && accessUser ? (
          <div className="space-y-4">
            <div className="flex items-end gap-3">
              <Select label={t('users.accessPreset')} value={accessPreset} onChange={e => setAccessPreset(e.target.value)}>
                {catalog.roleOrder.filter(r => r !== 'owner').map(r => (
                  <option key={r} value={r}>{r.charAt(0).toUpperCase() + r.slice(1)} — {ROLE_DESC[r]}</option>
                ))}
              </Select>
              <button
                onClick={() => setAccessOverrides({})}
                className="mb-0.5 px-3 py-2 text-xs font-semibold text-amber-700 bg-amber-50 hover:bg-amber-100 rounded-lg transition-colors"
                disabled={!Object.keys(accessOverrides).length}
              >{t('users.accessResetPreset')}</button>
            </div>
            <div className="flex items-center gap-4 text-[11px] text-gray-500 px-1">
              <span className="flex items-center gap-1"><span className="inline-block w-2 h-2 rounded-full bg-red-400"></span> {t('users.accessDenied')}</span>
              <span className="flex items-center gap-1"><span className="inline-block w-2 h-2 rounded-full bg-emerald-400"></span> {t('users.accessAllowed')}</span>
              <span className="flex items-center gap-1"><span className="inline-block w-2 h-2 rounded-full bg-violet-400"></span> {t('users.accessPin')}</span>
              <span className="ml-auto italic">{t('users.accessSensitiveNote')}</span>
            </div>
            {['operations','menu','inventory','finance','admin'].map(grp => (
              <div key={grp} className="border border-gray-200 rounded-xl overflow-hidden">
                <div className="bg-gray-50 px-4 py-2 text-[10px] font-bold text-gray-500 uppercase tracking-widest border-b border-gray-200 capitalize">{grp}</div>
                {catalog.keys.filter(d => d.group === grp).map(d => {
                  const eff = accessEff[d.key] ?? 0
                  const overridden = accessOverrides[d.key] !== undefined
                  return (
                    <div key={d.key} className="flex items-center gap-3 px-4 py-2.5 border-b border-gray-100 last:border-0">
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-medium text-gray-800 flex items-center gap-1.5">
                          {d.label}
                          {d.dangerous && <span className="text-amber-500" title="Sensitive — grants change data">⚠</span>}
                          {overridden && <span className="text-[10px] font-bold text-purple-600 bg-purple-50 px-1.5 py-0.5 rounded">{t('users.accessCustom')}</span>}
                        </div>
                        <div className="text-[10px] text-gray-400 font-mono">{d.key}</div>
                      </div>
                      <div className="flex items-center rounded-lg border border-gray-200 overflow-hidden text-xs font-semibold flex-shrink-0">
                        <button
                          onClick={() => setAccess(d.key, 0)}
                          className={`px-3 py-1.5 transition-colors ${eff === 0 ? 'bg-red-500 text-white' : 'text-gray-400 hover:bg-red-50 hover:text-red-600'}`}
                        >{t('users.accessDenyBtn')}</button>
                        <button
                          onClick={() => setAccess(d.key, 1)}
                          className={`px-3 py-1.5 transition-colors ${eff === 1 ? 'bg-emerald-500 text-white' : 'text-gray-400 hover:bg-emerald-50 hover:text-emerald-600'}`}
                        >{t('users.accessAllowBtn')}</button>
                        {d.pinCapable ? (
                          <button
                            onClick={() => setAccess(d.key, 2)}
                            className={`px-3 py-1.5 transition-colors ${eff === 2 ? 'bg-violet-500 text-white' : 'text-gray-400 hover:bg-violet-50 hover:text-violet-600'}`}
                            title={t('users.accessPin')}
                          >{t('users.accessPinBtn')}</button>
                        ) : (
                          <span className="px-3 py-1.5 text-gray-200 select-none cursor-not-allowed" title={d.alwaysPin ? t('users.accessPin') : 'PIN not applicable'}>{t('users.accessPinBtn')}</span>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            ))}
            <p className="text-[11px] text-gray-400 leading-relaxed px-1">{t('users.accessOwnerNote')}</p>
          </div>
        ) : (
          <div className="flex items-center justify-center py-10"><div className="w-6 h-6 border-2 border-amber-500/30 border-t-amber-500 rounded-full animate-spin"/></div>
        )}
      </Modal>
    </div>
  )
}
