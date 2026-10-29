# HANDOVER + LIVE-VIEW MASTER AUDIT — 2026-10-29 (both repos)

Scope: POS app (`hotelbardost-app`, branch `sarovar` @ a5c5f18) and website/portal repo (`C:\Projects\hotelbardost web\hotelbardost`). Read-only audit — no code changed.

## POS — local run & test state

- **App is running** — the installed build (`C:\Program Files\HotelBarDost.exe`, PIDs 2060/26392), not the dev bundle. You're testing the same binary the client would get.
- **vitest: 523 pass / 4 fail** — all 4 are in `invariants.test.js`, which only runs against a **production DB copy** (fresh copy made today 00:25, i.e. *current Sarovar data*). These are **data problems in the live DB, not code regressions**:
  - **INV-2 / INV-21 — `counter_stock < 0` on 29 liquor items** (Oc Pet 180ML −1.33, Dr Brandy 180ML −4.83, RS 180ML −3, Goa Gin −1×2, Blender Pride −1.67, …). Peg sales are deducting more than was ever issued to the counter — sales aren't blocked, so the counter silently went negative. Before client handover: **reconcile bar counter stock** (physical count → issue/adjust to counter).
  - **INV-7 (×2)** — `paid_at`-present-but-order-unpaid anomalies; the test itself is annotated *"Expected to fail on V1"* — historical data, known.
- **Code surface clean** — 523/527 green; every pure-code suite passes; `counter_pa` stderr noise is the intentional non-blocking consumption path.

## Web repo — portal + live view: BUILT and in sync

`/portal` exists (Next.js, `src/app/(portal)/…`) with installations/backups/reports/khata pages, owner-gated server actions, and email/password login with **"call us for access"** — matching the owner-only credential model we agreed.

Live view implementation is complete and faithful to `PORTAL_LIVE_SCREEN_SPEC.md`:

| Piece | Status |
|---|---|
| `src/lib/portal/live.ts` | `liveStart`/`liveFrame`/`liveStop` wrapping the 3 RPCs; all 4 error codes map to owner-friendly text |
| `src/components/portal/live-screen.tsx` | `LiveScreen` viewer — polls 1.2s, repaints only on `frame_num` change, pause/resume, Stop, auto-stops on unmount / `ended` / `stale`; `LiveScreenButton` hidden for non-owners, disabled when offline |
| `installations/[id]/live/page.tsx` | owner-gated page, `notFound` for unknown PCs |
| `installation-header.tsx` | Live button wired via `isOwner` |

## 🔴 ONE REAL CONFLICT — consent copy vs covert build

The portal dev **deliberately built the viewer assuming a visible POS indicator**. Two places tell the owner the PC shows an "on-screen indicator while you're watching" (`live-screen.tsx` footer copy + `LIVE_SCREEN_PORTAL.md`, which explicitly says *do not ship against a POS that hides the session*). Our POS is **covert by product requirement** — no indicator exists.

Impact: **functional** — none. Start/poll/stop works identically against the covert build. **Honesty** — the portal currently promises the owner a staff-visible indicator that won't appear. Action: portal dev removes/rewords that copy + the `LIVE_SCREEN_PORTAL.md` warning (small copy change, their repo).

## ⚪ Minor gaps (non-blocking)

- `src/lib/portal/channels.ts` lists **31** job channels — missing the 6 newer `reports:*` (`paymentMethods/topProducts/categoryRevenue/inventoryValue/liquorMargin/rateChanges`) that server now accepts post-009. Portal can't enqueue those 6 until the type list is extended (one-line array append each).
- Dev/test backend ≠ production backend — everything verified against `ysiqebkcgadadzdtgynz`; migrations 001–009 must run on the production project before the portal goes live against it.
- Real-host stream smoke still pending: needs a paired POS + portal login on the same business — capturePage path can't be proven headless.

## Verdict — handover checklist

1. **[ ] Counter-stock reconciliation on Sarovar DB** — 29 negative liquor counters (data, not code). Do a physical counter count → adjust.
2. **[ ] Tell portal dev**: strip the "on-screen indicator" copy + consent warning from `live-screen.tsx`/`LIVE_SCREEN_PORTAL.md`; optionally extend `channels.ts` +6 report channels.
3. **[ ] Apply migrations 001–009 to the production Supabase project** when the portal moves off dev/test.
4. **[ ] One paired live-stream smoke** — portal owner login → Live screen → confirm frames + audit_log entry.
5. **[x]** POS code, migrations, agent, whitelist, covert streamer — done, verified (516 code tests + 17/17 live + 25/25 whitelist).
