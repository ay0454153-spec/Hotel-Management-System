# Seed / Installer DB Audit — Sarovar Delivery (2026-11-06)

**Verdict: the installer we just built bakes the OLD seed (Deepali lineage), NOT Sarovar data.** Shipping `HotelBarDost Setup 1.0.0.exe` as-is gives the client a wrong catalog on first launch.

## Evidence

| Source | restaurant_name | menu | inv | bills | pegs | external_id | schema | district |
|---|---|---|---|---|---|---|---|---|
| `resources/seed/samindra.db` (repo) | (blank) | 776 | 571 | 0 | 523 | 243 | **v26** | **Nashik** |
| `dist-electron/win-unpacked/resources/seed/samindra.db` | (blank) | 776 | 571 | 0 | 523 | 243 | v26 | Nashik |
| `clients/sarovar/samindra.db` (live, this box) | SAROVAR BAR AND RESTAURANT | **1149** | **550** | 11 | 596 | 1147 | **v99** | **Chandrapur** |
| `clients/prince` | PRINCE BAR | 232 | 106 | 20 | 88 | 229 | v78 | — |

- MD5 of repo seed == MD5 of packaged seed (`1894B613…`) → the NSIS installer carries the repo seed byte-for-byte.
- Seed signature (776 menu / 571 inv / Nashik) matches the **Deepali lineage** seed documented in the multi-client plan — it is NOT Sarovar data and NOT a neutral catalog. Its 243 `external_id` rows are stale leftovers, not this client's Petpooja sync.
- Live Sarovar DB is current and verified: 1149 items, 1147 external_ids, 8 area tiers (`ac, ac1, counter, home_delivery, hut, lobby, parcel, restaurant`), 596 peg links, schema v99.

## What happens on the client's machine today (seed code path)

`database/db.js` initDb (~line 2349):
1. `getDbPath()` → `%APPDATA%\samindra\clients\<key>\samindra.db`; key = `client.json` `"active"` or `'default'` on a fresh install.
2. If that file is absent → **copies `process.resourcesPath/seed/samindra.db` into it** → runMigrations v26→v99 on top.

So a fresh install today = `clients/default/` seeded with the Nashik/Deepali-lineage catalog (wrong menu, wrong prices, no Sarovar peg links/tiers). The real Sarovar data only exists in `clients/sarovar/` on this dev box — it is never shipped.

## Delivery options (pick one before re-sending the setup)

- **Option A — bake the Sarovar DB as the branch seed (recommended, matches MULTI_CLIENT_PLAN "seed is branch-owned"):**
  copy live `clients/sarovar/samindra.db` → `resources/seed/samindra.db` (keep a copy of the old seed aside), rebuild installer. Fresh install lands the real Sarovar catalog/tiers/pegs at `clients/default/` and no client.json pre-drop is needed. Seed is already v99 → no migrations fire.
  - Caveat: the seed then carries live state — settings (restaurant identity, licence fields — fine, it's theirs), users/PINs (verify the intended PINs are in it), 11 test/real bills + stock_movements (decide: ship with, or wipe bills/movements/shifts first so day-1 starts clean), `installation_id`/cloud pairing keys (a second machine reusing the same installation_id may collide with the portal agent pairing — needs a wipe/regen decision).
  - `activation_key` in settings is machine-bound anyway — the client's PC activates with its own key; a stale key in seed is harmless but cleaner to blank.

- **Option B — installer + data-drop (no rebuild):**
  ship the current installer, then on the client PC **before first launch** create `%APPDATA%\samindra\clients\sarovar\samindra.db` from the live DB copy and write `%APPDATA%\samindra\client.json` `{"active":"sarovar"}`. initDb finds the DB, never touches the seed. Simpler build-wise but a manual step on-site — one missed folder and they boot into the Nashik catalog.

- **Option C — install then restore:** install, launch once (it seeds Nashik into `clients/default`), then use Backup → Restore with the Sarovar `.db`. Works (backup:restore accepts any valid DB) but leaves `default` naming and an extra reboot cycle — weakest UX.

## Also audit before shipping (not yet checked)

- **Client PC activation**: machine-bound key — generate the client's machineId key ahead of time or plan 7-day trial → activate on-site.
- **Cloud pairing**: live Sarovar DB has `installation_id` 4bbcdb8a… paired to hostname Raman17. If the client PC *is* Raman17, a fresh install must re-pair (new installation_id) or reuse — decide whether seed ships pairing rows blank.
- **Printer/driver**: TM-T82 driver files are in repo root, not bundled.
- **Bills/stock cleanliness**: if Option A, decide whether the 11 existing bills + test rows ship or get wiped for a clean day-1.

## Recommendation

**Option A** — swap the seed to the Sarovar DB (with the cleanup decisions above), rebuild, verify the packaged seed hash matches the live DB, then send. This branch (`sarovar`) owning the Sarovar seed is exactly the per-client convention already agreed in MULTI_CLIENT_PLAN.

Audit scripts: `_audit_seed_identity.js` (rerun any time to re-verify identities).
