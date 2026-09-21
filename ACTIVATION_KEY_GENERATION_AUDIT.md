# ACTIVATION KEY GENERATION AUDIT

Date: 2026-09-21
Task: Generate a client activation key using the EXISTING HotelBarDost licensing implementation. No code, DB, or secret changes were made.

## Machine ID
```
47124983138B0E92
```

## Generation method (existing implementation)
- Algorithm: **HMAC-SHA256** of the uppercase Machine ID, keyed with the embedded app secret `APP_SECRET` (`electron/utils/machineId.js:4`).
- Digest truncated to the first **32 hex chars**, uppercased, formatted as 8 hyphen-separated groups of 4: `XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX`.
- Fully deterministic and offline — same Machine ID always yields the same key.

## Generator location
- `electron/utils/machineId.js` → `generateActivationKey(machineId)` (lines 27-39)

## Verification method
- `electron/utils/machineId.js` → `validateActivationKey(machineId, inputKey)` (lines 41-52)
- This is the exact function invoked by the production IPC handlers `license:activate` and `license:getStatus` in `electron/ipc/license.js` (lines 144, 269).
- Verification executed by loading the real module directly (`node -e "require('./electron/utils/machineId')..."`) — not a reimplementation.

## License type
- **Perpetual, machine-bound** activation (no expiry, no license-type parameter, no customer identifier in the key). Source: `electron/ipc/license.js` + `docs/product-docs/19-LICENSING-AND-ACTIVATION.md`.

## Expiry semantics
- None. Once `license:activate` stores a valid key (DB `settings.activation_key` + `HKCU\Software\SamindraPos\ActivationKey`), `license:getStatus` returns `activated` permanently for that machine.
- The 7-day trial (`TRIAL_DAYS = 7`, `license.js:8`) applies only until a valid key is entered.

## Verification result
- `validateActivationKey('47124983138B0E92', key)` → **PASS** (true)
- Also passes with dashes stripped and with lowercase input (validator normalizes both sides).

## ACTIVATION KEY
```
6D5D-8C67-DD24-96A3-6B81-103E-2539-D729
```
