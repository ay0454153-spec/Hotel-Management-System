/**
 * Lodging link client — talks to the Lodging PC's LAN bridge (?pos= lane).
 *
 * Settings key 'lodging_link' stores the URL shown in Lodging Settings →
 * Hardware → "Restaurant POS link", e.g. http://192.168.1.5:5175/?pos=TOKEN.
 * The ?pos= token is the whole credential — scoped by the lodging side to
 * listChargeableStays / postPosCharge / reversePosCharge / getPostingStatus /
 * listPostings and nothing else. Kept SENSITIVE (settings.js) so a cashier
 * never sees the token; pasted by the owner via lodgingLink:set.
 *
 * Calls are plain HTTP POST /api/<channel>?pos=<token>, body = args array.
 * Every call has a short timeout and maps the lodging {status, code} envelope
 * onto { ok, status/code, ... } — callers never parse lodging envelopes.
 */
const { getDb } = require('../database/db');

const TIMEOUT_MS = 5000; // LAN calls must fail fast — billing can't hang

function link() {
  const db = getDb();
  const stmt = db.prepare('SELECT value FROM settings WHERE key = ?');
  stmt.bind(['lodging_link']);
  const raw = stmt.step() ? stmt.getAsObject().value : null;
  stmt.free();
  if (!raw) return null;
  try {
    const u = new URL(String(raw).trim());
    const pos = u.searchParams.get('pos');
    if (!u.protocol.startsWith('http') || !u.host || !pos) return null;
    return { base: `${u.protocol}//${u.host}`, pos, url: u.toString() };
  } catch { return null; }
}

/** status for the Settings card — never leaks the token to the renderer. */
function status() {
  const l = link();
  if (!l) return { linked: false };
  return { linked: true, host: l.base };
}

class LodgingError extends Error {
  constructor(code, message) { super(message || code); this.code = code; }
}

async function call(channel, args = []) {
  const l = link();
  if (!l) throw new LodgingError('LOD_NOT_LINKED', 'Lodging link is not set up — paste the POS link in Settings → Integrations.');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  let res;
  try {
    res = await fetch(`${l.base}/api/${encodeURIComponent(channel)}?pos=${encodeURIComponent(l.pos)}`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(args), signal: ctrl.signal,
    });
  } catch (e) {
    throw new LodgingError('LOD_UNREACHABLE', `Lodging PC unreachable — check Wi-Fi (${e.cause?.code || e.name}).`);
  } finally { clearTimeout(timer); }
  let body;
  try { body = await res.json(); } catch { throw new LodgingError('LOD_BAD_REPLY', 'Lodging PC sent a bad reply.'); }
  // lodging envelope: handlers return {status:'rejected',code,message} or
  // {status:'failed'}; successful reads return plain values (arrays/objects)
  if (body && typeof body === 'object' && ['rejected', 'failed'].includes(body.status)) {
    throw new LodgingError(body.code || 'LOD_ERROR', body.message || 'Lodging refused the request.');
  }
  return body;
}

module.exports = { link, status, call, LodgingError };
