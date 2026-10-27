# 15-DAY CYCLE RESET + BACKUP DELIVERY — AUDIT & PLAN

**Status:** plan only — no code. Client requirement: every 15 days the app
backs up everything, stores/sends the backup, then resets chosen data; app
shows only the fresh period. Plus "prices shown as MRP only" (needs
clarification — see §6).

**Confirmed with owner (2026-10-27):** the client DECIDES the cycle — period
is configurable (not hard-coded 15d), and the owner scope checklist IS the
keep/wipe control: checked = wiped each cycle, unchecked = kept. Backups
rotate (keep last ~8 cycle files, oldest auto-pruned).

---

## 1. What already exists (verified — do NOT rebuild)

| Piece | Location | State |
|---|---|---|
| Scoped reset, owner-PIN gated, **mandatory backup before any delete**, single transaction | `electron/ipc/maintenance.js` — `admin:resetPreview`, `admin:resetData` | Built |
| Scope catalog (bills, orders, customers, expenses, shifts, staff, layout) + restart-numbering sub-option | `maintenance.js` `SCOPES`/`SCOPE_ORDER` | Built |
| Full-DB backup create/list/delete/export/restore | `electron/ipc/backup.js` | Built |
| PIN verify + throttle (5 attempts / 30s) | `electron/utils/pinGuard.js`, `pinCrypto.js`, reused by `verifyOwnerPin` | Built |
| Cloud agent → Supabase RPC transport (can carry metadata + small payloads today) | `electron/cloud/*` | Built |
| `menu_item_prices` tier `'mrp'` + `inventory_items.mrp` (two-way synced) | `electron/ipc/menu.js`, `schema.js` | Built |
| `settings:setNonTpHidden` PIN-gated setter pattern (model for owner-only settings) | `electron/ipc/settings.js` | Built |

**Non-existent today:** any scheduler, any "cycle" concept, any file-upload
path over the cloud channel (`agent_push` carries JSON messages only), any
MRP-display mode.

## 2. The excise boundary (hard constraint — same as previous audit)

`ExciseReportService` replays `stock_movements` → `purchase_items` →
`purchases.excise_exempt`. Deleting purchases/stock rewrites statutory
history. **These stay on the never-offer list** regardless of client ask:
`inventory_items`, `stock_movements`, `purchases`, `purchase_items`,
`suppliers`, `menu_*`, `categories`, `recipes`, `tax_*`, `settings`,
`scm_code_map`, `users WHERE role='owner'`, `schema_version`.

If the client insists on excise/TP/non-TP history clearing, offer it only as
a separate red-flag scope `history:deep` (deletes `stock_movements`,
`purchases`, `purchase_items`, `suppliers`) — and understand this destroys
the excise register AND zeroes physical stock truth. Recommend the client
get this in writing; see open questions.

## 3. Feature design

### 3.1 Settings keys (new, owner-write-only via PIN-gated setter)

```
cycle_enabled        'true'|'false'      master switch
cycle_period_days    '15'                editable (7/15/30)
cycle_last_reset_at  ISO datetime        set by system, not UI
cycle_scopes         JSON array          owner's picked scopes (persisted)
cycle_backup_dest    'local'|'portal'|'both'
price_display_mode   'menu'|'mrp'        the MRP requirement — §6
```

Keys go in `PROTECTED_KEYS`/`OWNER_WRITE_KEYS` pattern — same as
`hide_non_tp`: writeable only through a dedicated PIN-gated IPC
(`settings:setCycleConfig`), never via `settings:set`.

### 3.2 Scheduler

- Main-process `setInterval` (hourly) + check on app start: if
  `cycle_enabled && now - cycle_last_reset_at >= period` → surface a
  **cycle-due state**, never auto-run silently.
- Cycle-due UX: a non-dismissable-ish banner on Dashboard + badge on
  `/backup` — "15-day cycle due — backup will run, then selected data
  resets" → owner enters PIN → sequence runs → toast + audit row.
- Grace: if owner ignores N days, escalate (POS stays usable; client asked
  for "reset on schedule" — recommend NOT hard-locking POS without client
  sign-off; open question §7.1).
- Host-only: skip on `lan.isClient` machines (same rule as portal pairing).

### 3.3 Cycle sequence (one click → ordered, atomic where possible)

1. **Flush + backup** — reuse `flushDbNow` + copy to `backups/` (existing
   `admin:resetData` pattern) → `cycle-YYYY-MM-DD.db`.
2. **Deliver** per `cycle_backup_dest`:
   - `local` — done (file already in `backups/`; owner can
     `backup:exportToFolder` to USB).
   - `portal` — §4 (needs one new piece).
3. **Reset** — call the existing `admin:resetData` internals with persisted
   `cycle_scopes` + `restartNumbering` (bill numbers restart each cycle —
   recommended default **on**; confirm with client).
4. **Record** — `cycle_last_reset_at = now`; `audit_log` row with deleted
   counts + backup filename; toast summary.

### 3.4 Owner scope-picker UI

New section on `/backup` (Reset Center exists there conceptually —
`/backup` already houses Database Management, owner-only):

- **"15-day cycle" card**: enable toggle, period select, scope checkboxes
  (the existing 7 scopes + optional red `history:deep`), last-reset date,
  "Run now" (PIN) button.
- Persisted `cycle_scopes` so the scheduled run uses the owner's picks —
  "what they want to keep / erase" = this checklist.

## 4. Backup delivery to portal/client — options

| Option | Mechanism | Build cost | Notes |
|---|---|---|---|
| **A. Local folder only** (launch) | existing `backups/` dir + cap (keep last ~8 = 4 months) | zero extra | USB export already exists. Recommended for v1. |
| **B. Portal upload via website API route** | new `POST /api/agent/backup-upload` on the website — validates installation token via RPC, streams binary to Supabase Storage bucket `backups/<installation_id>/cycle-*.db`; portal lists/downloads for the business | website: 1 route + storage bucket + list UI; POS: `agent.js` upload helper after cycle backup | Clean fit with the live transport model — token-auth'd POST, no new auth surface. ~10–50MB files fine over PostgREST-independent upload. |
| **C. RPC into `bytea`/`bytea` chunks** | base64 chunks via `agent_push` | small | ~33% overhead, DB bloat, no file semantics — reject |
| **D. Signed Storage upload URL** | portal mints, POS PUTs | medium | Needs service-key route anyway → same as B |

**Recommendation:** A at launch; B when the portal ships (it's a §B4-tier
addition to the website plan — flag it to the website session: add
`backup-upload` route + `backups` bucket + "Cycle backups" list page to the
settings area). C/D rejected/optional.

## 5. What the app shows after reset

Current-period data only by construction — bills/orders/khata counts go to
zero; dashboard tiles (`todaySales`, `khataPending`, `weeklyRevenue`,
`topItems`) empty automatically because they read the wiped tables. No
special "cycle view" needed. Optional: a small "Period started {date}"
label on Dashboard if client wants the boundary visible.

## 6. The MRP requirement — two readings, pick one

Client said prices "shall be shown as MRP only":

- **Reading A — MRP IS the selling price:** billing charges `menu_item_prices
  .tier='mrp'` for SKU-linked items instead of `menu_items.price`.
  `price_display_mode='mrp'` flips the cart default price source. Items
  without an mrp tier/pegs fall back to menu price (flag to client: pegs
  have no bottle MRP by design).
- **Reading B — MRP is just displayed, staff still charge menu price:**
  label-only change on POS/bill print — cheaper, but then nothing actually
  changes operationally; likely not what they mean.

`menu:getAllTiers` + rateFlags already treat `mrp` as a legitimate on-list
price (no `price_overridden` flag) — Reading A is a small, clean change at
price-resolution time, not a schema change.

## 7. Safety & legal

- Backup is mandatory before every reset — already enforced in
  `admin:resetData`; the cycle path reuses it, never bypasses.
- `history:deep` scope (if client demands excise wipe): double-confirm +
  explicit "destroys excise register + stock truth" warning + recommend
  written client sign-off. Default off, visually red.
- Cycle boundary warnings: open orders / unpaid bills / open shift at
  reset time — `admin:resetPreview` already computes `warnings` — surface
  them in the confirm dialog.
- Retention: cap `backups/` to last ~8 cycle files (~4 months) — oldest
  auto-pruned post-success.

## 8. Build order (when approved)

1. Settings keys + `settings:setCycleConfig` PIN-gated IPC + protect keys.
2. `/backup` cycle card: toggle, period, scope picker, run-now, last-run.
3. Scheduler in `main.js` (host-only, hourly + on-start check) + due banner.
4. Cycle runner: reuse `backup` + `admin:resetData` internals; audit row.
5. `price_display_mode='mrp'` — one branch in cart price resolution + tier
   fallback (Reading A only; Reading B is a label change).
6. Portal backup upload — website route + bucket + agent uploader (with
   portal build, not before).
7. Verifier script: seed DB → run cycle → assert backup exists, scopes
   wiped, never-touch tables intact, `cycle_last_reset_at` stamped.

## 9. Open questions for client (before any build)

1. **Auto vs confirm:** silent auto-reset, or owner-confirm-required? If
   unconfirmed, does POS keep working (recommend) or lock (dangerous)?
2. **Excise/TP/non-TP history:** really wipe? That's purchases + stock
   movements + excise register — statutory records. Offer only as flagged
   `history:deep`, or exclude (recommend exclude; backup file holds the
   history anyway)?
3. **MRP:** selling price = MRP (A) or just displayed (B)? Pegs have no MRP —
   what price for pegs under mode A (recommend: pegs keep menu price)?
4. **Bill numbering restart each cycle?** (recommend yes — clean periods)
5. **Backup destination:** local folder + USB (launch), portal download
   (when portal ships), or something else (email/WhatsApp a zip — bigger
   build, say so)?
6. **Khata dues at cycle end** — unpaid khata resets to zero; client
   accepts money-owed records vanish locally (survive only in the backup)?
