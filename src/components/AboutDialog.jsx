import React, { useState, useEffect, useRef } from 'react';
import { X, Info, Phone, Clock, Shield, Database, EyeOff } from 'lucide-react';
import { useSettingsStore } from '../store/settingsStore';

// Hidden owner control: tapping the version number 7 times (within 3s of the
// first tap) opens a PIN gate. Nothing on screen hints the gesture exists.
const TAP_TARGET = 7;
const TAP_WINDOW_MS = 3000;

export default function AboutDialog({ onClose }) {
  const [aboutInfo, setAboutInfo] = useState(null);
  const [loading, setLoading] = useState(true);
  const { loadSettings } = useSettingsStore();

  // --- hidden trigger state ---
  const tapCount = useRef(0);
  const tapTimer = useRef(null);
  const [pinOpen, setPinOpen] = useState(false);
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [pinErr, setPinErr] = useState('');
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [modeHidden, setModeHidden] = useState(false);

  const onVersionTap = () => {
    tapCount.current += 1;
    if (tapTimer.current) clearTimeout(tapTimer.current);
    tapTimer.current = setTimeout(() => { tapCount.current = 0 }, TAP_WINDOW_MS);
    if (tapCount.current >= TAP_TARGET) {
      tapCount.current = 0;
      if (tapTimer.current) clearTimeout(tapTimer.current);
      setPin(''); setPinErr(''); setPinOpen(true);
    }
  };

  const submitPin = async () => {
    if (!/^\d{4}$/.test(pin)) { setPinErr('Enter 4-digit PIN'); return }
    setBusy(true); setPinErr('');
    try {
      const r = await window.api.settings.setNonTpHidden(pin);
      setPin('');
      if (!r?.success) { setPinErr(r?.error || 'Incorrect PIN'); return }
      setModeHidden(!!r.hidden);
      await loadSettings();
      setPinOpen(false); setAdvancedOpen(true);
    } catch (e) { setPinErr(e.message) } finally { setBusy(false) }
  };

  useEffect(() => {
    // Load current state only when the hidden panel is open — never before.
    if (advancedOpen) {
      window.api.settings.get('hide_non_tp').then(v => setModeHidden(v === 'true')).catch(() => {});
    }
  }, [advancedOpen]);

  useEffect(() => {
    const fetchAboutInfo = async () => {
      try {
        const info = await window.api.help.getAboutInfo();
        setAboutInfo(info);
      } catch (error) {
        console.error('Failed to fetch about info:', error);
      } finally {
        setLoading(false);
      }
    };
    fetchAboutInfo();
  }, []);

  if (loading) {
    return (
      <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
        <div className="bg-white rounded-lg p-8 max-w-md w-full mx-4">
          <div className="animate-pulse space-y-4">
            <div className="h-8 bg-gray-200 rounded"></div>
            <div className="h-4 bg-gray-200 rounded"></div>
            <div className="h-4 bg-gray-200 rounded"></div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
      <div className="bg-white rounded-lg shadow-xl max-w-md w-full mx-4">
        <div className="flex items-center justify-between p-6 border-b">
          <h2 className="text-2xl font-bold text-gray-800">About HotelBarDost POS</h2>
          <button
            onClick={onClose}
            className="p-2 hover:bg-gray-100 rounded-full transition-colors"
          >
            <X className="w-5 h-5 text-gray-500" />
          </button>
        </div>

        <div className="p-6 space-y-6">
          {/* Logo and Name */}
          <div className="text-center">
            <div className="w-20 h-20 bg-amber-500 rounded-full mx-auto flex items-center justify-center mb-4">
              <span className="text-white text-3xl font-bold">H</span>
            </div>
            <h3 className="text-xl font-bold text-gray-800">{aboutInfo?.name}</h3>
            <p className="text-gray-600 text-sm mt-1">{aboutInfo?.description}</p>
          </div>

          {/* Version Info */}
          <div className="bg-gray-50 rounded-lg p-4">
            <div className="flex items-center gap-3 mb-3">
              <Info className="w-5 h-5 text-amber-600" />
              <span className="font-semibold text-gray-700">Version Information</span>
            </div>
            <div className="space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-gray-600">Version:</span>
                <span className="font-medium select-none cursor-default" onClick={onVersionTap}>{aboutInfo?.version}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-600">Electron:</span>
                <span className="font-medium">{aboutInfo?.electronVersion}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-600">Node:</span>
                <span className="font-medium">{aboutInfo?.nodeVersion}</span>
              </div>
            </div>
          </div>

          {/* License Info */}
          <div className="bg-amber-50 rounded-lg p-4">
            <div className="flex items-center gap-3 mb-3">
              <Shield className="w-5 h-5 text-amber-600" />
              <span className="font-semibold text-gray-700">License</span>
            </div>
            <p className="text-sm text-gray-700">{aboutInfo?.license}</p>
          </div>

          {/* Support Info */}
          <div className="bg-blue-50 rounded-lg p-4">
            <div className="flex items-center gap-3 mb-3">
              <Phone className="w-5 h-5 text-blue-600" />
              <span className="font-semibold text-gray-700">Support</span>
            </div>
            <div className="space-y-2 text-sm">
              <div className="flex items-center gap-2">
                <span className="text-gray-600">Contact:</span>
                <span className="font-medium">{aboutInfo?.supportContact}</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-gray-600">Phone:</span>
                <span className="font-medium">{aboutInfo?.supportPhone}</span>
              </div>
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-blue-600" />
                <span className="text-gray-600">Hours:</span>
                <span className="font-medium">{aboutInfo?.supportHours}</span>
              </div>
            </div>
          </div>

          {/* Company Info */}
          <div className="text-center pt-4 border-t">
            <p className="text-sm text-gray-600">{aboutInfo?.company}</p>
            <p className="text-xs text-gray-500 mt-1">© {new Date().getFullYear()} All rights reserved</p>
          </div>
        </div>
      </div>

      {/* PIN gate — appears only after the hidden version-tap gesture */}
      {pinOpen && (
        <div className="absolute inset-0 bg-black/40 flex items-center justify-center rounded-lg z-10">
          <div className="bg-white rounded-lg shadow-xl p-5 w-64" onClick={e => e.stopPropagation()}>
            <div className="text-sm font-bold text-gray-800 mb-3">Owner PIN</div>
            <input
              type="password" inputMode="numeric" maxLength={4} autoFocus
              value={pin}
              onChange={e => { setPin(e.target.value.replace(/\D/g, '').slice(0, 4)); setPinErr('') }}
              onKeyDown={e => { if (e.key === 'Enter') submitPin() }}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-center text-lg tracking-[0.5em] font-mono focus:outline-none focus:ring-2 focus:ring-amber-400"
              placeholder="••••"
            />
            {pinErr && <div className="text-xs text-red-600 mt-2 text-center">{pinErr}</div>}
            <div className="flex gap-2 mt-3">
              <button onClick={() => setPinOpen(false)} className="flex-1 px-3 py-2 text-sm font-semibold text-gray-600 bg-gray-100 rounded-lg hover:bg-gray-200">Cancel</button>
              <button onClick={submitPin} disabled={busy} className="flex-1 px-3 py-2 text-sm font-semibold text-white bg-amber-500 rounded-lg hover:bg-amber-600 disabled:opacity-50">
                {busy ? '…' : 'OK'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Post-PIN panel — deliberately minimal, no labels that explain what it does */}
      {advancedOpen && (
        <div className="absolute inset-0 bg-black/40 flex items-center justify-center rounded-lg z-10">
          <div className="bg-white rounded-lg shadow-xl p-5 w-72" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <div className="text-sm font-bold text-gray-800">Advanced</div>
              <button onClick={() => setAdvancedOpen(false)} className="p-1 hover:bg-gray-100 rounded"><X className="w-4 h-4 text-gray-500" /></button>
            </div>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <EyeOff className={`w-4 h-4 ${modeHidden ? 'text-slate-700' : 'text-gray-400'}`} />
                <span className="text-sm font-semibold text-gray-700">Purchase history mode</span>
              </div>
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase ${modeHidden ? 'bg-slate-800 text-white' : 'bg-emerald-50 text-emerald-700 border border-emerald-200'}`}>
                {modeHidden ? 'On' : 'Off'}
              </span>
            </div>
            <button
              onClick={() => { setAdvancedOpen(false); setPin(''); setPinErr(''); setPinOpen(true) }}
              className="w-full mt-4 px-3 py-2 text-sm font-semibold text-white bg-slate-700 rounded-lg hover:bg-slate-800"
            >
              {modeHidden ? 'Turn off' : 'Turn on'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
