# HotelBarDost — UI/UX Decision & Specification Pass

**Type:** Read-only decision/specification analysis. **No code, DB, migration, deletion, or refactor performed.**

**Baseline:** `FRONTEND_UI_UX_FUNCTIONALITY_AUDIT.md` + requirement corpus (`docs/product-docs/04,06,09,10,12,13,18,25` and `CLIENT_UPGRADE_IMPLEMENTATION/*`).

**Purpose:** Separate confirmed-safe fixes from client-requirement gaps, questionable-UX, decision-blocked features, and out-of-scope items — so nothing is implemented on assumption.

**Priority scale:** `P0` production correctness/security · `P1` client workflow · `P2` UX improvement · `P3` cleanup.

> **Doc-currency caveat:** `docs/product-docs` was written against an earlier build (it still describes `KitchenOrders.jsx`/`BarOrders.jsx` as the routed history screens). Where doc and current code diverge, **current code is the implementation truth** and the doc is treated as *intent*. Divergences are flagged inline.

---

## Finding classification key (A–H)

- **A** — Objectively confirmed from code
- **B** — What the client requirement explicitly states
- **C** — What is currently implemented in the UI
- **D** — What is missing / inconsistent
- **E** — Safe to fix without a product decision?
- **F** — Client confirmation required?
- **G** — Recommended decision
- **H** — Implementation priority

---

## 1. Confirmed Safe Fixes

Items that are unambiguous defects or stale labels with a single correct resolution and **no** product semantics to decide.

| ID | Item | Why safe |
|----|------|----------|
| SF-1 | **Relabel nav** `nav.kitchenHistory`→"Kitchen", `nav.barHistory`→"Bar" (or "Service Board") | The screens render the **live** `ServiceBoard` queue, not history. Label is stale text only; renaming a label changes no behavior. |
| SF-2 | **Route-guard `/diagnostics`** to match its existing sidebar `roles:[owner,manager]` | Sidebar already hides it; adding the same `RoleGuard` used on `/excise` only closes a URL-bypass. No new permission invented. |
| SF-3 | **Fix POS grand-total/tax-line reconciliation** (see §12 — the *inconsistency* is a defect even though the *rate policy* needs confirmation) | The stored `grand_total` and the stored `food_gst_amount`+`liquor_excise_amount` do not reconcile. Making them internally consistent is a defect fix; the *rate* applied is the part needing confirmation. |
| SF-4 | **Remove dead imports** `KitchenOrders`, `BarOrders` from `App.jsx` | Unused imports; zero behavior change. (File deletion is a separate P3 decision — §15.) |

---

## 2. Client Confirmation Required

| ID | Item | What must be confirmed |
|----|------|------------------------|
| CC-1 | **Liquor tax on the customer bill** | Whether liquor excise is *charged to the customer as a bill line* at `liquor_gst_percent` (28%), or is an internal levy not added to the bill. Determines the correct `grand_total` formula. See §12. |
| CC-2 | **RBAC enforcement scope** | The documented matrix (doc 04) is internally inconsistent on **manager** (matrix shows Users=✅ but text says "cannot delete users"; Settings/Backup marked owner-only yet sidebar doesn't hide them). Confirm exact per-route role set before enforcing. See §13. |
| CC-3 | **Customer picker / minimal customer UI** | The `customers` entity + `orders.customer_id` link were client-approved (migration 22) but UI wiring was *deferred*. Confirm the picker + read-only customer view is wanted now. See §10. |
| CC-4 | **Tax Profiles feature** | Settings ships a full Tax Profiles CRUD + category-mapping UI, but it never reaches billing. Confirm whether per-category tax profiles are a real requirement (then wire) or should be hidden. See §12. |
| CC-5 | **Permit-holder semantics** | `permit_holder`/`permit_number` columns + POS checkbox exist, but FLR-4 permit row is intentionally 0 — "CLIENT INPUT" per IMPLEMENTATION_DECISIONS. Confirm the permit rule before any excise logic. |
| CC-6 | **Consolidate DB export/import** | Settings "Database Management" and Backup screen overlap. Confirm whether to keep both, relabel, or consolidate. See §15. |

---

## 3. Do Not Implement Yet

Features with a backend hook or partial UI but **no confirmed client trigger/requirement**. Implementing now = scope expansion.

| ID | Item | Reason to hold |
|----|------|----------------|
| DN-1 | **Recipe/BOM stock consumption** (`recipes.consume`, `StockConsumptionService.consumeForBillItem`) | Product foundation **intentionally does not** consume stock from KOT/Bar (doc 13 §11, doc 25 G8). GAP_MATRIX #9 = "CLIENT INPUT — no consumption rule supplied." No trigger defined. |
| DN-2 | **Full customer master / ledger / CRM** | doc 12 explicitly lists customer master, credit limits, due dates, statements, reminders as **NOT supported**; upgrade spec says "no CRM." Only the deferred *picker* is sanctioned (CC-3). |
| DN-3 | **Tax-profile engine in billing** (`tax.resolveRate`, `tax.compute`) | Deferred pending category-mapping design + rate policy (CC-1/CC-4). |
| DN-4 | **Permit-holder excise logic** | No data source / rule (CC-5). |
| DN-5 | **Supplier update/delete, purchase returns, AP tracking** | doc 25 G11–G14 — real gaps but no client requirement stated. |
| DN-6 | **Split payments, refunds, table transfer/merge/split** | doc 25 G2/G4/G5 — absent, not requested. |
| DN-7 | **Breakage/complimentary/expiry/batch tracking** | doc 25 G6/G7/G10 — absent, not requested. |

---

## 4. UX Improvements Supported by Existing Requirements

Improvements that align with already-documented intent — low risk, no new semantics.

| ID | Improvement | Supporting requirement |
|----|-------------|------------------------|
| UX-1 | **Surface the Liquor Margin report** — `reports:liquorMargin` handler exists and is exposed in preload but has **no button** in `Reports.jsx` (doc 25 G25). | doc 10 §4 documents the report; backend is done. Add a tab/button. **P2.** |
| UX-2 | **Relabel Kitchen/Bar nav** (SF-1) so staff find the live queue. | doc 04 matrix calls them "Kitchen Orders"/"Bar Orders." **P2.** |
| UX-3 | **Add a "Test Print" button** in Settings → Printer — `billing:testPrint` handler exists but isn't exposed in preload. | doc 09 §8 lists test print as a supported op. **P3.** |
| UX-4 | **Re-group nav**: move `Data Import` out of "Operations" (it's an admin/setup task) and consider `Khata` under Operations (it's a daily credit workflow, not analytics). | IA consistency only. **P3 — needs product sign-off on grouping.** |

---

## 5. Functional Defects

Confirmed broken/inconsistent behavior (independent of product decisions).

| ID | Defect | Evidence | Priority |
|----|--------|----------|----------|
| FD-1 | **Charged total ≠ stored tax split.** `TablesPOS` computes `grandTotal = taxableAmount × foodGst/100` (single food rate on food+liquor) but stores `food_gst_amount`/`liquor_excise_amount` computed on full subtotals at different rates. Backend (`BillingTransactionService:145-157`) **trusts** the frontend `grand_total` — no recompute. → stored bill is internally inconsistent; liquor is effectively charged at food-GST in the total. | `TablesPOS.jsx:200,764-772,1129-1136`; `BillingTransactionService.js:145-157` | **P0** |
| FD-2 | **Receipt tax labels inconsistent.** `Receipt.jsx` prints `Food GST (gstRate%)` and `State Excise (0%)` — the "0%" excise line contradicts the stored `liquor_excise_amount`. | `Receipt.jsx:129-152` | P0 (tied to FD-1) |
| FD-3 | **`/diagnostics` reachable by URL** despite sidebar hiding (no RoleGuard). | `App.jsx:357`; `Sidebar.jsx:38` | P0 (cheap fix, SF-2) |
| FD-4 | **RBAC under-enforced** — only `/excise` route-guarded; all other privileged screens reachable by every role. | `App.jsx:336-358`; doc 04 §3 | P0/P1 (see §13) |

---

## 6. Misleading UI

UI that implies behavior/data that isn't real.

| ID | Misleading element | Reality | Priority |
|----|--------------------|---------|----------|
| MU-1 | **"Kitchen History" / "Bar History"** nav labels | Render the **live** `ServiceBoard` order queue (Kitchen/Bar/History tabs). | P2 (SF-1) |
| MU-2 | **Tax Profiles section** in Settings | Full CRUD + category mapping that **never affects a bill** — implies per-category tax that doesn't happen. | P1 (CC-4) |
| MU-3 | **Users.jsx permission matrix** | Displays a strict per-role matrix that is **not enforced** in routing — reads as control, is only documentation. | P1 (CC-2) |
| MU-4 | **Receipt "State Excise (0%)"** | Prints a 0% excise line while a nonzero `liquor_excise_amount` may be stored. | P0 (FD-2) |
| MU-5 | **Settings "Database Management"** | "Export/Import Database" duplicates Backup's purpose with weaker safety framing — implies two equivalent backup paths. | P3 (CC-6) |

---

## 7. Potentially Unnecessary UI

Working but questionable value / possible duplication. **None recommended for removal without product sign-off.**

| ID | Element | Assessment |
|----|---------|------------|
| PU-1 | **Settings → Database Management** (export/import) | Overlaps Backup screen. Backup is richer (dual-location, rotation, integrity check, safety backup). Settings version is redundant + riskier. → consolidate or clearly differentiate. **P3 (CC-6).** |
| PU-2 | **TopBar utility popovers** (Calculator, Change, Pegs, Quick Stats) | All functional; genuinely useful for a bar POS. Keep — not unnecessary. |
| PU-3 | **Dead screens** `KitchenOrders.jsx`, `BarOrders.jsx`, `Inventory.jsx` | Superseded by `ServiceBoard` / split stock screens. Not user-facing (unrouted) → cleanup, not UX. See §15. |
| PU-4 | **`registry.*` IPC** (saveSettings/getSettings/restoreSettings) | Defined in preload, never called, no evident purpose. Dead surface → cleanup candidate. **P3.** |

---

## 8. Navigation Decisions

| Decision | Recommendation | Needs sign-off? |
|----------|----------------|-----------------|
| Kitchen/Bar labels | Rename to reflect live board (SF-1). | No — label fix |
| `/diagnostics` guard | Add RoleGuard to match sidebar (SF-2). | No — closes bypass |
| Nav grouping | Keep 4 groups; optionally move `Import`→Inventory/Admin and `Khata`→Operations (UX-4). | **Yes** — IA preference |
| `/kitchen` vs `/bar` as one screen | Both render `ServiceBoard` with different default tab. Acceptable; optionally deep-link the correct tab (already done via `location.pathname`). | No |

---

## 9. Filter Decisions

Every filter is **functional**. Evaluated for usefulness/IA/load — **no removals recommended** (a filter being absent from requirements is not grounds for removal).

| Screen | Filter | Verdict |
|--------|--------|---------|
| TablesPOS | category pills, liquor-family, search, barcode | ✅ Keep — core to order entry |
| ServiceBoard | Kitchen/Bar/History tabs, date, payment pills | ✅ Keep — reconciliation needs date+method |
| BarStock | All / Low / category, search | ✅ Keep — low-stock is the key workflow |
| KitchenStock | All / Low / category, search | ✅ Keep |
| Purchases | status, supplier | ✅ Keep |
| Khata | search, pending/collected toggle | ✅ Keep |
| Reports | date range, tabs | ✅ Keep — essential |
| ExciseRegister | tab, date/month/year | ✅ Keep — compliance periods |
| MenuItems | category, search | ✅ Keep |
| Import | type selector | ✅ Keep |

**No filter is decorative, duplicated, or high-cognitive-load.** No action.

---

## 10. Customer/Khata Decision

- **A:** `customers` table + `orders.customer_id` + `bills.customer_*` snapshot + `customers.getById/history/update` IPC all exist (migration 22/25). UI uses only `customers.search` + `customers.create`. Khata groups by `customer_id` when linked, else normalized legacy name.
- **B:** doc 12 baseline = "no customer master, implicit by name." **But** the client upgrade (KHATA_CUSTOMER_SHARING_IMPLEMENTATION) deliberately added the customer entity + bill snapshot + linked grouping — and **explicitly deferred only the picker/management UI** ("wiring deferred to keep this change additive"). Spec also says **"no CRM."**
- **C:** Customer search + create at billing; Khata shows linked customer name/phone; no customer list/edit/history screen.
- **D:** The deferred **customer picker** (link an order/bill to a saved customer) and a **read-only customer view** (history via `customers.history`) are sanctioned-but-unbuilt. A full master/ledger/CRM is **not** required.
- **E:** Partially — the picker/view match the approved foundation, but the exact UX (where the picker lives, what the customer view shows) needs a design decision.
- **F:** **Yes** — confirm scope = picker + read-only history only (CC-3). Do not build CRM/ledger.
- **G:** Implement the deferred customer picker + a lightweight customer detail/history view. Do **not** build credit limits, due dates, statements, or reminders.
- **H:** **P1** (client workflow already half-built).

---

## 11. Kitchen/Bar/History Decision

- **A:** `/kitchen` and `/bar` both render `ServiceBoard.jsx`, which has three tabs — **Kitchen** (live KOTs), **Bar** (live bar orders), **History** (paid bills merged food+liquor). Default tab follows the route. Live tabs poll 15 s and advance status.
- **B:** doc 04 matrix calls them "Kitchen Orders"/"Bar Orders" (per-role views). doc 06 (stale) described them as history-only screens — that was the *old* `KitchenOrders`/`BarOrders`, now superseded by `ServiceBoard`.
- **C:** One shared component, three tabs; nav labels still say "History."
- **D:** Conceptually the screen is a **Service Board** (live queue + history). The "History" nav labels are stale. A subtle gap: a `kitchen`-role user opening `/kitchen` can still click the **Bar** and **History** tabs — the tab set isn't role-scoped.
- **E:** Relabeling is safe (SF-1). Restructuring (separate screens vs one board, role-scoped tabs) is a product decision.
- **F:** **Yes** for any structural change (split screens, role-scoped tabs). **No** for the label fix.
- **G:** Keep the single `ServiceBoard` (it's coherent). Fix labels. Optionally scope visible tabs by role — but that's tied to the RBAC decision (§13).
- **H:** Label fix **P2**; structural/role-scoping **P1** pending §13.

---

## 12. Tax Decision

- **A:** POS: `gstRate = foodGst` (never changes); `grandTotal = (subtotal − discount) × foodGst/100`. Payload stores `food_gst_amount = foodSubtotal×foodGst/100` and `liquor_excise_amount = liquorSubtotal×liquorGst/100`. Backend trusts the sent `grand_total` (no recompute). Settings ships a full Tax Profiles CRUD that is never read by billing.
- **B:** doc 09 §2 + doc 10 §1 document `grand_total = (food_sub + liquor_sub − discount) + food_gst_amount + liquor_excise_amount` — i.e., **two** rates on their own subtotals. GAP_MATRIX #7 lists tax profiles as a deferred MEDIUM gap; flat rates are the sanctioned fallback.
- **C:** Single flat food-rate applied to the whole bill for the total; separate (non-reconciling) food/liquor tax columns stored; dead Tax Profiles UI.
- **D:** Two distinct problems: **(i)** the charged `grand_total` doesn't equal `taxable + food_gst + liquor_excise` (internal inconsistency — a defect); **(ii)** whether liquor should carry a customer-facing excise line at `liquor_gst_percent` at all is a **policy/compliance** question (in many states liquor is outside GST and excise isn't a bill line).
- **E:** The *inconsistency* (FD-1) is a defect fix. The *rate/architecture* is **not** safe to assume.
- **F:** **Yes** — confirm (CC-1) whether liquor excise is added to the customer bill and at what rate, and (CC-4) whether Tax Profiles should drive billing or be hidden.
- **G:** Fix the reconciliation so `grand_total` and the stored tax lines agree (per the documented two-rate formula) — **but only after the client confirms the liquor-tax policy.** Until then, hide or clearly mark the Tax Profiles section as inactive to avoid implying per-category tax.
- **H:** **P0** (production correctness — money is mis-stated on every mixed bill).

---

## 13. RBAC Decision

- **A:** `RoleGuard` wraps only `/excise`. Sidebar hides only `/excise` + `/diagnostics`. All other routes reachable by every role. IPC handlers do **not** verify caller role (doc 04 §5, doc 25 G28).
- **B:** doc 04 documents a **full 5-role × 17-screen matrix** — this is documented intent, **not** aspirational. However the doc is **internally inconsistent**: matrix shows manager→Users ✅ but text says manager "cannot delete users"; Settings/Backup marked owner-only yet sidebar doesn't hide them from manager.
- **C:** Partial enforcement (excise route + excise/diagnostics sidebar). Users.jsx displays the matrix as if enforced.
- **D:** Enforcement gap across `/users, /settings, /backup, /reports, /purchases, /menu, /import, /bar-stock, /kitchen-stock, /khata, /diagnostics`. Plus no IPC-level authorization (defense-in-depth gap).
- **E:** **Not fully** — the documented matrix exists but is self-contradictory on manager scope; enforcing it as-is could lock out intended manager functions.
- **F:** **Yes** — confirm the exact per-route role set (resolve the manager ambiguities) before enforcing (CC-2). Separately decide whether IPC-level checks are in scope.
- **G:** Enforce the documented matrix via `RoleGuard` + sidebar `roles` once the client confirms the manager row. Treat IPC-level authorization as a separate hardening decision (not required for UI correctness).
- **H:** **P0/P1** — security-relevant, but gated on resolving the documented ambiguity.

---

## 14. Recipe Decision

- **A:** Recipe editor exists in `MenuItems.jsx` (`recipes.getForMenuItem`/`upsert`); `recipes.consume` IPC defined but **never called**; `StockConsumptionService.consumeForBillItem` is the documented hook point.
- **B:** doc 13 §11 + doc 25 G8: recipe/ingredient tracking and kitchen-consumption automation are **NOT supported / intentionally absent**. GAP_MATRIX #9 + IMPLEMENTATION_DECISIONS: "Recipe/BOM deduction — CLIENT INPUT — no consumption rule supplied — defer."
- **C:** Recipes function as a **BOM reference** only; no stock deduction on sale/KOT.
- **D:** Nothing is "missing" per current requirements — consumption is deliberately unwired.
- **E:** N/A — do not implement.
- **F:** **Yes** — only if the client supplies a consumption trigger/rule (DN-1).
- **G:** Keep the recipe editor as BOM reference. **Do not** wire `recipes.consume`. Leave the IPC/hook in place (documented extension point) — do not delete.
- **H:** **Hold** (no priority until client defines the trigger).

---

## 15. Cleanup Decisions

Dead/duplicate surface. Removal is cleanup, not a behavior change — but flagged for confirmation per scope rules.

| ID | Item | Recommendation | Priority |
|----|------|----------------|----------|
| CL-1 | `KitchenOrders.jsx`, `BarOrders.jsx` | Unrouted, superseded by ServiceBoard. Remove dead imports now (SF-4); delete files as cleanup. | P3 |
| CL-2 | `Inventory.jsx` | Orphaned (not imported). Delete as cleanup. | P3 |
| CL-3 | `registry.*` IPC | Dead surface, no purpose. Remove from preload (or document intent). | P3 |
| CL-4 | Settings "Database Management" vs Backup | Consolidate into Backup, or relabel Settings section to clarify it's a raw DB-file export/import (distinct from managed backups). | P3 (CC-6) |
| CL-5 | `billing:testPrint` | Expose via preload + add Settings "Test Print" button (UX-3) — or leave internal. | P3 |
| CL-6 | Dead customer/tax/recipe IPC | **Keep** `customers.*` (sanctioned foundation, CC-3) and `tax.*`/`recipes.consume` (documented deferred hooks). Do **not** delete — they're extension points, not clutter. | — |

---

## 16. Final Implementation Order

> Ordered by priority. **Nothing here is pre-approved** — each item still requires its stated confirmation before code.

### P0 — Production correctness / security
1. **FD-1/FD-2 Tax reconciliation** — make charged `grand_total` consistent with stored tax lines; fix receipt excise label. *( gated on CC-1 liquor-tax policy )*
2. **SF-2 Route-guard `/diagnostics`** — match existing sidebar rule.
3. **FD-4 RBAC enforcement** — apply documented matrix via RoleGuard + sidebar roles. *( gated on CC-2 manager-scope confirmation )*

### P1 — Client workflow
4. **CC-3 Customer picker + read-only customer view** — wire the deferred `customers` link (picker at billing, history via `customers.history`). No CRM.
5. **CC-4 Tax Profiles** — either wire to billing (after CC-1) or hide the section to stop implying per-category tax.
6. **MU-3** — make the Users permission matrix reflect actual enforcement (after §13).

### P2 — UX improvement
7. **SF-1 Relabel** Kitchen/Bar nav to reflect the live ServiceBoard.
8. **UX-1 Surface Liquor Margin report** (handler exists, no UI).
9. **UX-4 Nav grouping** — move Import/Khata to more accurate groups. *( product sign-off )*

### P3 — Cleanup
10. **SF-4/CL-1/CL-2** Remove dead imports + dead screens (`KitchenOrders`, `BarOrders`, `Inventory`).
11. **CL-4** Consolidate/clarify DB export-import (Settings vs Backup).
12. **CL-3** Remove dead `registry.*` IPC.
13. **CL-5/UX-3** Optional "Test Print" button.

### Explicitly NOT scheduled (Do-Not-Implement)
- Recipe/BOM stock consumption (DN-1) — no client trigger.
- Full customer master/ledger/CRM (DN-2) — out of scope.
- Tax-profile billing engine (DN-3), permit-holder excise logic (DN-4) — deferred pending client input.
- Supplier update/delete, purchase returns, split payments, refunds, table transfer/merge/split, breakage/expiry tracking (DN-5/6/7) — no client requirement.

---

## Summary of decision gates

| Gate | Blocks |
|------|--------|
| **CC-1** liquor-tax policy | FD-1/FD-2 fix, CC-4 tax profiles |
| **CC-2** RBAC matrix confirmation | FD-4 enforcement, MU-3, §11 tab-scoping |
| **CC-3** customer picker scope | §10 implementation |
| **CC-5** permit-holder rule | FLR-4 permit row |
| **CC-6** DB-mgmt consolidation | CL-4 |

**Only SF-1, SF-2, SF-4 are safe to action immediately** (label fix, diagnostics guard, dead-import removal). Everything else is gated on a client/product decision or is intentionally out of scope.
