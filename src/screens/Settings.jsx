import React, { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { Settings as SettingsIcon, Plus, Edit2, Trash2, Save, Database, Lock, EyeOff } from 'lucide-react'
import { TopBar } from '../components/TopBar'
import { Button } from '../components/shared/Button'
import { Input, Select, Textarea } from '../components/shared/Input'
import { Modal, ConfirmDialog } from '../components/Modal'
import { EmptyState } from '../components/EmptyState'
import { useToast } from '../components/Toast'
import { useSettingsStore } from '../store/settingsStore'
import { useT } from '../hooks/useT'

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
  const [catForm, setCatForm] = useState({ name: '', icon: '🍽️', sort_order: '0', item_type: 'kitchen' })
  const [loading, setLoading] = useState(true)
  const [printers, setPrinters] = useState([])
  // Tax profiles
  const [taxProfiles, setTaxProfiles] = useState([])
  const [showProfileModal, setShowProfileModal] = useState(false)
  const [editProfile, setEditProfile] = useState(null)
  const [profileForm, setProfileForm] = useState({ name: '', total_percent: '', components: [] })

  // Data Visibility — hide_non_tp is write-protected in the main process;
  // toggling requires an active owner's PIN (verified server-side).
  const nonTpHidden = settings.hide_non_tp === 'true'
  const [ntpPinOpen, setNtpPinOpen] = useState(false)
  const [ntpPin, setNtpPin] = useState('')
  const [ntpBusy, setNtpBusy] = useState(false)

  const submitNtpPin = async () => {
    if (!/^\d{4}$/.test(ntpPin)) { toast.error('Enter your 4-digit owner PIN'); return }
    setNtpBusy(true)
    try {
      const r = await window.api.settings.setNonTpHidden(ntpPin)
      setNtpPin('')
      if (!r?.success) { toast.error(r?.error || 'Incorrect PIN'); return }
      setNtpPinOpen(false)
      setSetting('hide_non_tp', r.hidden ? 'true' : 'false')
      await loadSettings()
      toast.success(r.hidden ? 'Direct-purchase references hidden' : 'Direct-purchase references visible again')
    } catch (e) { toast.error(e.message) } finally { setNtpBusy(false) }
  }

  const load = async () => {
    setLoading(true)
    const [s, cats, pr, tp] = await Promise.all([
      window.api.settings.getAll(),
      window.api.menu.getCategories(),
      window.api.billing.getPrinters(),
      window.api.tax.listProfiles(),
    ])
    setSettings(s); setCategories(cats); setPrinters(pr)
    setTaxProfiles(Array.isArray(tp) ? tp : [])
    setLoading(false)
  }

  useEffect(() => { load() }, [])

  const setSetting = (key, value) => setSettings(s => ({ ...s, [key]: value }))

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
    setShowCatModal(false); setEditCat(null); setCatForm({ name:'',icon:'🍽️',sort_order:'0',item_type:'kitchen' }); load()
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
      <div className="flex-1 overflow-y-auto p-6 space-y-6">

        {/* Restaurant Info */}
        <Section title={t('settings.restaurantInfo')}>
          <div className="grid grid-cols-2 gap-4">
            <div className="col-span-2"><Input label={t('settings.restaurantName')} value={settings.restaurant_name||''} onChange={e=>setSetting('restaurant_name',e.target.value)} /></div>
            <div className="col-span-2"><Textarea label={t('settings.address')} rows={2} value={settings.restaurant_address||''} onChange={e=>setSetting('restaurant_address',e.target.value)} /></div>
            <Input label={t('settings.phone')} value={settings.restaurant_phone||''} onChange={e=>setSetting('restaurant_phone',e.target.value)} />
            <Input label={t('settings.email')} type="email" value={settings.restaurant_email||''} onChange={e=>setSetting('restaurant_email',e.target.value)} />
            <div className="col-span-2"><Input label={t('settings.gstin')} value={settings.restaurant_gstin||''} onChange={e=>setSetting('restaurant_gstin',e.target.value)} /></div>
          </div>
          <Button className="mt-4" size="sm" icon={Save} onClick={() => saveSection(['restaurant_name','restaurant_address','restaurant_phone','restaurant_email','restaurant_gstin'])}>{t('common.save')}</Button>
        </Section>

        {/* GST Settings */}
        <Section title={t('settings.gstTaxSettings')}>
          <div className="grid grid-cols-3 gap-4">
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
                          {p.is_default ? <span className="ml-2 text-[10px] font-bold text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded">default</span> : null}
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
          <div className="grid grid-cols-3 gap-4">
            <Input label={t('settings.billPrefix')} placeholder={t('settings.billPrefixPlaceholder')} value={settings.bill_prefix||'BILL'} onChange={e=>setSetting('bill_prefix',e.target.value)} />
            <Input label={t('settings.startingBillNumber')} type="number" min="1" value={settings.bill_starting_number||'1'} onChange={e=>setSetting('bill_starting_number',e.target.value)} />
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
          <Button className="mt-4" size="sm" icon={Save} onClick={() => saveSection(['bill_prefix','bill_starting_number','service_charge_enabled','service_charge_percent','license_number'])}>{t('common.save')}</Button>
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
          <Button className="mt-4" size="sm" icon={Save} onClick={() => saveSection(['thermal_printer_name', 'thermal_paper_size', 'thermal_copies', 'thermal_auto_print'])}>{t('common.save')}</Button>
        </Section>

        {/* Opening Hours */}
        <Section title={t('settings.openingHours')}>
          <div className="grid grid-cols-2 gap-4 max-w-xs">
            <Input label={t('settings.openingTime')} type="time" value={settings.opening_time||'10:00'} onChange={e=>setSetting('opening_time',e.target.value)} />
            <Input label={t('settings.closingTime')} type="time" value={settings.closing_time||'23:00'} onChange={e=>setSetting('closing_time',e.target.value)} />
          </div>
          <Button className="mt-4" size="sm" icon={Save} onClick={() => saveSection(['opening_time','closing_time'])}>{t('common.save')}</Button>
        </Section>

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

        {/* Data Visibility — owner-only, PIN-gated */}
        <Section title="Data Visibility">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className={`w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 ${nonTpHidden ? 'bg-slate-800' : 'bg-gray-100'}`}>
                {nonTpHidden ? <EyeOff className="w-5 h-5 text-white" /> : <Lock className="w-5 h-5 text-gray-500" />}
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-gray-900">Hide Direct-Purchase (No TP) References</span>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wide ${nonTpHidden ? 'bg-slate-800 text-white' : 'bg-emerald-50 text-emerald-700 border border-emerald-200'}`}>
                    {nonTpHidden ? 'Hidden' : 'Visible'}
                  </span>
                </div>
                <p className="text-xs text-gray-500 mt-1 max-w-lg leading-relaxed">
                  Hides all non-TP stock references from operational screens — TP/NTP split bars and sell-order controls in Bar Stock,
                  DIRECT badges in purchase history, and the Direct Purchases report. Stock quantities, sales, bills and excise registers are never affected.
                </p>
              </div>
            </div>
            <Button size="sm" variant="secondary" icon={Lock} onClick={() => { setNtpPin(''); setNtpPinOpen(true) }}>
              {nonTpHidden ? 'Show' : 'Hide'}
            </Button>
          </div>
        </Section>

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

        {/* Menu Categories */}
        <Section title={t('settings.menuCategories')}>
          <div className="flex items-center justify-between mb-3">
            <p className="text-xs text-gray-500">{t('settings.menuCategoriesDesc')}</p>
            <Button size="sm" icon={Plus} onClick={() => { setEditCat(null); setCatForm({name:'',icon:'🍽️',sort_order:'0',item_type:'kitchen'}); setShowCatModal(true) }}>{t('settings.addCategory')}</Button>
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
                    <button onClick={() => { setEditCat(cat); setCatForm({name:cat.name,icon:cat.icon,sort_order:String(cat.sort_order),item_type:cat.item_type||'kitchen'}); setShowCatModal(true) }} className="p-1.5 rounded-lg text-gray-400 hover:text-amber-600 hover:bg-amber-50 transition-colors" title="Edit category"><Edit2 className="w-3.5 h-3.5"/></button>
                    <button onClick={() => setDeleteCat(cat)} className="p-1.5 rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50 transition-colors" title="Delete category"><Trash2 className="w-3.5 h-3.5"/></button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Section>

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
            </div>
          </div>
        </Section>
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
                onClick={() => setCatForm(f => ({ ...f, item_type: 'bar' }))}
                className={`px-3 py-2 text-sm font-bold rounded-xl border transition-all ${catForm.item_type === 'bar' ? 'bg-amber-500 text-white border-amber-500' : 'bg-white text-gray-600 border-gray-200 hover:border-amber-300'}`}>
                🍺 Bar
              </button>
              <button type="button"
                onClick={() => setCatForm(f => ({ ...f, item_type: 'kitchen' }))}
                className={`px-3 py-2 text-sm font-bold rounded-xl border transition-all ${catForm.item_type !== 'bar' ? 'bg-emerald-500 text-white border-emerald-500' : 'bg-white text-gray-600 border-gray-200 hover:border-emerald-300'}`}>
                🍳 Kitchen
              </button>
            </div>
          </div>
        </div>
      </Modal>

      <ConfirmDialog isOpen={!!deleteCat} onClose={() => setDeleteCat(null)} onConfirm={handleDeleteCat} loading={deleting}
        title={t('settings.deleteCategory')} message={t('settings.deleteCategoryConfirm').replace('{categoryName}', deleteCat?.name)}
      />

      {/* Owner PIN gate for the Non-TP visibility toggle — verified in the
          main process against active owner accounts; 5 wrong attempts lock
          for 30 s server-side. */}
      <Modal
        isOpen={ntpPinOpen}
        onClose={() => { setNtpPinOpen(false); setNtpPin('') }}
        title={nonTpHidden ? 'Owner PIN — show references' : 'Owner PIN — hide references'}
        size="sm"
        onEnter={submitNtpPin}
        footer={
          <>
            <Button variant="secondary" onClick={() => { setNtpPinOpen(false); setNtpPin('') }}>{t('common.cancel')}</Button>
            <Button onClick={submitNtpPin} loading={ntpBusy}>{nonTpHidden ? 'Show' : 'Hide'}</Button>
          </>
        }
      >
        <div className="space-y-3 py-2">
          <p className="text-xs text-gray-500">Enter the 4-digit PIN of any active <b>owner</b> account to {nonTpHidden ? 'show' : 'hide'} direct-purchase (no-TP) references.</p>
          <Input
            label="Owner PIN"
            type="password"
            inputMode="numeric"
            maxLength={4}
            placeholder="••••"
            value={ntpPin}
            onChange={e => setNtpPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
            autoFocus
          />
        </div>
      </Modal>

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
