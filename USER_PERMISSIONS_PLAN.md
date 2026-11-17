# Per-User Screen + Feature Permissions — Design Plan (NO CODE YET)

Goal: when an owner creates/edits a user they see a **checklist of every screen
and every major function**, pick what that user gets, and the app enforces it
end-to-end — sidebar, routes, IPC handlers, and in-screen buttons.

Roles stay as **starting presets** (Owner / Manager / Cashier / Waiter /
Kitchen / Bar). Permissions refine what a role can do per user. Owner keeps
everything, always.

---

## 1. What exists today (audited)

- **Routes**: `RoleGuard` in `App.jsx` — 23 guarded routes, 5 named roles.
- **Sidebar**: `NAV_ITEMS[].roles` in `Sidebar.jsx` — same role list + 2
  settings gates (`screen_ntp_stock`, `hide_non_tp`) + `sidebar_hidden/order`.
- **IPC**: `operations.js` OPS map — ~150 channels with role sets
  (STAFF/WSTAFF/OMC/OM/OWNER). **Only enforced where a handler calls
  `deniedFor()`** (menu, users, expenses, tax, maintenance, billing
  void/return) or field-gates via `actorHasRole` (price, MRP, settings keys)
  or `requireOwnerPin` (cancel/void bill, delete item, zero stock,
  table delete/forceReset, expense delete, resetData). LAN dispatcher
  (`lan/policy.js`) enforces the OPS map roles for remote calls.
- **Everything else** is UI-visibility only: a cashier could invoke
  `inventory:adjust` from devtools — handlers don't re-check locally.
  Per-user permissions MUST close this: enforcement moves into the handler
  layer for all gated channels.

## 2. Data model (minimal, migration-safe)

```sql
ALTER TABLE users ADD COLUMN permissions TEXT;   -- JSON, NULL = role preset
```

`permissions` JSON shape:

```json
{ "preset": "manager", "overrides": { "screen.backup": true, "bill.void": false } }
```

- `preset` — which role template the matrix starts from (usually = users.role).
- `overrides` — only the deltas the owner flipped. Keeps rows tiny and lets
  future preset changes flow through untouched keys.
- **Effective permission** = preset[key] unless overrides has the key.
- Owner role: hardcoded full access — never locked out, never shows toggles.

### Permission key catalog (shared module)

`electron/utils/permKeys.js` — single source of truth, exposed to renderer via
`users:getPermissionCatalog` IPC (owner-only). Each entry:

```js
{ key: 'pos.price_override', label: 'Override item price',
  group: 'pos', dangerous: true, presets: { owner:1, manager:0, cashier:0 } }
```

Screen keys `screen.<route>` + feature keys `<area>.<action>`. Dangerous keys
render with a warning tint in the UI.

## 3. The checklist — screens × features (what the owner toggles)

### Operations
| Key | Screen / function |
|---|---|
| `screen.dashboard` | Dashboard |
| `screen.tables` | Tables grid + quick bill entry |
| `tables.admin` | Add/edit/merge/rename floor/set waiter (delete+forceReset stay PIN) |
| `screen.pos` | POS screen (billing workspace) |
| `pos.kot_bot` | Send KOT / BOT tickets |
| `pos.hold_transfer` | Hold/unhold, transfer, move lines |
| `pos.discount` | Bill discount |
| `pos.price_override` | Type a custom rate (dangerous) |
| `pos.pay` | Take payment — cash/UPI/card/split |
| `pos.khata` | Bill to khata / collect khata |
| `pos.cancel_order` | Cancel an unpaid order |
| `pos.shift` | Open/close shift, drawer settlement |
| `pos.custom_line` | Add unpriced custom line |
| `screen.tasks` | Waiter tasks — assign + manage |
| `screen.service` | Service Board (Kitchen/Bar/History) |
| `service.status` | Mark ticket preparing/done, reprint |
| `service.view_bill` | Open bill details from history |
| `screen.expenses` | Expenses register |
| `expenses.edit` | Edit/mark-paid/void (delete stays owner-PIN) |
| `screen.khata` | Khata ledger |

### Menu
| `screen.menu` | Menu Items |
| `menu.edit` | Add/edit item non-price fields, availability, categories |
| `menu.price` | Set price / tiers / MRP (dangerous) |
| `menu.delete` | Delete item (dangerous) |
| `menu.import` | Menu CSV import (dangerous — bulk prices) |
| `menu.relink` | Change peg pour-source bottle |
| `screen.recipes` | Item Recipes — view |
| `recipes.edit` | Create/edit/delete recipes, exempt toggle |

### Inventory
| `screen.bar_stock` | Bar Stock |
| `stock.edit` | Add SKU, edit non-price fields, pars |
| `stock.adjust` | Stock in/out adjustments |
| `stock.set` | Set exact stock (setStock/bulk) — count correction |
| `stock.issue` | Issue to counter / return to store / par-fill |
| `stock.pool` | TP-first/NTP-first sell order |
| `stock.zero` | Zero all stock (dangerous — keeps owner PIN) |
| `stock.delete` | Delete SKU (owner PIN) |
| `screen.ntp` | NTP Stock screen (all its ops incl. add/set/out) |
| `screen.tp` | TP Stock screen (all its ops incl. add/set/out) |
| `screen.daily_register` | Daily Bar Register view |
| `register.count` | Enter physical counts + apply corrections (FIX) |
| `register.stock_ops` | Quick receive / record out / missed sale |
| `register.close` | Verify / close day |
| `register.reopen` | Reopen closed day (dangerous) |
| `register.catalog` | Configure register catalogue |
| `screen.kitchen_stock` | Kitchen Stock + its ops |
| `screen.purchases` | Purchases entry (drafts, suppliers) |
| `screen.purchase_history` | Purchase History view |
| `purchases.confirm` | Confirm draft → posts stock |
| `purchases.pay` | Record payment / mark paid |
| `purchases.edit_tp` | Edit TP numbers, cancel bills |
| `screen.import` | Import screen (RM/recipes/TP/opening stock) |

### Finance
| `screen.reports` | Reports hub — all panels |
| `reports.financial` | Inventory value, margins, rate changes panels |
| `screen.excise` | Excise Register (all books + exports) |
| `billing.method_edit` | Change paid bill's payment method (dangerous) |

### Admin
| `screen.users` | Users screen (view) |
| `users.admin` | Add/edit/deactivate/reset credentials, edit permissions |
| `screen.settings` | Settings screen |
| `settings.sensitive` | UPI / identity / excise keys (extra gate inside) |
| `screen.backup` | Backup screen |
| `backup.create` | Create backup |
| `backup.export` | Export DB file (dangerous — data leaves machine) |
| `backup.restore` | Restore backup (dangerous — replaces all data) |
| `screen.diagnostics` | Diagnostics |

### Cross-cutting (not bound to one screen)
| `bill.void` | Void / unvoid bill (owner PIN today — perm adds the right to attempt) |
| `bill.return` | Sales return |
| `order.cancel_billed` | Cancel billed order |
| `view.non_tp` | See NTP pool data when `hide_non_tp` on |
| `view.alt_ledger` | Alt-ledger visibility |
| `device.manage` | LAN device revoke/approve |
| `data.reset` | Admin data reset (PIN stays) |

≈ **55 keys** covering every screen + major function.

## 4. Preset defaults (starting matrix)

| Area | Manager | Cashier | Waiter | Kitchen/Bar |
|---|---|---|---|---|
| Dashboard, Tables, POS all-ops, Service, Expenses, Khata, Reports, Shifts | ✓ | ✓ (no tasks/admin) | tables+order only | service only |
| Menu edit (non-price), Recipes edit, Stock ops, Purchases, Register count/close, Excise, Imports, Transfers | ✓ | – | – | – |
| Prices, deletes, void/return, payment-method edit, backup, settings, users, reopen day, sensitive settings | – (owner/PIN) | – | – | – |

## 5. Enforcement — four layers, same key

1. **Sidebar** — `NAV_ITEMS[]` gains `perm` key; filtered against effective perms.
2. **Routes** — `RoleGuard` → `PermGuard(permKey, rolesFallback)`; keeps old
   role list as fallback so un-keyed users behave exactly as today.
3. **IPC** — ops map entries get `perm`; `deniedFor()` resolves actor's
   effective perms server-side (users row re-read per call — cheap, always
   fresh). **Add `deniedFor` to every gated write channel** — closes the
   local-enforcement gap found in audit (inventory/purchases/tables handlers
   don't check today).
4. **In-screen buttons** — components read `user.permissions` via authStore
   selector `can('menu.price')` → hide/disable.
5. **PIN layer stays** — destructive ops keep `requireOwnerPin`; a granted
   user still needs the owner PIN (owner can always authorize anyone present).
   Optional later: "granted = no PIN needed" flag per key.

### Session flow
- Login/session stores `user.permissions` (resolved effective set) in
  authStore → UI reacts instantly.
- Server never trusts it — every gated channel re-resolves from DB.
- Changes apply **next PIN/login** on that PC (banner hint in UI).

### Mobile / LAN
- `lan/policy.js` `deniedRole` → perm-aware check using the device session's
  user. Waiter PWA: `waiter:*` perms layered on existing table scoping.

## 6. Owner UI/UX (Users screen — the create/edit flow)

- **Users list** gains an "Access" action (shield icon) per non-owner user.
- **Access drawer** (right side, ~480px, doesn't fight the table):
  - Header: user name + **preset picker** (`Owner view / Manager / Cashier /
    Waiter / Custom`) — picking a preset resets overrides.
  - **Search** box filters rows live.
  - Groups mirror the sidebar (Operations / Menu / Inventory / Finance /
    Admin / Cross-cutting) — collapsible, each with a group-select-all.
  - Row = checkbox + label + info tooltip + ⚠ badge on dangerous keys.
  - Screen rows bold; feature rows indented one level — flipping a screen off
    greys (not unchecks) its children.
  - Footer: `X custom changes vs {preset}` + Reset + **Save** (sticky).
- **Create user** → same drawer opens right after save so access is set in
  one flow ("create → assign access" uninterrupted).
- Dangerous keys show an inline amber note *"still needs owner PIN at use"*
  where PIN applies — owner understands the two layers.
- Read-only "effective view" for owner row (everything on, no toggles).

## 7. Migration & compat

- v105: `users.permissions` column, NULL everywhere → identical behavior.
- `deniedFor` falls back to OPS `roles` when a channel has no `perm` yet —
  incremental key coverage, no flag-day.
- Users screen works before any perms are saved (preset = role).
- `users:update` permission-write field owner-gated server-side — a manager
  with `users.admin` can manage staff but **never edit permissions or create
  owners** (role=owner blocked unless actor is owner — same as today).

## 8. Delivery slices (each independently shippable)

1. **Slice A — catalog + plumbing**: permKeys, migration, effective-perm
   resolver, `users:getPermissionCatalog/setPermissions`, deniedFor perm path.
2. **Slice B — UI**: authStore perms, PermGuard, sidebar filter, Users access
   drawer, button-level `can()` hiding.
3. **Slice C — coverage**: ops map `perm` keys on all ~150 channels +
   `deniedFor` on the unguarded write handlers + field-gate conversion.
4. **Slice D — LAN/waiter parity + tests**.

Suggested rollout: A+B behind the scenes (perms default = role, invisible),
C per-area with tests, D last.

## 9. Open decisions for you

- **PIN on granted dangerous keys?** Keep owner PIN always (recommended —
  matches what staff already knows) or granted = no PIN.
- **Manager default** for `billing.method_edit` (paid-bill payment-method
  correction) — keep enabled or move to owner-PIN'd?
- **`stock.set`/`setStockBulk`** for manager — allowed (count corrections) or
  owner-PIN'd like `zeroAll`?
- **Backup scope for manager** — create+list only, or also export file?
- **Waiter granular** — per-waiter tables are already scoped; do you want
  per-waiter *feature* toggles too (e.g. can/can't cancel order line)?
