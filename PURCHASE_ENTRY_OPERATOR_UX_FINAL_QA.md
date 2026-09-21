# Purchase Entry — Final Operator UX QA

**Date:** 2026-09-20 · **Scope:** Observation/QA only — no code, DB, IPC, or test changes.
**Method:** live dev-app launch + console capture + static interaction-wiring verification + existing test suite + read-only DB copy.

> **Honest limitation (must read):** HotelBarDost is an **Electron-only** app — `window.api` is injected by the preload `contextBridge` and does not exist in a plain browser/headless harness. I can launch the real app and verify startup, console, build, backend semantics, and statically verify every interaction is correctly wired — but I **cannot physically click, type, or judge "feel."** Every item that requires a human hand/eye is marked **UNVERIFIED (operator)** with exact steps, not faked as a pass.

---

# Executive Result

## 🟡 YELLOW — FUNCTIONALLY READY BUT LIVE OPERATOR PASS STILL REQUIRED

No blocker found. Startup, build, backend semantics, and all interaction wiring verify clean. The remaining unknown is purely **subjective operator feel** (keyboard flow smoothness, visual density at 1366×768, status legibility at distance) — which only a human at the running app can confirm. Once that pass succeeds this is GREEN.

---

### Functional Result — **PASS**
App launches; `initDb completed successfully`; vite serves `:5173` (200); an Electron instance is active ("second instance blocked" on relaunch confirms a live first instance). No startup/React/console errors captured. Build clean (2677 modules).

### Keyboard Result — **PASS (wired) / UNVERIFIED (feel)**
Code-verified chain: supplier→bill no→bill date→product→qty→total→rate→tax→tp→**Enter adds**→refocus product search. Typeahead Enter/Esc/arrows are `stopPropagation`'d — no premature submit, no modal close, no table-shortcut bleed. The earlier ArrowDown `setOpen` crash is **fixed** (`setItemOpen`). Live smoothness needs an operator.

### Table Interaction Result — **PASS (wired) / UNVERIFIED (feel)**
Code-verified: click selects (amber), header Edit/Delete target the selected row (disabled when none), double-click/Enter/✎ → inline edit of Qty/rate/TP with live total + ✓/✕, Clear All → guarded. Row keys (↑/↓ select, Enter edit, Delete remove, Esc exit) fire only when a row has focus — they do not intercept the composer. Confirm smoothness live.

### Visual Result — **UNVERIFIED (operator)**
Structure verified: dark slate header + badges, sticky thead, product icon+name+SCM, category pills, semantic status badges, footer summary. Judge density/hierarchy/legibility on-screen vs the PPT.

### 1366×768 Result — **UNVERIFIED (operator)**
Fixed column widths + `truncate` + capped table height are in place to prevent overflow and keep the action bar reachable. Confirm no horizontal overflow / hidden fields at this resolution.

### 1440×900 Result — **UNVERIFIED (operator)**

### 1920×1080 Result — **UNVERIFIED (operator)**

### Draft Result — **PASS**
`purchases:create` always inserts `status='draft'`; no stock movement on draft. Grid Stock/Excise show READY/`!`/N/A — never POSTED for a draft. `purchase-lifecycle` tests confirm draft persistence + no stock change.

### Posting Result — **PASS**
Posting only via `PurchaseService.confirmPurchase → StockService.addToStore`. POSTED badge gated by a `posted` prop (false in entry mode) — cannot falsely show POSTED.

### Stock Result — **PASS**
`stock.service` (21) + `purchase-lifecycle` (12) confirm confirm→`store_stock += qty` + IN movement; counter/current untouched. DB copy: no duplicate IN movements.

### Excise Result — **PASS**
`excise` (28) pass. Excise badge derives from existing semantics (liquor+linked+TP+not-exempt→READY; liquor+no-TP→ATTENTION; else N/A). `excise_exempt` posts stock but excluded from register — preserved.

### Performance Result — **PASS (expected) / UNVERIFIED (lag)**
No virtualization added (not needed for invoice-size data); `max-h-72` scroll + sticky header. 15–20 rows is trivial for React — confirm no perceived lag live.

### Operator Experience — **UNVERIFIED (operator)**
The 10 self-test questions (mouse needed? keystrokes? confusing column? too dense? faster than the old modal? understandable without training?) require a real operator.

---

### Issues Found

**BLOCKER** — none.

**HIGH** — none verified.

**MEDIUM**
- *Interactive feel unconfirmed* — the entire "does it feel fast/natural" question is unanswered without a human pass. Not a defect; an open verification item.

**LOW**
- *Inline edit scope* — only Qty/rate/TP editable inline; product/batch/MRP/tax/unit changes need delete + re-add. Location: `PurchaseItemsGrid.jsx` `startEdit`/`draft`. Expected (spec) but a workflow limitation.
- *POSTED badge unreachable today* — grid only renders in entry (draft) mode, so `posted` is always false; POSTED never displays unless the grid is reused for a confirmed view. Cosmetic/dead-path, not a bug.

**COSMETIC**
- *Menu-price lock glyph* is subtle; confirm it reads as "display-only" not "disabled/editable" at distance.
- *No Duplicate action* — intentionally omitted (not previously supported).

### Recommended Next Action

Run the **live operator pass** on the running app (it's up now): enter a 5-item liquor+kitchen purchase keyboard-only, exercise row select/inline-edit/arrow-keys, view at 1366×768, and confirm status legibility. If that feels right → **GREEN**.

Until a human confirms the interactive feel, the honest status is YELLOW. No code changes are indicated by anything verified here — the only open item is human confirmation, not a defect.

*(Note: "NO FURTHER PURCHASE ENTRY CODE CHANGES ARE REQUIRED" is withheld pending the live operator pass — no verified defect exists, but the feel-test is genuinely unrun.)*
