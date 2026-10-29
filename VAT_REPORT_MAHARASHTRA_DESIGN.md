# Maharashtra VAT Report — Research & Design Spec
2026-10-29 — audit + web research. **No code yet.**

## 1. Verified Maharashtra rules (stateexcise.maharashtra.gov.in + mahagst.gov.in)

### Retail license types (the ones a POS sees)
| License | What it is | Pricing rule |
|---|---|---|
| **FL-II** | Vendor licence — retail sale of foreign liquor (wine shop). Ban on new grants | Sealed bottles at fixed/MRP-based price |
| **CL-III** | Retail sale of country liquor. Ban on new grants | Govt-fixed price, cannot exceed |
| **CL/FL/TOD-III** | Combined country + foreign liquor + toddy | Same fixed-price rules |
| **FL-III** | Hotel/restaurant + permit room (pour/serve on premises) | Menu/free pricing — no MRP cap |
| **E-2** | Temporary/one-day permit sale | Per-permit rules |

### VAT rates — MVAT Act 2002, Schedule D (liquor is OUTSIDE GST; stays under MVAT)
| Class | VAT rate | Since |
|---|---|---|
| Foreign liquor (IMFL, beer, etc.) | **50% of sale price** | 1.5.2011 |
| Country liquor | **50%** | 1.5.2011 |
| Liquor imported from outside India | **50%** | 1.5.2011 |
| Wine (retail, MRP rules apply) | **40%** | 1.1.2014 |
| Wine in bulk (no MRP rules) | **20%** | 1.1.2014 |
| Molasses / rectified spirit / ENA | 20% | 2008 |

Beer, RTD and breezers are **foreign liquor** under Bombay FL Rules → 50%, same as spirits.

### The "MRP+10" thing
Retail vendors (FL-II style) sell sealed IMFL bottles at **MRP + ₹10** permitted markup; **beer at flat MRP**. VAT then applies on that sale price — so the client's spec is exactly this Maharashtra pattern: hard-liquor taxable value = (MRP+₹10)×qty, beer = MRP×qty.

### MRP formula context (excise side, for reference)
Govt MRP = Manufacturing Cost × class multiplier + Sales Tax — e.g. IMFL ×5, mild beer ×3.75, fermented beer ×4.60, wine ×4 — the ST component inside MRP is why VAT is computed on the full sale price, not on top of "wholesale".

## 2. What exists in the app today

| Piece | Status |
|---|---|
| `inventory_items.mrp` | **219/319 liquor SKUs** populated (sarovar) |
| `excise_class` | `spirits`=286, `fermented`=22, `mild`=5, `wine`=7 — maps cleanly to VAT classes |
| `price_display_mode` | `'menu'|'mrp'` — billing policy already knows "charge MRP for sealed bottles" |
| `bill_items` | links `inventory_item_id`, stores `unit_price`, `peg_size_ml`, `bottle_size_ml` — join path to MRP exists |
| VAT report | **Nothing** — zero `vat` refs; tax_profiles are flat % on sale amount (CGST/SGST GST-model) |

## 3. Class mapping (sarovar data → VAT schedule)

| `excise_class` | n | VAT class | Rate | Price basis |
|---|---|---|---|---|
| `spirits` | 286 | Foreign liquor | 50% | MRP+₹10/bottle |
| `fermented` | 22 | Foreign liquor (beer/RTD) | 50% | MRP/bottle |
| `mild` | 5 | Foreign liquor (mild beer) | 50% | MRP/bottle |
| `wine` | 7 | Wine | 40% | MRP/bottle |
| (future `country`) | — | Country liquor | 50% | fixed price |

## 4. Open decision for client — basis toggle

Sarovar is a bar+restaurant (FL-III-ish) that also does counter sales. Client asked for a switch, so the report takes a **basis selector**:

- **Billed-price basis** — VAT on `unit_price` actually charged (correct for permit-room pours; also self-correcting if they already charge MRP+10)
- **MRP basis** — statutory view: sealed bottles recompute as (MRP+₹10)/(MRP) regardless of what was billed — for vendor-licence compliance reporting

## 5. What needs designing end-to-end

1. **Settings**: `vat_rates` per class (defaults above), `vat_basis` default, licence-type field for the letterhead (`excise_licence_type`: fl2/cl3/clfltod3/fl3)
2. **Basis engine**: per `bill_items` line → sealed-bottle qty × basis price; pegs/loose pours = billed price only (no statutory MRP basis exists for pours)
3. **Report panel**: date range → per-class blocks (qty, taxable value, VAT amount) + grand total + CSV export
4. **Gap flags**: SKU without `mrp` (100 liquor SKUs today) → line flagged "MRP missing — billed price used" instead of silently wrong

## 6. Client confirm-before-code list

- ₹10 flat markup (not +10%)? — v74 comment says ₹10; user phrasing matches
- Their licence form (FL-II vs CL/FL/TOD-III vs FL-III) → sets letterhead + default basis
- Wine split needed? (40% vs 50% changes the maths if wine sells)
- Peg VAT: billed-price basis only — confirm no counter-rule in their CA's practice
