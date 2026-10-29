# WINE SHOP MODE — MASTER END-TO-END AUDIT
**Date:** 2026-10-29 · **Branch context:** sarovar line · **Status:** AUDIT ONLY — no code written
**Scope:** Can HotelBarDost ship as a **wine-shop-only (retail liquor vend)** product — restaurant screens gone — **without touching the backend** (no new IPC, no services, no schema)? Verdict first, then evidence.

---

## 0. VERDICT

**YES — a wine-shop deployment is achievable as a renderer-only "shop mode".** The billing engine, sealed-bottle stock consumption, TP purchase flow, excise registers, day-close and UPI already work end-to-end for a vend licence. Nothing in the kept path depends on tables, KOT/BOT, recipes, or waiters.

**Zero backend changes required.** One settings flag (`shop_mode`, or config in `client.json` per the MULTI_CLIENT_PLAN) can gate everything in the React layer. The only true gaps are **compliance/reporting gaps** (FLR-5 permit-holder register, FLR-3 format label, licence-type labels in Settings) and **UX cosmetics** (entry point, "Takeaway" wording) — none block operation.

---

## 1. WHAT A WINE SHOP ACTUALLY IS (Maharashtra excise)

Retail vend = **sealed bottles, off-consumption only, sale for cash.** Relevant licence forms under Bombay Foreign Liquor Rules 1953 / Maharashtra Country Liquor Rules 1973:

| Licence | What it covers | Relevance |
|---|---|---|
| **FL-II** | Vendor's licence — sale of foreign liquor (IMFL) in sealed bottles for off-consumption. The classic "wine shop / liquor shop". New grants banned; existing licences transfer/shift. | Primary target |
| **CL-III** | Retail sale of country liquor. | Same product flow (different catalog) |
| **FL/BR-II** | Vendor's licence for **beer or wine or both** in sealed bottles, off-consumption ("beer shoppe / wine shoppe"). Fee = 40% of FL-III fee for the area. Commonly attached to an FL-III/CL-III holder. | Beer/wine-only variant — same screen set |
| **FL/W-II** | Wine retail on manufactory premises. | Rare; same app works |

**Statutory register duty (Maharashtra FL (Sale on Cash, Register of Sales etc.) Rules 1969):**
- **FLR-3** — daily sales register (vendor licence) — *app covers via FL-3A daily register; form-label parity to confirm*
- **FLR-3A** — additional **brand-wise daily stock register** — ✅ **already implemented** (`ExciseReportService` → daily tab, whole-bottle rule, chatai fortnight)
- **FLR-4** — monthly return to Superintendent by the 7th — ✅ **already implemented** (FLR-4 mode + PDF export)
- **FLR-5** — register of **permit holders** (buyer name/address/permit no.) — ⚠️ **NOT implemented** (gap — see §4)
- **FLR-1/FLR-2** — trade & import licence (wholesale) — not needed unless client is also a wholesaler
- **FL-X-C** — consumer possession/transport permit; buyers technically need it; shops rarely enforce — business-process note
- **Age rule:** 21+ beer, 25+ other liquor in Maharashtra — cashier responsibility, no app gate today
- **Dry days** — already on the plan list (`DRY_DAY_SALES_PLAN.md`)
- **"Sale on Cash"** — the 1969 rules title says it: vend-licence sales are meant to be cash sales. Khata/credit on liquor is a **compliance-sensitive feature** in a shop context (see §4).

**Competitor baseline** (BottleShop.in, LiKAR, KamitiPOS, praveenpatel wine-shop ERP): sub-second counter billing, barcode scan, **MRP enforcement**, bottle+case stock, depot/wholesaler purchase vs TP/permit, daily closing + cash reconciliation, excise registers in state format, role-based access, cash card UPI split, offline-first, Tally/WhatsApp export. **Our app already matches ~85% of this list** — the deltas are in §4.

---

## 2. SCREEN-BY-SCREEN AUDIT (all 28 routes/screens)

### KEEP — works today for a wine shop, no changes

| Screen / route | Role in shop mode | Verified |
|---|---|---|
| `PosScreen` `/pos/quick/takeaway` | **Counter billing.** Quick bills are table-less orders (`orders.order_type`, `table_id IS NULL`); bill → pay directly, **no Send step required** — stock consumes at bill via `StockConsumptionService.consumeForBillItem` → `consumeFromCounter` (sealed bottle, `peg_size_ml NULL` → whole units). Barcode listener, price-override, split UPI, khata, hold — all functional. | ✅ `orders.js:84–90,645`, `StockConsumptionService._consumeViaCounter` |
| `MenuItems` `/menu` | Sellable catalog / price list (sizes, prices, MRP tiers, barcodes). Still needed — it IS the product list. | ✅ |
| `BarStock` `/bar-stock` | Becomes **Shop Stock**: godown→shelf = store→counter issue path; TP/NTP pool tracking; opening stock; zero-stock; case-size support. Pure liquor — exactly the shop inventory. | ✅ `StockService.issueToCounter` |
| `Purchases` `/purchases` + `PurchaseHistory` | Buying from wholesalers/depots **against TP (transport pass)** — TP import, SCM code auto-capture, duplicate-TP warning, supplier SCM codes. The single most excise-critical module; already strongest in app. | ✅ `tpCommit.js`, `tpPreview.js` |
| `ExciseRegister` `/excise` | FL-3A daily · chatai · month-wise · litre-wise · **FLR-4** — covers the vend licence's statutory register duty. Licence no./district/address already printable in headers via settings. | ✅ `ExciseRegister.jsx:64–462` |
| `Reports` `/reports` + `EodPanel` | Sales, payment split, hourly, top items, **Day & Cash settle** — day-close is a wine shop's core ritual. Works. | ✅ |
| `Expenses` `/expenses` | Money-out register, staff, templates. Relevant. | ✅ |
| `Khata` `/khata` | Credit ledger — keep in build, but see §4 compliance note (cash-sale rule). | ⚠️ keep, flag |
| `Dashboard` `/dashboard` | Owner overview. Fine as-is. | ✅ |
| `Users` `/users` | owner/manager/cashier suffice; kitchen/bar/waiter roles simply go unused. | ✅ |
| `Settings` `/settings` | Identity, printers, UPI (incl. dual-UPI wholesale), **excise licence fields already exist** (`excise_licence_number/type/district/address`). Needs label additions only — §4. | ⚠️ keep, small UI fix |
| `Backup`, `Import`, `Diagnostics`, `Documentation`, `ContactSupport`, `Activation`, `Login`, `PinScreen` | Platform plumbing — all keep. | ✅ |

### HIDE in shop mode — present but meaningless for a vend counter

| Screen / element | Why hidden |
|---|---|
| `TablesScreen` `/tables` + `/pos/table/:tableId` | No dine-in. **Caveat:** the quick-bill cards currently live inside TablesScreen — hiding it removes the billing entry point (see §4, Gap G1). |
| `ServiceBoard` `/kitchen`, `/bar`, `/history` | KOT/BOT station boards — nothing is "sent" in a shop. |
| `KitchenStock` `/kitchen-stock` | No food/raw-material stock. |
| `Recipes` `/recipes` | No production/BOM. |
| `TablesPOS.jsx` | Already dead/unrouted — just don't ship. |
| Waiter role, mobile PWA (`public/mobile/`), LAN waiter flows | Waiter-only surfaces. (LAN multi-**counter** can stay for 2-till shops.) |
| KOT/BOT printer settings | `kot_print_enabled`, `bar_print_enabled` exist — set `'false'`; stations never print. |
| `customerGroups`/wholesale-buyer UI | Keep if shop sells to permit-holding bars/hotels; hide if pure retail. |

### NO-TOUCH backend (confirmed by code inspection)

- `electron/ipc/*` — all 31 modules stay; unused ones (kot, bar, tables, recipes, transfers) just never receive traffic.
- `services/commercial/StockConsumptionService.js` — liquor bill items consume **counter** stock whole-unit when `peg_size_ml` is NULL — sealed-bottle semantics already correct.
- `orders.js` — `order_type` whitelist already supports table-less `takeaway`; `getActiveQuickBill` hydrates it.
- Schema/`runMigrations` — nothing needed; gating is a `settings` row (INSERT OR IGNORE pattern is how every flag already ships).

---

## 3. THE ONE REAL ARCHITECTURE QUESTION — billing entry point

A wine shop has **no tables screen**. Today billing starts: `/tables` → tap "Takeaway" quick card → `/pos/quick/takeaway`. In shop mode the landing must become the counter itself.

**Viable without backend change (pick at build time):**
- **Option A (thin launcher):** keep a stripped tables screen that renders *only* the quick-bill cards ("Counter Sale" + optionally "Delivery/Credit"), hiding the table grid, floor management, merge/shift context menus. ~Presentation-only.
- **Option B (direct landing):** `RoleLanding` → `/pos/quick/takeaway` when shop mode is on; cashier never sees a table concept. PosScreen already tolerates this context end-to-end.
- **Cosmetic rename:** show `takeaway` as "COUNTER / WALK-IN" in UI only — `order_type` value stays `takeaway` (no schema/IPC touch). Customer-name field already on quick bills → maps to buyer name for FLR-5 if built later.

---

## 4. GAPS vs licence + competitors (ranked)

| # | Gap | Severity | Backend needed? |
|---|---|---|---|
| **G1** | **Counter-billing entry point** — no table-less landing (§3) | High for UX, trivial effort | ❌ renderer only |
| **G2** | **Licence-type labels wrong/missing** — `Settings.jsx:634–637` lists `FL-BR-II (Bar Only)` and `CL-III (Club)`; actual meanings are *beer/wine shoppe* and *country-liquor retail*; **FL-II, FL/BR-II, CL-III-retail options missing**. Header prints whatever string is set, so it works — just mislabeled | Low | ❌ UI string list |
| **G3** | **FLR-5 permit-holder register** — vendors must log buyer name/address/permit no. Customer `permit_holder`/`permit_number` fields already exist in bill flow — a register export is a report addition, not schema | Medium (strict compliance) | ❌ report reads existing cols |
| **G4** | **FLR-3 daily sales register format** — app emits FLR-3A (stock-register) daily; a pure "sales-only register" view is a filter of existing data | Low-Medium | ❌ report view |
| **G5** | **"Sale on cash" vs Khata** — Rules 1969 mandate cash sales at vend licences; udhaar/khata on liquor is a legal grey zone. Keep feature, **default it OFF in shop mode** or warn | Medium (compliance judgment — client decision) | ❌ flag/setting |
| **G6** | **MRP enforcement** — competitors enforce "cannot bill above MRP". App has `mrp` on inventory + `price_display_mode='mrp'`; cap check at billing is a guard, not a schema change | Medium (nice-to-have) | ❌ (service already has mrp) |
| **G7** | **Case/carton sell units** — shops sell bottle AND full case at case-rate. `case_size`/`conversion_qty` exist on inventory; a "case" sell-unit selector is a POS UX addition | Medium | ❌ mostly UI |
| **G8** | **Age-check prompt / FL-X-C buyer-permit field** — none today; cashier policy covers it | Low | ❌ |
| **G9** | **VAT-vs-GST note** — MH liquor attracts VAT+excise, not GST; tax engine is configurable percentages — client configures rates; verify no "GST invoice" wording on shop receipts | Low | ❌ config |
| **G10** | **Send-to-station visible on quick bills** — if any send affordance shows in counter context it prints meaningless BOTs; confirm quick-bill flow hides/disables Send (handleSendToKitchenBar exists but is pointless table-less) | Low | ❌ UI guard |

**Non-gaps (already there):** offline-first (sql.js local), barcode add (`barcode_scanner_enabled`, `menu.findByBarcode`), UPI QR + dual-UPI wholesale, day-close cash settlement, TP purchases + SCM codes, FLR-4 monthly return, backup/restore, roles, LAN multi-counter, print preview.

---

## 5. RECOMMENDED SHAPE (when approved — NOT built yet)

1. `settings.shop_mode = 'wine_shop'` (INSERT-OR-IGNORE default `'restaurant'` — same pattern as every flag).
2. Renderer gate — sidebar item list filtered; `RoleLanding` → counter; PosScreen hides Send/tables affordances; MenuBrowser renders sealed-bottle ladder only (data-driven: no peg items = no peg chips).
3. Fix licence-type select list (add FL-II / FL/BR-II / CL-III retail labels).
4. Khata + wholesale sections behind their own shop-mode sub-flags.
5. Later (phase 2, only if client demands): FLR-5 register export, MRP cap guard, case-unit sell, FLR-3 format.

**Estimated effort class:** a shop-mode toggle is a **~1-day renderer-only pass** (Sidebar + RoleLanding + Settings select + a few affordance guards). Nothing in `electron/`, `services/`, `database/` needs to change for v1 shop mode.

---

## 6. SOURCES

- `stateexcise.maharashtra.gov.in` — licence-type list (FL-II #27, FL-III #28, FL/BR-II #33, CL-III #38), FL/BR-II fee table + retailer checklist
- `myexcise.net/book/52` — Maharashtra FL (Sale on Cash, Register of Sales) Rules 1969 → FLR-3/3A/4/5/6 duties
- `myexcise.net/manual` — Vendor's Licence Conditions (sell only to permit holders; shop stock = retail qty, rest in approved godown)
- Competitors surveyed: bottleshop.in, likar.app, kamiti.app/wineshop, praveenpatel wine-shop ERP
- Code verified: `src/App.jsx`, `src/components/Sidebar.jsx`, `src/screens/{PosScreen,TablesScreen,ExciseRegister,Settings,Users}.jsx`, `electron/ipc/orders.js`, `services/commercial/StockConsumptionService.js`, `services/stock/StockService.js`, `database/db.js` (settings defaults)
