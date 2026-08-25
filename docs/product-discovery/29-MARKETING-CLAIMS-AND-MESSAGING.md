# 29 — Marketing Claims & Messaging

**Confidence:** High (every claim mapped to a verified source)

> Source: All previous product-discovery docs, especially `02-COMPLETE-FEATURE-INVENTORY.md`, `25-GAP-ANALYSIS-AND-MISSING-FEATURES.md`, `26-PRODUCT-STRENGTHS.md`

---

## 1. Approved marketing claims (verified)

These claims can be used on the website, brochures, ads, and sales decks.

### Core positioning
- **"HotelBarDost is a Windows desktop POS and operations system for Indian bars, restaurants, and bar-restaurants."**
- **"Built in India, for India — with GST, liquor excise, peg billing, and Khata built in."**
- **"Works completely offline — no internet, no cloud, no subscriptions."**

### Feature claims
| Claim | Evidence |
|---|---|
| "Generate bills in under 5 seconds" | `TablesPOS.jsx` one-click bill generation, `billing.js:11-324` |
| "Automatic GST and excise split on every bill" | `TablesPOS.jsx:866-873`, `billing.js:1748-1778` |
| "Bottle-to-peg stock auto-deduction" | `billing.js:183-242` |
| "FLR 1/A and FLR-4 excise registers with PDF export" | `excise.js:105-727` |
| "Khata (customer credit) with partial payment collection" | `billing.js:1135-1306` |
| "Shift-based cash reconciliation" | `shifts.js:44-111` |
| "5 user roles: owner, manager, cashier, kitchen, bar" | `database/schema.js:20` |
| "Dual-location automated backups" | `backup.js:23-84` |
| "90+ Indian liquor brands pre-seeded" | `db.js:258-335` |
| "English + Marathi interface" | `translations.js`, `langStore.js` |
| "Windows thermal printer support (58mm and 80mm)" | `billing.js:1606-1808` |

### Benefit claims
| Claim | Evidence |
|---|---|
| "Save hours on excise register preparation" | PDF export vs manual entry |
| "Reduce liquor stock shrinkage" | Auto peg-to-bottle deduction |
| "Close every shift with confidence" | Expected vs actual cash reconciliation |
| "Never lose your data" | Triple backup + corruption recovery |
| "Run your business without internet" | Fully offline desktop app |

### Commercial claims
| Claim | Evidence |
|---|---|
| "₹4,000 annual maintenance" | `help.js:23`, `ADMIN_GUIDE.md:6`, `INSTALLATION_GUIDE.md:340` |
| "2-day free trial" | `license.js:8` (`TRIAL_DAYS=2`) |
| "Machine-bound perpetual license" | `license.js`, `machineId.js` |

---

## 2. Claims to AVOID (not supported)

These must NOT appear in marketing materials.

### Functionality not to claim
- ❌ "Cloud-based POS" — it is desktop/offline
- ❌ "Multi-terminal / multi-counter" — single-terminal only
- ❌ "Mobile app" — no mobile app
- ❌ "KOT kitchen display system" — KOT not integrated, only history views
- ❌ "Live bar ticket queue" — bar orders not integrated into billing flow
- ❌ "Split bill / table transfer" — not supported
- ❌ "Refunds / returns" — not supported
- ❌ "Online ordering (Zomato/Swiggy)" — no network integration
- ❌ "Customer loyalty / CRM" — no customer master
- ❌ "Email/SMS receipts" — no email/SMS integration
- ❌ "Auto-update" — not supported
- ❌ "Cloud backup" — backups are local only
- ❌ "Recipe / food cost tracking" — not supported
- ❌ "CGST/SGST/IGST split" — single rate only
- ❌ "Government-certified excise reports" — generates formats, not certified

### Pricing not to claim
- ❌ "₹14,000 annual maintenance" — stale figure (some docs); correct is ₹4,000

### Technology not to claim
- ❌ "SaaS" — not subscription SaaS
- ❌ "Web app" — desktop only
- ❌ "Runs on Mac/Linux" — Windows only

---

## 3. Suggested taglines

### Primary options
1. **"Billing, stock, and excise — built for Indian bars and restaurants."**
2. **"The offline POS made for Indian bar-restaurants."**
3. **"Peg-to-bill. Tax-to-receipt. Stock-to-closing. Simplified."**

### Supporting taglines
- **"No internet. No subscriptions. Just your POS."**
- **"Excise registers in minutes, not days."**
- **"Know your stock. Know your cash. Know your business."**
- **"Marathi + English. Made for Maharashtra."**

---

## 4. Website page skeletons (from this knowledge base)

### Homepage
- Hero: "India's offline POS for bars & restaurants"
- 3 benefits: Fast billing, excise compliance, no internet
- Social proof: trusted by X venues (if available)
- CTA: "Start 2-day free trial" / "Call 8421470722"

### Features page
- POS & Billing
- Liquor stock & peg billing
- GST & excise
- Khata
- Shifts
- Reports
- Backup

### Pricing page
- ₹4,000/year maintenance
- One-time activation (contact support)
- 2-day trial
- Phone/WhatsApp: 8421470722

### Industries / Use cases
- Bars
- Restaurants
- Bar & restaurants
- Pubs

### Why HotelBarDost
- India-specific
- Offline
- Affordable
- Local support

---

## 5. SEO keywords (verified relevance)

### Primary
- Indian restaurant POS
- Indian bar POS
- Bar and restaurant management software India
- Offline POS India
- Marathi POS
- Excise register software India
- FLR 1/A software
- FLR-4 software
- GST billing software for restaurants
- Peg billing software

### Secondary
- Liquor stock management
- Khata management software
- Thermal printer POS
- Cashier software restaurant
- Shift reconciliation restaurant
- Bar stock management
- Kitchen stock management
- Restaurant billing software Maharashtra
- Pune restaurant POS
- Mumbai bar POS

### Negative keywords (to avoid)
- Cloud POS (not cloud)
- Online POS (not online)
- Multi-terminal POS (not multi-terminal)
- SaaS restaurant software (not SaaS)

---

## 6. Sales deck structure

1. **Slide 1:** Title + tagline
2. **Slide 2:** The problem (manual billing, excise, stock)
3. **Slide 3:** The solution (HotelBarDost overview)
4. **Slide 4:** Key features (5-6 bullets)
5. **Slide 5:** Who it’s for (target customer)
6. **Slide 6:** How it works (POS workflow)
7. **Slide 7:** Excise compliance (FLR 1/A + FLR-4)
8. **Slide 8:** Liquor management (peg-to-bottle)
9. **Slide 9:** Cash control (shifts)
10. **Slide 10:** Data safety (backups)
11. **Slide 11:** Pricing (₹4,000/year, trial)
12. **Slide 12:** Support (phone/WhatsApp/email)
13. **Slide 13:** CTA (call 8421470722)

---

## 7. Customer-facing FAQ

### Q: Does HotelBarDost need internet?
A: No. HotelBarDost runs completely offline on your Windows PC.

### Q: Can I use it on multiple computers?
A: HotelBarDost is designed for one computer per outlet. Each activation is machine-bound.

### Q: Does it work on Mac?
A: No. HotelBarDost is Windows-only.

### Q: How much is the annual maintenance?
A: ₹4,000 INR per year. Activation cost is quoted by support.

### Q: Can I print kitchen/bar tickets?
A: Currently, HotelBarDost shows kitchen and bar order history. Live KOT/bar ticket printing is not yet available.

### Q: Is the excise register legally valid?
A: HotelBarDost generates FLR 1/A and FLR-4 style excise registers. You should verify the output matches your state excise department's current template.

### Q: What happens if my PC crashes?
A: HotelBarDost creates automatic backups in two locations and can auto-restore from a valid backup when you reinstall.

### Q: Is there a trial?
A: Yes, 2 days full-featured trial.

---

## Confidence

| Category | Confidence |
|---|---|
| Approved claims mapped to source | High |
| Claims to avoid (from gap analysis) | High |
| Pricing claims | High |
| Taglines | Medium (creative, not verified) |
| SEO keywords | Medium (inferred) |
| FAQ answers | High |
