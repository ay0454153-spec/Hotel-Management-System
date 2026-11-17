import { create } from 'zustand'

// Global owner-PIN gate — singleton modal driven by a store so ANY screen can
// gate a call without plumbing its own dialog.
//
// Usage (see utils/permPin.js):
//   const res = await permPin(pin => window.api.expenses.update(id, data, pin))
// The call is attempted with pin=null first; when the server answers
// { code: 'PIN_REQUIRED' } (perm=2 override), the store opens the global
// PinConfirmModal, and the collected PIN retries the same call. Wrong-PIN
// errors stay in the modal; Cancel resolves with { success:false, cancelled:true }.
export const usePinGateStore = create((set, get) => ({
  pending: null,   // { call } — the thunk awaiting a PIN
  error: '',
  busy: false,

  // Called by permPin — opens the modal and resolves with the retried result.
  request: (call) => new Promise(resolve => {
    set({ pending: { call, resolve }, error: '', busy: false })
  }),

  submit: async (pin) => {
    const { pending } = get()
    if (!pending) return
    set({ busy: true })
    const res = await pending.call(pin)
    set({ busy: false })
    const err = res?.error || ''
    const wantsPin = res?.code === 'PIN_REQUIRED' || (/pin/i.test(err) && !res?.success)
    const terminal = /locked|attempts/i.test(err)
    if (wantsPin && !terminal) {
      // Still gated (wrong PIN) — keep the modal open with the server error.
      set({ error: res?.code === 'PIN_REQUIRED' ? 'Incorrect owner PIN' : err })
      return
    }
    pending.resolve(res)
    set({ pending: null, error: '' })
  },

  cancel: () => {
    const { pending } = get()
    pending?.resolve({ success: false, cancelled: true, error: 'PIN entry cancelled' })
    set({ pending: null, error: '', busy: false })
  },
}))
