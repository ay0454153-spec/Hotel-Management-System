import React, { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { Settings as SettingsIcon, Plus, Edit2, Trash2, Save, Database, Store, ReceiptText, Printer, UtensilsCrossed, ShieldCheck, ScrollText, MonitorSmartphone, ArrowUp, ArrowDown, Smartphone, RefreshCw, BedDouble, CloudCog } from 'lucide-react'
import { TopBar } from '../components/TopBar'
import { Button } from '../components/shared/Button'
import { Input, Select, Textarea } from '../components/shared/Input'
import { Modal, ConfirmDialog } from '../components/Modal'
import { EmptyState } from '../components/EmptyState'
import { useToast } from '../components/Toast'
import { useSettingsStore } from '../store/settingsStore'
import { NAV_ITEMS } from '../components/Sidebar'
import { useT } from '../hooks/useT'

// Left-rail groups — every existing Section is filed under exactly one of
// these; nothing is removed, only organised.
const GROUPS = [
  { key: 'general',    label: 'General',       icon: Store },
  { key: 'billing',    label: 'Billing & Tax', icon: ReceiptText },
  { key: 'hardware',   label: 'Hardware',      icon: Printer },
  { key: 'menu',       label: 'Menu',          icon: UtensilsCrossed },
  { key: 'security',   label: 'Security',      icon: ShieldCheck },
  { key: 'compliance', label: 'Compliance',    icon: ScrollText },
  { key: 'data',       label: 'Data',          icon: Database },
]

function Section({ title, children }) {
  return (
    <div className="bg-white border border-gray-200 rounded-xl p-6 shadow-sm">
      <h3 className="text-sm font-bold text-gray-900 mb-5 pb-3 border-b border-gray-100">{title}</h3>
      {children}
    </div>
  )
}

export function Settings() {
  const toast = useToast()
  const t = useT()
  const navigate = useNavigate()
  const { loadSettings } = useSettingsStore()
  const [settings, setSettings] = useState({})
  const [categories, setCategories] = useState([])
  const [showCatModal, setShowCatModal] = useState(false)
  const [editCat, setEditCat] = useState(null)
  const [deleteCat, setDeleteCat] = useState(null)
  const [deleting, setDeleting] = useState(false)
  const [catForm, setCatForm] = useState({ name: '', icon: '🍽️', sort_order: '0', item_type: 'kitchen', print_kot: true, print_bar: false })
  const [loading, setLoading] = useState(true)
  const [printers, setPrinters] = useState([])
  const [txnConfigured, setTxnConfigured] = useState(false)
  const [txnPin, setTxnPin] = useState('')
  const [txnOwnerPin, setTxnOwnerPin] = useState('')
  const [txnBusy, setTxnBusy] = useState(false)
  // Lodging ?pos= link — pasted from the lodging PC's Settings → Hardware;
  // stored server-side via lodgingLink:set (owner-gated, never readable back).
  const [lodgingLink, setLodgingLink] = useState(null)
  const [lodgingLinkUrl, setLodgingLinkUrl] = useState('')
  const [lodgingLinkBusy, setLodgingLinkBusy] = useState(false)

  const refreshLodgingLink = () => {
    window.api?.lodgingLink?.status?.().then(setLodgingLink).catch(() => {})
  }

  const saveLodgingLink = async () => {
    setLodgingLinkBusy(true)
    const r = await window.api.lodgingLink.set(lodgingLinkUrl)
    if (r?.success) {
      setLodgingLink({ linked: true, host: r.host })
      setLodgingLinkUrl('')
      toast.success('Lodging link saved — the Room tender appears in POS.')
    } else {
      toast.error(r?.error || 'Could not save the lodging link')
    }
    setLodgingLinkBusy(false)
  }

  const clearLodgingLink = async () => {
    await window.api.lodgingLink.clear()
    setLodgingLink({ linked: false })
    toast.success('Lodging link removed')
  }

  const refreshTxnPin = () => {
    window.api?.settings?.hasTxnPin?.()
      .then(r => setTxnConfigured(!!r?.configured))
      .catch(() => {})
  }
  useEffect(() => { refreshTxnPin(); refreshLodgingLink() }, [])

  const saveTxnPin = async () => {
    if (txnBusy) return
    setTxnBusy(true)
    try {
      const r = await window.api.settings.setTxnPin(txnPin, txnOwnerPin)
      if (r?.success) {
        toast.success('Transaction PIN saved — it now approves all stock & money changes')
        setTxnPin(''); setTxnOwnerPin(''); refreshTxnPin()
      } else {
        toast.error(r?.error || 'Could not save transaction PIN')
      }
    } catch (e) { toast.error(e.message) }
    setTxnBusy(false)
  }
  // Tax profiles
  const [taxProfiles, setTaxProfiles] = useState([])
  const [showProfileModal, setShowProfileModal] = useState(false)
  const [editProfile, setEditProfile] = useState(null)
  const [profileForm, setProfileForm] = useState({ name: '', total_percent: '', components: [] })
  const [activeGroup, setActiveGroup] = useState('general')
  // Test-scan field — live findByBarcode lookup so the operator can verify
  // the scanner works before relying on it at the counter.
  const [scanTest, setScanTest] = useState('')
  const [scanResult, setScanResult] = useState(null) // null | {found, item?} | {found:false, error?}
  const [dbHealth, setDbHealth] = useState(null)
  // Host LAN addresses — feed the join URLs in the Multi-PC card (host only).
  const [lanInfo, setLanInfo] = useState(null)
  // Windows Firewall state for the LAN port — missing rule = phones/clients
  // silently can't reach this host. The button fires a UAC netsh add-rule.
  const [lanFw, setLanFw] = useState(null)
  const [lanFwBusy, setLanFwBusy] = useState(false)
  // Phones/PCs registered on this host (lan_devices) — revoke kills the
  // device's next request and blocks re-login until allowed again.
  const [lanDevices, setLanDevices] = useState([])
  const [lanDevConfirm, setLanDevConfirm] = useState(null) // {id, action, label}
  // Multi-PC mode — host owns the DB; clients route every api call to it.
  // getModeConfig + peers resolve LOCALLY (LOCAL_ONLY) so they work even
  // when this PC is a client and can't reach its host.
  const [lanMode, setLanMode] = useState(null)      // {mode, host, port, hostname}
  const [lanPeers, setLanPeers] = useState({ hosts: [], dual: false })
  const [joinHost, setJoinHost] = useState('')
  const [lanBusy, setLanBusy] = useState(false)
  const [lanConfirm, setLanConfirm] = useState(null) // 'host' | 'client' | null
  const [lanMaint, setLanMaint] = useState(false)
  // Owner cloud pairing — links this host's data to the owner portal.
  // Backend (electron/cloud/agent.js) is fully wired; this is its only UI.
  const [cloudSt, setCloudSt] = useState(null)
  const [pairCode, setPairCode] = useState('')
  const [cloudBusy, setCloudBusy] = useState(false)
  // Client-PC receipt printer — this PC's own OS printers via api.client
  // (LOCAL_ONLY). The host printer list above stays empty on a client;
  // receipts bill-side print HERE through the printJob relay.
  const isLanClient = !!window.api?.lan?.isClient
  const [clientPrinters, setClientPrinters] = useState([])
  const [clientPrinter, setClientPrinter] = useState('')
  const [clientPrinterBusy, setClientPrinterBusy] = useState(false)

  const loadClientPrinter = async () => {
    if (!isLanClient || !window.api?.client) return
    try {
      const [list, cur] = await Promise.all([
        window.api.client.getPrinters(),
        window.api.client.getPrinter(),
      ])
      setClientPrinters(Array.isArray(list) ? list : [])
      setClientPrinter(cur?.printer || '')
    } catch (_) { /* local print stack optional */ }
  }
  useEffect(() => { loadClientPrinter() }, [isLanClient])

  const saveClientPrinter = async () => {
    if (clientPrinterBusy) return
    setClientPrinterBusy(true)
    try {
      const r = await window.api.client.setPrinter(clientPrinter)
      if (r?.success) toast.success('This PC\'s printer saved')
      else toast.error(r?.error || 'Could not save printer')
    } catch (e) { toast.error(e.message) }
    setClientPrinterBusy(false)
  }

  const loadCloud = async () => {
    try {
      const r = await window.api.cloud?.status?.()
      if (r) setCloudSt(r)
    } catch (_) { /* cloud agent optional */ }
  }
  useEffect(() => {
    loadCloud()
    // Live status — the agent emits cloud:status on connect/disconnect/pair.
    const off = window.api.cloud?.onStatus?.(s => { if (s) setCloudSt(prev => ({ ...prev, ...s })) })
    return () => { if (typeof off === 'function') off() }
  }, [])

  const cloudPair = async () => {
    if (!pairCode.trim() || cloudBusy) return
    setCloudBusy(true)
    try {
      const r = await window.api.cloud.pair(pairCode.trim())
      if (r?.success) { toast.success('Linked to the owner portal'); setPairCode('') }
      else toast.error(r?.error || 'Pairing failed — check the code')
    } catch (e) { toast.error(e.message) }
    setCloudBusy(false)
    loadCloud()
  }
  const cloudUnpair = async () => {
    if (cloudBusy) return
    setCloudBusy(true)
    try {
      const r = await window.api.cloud.unpair()
      if (r?.success) toast.success('Unlinked from the owner portal')
      else toast.error(r?.error || 'Could not unlink')
    } catch (e) { toast.error(e.message) }
    setCloudBusy(false)
    loadCloud()
  }
  const cloudToggle = async (on) => {
    if (cloudBusy) return
    setCloudBusy(true)
    try { await window.api.cloud.setEnabled(on) } catch (_) {}
    setCloudBusy(false)
    loadCloud()
  }

  useEffect(() => {
    window.api.db?.health?.().then(r => { if (r && r.success) setDbHealth(r) }).catch(() => {})
    window.api.lan?.getModeConfig?.().then(r => { if (r && r.success) setLanMode(r) }).catch(() => {})
    window.api.lan?.peers?.().then(r => { if (r && r.success) setLanPeers({ hosts: r.hosts || [], dual: !!r.dual }) }).catch(() => {})
    // Works on a client too — routes to the host and reflects its state.
    window.api.lan?.maintenanceStatus?.().then(r => { if (r && r.success) setLanMaint(!!r.maintenance) }).catch(() => {})
    if (window.api?.lan?.isClient) return
    window.api.lan?.hostInfo?.().then(r => { if (r && r.success) setLanInfo(r) }).catch(() => {})
    window.api.lan?.firewallStatus?.().then(r => { if (r && r.success) setLanFw(r) }).catch(() => {})
    loadDevices()
  }, [])

  // Addresses a second PC joins at — raw IP:port (the /m/ URLs are for phones).
  const lanJoinUrls = (lanInfo?.addresses || []).map(a => `http://${a.address}:${lanInfo.port || lanMode?.port || 4077}`)
// Devices whose last-seen IP sits on a different /24 than every address this
// host currently has — the signature of phones/tablets stranded on another
// router or a phone hotspot (the classic 'nothing can connect' complaint).
const hostSubnets = new Set((lanInfo?.addresses || []).map(a => (String(a.address).match(/^(\d+\.\d+\.\d+)\./) || [])[1]).filter(Boolean))
const strandedDevices = (lanDevices || []).filter(d => {
  const m = String(d.last_ip || '').match(/^(\d+\.\d+\.\d+)\./)
  return m && hostSubnets.size > 0 && !hostSubnets.has(m[1])
})
  const otherHosts = (lanPeers.hosts || []).filter(h => h.id !== lanMode?.hostname)

  const applyLanMode = async () => {
    const target = lanConfirm
    setLanConfirm(null)
    if (!target) return
    if (target === 'client' && !/^https?:\/\/[\w.-]+(:\d+)?$/.test(joinHost.trim())) {
      toast.error('Enter the host address as http://<ip>:4077')
      return
    }
    setLanBusy(true)
    const r = await window.api.lan?.setMode?.(target === 'client'
      ? { mode: 'client', host: joinHost.trim() }
      : { mode: 'host' }).catch(() => null)
    if (!r || !r.success) { setLanBusy(false); toast.error((r && r.error) || 'Mode switch failed'); return }
    toast.success('Mode saved — the app is restarting into the new role…')
  }

  const openFirewall = async () => {
    setLanFwBusy(true)
    const r = await window.api.lan?.openFirewall?.().catch(() => null)
    setLanFwBusy(false)
    if (r && r.success) {
      setLanFw(r)
      toast.success(`Windows Firewall now allows port ${r.port || 4077} — phones and PCs can connect`)
    } else {
      toast.error((r && r.error) || 'Firewall rule was not added')
      // Re-check so a declined UAC doesn't leave a stale 'missing'.
      window.api.lan?.firewallStatus?.().then(s => { if (s && s.success) setLanFw(s) }).catch(() => {})
    }
  }

  const loadDevices = () => window.api.lan?.listDevices?.()
    .then(r => { if (r && r.success) setLanDevices(r.devices || []) }).catch(() => {})

  const lanDeviceAction = async () => {
    const c = lanDevConfirm
    setLanDevConfirm(null)
    if (!c) return
    const fn = c.action === 'revoke' ? window.api.lan?.revokeDevice : window.api.lan?.unrevokeDevice
    const r = await fn?.(c.id).catch(() => null)
    if (r && r.success) {
      toast.success(c.action === 'revoke' ? 'Device disconnected — it cannot sign in again' : 'Device access restored')
    } else {
      toast.error((r && r.error) || 'Device update failed')
    }
    loadDevices()
  }

  const toggleMaintenance = async (on) => {
    const r = await window.api.lan?.setMaintenance?.(on).catch(() => null)
    if (r && r.success) setLanMaint(!!r.maintenance)
    else toast.error((r && r.error) || 'Could not change maintenance mode')
  }

  const runScanTest = async () => {
    const code = scanTest.trim()
    if (!code) return
    try {
      const item = await window.api.menu.findByBarcode(code)
      setScanResult(item ? { found: true, item } : { found: false })
    } catch (e) {
      setScanResult({ found: false, error: e.message })
    }
    setScanTest('')
  }

  const load = async () => {
    setLoading(true)
    const [s, cats, pr, tp] = await Promise.all([
      window.api.settings.getAll(),
      window.api.menu.getCategories(),
      window.api.billing.getPrinters(),
      window.api.tax.listProfiles(),
    ])
    // LAN client: getPrinters is host-local (lan:false) → error object, not an
    // array. Guard before it reaches printers.map in the render below.
    setSettings(s)
    setCategories(Array.isArray(cats) ? cats : [])
    setPrinters(Array.isArray(pr) ? pr : [])
    setTaxProfiles(Array.isArray(tp) ? tp : [])
    setLoading(false)
  }

  useEffect(() => { load() }, [])

  const setSetting = (key, value) => setSettings(s => ({ ...s, [key]: value }))

  // ── Sidebar layout editor ─────────────────────────────────────
  // sidebar_hidden / sidebar_order are JSON arrays of route keys (`to`),
  // read live by Sidebar. Order applies within each nav group.
  const navJson = (raw) => { try { const v = JSON.parse(raw || '[]'); return Array.isArray(v) ? v : [] } catch (_) { return [] } }
  const navHidden = navJson(settings.sidebar_hidden)
  const navOrder = navJson(settings.sidebar_order)
  const navIdx = new Map(navOrder.map((to, i) => [to, i]))
  const navOrdered = (items) => [...items].sort((a, b) => {
    const ia = navIdx.has(a.to) ? navIdx.get(a.to) : Number.MAX_SAFE_INTEGER
    const ib = navIdx.has(b.to) ? navIdx.get(b.to) : Number.MAX_SAFE_INTEGER
    return ia - ib
  })
  const toggleNavItem = (to, show) => {
    const next = show ? navHidden.filter(x => x !== to) : [...navHidden, to]
    setSetting('sidebar_hidden', JSON.stringify(next))
  }
  const moveNavItem = (groupKey, to, dir) => {
    const g = NAV_ITEMS.find(x => x.group === groupKey)
    if (!g) return
    const disp = navOrdered(g.items)
    const pos = disp.findIndex(i => i.to === to)
    const swap = pos + dir
    if (pos < 0 || swap < 0 || swap >= disp.length) return
    const arr = [...disp]
    ;[arr[pos], arr[swap]] = [arr[swap], arr[pos]]
    // Persist the full flattened display order — keeps groups together.
    const flat = NAV_ITEMS.flatMap(gg => (gg.group === groupKey ? arr : navOrdered(gg.items)).map(i => i.to))
    setSetting('sidebar_order', JSON.stringify(flat))
  }

  const saveSection = async (keys) => {
    const pairs = Object.fromEntries(keys.map(k => [k, settings[k] ?? '']))
    const r = await window.api.settings.setMany(pairs)
    if (!r.success) { toast.error(r.error); return }
    await loadSettings()
    toast.success(t('settings.saved'))
  }

  // ---- Tax profiles ----
  const openNewProfile = () => {
    setEditProfile(null)
    setProfileForm({ name: '', total_percent: '', components: [{ name: 'CGST', percent: '' }, { name: 'SGST', percent: '' }] })
    setShowProfileModal(true)
  }
  const openEditProfile = (p) => {
    setEditProfile(p)
    setProfileForm({ name: p.name, total_percent: p.total_percent, components: (p.components || []).map(c => ({ name: c.name, percent: c.percent })) })
    setShowProfileModal(true)
  }
  const saveProfile = async () => {
    const comps = (profileForm.components || []).filter(c => String(c.name).trim() !== '' && c.percent !== '')
    const payload = { name: profileForm.name, total_percent: Number(profileForm.total_percent) || 0, components: comps }
    const r = editProfile
      ? await window.api.tax.updateProfile(editProfile.id, payload)
      : await window.api.tax.createProfile(payload)
    if (!r.success) { toast.error(r.error); return }
    toast.success('Tax profile saved')
    setShowProfileModal(false)
    load()
  }
  const deleteProfile = async (p) => {
    const r = await window.api.tax.deleteProfile(p.id)
    if (!r.success) { toast.error(r.error); return }
    toast.success('Profile deleted')
    load()
  }
  const setCategoryProfile = async (categoryId, profileId) => {
    const r = await window.api.tax.setCategoryProfile(categoryId, profileId || null)
    if (!r.success) { toast.error(r.error); return }
    load()
  }

  const handleSaveCat = async () => {
    if (!catForm.name.trim()) { toast.error(t('toast.required')); return }
    if (editCat) {
      const r = await window.api.menu.updateCategory(editCat.id, { ...catForm, sort_order: parseInt(catForm.sort_order) || 0 })
      if (!r.success) { toast.error(r.error); return }
      toast.success(t('settings.categoryUpdated'))
    } else {
      const r = await window.api.menu.addCategory({ ...catForm, sort_order: parseInt(catForm.sort_order) || 0 })
      if (!r.success) { toast.error(r.error); return }
      toast.success(t('settings.categoryAdded'))
    }
    setShowCatModal(false); setEditCat(null); setCatForm({ name:'',icon:'🍽️',sort_order:'0',item_type:'kitchen',print_kot:true,print_bar:false }); load()
  }

  // KOT/BOT station checkboxes — each tick writes immediately through
  // menu:setCategoryRouting, then mirrors into local state.
  const setRouting = async (cat, field, value) => {
    const kot = field === 'print_kot' ? value : (cat.print_kot === 1 || cat.print_kot === true)
    const bar = field === 'print_bar' ? value : (cat.print_bar === 1 || cat.print_bar === true)
    const r = await window.api.menu.setCategoryRouting(cat.id, kot, bar)
    if (!r?.success) { toast.error(r?.error || 'Failed to save routing'); return }
    setCategories(cs => cs.map(c => c.id === cat.id ? { ...c, print_kot: kot ? 1 : 0, print_bar: bar ? 1 : 0 } : c))
  }

  const handleDeleteCat = async () => {
    setDeleting(true)
    const r = await window.api.menu.deleteCategory(deleteCat.id)
    setDeleting(false)
    if (!r.success) { toast.error(r.error); return }
    toast.success(t('settings.categoryDeleted')); setDeleteCat(null); load()
  }

  if (loading) return <div className="flex items-center justify-center h-full"><div className="w-6 h-6 border-2 border-amber-500/30 border-t-amber-500 rounded-full animate-spin"/></div>


  return (
    <div className="flex flex-col h-full overflow-hidden">
      <TopBar title={t('settings.title')} subtitle={t('settings.subtitle')} />
      <div className="flex-1 flex flex-col sm:flex-row overflow-hidden">
        {/* Section rail — group navigation, no scrolling needed to find anything.
            On phones it becomes a horizontal chip strip on top. */}
        <nav className="w-full sm:w-52 flex-shrink-0 bg-white border-b sm:border-b-0 sm:border-r border-gray-200 p-2 sm:py-4 sm:px-3 flex sm:block gap-1 sm:gap-0 sm:space-y-1 overflow-x-auto sm:overflow-y-auto whitespace-nowrap">
          {GROUPS.map(g => (
            <button key={g.key} onClick={() => setActiveGroup(g.key)}
              className={`w-auto sm:w-full flex-shrink-0 flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-semibold transition-colors ${activeGroup === g.key ? 'bg-amber-50 text-amber-800 border-l-2 sm:border-l-2 border-amber-500' : 'text-gray-600 hover:bg-gray-50 border-l-2 sm:border-l-2 border-transparent'}`}>
              <g.icon className={`w-4 h-4 ${activeGroup === g.key ? 'text-amber-600' : 'text-gray-400'}`} />
              {g.label}
            </button>
          ))}
        </nav>

        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">

        {activeGroup === 'general' && (<>
        {/* Restaurant Info */}
        <Section title={t('settings.restaurantInfo')}>
          <div className="grid grid-cols-2 gap-4">
            <div className="col-span-2"><Input label={t('settings.restaurantName')} value={settings.restaurant_name||''} onChange={e=>setSetting('restaurant_name',e.target.value)} /></div>
            <div className="col-span-2"><Textarea label={t('settings.restaurantAddress')} rows={2} value={settings.restaurant_address||''} onChange={e=>setSetting('restaurant_address',e.target.value)} /></div>
            <Input label={t('settings.restaurantPhone')} value={settings.restaurant_phone||''} onChange={e=>setSetting('restaurant_phone',e.target.value)} />
            <Input label={t('settings.restaurantEmail')} type="email" value={settings.restaurant_email||''} onChange={e=>setSetting('restaurant_email',e.target.value)} />
            <div className="col-span-2"><Input label={t('settings.restaurantGst')} value={settings.restaurant_gstin||''} onChange={e=>setSetting('restaurant_gstin',e.target.value)} /></div>
          </div>
          <Button className="mt-4" size="sm" icon={Save} onClick={() => saveSection(['restaurant_name','restaurant_address','restaurant_phone','restaurant_email','restaurant_gstin'])}>{t('common.save')}</Button>
        </Section>

        {/* Sidebar Layout — per-screen visibility + per-group ordering.
            Writes sidebar_hidden / sidebar_order / screen_ntp_stock; the
            Sidebar reads all three live after saveSection → loadSettings. */}
        <Section title={t('settings.sidebarLayout')}>
          <p className="text-xs text-gray-500 -mt-3 mb-4">{t('settings.sidebarLayoutHint')}</p>
          {/* NTP screen master toggle */}
          <label className="flex items-center gap-3 px-3 py-2.5 mb-4 bg-rose-50 border border-rose-200 rounded-lg cursor-pointer">
            <input
              type="checkbox" className="w-4 h-4 accent-rose-500"
              checked={settings.screen_ntp_stock !== 'false'}
              onChange={e => setSetting('screen_ntp_stock', e.target.checked ? 'true' : 'false')}
            />
            <div>
              <div className="text-sm font-bold text-gray-800">{t('settings.ntpScreenToggle')}</div>
              <div className="text-[11px] text-gray-500">{t('settings.ntpScreenToggleHint')}</div>
            </div>
          </label>
          <div className="space-y-4">
            {NAV_ITEMS.map(g => {
              const disp = navOrdered(g.items)
              return (
                <div key={g.group}>
                  <div className="text-[11px] font-extrabold uppercase tracking-wide text-gray-400 mb-1.5">{t(g.group)}</div>
                  <div className="space-y-1">
                    {disp.map((item, pos) => {
                      const hidden = navHidden.includes(item.to)
                      return (
                        <div key={item.to} className={`flex items-center gap-2 px-3 py-1.5 rounded-lg border ${hidden ? 'bg-gray-50 border-gray-100 opacity-60' : 'bg-white border-gray-200'}`}>
                          <input
                            type="checkbox" className="w-4 h-4 accent-amber-500"
                            checked={!hidden}
                            onChange={e => toggleNavItem(item.to, e.target.checked)}
                          />
                          <item.icon className="w-3.5 h-3.5 text-gray-400" />
                          <span className="flex-1 text-sm font-semibold text-gray-700">{t(item.labelKey)}</span>
                          <button
                            disabled={pos === 0} onClick={() => moveNavItem(g.group, item.to, -1)}
                            className="p-1 rounded hover:bg-gray-100 disabled:opacity-30 disabled:hover:bg-transparent"
                          ><ArrowUp className="w-3.5 h-3.5 text-gray-500" /></button>
                          <button
                            disabled={pos === disp.length - 1} onClick={() => moveNavItem(g.group, item.to, 1)}
                            className="p-1 rounded hover:bg-gray-100 disabled:opacity-30 disabled:hover:bg-transparent"
                          ><ArrowDown className="w-3.5 h-3.5 text-gray-500" /></button>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )
            })}
          </div>
          <Button className="mt-4" size="sm" icon={Save} onClick={() => saveSection(['screen_ntp_stock','sidebar_hidden','sidebar_order'])}>{t('common.save')}</Button>
        </Section>

        {/* Shift & Cash — the drawer-session ritual (login prompt, TopBar
            chip, POS pill, EOD settle card) hides entirely when off. Past
            shifts stay in the DB; turning it back on restores everything. */}
        <Section title="Shift &amp; Cash Tracking">
          <p className="text-xs text-gray-500 mb-3">
            Turned off, staff are never asked to open a shift — no login
            prompt, no TopBar chip, no End-of-Day settle card. Past shifts
            remain in history. Turn it back on any time.
          </p>
          <div className="max-w-sm">
            <Select label="Shift tracking" value={settings.shift_enabled || 'true'} onChange={e => setSetting('shift_enabled', e.target.value)}>
              <option value="true">On — open/settle shifts &amp; drawer cash</option>
              <option value="false">Off — no shift prompts anywhere</option>
            </Select>
          </div>
          {((settings.shift_enabled || 'true') !== 'false') !== useSettingsStore.getState().shiftsEnabled() && (
            <p className="text-xs font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 mt-3 inline-block">
              Unsaved change — takes effect across all screens after Save.
            </p>
          )}
          <div>
            <Button className="mt-4" size="sm" icon={Save} onClick={() => saveSection(['shift_enabled'])}>{t('common.save')}</Button>
          </div>
        </Section>
        </>)}

        {activeGroup === 'billing' && (<>
        {/* GST Settings */}
        <Section title={t('settings.gstTaxSettings')}>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Input label={t('settings.foodGst')} type="number" min="0" max="100" value={settings.food_gst_percent||'5'} onChange={e=>setSetting('food_gst_percent',e.target.value)} />
            <Input label={t('settings.liquorGst')} type="number" min="0" max="100" value={settings.liquor_gst_percent||'28'} onChange={e=>setSetting('liquor_gst_percent',e.target.value)} />
            <Select label={t('settings.currencySymbol')} value={settings.currency_symbol||'₹'} onChange={e=>setSetting('currency_symbol',e.target.value)}>
              <option value="₹">₹ Indian Rupee</option>
              <option value="$">$ US Dollar</option>
              <option value="€">€ Euro</option>
              <option value="£">£ British Pound</option>
            </Select>
          </div>
          <Button className="mt-4" size="sm" icon={Save} onClick={() => saveSection(['food_gst_percent','liquor_gst_percent','currency_symbol'])}>{t('common.save')}</Button>
        </Section>

        
        {/* Tax Profiles */}
        <Section title="Tax Profiles">
                  <p className="text-xs text-gray-500 mb-1 -mt-2">
                    Configurable tax profiles (e.g. GST 5% = CGST 2.5% + SGST 2.5%). Assign a profile to a category to override the flat rates above. Unmapped categories use the flat Food/Liquor GST.
                  </p>
                  <p className="text-xs font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 mb-4 inline-block">
                    Advanced tax configuration — not currently applied to billing. Bills use the flat Food/Liquor GST rates above.
                  </p>
                  <div className="space-y-2 mb-4">
                    {taxProfiles.map(p => (
                      <div key={p.id} className="flex items-center justify-between border border-gray-100 rounded-lg px-3 py-2">
                        <div>
                          <span className="text-sm font-bold text-gray-900">{p.name}</span>
                          <span className="ml-2 text-xs text-gray-500">{p.total_percent}%</span>
                          {(p.components || []).length > 0 && (
                            <span className="ml-2 text-[11px] text-gray-400">
                              ({p.components.map(c => `${c.name} ${c.percent}%`).join(' + ')})
                            </span>
                          )}
                          {p.is_default ? <span className="ml-2 text-[11px] font-bold text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded">default</span> : null}
                        </div>
                        <div className="flex items-center gap-1">
                          <button onClick={() => openEditProfile(p)} className="p-1.5 rounded text-gray-400 hover:text-blue-600 hover:bg-blue-50"><Edit2 className="w-3.5 h-3.5" /></button>
                          <button onClick={() => deleteProfile(p)} className="p-1.5 rounded text-gray-400 hover:text-red-600 hover:bg-red-50"><Trash2 className="w-3.5 h-3.5" /></button>
                        </div>
                      </div>
                    ))}
                    {taxProfiles.length === 0 && <div className="text-xs text-gray-400 py-2">No profiles yet.</div>}
                  </div>
                  <Button size="sm" variant="secondary" icon={Plus} onClick={openNewProfile}>Add Tax Profile</Button>
        
                  {/* Category → profile mapping */}
                  {categories.length > 0 && (
                    <div className="mt-5 pt-4 border-t border-gray-100">
                      <div className="text-xs font-bold text-gray-700 mb-2">Category → Tax Profile</div>
                      <div className="grid grid-cols-2 gap-2">
                        {categories.map(c => (
                          <div key={c.id} className="flex items-center justify-between border border-gray-100 rounded-lg px-3 py-1.5">
                            <span className="text-xs font-medium text-gray-800">{c.icon} {c.name}</span>
                            <select
                              className="text-xs border border-gray-200 rounded px-2 py-1"
                              value={c.tax_profile_id || ''}
                              onChange={e => setCategoryProfile(c.id, e.target.value ? Number(e.target.value) : null)}
                            >
                              <option value="">Flat rate</option>
                              {taxProfiles.filter(p => p.is_active).map(p => (
                                <option key={p.id} value={p.id}>{p.name} ({p.total_percent}%)</option>
                              ))}
                            </select>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </Section>

        {/* Bill Settings */}
        <Section title={t('settings.billSettings')}>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Input label={t('settings.billPrefix')} placeholder={t('settings.billPrefixPlaceholder')} value={settings.bill_prefix||'BILL'} onChange={e=>setSetting('bill_prefix',e.target.value)} />
            <Input label={t('settings.billStartingNumber')} type="number" min="1" value={settings.bill_starting_number||'1'} onChange={e=>setSetting('bill_starting_number',e.target.value)} />
            <div className="flex flex-col gap-1.5">
              <label className="text-sm font-semibold text-gray-700">{t('settings.serviceCharge')}</label>
              <label className="flex items-center gap-2 cursor-pointer mt-1">
                <input type="checkbox" checked={settings.service_charge_enabled==='true'} onChange={e=>setSetting('service_charge_enabled',String(e.target.checked))} className="w-4 h-4 accent-amber-500" />
                <span className="text-sm text-gray-700">{t('settings.enableServiceCharge')}</span>
              </label>
            </div>
            {settings.service_charge_enabled==='true' && <Input label={t('settings.serviceChargePercent')} type="number" min="0" max="100" value={settings.service_charge_percent||'10'} onChange={e=>setSetting('service_charge_percent',e.target.value)} />}
            <Input label="License Number" placeholder="e.g., L-12345" value={settings.license_number||''} onChange={e=>setSetting('license_number',e.target.value)} />
          </div>
          {/* MRP billing — sealed liquor bottles charge their MRP tier
              instead of the menu price. Pegs/food keep menu price. Owner
              sign-in required server-side (owner-write key). */}
          <label className="mt-3 flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={settings.price_display_mode==='mrp'} onChange={e=>setSetting('price_display_mode', e.target.checked ? 'mrp' : 'menu')} className="w-4 h-4 accent-amber-500" />
            <span className="text-sm font-medium text-gray-900">Bill sealed bottles at MRP</span>
          </label>
          <p className="text-xs text-gray-500 pl-6 -mt-1 mb-1">When on, bottle lines on the POS charge the item's MRP — not the sale price. Pegs and food are unaffected.</p>
          <Button className="mt-4" size="sm" icon={Save} onClick={() => saveSection(['bill_prefix','bill_starting_number','service_charge_enabled','service_charge_percent','license_number','price_display_mode'])}>{t('common.save')}</Button>
        </Section>

        {/* UPI / eBill Settings */}
        <Section title="UPI & eBill">
          <div className="grid grid-cols-2 gap-4">
            <Input label="UPI ID" placeholder="e.g., hotel@upi" value={settings.upi_id||''} onChange={e=>setSetting('upi_id',e.target.value)} />
            <Input label="Payee Name" placeholder="e.g., HotelBarDost" value={settings.upi_payee_name||''} onChange={e=>setSetting('upi_payee_name',e.target.value)} />
          </div>
          <p className="text-xs text-gray-500 mt-2">UPI ID is used to print a scan-to-pay QR on bills paid via UPI.</p>
          <Button className="mt-4" size="sm" icon={Save} onClick={() => saveSection(['upi_id','upi_payee_name'])}>{t('common.save')}</Button>
        </Section>
        </>)}

        {activeGroup === 'hardware' && (<>
        {/* This PC's receipt printer — LAN client only. The host's printer
            list is host-local (empty here); a client's receipts print on
            ITS attached printer via the printJob relay, resolved from the
            name saved below (client-print.json, per machine). */}
        {isLanClient && (
          <Section title="This PC's Printer">
            <div className="grid grid-cols-2 gap-4">
              <div className="col-span-2">
                <label className="block text-sm font-semibold text-gray-700 mb-1.5">Receipt printer for this terminal</label>
                <Select value={clientPrinter} onChange={e => setClientPrinter(e.target.value)}>
                  <option value="">-- Use Windows default printer --</option>
                  {clientPrinters.map(p => (
                    <option key={p.name} value={p.name}>
                      {p.name} {p.isDefault ? '(Default)' : ''}
                      {/pdf|xps|onenote|fax/i.test(p.name) ? '— asks to save a file, not a real printer' : ''}
                    </option>
                  ))}
                </Select>
                <p className="text-xs text-gray-500 mt-1">
                  Bills generated on this PC print on this printer — not the host's.
                  {clientPrinters.length === 0 ? ' No printers detected on this machine.' : ''}
                </p>
              </div>
            </div>
            <Button className="mt-3" size="sm" icon={Save} disabled={clientPrinterBusy} onClick={saveClientPrinter}>
              {t('common.save')}
            </Button>
          </Section>
        )}
        {/* Printer Settings */}
        <Section title="Printer Settings">
          <div className="grid grid-cols-2 gap-4">
            <div className="col-span-2">
              <label className="block text-sm font-semibold text-gray-700 mb-1.5">Thermal Printer</label>
              <Select
                value={settings.thermal_printer_name || ''}
                onChange={e => setSetting('thermal_printer_name', e.target.value)}
              >
                <option value="">-- Select Printer --</option>
                {printers.map(p => (
                  <option key={p.name} value={p.name}>
                    {p.name} {p.isDefault ? '(Default)' : ''}
                    {/pdf|xps|onenote|fax/i.test(p.name) ? '— asks to save a file, not a real printer' : ''}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-1.5">Paper Size</label>
              <Select
                value={settings.thermal_paper_size || '80mm'}
                onChange={e => setSetting('thermal_paper_size', e.target.value)}
              >
                <option value="58mm">58mm (Small)</option>
                <option value="80mm">80mm (Standard)</option>
              </Select>
            </div>
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-1.5">Print Copies</label>
              <Select
                value={settings.thermal_copies || '1'}
                onChange={e => setSetting('thermal_copies', e.target.value)}
              >
                <option value="1">1 Copy (default)</option>
                <option value="2">2 Copies (customer + kitchen)</option>
              </Select>
            </div>
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-1.5">Receipt Font Size</label>
              <Select
                value={settings.thermal_font_size || 'medium'}
                onChange={e => setSetting('thermal_font_size', e.target.value)}
              >
                <option value="small">Small</option>
                <option value="medium">Medium</option>
                <option value="large">Large</option>
              </Select>
            </div>
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-1.5">Receipt Layout</label>
              <Select
                value={settings.receipt_layout || 'sections'}
                onChange={e => setSetting('receipt_layout', e.target.value)}
              >
                <option value="sections">Premium — BAR / FOOD sections</option>
                <option value="classic">Classic ledger — dashed rules</option>
                <option value="compact">Compact — paper saver</option>
                <option value="modern">Modern — bold bands</option>
                <option value="folio">Folio — invoice look, boxed total</option>
                <option value="docket">Docket — big bill no + total, fast stub</option>
                <option value="contour">Contour — minimal, no rules</option>
                <option value="register">Register — ruled grid, dense</option>
              </Select>
            </div>
            <div className="flex items-end">
              <Button variant="secondary" size="sm" icon={Printer} onClick={() => window.api.billing.previewReceipt(settings.receipt_layout || 'sections')}>
                Preview Receipt
              </Button>
            </div>
            <Input label="Receipt Footer Text" placeholder="e.g., Thank you! Visit again" value={settings.receipt_footer_text||''} onChange={e=>setSetting('receipt_footer_text',e.target.value)} />
            <div className="col-span-2">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.thermal_auto_print === 'true'}
                  onChange={e => setSetting('thermal_auto_print', String(e.target.checked))}
                  className="w-4 h-4 accent-amber-500"
                />
                <span className="text-sm font-medium text-gray-900">Auto-print receipt on Generate Bill</span>
              </label>
              <p className="text-xs text-gray-500 mt-1 pl-6">When enabled, receipt prints automatically when Generate Bill is clicked. When disabled, a Print button appears in the notification.</p>
            </div>
          </div>
          <Button className="mt-4" size="sm" icon={Save} onClick={() => saveSection(['thermal_printer_name', 'thermal_paper_size', 'thermal_copies', 'thermal_font_size', 'receipt_layout', 'receipt_footer_text', 'thermal_auto_print'])}>{t('common.save')}</Button>
        </Section>

        {/* Report Printer — Reports centre thermal exports ("Direct Print")
            can target a different roll printer than receipts. Empty values
            inherit the receipt thermal config above. */}
        <Section title="Report Printer">
          <div className="grid grid-cols-2 gap-4">
            <div className="col-span-2">
              <label className="block text-sm font-semibold text-gray-700 mb-1.5">Report Printer</label>
              <Select
                value={settings.report_printer_name || ''}
                onChange={e => setSetting('report_printer_name', e.target.value)}
              >
                <option value="">-- Same as receipt printer --</option>
                {printers.map(p => (
                  <option key={p.name} value={p.name}>
                    {p.name} {p.isDefault ? '(Default)' : ''}
                    {/pdf|xps|onenote|fax/i.test(p.name) ? '— asks to save a file, not a real printer' : ''}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-1.5">Paper Size</label>
              <Select
                value={settings.report_paper_size || ''}
                onChange={e => setSetting('report_paper_size', e.target.value)}
              >
                <option value="">Same as receipt</option>
                <option value="58mm">58mm (Small)</option>
                <option value="80mm">80mm (Standard)</option>
              </Select>
            </div>
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-1.5">Print Copies</label>
              <Select
                value={settings.report_copies || ''}
                onChange={e => setSetting('report_copies', e.target.value)}
              >
                <option value="">Same as receipt</option>
                <option value="1">1 Copy</option>
                <option value="2">2 Copies</option>
                <option value="3">3 Copies</option>
              </Select>
            </div>
          </div>
          <Button className="mt-4" size="sm" icon={Save} onClick={() => saveSection(['report_printer_name', 'report_paper_size', 'report_copies'])}>{t('common.save')}</Button>
        </Section>

        {/* Kitchen & Bar Ticket Printers — per-station routing for the
            tickets fired by POS Send. Each station can target MULTIPLE
            printers (comma-separated in the same settings key); an empty
            selection falls back to the receipt printer above. */}
        <Section title="Kitchen & Bar Ticket Printers">
          <div className="grid grid-cols-2 gap-4">
            {[
              { key: 'kot', label: 'Kitchen — print KOT tickets', enabledKey: 'kot_print_enabled', namesKey: 'kot_printer_name' },
              { key: 'bar', label: 'Bar — print BOT tickets', enabledKey: 'bar_print_enabled', namesKey: 'bar_printer_name' },
            ].map(st => {
              const enabled = settings[st.enabledKey] !== 'false'
              const selected = (settings[st.namesKey] || '').split(',').map(s => s.trim()).filter(Boolean)
              const togglePrinter = (name) => {
                const next = selected.includes(name)
                  ? selected.filter(n => n !== name)
                  : [...selected, name]
                setSetting(st.namesKey, next.join(','))
              }
              return (
                <div key={st.key} className="col-span-2 sm:col-span-1 rounded-xl border border-gray-200 p-3">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={enabled}
                      onChange={e => setSetting(st.enabledKey, String(e.target.checked))}
                      className="w-4 h-4 accent-amber-500"
                    />
                    <span className="text-sm font-semibold text-gray-900">{st.label}</span>
                  </label>
                  <div className={`mt-2.5 pl-6 space-y-1.5 ${enabled ? '' : 'opacity-40 pointer-events-none'}`}>
                    {printers.map(p => (
                      <label key={p.name} className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={selected.includes(p.name)}
                          onChange={() => togglePrinter(p.name)}
                          className="w-3.5 h-3.5 accent-amber-500"
                        />
                        <span className="text-[13px] text-gray-700">{p.name} {p.isDefault ? '(Default)' : ''}</span>
                      </label>
                    ))}
                    {printers.length === 0 && (
                      <p className="text-xs text-gray-400">No printers detected on this machine</p>
                    )}
                    <p className="text-[11px] text-gray-400 pt-0.5">
                      {selected.length === 0
                        ? 'None checked — falls back to the receipt printer'
                        : `Prints on ${selected.length} printer${selected.length > 1 ? 's' : ''}`}
                    </p>
                  </div>
                </div>
              )
            })}
            <p className="col-span-2 text-xs text-gray-500">Tickets print automatically when Send is clicked on the POS screen — food lines go to the kitchen printer(s), liquor lines to the bar printer(s). Tick more than one printer to fire the same ticket at multiple stations. Uncheck a station to run it screen-only on the Service Board.</p>
          </div>
          <Button className="mt-4" size="sm" icon={Save} onClick={() => saveSection(['kot_print_enabled', 'kot_printer_name', 'bar_print_enabled', 'bar_printer_name'])}>{t('common.save')}</Button>
        </Section>

        {/* Ticket routing by category — which station each category's tickets
            fire at when Send is tapped. Immediate writes; both = dual ticket,
            neither = billed only (counter items like pre-paid snacks). */}
        <Section title="Ticket routing by category">
          <p className="text-xs text-gray-500 -mt-3 mb-3">
            Pick which station each category's tickets go to. Tick <b>both</b> to fire the same item on KOT and BOT; leave both off for billed-only items (no station ticket). Changes save instantly.
          </p>
          <div className="rounded-xl border border-gray-200 overflow-hidden">
            <div className="grid grid-cols-[1fr_64px_64px] items-center gap-1 px-3 py-2 bg-gray-50 border-b border-gray-200 text-[11px] font-extrabold uppercase tracking-wide text-gray-500">
              <span>Category</span>
              <span className="text-center">KOT</span>
              <span className="text-center">BOT</span>
            </div>
            <div className="divide-y divide-gray-100 max-h-80 overflow-y-auto">
              {categories.map(cat => {
                const kot = cat.print_kot === 1 || cat.print_kot === true
                const bar = cat.print_bar === 1 || cat.print_bar === true
                return (
                  <div key={cat.id} className="grid grid-cols-[1fr_64px_64px] items-center gap-1 px-3 py-2">
                    <span className="text-sm text-gray-800 truncate">{cat.icon} {cat.name}
                      {!kot && !bar && <span className="ml-1.5 text-[10px] font-bold text-gray-400 uppercase">billed only</span>}
                    </span>
                    <span className="text-center">
                      <input type="checkbox" checked={kot} onChange={e => setRouting(cat, 'print_kot', e.target.checked)} className="w-4 h-4 accent-emerald-500 cursor-pointer" />
                    </span>
                    <span className="text-center">
                      <input type="checkbox" checked={bar} onChange={e => setRouting(cat, 'print_bar', e.target.checked)} className="w-4 h-4 accent-amber-500 cursor-pointer" />
                    </span>
                  </div>
                )
              })}
              {categories.length === 0 && (
                <p className="px-3 py-4 text-xs text-gray-400">No categories yet — add them under Menu → Categories.</p>
              )}
            </div>
          </div>
        </Section>

        {/* Barcode Scanner — HID scanners need no driver; this card toggles the
            POS listener and gives the operator a live test field. */}
        <Section title="Barcode Scanner">
          <div className="flex flex-col gap-1.5">
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={settings.barcode_scanner_enabled !== 'false'} onChange={e => setSetting('barcode_scanner_enabled', String(e.target.checked))} className="w-4 h-4 accent-amber-500" />
              <span className="text-sm font-medium text-gray-900">Enable barcode scanning on billing screens</span>
            </label>
            <p className="text-xs text-gray-500 pl-6">USB/2.4G scanners act as keyboards — no driver needed. Scan on the POS screen to add the item instantly (also matches Short Code).</p>
          </div>
          <div className="mt-4 max-w-sm">
            <label className="block text-sm font-semibold text-gray-700 mb-1.5">Test scan</label>
            <input
              type="text"
              value={scanTest}
              onChange={e => { setScanTest(e.target.value); setScanResult(null) }}
              onKeyDown={e => { if (e.key === 'Enter') runScanTest() }}
              placeholder="Focus here and scan a barcode…"
              className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:border-amber-500 outline-none"
            />
            {scanResult && (
              scanResult.found
                ? <p className="mt-2 text-sm font-semibold text-emerald-700">✓ {scanResult.item.name} — ₹{scanResult.item.price}</p>
                : <p className="mt-2 text-sm font-semibold text-red-600">{scanResult.error || 'No item found for that code'}</p>
            )}
          </div>
          <Button className="mt-4" size="sm" icon={Save} onClick={() => saveSection(['barcode_scanner_enabled'])}>{t('common.save')}</Button>
        </Section>
        </>)}

        {activeGroup === 'general' && (<>
        {/* Opening Hours */}
        <Section title={t('settings.openingHours')}>
          <div className="grid grid-cols-2 gap-4 max-w-xs">
            <Input label={t('settings.openingTime')} type="time" value={settings.opening_time||'10:00'} onChange={e=>setSetting('opening_time',e.target.value)} />
            <Input label={t('settings.closingTime')} type="time" value={settings.closing_time||'23:00'} onChange={e=>setSetting('closing_time',e.target.value)} />
          </div>
          <Button className="mt-4" size="sm" icon={Save} onClick={() => saveSection(['opening_time','closing_time'])}>{t('common.save')}</Button>
        </Section>
        </>)}

        {activeGroup === 'security' && (<>
        {/* Session & Security */}
        <Section title={t('settings.sessionSecurity')}>
          <div className="space-y-4">
            <div className="flex flex-col gap-1.5">
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={settings.owner_autologin_enabled!=='false'} onChange={e=>setSetting('owner_autologin_enabled',String(e.target.checked))} className="w-4 h-4 accent-amber-500" />
                <span className="text-sm font-medium text-gray-900">{t('settings.ownerAutologin')}</span>
              </label>
              <p className="text-xs text-gray-500 pl-6">{t('settings.ownerAutologinDesc')}</p>
            </div>

            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-1.5">{t('settings.sessionDuration')}</label>
              <Input type="number" min="1" max="24" value={settings.session_timeout_hours||'24'} onChange={e=>setSetting('session_timeout_hours',e.target.value)} />
              <p className="text-xs text-gray-500 mt-1">{t('settings.sessionDurationDesc')}</p>
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={settings.require_pin_on_resume==='true'} onChange={e=>setSetting('require_pin_on_resume',String(e.target.checked))} className="w-4 h-4 accent-amber-500" />
                <span className="text-sm font-medium text-gray-900">{t('settings.requirePinOnResume')}</span>
              </label>
              <p className="text-xs text-gray-500 pl-6">{t('settings.requirePinOnResumeDesc')}</p>
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={settings.lock_screen_after_idle==='true'} onChange={e=>setSetting('lock_screen_after_idle',String(e.target.checked))} className="w-4 h-4 accent-amber-500" />
                <span className="text-sm font-medium text-gray-900">{t('settings.lockScreenAfterIdle')}</span>
              </label>
              <p className="text-xs text-gray-500 pl-6">{t('settings.lockScreenAfterIdleDesc')}</p>
            </div>
          </div>
          <Button className="mt-4" size="sm" icon={Save} onClick={() => saveSection(['owner_autologin_enabled','session_timeout_hours','require_pin_on_resume','lock_screen_after_idle'])}>{t('common.save')}</Button>
        </Section>

        {/* Transaction PIN — second PIN that approves every stock/money change
            in-app. Deliberately different from any login PIN; once set it is
            the ONLY pin the transaction gates accept. */}
        <Section title="Transaction PIN">
          <div className="space-y-4">
            <p className="text-sm text-gray-600">
              Void/restore bills, sales returns, stock corrections, zeroing and resets ask for this PIN —
              separate from everyone's login PIN.
            </p>
            <div className={`text-xs font-bold ${txnConfigured ? 'text-emerald-700' : 'text-amber-700'}`}>
              {txnConfigured ? 'Active — transaction PIN approves all gated actions' : 'Not set — owner login PIN approves gated actions'}
            </div>
            <div className="grid grid-cols-2 gap-4">
              <Input
                label={txnConfigured ? 'New transaction PIN (4 digits)' : 'Transaction PIN (4 digits)'}
                type="password" inputMode="numeric" maxLength={4}
                value={txnPin} onChange={e => setTxnPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
              />
              <Input
                label="Your owner login PIN (confirms the change)"
                type="password" inputMode="numeric" maxLength={4}
                value={txnOwnerPin} onChange={e => setTxnOwnerPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
              />
            </div>
          </div>
          <Button className="mt-4" size="sm" icon={Save} loading={txnBusy}
            disabled={!/^\d{4}$/.test(txnPin) || !/^\d{4}$/.test(txnOwnerPin)}
            onClick={saveTxnPin}>
            {txnConfigured ? 'Change PIN' : 'Set PIN'}
          </Button>
        </Section>
        </>)}

        {activeGroup === 'compliance' && (<>
        {/* Excise & Licence Details */}
        <Section title="Excise & Licence Details">
          <div className="grid grid-cols-2 gap-4">
            <div className="col-span-2">
              <Input label="FL Licence Number" placeholder="FL-III/JALNA/2024/001" value={settings.excise_licence_number||''} onChange={e=>setSetting('excise_licence_number',e.target.value)} />
            </div>
            <Select label="Licence Type" value={settings.excise_licence_type||'FL-III'} onChange={e=>setSetting('excise_licence_type',e.target.value)}>
              <option value="FL-III">FL-III (Bar & Restaurant)</option>
              <option value="FL-BR-II">FL-BR-II (Bar Only)</option>
              <option value="CL-III">CL-III (Club)</option>
            </Select>
            <Input label="Excise Zone/District" placeholder="Jalna" value={settings.excise_district||'Jalna'} onChange={e=>setSetting('excise_district',e.target.value)} />
            <div className="col-span-2">
              <Input label="Licensed Capacity" placeholder="50 persons" value={settings.excise_capacity||''} onChange={e=>setSetting('excise_capacity',e.target.value)} />
            </div>
            <div className="col-span-2">
              <Input label="Excise Address (for FL-3A header)" placeholder="Shop address as printed on excise reports" value={settings.excise_address||''} onChange={e=>setSetting('excise_address',e.target.value)} />
            </div>
          </div>
          <Button className="mt-4" size="sm" icon={Save} onClick={() => saveSection(['excise_licence_number','excise_licence_type','excise_district','excise_capacity','excise_address'])}>{t('common.save')}</Button>
        </Section>
        </>)}

        {activeGroup === 'menu' && (<>
        {/* Menu Categories */}
        <Section title={t('settings.menuCategories')}>
          <div className="flex items-center justify-between mb-3">
            <p className="text-xs text-gray-500">{t('settings.menuCategoriesDesc')}</p>
            <Button size="sm" icon={Plus} onClick={() => { setEditCat(null); setCatForm({name:'',icon:'🍽️',sort_order:'0',item_type:'kitchen',print_kot:true,print_bar:false}); setShowCatModal(true) }}>{t('settings.addCategory')}</Button>
          </div>
          {categories.length === 0 ? (
            <EmptyState icon={SettingsIcon} title={t('settings.noCategories')} description={t('settings.noCategoriesDesc')} />
          ) : (
            <div className="space-y-2">
              {categories.map(cat => (
                <div key={cat.id} className="flex items-center justify-between p-3 border border-gray-200 rounded-xl hover:border-amber-200 transition-colors group">
                  <div className="flex items-center gap-3">
                    <span className="text-xl">{cat.icon}</span>
                    <div>
                      <div className="text-sm font-semibold text-gray-900">{cat.name}</div>
                      <div className="text-xs text-gray-500">Sort: {cat.sort_order}</div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button onClick={() => { setEditCat(cat); setCatForm({name:cat.name,icon:cat.icon,sort_order:String(cat.sort_order),item_type:cat.item_type||'kitchen',print_kot:cat.print_kot != null ? !!cat.print_kot : cat.item_type !== 'bar',print_bar:cat.print_bar != null ? !!cat.print_bar : cat.item_type === 'bar'}); setShowCatModal(true) }} className="p-1.5 rounded-lg text-gray-400 hover:text-amber-600 hover:bg-amber-50 transition-colors" title="Edit category"><Edit2 className="w-3.5 h-3.5"/></button>
                    <button onClick={() => setDeleteCat(cat)} className="p-1.5 rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50 transition-colors" title="Delete category"><Trash2 className="w-3.5 h-3.5"/></button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Section>
        </>)}

        {activeGroup === 'data' && (<>
        {/* Database Management — single entry point to the Backup & Recovery centre */}
        <Section title="Database Management">
          <div className="flex items-start gap-4">
            <div className="w-10 h-10 bg-amber-100 rounded-xl flex items-center justify-center flex-shrink-0">
              <Database className="w-5 h-5 text-amber-600" />
            </div>
            <div className="flex-1">
              <p className="text-sm font-semibold text-gray-900 mb-1">Backup &amp; Recovery</p>
              <p className="text-xs text-gray-500 mb-4">
                Database export, import, scheduled backups and restore are managed
                in one place. Open the Backup &amp; Recovery centre to create a
                backup, export to a folder, or restore from a file.
              </p>
              <Button
                variant="secondary"
                size="sm"
                icon={Database}
                onClick={() => navigate('/backup')}
              >
                Open Backup &amp; Recovery
              </Button>
              {dbHealth && (
                <p className={`text-xs mt-2 ${dbHealth.warn ? 'text-amber-600 font-semibold' : 'text-gray-400'}`}>
                  Database: {(dbHealth.bytes / (1024 * 1024)).toFixed(1)} MB
                  {dbHealth.lastFlushMs > 0 ? ` · last save ${dbHealth.lastFlushMs}ms` : ''}
                  {dbHealth.warn ? ' — database is getting large, contact support before it slows down' : ''}
                </p>
              )}
            </div>
          </div>
        </Section>

        {/* Multi-PC LAN — this PC hosts the data or joins another PC's host.
            Mode + peers resolve locally so the card works on a client PC too. */}
        <Section title="Multiple PCs (LAN Sync)">
          <div className="flex items-start gap-4">
            <div className={`w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 ${lanMode?.mode === 'client' ? 'bg-indigo-100' : 'bg-emerald-100'}`}>
              <MonitorSmartphone className={`w-5 h-5 ${lanMode?.mode === 'client' ? 'text-indigo-600' : 'text-emerald-600'}`} />
            </div>
            <div className="flex-1">
              <div className="flex items-center gap-2 mb-1">
                <p className="text-sm font-semibold text-gray-900">Second billing PC on this network</p>
                {lanMode && (
                  <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${lanMode.mode === 'client' ? 'bg-indigo-100 text-indigo-700' : 'bg-emerald-100 text-emerald-700'}`}>
                    {lanMode.mode === 'client' ? 'CLIENT' : 'HOST'}
                  </span>
                )}
              </div>
              {lanMode?.mode === 'client' ? (
                <>
                  <p className="text-xs text-gray-500 mb-3">
                    This PC has no database of its own — every screen reads and writes on the host at
                    <span className="font-mono font-bold text-gray-700"> {lanMode.host}</span>.
                  </p>
                  <Button variant="danger" size="sm" loading={lanBusy} onClick={() => setLanConfirm('host')}>Make this PC the host</Button>
                </>
              ) : (
                <>
                  <p className="text-xs text-gray-500 mb-3">
                    This PC holds the database — it is the host. To add a second billing PC: install the
                    app there, open Settings → Data → Multiple PCs, and join it to one of these addresses:
                  </p>
                  {lanJoinUrls.length > 0 ? (
                    <div className="flex flex-wrap gap-2 mb-3">
                      {lanJoinUrls.map(u => (
                        <span key={u} className="font-mono text-[13px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-1.5">{u}</span>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-amber-600 font-medium mb-3">No LAN address detected — check the network connection.</p>
                  )}
                  {lanPeers.dual && (
                    <p className="text-xs text-red-600 font-semibold mb-3">
                      Two host PCs are live on this network — switch one to client mode or sales will split across two databases.
                    </p>
                  )}
                  {lanFw && lanFw.supported && lanFw.status !== 'open' && (
                    <div className="flex items-center gap-2 mb-3 text-xs">
                      <span className="text-amber-600 font-semibold">
                        Windows Firewall may be blocking port {lanFw.port || 4077} — remote devices can't reach this PC.
                      </span>
                      <Button size="sm" loading={lanFwBusy} onClick={openFirewall}>Allow port {lanFw.port || 4077}</Button>
                    </div>
                  )}
                  {lanFw && lanFw.supported && lanFw.status === 'open' && (
                    <p className="text-[11px] text-emerald-600 font-semibold mb-3">Windows Firewall allows port {lanFw.port || 4077}.</p>
                  )}
                  {strandedDevices.length > 0 && (
                    <div className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs">
                      <p className="font-bold text-red-700">{strandedDevices.length} device{strandedDevices.length > 1 ? 's' : ''} last connected from a different network</p>
                      <p className="text-red-600 mt-0.5">
                        {strandedDevices.slice(0, 3).map(d => `${d.label || d.device_id} (${d.last_ip})`).join(', ')}
                        {strandedDevices.length > 3 ? ` +${strandedDevices.length - 3} more` : ''} — these devices are
                        probably on another router or a phone hotspot. They must join the same Wi-Fi as this PC,
                        then use the app's "Find host on this network" or re-scan the QR below.
                      </p>
                    </div>
                  )}

                  {/* Phone / tablet pairing — waiter PWA on /m/ (left) and the
                      full app on /app/ (right), side by side so a scanner picks
                      the right one at a glance. QRs encode the best LAN URL
                      (lan:hostInfo ranks the NICs — real LAN first, Tailscale last). */}
                  <div className="border-t border-gray-100 pt-3 mt-1">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      {/* LEFT — waiter app */}
                      <div className="border border-emerald-200 bg-emerald-50/40 rounded-xl p-3">
                        <p className="text-[11px] font-extrabold text-emerald-700 uppercase tracking-wide mb-1">Waiter app — order taking</p>
                        <div className="flex items-start gap-3">
                          {lanInfo?.qrDataUrl && (
                            <img src={lanInfo.qrDataUrl} alt="Waiter app QR" className="w-24 h-24 rounded-lg border border-emerald-200 bg-white flex-shrink-0" />
                          )}
                          <div className="min-w-0">
                            <p className="text-xs text-gray-500 mb-2">Phones on this wifi — scan or open:</p>
                            <div className="flex flex-wrap gap-1.5">
                              {(lanInfo?.urls || []).map(u => (
                                <span key={u} className="font-mono text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2 py-1">{u}</span>
                              ))}
                              {(lanInfo?.urls || []).length === 0 && (
                                <span className="text-xs text-amber-600 font-medium">No LAN address detected — check the network connection.</span>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                      {/* RIGHT — full app */}
                      <div className="border border-indigo-200 bg-indigo-50/40 rounded-xl p-3">
                        <p className="text-[11px] font-extrabold text-indigo-700 uppercase tracking-wide mb-1">Full app — tablets / billing</p>
                        <div className="flex items-start gap-3">
                          {lanInfo?.appQrDataUrl && (
                            <img src={lanInfo.appQrDataUrl} alt="Full app QR" className="w-24 h-24 rounded-lg border border-indigo-200 bg-white flex-shrink-0" />
                          )}
                          <div className="min-w-0">
                            <p className="text-xs text-gray-500 mb-2">Full POS (tables, billing, reports) synced here:</p>
                            <div className="flex flex-wrap gap-1.5">
                              {(lanInfo?.appUrls || []).map(u => (
                                <span key={u} className="font-mono text-[11px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg px-2 py-1">{u}</span>
                              ))}
                              {(lanInfo?.appUrls || []).length === 0 && (
                                <span className="text-xs text-amber-600 font-medium">No LAN address detected — check the network connection.</span>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Owner portal pairing — the cloud agent's only UI. Owner
                      mints a pairing code in the portal and pastes it here;
                      pairing is owner-gated in the IPC layer too. */}
                  <div className="border-t border-gray-100 pt-3 mt-3">
                    <div className="flex items-center gap-2 mb-1">
                      <CloudCog className="w-4 h-4 text-sky-600" />
                      <p className="text-[11px] font-bold text-gray-500">Owner portal — remote access</p>
                      {cloudSt && (
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                          cloudSt.status === 'online' ? 'bg-emerald-100 text-emerald-700'
                          : cloudSt.status === 'unpaired' ? 'bg-gray-100 text-gray-500'
                          : cloudSt.status === 'disabled' ? 'bg-gray-100 text-gray-500'
                          : 'bg-amber-100 text-amber-700'}`}>
                          {cloudSt.status === 'online' ? 'Connected'
                           : cloudSt.status === 'unpaired' ? 'Not linked'
                           : cloudSt.status === 'disabled' ? 'Paused'
                           : cloudSt.status === 'connecting' ? 'Connecting…'
                           : cloudSt.status === 'offline' ? 'Offline — retrying'
                           : cloudSt.status}
                        </span>
                      )}
                    </div>
                    {!cloudSt?.paired ? (
                      <>
                        <p className="text-xs text-gray-500 mb-2">
                          Paste the pairing code from your owner portal account to link this PC — sales,
                          reports and remote approvals then reach your phone anywhere.
                        </p>
                        <div className="flex items-center gap-2">
                          <input
                            type="text" value={pairCode} onChange={e => setPairCode(e.target.value)}
                            placeholder="Pairing code"
                            className="flex-1 max-w-xs px-3 py-2 border border-gray-300 rounded-lg text-sm font-mono font-bold tracking-wide focus:outline-none focus:ring-2 focus:ring-sky-400"
                          />
                          <Button size="sm" loading={cloudBusy} disabled={!pairCode.trim()} onClick={cloudPair}>Link</Button>
                        </div>
                      </>
                    ) : (
                      <>
                        <p className="text-xs text-gray-500 mb-2">
                          Linked{cloudSt.pairedAt ? ` since ${String(cloudSt.pairedAt).slice(0, 10)}` : ''}
                          {cloudSt.url ? ` · ${cloudSt.url.replace(/^https?:\/\//, '')}` : ''}.
                          {cloudSt.status === 'online' ? ' Live data is flowing to the portal.' : ''}
                        </p>
                        <div className="flex items-center gap-2">
                          <Button size="sm" variant="secondary" loading={cloudBusy}
                            onClick={() => cloudToggle(!cloudSt.enabled)}>
                            {cloudSt.enabled ? 'Pause sync' : 'Resume sync'}
                          </Button>
                          <Button size="sm" variant="danger" loading={cloudBusy} onClick={cloudUnpair}>Unlink</Button>
                        </div>
                      </>
                    )}
                  </div>

                  {/* Connected devices — every LAN login registers here.
                      Revoke kills the device's next request + blocks re-login. */}
                  <div className="border-t border-gray-100 pt-3 mt-3">
                    <div className="flex items-center justify-between mb-2">
                      <p className="text-[11px] font-bold text-gray-500">Devices connected to this host</p>
                      <button type="button" onClick={loadDevices} title="Refresh" className="text-gray-400 hover:text-gray-700">
                        <RefreshCw className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    {lanDevices.length === 0 ? (
                      <p className="text-[11px] text-gray-400">No phones or PCs have connected yet.</p>
                    ) : (
                      <div className="space-y-1.5">
                        {lanDevices.map(d => (
                          <div key={d.device_id} className={`flex items-center gap-2 text-xs rounded-lg px-3 py-2 ${d.revoked ? 'bg-red-50' : 'bg-gray-50'}`}>
                            <Smartphone className="w-3.5 h-3.5 text-gray-400 flex-shrink-0" />
                            <span className="font-semibold text-gray-800 truncate">{d.label || 'Device'}</span>
                            <span className="text-gray-500 truncate">{d.last_user_name || '—'}{d.last_ip ? ` · ${d.last_ip}` : ''}</span>
                            <span className="text-gray-400 flex-shrink-0">{d.last_seen || ''}</span>
                            <span className={`ml-auto flex-shrink-0 font-bold ${d.revoked ? 'text-red-600' : 'text-emerald-600'}`}>
                              {d.revoked ? 'Revoked' : 'Active'}
                            </span>
                            <Button
                              variant={d.revoked ? 'secondary' : 'danger'} size="sm" className="flex-shrink-0"
                              onClick={() => setLanDevConfirm({ id: d.device_id, action: d.revoked ? 'unrevoke' : 'revoke', label: d.label || 'This device' })}>
                              {d.revoked ? 'Allow' : 'Revoke'}
                            </Button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              )}
              <div className="border-t border-gray-100 pt-3 mt-1">
                <p className="text-[11px] font-bold text-gray-500 mb-2">Join this PC to a host:</p>
                <div className="flex items-center gap-2 max-w-md">
                  <input
                    className="flex-1 px-3 py-2 text-sm bg-gray-50 border border-gray-200 rounded-lg focus:border-amber-500 outline-none font-mono"
                    placeholder="http://192.168.1.5:4077"
                    value={joinHost}
                    onChange={e => setJoinHost(e.target.value)}
                  />
                  <Button variant="danger" size="sm" loading={lanBusy} onClick={() => setLanConfirm('client')}>Join</Button>
                </div>
                {otherHosts.length > 0 && (
                  <div className="flex items-center gap-2 mt-1.5 flex-wrap">
                    <span className="text-[11px] text-gray-400">Seen on this network — tap to join:</span>
                    {otherHosts.map(h => {
                      const u = `http://${h.addr}:${h.port}`
                      return (
                        <button
                          key={h.id || u} type="button"
                          onClick={() => setJoinHost(u)}
                          className={`font-mono text-[12px] font-bold rounded-lg px-2.5 py-1 border transition-colors ${joinHost === u ? 'bg-indigo-600 text-white border-indigo-600' : 'text-indigo-700 bg-indigo-50 border-indigo-200 hover:bg-indigo-100'}`}
                        >{u}</button>
                      )
                    })}
                  </div>
                )}
              </div>
              <div className="border-t border-gray-100 pt-3 mt-3">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-xs font-semibold text-gray-800">Maintenance mode</p>
                    <p className="text-[11px] text-gray-500">Freezes all network writes on the host — use before a backup restore or database work.</p>
                  </div>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={lanMaint} onChange={e => toggleMaintenance(e.target.checked)} className="w-4 h-4 accent-amber-600" />
                    <span className="text-xs font-semibold text-gray-700">{lanMaint ? 'ON' : 'OFF'}</span>
                  </label>
                </div>
              </div>
            </div>
          </div>
        </Section>

        <Section title="Lodging (charge to room)">
          <div className="flex items-start gap-4">
            <div className="w-10 h-10 rounded-xl bg-violet-100 flex items-center justify-center flex-shrink-0">
              <BedDouble className="w-5 h-5 text-violet-600" />
            </div>
            <div className="flex-1">
              <p className="text-sm font-semibold text-gray-900 mb-1">Restaurant bills on room folios</p>
              {lodgingLink?.linked ? (
                <>
                  <p className="text-xs text-gray-500 mb-3">
                    Linked to the lodging app at <span className="font-mono font-bold text-gray-700">{lodgingLink.host}</span> —
                    the POS shows a Room tender tile; charges settle onto a stay's folio and reverse when a bill is voided.
                  </p>
                  <Button variant="danger" size="sm" onClick={clearLodgingLink}>Remove link</Button>
                </>
              ) : (
                <>
                  <p className="text-xs text-gray-500 mb-3">
                    On the lodging PC open Settings → Hardware and copy the "Restaurant POS link" (a <span className="font-mono">?pos=</span> URL).
                    Paste it here — cashiers then get a Room tile that posts bills onto room folios.
                  </p>
                  <div className="flex items-center gap-2 max-w-lg">
                    <input
                      className="flex-1 px-3 py-2 text-sm bg-gray-50 border border-gray-200 rounded-lg focus:border-amber-500 outline-none font-mono"
                      placeholder="http://192.168.1.7:5175/?pos=…"
                      value={lodgingLinkUrl}
                      onChange={e => setLodgingLinkUrl(e.target.value)}
                    />
                    <Button size="sm" loading={lodgingLinkBusy} onClick={saveLodgingLink} disabled={!lodgingLinkUrl.trim()}>Link</Button>
                  </div>
                </>
              )}
            </div>
          </div>
        </Section>

        </>)}
        </div>
      </div>

      <Modal isOpen={showCatModal} onClose={() => { setShowCatModal(false); setEditCat(null) }} title={editCat ? t('settings.editCategory') : t('settings.addCategory')} size="sm"
        footer={<><Button variant="secondary" onClick={() => { setShowCatModal(false); setEditCat(null) }}>{t('common.cancel')}</Button><Button onClick={handleSaveCat}>{editCat ? t('common.save') : t('common.add')}</Button></>}
      >
        <div className="space-y-4">
          <Input label={`${t('settings.categoryName')} *`} placeholder={t('settings.categoryNamePlaceholder')} value={catForm.name} onChange={e=>setCatForm(f=>({...f,name:e.target.value}))} />
          <div>
            <label className="block text-sm font-semibold text-gray-700 mb-1.5">{t('settings.iconEmoji')}</label>
            <div className="flex items-center gap-3">
              <input className="w-full px-3 py-2.5 text-sm bg-gray-50 border border-gray-200 rounded-lg focus:border-amber-500 outline-none" placeholder={t('settings.iconPlaceholder')} value={catForm.icon} onChange={e=>setCatForm(f=>({...f,icon:e.target.value}))} />
              <span className="text-3xl">{catForm.icon}</span>
            </div>
          </div>
          <Input label={t('settings.sortOrder')} type="number" min="0" placeholder={t('settings.sortOrderPlaceholder')} value={catForm.sort_order} onChange={e=>setCatForm(f=>({...f,sort_order:e.target.value}))} />
          <div>
            <label className="block text-sm font-semibold text-gray-700 mb-1.5">Type — where it shows in POS</label>
            <div className="grid grid-cols-2 gap-2">
              <button type="button"
                onClick={() => setCatForm(f => ({ ...f, item_type: 'bar', print_kot: false, print_bar: true }))}
                className={`px-3 py-2 text-sm font-bold rounded-xl border transition-all ${catForm.item_type === 'bar' ? 'bg-amber-500 text-white border-amber-500' : 'bg-white text-gray-600 border-gray-200 hover:border-amber-300'}`}>
                🍺 Bar
              </button>
              <button type="button"
                onClick={() => setCatForm(f => ({ ...f, item_type: 'kitchen', print_kot: true, print_bar: false }))}
                className={`px-3 py-2 text-sm font-bold rounded-xl border transition-all ${catForm.item_type !== 'bar' ? 'bg-emerald-500 text-white border-emerald-500' : 'bg-white text-gray-600 border-gray-200 hover:border-emerald-300'}`}>
                🍳 Kitchen
              </button>
            </div>
          </div>
          <div>
            <label className="block text-sm font-semibold text-gray-700 mb-1.5">Station tickets</label>
            <div className="grid grid-cols-2 gap-2">
              <label className="flex items-center gap-2 px-3 py-2 rounded-xl border border-gray-200 cursor-pointer hover:border-emerald-300">
                <input type="checkbox" checked={!!catForm.print_kot} onChange={e => setCatForm(f => ({ ...f, print_kot: e.target.checked }))} className="w-4 h-4 accent-emerald-500" />
                <span className="text-sm font-bold text-gray-700">🍳 KOT</span>
              </label>
              <label className="flex items-center gap-2 px-3 py-2 rounded-xl border border-gray-200 cursor-pointer hover:border-amber-300">
                <input type="checkbox" checked={!!catForm.print_bar} onChange={e => setCatForm(f => ({ ...f, print_bar: e.target.checked }))} className="w-4 h-4 accent-amber-500" />
                <span className="text-sm font-bold text-gray-700">🍺 BOT</span>
              </label>
            </div>
            <p className="text-[11px] text-gray-400 mt-1">Both = item fires KOT and BOT. Neither = billed only, no station ticket.</p>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        isOpen={!!lanDevConfirm} onClose={() => setLanDevConfirm(null)} onConfirm={lanDeviceAction}
        title={lanDevConfirm?.action === 'revoke' ? 'Disconnect this device?' : 'Allow this device again?'}
        message={lanDevConfirm?.action === 'revoke'
          ? `${lanDevConfirm?.label || 'This device'} loses access on its next request and cannot sign in again until you allow it.`
          : `${lanDevConfirm?.label || 'This device'} will be able to sign in to this host again.`}
      />

      <ConfirmDialog isOpen={!!deleteCat} onClose={() => setDeleteCat(null)} onConfirm={handleDeleteCat} loading={deleting}
        title={t('settings.deleteCategory')} message={t('settings.deleteCategoryConfirm').replace('{categoryName}', deleteCat?.name)}
      />

      <ConfirmDialog isOpen={!!lanConfirm} onClose={() => setLanConfirm(null)} onConfirm={applyLanMode} loading={lanBusy}
        title={lanConfirm === 'client' ? 'Join this PC to a host?' : 'Make this PC the host?'}
        message={lanConfirm === 'client'
          ? `This PC will stop using its own database and send everything to ${joinHost || 'the host'}. The app restarts. Continue?`
          : 'This PC will hold its own database and serve other PCs and phones. If a different host was live before, data may split — join it instead if that is the main PC. The app restarts. Continue?'}
      />

      {/* Tax profile editor modal */}
      <Modal
        isOpen={showProfileModal}
        onClose={() => setShowProfileModal(false)}
        title={editProfile ? 'Edit Tax Profile' : 'New Tax Profile'}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setShowProfileModal(false)}>{t('common.cancel')}</Button>
            <Button onClick={saveProfile}>Save</Button>
          </>
        }
      >
        <div className="space-y-3 py-2">
          <Input label="Profile Name" placeholder="e.g. GST 5%" value={profileForm.name} onChange={e => setProfileForm(f => ({ ...f, name: e.target.value }))} />
          <Input label="Total %" type="number" min="0" max="100" step="0.01" placeholder="5" value={profileForm.total_percent} onChange={e => setProfileForm(f => ({ ...f, total_percent: e.target.value }))} />
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-semibold text-gray-600">Components (e.g. CGST + SGST)</label>
              <button onClick={() => setProfileForm(f => ({ ...f, components: [...f.components, { name: '', percent: '' }] }))} className="text-xs font-bold text-amber-600 hover:text-amber-700">+ Add</button>
            </div>
            <div className="space-y-2">
              {profileForm.components.map((c, i) => (
                <div key={i} className="flex items-center gap-2">
                  <input className="flex-1 px-3 py-1.5 text-sm border border-gray-200 rounded-lg" placeholder="CGST" value={c.name} onChange={e => setProfileForm(f => { const cs = [...f.components]; cs[i] = { ...cs[i], name: e.target.value }; return { ...f, components: cs } })} />
                  <input className="w-20 px-3 py-1.5 text-sm border border-gray-200 rounded-lg" type="number" min="0" step="0.01" placeholder="%" value={c.percent} onChange={e => setProfileForm(f => { const cs = [...f.components]; cs[i] = { ...cs[i], percent: e.target.value }; return { ...f, components: cs } })} />
                  <button onClick={() => setProfileForm(f => ({ ...f, components: f.components.filter((_, j) => j !== i) }))} className="p-1 text-gray-400 hover:text-red-600"><Trash2 className="w-3.5 h-3.5" /></button>
                </div>
              ))}
            </div>
          </div>
        </div>
      </Modal>
    </div>
  )
}
