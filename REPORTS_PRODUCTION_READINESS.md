# Reports — Production Readiness Record

Scope: make the Reports hub + panels honest, permission-aware, and safe for
production use. Implemented across Phases 0–3; verification at the bottom.

## Phase 0 — permission-gate import repairs

The field-level perm gates added earlier call `actorPerm()` but three IPC
files never imported it — every gated call threw `ReferenceError` inside the
try/catch and returned `{success:false}` for ALL users including owner.

- `electron/ipc/settings.js` — `actorPerm` restored (fixes `settings:setMany`
  silently failing on every bulk save).
- `electron/ipc/menu.js` — `actorPerm` restored (fixes `menu:updateItem`
  price edits dying for everyone).
- `electron/ipc/inventory.js` — `actorPerm` restored (fixes `inventory:update`
  MRP/commission edits dying for everyone).

## Phase 1 — honest states + access hygiene

### Error propagation
- `panels.jsx → useReport` — a `{success:false}` response is no longer
  collapsed to a boolean; the full envelope (`code`, `error`) is carried
  into the error state.
- `ReportShell.jsx` — `FORBIDDEN`/`NOT_AUTHENTICATED` renders "No access to
  this report / ask the owner to grant it from Users → Access"; other
  failures show "Failed to load report" plus the backend message.
- `electron/ipc/reports.js` — all 15 handler catch blocks now return
  `{success:false, code:'REPORT_ERROR', error:e.message}` instead of fake
  empties (`[]`, `''`, `null`, zero-filled dashboards). SQL failures can no
  longer masquerade as "no data."
- `EodPanel.jsx` — treats a deny/error envelope as its error state instead
  of storing a broken shape.
- `Dashboard.jsx`, `Reports.jsx` glance, `CategorySalesPanel` verified —
  they already degrade safely on envelopes (`Array.isArray` guards,
  `d?.field` optional access).

### Permission-aware tiles
- `Reports.jsx` — every gated report tile carries a `perm: [...]` key map
  matching the IPC channel's actual policy (`reports.financial`, `pos.khata`,
  `pos.shift`, `screen.expenses`, `transfers.manage`,
  `screen.purchases|purchase_history|suppliers`). `tileAllowed()` filters
  tiles via `useAuthStore.can()`; `keyAllowed()` also guards deep-link/panel
  opens so `?report=x` can't bypass the gate.

### Truncation markers
- Item-wise Sales (cap 200) and Stock Movement (cap 500) show an amber
  "Showing first N" banner when the cap is hit — the report no longer
  silently presents a partial list as complete.

## Phase 2 — VAT panel integrity + UX

- **Rate chips = single editor.** `rateOverrides` now stores raw typed
  strings; `''`/out-of-range falls back to the Schedule-D default instead of
  snapping the box back mid-edit. The duplicate card-badge rate editor was
  removed (card shows effective rate + `*` when overridden).
- **`groups` memo** depends on `filtered` — rate chips and class cards match
  the visible/search-filtered rows.
- **Billed column restored** — 12 columns aligned across HEAD, table body,
  footer, and export rows.
- **`+MRP` / MRP editing** — dedicated MRP cell editor saves through
  `inventory.update` (perm-gated `menu.price`); the `No MRP` badge routes
  there instead of the sale-price editor. The redundant in-editor `+MRP`
  button was removed. `commitMrp` is the single persistence path.
- **Over-MRP flag** — compares billed unit vs `mrp + VAT_PERMITTED_MARKUP`
  (fixed ₹10 for IMFL/Country), not the user's typed report add-on — the
  threshold can't drift when the report add-on is edited.
- **Pour pro-rata pricing** — `pourEst` opt-in checkbox (default OFF):
  pours at pro-rata bottle MRP is an operational estimate, billed price is
  the default basis. Doc meta records "Pours — Pro-rata MRP (estimate)"
  when enabled.
- **Reports.jsx tile description** updated to describe actual behavior
  (billed / MRP / MRP+ / Billed+ bases, editable rates).

## Phase 3 — fetch scoping

- `electron/ipc/purchases.js → purchases:getAll` — optional
  `(startDate, endDate)` args filter on `COALESCE(invoice_date, created_at)`;
  zero args = previous full-list behavior (Purchases/Suppliers/Purchase
  History screens unaffected).
- `electron/preload.js` — `purchases.getAll` now forwards `(startDate,
  endDate)`; it previously invoked the channel with zero args and silently
  dropped the panel's range. Caught in final verification.
- The three purchase panels (Purchase Register, Supplier-wise, Direct
  Purchases) already rendered `DateRangeBar` but passed nothing — now they
  pass `range.start/range.end` and refetch on change.
- `purchases:getAll` already honors `hide_non_tp` (exempt rows filtered) —
  confirmed, no change needed.

## Verification

| Check | Result |
| --- | --- |
| `node --check` settings/menu/inventory | pass |
| `npx vitest run tests/report-perms.test.js` | **6/6 pass** |
| `npx vitest run` (full suite) | 612 pass, 2 fail — pre-existing `phase3.commercial-domain` fixture gap (`counter_par` column predates test fixture; billing/consumption paths untouched by this diff) |
| `npm run build` (Vite) | `✓ built in ~21–41s` (electron-builder packaging step separately fails with `ERR_ELECTRON_BUILDER_CANNOT_EXECUTE` — environment quirk, not a compile failure) |

### New test — `tests/report-perms.test.js`

Regression cover for the actorPerm import loss and the field gates:
owner writes sensitive settings, cashier gets them skipped (rest written),
cashier denied `reports:liquorMargin`/`vat`/`tpSales` with FORBIDDEN,
cashier denied menu price + inventory MRP edits, owner allowed all.

## Known limitations / not done

- **No manual role walkthrough** — opening all 35 tiles as owner / manager /
  cashier with real data was not performed; tile-perm mapping is by code
  inspection + the preload/policy table.
- **`reports:exportCSV`** — legacy channel, unused by current panels;
  error-envelope now consistent but the route remains untested.
- **Duplicate tiles** (`shift`, `eod`, `discount`, `ratechanges` appear in
  two groups each) left as-is — deliberate cross-listing, not a bug.
- **EodPanel shift stats** for cashiers without `pos.shift` show the EOD
  data but skip the shift-card stats (swallowed deny) — acceptable, flagged.
