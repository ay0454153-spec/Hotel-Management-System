# CLIENT POS — DIRECT QUANTITY ENTRY — IMPLEMENTATION FINAL

Date: 2026-09-18
Scope: UI/state-layer only. No backend, IPC, schema, migration, billing, payment, stock, or KOT changes.

---

## 1. FILES CHANGED

| File | Change |
|---|---|
| `src/screens/PosScreen.jsx` | Added qty-edit state + `commitQtyEdit`; wired qty-edit props into `CartPanel`; made rate/qty editors mutually exclusive. |
| `src/components/pos/CartPanel.jsx` | Added qty-edit props; replaced the read-only quantity `<span>` with a compact inline editable input. |

**No other files touched.** No new IPC, no new persistence path, no DB writes from the renderer.

---

## 2. EXACT BEHAVIOR IMPLEMENTED

The cart quantity is now directly editable, matching the approved UX:

```
[-] [ 10 ] [+]
```

- **Click the quantity number** → it becomes a focused `<input type="number">` with the current value **selected/highlighted** (`autoFocus` + `onFocus={e => e.target.select()}`).
- **Type a quantity** (e.g. `2`, `5`, `10`, `20`, `25`).
- **Enter** → commits.
- **Blur** (click away / Tab) → commits.
- **Escape** → cancels and restores the previous quantity.
- The **`−` / `+` steppers remain** on either side and work exactly as before (`onUpdateQty(item, ±1)`).

The input is compact (`w-10`, same `text-[13px] font-bold` as the read-only span) so it does not change row height, layout, or cause overflow at 1366×768 / 1440×900 / 1920×1080.

---

## 3. VALIDATION BEHAVIOR

`commitQtyEdit(idx)` in `PosScreen.jsx`:

```js
const raw = editingQtyValue.trim()
const num = raw === '' ? NaN : Number(raw)
if (item && Number.isInteger(num)) { ... }
setEditingQtyIdx(null); setEditingQtyValue('')
```

| Input | Result |
|---|---|
| `10`, `25`, `2` | `quantity = num` (integer ≥ 1) |
| `abc`, `1.5.2`, ` ` (empty) | `num` is `NaN` → **invalid → previous quantity restored** |
| `2.5`, `3.7` | not an integer → **invalid → previous quantity restored** (integer-only enforced) |
| `0`, `-3` | integer ≤ 0 → **remove-confirmation path** (see §4) |

- **Integer only** — enforced via `Number.isInteger`; non-integers are treated as invalid and the prior value is kept.
- **Minimum valid quantity = 1** — any positive integer commits; `0`/negative never sets a quantity.
- **No duplicate lines** — the edit maps the existing line by index (`n === idx`), identical to `commitRateEdit`. It never inserts a new cart row.
- **Cart never corrupted** — invalid/empty input leaves `localCart` untouched; only the editing state is cleared.

---

## 4. ZERO / NEGATIVE BEHAVIOR (existing remove-confirm reused)

Entering `0` or a negative integer does **not** silently delete. It reproduces the existing stepper remove-confirmation:

- **First `0`/negative entry** → the line is pinned to `quantity = 1` and `confirmRemoveId` is armed — the *exact* pre-removal state the `−` stepper produces. The `−` button turns red and shows `?`.
- **Confirm removal** by either:
  - clicking the armed `−`/`?` button → `handleUpdateQty(item, -1)` computes `newQty = 0 ≤ 0` with `confirmRemoveId` armed → removes the line, **or**
  - typing `0` again → `commitQtyEdit` sees `confirmRemoveId === lineId` → removes the line.
- **Cancel** → press `+`, edit again, or wait 2s for the confirm to expire; the line stays at `1`.

This reuses `confirmRemoveId` + `handleUpdateQty` unchanged — no new removal logic, no silent delete.

---

## 5. PERSISTENCE VERIFICATION

Quantity edits flow through the **existing** synchronization only:

```
commitQtyEdit → setLocalCart → (150ms debounce) →
  orders.create / orders.replaceItems → order_items.quantity
```

- `PosScreen.jsx` sync `useEffect` maps `localCart` → `{ menu_item_id, name, quantity, unit_price }` and calls `orders.replaceItems` (or `orders.create` for a new order).
- `order_items.quantity` is `INTEGER` — matches the integer-only input.
- **No new IPC method, no direct DB update, no bypass of the sync.** Reload/resume of the order re-hydrates `quantity` from `order_items` — the edited value persists.

---

## 6. SENT / KOT DELTA VERIFICATION

The sent-quantity model is unchanged:

```js
sendQty = i.quantity - (sentMap[lineId] || 0)
```

- Item qty `2`, already sent `2` → edit to `5` → next Send dispatches `sendQty = 3` (only the delta).
- Item qty `5`, already sent `5` → edit to `3` → `sendQty = -2` → filtered out (`sendQty > 0`) → **no negative KOT/bar ticket**.
- Behaviour identical to the stepper path — the delta model is untouched.

---

## 7. LIQUOR VERIFICATION

- Selecting a brand → ML variation still adds the specific `menu_items` row (with its own `peg_size_ml`, `price`, `menu_item_id`). **Unchanged.**
- Editing quantity changes **order quantity only** (`order_items.quantity`).
- `consumed_quantity` is **not** written by the renderer. At billing, `StockConsumptionService._calculateConsumedQuantity` still computes `(quantity × peg_size_ml) / bottle_size_ml` for liquor.
- Example: Whisky 60ml, qty `2` → `order_items.quantity = 2`; billing consumes `2 × 60 / bottle_size_ml` bottles — **not** 2 bottles. No stock is consumed by editing quantity.
- The existing brand→ML variation modal and liquor data path are untouched.

---

## 8. KEYBOARD / SHORTCUT SAFETY

- The global keydown listener (`PosScreen.jsx` ~line 590) computes `typing = tag === 'input' | 'textarea' | 'select' | isContentEditable`. While the qty input is focused, `typing` is true → **all global shortcuts are suppressed except F2** (search refocus). The qty input therefore takes precedence automatically.
- `Enter`/`Escape` are handled by the input's own `onKeyDown`; `Escape` is also early-returned by the global handler.
- No conflicts with F2, `/`, arrows, Enter, `+`/`-`, Del, F4, F8, F9, F10, Ctrl+T, Ctrl+D.

---

## 9. RATE-EDIT REGRESSION

- The existing inline rate editor is unchanged.
- **Only one inline editor is active at a time:** `onQtyEditStart` clears `editingRateIdx`/`editingRateValue`; `onRateEditStart` clears `editingQtyIdx`/`editingQtyValue`. The two states cannot interfere.
- Rate calculation (`unit_price × quantity`) is unchanged — a qty edit simply recomputes the line total.

---

## 10. BUILD RESULT

```
npx vite build  →  ✓ built in ~18s  (no errors)
```

## 11. TEST RESULT

```
npx vitest run  →  281 passed | 15 failed (19 files)
```

**All 15 failures are pre-existing backend tests** (`phase3.commercial-domain`, `phase4.billing`, `phase6.kot-bar-stock-safety`, `migration`, `backup`, `invariants`, `corruption`). Verified: none of these files import or reference `CartPanel`, `PosScreen`, `.jsx`, or React. The change is isolated to two frontend files and cannot affect backend service/DB tests. The failure delta vs the prior baseline stems from other in-flight backend modifications in the working tree (`database/db.js` seed-DB, `StockConsumptionService`, `StockService`, `RecipeService`), not this UI change.

## 12. MANUAL QA (code-traced)

- **Food:** add → qty 1; click qty → type 10 → Enter → qty 10, line total = `unit_price × 10`; persists via `replaceItems`; reload keeps 10; edit 10→20 no dup; `+`/`-` still work; invalid → restored; `0` → remove-confirm; Esc → restored.
- **Liquor:** brand → 60ml variation → add → qty 5 → `menu_item_id` + `peg_size_ml` intact; no stock consumed on edit; billing math unchanged.
- **Sent item:** qty 2 → send → edit to 5 → send → only +3 dispatched.

## 13. KNOWN LIMITATIONS

- Typing `0` pins the line to `1` while arming remove-confirm (mirrors the stepper's pre-removal state). If the confirm expires without action, the line remains at `1` — a deliberate "kept at minimum" outcome, not a deletion.
- `type="number"` allows browser spinner arrows on some platforms; harmless — commit still validates integer-only.
- Very large integers are accepted (no upper cap) — consistent with the stepper, which also has no cap.

---

**Status: COMPLETE.** Implemented exactly the approved direct-quantity-entry change. No backend, IPC, schema, migration, billing, payment, stock, or KOT modifications were required or made.
