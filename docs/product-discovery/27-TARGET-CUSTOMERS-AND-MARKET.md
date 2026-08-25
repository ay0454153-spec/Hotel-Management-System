# 27 — Target Customers & Market

**Confidence:** High (verified against product features, settings, docs, and code-level evidence)

> Source: `package.json:2-4`, `docs/USER_GUIDE.md:9-30`, `database/schema.js` (liquor/excise/Khata), `src/translations.js` (Marathi), `electron/ipc/excise.js` (FL-III/FL-BR-II/CL-III)

---

## 1. Primary target market

### Geographic
- **India** — explicitly designed for Indian tax and excise compliance
- **Maharashtra** — Marathi language support indicates primary focus
- **Maharashtra-adjacent states** — English UI covers all India; excise formats (FLR 1/A, FLR-4) are widely used

### Business type
- **Bars** — liquor-focused establishments
- **Restaurants** — food-focused establishments
- **Bar & Restaurants** — combined liquor + food (the primary target)
- **Pubs and lounges** — with table service
- **Permitted liquor outlets** — operating under FL-III / FL-BR-II / CL-III excise licences

### Business size
- **Small to mid-size** — single-terminal operation
- **Single location** — no multi-branch support
- **Daily revenue:** ₹5,000 - ₹100,000+ (estimated based on feature scope)
- **Staff:** 2-15 (owner + manager + 1-3 cashiers + kitchen + bar)

---

## 2. Customer personas

### Persona 1: The Owner-Operator
- **Who:** Owns and operates a small bar-restaurant (10-30 tables)
- **Role in system:** Owner (full access)
- **Pain points:**
  - Manual bill calculation errors
  - Liquor stock shrinkage (no peg-to-bottle tracking)
  - Excise register preparation takes days each month
  - Cash discrepancies at end of day
  - Cannot trust staff with full access
- **What they want:**
  - Accurate billing with tax split
  - Automatic liquor stock deduction
  - One-click excise register export
  - Cash reconciliation per shift
  - Role-based access for staff
- **Decision factors:** Price, ease of use, data safety, support availability

### Persona 2: The Manager
- **Who:** Manages day-to-day operations for the owner
- **Role in system:** Manager (all except Settings/Backup)
- **Pain points:**
  - Menu changes require owner involvement
  - Stock adjustments are manual and error-prone
  - End-of-day reporting takes too long
  - Khata collections hard to track
- **What they want:**
  - Quick menu management
  - Stock movement audit trail
  - One-page end-of-day report
  - Khata collection tracking

### Persona 3: The Cashier
- **Who:** Front-line staff handling orders and payments
- **Role in system:** Cashier (POS, Tables, Khata, Reports)
- **Pain points:**
  - Slow billing during rush hours
  - Calculating peg prices mentally
  - Managing held orders
  - Handling Khata for regular customers
- **What they want:**
  - Fast table-to-bill flow
  - Auto-calculated peg prices
  - Hold/resume orders
  - Easy Khata billing and collection

### Persona 4: The Kitchen Staff
- **Who:** Cooks who need to know what to prepare
- **Role in system:** Kitchen (Kitchen Orders only)
- **Pain points:**
  - Verbal orders get lost
  - No visibility of what's been ordered
- **What they want:**
  - Clear list of ordered food items
- **Limitation:** HotelBarDost shows kitchen order **history**, not a live KOT queue

### Persona 5: The Bartender
- **Who:** Prepares drinks at the bar counter
- **Role in system:** Bar (Bar Orders only)
- **Pain points:**
  - Peg calculations
  - Counter stock management
- **What they want:**
  - Peg calculator
  - Counter stock visibility
- **Limitation:** HotelBarDost shows bar order **history**, not a live bar ticket queue

---

## 3. Why customers choose HotelBarDost

### Functional fit
1. **Peg-size billing** — most generic POS systems don't handle Indian peg measurements
2. **Food/liquor tax split** — Indian tax treatment requires separate GST and excise
3. **Excise register generation** — FLR 1/A and FLR-4 formats save days of manual work
4. **Khata** — Indian credit practice not covered by Western POS
5. **Marathi UI** — staff who prefer Marathi can use it comfortably

### Economic fit
1. **₹4,000/year maintenance** — affordable for small businesses
2. **No subscription** — one-time activation, no recurring SaaS fees
3. **No per-transaction fees** — unlimited bills
4. **Runs on existing PC** — no expensive hardware
5. **Offline** — no internet costs

### Operational fit
1. **Single-terminal** — matches small venue layout
2. **Offline** — works in areas with poor connectivity
3. **Quick setup** — 10 minutes to first bill
4. **Auto-seed** — 90+ liquor brands pre-loaded
5. **Local support** — phone/WhatsApp in Indian timezone

---

## 4. Why customers might NOT choose HotelBarDost

### Functional gaps
1. **No live KOT/bar queue** — kitchens needing display system will look elsewhere
2. **No table transfer/merge/split** — common restaurant workflow missing
3. **No split payments** — customers who split bills can't be accommodated
4. **No refunds** — returns can't be processed
5. **No multi-terminal** — venues with multiple counters can't use it
6. **No cloud/sync** — owners can't check reports from home

### Technical gaps
1. **Windows only** — Mac/Linux users excluded
2. **No mobile app** — can't take orders tableside
3. **No auto-update** — manual update process
4. **No cloud backup** — data stays on one PC

### Business gaps
1. **No customer master** — can't do CRM or loyalty programs
2. **No supplier balances** — can't manage accounts payable
3. **No recipe-level costing** — food cost is manual
4. **No online ordering integration** — can't accept Zomato/Swiggy orders

---

## 5. Market sizing (qualitative)

### Total Addressable Market (TAM)
- India has ~500,000+ licensed liquor-serving establishments (bars, restaurants, pubs)
- Maharashtra alone has ~50,000+ (estimated)
- Growing ~5-10% annually

### Serviceable Addressable Market (SAM)
- Establishments with:
  - Windows PC (or willing to buy one)
  - Single counter/terminal
  - Need for excise compliance
  - Revenue ₹5,000+/day
- Estimated: ~100,000-200,000 across India

### Serviceable Obtainable Market (SOM)
- Maharashtra + adjacent states
- Marathi-speaking operators
- Small-to-mid bars and restaurants
- Estimated: ~10,000-30,000

---

## 6. Competitive landscape (qualitative)

### Direct competitors (Indian bar/restaurant POS)
- **Petpooja** — cloud-based, multi-terminal, subscription
- **SlickPOS** — cloud-based, multi-terminal
- **Posist** — enterprise, cloud-based
- **Restroworks** — enterprise, cloud-based

### Indirect competitors
- **Manual registers** — paper-based (still common in small venues)
- **Excel sheets** — semi-manual
- **Generic POS** (Tally, etc.) — not bar-restaurant specific

### HotelBarDost differentiation
| Factor | HotelBarDost | Cloud competitors |
|---|---|---|
| Deployment | Offline desktop | Cloud/web |
| Pricing | ₹4,000/year | ₹500-2000/month |
| Internet | Not required | Required |
| Multi-terminal | No | Yes |
| Peg billing | Yes | Varies |
| Excise FLR 1/A | Yes | Varies |
| Khata | Yes | Varies |
| Marathi | Yes | No (usually) |
| Data ownership | Local | Cloud (vendor-controlled) |

---

## 7. Customer journey

### Awareness
- Word of mouth (other bar owners)
- Support contact (HotelBarDost: 8421470722)
- Local advertising (if any — not found in repo)

### Evaluation
- 2-day trial (full functionality)
- Phone/WhatsApp demo with support
- Installation on existing PC

### Purchase
- Contact support with Machine ID
- Pay activation fee (amount not in repo — contact support)
- Receive activation key
- Enter key → activated

### Onboarding
- 6-step setup wizard
- Auto-seed tables + menu + liquor brands
- Configure tax rates, printer, excise licence
- Start billing

### Support
- Phone: 8421470722 (HotelBarDost)
- WhatsApp: 8421470722
- Email: hotelbardost@gmail.com
- Hours: 9 AM - 10 PM
- Annual maintenance: ₹4,000

### Renewal
- Annual maintenance payment (₹4,000)
- No automatic renewal mechanism in software
- Manual process via support

---

## 8. Customer success metrics (inferred)

Based on features, success would look like:
- Daily bills processed
- Excise registers exported monthly
- Shifts closed with low variance
- Khata collections tracked
- Backup frequency
- Inventory accuracy (stock matches physical count)

**NOT FOUND:** No in-app analytics, no usage tracking, no success metrics dashboard.

---

## Confidence

| Finding | Confidence |
|---|---|
| Target: Indian bars/restaurants | High |
| Primary geography: Maharashtra | High (Marathi support) |
| Business size: small-to-mid, single-terminal | High |
| 5 personas (owner, manager, cashier, kitchen, bar) | High |
| Differentiation: offline, peg billing, excise, Khata, Marathi | High |
| Pricing: ₹4,000/year, no subscription | High |
| Market sizing | Low (estimates, not from repo) |
| Competitive landscape | Low (general knowledge, not from repo) |
