# Bar Menu Peg & Link Audit — hotel-deepali

**Date:** 1 Dec 2026 · **DB:** `samindra/clients/hotel-deepali` (live copy, read-only)
**Scope:** `menu_items` × `inventory_items` — every liquor SKU's menu rows, peg ladder, links, dupes.
**Tools:** `scripts/_audit_bar_pegs.js` (family/ladder map), `scripts/_audit_bar_pegs2.js` (integrity checks)

---

## Verdict

| Check | Result |
|---|---|
| Orphan `inventory_item_id` links (row → dead SKU) | **0** |
| Cross-brand peg links (row drains a different brand's SKU) | **0** |
| Peg size > bottle size | **0** |
| Duplicate peg sizes inside a family | **0** |
| Same-name rows in one category | **0** |

**146 liquor families · 395 menu rows.** Pour-brands model as `30/60/90ml` peg rows + a bottle-size row — all correctly linked, all in the right category.

---

## Gaps the client should fill (staff creates these — do NOT seed)

### Missing peg rows on pour-brands

| Brand | Has | Missing |
|---|---|---|
| Dewar's 180ml | 30 / 90 / 180 | **60ml** |
| Blender Pride180ml | 30 / 60 / 180 | **90ml** (name also missing a space) |
| Warfield 180ml | 30 / 60 / 180 | **90ml** |
| Bacardi Limon 180ml (glass) | 180 only | **30 / 60 / 90ml** — the `Pet` SKU already has the full ladder; if the glass bottle is poured too, mirror it |

### SKUs in stock with ZERO menu rows — can't be sold (18)

`Royal Challenge` 750ml · `Royal Challenge` 180ml · `Madera White 375ml` (orphan twin SKU) · `Romanov Orange 180ml` · `Sahyadri Gold 180ml` · `Brown Man 180ml` · `Orange City 180ml` · `Orange City Jamun 180ml` · `Blenders Pride Reserve Collection 180ml` · `Kingfisher Premium Mild Beer 500ml` · `Kingfisher Strong 500ml can OS` · `Old Monk Very Old Vatted XXX Rum` · `MASTER BLASTER PREMIUM BLENDED MALT WHISKY` · `Radico NV Superior Brandy` · `Directors Special Black Deluxe Whisky` · `Budweiser Magnum Super Premium Beer` · `Bullet Strong 500ml` · `Oaksmith Red 180ml pet`

> Decide per SKU: add a menu row (sealed bottle and/or pegs) or leave off-menu if the client doesn't sell it.

---

## Data hygiene anomalies

| Issue | Detail |
|---|---|
| Twin SKUs (typo spacing) | `Madera Red 375ml` vs `Madera Red375ml` — two inventory items, one product. Same for `Blender Pride 180ml` vs `Blender Pride180ml`, and `Madera White 375ml` has a linked SKU + an unlinked orphan SKU. Stock and menu rows can split across the pair. |
| Name ≠ size | `Shotgun Strong 180ml` — `peg_size_ml` is **330**, name says 180 (name or SKU link is wrong). |
| Naming convention (not an error) | `"Gold Medal 180ml pet 30ml"` style names include the bottle size — `peg_size_ml` is correct on all 32 flagged rows. |

---

## Correct by design — NOT gaps

- **Bottle-only SKUs** (single row = the sealed bottle): all beers 500/650ml, wines 375/750ml, breezers/shotguns, and 90ml packs (`Oaksmith Gold Pet`, `Warfield 90ml pet`, `Blender Pride 90ml`, `Oaksmith Silver Pet`). Not poured → no peg rows expected.
- **Category taxonomy**: peg rows sit in IMFL / MML / Wines / Fermated Laquors / Mild Laquor — matching the report chips.

## Rerun

```powershell
Copy-Item "$env:APPDATA\samindra\clients\hotel-deepali\samindra.db" "$env:TEMP\hb-audit.db" -Force
node scripts\_audit_bar_pegs.js  "$env:TEMP\hb-audit.db"   # family ladder map
node scripts\_audit_bar_pegs2.js "$env:TEMP\hb-audit.db"   # P1/P2/P3 integrity
```
