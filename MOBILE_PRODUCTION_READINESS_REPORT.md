# Mobile POS + LAN — Production Readiness & Client Handover Report

Date: 26 Oct 2026 · Branch `hotel-deepali-app` @ `db78d86` (+ uncommitted work) ·
Live DB `clients/hotel-deepali` at schema v65.

Every finding below is backed by either a code citation or a measurement from
this session, plus external sources (listed at the end). Severity reflects
risk **for client handover**, not difficulty.

---

## 0. Verdict

The waiter app works end to end on the live host (14/14 e2e, device registry
live, 86/86 tests). It is **not ready to hand over yet**. Fix two blockers
first, then use the hardening plan below.

| # | Issue | Severity | Blocks handover? |
|---|---|---|---|
| 1 | Mobile app + device registry are **not in git** | CRITICAL | **Yes** |
| 2 | PWA over `http://<LAN-IP>` = not a secure context → service worker never registers on real phones | HIGH | **Yes (needs a real-phone test plus a decision)** |
| 3 | PIN + token sent in plaintext; global PIN throttle = lockout DoS plus slow brute force | HIGH | No, if the Wi-Fi controls in §3 are in place |
| 4 | `Access-Control-Allow-Origin: *` on the LAN API | MEDIUM | No |
| 5 | Electron 28 has been end-of-life since 10 Jun 2024, with sandbox and webSecurity off | MEDIUM (long-term HIGH) | No |
| 6 | DB growth (sql.js loads the whole DB into RAM) | LOW (measured) | No |
| 7 | Mobile app is English-only | Client decision | No |
| 8 | Manual QA gaps (Settings device list, real phone on Wi-Fi IP) | HIGH | **Yes** |

---

## 1. CRITICAL: the mobile app is not version-controlled

**Evidence:** `git status` lists these as untracked: `public/mobile/` (the
whole PWA), `electron/lan/devices.js` and `tests/mobile-pos.test.js`. These
files are modified but not committed: `database/db.js`, `database/schema.js`,
`electron/lan/{policy,server,tokens}.js` and `src/screens/Settings.jsx`. In
total there are 36 uncommitted paths.

**Why it matters:** this session already saw `public/mobile/app.js` corrupted
by something outside the session (the `DEVICE_ID` const went missing and
duplicate boot blocks were appended). Because the file was untracked, git
could not restore it, and it had to be rebuilt by hand. One more incident like
that during the client's service could break every phone.

**Fix (now, about 10 minutes):**
1. Commit in logical groups: (a) v63–v65 migrations + schema, (b) LAN device
   registry, (c) mobile PWA, (d) tests.
2. Push to `origin` and tag the handover build, e.g. `deepali-mobile-v1.0`.
3. Rule from now on: an installer is built only from a tagged, clean tree.

---

## 2. HIGH: the service worker will not register on real phones

**Evidence:** the PWA is served as `http://<host-ip>:4077/m/`
(`electron/lan/server.js` listens on `0.0.0.0`, and `lan:hostInfo` builds
`http://${ip}:4077/m/` URLs). Browsers only treat `https://`, `localhost` and
`127.x` as secure contexts. On a bare LAN IP:
- the service worker **does not register**, so there is no offline app shell;
- the app **cannot be installed** (no real "Add to Home screen" PWA install).

The e2e harness uses `http://localhost:4077`, which **hides this**. All of
today's green runs happen in the one context where the service worker does
work.

**What still works over plain HTTP:** ordering, sending, the localStorage
outbox and drafts, SSE and vibrate. The app code uses no secure-context-only
APIs: the device ID uses `Math.random` rather than `crypto.randomUUID`, and
the only `navigator.*` call is `vibrate`. So waiters can still work; they lose
the installed-app feel and page reload while the host is offline.

**Decision for the client:**
- **Option A (V1, recommended for handover):** accept a browser-tab app. Staff
  bookmark the URL or scan the Settings QR. Document that reloading the page
  needs the host to be up. Zero engineering.
- **Option B (long-term):** HTTPS on the LAN (see §3, Tier 3). This brings
  back service worker, install and offline shell, and also fixes the
  plaintext PIN.

**Required test before handover:** open the app on a real Android phone using
the Wi-Fi IP (not localhost). Run login → order → send. Then toggle the phone's
Wi-Fi off and on, and confirm the outbox drains.

---

## 3. HIGH: PIN and session security on the LAN

**Evidence:**
- PINs are exactly 4 digits (`ipc/users.js:26`, `ipc/auth.js:148`), which is
  10,000 possibilities.
- `auth:loginWithPin` is a public LAN channel
  (`lan/policy.js:22`, `ipc/operations.js:31`).
- The throttle is **one global scope**, `'pin_login'` (`ipc/auth.js:119`):
  after 5 failures, everyone is locked out for 30 s (`utils/pinGuard.js:19`).
- PIN and `Bearer` token travel over plain HTTP.

**What this allows:**
- **Lockout DoS:** anyone on the Wi-Fi can trip the lock every 30 s. That
  locks out all waiters, and also the desktop cashier's PIN idle-resume,
  because it uses the same channel and scope.
- **Brute force:** 5 tries per 30 s across 10,000 PINs is about 16.7 h for
  every PIN, or about 8 h on average for a chosen user, including the owner.
  It is slow and noisy, but feasible overnight.
- **Sniffing:** on a shared or open Wi-Fi, a PIN or token can be captured
  passively.

**Why "challenge-response" (the plan's option b) is not worth doing:**
- With a 4-digit PIN, a sniffed `nonce + H(pin, nonce)` can be brute-forced
  offline in milliseconds (only 10k candidates).
- `crypto.subtle` is unavailable on insecure origins, so a hand-rolled hash
  library would be needed.
- An attacker who can sniff plain HTTP can also **inject JavaScript** into the
  page and capture the PIN directly. Security StackExchange explains this
  limit for SRP and similar schemes in web apps.

Conclusion: only TLS or network isolation actually fixes this.

### Recommended tiers

**Tier 1 — before handover (operational, no code):**
- A **dedicated staff Wi-Fi** (WPA2/WPA3, password not shared with guests).
  The host PC and waiter phones connect only to it.
- Guest Wi-Fi on a separate SSID/VLAN with **client isolation**, so guests
  can never reach `:4077`.
- Change the owner PIN away from defaults. Give each waiter their own `waiter`
  role user (P1-1); never share the owner or cashier PIN.

**Tier 2 — code, about 1 day, do soon after handover:**
- **Per-user and per-device throttle** instead of the global scope. Use the
  key `pin_login:<userId>:<deviceId|ip>` with escalating backoff
  (30 s → 2 min → 10 min → 1 h). Desktop-local logins should never be locked
  by LAN failures.
- **Alert** on repeated failures. Use the existing activity/toast path on the
  host ("5 failed PIN attempts from device X").
- **Device approval gate (optional):** add `lan_devices.approved` and a
  Settings toggle "New devices need approval". Unknown phones can then not
  even try PINs. Plan P1-2 left room for this; the revoke half is already
  built.
- **CORS:** see §4.

**Tier 3 — long-term (about 3–5 days plus field testing): HTTPS on the LAN**
- On first run, the host generates a **local CA** plus a server certificate
  covering its LAN IPs, its hostname, and `.local`. The private key never
  leaves the PC.
- Settings → "Pair phone": a QR code to download the CA certificate, plus
  install steps for Android/iOS.
- Caveats from the research:
  - Android shows a persistent "network may be monitored" notice for
    user-installed CAs.
  - PWA features can degrade on some OEM builds.
  - The certificate has to be reissued if the host IP range changes.
- The Plex-style approach (public wildcard certificate plus magic DNS) needs
  internet access and a CA partnership. Tailscale needs an app on every phone
  plus internet. Neither suits an offline restaurant LAN.
- Pilot this on one site before rolling it out.

---

## 4. MEDIUM: wildcard CORS on the LAN API

**Evidence:** `electron/lan/server.js:177` sends
`Access-Control-Allow-Origin: *`.

**Risk:** any web page open in a browser on the same LAN can send requests to
`:4077`, for example to drive the PIN brute force above. Chrome 142+ now
blocks public sites from reaching private IPs without a Local Network Access
permission prompt. Other browsers (Samsung Internet, older Chromium WebViews,
Firefox) may not.

**Fix:**
- The PWA is same-origin, so it needs no CORS at all.
- The desktop client-mode renderer runs with `webSecurity:false`, so it also
  doesn't depend on these headers.
- Echo `Origin` only when it equals the host's own `http://<ip>:4077`, or
  drop the header entirely.
- Re-run the LAN test suites afterwards. This is about a 1-hour change.

---

## 5. MEDIUM → long-term HIGH: Electron 28 is end-of-life

**Evidence:**
- `package.json` pins `"electron": "^28.3.3"` (Chromium 120, Node 18).
- Electron supports only the latest three majors. 28.x reached EOL on
  **10 Jun 2024**; the current stable line is 45.x (Oct 2026).
- The app also runs with `no-sandbox`, `sandbox:false` and `webSecurity:false`
  (`electron/main.js:4,54,133,135`).

**Risk today:** low to moderate. The renderer only loads local app code; it
does not browse the web. But any XSS-style bug, for example in rendered
menu/customer text, runs with a 2+ year unpatched Chromium and sandboxing off.

**Long-term fix (separate project, about 2–4 days plus regression testing):**
- Upgrade to a supported Electron (45.x).
- Re-test printing (thermal), the activation `reg.exe` path, backups and the
  preload/LAN queue.
- Then try re-enabling `webSecurity`, and the sandbox wherever the preload
  allows it.
- Windows 7/8 are already unsupported since Electron 23, so this adds no new
  OS constraint.
- Bonus: Electron 35+ ships `node:sqlite` (see §6).

---

## 6. LOW (measured): database size and growth

**Measured on live data:**

| Client | Size | Data |
|---|---|---|
| hotel-deepali | **0.67 MB** | 130 orders, 375 order items, 87 bills, 311 stock movements (4 Jul → 26 Oct 2026) |
| prince | 0.42 MB | |
| sarovar | 0.84 MB | |

Projected: about 2 MB per year at Deepali's current volume. Even a site 20×
busier stays around 40 MB per year.

**How saving works:** `saveDb()` is debounced with a max-stale cap, and
`flushDbNow()` writes atomically (temp file → rename) at
`database/db.js:2178-2207`. Each flush rewrites the whole file, which takes
milliseconds at this size. sql.js's own docs say a native binding is
preferable for Electron because it avoids loading the full DB into memory.
That only starts to matter at tens to hundreds of MB.

**Decision:**
- **No archival or "close year" feature is needed** for the 6-month soak.
- Add monitoring now (small): log DB size plus flush duration at startup and
  daily, and warn in Settings if the file is over 50 MB or a flush takes over
  500 ms.
- **Long-term:** after the Electron upgrade (§5), move from sql.js to the
  built-in `node:sqlite`. That gives on-disk WAL with no full rewrite and no
  full RAM load, and no native build step, unlike better-sqlite3.
- Archival is only worth revisiting if monitoring ever trips.

---

## 7. Client decision: Marathi or Hindi on the waiter app

**Evidence:**
- Desktop supports `en`/`mr` (`src/store/langStore.js:9`, `src/translations.js`).
- `public/mobile/app.js` has every label inline in English.

**Options:**
- **(a)** Keep it English-only. Waiter screens are mostly numbers, item names
  and icons.
- **(b)** Translate about 80 core strings (tables, menu, send, bill, errors).
  Add a small `t()` lookup and a per-device language toggle on the login
  screen. Reuse the desktop's Marathi wording for consistency. About 1 day.

**Recommendation:** ask the Deepali floor staff. If anyone struggles with the
English labels during the pilot, do (b).

---

## 8. QA still required before handover

1. **Real phone on the Wi-Fi IP** (§2): log in, place an order, send, flip
   Wi-Fi off and on so the outbox replays, and request a bill.
2. **Settings → Mobile Waiter App → Connected devices:**
   - The list shows the phone.
   - **Revoke** makes the phone show the sign-in wall within one request.
   - **Un-revoke** lets it log in again.
3. **Waiter role:** create a waiter user, then confirm the Bills tab is hidden
   and payment is denied.
4. **Inactive table:** set a table inactive on the desktop. The v65 CHECK
   should accept it, and the phone should show it dimmed.
5. **Restart drill:** restart the host mid-service. Phones should show
   "offline", and queued sends should replay once the host is back.
6. **Backup/restore drill** on a copy of the client DB.

---

## 9. Handover checklist

- [ ] §1 committed, pushed, tagged; installer built from the tag
- [ ] §8 QA items 1–6 signed off on site
- [ ] Staff Wi-Fi separated from guest Wi-Fi (§3 Tier 1)
- [ ] Owner PIN changed; one `waiter` user per staff member
- [ ] Settings QR printed and stuck near the host PC
- [ ] Owner shown: device list, revoke, backup location, restore steps
- [ ] Known limitations explained: browser-tab app (no install/offline shell
      on HTTP); English-only unless §7(b) is chosen

## 10. Roadmap after handover

| When | Item | Effort |
|---|---|---|
| Week 1–2 | Per-user/device PIN throttle + failure alert (§3 T2) | 1 d |
| Week 1–2 | CORS lock-down (§4) | 1 h |
| Week 1–2 | DB size/flush monitoring (§6) | 2 h |
| Month 1 | Marathi strings if the pilot needs them (§7) | 1 d |
| Month 1–2 | Optional device-approval gate (§3 T2) | 0.5 d |
| Quarter 1 | Electron 45 upgrade + re-enable webSecurity/sandbox (§5) | 2–4 d |
| After upgrade | sql.js → `node:sqlite` (§6) | 2–3 d |
| Pilot | Local-CA HTTPS for full PWA + encrypted PIN (§2, §3 T3) | 3–5 d |

---

## Sources

- MDN — PWA secure connection requirement:
  https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Tutorials/CycleTracker/Secure_connection
- web.dev — when localhost counts as secure:
  https://web.dev/articles/when-to-use-local-https
- Service workers need HTTPS except localhost:
  https://stackoverflow.com/questions/34160509/options-for-testing-service-workers-via-http
- Chrome Local Network Access (Chrome 142):
  https://developer.chrome.com/blog/local-network-access
- MDN — Local network access:
  https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Local_network_access
- How Plex does HTTPS for LAN servers:
  https://words.filippo.io/how-plex-is-doing-https-for-all-its-users/
- Local CA on Android/iOS (caveats):
  https://github.com/bkrabach/muxplex/blob/main/docs/TRUSTING_THE_LOCAL_CA.md ·
  https://nasreborn.com/help/trusting-local-https/
- Limits of SRP/challenge-response in web apps:
  https://security.stackexchange.com/questions/197330/how-to-secure-passwords-over-http
- sql.js docs (native binding preferred in Electron): https://sql.js.org/
- Electron release schedule / EOL: https://releases.electronjs.org/schedule
- `node:sqlite` in Electron:
  https://github.com/electron/electron/issues/45532 ·
  https://releases.electronjs.org/pr/47706
