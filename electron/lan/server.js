// electron/lan/server.js
// Host-side LAN server. One http server, three endpoints:
//
//   GET  /api/hello   — handshake {mode:'host', name, version, port}
//   POST /api/invoke  — {channel, args[]} → dispatches to the SAME handler
//                       functions the local renderer uses (handlerMap).
//   GET  /api/events  — SSE stream mirroring emitChanged() broadcasts so
//                       client screens refresh without waiting on polls.
//
// Security model (see policy.js):
//   - PUBLIC channels need no token (PIN pad, license check, login)
//   - everything else needs `Authorization: Bearer <token>` from
//     auth:login / auth:loginWithPin (token minted here on success)
//   - acting-user identity args are overwritten from the session
//   - the main-process actor is session-scoped per request and always
//     restored afterwards — a LAN login never hijacks the host's actor
const http = require('http');
const os = require('os');
const fs = require('fs');
const path = require('path');

const handlerMap = require('./handlerMap');
const tokens = require('./tokens');
const devices = require('./devices');
const { isPublic, isAllowed, deniedRole, applyActorArgs } = require('./policy');
const { setActor, getActor, clearActor } = require('../utils/session');
const { addSink } = require('../utils/events');

const PROTOCOL_VERSION = 1;
let server = null;
let startedPort = null;

// Handler executions are serialized. The actor is a single module-level
// slot swapped per request (withActor) — two in-flight requests could
// interleave and leak one session's identity into another's role gates and
// audit stamps. Handlers are mostly synchronous over the in-memory DB, so
// the queue adds no real latency but makes the swap atomic.
let handlerChain = Promise.resolve();
function enqueueHandler(fn) {
  const run = () => Promise.resolve().then(fn);
  handlerChain = handlerChain.then(run, run);
  return handlerChain;
}

function serveApp(req, res, pathname) {
  // /app and /app/ → index.html; /app/<file> → asset; /app/bridge.js comes
  // from public/ (not the bundle — it's handwritten, not vite output).
  let rel = (pathname === '/app' || pathname === '/app/') ? '/index.html' : pathname.slice(4);
  if (rel === '/bridge.js') {
    if (!fs.existsSync(BRIDGE_FILE)) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-cache' });
    fs.createReadStream(BRIDGE_FILE).pipe(res);
    return;
  }
  let file = resolveWithin(APP_DIR, rel);
  // Unknown /app/<x> → the shell (refresh on a deep hash route etc.).
  if (!file) file = resolveWithin(APP_DIR, '/index.html');
  if (!file) {
    res.writeHead(503, { 'Content-Type': 'application/json' });
    res.end('{"error":"app build missing — run npm run build on the host"}');
    return;
  }
  if (file.endsWith('.html')) {
    // Bridge must exist BEFORE the bundle evaluates — inject as the first
    // <script> in the served HTML. Cached to one read per request (cheap).
    let html = fs.readFileSync(file, 'utf8');
    html = html.replace('<script', '<script src="/app/bridge.js"></script>\n    <script');
    res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache' });
    res.end(html);
    return;
  }
  res.writeHead(200, {
    'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
    'Cache-Control': 'no-cache',
  });
  fs.createReadStream(file).pipe(res);
}

// ---- Mobile PWA static hosting -------------------------------------------
// The waiter app is plain files under public/mobile/ — served by this same
// http server so a phone on the LAN needs only the host URL (same-origin
// /api/* calls, no CORS questions, nothing else to install or build).
const MOBILE_DIR = path.join(__dirname, '..', '..', 'public', 'mobile');
const GUEST_DIR = path.join(__dirname, '..', '..', 'public', 'guest');
const PUBLIC_DIR = path.join(__dirname, '..', '..', 'public');
// Full renderer build (vite → dist/) — served at /app/ so a tablet on the
// LAN gets the ENTIRE app, not just the waiter shell. The LAN bridge
// (public/app-bridge.js) is injected into index.html before the bundle so
// window.api exists the moment React boots.
const APP_DIR = path.join(__dirname, '..', '..', 'dist');
const BRIDGE_FILE = path.join(PUBLIC_DIR, 'app-bridge.js');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json',
};

// resolveWithin returns a real file inside `root` or null (traversal-safe).
function resolveWithin(root, rel) {
  const clean = String(rel || '').replace(/\\/g, '/');
  const abs = path.normalize(path.join(root, clean));
  if (!abs.startsWith(path.normalize(root + path.sep))) return null;
  try {
    const st = fs.statSync(abs);
    return st.isFile() ? abs : null;
  } catch (_) {
    return null;
  }
}

function serveMobile(req, res, pathname) {
  // /g or /g/ → the guest ordering shell; /g/<file> → its static assets.
  // Table-QR links land here (/g?table=N&t=token) — the shell reads the
  // query itself; the server only needs to route the path.
  if (pathname === '/g' || pathname === '/g/') {
    pathname = '/index.html';
    const shell = resolveWithin(GUEST_DIR, pathname);
    if (!shell) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache' });
    fs.createReadStream(shell).pipe(res);
    return;
  } else if (pathname.startsWith('/g/')) {
    const file = resolveWithin(GUEST_DIR, pathname.slice(2));
    if (!file) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
    return;
  }
  // / or /m → the app shell; /m/<file> or /mobile/<file> → static assets.
  if (pathname === '/' || pathname === '/m' || pathname === '/m/') {
    pathname = '/index.html';
  } else if (pathname.startsWith('/m/')) {
    pathname = pathname.slice(2);
  } else if (pathname.startsWith('/mobile/')) {
    pathname = pathname.slice(7);
  } else if (pathname === '/icon.png' || pathname === '/icon.webp') {
    // App icon lives in public/ root — only these two names are allowed out.
    const iconFile = resolveWithin(PUBLIC_DIR, pathname);
    if (!iconFile) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(iconFile)] || 'application/octet-stream' });
    fs.createReadStream(iconFile).pipe(res);
    return;
  } else {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end('{"error":"not found"}');
    return;
  }
  const file = resolveWithin(MOBILE_DIR, pathname);
  if (!file) {
    // Unknown /m/<x> path: hand back the shell so deep links still boot.
    const shell = resolveWithin(MOBILE_DIR, '/index.html');
    if (!shell) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache' });
    fs.createReadStream(shell).pipe(res);
    return;
  }
  res.writeHead(200, {
    'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
    'Cache-Control': file.endsWith('index.html') ? 'no-cache' : 'no-cache',
  });
  fs.createReadStream(file).pipe(res);
}

function localIPv4s() {
  const out = [];
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    for (const a of addrs || []) {
      if (a.family === 'IPv4' && !a.internal) out.push({ name, address: a.address });
    }
  }
  // Rank so urls[0] (what the QR encodes) is an address a phone on the LAN
  // can actually reach. Host-only virtual adapters (WSL/Hyper-V, VMware,
  // VirtualBox, Docker, Bluetooth) are dropped entirely — they exist only
  // inside this machine. Tailscale CGNAT (100.64/10) is kept but ranked
  // after real LAN; link-local (169.254/16) is dropped too.
  const VIRTUAL = /vethernet|wsl|hyper-?v|vmware|virtualbox|virtual|docker|bluetooth|loopback/i;
  const CGNAT = /^100\.(6[4-9]|[7-9]\d|1[0-1]\d|12[0-7])\./;
  const score = (i) => {
    const ip = i.address;
    if (/^169\.254\./.test(ip)) return 90;           // link-local — unroutable, drop
    if (VIRTUAL.test(String(i.name))) return 80;     // host-only VM adapters — drop
    if (CGNAT.test(ip)) return 40;                   // Tailscale overlay — keep, last
    if (/^192\.168\./.test(ip)) return 0;
    if (/^10\./.test(ip)) return 5;
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) return 10;
    return 20;
  };
  return out
    .filter(i => score(i) < 80)
    .sort((a, b) => score(a) - score(b));
}

// Maintenance mode: while on, every non-public invoke is rejected with 503
// except the small exempt set (so the flag itself can be flipped back off
// and status read). The flag also persists via settings.lan_maintenance so
// it survives a host restart; the in-memory value wins when set.
const MAINTENANCE_EXEMPT = new Set([
  'lan:setMaintenance',
  'lan:maintenanceStatus',
  'settings:get',
  'settings:getAll',
]);
let maintenanceOverride = null; // null = read DB flag
const maintCheck = { at: 0, on: false };

function setLanMaintenance(on) { maintenanceOverride = !!on; }

function isLanMaintenance() {
  if (maintenanceOverride !== null) return maintenanceOverride;
  const now = Date.now();
  if (now - maintCheck.at > 2000) {
    maintCheck.at = now;
    try {
      const { getDb } = require('../../database/db');
      const db = getDb();
      if (db) {
        const stmt = db.prepare("SELECT value FROM settings WHERE key='lan_maintenance'");
        let val = null;
        if (stmt.step()) val = stmt.getAsObject().value;
        stmt.free();
        maintCheck.on = String(val) === 'true';
      }
    } catch (_) { /* db not ready — keep last state */ }
  }
  return maintCheck.on;
}

// Run fn under `actor`, then restore whatever actor the host had — even on
// throw and even if fn itself called setActor (a remote login must not
// become the host's local actor).
function withActor(actor, fn) {
  const prev = getActor();
  clearActor();
  if (actor) setActor(actor);
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      clearActor();
      if (prev) setActor(prev);
    });
}

function sseWrite(res, channel, payload) {
  try {
    res.write(`event: ${channel}\ndata: ${JSON.stringify(payload || {})}\n\n`);
  } catch (_) { /* socket gone */ }
}

function startLanServer({ port, appName = 'HotelBarDost' }) {
  if (server) return { port: startedPort };

  const sseClients = new Set();
  addSink((channel, payload) => {
    for (const res of sseClients) sseWrite(res, channel, payload);
  });

  server = http.createServer(async (req, res) => {
    // Same-origin-only CORS. The waiter PWA is served by THIS server, so its
    // /api/* calls are same-origin and need no CORS at all; echoing Origin only
    // when it matches the request's own Host covers host-local tools
    // (localhost / loopback / the LAN IP alike). The old wildcard '*' let ANY
    // page open in a browser on the LAN call this API — e.g. a compromised
    // device driving PIN brute-force from a random web page.
    const origin = String(req.headers.origin || '');
    if (origin) {
      try {
        const oh = new URL(origin).host;
        const rh = String(req.headers.host || '');
        if (oh && rh && oh === rh) {
          res.setHeader('Access-Control-Allow-Origin', origin);
          res.setHeader('Vary', 'Origin');
        }
      } catch (_) { /* malformed Origin — no CORS headers */ }
    }
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Client-Name, X-Device-Id');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

    const url = new URL(req.url, 'http://x');

    // ---- handshake -------------------------------------------------------
    // ---- static mobile PWA (everything that isn't /api/*) ---------------
    if (req.method === 'GET' && !url.pathname.startsWith('/api/')) {
      if (url.pathname === '/app' || url.pathname.startsWith('/app/')) {
        serveApp(req, res, url.pathname);
      } else {
        serveMobile(req, res, url.pathname);
      }
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/hello') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        mode: 'host', name: appName, host: os.hostname(),
        protocol: PROTOCOL_VERSION, port: startedPort,
        maintenance: isLanMaintenance(),
        version: (() => { try { return require('../../package.json').version || null; } catch (_) { return null; } })(),
      }));
      return;
    }

    // ---- SSE events ------------------------------------------------------
    if (req.method === 'GET' && url.pathname === '/api/events') {
      // Event names are harmless, but the stream is session-scoped like every
      // other API: require a valid token (query param — EventSource can't set
      // headers). Both the desktop LAN client and the waiter PWA send it.
      const sseToken = url.searchParams.get('token') || '';
      if (!tokens.resolve(sseToken)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, code: 'NOT_AUTHENTICATED' }));
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
      });
      res.write(`event: hello\ndata: {"protocol":${PROTOCOL_VERSION}}\n\n`);
      sseClients.add(res);
      req.on('close', () => sseClients.delete(res));
      return;
    }

    // ---- invoke ----------------------------------------------------------
    if (req.method === 'POST' && url.pathname === '/api/invoke') {
      let body = '';
      req.on('data', (c) => { body += c; if (body.length > 8 * 1024 * 1024) req.destroy(); });
      req.on('end', async () => {
        const reply = (code, obj) => {
          res.writeHead(code, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(obj));
        };
        try {
          const { channel, args } = JSON.parse(body || '{}');
          if (typeof channel !== 'string') return reply(400, { success: false, error: 'channel required' });
          if (!isAllowed(channel)) return reply(403, { success: false, code: 'LAN_DENIED', error: 'Operation is host-local only' });

          const handler = handlerMap.get(channel);
          if (!handler) return reply(404, { success: false, code: 'UNKNOWN_CHANNEL', error: 'Unknown channel' });

          const bearer = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
          const deviceId = String(req.headers['x-device-id'] || '') || null;

          // Device revocation runs BEFORE the session check — a revoked phone
          // gets the explicit 403 even after its sessions were killed.
          if (deviceId && devices.isRevoked(deviceId)) {
            if (bearer) tokens.revoke(bearer);
            return reply(403, { success: false, code: 'DEVICE_REVOKED', error: 'This device was revoked — see the manager' });
          }

          const session = tokens.resolve(bearer);
          if (!isPublic(channel) && !session) {
            return reply(401, { success: false, code: 'NOT_AUTHENTICATED', error: 'Sign in required' });
          }

          // Dispatcher-enforced role gate — the session role, not the request.
          const roleDeny = deniedRole(channel, session);
          if (roleDeny) {
            return reply(403, { success: false, code: 'FORBIDDEN', error: roleDeny });
          }

          // Maintenance mode freezes all normal traffic.
          if (!isPublic(channel) && !MAINTENANCE_EXEMPT.has(channel) && isLanMaintenance()) {
            return reply(503, { success: false, code: 'MAINTENANCE', error: 'Host is in maintenance mode' });
          }

          const clientName = req.headers['x-client-name'] || req.socket.remoteAddress;
          const callArgs = session ? applyActorArgs(channel, Array.isArray(args) ? args : [args], session) : (Array.isArray(args) ? args : [args]);

          const actor = session ? { id: session.userId, name: session.name, role: session.role } : null;
          const result = await enqueueHandler(() => withActor(actor, () => handler({
            __lan: true,
            clientName,
            __deviceId: deviceId,
            __ip: req.socket.remoteAddress || '',
          }, ...callArgs)));

          // Mint/revoke tokens on the auth endpoints.
          if (channel === 'auth:login' || channel === 'auth:loginWithPin') {
            if (result && result.success && result.user) {
              // A revoked device must not re-register by logging in again.
              if (deviceId && devices.isRevoked(deviceId)) {
                return reply(403, { success: false, code: 'DEVICE_REVOKED', error: 'This device was revoked — see the manager' });
              }
              if (deviceId) {
                devices.register(deviceId, {
                  label: String(clientName || ''),
                  userId: result.user.id,
                  ip: req.socket.remoteAddress || '',
                });
              }
              result.token = tokens.issue(result.user, String(clientName || ''), deviceId);
            }
          } else if (channel === 'auth:logout') {
            tokens.revoke(bearer);
          }

          reply(200, result === undefined ? null : result);
        } catch (e) {
          reply(500, { success: false, error: e.message || 'invoke failed' });
        }
      });
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end('{"error":"not found"}');
  });

  // Longer than any client-side idle eviction (undici/fetch pools, mobile
  // browsers): if the server closes an idle keep-alive socket first, a client
  // reusing that pooled connection mid-close gets ECONNRESET. 30s also suits
  // a phone that briefly backgrounds the waiter PWA then resumes.
  server.keepAliveTimeout = 30 * 1000;
  server.headersTimeout = 31 * 1000; // must exceed keepAliveTimeout

  return new Promise((resolvePromise) => {
    server.once('error', (e) => {
      console.error('LAN server failed:', e.message);
      server = null;
      resolvePromise({ port: null, error: e.message });
    });
    server.listen(port, '0.0.0.0', () => {
      startedPort = server.address().port;
      console.log(`LAN host listening on :${startedPort}`);
      resolvePromise({ port: startedPort });
    });
  });
}

function stopLanServer() {
  if (!server) return;
  try { server.close(); } catch (_) {}
  server = null;
  startedPort = null;
}

// Registers the lan:* IPC channels (also reachable via /api/invoke). Owner-
// only toggle for maintenance; status readable by any signed-in session.
// Toggling also persists settings.lan_maintenance so it survives a restart.
function registerLanHandlers(ipcMain) {
  const { deniedFor } = require('../utils/guard');
  ipcMain.handle('lan:setMaintenance', (_, on) => {
    const deny = deniedFor('lan:setMaintenance');
    if (deny) return deny;
    setLanMaintenance(!!on);
    try {
      const { getDb, saveDb } = require('../../database/db');
      const db = getDb();
      if (db) {
        db.run("INSERT INTO settings (key, value) VALUES ('lan_maintenance', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
          [on ? 'true' : 'false']);
        saveDb();
      }
    } catch (_) { /* flag still works in-memory */ }
    return { success: true, maintenance: !!on };
  });
  ipcMain.handle('lan:maintenanceStatus', () => ({
    success: true, maintenance: isLanMaintenance(),
  }));
  // Windows Firewall on the host — the #1 cause of "phone can't connect":
  // inbound TCP 4077 blocked with no rule. Status is a read (a client can
  // also see it); the fix runs an elevated netsh via UAC on the host screen.
  ipcMain.handle('lan:firewallStatus', async () => {
    const { checkFirewall } = require('./firewall');
    const st = await checkFirewall(startedPort || 4077);
    return { success: true, ...st };
  });
  ipcMain.handle('lan:openFirewall', async () => {
    const deny = deniedFor('lan:openFirewall');
    if (deny) return deny;
    const { openFirewall } = require('./firewall');
    return openFirewall(startedPort || 4077);
  });

  // Distinct host beacons heard on the LAN — a client uses this to refuse
  // operating when two hosts (two databases) are visible at once.
  ipcMain.handle('lan:discoverPeers', () => {
    try {
      const { getActiveHosts, isDualHost } = require('./beacon');
      return { success: true, hosts: getActiveHosts(), dual: isDualHost() };
    } catch (_) {
      return { success: true, hosts: [], dual: false };
    }
  });
  // Host's own LAN addresses + port — the desktop UI shows this (URL + QR)
  // so a phone can open the mobile PWA without typing an IP it has to find.
  ipcMain.handle('lan:hostInfo', async () => {
    // QR-scan reachability: phones on the shop wifi can only reach classic
    // private LAN ranges. Tailscale/CGNAT (100.64.0.0/10) NICs are virtual —
    // scanning a QR that encodes one leads nowhere, so they rank last.
    const rankNic = (ip) => {
      if (/^192\.168\./.test(ip)) return 0;
      if (/^10\./.test(ip)) return 1;
      if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) return 2;
      if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(ip)) return 9; // CGNAT/Tailscale
      return 5;
    };
    const nics = [...localIPv4s()].sort((a, b) => rankNic(a.address) - rankNic(b.address));
    const urls = nics.map((i) => `http://${i.address}:${startedPort || 4077}/m/`);
    const appUrls = nics.map((i) => `http://${i.address}:${startedPort || 4077}/app/`);
    let qrDataUrl = null;
    let appQrDataUrl = null;
    if (urls.length) {
      try {
        const QRCode = require('qrcode');
        qrDataUrl = await QRCode.toDataURL(urls[0], { margin: 1, width: 220 });
        appQrDataUrl = await QRCode.toDataURL(appUrls[0], { margin: 1, width: 220 });
      } catch (_) { /* qrcode optional */ }
    }
    return {
      success: true, port: startedPort || 4077,
      addresses: localIPv4s(), urls, qrDataUrl, appUrls, appQrDataUrl,
    };
  });

  // ---- machine mode (host | client) --------------------------------------
  // mode.json in userData decides the role at boot. getModeConfig exposes the
  // resolved config + this machine's hostname (the UI filters its own beacon
  // out of the "seen on network" list). setMode writes the file then relaunch-
  // es — the only clean way to rewire preload routing + skip/init the DB.
  ipcMain.handle('lan:getModeConfig', () => {
    try {
      const { app } = require('electron');
      const { getConfig } = require('./config');
      const cfg = getConfig(app);
      return {
        success: true, mode: cfg.mode, host: cfg.host, port: cfg.port,
        hostname: require('os').hostname(),
      };
    } catch (e) { return { success: false, error: e.message }; }
  });
  ipcMain.handle('lan:setMode', async (_, payload) => {
    const deny = deniedFor('lan:setMode');
    if (deny) return deny;
    try {
      const { app } = require('electron');
      const path = require('path');
      const fs = require('fs');
      const { mode, host } = payload || {};
      const p = path.join(app.getPath('userData'), 'mode.json');
      if (mode === 'client') {
        const h = String(host || '').trim().replace(/\/+$/, '');
        if (!/^https?:\/\/[\w.-]+(:\d+)?$/.test(h)) {
          return { success: false, error: 'Enter the host address as http://<ip>:4077' };
        }
        // Reachability gate — never persist a client config this PC can't
        // reach: a dead client mode boots straight into "Can't reach the
        // host PC" with no way back except hand-editing mode.json.
        try {
          const ctl = new AbortController();
          const t = setTimeout(() => ctl.abort(), 4000);
          const res = await fetch(`${h}/api/hello`, { signal: ctl.signal });
          clearTimeout(t);
          const data = await res.json().catch(() => null);
          if (!data || data.mode !== 'host') {
            return { success: false, error: 'Something answered at that address, but it is not a HotelBarDost host PC' };
          }
        } catch (_) {
          return { success: false, error: 'Cannot reach the host PC — check both PCs are on the same wifi, and that Windows Firewall on the host allows port 4077' };
        }
        fs.writeFileSync(p, JSON.stringify({ mode: 'client', host: h }));
      } else {
        fs.writeFileSync(p, JSON.stringify({ mode: 'host' }));
      }
      // Let the reply reach the renderer, then restart into the new role.
      setTimeout(() => { try { app.relaunch(); app.exit(0); } catch (_) {} }, 500);
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // ---- device registry (P1-2) -------------------------------------------
  // Owner/manager visibility into which phones/PCs hold LAN sessions, and the
  // ability to pull access — a revoked device gets 403 DEVICE_REVOKED on its
  // very next request and can't log in again until unrevoked.
  ipcMain.handle('lan:listDevices', () => ({
    success: true, devices: devices.list(),
  }));
  ipcMain.handle('lan:revokeDevice', (event, deviceId) => {
    const deny = deniedFor('lan:revokeDevice');
    if (deny) return deny;
    if (!deviceId) return { success: false, error: 'device_id required' };
    const actor = getActor();
    if (!devices.revoke(deviceId, actor && actor.id)) {
      return { success: false, error: 'Device not found' };
    }
    const killed = tokens.revokeDevice(deviceId);
    return { success: true, sessionsKilled: killed };
  });
  ipcMain.handle('lan:unrevokeDevice', (event, deviceId) => {
    const deny = deniedFor('lan:unrevokeDevice');
    if (deny) return deny;
    if (!deviceId) return { success: false, error: 'device_id required' };
    if (!devices.unrevoke(deviceId)) {
      return { success: false, error: 'Device not found' };
    }
    return { success: true };
  });
}

module.exports = {
  startLanServer, stopLanServer, PROTOCOL_VERSION,
  setLanMaintenance, isLanMaintenance, registerLanHandlers,
};
