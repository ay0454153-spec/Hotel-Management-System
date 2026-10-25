// electron/lan/beacon.js
// UDP presence beacon for dual-host detection.
//
//   HOST   — broadcasts {"t":"hbd-host","id","port"} every BEACON_MS on the
//            LAN (255.255.255.255:BEACON_PORT) so clients can find it and —
//            critically — so *two* hosts on the same network can be told
//            apart (a second db would silently split sales).
//   CLIENT — listens on the same port; getActiveHosts() returns every
//            distinct host id seen within STALE_MS. >1 = dual-host, and the
//            client refuses invokes until it's resolved.
const dgram = require('dgram');

const BEACON_PORT = 40778;
const BEACON_MS = 3000;
const STALE_MS = 9000; // ~3 missed beacons

let beaconSock = null;
let beaconTimer = null;
let listenerSock = null;
const seen = new Map(); // id -> {port, addr, lastSeen}
const listeners = new Set();

function startBeacon({ id, port, intervalMs = BEACON_MS, beaconPort = BEACON_PORT, dest = '255.255.255.255' }) {
  stopBeacon();
  const payload = Buffer.from(JSON.stringify({ t: 'hbd-host', id, port }));
  try {
    beaconSock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    beaconSock.on('error', () => {});
    beaconSock.bind(() => {
      try { beaconSock.setBroadcast(true); } catch (_) {}
    });
    beaconTimer = setInterval(() => {
      try { beaconSock.send(payload, 0, payload.length, beaconPort, dest); } catch (_) {}
    }, intervalMs);
    beaconTimer.unref?.();
  } catch (_) {
    beaconSock = null;
  }
}

function stopBeacon() {
  if (beaconTimer) { clearInterval(beaconTimer); beaconTimer = null; }
  if (beaconSock) { try { beaconSock.close(); } catch (_) {} beaconSock = null; }
}

// onSeen(host) fires for every beacon (including the first sighting).
// beaconPort override exists for tests (two listeners can't share a port).
function startListener({ onSeen, beaconPort = BEACON_PORT } = {}) {
  if (listenerSock) return;
  if (typeof onSeen === 'function') listeners.add(onSeen);
  try {
    listenerSock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    listenerSock.on('error', () => {});
    listenerSock.on('message', (msg, rinfo) => {
      try {
        const p = JSON.parse(msg.toString());
        if (p && p.t === 'hbd-host' && p.id) {
          seen.set(p.id, { id: p.id, port: p.port, addr: rinfo.address, lastSeen: Date.now() });
          for (const fn of listeners) {
            try { fn(seen.get(p.id)); } catch (_) {}
          }
        }
      } catch (_) { /* not a beacon */ }
    });
    listenerSock.bind(beaconPort);
  } catch (_) {
    listenerSock = null;
  }
}

function stopListener() {
  if (listenerSock) { try { listenerSock.close(); } catch (_) {} listenerSock = null; }
  seen.clear();
  listeners.clear();
}

// Hosts heard from within the stale window. Same host id = same host.
function getActiveHosts(now = Date.now()) {
  const out = [];
  for (const [id, h] of seen) {
    if (now - h.lastSeen <= STALE_MS) out.push(h);
    else seen.delete(id);
  }
  return out;
}

// More than one distinct host on the wire = a second db exists → conflict.
function isDualHost() {
  return getActiveHosts().length > 1;
}

module.exports = {
  startBeacon, stopBeacon, startListener, stopListener,
  getActiveHosts, isDualHost, BEACON_PORT,
};
