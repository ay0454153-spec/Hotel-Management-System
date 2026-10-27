# APP DEEP AUDIT — full system, function-by-function gaps
hotelbardost-app · branch sarovar · audited 2026-10-27 against live code + a
1-year operation lens (rotation, growth, crashes, concurrency). Prior phase
audits carried; this is the consolidated gap register. Severity: 🔴 blocks
production / 🟠 causes data or money harm over time / 🟡 degrade/annoy.

---

## 1. Database core (`database/db.js`)

- **Write-behind window** 🟠 — `saveDb()` marks dirty; disk write can lag up to
  `FLUSH_MAX_STALE_MS = 15s` (debounce 1.5s). Money/shift/backup commits call
  `flushDbNow()`, but non-flush writes (settings edits, mid-form state, KOT
  metadata) can lose ≤15s on power-cut. Options: UPS (hardware fix) · shorten
  max-stale to ~5s for POS-critical ops · audit that every payment/void/close
  path calls flushDbNow.
- **Money stored as REAL (float)** 🟠 — every `grand_total/subtotal/price/amount/
  rate/mrp` is `REAL`, arithmetic in JS. Float accumulation → paise drift on
  long-term reports and `-0.01` remainders on `total-paid` comparisons (code
  already guards with `Math.max(0,…)` — that's masking). Options: (a) migrate
  to integer paise across schema+service layer — big change, plan separately;
  (b) short-term: central `round2()` on every write + display — cheap, kills
  drift before it lands. Not blocking; schedule for a dedicated migration phase.
- **FK + integrity** ✅ — `PRAGMA foreign_keys=ON` post-init, integrity_check on
  open + pre-upgrade backup+auto-restore on migration failure.
- **Divergent lineage stamps** 🟡 — client DBs stamped at unrelated migration
  numbers (documented); runMigrations gates on `<= currentVersion` so a
  lower-numbered new migration is skipped. Rule already followed (v73/74 chosen
  above highest stamp) — keep verifying per-client stamps before every migration.
- **`writable_schema` CHECK-patching** 🟡 — v63/v65 patch table DDL in place to
  add `waiter`/`inactive` without rebuild; safe as written, but any DB that
  skipped them (lineage) still rejects those roles → waiter login / table
  deactivation can fail. Add a feature-detect + targeted fix at login/startup.

## 2. Billing & money (`billing.js`, `services/commercial/`)

- **Void/refund model** ✅ — BillService states unpaid/partially_paid/paid/
  refunded/voided; `voidBill` PIN-gated + `voided_by` stamp.
- **Khata** ✅ — outstanding = `max(0, grand_total - collected)`; payments are
  authoritative; multi-bill partial payment covered by tests.
- **Bill numbering** ✅ — `bill_sequences` canonical counter (v26 fixed the
  prefix bug); `cycle_restart_numbering` interlock added for recon.
- **Print-then-crash window** 🟡 — a just-paid bill whose receipt didn't print
  has reprint path — verify `getBillData` works post-void/reprint.
- **`license:getStatus` 5s race** 🟠 — App.jsx races the IPC against 5s and
  resolves `expired` on timeout → Activation screen on a slow machine even with
  a valid key (documented Oct-1 incident; DB-key workaround applied but the
  fallback path is unchanged). Fix: retry-once (uncapped) on race timeout, or
  cache last-known-good status. **This is the single most user-visible
  production hazard still open.**
- **Restore accepts any DB** 🟠 — `backup:restore` restores ANY valid .db with
  no client-binding check → restoring another client's DB swaps identity,
  activation, and bill continuity silently. Fix: bind a client-id marker
  (settings key) and warn/block on mismatch.

## 3. Stock & purchases (`services/stock`, `purchases.js`)

- **Negative-stock guards** ✅ — `allowNegative=false` throws on counter/store
  underflow; per spec sales never block on 0 (chips dim but tappable).
- **Stock mutations** ✅ — all writes via service; movements auditable.
- **Godown→purchase connect** ✅ — indent→supplier split→draft (v70 pins + UI);
  confirm stays manual in PurchaseHistory.
- **Purchase-to-stock** ✅ — confirm posts store_stock + movements.

## 4. Shifts & day-close (`shifts.js`)

- **Atomic close** ✅ — UPDATE+INSERT now one txn (this session).
- **Snapshot → enqueue** ✅ — enqueue after validated rename, non-fatal; orphan
  scan at startup.
- **Rotation vs pending uploads** 🟠 — local backup rotation can delete a
  snapshot still queued in `cloud_uploads` → uploader hits missing-file →
  orphaned; next close produces a new one but the *specific* snapshot is lost.
  Fix: rotation skips files referenced by non-terminal `cloud_uploads` rows.
- **Snapshot on non-close days** 🟡 — backups only at shift close; a crash with
  no prior close leaves no cloud snapshot. Acceptable for bar ops; note it.

## 5. Cloud backup + recon (built this session)

- ✅ outbox, resumable uploader, AES-GCM (gated), verified-archive gating,
  table-only rollback, cycle interlock, agent hardening — all tested.
- 🟠 **Archive storage growth** — `archives.data` bytea in-row; at ~1MB × 2
  snapshots/day ≈ 700MB/yr — blows past the 500MB free Postgres quota in ~8
  months. Fix: (a) move payloads to Storage + signed URLs (schema change), or
  (b) retention policy + prune. Decide before pilot.
- 🟠 **In-app uploader unproven** — RPC contract e2e-tested; the Electron agent
  path (`outbox → uploader → agent_archive_*`) hasn't run against a real paired
  installation. Live pairing smoke required.
- 🟡 **Encryption escrow undecided** — `cryptobox` gated OFF; encrypted archives
  can't be verified server-side until key-escrow is decided.

## 6. Reports (`reports.js`)

- ✅ `visClause` non-TP filter applied consistently across dashboard/sales/khata.
- ✅ 10 channels; 3 whitelisted for cloud (§ whitelist gap below).
- 🟠 **Cloud report-parity gap** — `paymentMethods`, `topProducts`,
  `categoryRevenue`, `inventoryValue`, `liquorMargin`, `rateChanges`,
  `exportCSV`, `expenses:*`, `purchases:*`, `excise:*` exist in-app but are
  NOT in `jobs.js` whitelist — portal can't render them yet. Each addition =
  security review (result size, PII).
- 🟡 **Timezone semantics** — all `localtime`; single-machine consistent; EOD
  boundary = local midnight. Acceptable; document for portal parity.
- 🟡 **Report source truth** — live reports hit the in-memory DB; archives are
  snapshots — documented parity/as-of behavior needed in portal copy.

## 7. LAN + Mobile waiter PWA

- ✅ LAN: beacon, token auth, policy whitelist, per-device revoke, host-only
  money paths, SSE live sync. Real-time on the shop network.
- ✅ PWA: SW `hbd-waiter-v10`, cache-first versioned assets, network-first
  navigations, offline order outbox + `request_hash` idempotency.
- 🟡 **SSE token in URL query** — flagged earlier; token can land in proxy/
  server logs. Fix: move token to a header/Auth param once touchpoints allow.
- 🟡 **Offline order retry dup** — covered by v60 request_hash; verify a
  double-tap + reconnect in live QA.

## 8. Users & security (`users.js`, `pinGuard.js`)

- ✅ bcrypt PINs (v61 hashes legacy plaintext in place), throttle + lockout in
  `pinGuard`, `findOwnerByPin` shared.
- ✅ Role CHECK extends `waiter`, `inactive`; FK-safe writable_schema patch.
- 🟡 Legacy plaintext PINs still verify — acceptable transition, but any DB that
  skipped v61 keeps them. Startup check could force-hash on first verify.

## 9. Expenses + attachments

- ✅ expense_bills dir; v72 embeds `attachment_blob` (in-DB → travels in every
  DB backup, cloud included); blob-first reads; lazy backfill channel exists.
- 🟠 **Legacy disk-only photos** — rows that never ran the lazy backfill have
  `attachment_path` only → not inside the DB file → not in any archive. Fix:
  run the backfill once during pilot, then it's self-maintaining.

## 10. Server-side ops

- ✅ agent_poll lazy-requeue (pg_cron absent), revoke-on-unpair, audit_log,
  member-checked portal RPCs — all applied+verified.
- 🟡 **audit_log / agent_events growth** — service-side rows grow unbounded;
  retention/prune job needed (pg_cron absent → add to agent_poll lazy path or
  a periodic admin job).
- 🟡 **storage → signed-URL** — deferred optimization, not required at ≤50MB.

## 11. Gap register (fix-order)

| # | Gap | Severity | Suggested fix | Effort |
|---|---|---|---|---|
| 1 | license:getStatus 5s false-expired | 🔴 | retry-once uncapped on race timeout / cache last-good | XS |
| 2 | license → reg.exe fallback hang | 🔴 | short-circuit on valid DB key (done); keep retry guard | — |
| 3 | rotation deletes queued snapshot | 🟠 | skip non-terminal cloud_uploads paths during rotation | S |
| 4 | 15s write-behind on power-cut | 🟠 | UPS + flushDbNow at every money/close commit (verify) | S |
| 5 | backup:restore accepts any .db | 🟠 | client-binding check + warn | S |
| 6 | archives.data in-row growth | 🟠 | Storage + signed-URL, or retention policy | M |
| 7 | REAL money columns drift | 🟠 | integer paise migration (separate phase) + central round2 now | L |
| 8 | report whitelist parity | 🟠 | review+add 7 channels (PII/size check each) | S |
| 9 | legacy disk attachments not in DB | 🟠 | run lazy backfill once at pilot | XS |
| 10 | lineage-skip waiter/inactive roles | 🟡 | feature-detect + targeted patch | S |
| 11 | recon UI screen missing | 🟠 | build screen (api.recon.* wired) | M |
| 12 | backup status UI missing | 🟠 | render uploads on Settings card | S |
| 13 | materializer + portal_archive_report | 🟠 | build worker + RPC | M |
| 14 | admin_disable_member / profiles / member audit | 🟠 | migrations + RPCs | M |
| 15 | live paired-agent upload smoke | 🟠 | authorized pairing test | op |
| 16 | SSE token in URL | 🟡 | header token | S |
| 17 | audit_log/events growth | 🟡 | lazy prune in agent_poll or admin job | S |
| 18 | SMTP for portal recovery | 🟡 | configure + verify | op |

## 12. What is SAFE (do not touch)

- Non-TP filtering, atomic shift close, atomic recon apply/rollback,
  bill-sequence counter, negative-stock guards, PIN bcrypt+throttle,
  cloud endpoint allowlist + revoke flow, LAN policy whitelist,
  outbox dedupe, archive sha256 + offset enforcement.
