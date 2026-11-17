import { usePinGateStore } from '../store/pinGateStore'

// Wrap an IPC call whose backend is permGate'd — pass a thunk taking the PIN:
//   const res = await permPin(pin => window.api.inventory.adjust(data, pin))
// First attempt runs with pin=null. If the server answers
// { code: 'PIN_REQUIRED' } (perm=2 override or always-PIN key), the global
// PIN modal opens and the same thunk retries with the entered PIN.
// Cancel resolves { success:false, cancelled:true }.
export async function permPin(call) {
  const res = await call(null)
  if (res?.code !== 'PIN_REQUIRED') return res
  return usePinGateStore.getState().request(call)
}
