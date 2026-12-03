# Daily Bar Register — Group UX Upgrade — Audit + Plan

Status: **PLAN ONLY — no code yet** (2026-12-01)
Scope: register filter groups (select-all, Ungrouped bucket, move-between-groups).

---

## 1. Current state — audited (`src/screens/DailyReport.jsx`)

### Storage
- Groups persist in `settings.register_filter_groups` — JSON array `[{id, name, item_ids[], match?, excluded_ids[]}]`. No DB schema involved.
- Two group kinds:
  - **Manual** — explicit `item_ids`.
  - **Match (auto)** — `match` regex runs against catalogue name+legal-name map; `excluded_ids` subtracts. Seeded example: `Grand Master` / `grand\s*master` (auto-seeded once via `gm_group_seeded` flag).
- `groupEff(g)` (l.2100) = effective members; `grpOf` (l.2122) maps item_id → **first** matching group name — an item can be in several groups, first wins for the subtotal block.

### UI today
- **Filter dropdown** (l.3139–3157): `Group` select = `all` + each group + `✎ Edit group…` (only when a group is active) + `+ New group…`. Selecting a group filters register rows to its members; renders violet when active.
- **GroupEditorModal** (l.1683): name field + search + tick list grouped by category. Per-category **all / none** bulk buttons exist (l.797–800). A `Selected` section pins ticked items on top. `auto` badge marks regex-joined items. No global select-all, no ungrouped section.
- **GroupPickModal** (l.1822): row ⋯ menu → "Add to filter group…" — multi-tick checkboxes; onToggle writes `item_ids` or `excluded_ids` correctly for both group kinds.
- **Register table** (l.3329–3364): group with ≥2 items in a section gets a bold sub-header + subtotal row; singletons and ungrouped items render flat.

### Gaps vs the request
- **No select-all** covering the whole filtered list — only per-category all/none.
- **No Ungrouped view** — items in no group are invisible as a set; you can't see "what's left over" to assign.
- **No move semantics** — assigning a brand to group B leaves it in group A; nothing warns or offers "move".
- The editor's `Selected` section helps see membership, but there is no "Not in any group" section.

---

## 2. Requirements (decoded)

- **R1 — Select-all checkbox** in the group editor: tick every shown item at once (respecting the active search filter), plus a true select-all over the whole catalogue.
- **R2 — Ungrouped bucket**: a visible, explicit "Ungrouped" set — brands belonging to no group live there; they can be picked from it and assigned.
- **R3 — Move to another group**: when a brand is assigned to a different group it should move (leave the old one), not silently double-join. Offer it where the operator assigns groups.
- **R4 — Proper UI/UX**: consistent with existing modal/checkbox/pill language; no schema change; works for both manual and match groups.

---

## 3. Design

### D1 — Global select-all in GroupEditorModal

- Add a tri-state master checkbox in the picker header (above the search row or beside it): label **`Select all`**.
  - Scope: **the currently visible rows** (search-filtered). Clicking ticks/unticks all shown; when search is empty that means the entire catalogue.
  - Indeterminate when some-but-not-all shown are ticked.
  - Click while indeterminate → tick all shown.
- Keep per-category `all`/`none` buttons (finer-grained bulk).
- For **match groups**, "select all" is still safe: ticked auto items = no diff written; ticked non-auto items land in `item_ids`. Unticking an auto item → `excluded_ids`. No special-casing needed.
- Footer counter: `N selected of M shown` (already has Selected section; add count text near Save for feedback).

### D2 — "Ungrouped" membership view

Two surfaces:

- **D2a — Editor section.** In `GroupEditorModal`, add a collapsible `Ungrouped` section (after `Selected`, before categories) listing items that are members of **no** saved group — computed via the same `groupEff` union across `filterGroups` (editor needs `filterGroups` passed in; currently it doesn't receive it — small prop addition).
  - Purpose: "if any brand is not in that group keep it in the ungrouped separate group" — leftovers are visible right where you assign them.
  - Items ticked from Ungrouped = normal assignment to the group being edited.

- **D2b — Filter option.** Add pseudo-option **`Ungrouped`** (value `__ungrouped`) to the Group dropdown in the register toolbar — filters the register to items in no group. Cheap: `grpSet` becomes `allItemIds − union(groupEff(all))`. Lets the operator sweep leftovers into groups before closing a day.
  - Optional display refinement: show `— ungrouped` tag in `grpOf` for zero-membership items so the flat rows are self-explanatory (no subtotal block — it's a filter, not a saved group).

### D3 — Move between groups

- **In `GroupPickModal`**: change row ⋯ "Add to filter group…" behaviour — after toggling a group **on**, automatically remove the item from every **manual** group it was in (`item_ids.delete`), and for **match** groups write `excluded_ids` only if it was auto-joined. Result: explicit assignment = exclusive membership; the operator's last click wins.
  - Keep multi-membership possible but *explicit*: modal gains a small `Keep in other groups` toggle (default **off** → move). When off, ticking a new group removes elsewhere; when on, adds without removing (today's behaviour).
  - Show current membership chips in the modal header: `in: Grand Master, Fed group` → after a move `→ moved to X` toast.

- **In `GroupEditorModal` on save** (manual-group moves at scale): when the saved set includes items that are in other groups, show a footer line `N item(s) will be moved out of other groups ▸` with a checkbox `Move (remove from other groups)` default **on**. On save, for each other manual group remove those ids; for match groups add to `excluded_ids`. This is the bulk-move path — e.g., tick 12 Ungrouped whiskies → Save → they all leave Ungrouped and any prior manual group.
  - Match-group membership via `excluded_ids` — symmetrical to existing onToggle logic; reuse a shared helper `removeFromGroup(g, id)` / `addToGroup(g, id)` so modal and picker don't duplicate the item_ids/excluded_ids juggling.

- **Invariant after D3**: default flows yield mutually-exclusive membership; `grpOf`'s "first wins" subtotal stays as the fallback for deliberately multi-grouped items (keep — harmless).

### D4 — Assignment affordances in the register row menu

- Row ⋯ menu currently has "Add to filter group…". Rename to **`Groups…`** and inside `GroupPickModal` add a footer shortcut: `+ New group with this item` (already exists via onNew). No layout churn on the register itself.

### D5 — No schema migration

- `register_filter_groups` shape unchanged (`excluded_ids` gains entries on moves — already supported). `__ungrouped` is a UI-only pseudo-id, never persisted. All changes confined to `DailyReport.jsx` + optionally a small shared helper.

---

## 4. File-by-file checklist (for implementation)

| File | Change |
|---|---|
| `src/screens/DailyReport.jsx` | `GroupEditorModal`: master select-all (search-scoped, tri-state), `Ungrouped` section, move-out-of-others option on save; receive `filterGroups` prop. `GroupPickModal`: move semantics + "Keep in other groups" toggle + membership chips. Register: `__ungrouped` filter option in Group select; `ungroupedSet` memo. Shared `addToGroup`/`removeFromGroup` helpers beside `groupEff`. |
| `translations.js` | `dreg.selectAll`, `dreg.ungrouped`, `dreg.keepInOtherGroups`, `dreg.movedToast`, `dreg.groupsMenu` (en + mr) |

---

## 5. Edge cases

- **Match groups + move**: moving an item out of `Grand Master` (regex) writes `excluded_ids` — correct, survives re-imports; the `auto` badge already explains why.
- **Select-all + search**: buttons operate on *shown* rows only; label makes scope obvious (`Select all (12 shown)`).
- **Item in 0 groups** = Ungrouped set — computed live from `groupEff` over all saved groups; untracked/catalogue-removed ids in `item_ids` naturally fall out (they're not in today's items).
- **Deleting a group** — its members return to Ungrouped automatically; no cleanup needed.
- **Move = remove-then-add in one `saveGroups` call** — single settings write, no half-state.
- **Verified/closed day** — groups are view/filter state, not stock data; editing them mid-day is safe, no lock concerns.

---

## 6. Test plan

1. New group → Select-all with empty search ticks entire catalogue; with search "vodka" ticks only shown rows.
2. Ungrouped section lists an item in no group; ticking + saving lands it in the group and it leaves the Ungrouped set everywhere.
3. Pick modal on an item in `Grand Master`: tick `Fed group` with move-on → item leaves GM (excluded_ids written for match groups), ends only in Fed group; "Keep in other groups" on → stays in both.
4. `__ungrouped` filter in register shows only zero-membership rows and counts match editor's Ungrouped section.
5. Subtotal blocks still render for ≥2-member groups; a moved item appears under its new group's block.
6. Legacy `register_filter_groups` JSON (no `excluded_ids` key) loads unchanged.

---

## 7. Open decisions for client

- **Exclusive-by-default vs multi-group**: plan assumes move-default-on. If overlapping sets are wanted (e.g., "Premium" cross-brand collection + "Grand Master"), the "Keep in other groups" toggle covers it — confirm default.
- Should `Ungrouped` in the filter dropdown also get a subtotal block, or stay a flat filter view (recommended: flat).
- Persist last-used group filter per session (`grpId` in memory only today) — nice-to-have, out of scope unless asked.
