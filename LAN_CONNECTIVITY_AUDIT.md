# LAN Connectivity + Build Audit — hotel-vishwa

Date: 2026-12-05 · Branch: `hotel-vishwa` · Client DB: `clients\hotel-vishwa\samindra.db`

---

## 1. Build audit — installed `HotelBarDost Setup 1.0.0.exe` (built 2026-12-04 20:34)

Verified **inside the packaged asar** (not just source):

| Feature | Evidence in build | Status |
|---|---|---|
| Phone auto host-rediscovery — saved-host /24 subnet sweep, adopts + saves answering host | `findHostOnLan`, `Searching this network…`, `Find host on this network` | ✅ shipped |
| Stranded-device subnet warning — Settings → Multi-PC card flags devices last seen on a different /24 | `last connected from a different network` banner text | ✅ shipped |
| Close-guard — closing the window with recently-active devices offers "Keep running" instead of killing the LAN server | `lanQuitConfirmed`, `Keep running` dialog strings | ✅ shipped |

All three committed on `hotel-nashik` (`ae8822f`) and pushed; `hotel-vishwa` pushed separately with the online-orders feature (`899ad46`).

## 2. Client DB state — hotel-vishwa

| Check | Result |
|---|---|
| `restaurant_name` | `hotel vishwa` ✅ |
| Schema version | 115 ✅ |
| `setup_complete` | true ✅ |
| Users | 1 — `ABHAY` / owner / active ✅ |
| Credentials | password `Abhay@123` + PIN `1234` — **both verified live over `/api/invoke` (real session tokens returned)** ✅ |
| Inventory / tables | 30 items / 8 tables ✅ |
| Bills, purchases, movements | 0 — clean seed ✅ |
| `lan_devices` | 2 rows ✅ |
| `cloud_*` settings | none — safe to pair on the venue PC (no shared-identity risk) ✅ |
| `client.json` | `{"active":"hotel-vishwa"}` ✅ |

## 3. The device-join issue — root-cause chain

**Reproduced live on this machine** while auditing:

- `http://127.0.0.1:4077/api/hello` → **answers** `{"mode":"host","host":"Raman17","maintenance":false}`
- `http://192.168.1.195:4077/api/hello` → **connection timed out** (`TcpTestSucceeded: False`)
- Port **is** listening: `0.0.0.0:4077 LISTENING` owned by `HotelBarDost.exe` (PID 67512)

Localhost works, LAN-IP dies → **inbound connections are filtered before they reach the app.** That is exactly what phones/tablets hit at the venue.

### Contributing findings

- **Wi-Fi is a phone hotspot** — SSID `Galaxy S24 Ultra 5425`, profile = **Public**. Phone hotspots commonly enable client isolation; a Public profile is also the strictest Windows firewall stance.
- **40+ stale firewall rules** exist for old products/paths (`HotelBarDost Lodging`, `Wine`, temp folders, `dist-electron\win-unpacked`). One valid rule does match the installed exe (`Programs\HotelBarDost\HotelBarDost.exe`, Allow, Private+Public) — yet inbound still dropped.
- **No port-based rule for TCP 4077 exists at all** — the app's own `Allow port 4077` button (`lan:openFirewall`) has never been run here, or it failed silently.
- **Adding the rule from shell failed: `Access is denied`** — needs elevation. The app button elevates properly; recommend clicking it.
- **Second product process** `hotelbardost_country_counter.exe` also runs — harmless but worth noting for multi-product firewall clutter.

### History corroborates

Backup DB `lan_devices` shows devices last connecting from `192.168.31.x` while this PC sat on `192.168.1.x` — a second network (Xiaomi-class router or another hotspot). Combined with today's hotspot/Public-profile drop: **the venue's connectivity failures are environmental (network/firewall), not application bugs.**

## 4. On-site fix order (what actually resolves it)

1. **Join all devices + POS PC to the same router SSID** — not a phone hotspot (host spots isolate clients by design).
2. **Set that network Private** on the POS PC: Settings → Network → Wi-Fi → properties → Private.
3. **In the app: Settings → Multi-PC → "Allow port 4077"** — creates the port-scoped inbound rule the program rules aren't reliably providing. (One click, elevates correctly.)
4. **Router admin: disable AP/client isolation** — especially Xiaomi "guest"/isolation toggles.
5. **Phones: reload the app** — the new build auto-sweeps the subnet when the saved host is dead; no manual host entry needed.
6. **Reserve the PC's IP by MAC in the router DHCP** — prevents the recurring stale-IP breakage.
7. Sanity check: phone browser → `http://<pc-ip>:4077/api/hello` → JSON = connected.

## 5. Open item

- The **app exits silently a few seconds after launch** intermittently on this dev machine (clean exit, no crash dumps, `LAN server on :4077` logged first). Possibly a stale single-instance lock after zombie processes — clears itself after a full kill. Watch on the venue machine; not yet root-caused.
