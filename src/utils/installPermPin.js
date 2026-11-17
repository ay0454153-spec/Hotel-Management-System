import { permPin } from './permPin'

// Registers the renderer's PIN implementation with the preload-side gate.
// contextBridge deep-freezes window.api, so the wrap lives in preload's pinGate().
//   api.inventory.adjust(data)  →  permPin(pin => api.inventory.adjust(data, pin))
// permPin tries pin=null first; a { code:'PIN_REQUIRED' } reply
// (perm=2 override) opens the global PinConfirmModal and retries with the PIN.
// Channels that already carried a PIN arg (billing void/return, inventory
// delete/zeroAll, expenses delete, recon apply/rollback) are untouched —
// those screens show their own PIN UI.
let installed = false
export function installPermPin() {
  if (installed) return
  installed = true
  window.api?.pinGate?.install?.(permPin)
}
