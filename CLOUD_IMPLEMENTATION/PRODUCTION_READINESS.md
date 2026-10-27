# PRODUCTION READINESS — what to do NOW (Sarovar pilot path)
hotelbardost-app · 2026-10-27. Audit-only; no code in this doc.
Portal = separate track (see `PORTAL_REPO_PROMPT.md`) — it proceeds after this app is live.

## Verdict

**Implementation-complete ≠ production-ready.** Everything below is the ordered work
between "code is done and tested" and "safe on the Sarovar host." Nothing here is
blocked — every item is a code/ops action we own, except 4 owner decisions.

---

## P0 — must finish BEFORE the Sarovar pilot

These are the items that could lose money/data or lock the owner out on day one.

| # | Action | Why | Effort |
|---|---|---|---|
| 1 | Fix `license:getStatus` false-expired race (App.jsx 5s → retry-once / last-good) | Slow machine → Activation screen, owner locked out with a valid key. The Oct-1 incident proved this is real, not theoretical. | XS |
| 2 | Rotation guard: skip files referenced by non-terminal `cloud_uploads` during backup rotation | A queued snapshot can be deleted before it uploads → silently orphaned archive. | S |
| 3 | `backup:restore` client-binding check (settings client-id marker; warn/block mismatch) | Restoring the wrong client's DB swaps identity + bill continuity silently. | S |
| 4 | Verify `flushDbNow()` at every money/close commit (billing complete, void, shift close, recon apply) | Write-behind window is 15s; money must never sit in it. | S (verify) |
| 5 | Live paired-agent upload smoke on a test installation — then on Sarovar (authorized) | RPC contract is e2e-proven; the in-app `outbox→uploader→archive` path has never run against a real pair. Must prove before trusting cloud backups. | op |
| 6 | One-time expense-attachment backfill (lazy `embedAttachment` channel) | Disk-only legacy photos aren't inside the DB → not in any archive. | XS |
| 7 | Pilot pre-flight: full backup of live sarovar DB + `expense-bills/` + registry export, verify restore on a copy | Baseline before any change. | op |
| 8 | Apply v73+v74 to the Sarovar DB (verified clean on a copy — v72→v74) | Required for outbox + recon tables. | op |
| 9 | Recon UI screen (minimal: status + preview + apply + rollback via `api.recon.*`) | Owner literally cannot run reconciliation without it — it's a required deliverable. | M |
| 10 | Backup-status strip on Settings card (render `getStatus().uploads`) | Owner needs "is my data safe?" without SQL. | S |

## P1 — right after pilot (days, not weeks)

- **Report whitelist parity** — review + add `paymentMethods`, `topProducts`,
  `categoryRevenue`, `inventoryValue`, `liquorMargin`, `rateChanges`,
  `exportCSV`, `expenses:*`, `purchases:*`, `excise:*` to `jobs.js` (size+PII check each)
- **`recon:getStatus` cloud channel** — portal/dashboard recon visibility
- **Archive materializer + `portal_archive_report`** — historical reports (portal dep)
- **`admin_disable_member` + `business_members.status`, `profiles`, member audit RPC** — portal admin UX
- **SSE token out of URL query** — token leaks into proxy/log paths

## P2 — scheduled, not urgent

- **Paise-integer money migration** — float drift is masked today, accumulates over years; do as its own migration phase with a data-reconciliation pass
- **Lineage feature-detect** — auto-patch `waiter`/`inactive` CHECKs on DBs that skipped those migrations
- **audit_log / agent_events lazy prune** — add to the `agent_poll` lazy path or admin job
- **Storage + signed-URL archive delivery** — when archives grow / per-day data justifies
- **Plaintext-PIN force-hash on verify** — for any DB that skipped v61

---

## Pilot runbook (exact order on the Sarovar host)

1. Full backup: DB + `expense-bills/` + registry export → verify restore on a copy
2. Kill the app, confirm clean shutdown (`flushDbNow` on quit)
3. Apply migrations v73+v74 (pre-upgrade backup already auto-taken by init)
4. Relaunch, confirm `schema_version = 74`, bills/payments/khata/inventory totals match baseline
5. Pair installation (minted code) → `cloud:getStatus` = online
6. Close a test shift → watch `cloud_uploads` pending→uploading→acked
7. `node scripts/_archive_verify.js` → `verified` (then `--restore-drill` → `restore_validated`)
8. Restore drill on a disposable copy — integrity + totals match
9. `recon_enabled='true'` → `recon:preview` → owner-PIN `recon:apply` → confirm audit + rollback works
10. Attachments: run the lazy backfill; confirm `attachment_blob IS NOT NULL`

## Owner decisions still open (blocks 4 items)

- Encryption key escrow (gate: `cloud_backup_encryption`)
- Khata + non-TP display on portal
- Archive retention length (default: keep all — quota risk in ~8 months)
- Price-reset scope confirm (`menu_items.price` untouched by design)

## Separate track (not this release)

Portal frontend — full spec in `PORTAL_REPO_PROMPT.md`; backend contract live.
Handed to external dev; don't block the Sarovar pilot on it.

## Definition of "production-ready now"

P0 items 1–10 complete, pilot steps 1–10 pass on the live host, owner decisions
recorded. At that point the POS is live with durable cloud backups + verified
recon; portal work starts in parallel.
