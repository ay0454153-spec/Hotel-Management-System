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

const handlerMap = require('./handlerMap');
const tokens = require('./tokens');
const { isPublic, isAllowed, deniedRole, applyActorArgs } = require('./policy');
const { setActor, getActor, clearActor } = require('../utils/session');
const { addSink } = require('../utils/events');

const PROTOCOL_VERSION = 1;
let server = null;
let startedPort = null;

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
    // LAN-only app: permissive CORS (webSecurity is already off in-app;
    // these headers cover a plain fetch() origin too).
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Client-Name');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

    const url = new URL(req.url, 'http://x');

    // ---- handshake -------------------------------------------------------
    if (req.method === 'GET' && url.pathname === '/api/hello') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        mode: 'host', name: appName, host: os.hostname(),
        protocol: PROTOCOL_VERSION, port: startedPort,
      }));
      return;
    }

    // ---- SSE events ------------------------------------------------------
    if (req.method === 'GET' && url.pathname === '/api/events') {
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
          const result = await withActor(actor, () => handler({ __lan: true, clientName }, ...callArgs));

          // Mint/revoke tokens on the auth endpoints.
          if (channel === 'auth:login' || channel === 'auth:loginWithPin') {
            if (result && result.success && result.user) {
              result.token = tokens.issue(result.user, String(clientName || ''));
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
}

module.exports = {
  startLanServer, stopLanServer, PROTOCOL_VERSION,
  setLanMaintenance, isLanMaintenance, registerLanHandlers,
};
