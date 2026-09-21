# TP Purchase Workflow — Implementation Final Audit

**Date:** 2026-09-19
**Scope:** Phase A (TP Import Reconciliation) + Phase B (Purchase Screen UX)
**Baseline doc:** `TP_PURCHASE_STOCK_END_TO_END_AUDIT.md`
**Status:** IMPLEMENTED — all spec items delivered, no schema changes, no architecture changes.

---

## 1. What was built

### Phase A — TP Import Reconciliation

| Spec item | Where | Status |
|---|---|---|
| Preview summary chips (TPs, lines, matched, new, pending, dup, est. bottles/cases) | `Purchases.jsx` preview modal + `tpPreview.js` counts | Done |
| Deterministic row states: MATCHED / NEW_ITEM / SIZE_MISMATCH / AMBIGUOUS / MISSING_DATA | `tpPreview.js` `classifyLine` | Done |
| Human-readable reason per state | `tpPreview.js` `classifyLine` → `reason` | Done |
| Size-aware matching (exact scm code + size, exact normalized name + size) | `tpPreview.js` `matchItem` + `classifyLine` | Done |
| No fuzzy / first-match | `matchItem` — exact scm, exact normalized name only | Verified |
| Per-line operator actions: Match existing / Accept / Create / Skip / Undo | `Purchases.jsx` preview modal + match dialog | Done |
| Supplier resolution: pick existing / create new / leave unresolved | `Purchases.jsx` per-TP card + match dialog | Done |
| Duplicate TP detection at preview (tp_no + tp_date + supplier identity OR fingerprint) | `tpPreview.js` `findDuplicatePurchase` | Done |
| Commit blocked while unresolved lines remain | `Purchases.jsx` `handleCommitTP` + `tpUnresolved` | Done |
| Stock preview column (store before → after confirm) | `Purchases.jsx` line rows; `import.js` items query now returns `store_stock`/`counter_stock` | Done |
| Commit creates drafts only — zero stock mutation | `tpCommit.js` | Verified by test M |
| Atomic commit (BEGIN…COMMIT/ROLLBACK) | `tpCommit.js` `commitTpPurchases` | Done |
| Strengthened dedupe (normalized supplier name, scm code, fingerprint for no-TP rows) | `tpPreview.js` `findDuplicatePurchase` | Done |

### Phase B — Purchase Screen UX

| Spec item | Where | Status |
|---|---|---|
| List toolbar: status chips (All/Draft/Confirmed/Paid/Cancelled) | `Purchases.jsx` toolbar | Done |
| Supplier dropdown filter | `Purchases.jsx` toolbar | Done |
| Date range filter (from/to) | `Purchases.jsx` toolbar | Done |
| Source badge per row (TP IMPORT / DIRECT / MANUAL) | `Purchases.jsx` `purchaseSource` + table | Done |
| Item typeahead: name + scm_item_code + barcode + size | `PurchaseStockEntry.jsx` | Done |
| Typeahead shows store stock, counter stock, last rate | `PurchaseStockEntry.jsx` result rows | Done |
| Selected-item context: Store / Counter / Last rate + "→ adds to STORE" | `PurchaseStockEntry.jsx` | Done |
| Last purchase rate IPC (informational only) | `purchases.js` `purchases:lastRates` + `preload.js` | Done |
| View modal stock-effect note (confirmed/draft/cancelled) | `Purchases.jsx` view modal | Done |

---

## 2. Files changed

| File | Change |
|---|---|
| `electron/utils/tpPreview.js` | `matchItem` returns stock/category fields; `classifyLine` returns `{status, reason}`; `enrichTpPreview` returns explicit per-status counts + `pending_lines` |
| `electron/utils/tpCommit.js` | **New** — commit transaction body extracted from `import.js` (testable without Electron). Identical logic. |
| `electron/ipc/import.js` | Preview items query includes `store_stock`/`counter_stock`; commit delegates to `commitTpPurchases` |
| `electron/ipc/purchases.js` | Added `purchases:lastRates` — read-only last-rate map per item |
| `electron/preload.js` | Exposed `purchases.lastRates` |
| `src/screens/Purchases.jsx` | Reconciliation state + commit payload; filters + source badges; rebuilt preview modal; match dialog; view-modal stock note; `TpChip`/`TpStatusPill` helpers |
| `src/components/purchases/PurchaseStockEntry.jsx` | Item dropdown → typeahead with stock + last-rate context |
| `tests/tp-reconciliation.test.js` | **New** — 25 tests covering spec matrix A–X |

**No schema migrations. No new IPC channels beyond `purchases:lastRates` (read-only). No changes to `PurchaseService`, `StockService`, `ReversalService`, billing, or consumption paths.**

---

## 3. Test results

### Focused: `tests/tp-reconciliation.test.js` — 25/25 PASS

| Case | Result |
|---|---|
| A/A2 exact scm+size, exact name+size → matched | PASS |
| B same item different size → size_mismatch | PASS |
| C same name multiple sizes → ambiguous | PASS |
| D missing item name → missing_data | PASS |
| E missing/zero/negative qty → missing_data | PASS |
| F genuinely new item → new | PASS |
| G supplier by scm_party_code | PASS |
| H supplier name normalization | PASS |
| I unknown supplier → no match | PASS |
| J/J2 preview duplicate detection (incl. respelled supplier) | PASS |
| K duplicate blocked at commit | PASS |
| L preview = zero DB mutation | PASS |
| M commit → draft + lines, no stock | PASS |
| M2 commit creates supplier + item when requested | PASS |
| N/O/P confirm → store_stock + IN movement, counter untouched | PASS |
| Q cancel → reversal restores stock | PASS |
| R second identical TP → duplicate, no extra stock | PASS |
| S matched item fields not overwritten | PASS |
| T scm_item_code is a match identifier | PASS |
| V source marker `notes = TP import <tp>` | PASS |
| W match carries store_stock for preview math | PASS |
| X commit-created item zero stock; confirm never writes current_stock | PASS |
| Summary counts (per-status + estimates) | PASS |

### Full suite: 374 passed / 15 failed (baseline)

All 15 failures are in **unmodified code paths** — verified via `git diff HEAD --stat` (empty for `services/`, `billing.js`, `kot.js`, `bar.js`):

- `invariants.test.js` ×6 — require a production DB copy; environment-dependent
- `migration.test.js` ×3 — migration rollback harness
- `backup.test.js` ×1 — backup metadata
- `phase3.commercial-domain` ×3, `phase4.billing` ×1, `phase6.kot-bar-stock-safety` ×1 — "insufficient counter stock" throw expectations in the **billing consumption** path, untouched by this work

### Build

`npx vite build` — clean, 2676 modules, no errors.

---

## 4. Safety verification

| Rule | Evidence |
|---|---|
| No schema changes | Only guarded test-env ALTERs in test setup; zero production migrations |
| No stock mutation at preview | Test L — row counts identical before/after `enrichTpPreview` |
| Drafts only at commit | Test M — `status='draft'`, zero movements, store_stock unchanged |
| Store stock only | Tests N/O/P — `store_stock` +qty, `counter_stock` untouched |
| current_stock never written | Test X — stays 0 through commit + confirm |
| Reversal preserved | Test Q — cancel restores stock via `is_reversal=1` movement |
| No silent overwrite | Test S — file MRP 999 did not overwrite item MRP 400 |
| No fuzzy matching | `matchItem` — exact scm code or exact normalized name only |
| Atomic commit | `commitTpPurchases` — single BEGIN…COMMIT, ROLLBACK on throw |
| RBAC/IPC unchanged | `purchases:lastRates` is read-only; no auth surface touched |

---

## 5. Known limitations / risks

- **Duplicate fingerprint** for TP-less rows uses `tp_date + supplier + total` — a same-day same-supplier same-total *different* delivery would false-positive. Acceptable: operator sees the duplicate card and can still force-import by editing, and false-positives are surfaced (not silent).
- **Last rate** is informational only — no cost accounting, per spec.
- **Source detection** is heuristic (`notes` prefix / `excise_exempt`) — pre-existing purchases without markers show as MANUAL.
- **Typeahead** caps at 30 results — fine for typical inventory sizes; scrollable.
- The 15 baseline test failures pre-date this work and are tracked separately (billing consumption validation + env-dependent harnesses).

---

## 6. Manual QA checklist

1. **Import TP CSV** → preview opens → verify summary chips (TPs, lines, matched/new/pending/dup, est. bottles).
2. **Matched line** → green MATCHED pill, reason on hover, stock preview `store → after`.
3. **Size mismatch line** → amber pill → click **Match** → pick correct-size item → pill flips to MATCHED.
4. **Ambiguous line** → amber pill → **Match** → pick one of the candidates → resolves.
5. **New item line** → blue NEW ITEM → **Accept** (creates on commit) or **Match** to existing.
6. **Missing data line** → red pill → **Skip** or fix via Match.
7. **Unknown supplier** → "NEW SUPPLIER" → **Pick** to link existing, or leave to auto-create.
8. **Duplicate TP** → red DUPLICATE card → auto-skipped at commit → result shows "View Existing".
9. **Commit blocked** → leave any line unresolved → Import button disabled with count.
10. **Commit** → drafts created → confirm one → verify store_stock increased, counter_stock unchanged, one IN movement per item.
11. **Re-import same file** → all TPs flagged duplicate → zero new drafts → stock unchanged.
12. **Purchase list** → status chips filter; supplier dropdown; date range; source badges correct.
13. **New purchase** → typeahead search by name/code/size → pick item → Store/Counter/Last-rate context shows → add line → save draft → confirm → stock added to store.

---

## 7. Verdict

Phase A and Phase B are **complete and verified**. The TP import flow is now deterministic, size-aware, operator-resolvable, and duplicate-safe; the purchase screen has the required filtering, search, and stock-visibility improvements. All safety invariants hold — no schema changes, no stock mutation at preview, drafts-only commit, store-stock-only confirmation, reversal preserved, no silent overwrites, no fuzzy matching.
