# Seed Separation Repair Plan — Per-Client DBs + New-Client Demo (2026-11-06)

Read-only audit output. **No code changed.** Builds on `SEED_INSTALLER_AUDIT.md`.

## The problem (confirmed end to end)

There is **one** bundled seed — `resources/seed/samindra.db` → packaged to `resources/seed/samindra.db` in every installer (`package.json` extraResources). On first launch (`database/db.js` ~2351):

```
mode.json absent → lanMode='host' → initDb()
  getDbPath() → client.json absent → key='default'
    → %APPDATA%\samindra\clients\default\samindra.db
  absent → fs.copyFileSync(resources/seed/samindra.db → that path)
  → migrations v26→v99
```

Which DB gets loaded = **whatever file sits in `resources/seed/` at build time.**
Today that file is the **Nashik / Deepali-lineage catalog** (776 menu, 571 inv, v26, `auto_seeded=true`, 0 users, 40 tables).

Two consequences:

- **Sarovar build** → client gets the old client's menu, prices, tables — not Sarovar data.
- **New/fresh client** → gets the same old catalog *and* the built-in demo (`runAutoSeed`, 19 starter food items) **never fires** because `auto_seeded='true'` is baked into the seed. There is no clean-demo path at all today.

## DB state probes (this box, `_audit_seed_flags.js`)

| | repo-seed | sarovar-live | prince |
|---|---|---|---|
| auto_seeded | true | true | true |
| users | 0 | **2** | 1 |
| suppliers | 0 | **11** | 0 |
| stock_movements | 0 | **100** | 48 |
| orders | 0 | **13** | 30 |
| shifts | 0 | **2** | 3 |
| tables | 40 | 56 | 15 |
| activation_key | unset | blank | SET |

Notes:
- Seed = blanked operational shell (no users/orders/movs) but **full client catalog** — it looks "clean" while smuggling another hotel's data. That's the trap in the current setup.
- Sarovar `installation_id`/`cloud_business_id` probe returned unset under those key names — pairing may live under a different settings key or table; re-verify the exact pairing rows before baking it as seed (portal agent pairing collision risk if a second machine reuses the same ID).
- `settings.activation_key` blank in sarovar DB is fine — client PC activates with its own machine-bound key (registry fallback self-heals on same-machine reinstalls).

## LAN mode — already separate, no work needed

Same installer supports extra terminals with **no DB at all**: `%APPDATA%\samindra\mode.json` `{"mode":"client","host":"http://<host-ip>:4077"}` → `initDb` skipped entirely (`main.js` ~358), all data via host. Only the *host* machine needs the seeded DB.

## Repair design — two seed flavors, pick at build time

```
resources/seed/
  demo.db      → NEW-CLIENT installer (neutral demo, auto_seeded=false
                 OR curated demo catalog)
  sarovar.db   → Sarovar installer (client's real DB, cleaned)
  prince.db    → future Prince build
```

**Build-time selection** (matches MULTI_CLIENT_PLAN "seed file is branch-owned"):
- Each client branch keeps its own `resources/seed/samindra.db` — the file name stays identical so `db.js` and `extraResources` need zero changes. Swap = file copy before `npm run build`.
- `main`/product branch carries `demo.db` as `samindra.db` → any unsigned/new-client delivery is demo-safe by default.
- Guard: pre-build check (`node _audit_seed_identity.js`) prints the seed identity — fail the build if the seed restaurant_name/district doesn't match the branch's client. Cheap tripwire against shipping the wrong DB again.

**Demo seed for new clients** — two ways (decide before building):
- **Minimal**: take current seed, wipe `menu_items`/`menu_item_prices`/`inventory_items`/`recipes`/`external_id`/tables→generic, set `auto_seeded` unset/false → first launch runs the built-in `runAutoSeed` demo (19 items). Zero new code.
- **Curated**: a real demo catalog (generic liquor brands + food, no client brands) — better first impression, more work; can be built from a scratch DB via the normal UI and exported.

## Sarovar delivery — immediate path

**DECIDED (user, 2026-11-06): ship the Sarovar DB fully intact — all bills, orders,
shifts, movements stay. No wipe, no cleanup. The only action is making
`resources/seed/samindra.db` BE this DB; the init auto-seed does the rest.**

DB verified complete (`_audit_sarovar_seed_check.js`): SAROVAR BAR AND RESTAURANT,
schema v99, 1149 menu (1148 priced) / 9180 price rows / 14 cats / 550 inv
(320 liquor, 59 stocked) / 11 suppliers / 56 tables / 2 users / 11 bills /
13 orders / 100 movements. No foreign-client names in settings.

1. Rename current `resources/seed/samindra.db` → `samindra.old-nashik-seed.db`
   (kept aside; extraResources bundles only the exact filename `samindra.db`).
2. Copy `%APPDATA%\samindra\clients\sarovar\samindra.db` → `resources/seed/samindra.db`.
3. Rebuild installer → verify packaged seed hash = live DB hash → deliver.
4. On client PC: install → first launch seeds `clients/default/` with Sarovar data → activation prompt (machine-bound key — generate theirs beforehand).

## New-client delivery — after seed split

- Product/main installer carries demo seed → fresh install gets demo (or empty + auto-seed), never another client's catalog.
- Onboarding a client = drop their prepared `.db` into `clients/<key>/` + `client.json` `{"active":"<key>"}` before first launch (no UI needed today), or future: first-run client picker (`listClients`/`setActiveClientKey` already exist in db.js; the clients IPC/switcher from the other lineage isn't wired on this branch — port when multi-client UI lands).

## Open decisions for you

- Wipe sarovar orders/bills/movements/shifts in seed, or ship them?
- Curated demo catalog vs minimal empty+auto-seed for new clients?
- Keep seed-swapping manual per build, or want a `seed:sarovar` / `seed:demo` npm script (code change — later)?
