# Settings Screen Layout Audit + Redesign Plan

Status: **AUDIT ONLY — no code written.** Prepared 2026-09-30 on prince-bar branch.

---

## 0. Where the hidden toggle lives (answering first)

`AboutDialog` is opened from the **app menu bar → Help → About HotelBarDost** (`electron/main.js:203` sends `show-about-dialog` → `App.jsx` renders `AboutDialog`). Inside it, tapping the **version number 7× within 3s** opens the owner-PIN gate → `Purchase history mode` chip. Taps 1–6 show nothing. That's already shipped — not a missing button.

---

## 1. Current state audit — `src/screens/Settings.jsx` (489 lines)

One vertical scroll: **11 `Section` cards**, each with its own Save button. ~2.5–3 screens of scrolling on a 1366×768 display.

| # | Section (order in file) | Fields / content | Save keys |
|---|---|---|---|
| 1 | Restaurant Info | name, address, phone, email, GSTIN | 5 |
| 2 | GST & Tax Settings | food %, liquor %, currency symbol | 3 |
| 3 | Tax Profiles | profile list + CRUD modal, category→profile map | via `tax:*` IPC |
| 4 | Bill Settings | prefix, starting no., service charge %, license no. | 5 |
| 5 | UPI & eBill | upi_id, payee name | 2 |
| 6 | Printer Settings | printer, paper, copies, auto-print | 4 |
| 7 | Opening Hours | opening/closing time | 2 |
| 8 | Session & Security | autologin, timeout, PIN-on-resume, lock-idle | 4 |
| 9 | Excise & Licence | licence no./type, district, capacity, address | 5 |
| 10 | Menu Categories | list + add/edit/delete modals | via `menu:*` IPC |
| 11 | Database Management | link card → `/backup` | — |

**Structure**: `Section` = white card, `p-6`, bold title with bottom border. Sections are siblings in `flex-1 overflow-y-auto p-6 space-y-6`.

### Why it feels bad
- 11 equal-weight cards stacked — no hierarchy, no grouping; GST rates, tax profiles, and excise licence sit as three disconnected islands though all are "tax".
- Every card carries a duplicate Save button (11 Save buttons on one page).
- Long-tail sections (Opening Hours = 2 tiny inputs; Database = 1 link card) occupy full-width cards → lots of empty space → page reads longer than it is.
- No nav: finding e.g. "Printer" means scrolling through everything.

---

## 2. Missing-key audit — what DB/billing reads that Settings has no control for

Full `settings` key census (defaults in `database/db.js:1438-1473` + every `WHERE key='…'` read across `electron/` and `services/`):

| Key | Read at | Has UI? |
|---|---|---|
| restaurant_* (name/address/phone/email/gstin) | bills header, reports | ✅ §1 |
| food_gst_percent, liquor_gst_percent, currency_symbol | billing | ✅ §2 |
| bill_prefix, bill_starting_number, service_charge_*, license_number | billing | ✅ §4 |
| upi_id, upi_payee_name | bill QR | ✅ §5 |
| thermal_printer_name, thermal_paper_size, thermal_copies, thermal_auto_print | printing | ✅ §6 |
| **thermal_font_size** | `billing.js` ×3 (receipt font size, default `'medium'`) | ❌ **missing control** |
| **receipt_footer_text** | `billing.js` ×3 (printed footer line, default `''`) | ❌ **missing control** |
| opening_time, closing_time | shifts/ops | ✅ §7 |
| owner_autologin_enabled, session_timeout_hours, require_pin_on_resume, lock_screen_after_idle | auth | ✅ §8 |
| excise_licence_number/type, excise_district, excise_capacity, excise_address | excise reports | ✅ §9 |
| hide_non_tp | inventory/purchases/reports | ✅ hidden (About gesture — intentional, do NOT add back) |
| last_restaurant_name, last_restaurant_logo, setup_complete, app_version_last_run | internal/setup | internal — correctly no UI |
| activation_key, install_date, last_seen_date | licensing | managed by Activation screen/flow — correct not to show |

**Verdict**: nothing user-facing is missing except **`thermal_font_size`** and **`receipt_footer_text`** — both already wired into receipt printing, just never got inputs. Optional adds, not bugs.

Also present but elsewhere-managed (correctly): users/roles → Users screen; tables/floors → Tables screen; menu items → Menu Items screen; activation → Activation flow; language → `langStore`/TopBar toggle (not a settings key at all); backup → `/backup`.

---

## 3. Layout options considered

| Option | Verdict |
|---|---|
| A. Left sub-nav rail + grouped content pane (VS Code / Windows Settings style) | **Recommended** — cuts scroll to zero for nav, groups the 11 cards into 5 logical pages, keeps every control |
| B. Top tabs | Works but tabs don't scale; nav rail is the codebase-adjacent pattern already used for Reports grouping |
| C. Collapsible accordions, single page | Cheaper but still one endless page; solves density not navigation |
| D. Split into separate routes (/settings/tax etc.) | Overkill — sidebar route weight for what's really one screen |

**Pick: Option A.** Left rail `w-52` with grouped items; right pane renders only the active group's sections (cards unchanged). Same component, same save flow, same modals — pure re-grouping, zero logic risk.

## 4. Proposed grouping (Option A)

```
General          ▸ Restaurant Info (§1)
                 ▸ Opening Hours (§7)
Billing & Tax    ▸ Bill Settings (§4)
                 ▸ GST & Tax (§2)
                 ▸ Tax Profiles (§3)      ← subsumed under Billing, ends the tax-island problem
                 ▸ UPI & eBill (§5)
Hardware         ▸ Printer (§6) + thermal_font_size + receipt_footer_text (fills the two missing keys)
Menu             ▸ Menu Categories (§10)
Security         ▸ Session & Security (§8)
Compliance       ▸ Excise & Licence (§9)
Data             ▸ Database Management card (§11, unchanged link to /backup)
```

- First item (General) active by default.
- Rail item = icon + label; active = amber left accent. Group headers only in rail, not duplicated in pane.
- All 30 existing save keys + both modals + all IPC calls move verbatim into the group they belong to — **nothing removed, nothing re-wired**.
- New optional fields (`thermal_font_size` select small/medium/large, `receipt_footer_text` input) slot into Hardware — explicitly marked "optional add" so they can be deferred.

## 5. Implementation notes (when approved)

- Single-file change inside `Settings.jsx`: add `activeGroup` state, rail JSX, and wrap existing `Section` blocks in group conditionals. `Section`, `saveSection`, modals, `load()` all untouched.
- No IPC, preload, schema, or route changes.
- Keep `hide_non_tp` out — it stays behind the About gesture only.
- Verify: vite build + click-through each rail item, confirm each Save still writes (spot-check via `settings:getAll`).
