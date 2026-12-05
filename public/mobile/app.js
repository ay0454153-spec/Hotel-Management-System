/* HotelBarDost Waiter PWA
 * Talks to the desktop host over the LAN transport:
 *   POST /api/invoke {channel, args[]} with Bearer token
 *   GET  /api/events  SSE for tables-changed / service-changed
 * Host = page origin by default (the host serves this file); a manual
 * host override is kept for phones that opened the shell another way.
 */
(function () {
'use strict';

// ---------- persistent state ----------
const LS = {
  host: 'hbd_mob_host',
  token: 'hbd_mob_token',
  user: 'hbd_mob_user',
  outbox: 'hbd_mob_outbox',
  drafts: 'hbd_mob_drafts',
  seq: 'hbd_mob_seq',
  device: 'hbd_mob_device',
};
function lsGet(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } }
function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }
function lsDel(k) { try { localStorage.removeItem(k); } catch {} }

// Stable device identity — generated once per browser profile, never cleared
// on logout (it names the PHONE, not the signed-in user). The host uses it for
// the lan_devices registry + revoke.
const DEVICE_ID = (() => {
  let d = lsGet(LS.device, null);
  if (!d) {
    d = 'dev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
    lsSet(LS.device, d);
  }
  return d;
})();

const state = {
  host: lsGet(LS.host, location.origin),
  token: lsGet(LS.token, null),
  user: lsGet(LS.user, null),
  outbox: lsGet(LS.outbox, []),
  drafts: {},                         // per-user bucket — loaded by loadDraftsFor()
  online: true,
  sseOk: false,
  maintenance: false,
  tables: [],
  users: [],
  currency: '₹',
  route: null,
  settings: null,      // pricing + identity settings (ensurePricing)
  tierMap: null,       // menu:getAllTiers result {menu_item_id:{tier:price}}
  pricingAt: 0,
  fetchedAt: 0,        // last successful host read — drives the stale chip
  pendingRefresh: false, // SSE refresh deferred while a sheet is open
  // per-order sent-qty map cache: orderId -> {key -> qty}
  sentMaps: {},
  tickets: { kot: [], bar: [] },
};

function saveOutbox() { lsSet(LS.outbox, state.outbox); }
function saveDrafts() { lsSet(draftsKey(), state.drafts); }
// Drafts are scoped to the signed-in user — a shared handset must never show
// waiter B the lines waiter A left behind (sends stamp the SESSION user).
function draftsKey() { return LS.drafts + ':' + ((state.user && state.user.id) || 'anon'); }
function loadDraftsFor() {
  const key = draftsKey();
  let d = lsGet(key, null);
  if (d == null) {
    // Pre-namespaced global bucket — adopt once, then retire the old key so a
    // second user on this phone can't inherit it too.
    const legacy = lsGet(LS.drafts, null);
    if (legacy) { d = legacy; lsSet(key, legacy); lsDel(LS.drafts); }
  }
  state.drafts = d || {};
  gcDrafts();
}
loadDraftsFor(); // state.user was restored from LS above
function nextSeq() { const n = (lsGet(LS.seq, 0) + 1); lsSet(LS.seq, n); return n; }
function idemKey(tag, scope) {
  // Stable across retries: one key per outbox entry, created once.
  return `mob-${tag}-${scope}-${Date.now()}-${nextSeq()}`;
}

// ---------- toast ----------
function toast(msg, kind) {
  const root = document.getElementById('toast-root');
  const el = document.createElement('div');
  el.className = 'toast ' + (kind || '');
  el.textContent = msg;
  root.appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; setTimeout(() => el.remove(), 300); }, 3200);
}

// ---------- transport ----------
async function invoke(channel, args) {
  let res;
  try {
    res = await fetch(state.host + '/api/invoke', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(state.token ? { Authorization: 'Bearer ' + state.token } : {}),
      'X-Client-Name': 'waiter-' + (state.user ? state.user.name : 'phone'),
      'X-Device-Id': DEVICE_ID,
    },
      body: JSON.stringify({ channel, args: Array.isArray(args) ? args : [args] }),
    });
  } catch (e) {
    // TCP/TLS failure — mark offline so the banner + queueing kick in.
    setOnlineFlag(false);
    throw e;
  }
  const body = await res.json().catch(() => null);
  if (res.status === 401) {
    // Session gone (host restart / expiry) — bounce to login.
    state.token = null; state.user = null;
    lsDel(LS.token); lsDel(LS.user);
    if (location.hash !== '#login') { location.hash = '#login'; }
    throw Object.assign(new Error('Sign in again'), { code: 'NOT_AUTHENTICATED' });
  }
  if (res.status === 403 && body && body.code === 'DEVICE_REVOKED') {
    // Owner pulled this phone's access — kill the session and explain.
    state.token = null; state.user = null;
    lsDel(LS.token); lsDel(LS.user);
    if (location.hash !== '#login') { location.hash = '#login'; }
    toast('This device was revoked — see the manager', 'err');
    throw Object.assign(new Error('Device revoked'), { code: 'DEVICE_REVOKED' });
  }
  if (res.status === 503) {
    state.maintenance = true; render();
    throw Object.assign(new Error('Host is in maintenance mode'), { code: 'MAINTENANCE' });
  }
  return body;
}

async function api(channel, ...args) {
  const body = await invoke(channel, args);
  setOnline(true);
  state.fetchedAt = Date.now();
  if (body && body.success === false) {
    const e = new Error(body.error || 'Failed');
    e.code = body.code || null; e.body = body;
    throw e;
  }
  return body;
}

async function hello(host) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 4000);
  try {
    const res = await fetch((host || state.host) + '/api/hello', { signal: ctl.signal });
    return await res.json();
  } finally { clearTimeout(t); }
}
// hello now carries maintenance+version — surface the pause banner BEFORE a
// send fails, and clear it the moment the host unfreezes.
function applyHello(h) {
  if (!h || h.mode !== 'host') return;
  const m = !!h.maintenance;
  if (m !== state.maintenance) { state.maintenance = m; render(); }
}

function setOnline(on) {
  if (state.online === on) return;
  state.online = on;
  render();
  if (on) drainOutbox();
}

// ---------- host rediscovery ----------
// A router reboot hands the PC a fresh DHCP address and every saved
// 'hbd_mob_host' on every phone dies at once — same subnet, new last
// octet. Rather than stranding every waiter, walk the saved host's /24
// asking each address /api/hello and adopt the one that answers host.
let hostScanning = false;
async function findHostOnLan(onProgress) {
  if (hostScanning) return null;
  hostScanning = true;
  try {
    const base = (() => { try { return new URL(state.host).hostname; } catch (_) { return ''; } })();
    const m = base.match(/^(\d+\.\d+\.\d+)\.(\d+)$/);
    if (!m) return null;
    const prefix = m[1], selfLast = Number(m[2]);
    // Likely octets first (old IP, router-adjacent, common static picks),
    // then the remaining sweep.
    const order = [];
    for (const oct of [selfLast, 1, 2, 100, 101, 200, 254]) {
      if (oct >= 1 && oct <= 254 && !order.includes(oct)) order.push(oct);
    }
    for (let i = 1; i <= 254; i++) if (!order.includes(i)) order.push(i);
    const probe = (ip) => {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 1200);
      return fetch(`http://${ip}:4077/api/hello`, { signal: ctl.signal })
        .then(r => r.json())
        .then(h => (h && h.mode === 'host') ? `http://${ip}:4077` : Promise.reject())
        .finally(() => clearTimeout(t));
    };
    const BATCH = 16;
    for (let i = 0; i < order.length; i += BATCH) {
      const chunk = order.slice(i, i + BATCH);
      const winner = await Promise.any(chunk.map(oct => probe(`${prefix}.${oct}`))).catch(() => null);
      if (winner) return winner;
      if (onProgress) onProgress(Math.min(99, Math.round(((i + chunk.length) / order.length) * 100)));
    }
    return null;
  } finally { hostScanning = false; }
}

window.findHost = async function () {
  const err = document.getElementById('conn-err');
  const note = (txt) => { const el = document.getElementById('conn-err'); if (el) el.textContent = txt; else if (err) err.textContent = txt; };
  note('Searching this network for the host…');
  const found = await findHostOnLan(p => note(`Searching this network for the host… ${p}%`));
  if (found) {
    state.host = found; lsSet(LS.host, found); setOnlineFlag(true);
    nav('#login');
  } else {
    note('No host found on this network — make sure the PC is on the same Wi-Fi and the app is open.');
  }
};

// ---------- outbox (offline send queue, replay-safe keys) ----------
function enqueue(op) {
  if (op.at == null) op.at = Date.now();
  state.outbox.push(op);
  saveOutbox();
  render();
}
// Queued ops are not immortal: money ops (billing:*) die at the end of the
// local day they were queued in — a payment must never replay onto tomorrow's
// bills. Order/ticket ops get 24 h. Anything older is dropped, never sent.
function opExpired(op) {
  if (op.at == null) return false;
  if (/^billing:/.test(op.channel)) {
    const eod = new Date(op.at); eod.setHours(24, 0, 0, 0);
    return Date.now() > eod.getTime();
  }
  return Date.now() - op.at > 24 * 3600 * 1000;
}
// A queued orders:create is only safe while fresh — if the table already has
// a live order by the time we replay, this create belongs to a dead context.
const CREATE_STALE_MS = 15 * 60 * 1000;
let draining = false;
async function drainOutbox() {
  if (draining || !state.online || !state.token) return;
  draining = true;
  try {
    while (state.outbox.length) {
      const op = state.outbox[0];
      // Batch aborted upstream (create dropped/expired) — dependent ticket ops
      // must never resolve onto a *different* order via getActiveByTable.
      if (op.batch && op.batch.aborted) {
        state.outbox.shift(); saveOutbox();
        continue;
      }
      if (opExpired(op)) {
        toast(op.label + ' expired — too old to send safely', 'err');
        if (op.batch) op.batch.aborted = true;
        state.outbox.shift(); saveOutbox();
        continue;
      }
      // Stale orders:create → the table may host a different party now. If a
      // live order exists, drop the create (and its whole batch) instead of
      // minting a phantom order or attaching tickets to the wrong party.
      if (op.channel === 'orders:create' && Date.now() - op.at > CREATE_STALE_MS) {
        try {
          const live = await invoke('orders:getActiveByTable', [op.args[0] && op.args[0].table_id]);
          if (live && live.id) {
            toast('Create order dropped — table already has an open order', 'err');
            if (op.batch) op.batch.aborted = true;
            state.outbox.shift(); saveOutbox();
            continue;
          }
        } catch (e) {
          if (e && e.code === 'NOT_AUTHENTICATED') break;
          // unreachable/other error → let the real invoke decide
        }
      }
      // Resolve a ticket op queued before its order-create landed. The order
      // id travels on the op's batch object — per-batch, so two queued sends
      // on different tables can never leak each other's order id.
      if (op.args && op.args[0] && op.args[0].order_id === '__ORDER__') {
        let oid = (op.batch && op.batch.orderId) || null;
        if (!oid && op.args[0].table_id) {
          try {
            const live = await invoke('orders:getActiveByTable', [op.args[0].table_id]);
            if (live && live.id) oid = live.id;
          } catch (_) {}
        }
        // Quick orders are table-less — resolve onto the latest active order
        // of the same type (the same reuse rule orders:create applies).
        if (!oid && op.args[0].order_type) {
          try {
            const live = await invoke('orders:getActiveQuickBill', [op.args[0].order_type]);
            if (live && live.id) oid = live.id;
          } catch (_) {}
        }
        if (!oid) {
          toast(op.label + ' dropped — its order was never created', 'err');
          if (op.batch) op.batch.aborted = true;
          state.outbox.shift(); saveOutbox();
          continue;
        }
        op.args[0].order_id = oid;
        if (op.batch) op.batch.orderId = oid;
      }
      try {
        const body = await invoke(op.channel, op.args);
        if (body && body.success === false) {
          // A real domain failure (e.g. order cancelled meanwhile, or an
          // idempotency-key payload conflict) — drop it and surface; keeping
          // it would block everything behind it.
          toast(op.label + ' failed: ' + (body.error || 'rejected'), 'err');
          state.outbox.shift(); saveOutbox();
          continue;
        }
        if (op.channel === 'orders:create' && body && body.orderId && op.batch) {
          op.batch.orderId = body.orderId;
        }
        state.outbox.shift(); saveOutbox();
      } catch (e) {
        if (e && e.code === 'MAINTENANCE') break;
        if (e && e.code === 'NOT_AUTHENTICATED') break;
        // network error → stay offline-marked, keep queue
        setOnlineFlag(false);
        break;
      }
    }
  } finally { draining = false; render(); }
}
function setOnlineFlag(v) { if (state.online !== v) { state.online = v; render(); } }

// ---------- SSE ----------
let es = null, esRetry = null;
function startSse() {
  if (es) { es.close(); es = null; }
  try {
    es = new EventSource(state.host + '/api/events' + (state.token ? '?token=' + encodeURIComponent(state.token) : ''));
    es.onopen = () => { state.sseOk = true; setOnlineFlag(true); drainOutbox(); };
    es.onerror = () => { state.sseOk = false; setOnlineFlag(false); };
    for (const ev of ['tables-changed', 'service-changed', 'menu-changed', 'ledger-changed', 'waiter-tasks-changed']) {
      es.addEventListener(ev, (e) => onRemoteChange(ev, e));
    }
    // Targeted ping: only the owning waiter's phone buzzes for their table.
    es.addEventListener('ticket-ready', (e) => onTicketReady(e));
    // PIN lockout etc. — surface host security alerts on every phone.
    es.addEventListener('security:alert', (e) => {
      try { const d = JSON.parse(e.data || '{}'); toast(d.message || 'Security alert on host', 'err'); } catch (_) {}
    });
  } catch (_) { state.sseOk = false; }
}
// A sheet (qty/note/confirm/action) owns the screen — an SSE refresh mid-type
// loses input. Park it; closeSheet() flushes.
let changeTimer = null;
function requestRefresh() {
  clearTimeout(changeTimer);
  changeTimer = setTimeout(() => {
    if (document.getElementById('sheet-wrap')) { state.pendingRefresh = true; return; }
    refreshCurrent();
  }, 300);
}
function onTicketReady(e) {
  let d = {};
  try { d = JSON.parse(e.data || '{}'); } catch (_) {}
  // Toast only for MY orders — other waiters' tables stay silent.
  const mine = d.user_id == null || (state.user && d.user_id === state.user.id);
  if (!mine) return;
  const tNo = (state.tables || []).find(x => x.id === d.table_id);
  toast((d.ticket_number || d.kind || 'Ticket') + ' ready — ' + (tNo ? tNo.table_number : 'table'), 'ok');
  if (navigator.vibrate) { try { navigator.vibrate([120, 60, 120]); } catch (_) {} }
}
function onRemoteChange(ev, e) {
  let scope = null;
  try { scope = JSON.parse((e && e.data) || '{}').scope; } catch (_) {}
  if (ev === 'menu-changed') { menuCache.at = 0; state.tierMap = null; }
  // Expense writes don't touch a waiter screen — skip the refetch entirely.
  if (scope === 'expenses') return;
  if (ev === 'service-changed' && (!scope || scope === 'tickets')) checkReadyTickets();
  if (ev === 'waiter-tasks-changed') {
    refreshMyTasks().then(() => {
      const open = (state.myTasks || []).filter(t => t.status === 'pending' || t.status === 'in_progress').length;
      if (open) {
        toast(open + ' open task' + (open > 1 ? 's' : ''), 'ok');
        if (navigator.vibrate) { try { navigator.vibrate([80, 40, 80]); } catch (_) {} }
      }
      const route = (location.hash || '').split('?')[0];
      if (route === '#tasks') renderMyTasks();
      else if (document.querySelector('.tabbar')) {
        // Repaint chrome so the Tasks badge updates without leaving the screen.
        const tab = document.querySelector('.tabbar');
        if (tab) tab.outerHTML = tabBar(route === '#activity' ? 'activity' : route === '#bills' ? 'bills' : route === '#profile' ? 'profile' : route === '#tasks' ? 'tasks' : 'tables');
      }
    }).catch(() => {});
    return;
  }
  requestRefresh();
}

// P2-1: ping the waiter when the kitchen/bar marks a ticket ready. The first
// poll only primes the seen set — tickets that were already 'ready' at login
// must not all toast at once.
const seenReady = new Set();
let readyPrimed = false;
let readyBusy = false;
async function checkReadyTickets() {
  if (!state.token || readyBusy) return;
  readyBusy = true;
  try {
    const [kots, bots] = await Promise.all([
      api('kot:getAll', 'ready', 'today').catch(() => []),
      api('bar:getAll', 'ready', 'today').catch(() => []),
    ]);
    const now = new Set();
    for (const t of (kots || [])) now.add('K' + t.id);
    for (const t of (bots || [])) now.add('B' + t.id);
    if (readyPrimed) {
      // Per-waiter: buzz only for orders I opened (order_user_id); rows
      // without it (created before this column / quick bills) still toast.
      const mineOnly = (t) => t.order_user_id == null || (state.user && t.order_user_id === state.user.id);
      for (const t of (kots || [])) {
        if (!seenReady.has('K' + t.id) && mineOnly(t))
          toast(`${t.ticket_number || 'KOT'} ready — ${t.table_number || 'table'}`, 'ok');
      }
      for (const t of (bots || [])) {
        if (!seenReady.has('B' + t.id) && mineOnly(t))
          toast(`${t.ticket_number || 'BOT'} ready — ${t.table_number || 'table'}`, 'ok');
      }
      const myNew =
        (kots || []).filter(t => mineOnly(t) && !seenReady.has('K' + t.id)).length +
        (bots || []).filter(t => mineOnly(t) && !seenReady.has('B' + t.id)).length;
      if (navigator.vibrate && myNew > 0) {
        try { navigator.vibrate([120, 60, 120]); } catch (_) {}
      }
    }
    seenReady.clear(); now.forEach(x => seenReady.add(x));
    readyPrimed = true;
  } finally { readyBusy = false; }
}

// ---------- routing ----------
const routes = {
  '#connect': renderConnect,
  '#login': renderLogin,
  '#tables': renderTables,
};
function route() {
  // Query strings ride inside the hash (#table/5?o=3) — strip before matching.
  const h = (location.hash || '#tables').split('?')[0];
  let m;
  if ((m = h.match(/^#table\/(\d+)$/))) { renderOrder(Number(m[1])); return; }
  if ((m = h.match(/^#menu\/(\d+)$/))) { renderMenu(Number(m[1]), null); return; }
  if ((m = h.match(/^#menu\/(\d+)\/o(\d+)$/))) { renderMenu(Number(m[1]), Number(m[2])); return; }
  if ((m = h.match(/^#bill\/(\d+)$/))) { renderBill(Number(m[1])); return; }
  if (h === '#bills') { renderBills(); return; }
  if (h === '#activity') { renderActivity(); return; }
  if (h === '#profile') { renderProfile(); return; }
  if (h === '#tasks') { renderMyTasks(); return; }
  if ((m = h.match(/^#review\/(\d+)$/))) { renderReview(Number(m[1]), null); return; }
  if ((m = h.match(/^#review\/(\d+)\/o(\d+)$/))) { renderReview(Number(m[1]), Number(m[2])); return; }
  if ((m = h.match(/^#orders\/(\d+)$/))) { renderOrderPicker(Number(m[1])); return; }
  if (h === '#quick') { renderQuick(); return; }
  (routes[h] || renderTables)();
}
window.addEventListener('hashchange', route);

function nav(hash) { location.hash = hash; }
window.nav = nav; // inline onclick="nav('…')" resolves via window — the IIFE keeps it private otherwise

// ---------- shared chrome ----------
// ---------- component kit (mockup parity, vanilla) ----------
// Vector icon set (feather-style, stroke=currentColor) — identical rendering
// on every Android skin; the old emoji glyphs varied by device font.
const SVG_OPEN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">';
const IC = {
  back: SVG_OPEN + '<path d="M15 18l-6-6 6-6"/></svg>',
  search: SVG_OPEN + '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>',
  refresh: SVG_OPEN + '<path d="M21 12a9 9 0 1 1-2.6-6.4"/><path d="M21 3v6h-6"/></svg>',
  more: SVG_OPEN + '<circle cx="5" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.6" fill="currentColor" stroke="none"/></svg>',
  close: SVG_OPEN + '<path d="M18 6L6 18M6 6l12 12"/></svg>',
  check: SVG_OPEN + '<path d="M20 6L9 17l-5-5"/></svg>',
  alert: SVG_OPEN + '<path d="M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4"/><circle cx="12" cy="17" r="1.2" fill="currentColor" stroke="none"/></svg>',
  clock: SVG_OPEN + '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/></svg>',
  user: SVG_OPEN + '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5"/></svg>',
  grid: SVG_OPEN + '<rect x="3" y="3" width="7.5" height="7.5" rx="1.5"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="1.5"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="1.5"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.5"/></svg>',
  list: SVG_OPEN + '<path d="M8 6h13M8 12h13M8 18h13"/><circle cx="3.5" cy="6" r="1.2" fill="currentColor" stroke="none"/><circle cx="3.5" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="3.5" cy="18" r="1.2" fill="currentColor" stroke="none"/></svg>',
  printer: SVG_OPEN + '<path d="M7 8V3h10v5"/><rect x="7" y="14" width="10" height="7"/><path d="M7 17H4a1 1 0 0 1-1-1v-6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v6a1 1 0 0 1-1 1h-3"/></svg>',
  bill: SVG_OPEN + '<path d="M6 3h12v18l-2-1.4-2 1.4-2-1.4-2 1.4-2-1.4L6 21z"/><path d="M9 8h6M9 12h6"/></svg>',
  plus: SVG_OPEN + '<path d="M12 5v14M5 12h14"/></svg>',
  minus: SVG_OPEN + '<path d="M5 12h14"/></svg>',
  trash: SVG_OPEN + '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/></svg>',
  send: SVG_OPEN + '<path d="M22 2L11 13"/><path d="M22 2l-7 20-4-9-9-4z"/></svg>',
  transfer: SVG_OPEN + '<path d="M4 7h13M13 3l4 4-4 4"/><path d="M20 17H7M11 21l-4-4 4-4"/></svg>',
  hold: SVG_OPEN + '<path d="M9 4v16M15 4v16" stroke-width="3"/></svg>',
  edit: SVG_OPEN + '<path d="M17 3l4 4L8 20l-5 1 1-5z"/></svg>',
  chef: SVG_OPEN + '<path d="M8 21h8"/><path d="M6 17a5.5 5.5 0 1 1 1.2-10.9A5.5 5.5 0 0 1 16.8 6 5.5 5.5 0 1 1 18 17z"/></svg>',
  glass: SVG_OPEN + '<path d="M7 3h10l-1.2 8a3.9 3.9 0 0 1-7.6 0z"/><path d="M12 14v6M8.5 21h7"/></svg>',
  wifiOff: SVG_OPEN + '<path d="M5 12.5a11 11 0 0 1 3.8-2.4M12 10.1c2.1 0 4.2.6 6 1.8"/><path d="M8.5 16a6 6 0 0 1 3.5-1.1c1 0 2 .2 2.9.7"/><circle cx="12" cy="19.5" r="1.3" fill="currentColor" stroke="none"/><path d="M3 3l18 18"/></svg>',
  star: SVG_OPEN + '<path d="M12 2.5l2.9 5.9 6.6 1-4.7 4.6 1.1 6.5L12 17.5l-5.9 3 1.1-6.5L2.5 9.4l6.6-1z"/></svg>',
  info: SVG_OPEN + '<circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><circle cx="12" cy="7.5" r="1.2" fill="currentColor" stroke="none"/></svg>',
  logout: SVG_OPEN + '<path d="M12 3v9"/><path d="M17.7 6.3a8 8 0 1 1-11.4 0"/></svg>',
  bell: SVG_OPEN + '<path d="M18 9a6 6 0 1 0-12 0c0 6-2.5 7-2.5 7h17S18 15 18 9z"/><path d="M10 20a2.2 2.2 0 0 0 4 0"/></svg>',
  chevron: SVG_OPEN + '<path d="M9 18l6-6-6-6"/></svg>',
  bag: SVG_OPEN + '<path d="M6 7h12l1.2 13H4.8z"/><path d="M9 10V6a3 3 0 0 1 6 0v4"/></svg>',
  backspace: SVG_OPEN + '<path d="M21 5H9L2 12l7 7h12a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1z"/><path d="M17 9.5l-5 5M12 9.5l5 5"/></svg>',
};
function ic(n) { return `<span class="ic">${IC[n] || n}</span>`; }
function liveChip() {
  const tone = !state.online ? 'bad' : state.maintenance ? 'warn' : 'ok';
  const label = !state.online ? 'Offline' : state.maintenance ? 'Maint.' : 'Live';
  return `<span class="live live-${tone}" title="${label}"><i></i>${label}</span>`;
}
// View is >45s without a fresh host read while online — say so on the
// chrome instead of letting a waiter act on a stale table/order.
function staleChip() {
  const age = Date.now() - (state.fetchedAt || 0);
  if (!state.online || !state.fetchedAt || age < 45000) return '';
  return `<span class="live live-warn" title="Last host read ${Math.round(age / 1000)}s ago"><i></i>${Math.round(age / 1000)}s old</span>`;
}
function bannerBox(tone, icon, title, body, actionHtml) {
  return `<div class="bannerbox banner-${tone || 'info'}" role="${tone === 'bad' || tone === 'warn' ? 'alert' : 'status'}">
    ${ic(icon || (tone === 'ok' ? 'check' : tone === 'bad' ? 'alert' : tone === 'warn' ? 'alert' : 'info'))}
    <div class="banner-body">${title ? `<b>${title}</b>` : ''}${body ? `<span>${body}</span>` : ''}</div>
    ${actionHtml || ''}</div>`;
}
function segHtml(name, value, options) {
  return `<div class="seg" role="radiogroup">` + options.map(o =>
    `<button type="button" class="seg-btn${value === o.id ? ' is-on' : ''}" onclick="${o.onclick}">${o.label}</button>`).join('') + `</div>`;
}
function chipBtn(label, active, onclick, opts) {
  opts = opts || {};
  return `<button type="button" class="chip${active ? ' on' : ''}${opts.tone ? ' chip-' + opts.tone : ''}" onclick="${onclick}">${label}${opts.count != null ? ` <b class="chip-count">${opts.count}</b>` : ''}</button>`;
}
function pillBox(tone, label, small) {
  return `<span class="pillx pillx-${tone}${small ? ' pillx-s' : ''}"><i></i>${label}</span>`;
}
function tagBox(tone, icon, label) {
  return `<span class="tagx tagx-${tone || 'neutral'}">${icon ? ic(icon) : ''}${label}</span>`;
}
function emptyBox(icon, title, body, actionHtml) {
  return `<div class="emptybox"><span class="empty-ico">${ic(icon || 'info')}</span><h3>${esc(title)}</h3>${body ? `<p>${body}</p>` : ''}${actionHtml || ''}</div>`;
}
function skeletonTiles(n) {
  return `<div class="tgrid">${Array.from({ length: n || 8 }).map(() => `<div class="tile skeleton"></div>`).join('')}</div>`;
}
function stepperHtml(qty, minusOnclick, plusOnclick, opts) {
  opts = opts || {};
  const minIcon = qty === 1 && !opts.noTrash ? 'trash' : 'minus';
  return `<div class="stepper${opts.lg ? ' stepper-lg' : ''}${opts.disabled ? ' is-disabled' : ''}">
    <button type="button" ${opts.disabled ? 'disabled' : ''} onclick="${minusOnclick}" aria-label="Decrease">${ic(minIcon)}</button>
    <output>${qty}</output>
    <button type="button" ${opts.disabled ? 'disabled' : ''} onclick="${plusOnclick}" aria-label="Increase">${ic('plus')}</button>
  </div>`;
}
function actionbar(innerHtml) { return `<div class="actionbar">${innerHtml}</div>`; }
function tabBar(active) {
  const tabs = [
    ['tables', 'Tables', 'grid', '#tables'],
    ['tasks', 'Tasks', 'bell', '#tasks'],
    ['activity', 'Activity', 'list', '#activity'],
    ...(canPay() ? [['bills', 'Bills', 'bill', '#bills']] : []),
    ['profile', 'Profile', 'user', '#profile'],
  ];
  const unsent = Object.values(state.drafts).filter(d => draftLinesOf(d).length).length;
  const openTasks = (state.myTasks || []).filter(t => t.status === 'pending' || t.status === 'in_progress').length;
  return `<nav class="tabbar">` + tabs.map(([id, label, icon, hash]) => {
    const badge = id === 'tables' && unsent ? unsent
      : (id === 'tasks' && openTasks ? openTasks : null);
    return `<button type="button" class="tab${active === id ? ' is-on' : ''}" onclick="nav('${hash}')">
      <span class="tab-ico">${ic(icon)}${badge ? `<i class="tab-badge">${badge}</i>` : ''}</span><span>${label}</span></button>`;
  }).join('') + `</nav>`;
}
// 'YYYY-MM-DD HH:MM:SS' localtime -> 'now'/'Xm'/'Xh Ym'/'Xd'
function agoLabel(ts) {
  const m = elapsedMin(ts);
  if (m == null) return '';
  if (m < 1) return 'now';
  if (m < 60) return m + 'm';
  const h = Math.floor(m / 60);
  if (h < 24) return h + 'h' + (m % 60 ? ' ' + (m % 60) + 'm' : '');
  return Math.floor(h / 24) + 'd';
}

function appShell(title, bodyHtml, opts) {
  opts = opts || {};
  const connBanner =
    (!state.online ? bannerBox('bad', 'wifiOff', 'Cannot reach the host', 'Your unsent items are safe on this phone. Nothing can be sent right now.',
      `<button class="btn ghost small" style="white-space:nowrap" onclick="resetHost()">Reset host</button>`) : '') +
    (state.maintenance ? bannerBox('warn', 'hold', 'Host is in maintenance', 'Orders are paused for a moment. Unsent items stay on this phone.') : '') +
    (state.outbox.length && state.online ? bannerBox('warn', 'clock', `${state.outbox.length} pending send${state.outbox.length > 1 ? 's' : ''}`, 'Retrying in the background — do not re-enter these items.') : '');
  return `
    <div class="topbar">
      ${opts.back ? `<button class="iconbtn" onclick="${opts.back === true ? 'history.back()' : `nav('${opts.back}')`}" title="Back">${ic('back')}</button>` : ''}
      <div style="flex:1;min-width:0">
        <div class="title">${esc(title)}</div>
        ${opts.sub ? `<div class="who">${opts.sub}</div>` : state.user ? `<div class="who">${esc(state.user.name)} · ${esc(state.user.role)}</div>` : ''}
      </div>
      ${liveChip()}${staleChip()}
      ${opts.right || ''}
      ${opts.refresh ? `<button class="iconbtn" onclick="refreshCurrent()" title="Refresh">${ic('refresh')}</button>` : ''}
      ${opts.logout ? `<button class="iconbtn" onclick="nav('#profile')" title="Profile">${ic('user')}</button>` : ''}
    </div>
    ${connBanner}
    <div class="page${opts.tab ? ' has-tabbar' : ''}">${bodyHtml}</div>
    ${opts.bottom || ''}
    ${opts.tab ? tabBar(opts.tab) : ''}`;
}
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function money(n) { return state.currency + Number(n || 0).toFixed(0); }

// ---------- bottom sheet ----------
// openSheet({title, sub, body, footer, tone, dismissible}) — mockup-styled sheet.
function openSheet(opts) {
  closeSheet();
  if (typeof opts === 'string') opts = { body: opts };
  const w = document.createElement('div');
  w.className = 'sheet-wrap'; w.id = 'sheet-wrap';
  const dismissible = opts.dismissible !== false;
  w.onclick = (e) => { if (e.target === w && dismissible) closeSheet(); };
  w.innerHTML = `<div class="sheet${opts.tone ? ' sheet-' + opts.tone : ''}${opts.tall ? ' sheet-tall' : ''}" role="dialog" aria-modal="true">
    <div class="sheet-grab"></div>
    <div class="sheet-head">
      <div><h2>${esc(opts.title || '')}</h2>${opts.sub ? `<p>${esc(opts.sub)}</p>` : ''}</div>
      ${dismissible ? `<button class="iconbtn" onclick="closeSheet()" title="Close">${ic('close')}</button>` : ''}
    </div>
    <div class="sheet-body">${opts.body || ''}</div>
    ${opts.footer ? `<div class="sheet-foot">${opts.footer}</div>` : ''}
  </div>`;
  document.body.appendChild(w);
}
function closeSheet() { const w = document.getElementById('sheet-wrap'); if (w) w.remove(); }
window.closeSheet = closeSheet;
// confirmSheet replaces window.confirm — button stores a one-shot callback.
window._confirmOk = null;
function confirmSheet(title, body, okLabel, onOk, danger) {
  window._confirmOk = onOk;
  openSheet({
    title, body: `<p class="muted">${body}</p>`, tone: danger ? 'bad' : undefined,
    footer: `<button class="btn ${danger ? 'danger' : 'primary'} block" onclick="doConfirmOk()">${esc(okLabel || 'Confirm')}</button>
             <button class="btn ghost block" style="margin-top:8px" onclick="closeSheet()">Back</button>`,
  });
}
window.doConfirmOk = function () { const f = window._confirmOk; window._confirmOk = null; closeSheet(); if (f) f(); };

// 'YYYY-MM-DD HH:MM:SS' localtime -> minutes elapsed
function elapsedMin(ts) {
  if (!ts) return null;
  const d = new Date(String(ts).replace(' ', 'T'));
  const m = Math.floor((Date.now() - d.getTime()) / 60000);
  return Number.isFinite(m) && m >= 0 ? m : null;
}
function elapsedLabel(ts) {
  const m = elapsedMin(ts);
  if (m == null) return '';
  return m < 60 ? m + 'm' : Math.floor(m / 60) + 'h' + (m % 60 ? ' ' + (m % 60) + 'm' : '');
}
function clockHHMM(ts) {
  const m = String(ts || '').match(/(\d{2}):(\d{2})(?::\d{2})?$/);
  return m ? m[1] + ':' + m[2] : '';
}
// Outbox op ages are Date.now() epochs — elapsedMin/agoLabel parse the
// 'YYYY-MM-DD HH:MM:SS' string shape instead, so they can't be reused here.
function opAge(epochMs) {
  const m = Math.floor((Date.now() - epochMs) / 60000);
  if (!Number.isFinite(m) || m < 1) return 'now';
  if (m < 60) return m + 'm';
  const h = Math.floor(m / 60);
  if (h < 24) return h + 'h';
  return Math.floor(h / 24) + 'd';
}
const canTransfer = () => state.user && ['owner', 'manager'].includes(state.user.role);
const canPay = () => !!state.user && ['owner', 'manager', 'cashier'].includes(state.user.role);
const isOwner = () => !!state.user && state.user.role === 'owner';

const root = document.getElementById('app');
function mount(html) { root.innerHTML = html; }
function mountApp(title, bodyHtml, opts) { mount(appShell(title, bodyHtml, opts)); }

window.refreshCurrent = refreshCurrent;
function refreshCurrent() { window._tablesForce = true; route(); }
// Banner/queue repaint hook used by connectivity + outbox paths — without it
// every online-state flip threw ReferenceError inside api()/invoke() and the
// error surfaced as a dead screen.
function render() { route(); }

// ---------- connect ----------
function renderConnect() {
  mount(`
    <div class="page"><div class="centerbox">
      <div class="card">
        <h3 style="margin-top:0">Connect to HotelBarDost host</h3>
        <p class="muted small">Open <b>http://&lt;host-ip&gt;:4077/m/</b> on this phone, or enter the host address shown in the desktop app's LAN panel.</p>
        <div class="field"><label>Host address</label>
          <input id="host-in" value="${esc(state.host)}" placeholder="http://192.168.1.10:4077" inputmode="url">
        </div>
        <div id="conn-err" class="err"></div>
        <button class="btn primary block" onclick="doConnect()">Connect</button>
        <button class="btn ghost block" style="margin-top:8px" onclick="findHost()">Find host on this network</button>
      </div>
    </div></div>`);
}
window.doConnect = async function () {
  const v = document.getElementById('host-in').value.trim().replace(/\/+$/, '');
  const err = document.getElementById('conn-err');
  err.textContent = '';
  try {
    const h = await hello(v);
    if (!h || h.mode !== 'host') throw new Error('Not a HotelBarDost host');
    state.host = v; lsSet(LS.host, v); setOnlineFlag(true);
    nav('#login');
  } catch (e) {
    err.textContent = 'Could not reach host: ' + (e.message || e);
  }
};

// ---------- login ----------
async function renderLogin() {
  mountApp('Sign in', '<div class="loading">Loading users…</div>');
  try {
    const r = await invoke('auth:getActiveUsers', []);
    state.users = (r && r.users) || [];
    // id -> user map so onclick handlers pass only numbers (no quoting bugs).
    window._usersById = {}; state.users.forEach(u => { window._usersById[u.id] = u; });
    state.maintenance = false;
    setOnlineFlag(true);
  } catch (e) {
    if (e.code !== 'NOT_AUTHENTICATED') {
      mount(appShell('Sign in', `<div class="card centerbox"><div class="err">Host unreachable.</div>
        <div id="conn-err" class="muted small"></div>
        <button class="btn primary block" onclick="findHost()">Find host on this network</button>
        <button class="btn ghost block" style="margin-top:8px" onclick="nav('#connect')">Change host</button>
        <button class="btn danger block" style="margin-top:8px" onclick="resetHost()">Reset host link</button></div>`, {}));
      setOnlineFlag(false);
      // Host likely moved IP after a router reboot — same subnet, new
      // address. Auto-sweep once; the phones heal themselves.
      findHost();
      return;
    }
  }
  const tiles = state.users.map(u => `
    <button class="btn ghost block" style="margin-bottom:8px;justify-content:flex-start"
      onclick="pickUser(${u.id})">
      ${esc(u.name)} <span class="muted" style="margin-left:auto">${esc(u.role)}</span>
    </button>`).join('');
  mountApp('Sign in', `<div class="centerbox">${tiles || '<div class="empty">No active users on host</div>'}
    <button class="btn ghost block" onclick="nav('#connect')">Change host</button></div>`);
}
window.pickUser = function (id) {
  const u = (window._usersById || {})[id] || {};
  if (u.has_pin) renderPinLogin(id, u.name, u.role); else renderPwLogin(id, u.name, u.role);
};
function renderPinLogin(id, name, role) {
  let pin = '';
  let submitting = false;
  const dots = () => `<div class="pin-dots">${[0, 1, 2, 3].map(i => `<span class="${i < pin.length ? 'on' : ''}"></span>`).join('')}</div>`;
  const paint = () => {
    mountApp('Sign in — ' + name, `<div class="centerbox"><div class="card">
      <div id="pin-dots">${dots()}</div>
      <div class="pinpad" id="pinpad"></div>
      <div id="pin-err" class="err" style="text-align:center;margin-top:8px"></div>
      <button class="btn ghost block" style="margin-top:10px" onclick="renderPwLogin(${id})">Use password instead</button>
    </div></div>`);
    const pad = document.getElementById('pinpad');
    '123456789'.split('').concat(['C', '0', '⌫']).forEach(k => {
      const b = document.createElement('button');
      b.innerHTML = k === '⌫' ? ic('backspace') : k;
      b.onclick = () => {
        if (k === 'C') pin = '';
        else if (k === '⌫') pin = pin.slice(0, -1);
        else if (pin.length < 4) pin += k; // host PINs are exactly 4 digits
        document.getElementById('pin-dots').innerHTML = dots();
        if (pin.length === 4 && !submitting) submitPin();
      };
      pad.appendChild(b);
    });
  };
  async function submitPin() {
    if (submitting || pin.length !== 4) return;
    submitting = true;
    try {
      const r = await invoke('auth:loginWithPin', [{ userId: id, pin }]);
      if (r && r.success && r.token) {
        state.token = r.token; state.user = r.user;
        lsSet(LS.token, r.token); lsSet(LS.user, r.user);
        loadDraftsFor();
        refreshMyTasks().catch(() => {});
        pin = ''; startSse(); nav('#tables');
      } else {
        document.getElementById('pin-err').textContent = (r && r.error) || 'Incorrect PIN';
        pin = ''; document.getElementById('pin-dots').innerHTML = dots();
      }
    } catch (e) {
      document.getElementById('pin-err').textContent = e.message || 'Host unreachable';
      pin = ''; document.getElementById('pin-dots').innerHTML = dots();
    } finally { submitting = false; }
  }
  paint();
}
function renderPwLogin(id, name, role) {
  const u = (window._usersById || {})[id] || {};
  name = name || u.name || '';
  mountApp('Sign in — ' + name, `<div class="centerbox"><div class="card">
    <div class="field"><label>Email</label><input id="pw-email" type="email" autocomplete="username"></div>
    <div class="field"><label>Password</label><input id="pw-pass" type="password" autocomplete="current-password"></div>
    <div id="pw-err" class="err"></div>
    <button class="btn primary block" onclick="doPwLogin()">Sign in</button>
  </div></div>`);
}
window.renderPwLogin = renderPwLogin;
window.doPwLogin = async function () {
  const email = document.getElementById('pw-email').value.trim();
  const password = document.getElementById('pw-pass').value;
  const err = document.getElementById('pw-err');
  try {
    const r = await invoke('auth:login', [{ email, password }]);
    if (r && r.success && r.token) {
      state.token = r.token; state.user = r.user;
      lsSet(LS.token, r.token); lsSet(LS.user, r.user);
      loadDraftsFor();
      refreshMyTasks().catch(() => {});
      startSse(); nav('#tables');
    } else err.textContent = (r && r.error) || 'Login failed';
  } catch (e) { err.textContent = e.message || 'Host unreachable'; }
};
// Forget the saved host link entirely (dead/changed host, moved network) —
// wipes host + session and lands on the connect screen for a fresh pair.
// Offered wherever the host is unreachable so a waiter is never trapped on
// an error screen with only Retry.
window.resetHost = function () {
  confirmSheet('Reset host link?',
    'This phone will forget the saved host (' + esc(state.host || '') + ') and sign out. You can connect again with the correct host address — the desktop LAN panel shows it.',
    'Reset host', () => {
      lsDel(LS.host); lsDel(LS.token); lsDel(LS.user);
      state.host = null; state.token = null; state.user = null;
      if (es) { es.close(); es = null; }
      location.hash = '#connect';
    }, true);
};
window.doLogout = async function () {
  try { await invoke('auth:logout', []); } catch (_) {}
  state.token = null; state.user = null; state.drafts = {};
  seenReady.clear(); readyPrimed = false;
  lsDel(LS.token); lsDel(LS.user);
  if (es) { es.close(); es = null; }
  nav('#login');
};

// ---------- tables ----------
const tui = { floor: null, filter: 'all', q: '', searchOpen: false };
window.tuiSet = function (patch) { Object.assign(tui, patch); paintTables(); };

function tableStatusOf(t) {
  if (t.status === 'inactive') return 'inactive';
  if (!t.order_status) return 'available';
  return t.order_status === 'billed' ? 'billing' : 'occupied';
}
function draftCount(tId, oId) {
  let n = 0;
  for (const l of getDraft(tId, oId)) n += Number(l.quantity) || 0;
  return n;
}
function tableDraftCount(tId) {
  let n = 0;
  for (const k of Object.keys(state.drafts)) {
    const ls = draftLinesOf(state.drafts[k]);
    if (!ls.length) continue;
    if (k === 't:' + tId) {
      n += ls.reduce((s, l) => s + l.quantity, 0);
    } else if (k.startsWith('o:')) {
      const ot = (state.orderTables || {})[k.slice(2)];
      if (ot === tId) n += ls.reduce((s, l) => s + l.quantity, 0);
    }
  }
  return n;
}
// Oldest draft-create time for a table (covers t: + o: keys) — resume bar age.
function tableDraftAt(tId) {
  let at = null;
  for (const k of Object.keys(state.drafts)) {
    const v = state.drafts[k];
    if (!draftLinesOf(v).length) continue;
    const mine = k === 't:' + tId || (k.startsWith('o:') && (state.orderTables || {})[k.slice(2)] === tId);
    if (mine && v && v.at && (at == null || v.at < at)) at = v.at;
  }
  return at;
}
function needsAttention(t) {
  return tableDraftCount(t.id) > 0 || Number(t.bill_requested) > 0 || t.order_status === 'held';
}
async function renderTables() {
  if (!state.token) { nav('#login'); return; }
  gcDrafts();
  const right = `<button class="iconbtn" onclick="nav('#quick')" title="Parcel / delivery order">${ic('bag')}</button><button class="iconbtn${tui.searchOpen ? ' is-active' : ''}" onclick="tuiToggleSearch()" title="Search tables">${ic('search')}</button>`;
  const opts = { logout: true, refresh: true, right, tab: 'tables',
    sub: esc(state.restName || 'Tables') + (state.user ? ' · ' + esc(state.user.name) : '') };
  // Nav-back paints instantly from cache; the refresh button and SSE-driven
  // refreshCurrent() set _tablesForce so live data is never withheld.
  if (!window._tablesForce && state.tables && state.tablesAt && Date.now() - state.tablesAt < 8000) {
    mountApp('Tables', '', opts);
    paintTables();
    return;
  }
  window._tablesForce = false;
  mountApp('Tables', (state.tables && state.tables.length) ? '<div class="loading">Loading…</div>' : skeletonTiles(8), opts);
  try {
    state.tables = await api('tables:getAll') || [];
    state.tablesAt = Date.now();
  } catch (e) {
    if (e.code === 'NOT_AUTHENTICATED') return;
    mountApp('Tables', `<div class="card"><div class="err">${esc(e.message)}</div>
      <button class="btn ghost block" onclick="refreshCurrent()">Retry</button>
      <button class="btn danger block" style="margin-top:8px" onclick="resetHost()">Reset host link</button></div>`,
      { logout: true, refresh: true, tab: 'tables' });
    return;
  }
  await loadSettings();
  paintTables();
}
function paintTables() {
  const T = state.tables || [];
  const me = state.user;
  const floors = [];
  for (const t of T) {
    const f = t.floor_name || 'Tables';
    if (!floors.includes(f)) floors.push(f);
  }
  if (tui.floor == null && floors.length) tui.floor = floors[0];
  const floorCount = (f) => T.filter(t => (t.floor_name || 'Tables') === f && t.order_status).length;
  const counts = {
    mine: me ? T.filter(t => t.opened_by_id === me.id).length : 0,
    free: T.filter(t => !t.order_status && t.status !== 'inactive').length,
    attn: T.filter(needsAttention).length,
  };
  const q = tui.q.trim().toLowerCase();
  const match = (t) => {
    if (q) {
      const hay = ((t.table_number || '') + ' ' + (t.table_label || '') + ' ' + (t.opened_by_name || '')).toLowerCase();
      if (!hay.includes(q)) return false;
    } else if (tui.floor && floors.length > 1) {
      if ((t.floor_name || 'Tables') !== tui.floor) return false;
    }
    if (tui.filter === 'mine') return me && t.opened_by_id === me.id;
    if (tui.filter === 'free') return !t.order_status && t.status !== 'inactive';
    if (tui.filter === 'attn') return needsAttention(t);
    return true;
  };
  const shown = T.filter(match);

  const headExtra = `
    ${tui.searchOpen ? `<div class="searchbar">${ic('search')}<input type="search" id="tui-q" placeholder="Table number or waiter" value="${esc(tui.q)}" oninput="tuiSearch(this.value)">${tui.q ? `<button type="button" onclick="tuiSearch('')" aria-label="Clear">${ic('close')}</button>` : ''}</div>` : ''}
    <div class="chips chiprow">${floors.map(f => chipBtn(esc(f) + ' ' + floorCount(f), !q && tui.floor === f, `tuiSet({floor:'${String(f).replace(/'/g, "\\'")}'})`)).join('')}</div>
    <div class="filterrow">${segHtml('show', tui.filter, [
      { id: 'all', label: 'All', onclick: "tuiSet({filter:'all'})" },
      { id: 'mine', label: 'Mine ' + counts.mine, onclick: "tuiSet({filter:'mine'})" },
      { id: 'free', label: 'Free ' + counts.free, onclick: "tuiSet({filter:'free'})" },
      { id: 'attn', label: 'Needs you ' + counts.attn, onclick: "tuiSet({filter:'attn'})" },
    ])}</div>`;

  const grid = shown.length
    ? `<div class="tgrid">${shown.map(tileHtml).join('')}</div>`
    : emptyBox(q ? 'search' : 'grid',
        q ? 'No table matches "' + esc(q) + '"' : tui.filter === 'mine' ? 'You have no open tables here' : tui.filter === 'free' ? 'No free tables on this floor' : tui.filter === 'attn' ? 'Nothing needs you right now' : 'No tables',
        q ? 'Try the table number (for example 7 or G2).' : 'Try another floor, or show all tables.',
        '<button class="btn ghost" onclick="tuiSet({filter:\'all\',q:\'\',searchOpen:false})">Show all tables</button>');

  const draftTids = T.filter(t => tableDraftCount(t.id) > 0).map(t => t.id);
  const firstAt = draftTids.length ? tableDraftAt(draftTids[0]) : null;
  const qDraft = getDraft(0, null);
  const qn = qDraft.reduce((s, d) => s + d.quantity, 0);
  const qResume = qn ? `
    <button type="button" class="resume" onclick="nav('#quick')">
      <span class="resume-ico">${ic('bag')}</span>
      <span class="resume-txt"><b>Quick order: ${qn} unsent item${qn !== 1 ? 's' : ''}</b><i>Saved on this phone only</i></span>
      ${ic('chevron')}
    </button>` : '';
  const resume = draftTids.length ? `
    <button type="button" class="resume" onclick="openTable(${draftTids[0]})">
      <span class="resume-ico">${ic('edit')}</span>
      <span class="resume-txt"><b>${esc((T.find(t => t.id === draftTids[0]) || {}).table_number || 'Table')}: ${tableDraftCount(draftTids[0])} unsent item${tableDraftCount(draftTids[0]) !== 1 ? 's' : ''}</b><i>${draftTids.length > 1 ? '+' + (draftTids.length - 1) + ' more table(s) · ' : ''}Saved on this phone only${firstAt ? ' · drafted ' + fmtHM(firstAt) : ''}</i></span>
      ${ic('chevron')}
    </button>` : '';
  const resumes = qResume + resume;

  const body = headExtra + grid + `
    <div class="legend">${[
      ['s-available', 'Free'], ['s-occupied', 'Open'], ['s-billing', 'Billing'],
      ['s-reserved', 'Reserved'], ['s-inactive', 'Inactive'],
    ].map(([c, l]) => `<span><i class="lg ${c}"></i>${l}</span>`).join('')}</div>` + resumes;

  const page = document.querySelector('#app .page');
  if (page) { page.innerHTML = body; return; }
  mountApp('Tables', body, { logout: true, refresh: true, tab: 'tables',
    right: `<button class="iconbtn" onclick="nav('#quick')" title="Parcel / delivery order">${ic('bag')}</button><button class="iconbtn${tui.searchOpen ? ' is-active' : ''}" onclick="tuiToggleSearch()" title="Search tables">${ic('search')}</button>`,
    sub: esc(state.restName || 'Tables') + (state.user ? ' · ' + esc(state.user.name) : '') });
}

// ---------- quick order (parcel / delivery — no table) ----------
// Quick drafts use the 't:0' bucket — table id 0 never exists, so it can
// never collide with a real table's draft. The chosen type lives only in
// state.quickType for the session; the send bakes it into orders:create.
function renderQuick() {
  if (!state.token) { nav('#login'); return; }
  const qd = getDraft(0, null);
  const qn = qd.reduce((s, d) => s + d.quantity, 0);
  mountApp('Quick order', `
    ${qn ? bannerBox('info', 'edit', qn + ' unsent item' + (qn !== 1 ? 's' : '') + ' on this phone',
      'They go into the next quick order you start — pick the type below.') : ''}
    <div class="card">
      <button class="btn ghost block" style="justify-content:space-between;margin-bottom:8px" onclick="quickStart('takeaway')">
        <span>${ic('bag')} <b>Parcel / Takeaway</b></span><span class="muted small">customer picks up</span>
      </button>
      <button class="btn ghost block" style="justify-content:space-between" onclick="quickStart('delivery')">
        <span>${ic('send')} <b>Delivery</b></span><span class="muted small">goes to an address</span>
      </button>
    </div>
    <div class="muted small" style="margin-top:8px">The cashier sees this as a quick order on the host — billing happens at the counter.</div>`,
    { back: '#tables', sub: 'No table needed' });
}
window.quickStart = function (type) {
  state.quickType = type === 'delivery' ? 'delivery' : 'takeaway';
  nav('#menu/0');
};
window.tuiToggleSearch = function () {
  tui.searchOpen = !tui.searchOpen;
  if (!tui.searchOpen) tui.q = '';
  paintTables();
  const i = document.getElementById('tui-q');
  if (i) i.focus();
};
window.tuiSearch = function (v) {
  tui.q = v;
  clearTimeout(tui._deb);
  tui._deb = setTimeout(() => {
    paintTables();
    const i = document.getElementById('tui-q');
    if (i) { i.focus(); try { i.setSelectionRange(i.value.length, i.value.length); } catch (_) {} }
  }, 120);
};
async function loadSettings() {
  try {
    const s = await api('settings:getAll');
    const cur = s && (s.currency_symbol || s.currency);
    if (cur) state.currency = cur;
    const name = s && s.restaurant_name;
    if (name) { state.restName = name; document.title = name + ' — Waiter'; }
    if (s) state.settings = s;
  } catch (_) {}
}

// ---------- pricing (MRP parity with desktop) ----------
// Mirrors src/components/pos/posUtils.js: 'mrp' display mode charges the
// sealed-bottle tier; everything else falls back to base menu price.
async function ensurePricing() {
  if (state.pricingAt && Date.now() - state.pricingAt < 60000 && state.tierMap) return;
  try {
    const tiers = await api('menu:getAllTiers');
    if (tiers) state.tierMap = tiers;
    state.pricingAt = Date.now();
  } catch (_) { /* offline — base prices stand */ }
}
function priceFor(item, tableId) {
  const t = (state.tierMap || {})[item.id] || {};
  // Per-area/floor tiers removed — MRP view (sealed bottles) else base price.
  if ((state.settings && state.settings.price_display_mode) === 'mrp') {
    const mrp = Number(t.mrp);
    if (mrp > 0) return mrp;
  }
  return Number(item.price) || 0;
}
function tileHtml(t) {
  const st = tableStatusOf(t);
  const mine = state.user && t.opened_by_id === state.user.id;
  const unsent = tableDraftCount(t.id);
  const since = t.order_created_at;
  const ago = agoLabel(since);
  const metaLabel = t.order_status
    ? (Number(t.bill_requested) > 0 && t.order_status !== 'billed'
        ? 'Asked ' + (ago === 'now' ? 'just now' : ago + ' ago')
        : t.order_status === 'billed' ? 'Billed ' + (ago === 'now' ? 'just now' : ago + ' ago')
        : 'Opened ' + (ago === 'now' ? 'just now' : ago + ' ago'))
    : ((t.capacity || t.seats || '') + ' seats');
  const slow = t.order_status === 'open' && (elapsedMin(since) || 0) >= 30;
  const badges = [];
  if (unsent) badges.push(tagBox('draft', 'edit', unsent + ' unsent'));
  if (Number(t.bill_requested) > 0 && st !== 'billing') badges.push(tagBox('warn', 'bill', 'Bill asked'));
  if (Number(t.active_order_count) > 1) badges.push(tagBox('info', null, 'x' + t.active_order_count));
  if (t.merged_into || (t.merged_members || []).length) badges.push(tagBox('info', null, 'Merged'));
  if (t.order_status === 'held') badges.push(tagBox('warn', 'hold', 'Held'));
  const pill = st === 'available' ? pillBox('free', 'Free', true)
    : st === 'billing' ? pillBox('bad', 'Billing', true)
    : st === 'occupied' ? pillBox('ok', t.order_status === 'held' ? 'Held' : 'Open', true)
    : pillBox('mut', 'Off', true);
  return `<button class="tile s-${st}${slow ? ' is-slow' : ''}" onclick="openTable(${t.id})">
    <span class="tile-top"><b class="tile-code">${esc(t.table_number)}</b>${pill}</span>
    <span class="tile-name">${esc(t.table_label || t.table_number)}${mine ? ' <em class="tile-mine">You</em>' : ''}</span>
    <span class="tile-meta">${ic(t.order_status ? 'clock' : 'user')}${esc(metaLabel)}</span>
    <span class="tile-sum">${t.order_status ? `<b>${t.item_count || 0}</b> items${t.opened_by_name && !mine ? `<i> · ${esc(t.opened_by_name)}</i>` : ''}${t.current_bill > 0 ? ` · ${money(t.current_bill)}` : ''}` : `<i class="is-free">Tap to start an order</i>`}</span>
    ${badges.length ? `<span class="tile-badges">${badges.join('')}</span>` : ''}
  </button>`;
}
window.openTable = function (tableId) {
  // Merged member → orders live on the host table; open that instead.
  const t = state.tables.find(x => x.id === tableId);
  nav('#orders/' + (t && t.merged_into ? t.merged_into : tableId));
};

// ---------- order picker (multi-bill tables) ----------
async function renderOrderPicker(tableId) {
  if (!state.token) { nav('#login'); return; }
  mountApp('Table', '<div class="loading">Loading…</div>', { back: true });
  let orders;
  try { orders = await api('orders:getTableOrders', tableId); } catch (e) {
    mountApp('Table', `<div class="card"><div class="err">${esc(e.message)}</div></div>`, { back: true });
    return;
  }
  orders = Array.isArray(orders) ? orders : [];
  const t = state.tables.find(x => x.id === tableId) || {};
  // Track order_id -> table_id so order-scoped drafts can attribute back.
  state.orderTables = state.orderTables || {};
  orders.forEach(o => { state.orderTables[o.order_id] = tableId; });
  const rows = orders.map(o => {
    const st = o.order_status;
    const payTone = o.payment_state === 'paid' ? 'ok' : o.payment_state === 'partially_paid' ? 'warn' : o.bill_id ? 'bad' : null;
    const payLbl = o.payment_state === 'paid' ? 'Paid' : o.payment_state === 'partially_paid' ? 'Part paid' : o.bill_id ? 'Unpaid' : null;
    const label = o.bill_number ? `Bill ${o.bill_number}` : `Order #${o.order_id}`;
    const draftN = draftLinesOf(state.drafts['o:' + o.order_id]).reduce((s, l) => s + l.quantity, 0);
    return `<button class="arow" onclick="nav('#table/${tableId}?o=${o.order_id}')">
      <span class="arow-ico">${ic(st === 'billed' ? 'bill' : st === 'held' ? 'hold' : 'list')}</span>
      <span class="arow-txt"><b>${esc(label)}</b>
        <i>${esc(st.toUpperCase())}${o.bill_requested_at ? ' · bill asked' : ''}${o.user_name ? ' · ' + esc(o.user_name) : ''}${draftN ? ' · ' + draftN + ' unsent' : ''}</i></span>
      ${o.order_total != null ? `<b>${money(o.order_total)}</b>` : ''}
      ${payLbl ? tagBox(payTone, null, payLbl) : ''}
      ${ic('chevron')}
    </button>`;
  }).join('');
  // A table-keyed draft (new-order flow) is invisible to the order list —
  // surface it as its own row so it never looks lost on the picker.
  const td = draftEntry(tableId, null);
  const tdLines = td ? td.lines : [];
  const tdN = tdLines.reduce((s, l) => s + l.quantity, 0);
  const draftRow = tdN ? `<button class="arow" onclick="nav('#table/${tableId}?new=1')">
      <span class="arow-ico">${ic('edit')}</span>
      <span class="arow-txt"><b>Not sent yet — ${tdN} item${tdN !== 1 ? 's' : ''}</b>
        <i>ON THIS PHONE ONLY · ${money(tdLines.reduce((s, l) => s + l.quantity * l.unit_price, 0))}</i></span>
      ${ic('chevron')}
    </button>` : '';
  mountApp(`Table ${esc(t.table_number || tableId)}`, `
    ${draftRow}${rows || emptyBox('list', 'No active orders', 'Start one with + New order below.')}
    <button class="btn primary block" style="margin-top:10px" onclick="newOrder(${tableId})">+ New order</button>`,
    { back: '#tables', sub: esc(t.floor_name || 'Table') });
}
// Straight to the menu — the draft stays phone-local until Send, so the
// intermediate "NEW ORDER — nothing sent" screen is a wasted tap. For an
// occupied table this is an additional order; ?new=1 propagates allowNew.
window.newOrder = function (tableId) { nav('#menu/' + tableId); };
// P0-3 handlers — move a pre-order table draft onto the live order, or drop it.
window.attachOldDraft = function (tableId, orderId) {
  const e = draftEntry(tableId, null);
  if (e && e.lines.length) setDraft(tableId, orderId, e.lines);
  delete state.drafts['t:' + tableId]; saveDrafts();
  closeSheet(); refreshCurrent();
};
window.dropOldDraft = function (tableId) {
  delete state.drafts['t:' + tableId]; saveDrafts();
  closeSheet(); refreshCurrent();
};

// ---------- order screen ----------
function draftKey(tableId, orderId) { return orderId ? 'o:' + orderId : 't:' + tableId; }
// Drafts older than DRAFT_TTL_MS since last edit are evicted — an overnight
// draft must never ride onto the next party's order.
const DRAFT_TTL_MS = 12 * 3600 * 1000;
function fmtHM(ms) { const d = new Date(ms); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); }
// Shape: { at: firstCreated, touched: lastEdit, lines: [...] }. Legacy bare
// arrays are upgraded in place (age unknowable → treated as fresh once).
function draftEntry(tableId, orderId) {
  const k = draftKey(tableId, orderId);
  const v = state.drafts[k];
  if (!v) return null;
  if (Array.isArray(v)) {
    const e = { at: Date.now(), touched: Date.now(), lines: v };
    state.drafts[k] = e; saveDrafts();
    return e;
  }
  return v;
}
function getDraft(tableId, orderId) { const e = draftEntry(tableId, orderId); return e ? e.lines : []; }
function setDraft(tableId, orderId, lines) {
  const k = draftKey(tableId, orderId);
  if (lines && lines.length) {
    const ex = state.drafts[k];
    const keep = ex && !Array.isArray(ex) ? ex.at : null;
    state.drafts[k] = { at: keep || Date.now(), touched: Date.now(), lines };
  } else delete state.drafts[k];
  saveDrafts();
}
function draftLinesOf(v) { return Array.isArray(v) ? v : (v && v.lines) || []; }
function gcDrafts() {
  const now = Date.now();
  let n = 0;
  for (const k of Object.keys(state.drafts)) {
    const v = state.drafts[k];
    const touched = Array.isArray(v) ? 0 : (v && (v.touched || v.at)) || 0;
    if (!touched || now - touched > DRAFT_TTL_MS) { delete state.drafts[k]; n++; }
  }
  if (n) { saveDrafts(); }
  return n;
}

async function renderOrder(tableId) {
  if (!state.token) { nav('#login'); return; }
  const q = location.hash.split('?')[1] || '';
  const params = new URLSearchParams(q);
  const forcedOrderId = params.get('o') ? Number(params.get('o')) : null;
  const isNew = params.get('new') === '1';

  mountApp('Order', '<div class="loading">Loading…</div>', { back: true });
  let order = null;
  try {
    if (forcedOrderId) order = await api('orders:getById', forcedOrderId);
    else if (!isNew) order = await api('orders:getActiveByTable', tableId);
  } catch (e) {
    if (e.code === 'NOT_AUTHENTICATED') return;
    mountApp('Order', `<div class="card"><div class="err">${esc(e.message)}</div></div>`, { back: true });
    return;
  }
  if (order && order.status === 'billed') { nav('#bill/' + order.id); return; }

  const orderId = order ? order.id : null;
  // P0-3: a table-keyed draft that predates this order belongs to an earlier
  // party — confirm before it silently attaches to tonight's guests.
  const te = orderId ? draftEntry(tableId, null) : null;
  if (te && te.lines.length && te.at && order && order.created_at) {
    const openedAt = new Date(String(order.created_at).replace(' ', 'T')).getTime();
    if (openedAt && te.at < openedAt - 60000) {
      const n = te.lines.reduce((s, l) => s + l.quantity, 0);
      openSheet({
        title: 'Older draft found', tone: 'warn',
        body: bannerBox('warn', 'clock', 'Unsent items from ' + fmtHM(te.at),
          esc(n + ' item' + (n !== 1 ? 's' : '') + ' on this phone were drafted before this order opened (' +
          fmtHM(openedAt) + '). They may belong to a previous party.')),
        footer: `<button class="btn primary block" onclick="attachOldDraft(${tableId},${orderId})">Attach to this order</button>
                 <button class="btn ghost danger-text block" style="margin-top:8px" onclick="dropOldDraft(${tableId})">Discard them</button>
                 <button class="btn ghost block" style="margin-top:8px" onclick="closeSheet()">Decide later</button>`
      });
    }
  }
  const draft = getDraft(tableId, orderId);
  // sent map + ticket list come from ONE scoped fetch (order_id filter)
  let ticketBundle = { kots: [], bars: [] };
  let ticketFetchFailed = false;
  if (orderId) {
    try { ticketBundle = await fetchTicketBundle(orderId); }
    catch (_) { ticketFetchFailed = true; }
  }
  const sentMap = buildSentMap(orderId, ticketBundle);

  const items = (order && order.items) || [];
  // itemId -> {name, notes, quantity} so onclick handlers pass only numbers.
  window._orderItems = {}; items.forEach(oi => { window._orderItems[oi.id] = oi; });
  const editable = order && (order.status === 'open' || order.status === 'held');
  const itemRows = items.map(oi => {
    const sent = sentMap[lineKey(oi)] || 0;
    const pill = sent >= oi.quantity ? pillBox('ok', 'Sent', true)
      : sent > 0 ? pillBox('warn', sent + '/' + oi.quantity + ' sent', true)
      : pillBox('draft', 'On host', true);
    return `<div class="line">
      <div class="line-main"><b>${esc(oi.item_name)}</b>${oi.notes ? `<span class="line-sub">${esc(oi.notes)}</span>` : ''}${pill}</div>
      ${editable ? `<div class="stepper">
        <button onclick="decItem(${orderId},${oi.id})">${ic(oi.quantity === 1 ? 'trash' : 'minus')}</button>
        <output>${oi.quantity}</output>
        <button onclick="incItem(${orderId},${oi.id})">${ic('plus')}</button>
        <button class="notebtn" title="Item note" onclick="itemNote(${orderId},${oi.id})">${ic('edit')}</button>
      </div>` : `<span class="line-qty">${oi.quantity}</span>`}
      <div class="line-amt">${money(oi.quantity * oi.unit_price)}</div>
    </div>`;
  }).join('');

  // Not-sent draft block — amber card, clearly local-only
  const draftTotal = draft.reduce((s, d) => s + d.quantity * d.unit_price, 0);
  const draftCount = draft.reduce((s, d) => s + d.quantity, 0);
  const draftRows = draft.map((d, i) => `<div class="line">
      <div class="line-main"><b>${esc(d.name)}</b>${d.notes ? `<span class="line-sub">${esc(d.notes)}</span>` : ''}${pillBox('draft', stationLabel(d), true)}</div>
      <div class="stepper">
        <button onclick="draftQty(${tableId},${orderId || 0},${i},-1)">${ic(d.quantity === 1 ? 'trash' : 'minus')}</button>
        <output onclick="draftQtyPromptIdx(${tableId},${orderId || 0},${i},${d.quantity})">${d.quantity}</output>
        <button onclick="draftQty(${tableId},${orderId || 0},${i},1)">${ic('plus')}</button>
        <button class="notebtn" title="Item note" onclick="draftNote(${tableId},${orderId || 0},${i})">${ic('edit')}</button>
      </div>
      <div class="line-amt">${money(d.quantity * d.unit_price)}</div>
    </div>`).join('');

  const total = items.reduce((s, i) => s + i.quantity * i.unit_price, 0) + draftTotal;
  const hasDraft = draft.length > 0;
  const canSend = hasDraft && (order ? ['open', 'held'].includes(order.status) : true);

  const bottom = actionbar(`
    <button class="btn ghost" onclick="nav('#menu/${tableId}${orderId ? '/o' + orderId : ''}')">${ic('plus')} Items</button>
    <button class="btn primary grow" ${canSend ? '' : 'disabled'} onclick="nav('#review/${tableId}${orderId ? '/o' + orderId : ''}${isNew ? '?new=1' : ''}')">
      ${hasDraft ? `Review ${draftCount} item${draftCount !== 1 ? 's' : ''} · ${money(draftTotal)}` : 'Review & send'}</button>`);

  const custLine = order && (order.customer_name || order.customer_phone)
    ? `<div class="billrow" style="padding-top:0"><span class="muted">Customer</span><span>${esc(order.customer_name || '')}${order.customer_phone ? ' · ' + esc(order.customer_phone) : ''}</span></div>` : '';

  const tLbl = order ? order.table_number : (state.tables.find(x => x.id === tableId) || {}).table_number || tableId;
  mountApp(`Table ${esc(tLbl)}`,
    `${order && order.status === 'held' ? bannerBox('warn', 'hold', 'On hold', 'This table is paused. Resume it to send new items.') : ''}
    ${order && order.status === 'cancelled' ? bannerBox('bad', 'alert', 'Order cancelled', 'Open another order or go back to tables.') : ''}
    ${order && order.bill_requested_at ? bannerBox('info', 'bill', 'Bill requested', 'The cashier was told ' + agoLabel(order.bill_requested_at) + ' ago. Payment happens at the cashier.') : ''}
    ${order ? `<div class="order-meta muted small">${esc(order.user_name || '')}${order.created_at ? ' · opened ' + agoLabel(order.created_at) + ' ago' : ''}${order.bill_number ? ' · Bill ' + esc(order.bill_number) : ''}</div>` : ''}
    ${custLine}
    ${draft.length ? `
    <div class="card draftcard">
      <div class="sect-h"><h2>${ic('edit')} Not sent yet — only on this phone</h2><span class="muted small">${draftCount} item${draftCount !== 1 ? 's' : ''} · ${money(draftTotal)}</span></div>
      <div class="lines">${draftRows}</div>
    </div>` : ''}
    <div class="card">
      <div class="sect-h"><h2>${order ? 'On this order' : 'New order'}</h2>${order && orderId ? `<button class="iconbtn" onclick="orderActions(${orderId},${tableId},${isNew ? 1 : 0})" title="Table actions">${ic('more')}</button>` : ''}</div>
      <div class="lines">${itemRows || '<div class="empty" style="padding:14px">Nothing sent yet — add items below.</div>'}</div>
      ${order ? `<div class="billrow total"><span>Sent total</span><span>${money(items.reduce((s, i) => s + i.quantity * i.unit_price, 0))}</span></div>` : ''}
    </div>
    <div id="tickets-box"></div>`,
    { back: '#tables', bottom, sub: esc((state.tables.find(x => x.id === tableId) || {}).floor_name || 'Table') });
  if (orderId) paintTickets(orderId, ticketBundle, ticketFetchFailed);
}

// Mockup-style action list for a table's ⋯ menu.
window.orderActions = function (orderId, tableId, isNew) {
  (async () => {
    let ord = null;
    try { ord = await invoke('orders:getById', [orderId]); } catch (_) {}
    const held = ord && ord.status === 'held';
    const billed = ord && ord.status === 'billed';
    const closed = !ord || billed || ord.status === 'cancelled';
    const rows = [
      { icon: 'bill', t: 'Ask for the bill', d: 'Tell the cashier this table wants to pay',
        dis: closed ? 'Order is not open' : null, fn: `reqBill(${orderId},${tableId})` },
      { icon: 'transfer', t: 'Move to another table', d: 'Guests changed seats',
        dis: closed ? 'Order is not open' : null, fn: `transferSheet(${orderId},${tableId})` },
      { icon: 'hold', t: held ? 'Resume table' : 'Put table on hold',
        d: held ? 'Allow new items again' : 'Pause sending new items',
        dis: closed ? 'Order is not open' : null, fn: held ? `unholdOrder(${orderId})` : `holdOrder(${orderId})` },
      { icon: 'printer', t: 'Reprint tickets', d: 'Print KOT/BOT again',
        fn: `reprintOrderTickets(${orderId})` },
      { icon: 'edit', t: 'Customer details', d: 'Name / phone for the bill',
        fn: `editCustomer(${orderId},${tableId})` },
      { icon: 'refresh', t: 'Refresh this table', d: 'Get the latest from the host',
        fn: `refreshCurrent()` },
      { icon: 'trash', t: 'Discard unsent items', d: 'Remove the draft on this phone',
        fn: `discardDraftSheet(${tableId},${orderId})`, danger: true },
      { icon: 'alert', t: 'Cancel order', d: 'Void the whole order',
        dis: closed ? 'Nothing to cancel' : null, fn: `cancelOrderSheet(${orderId},${tableId})`, danger: true },
    ];
    const body = `<ul class="actionlist">${rows.filter(r => r.t).map(r => `
      <li><button type="button" class="arow${r.danger ? ' is-danger' : ''}" ${r.dis ? 'disabled' : ''} onclick="closeSheet();${r.fn}">
        <span class="arow-ico">${ic(r.icon)}</span>
        <span class="arow-txt"><b>${r.t}</b><i>${r.dis || r.d}</i></span>
        ${ic('chevron')}</button></li>`).join('')}</ul>`;
    openSheet({ title: 'Table ' + ((state.tables.find(x => x.id === tableId) || {}).table_number || tableId),
      sub: 'Table actions', body });
  })();
};
window.discardDraftSheet = function (tableId, orderId) {
  const n = draftCount(tableId, orderId);
  if (!n) { toast('Nothing unsent', ''); return; }
  confirmSheet('Discard unsent items?', n + ' item' + (n !== 1 ? 's' : '') + ' on this phone will be removed. Nothing on the host changes.',
    'Discard', () => { setDraft(tableId, orderId, []); toast('Draft cleared', 'ok'); refreshCurrent(); }, true);
};
window.cancelOrderSheet = function (orderId, tableId) {
  confirmSheet('Cancel this order?', 'Sent pours are returned to stock and the table frees. This cannot be undone.',
    'Cancel order', async () => {
      const r = await execOrQueue('orders:cancel', [orderId], 'Cancel order');
      if (r) nav('#tables'); else refreshCurrent();
    }, true);
};
window.reprintOrderTickets = async function (orderId) {
  try {
    const b = await fetchTicketBundle(orderId);
    const mine = [...(b.kots || []).map(t => ({ kind: 'KOT', id: t.id })),
                  ...(b.bars || []).map(t => ({ kind: 'BOT', id: t.id }))];
    for (const t of mine) await execOrQueue(t.kind === 'KOT' ? 'kot:reprint' : 'bar:reprint', [t.id], 'Reprint ' + t.kind);
    toast(mine.length ? 'Sent to printer' : 'Nothing to reprint', 'ok');
  } catch (e) { toast(e.message || 'Reprint failed', 'err'); }
};

// sent map: order_items key -> qty already on KOT/BOT
function lineKey(oi) { return `${oi.menu_item_id || 'x'}|${oi.item_name}|${Number(oi.unit_price)}`; }
// One scoped fetch per order — the host filters server-side on order_id, so
// a waiter no longer pulls the venue's whole ticket history per render.
async function fetchTicketBundle(orderId) {
  const [kots, bars] = await Promise.all([
    api('kot:getHistory', { order_id: orderId }),
    api('bar:getHistory', { order_id: orderId }),
  ]);
  return { kots: kots || [], bars: bars || [] };
}
function buildSentMap(orderId, bundle) {
  const map = {};
  const acc = (t, items) => {
    if (t.order_id !== orderId) return;
    if (['cancelled'].includes(t.status)) return;
    for (const it of items || []) {
      const k = `${it.menu_item_id || 'x'}|${it.item_name}|${Number(it.unit_price || 0)}`;
      map[k] = (map[k] || 0) + Number(it.quantity || 0);
    }
  };
  for (const t of (bundle.kots || [])) acc(t, t.items);
  for (const t of (bundle.bars || [])) acc(t, t.items);
  return map;
}
function paintTickets(orderId, bundle, fetchFailed) {
  const box = document.getElementById('tickets-box');
  if (!box) return;
  const mine = [...(bundle.kots || []).map(t => ({ ...t, kind: 'KOT', num: t.ticket_number })),
                ...(bundle.bars || []).map(t => ({ ...t, kind: 'BOT', num: t.ticket_number || ('BOT-' + t.id) }))]
    .filter(t => t.order_id === orderId)
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  if (!mine.length && !fetchFailed) return;
  // Group tickets sent in the same ~2min window into one "Round" (kitchen + bar fire together).
  const rounds = [];
  for (const t of mine) {
    const ms = new Date(String(t.created_at || '').replace(' ', 'T')).getTime() || 0;
    const last = rounds[rounds.length - 1];
    if (last && Math.abs(ms - last.ms) < 120000) last.tickets.push(t);
    else rounds.push({ ms, ts: t.created_at, tickets: [t] });
  }
  box.innerHTML = `<div class="card"><div class="sect-h"><h2>${ic('printer')} Sent to stations</h2>${fetchFailed ? '<span class="muted small">status may be stale</span>' : ''}</div>` +
    (fetchFailed && !mine.length
      ? '<div class="muted small" style="padding:8px 0">Ticket status unavailable — refresh to retry</div>'
      : rounds.map((r, ri) => `<div class="round">
          <div class="round-h"><b>Round ${ri + 1}</b><span class="muted small">${clockHHMM(r.ts)}</span></div>
          ${r.tickets.map(t => `<div class="ticketrow">
            <div><b>${esc(t.num || t.kind)}</b><span class="muted small"> ${t.kind === 'KOT' ? '→ Kitchen' : '→ Bar'}</span>
              ${pillBox(t.status === 'cancelled' ? 'bad' : t.status === 'delivered' ? 'ok' : 'warn', (t.status || 'new'), true)}</div>
            <button class="iconbtn" title="Reprint" onclick="reprintTicket('${t.kind}',${t.id})">${ic('printer')}</button>
          </div>
          <div class="muted small" style="padding:0 0 4px 2px">${(t.items || []).map(i => `${i.quantity}× ${esc(i.item_name || '')}${i.notes ? ' (' + esc(i.notes) + ')' : ''}`).join(' · ') || 'items not loaded'}</div>`).join('')}
        </div>`).join('')) + `</div>`;
}

// draft line ops
window.draftQty = function (tableId, orderId, idx, delta) {
  const draft = getDraft(tableId, orderId);
  const d = draft[idx];
  if (!d) return;
  d.quantity += delta;
  if (d.quantity <= 0) draft.splice(idx, 1);
  setDraft(tableId, orderId, draft);
  refreshCurrent();
};
// Single-mutation ops: on a transport failure (no response body, no code)
// park the op in the outbox instead of dropping it — same replay contract
// as queued sends. Domain rejections still just toast.
async function execOrQueue(channel, args, label, after, noQueue) {
  try {
    const body = await invoke(channel, args);
    if (body && body.success === false) { toast(label + ': ' + (body.error || 'rejected'), 'err'); return null; }
    if (after) await after(body);
    return body;
  } catch (e) {
    if (!noQueue && e && (e.code === 'MAINTENANCE' || e.code === 'NOT_AUTHENTICATED')) {
      enqueue({ channel, args, label });
      toast(label + ' queued — will send when host is reachable', '');
    } else toast(e.message || (label + ' failed'), 'err');
    return null;
  }
}
window.incItem = async function (orderId, itemId) {
  const oi = (window._orderItems || {})[itemId];
  if (!oi) return;
  const r = await execOrQueue('orders:updateItem', [itemId, { quantity: oi.quantity + 1, notes: oi.notes || '' }], 'Update ' + (oi.item_name || 'item'));
  if (r) toast('+1 ' + oi.item_name, 'ok');
  refreshCurrent();
};
window.decItem = async function (orderId, itemId) {
  const oi = (window._orderItems || {})[itemId];
  if (!oi) return;
  if (oi.quantity - 1 <= 0) await execOrQueue('orders:removeItem', [itemId], 'Remove ' + (oi.item_name || 'item'));
  else await execOrQueue('orders:updateItem', [itemId, { quantity: oi.quantity - 1, notes: oi.notes || '' }], 'Update ' + (oi.item_name || 'item'));
  refreshCurrent();
};
// Shared note sheet — replaces window.prompt (blocked/ugly on some phones).
window._noteCb = null;
function noteSheet(title, current, cb) {
  window._noteCb = cb;
  const presets = ['Less spicy', 'Extra spicy', 'No onion', 'Well done', 'Pack separately'];
  openSheet({
    title, tall: false,
    body: `<input id="note-in" class="field" maxlength="80" placeholder="Type a note for the kitchen" value="${esc(current)}">
      <div class="chips chiprow" style="margin-top:10px">${presets.map(p => `<button type="button" class="chip" onclick="notePreset(this)">${esc(p)}</button>`).join('')}</div>`,
    footer: `<button class="btn primary block" onclick="doNoteSave()">Save note</button>`,
  });
  setTimeout(() => { const i = document.getElementById('note-in'); if (i) i.focus(); }, 60);
}
window.notePreset = function (b) { const i = document.getElementById('note-in'); if (i) i.value = b.textContent; };
window.doNoteSave = function () {
  const v = (document.getElementById('note-in') || {}).value || '';
  const cb = window._noteCb; window._noteCb = null;
  closeSheet(); if (cb) cb(v.trim());
};
window.itemNote = function (orderId, itemId) {
  const oi = (window._orderItems || {})[itemId];
  if (!oi) return;
  noteSheet('Note for ' + (oi.item_name || 'item'), oi.notes || '', async (n) => {
    await execOrQueue('orders:updateItem', [itemId, { quantity: oi.quantity, notes: n }], 'Note ' + (oi.item_name || 'item'));
    refreshCurrent();
  });
};
window.draftNote = function (tableId, orderId, idx) {
  const draft = getDraft(tableId, orderId);
  const d = draft[idx];
  if (!d) return;
  noteSheet('Note for ' + d.name, d.notes || '', (n) => {
    d.notes = n;
    setDraft(tableId, orderId, draft);
    refreshCurrent();
  });
};
window.reqBill = function (orderId, tableId) {
  confirmSheet('Ask for the bill?', 'The cashier gets a request on the host screen. Payment still happens at the cashier.',
    'Ask for the bill', async () => {
      const r = await execOrQueue('orders:requestBill', [orderId], 'Bill request');
      if (r) toast(r.requested ? 'Bill requested — cashier notified' : 'Bill request cleared', 'ok');
      refreshCurrent();
    });
};
window.holdOrder = async function (orderId) {
  await execOrQueue('orders:hold', [orderId], 'Hold order');
  refreshCurrent();
};
window.unholdOrder = async function (orderId) {
  await execOrQueue('orders:unhold', [orderId], 'Resume order');
  refreshCurrent();
};
window.cancelOrder = function (orderId, tableId) { cancelOrderSheet(orderId, tableId); };
window.reprintTicket = async function (kind, ticketId) {
  const r = await execOrQueue(kind === 'KOT' ? 'kot:reprint' : 'bar:reprint', [ticketId], 'Reprint ' + kind);
  if (r) toast(kind + ' sent to printer', 'ok');
};
window.editCustomer = async function (orderId, tableId) {
  const order = await api('orders:getById', orderId).catch(() => null);
  if (!order) { toast('Could not load order', 'err'); return; }
  openSheet({
    title: 'Customer details', sub: 'Shown on the bill — both optional',
    body: `<input id="cust-name" class="field" maxlength="60" placeholder="Customer name" value="${esc(order.customer_name || '')}">
      <input id="cust-phone" class="field" style="margin-top:8px" maxlength="20" inputmode="tel" placeholder="Phone" value="${esc(order.customer_phone || '')}">`,
    footer: `<button class="btn primary block" onclick="doEditCustomer(${orderId})">Save</button>`,
  });
};
window.doEditCustomer = async function (orderId) {
  const name = ((document.getElementById('cust-name') || {}).value || '').trim();
  const phone = ((document.getElementById('cust-phone') || {}).value || '').trim();
  closeSheet();
  await execOrQueue('orders:updateCustomer', [orderId, { customer_name: name || null, customer_phone: phone || null }], 'Customer details');
  refreshCurrent();
};
window.transferSheet = function (orderId, tableId) {
  const free = (state.tables || []).filter(t => !t.order_status && !t.active_order_id && t.id !== tableId && !t.merged_into && t.status !== 'inactive');
  if (!free.length) { toast('No free table to move to', 'err'); return; }
  openSheet(`<h3>Move order to</h3>` + free.map(t => `
    <button class="btn ghost block" style="justify-content:space-between;margin-bottom:8px"
      onclick="doTransfer(${orderId},${t.id},${tableId})">
      <span>${esc(t.table_number)}</span><span class="muted">${esc(t.floor_name || '')}</span>
    </button>`).join('') + `<button class="btn ghost block" onclick="closeSheet()">Cancel</button>`);
};
window.doTransfer = async function (orderId, newTableId, oldTableId) {
  closeSheet();
  const r = await execOrQueue('orders:transfer', [orderId, newTableId], 'Move order');
  if (r) { toast('Order moved', 'ok'); nav('#table/' + newTableId + '?o=' + orderId); }
  else refreshCurrent();
};

// send: create order if needed, append draft, fire KOT/BOT with idem keys
let sending = false;
window.sendDraft = async function (tableId, orderId, allowNew) {
  if (sending) return; // double-tap guard — two taps, two different idem keys
  sending = true;
  try { await sendDraftInner(tableId, orderId, allowNew); }
  finally { sending = false; }
};
// P0-4: confirm → apply new prices to the stored draft lines, then resend.
window.applyPriceFix = function () {
  const fx = window._priceFix; window._priceFix = null;
  if (!fx) { closeSheet(); return; }
  for (const m of fx.moved) m.line.unit_price = m.to;
  saveDrafts();
  closeSheet();
  window.sendDraft(fx.tableId, fx.orderId, fx.allowNew);
};
// P2-2: confirm → drop sold-out lines, resend what's left.
window.applySoldOutFix = function () {
  const fx = window._soldOutFix; window._soldOutFix = null;
  if (!fx) { closeSheet(); return; }
  const dropIds = new Set(fx.gone.map(d => d.menu_item_id));
  const keep = getDraft(fx.tableId, fx.orderId).filter(d => !dropIds.has(d.menu_item_id));
  setDraft(fx.tableId, fx.orderId, keep);
  closeSheet();
  if (!keep.length) { toast('Nothing left to send', ''); refreshCurrent(); return; }
  window.sendDraft(fx.tableId, fx.orderId, fx.allowNew);
};
async function sendDraftInner(tableId, orderId, allowNew) {
  const draft = getDraft(tableId, orderId || null);
  if (!draft.length && orderId) { toast('Nothing new to send', ''); return; }
  if (!draft.length && !orderId) { toast('Add items first', ''); return; }

  // P0-4: draft prices were snapshotted at add-time — re-check against a fresh
  // menu so a mid-service price edit doesn't bill stale rates.
  try {
    if (Date.now() - menuCache.at > 60000 || !menuCache.items.length) {
      const items = await api('menu:getItems');
      if (Array.isArray(items) && items.length) { menuCache.items = items; menuCache.at = Date.now(); }
    }
  } catch (_) { /* offline — draft prices stand, the send will queue anyway */ }
  await ensurePricing();
  const moved = [];
  for (const d of draft) {
    const cur = menuCache.items.find(i => i.id === d.menu_item_id);
    if (!cur) continue;
    const p = priceFor(cur, tableId);
    if (p !== Number(d.unit_price)) moved.push({ line: d, to: p });
  }
  if (moved.length) {
    window._priceFix = { tableId, orderId, allowNew, moved };
    openSheet({
      title: 'Prices changed', tone: 'warn',
      body: bannerBox('warn', 'alert', 'Menu prices changed since you added these',
            'The host has newer prices. Review before sending.') +
            moved.map(m => `<div class="line"><div class="line-main"><b>${esc(m.line.name)}</b>
              <span class="line-sub muted">${money(m.line.unit_price)} → ${money(m.to)}</span></div></div>`).join(''),
      footer: `<button class="btn primary block" onclick="applyPriceFix()">Update prices & send</button>
               <button class="btn ghost block" style="margin-top:8px" onclick="closeSheet()">Back</button>`
    });
    return;
  }
  // P2-2: an item can sell out between add and send — the kitchen would get a
  // KOT for something it can't serve. Flag, let the waiter drop those lines.
  const gone = draft.filter(d => {
    const cur = menuCache.items.find(i => i.id === d.menu_item_id);
    return cur && !cur.is_available;
  });
  if (gone.length) {
    window._soldOutFix = { tableId, orderId, allowNew, gone };
    openSheet({
      title: 'Now sold out', tone: 'bad',
      body: bannerBox('bad', 'alert', 'These items just sold out',
            'Remove them and send the rest?') +
            gone.map(d => `<div class="line"><div class="line-main"><b>${esc(d.name)}</b>
              <span class="line-sub muted">×${d.quantity}</span></div></div>`).join(''),
      footer: `<button class="btn primary block" onclick="applySoldOutFix()">Remove & send the rest</button>
               <button class="btn ghost block" style="margin-top:8px" onclick="closeSheet()">Back</button>`
    });
    return;
  }

  openSheet({ title: 'Sending…', dismissible: false,
    body: '<div class="spin"></div><p class="muted" style="text-align:center;margin-top:6px">Talking to the host — do not close this.</p>' });

  const batch = { tableId, orderId: orderId || null, lines: draft.slice() };
  const ops = [];
  if (!batch.orderId) {
    const key = idemKey('oc', 't' + tableId);
    // allowNew = explicit '+ New order' on an occupied table — the only path
    // that may bypass the host's single-active-order guard.
    ops.push({ channel: 'orders:create', args: [{ table_id: tableId || null, served_by: state.user?.id, order_type: tableId ? 'dine_in' : (state.quickType || 'takeaway'), allow_additional: !!allowNew, items: batch.lines.map(d => ({ menu_item_id: d.menu_item_id, name: d.name, quantity: d.quantity, unit_price: d.unit_price, notes: d.notes || '' })), idempotency_key: key }], label: 'Create order', batch });
  } else {
    const key = idemKey('ai', 'o' + orderId);
    ops.push({ channel: 'orders:addItems', args: [orderId, batch.lines.map(d => ({ menu_item_id: d.menu_item_id, name: d.name, quantity: d.quantity, unit_price: d.unit_price, notes: d.notes || '' })), key], label: 'Add items', batch });
  }
  const food = batch.lines.filter(d => (d.kot == null && d.bar == null) ? !d.is_liquor : d.kot);
  const bar = batch.lines.filter(d => (d.kot == null && d.bar == null) ? d.is_liquor : d.bar);
  const oType = tableId ? null : (state.quickType || 'takeaway');
  if (food.length) ops.push({ channel: 'kot:create', args: [{ order_id: '__ORDER__', table_id: tableId || null, order_type: oType, items: food.map(d => ({ menu_item_id: d.menu_item_id, name: d.name, quantity: d.quantity, unit_price: d.unit_price, notes: d.notes || '' })), idempotency_key: idemKey('kot', 't' + tableId) }], label: 'KOT', batch });
  if (bar.length) ops.push({ channel: 'bar:create', args: [{ order_id: '__ORDER__', table_id: tableId || null, order_type: oType, items: bar.map(d => ({ menu_item_id: d.menu_item_id, name: d.name, quantity: d.quantity, unit_price: d.unit_price, notes: d.notes || '' })), idempotency_key: idemKey('bot', 't' + tableId) }], label: 'BOT', batch });

  // Run the batch now when online; the same ops object lands in the outbox on
  // failure so a retry reuses the SAME idempotency keys (no duplicates).
  let createdOrderId = batch.orderId;
  let failedAt = -1;
  const sentTickets = [];   // {kind, num, printed, err}
  const sendWarnings = [];
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    if (op.args[0] && op.args[0].order_id === '__ORDER__') op.args[0].order_id = createdOrderId;
    try {
      const body = await invoke(op.channel, op.args);
      if (!body || body.success === false) throw Object.assign(new Error((body && body.error) || 'failed'), { body });
      if (op.channel === 'orders:create') createdOrderId = body.orderId;
      if (op.channel === 'kot:create') {
        sentTickets.push({ kind: 'KOT', id: body.kotId, num: body.ticketNumber || ('KOT-' + body.kotId), printed: !body.printWarning, err: body.printWarning });
        if (body.printWarning) sendWarnings.push(body.printWarning);
      }
      if (op.channel === 'bar:create') {
        sentTickets.push({ kind: 'BOT', id: body.barOrderId, num: 'BOT-' + body.barOrderId, printed: !body.printWarning, err: body.printWarning });
        if (body.printWarning) sendWarnings.push(body.printWarning);
      }
    } catch (e) {
      failedAt = i;
      if (e.body && e.body.code === 'ORDER_REVISION_CONFLICT') { closeSheet(); toast('Order changed elsewhere — reloading', 'err'); refreshCurrent(); return; }
      if (e.code === 'NOT_AUTHENTICATED') {
        // Session died mid-batch: queue the rest so nothing is lost — the
        // outbox drains after the next sign-in.
        toast('Signed out — send queued', 'err');
        break;
      }
      if (e.code === 'MAINTENANCE') { toast('Host in maintenance — send queued', 'err'); break; }
      if (e.body && i === 0) {
        // First op failed with a domain rejection (e.g. table already has an
        // active order) — nothing was applied; keep the draft so the waiter
        // can pick the right order and retry.
        openSheet({
          title: 'Could not send', tone: 'bad',
          body: bannerBox('bad', 'alert', 'The host refused this order', esc(e.message)) +
                `<p class="muted small" style="margin-top:8px">Your items are still on this phone. Pick the right order or fix the problem and send again.</p>`,
          footer: `<button class="btn primary block" onclick="closeSheet()">Back to review</button>`,
        });
        refreshCurrent();
        return;
      }
      // Network loss or domain error mid-batch: queue the REST of the batch.
      toast(op.label + ' failed: ' + e.message + (e.code ? '' : ' — queued'), 'err');
      break;
    }
  }
  if (failedAt >= 0) {
    for (let i = failedAt; i < ops.length; i++) {
      const op = ops[i];
      if (op.args[0] && op.args[0].order_id === '__ORDER__') op.args[0].order_id = createdOrderId || '__ORDER__';
      enqueue(op);
    }
  }
  // Draft lines are committed/queued — clear the SOURCE bucket. (The old
  // code re-keyed the just-sent lines under the new order id, so they came
  // back as an unsent draft and double-sent on the next Send.)
  if (createdOrderId) batch.orderId = createdOrderId;
  setDraft(tableId, orderId, []);
  if (createdOrderId && !orderId) {
    // Quick orders have no order screen on mobile — land back on tables and
    // let the result sheet explain where the tickets went.
    nav(tableId ? '#table/' + tableId + '?o=' + createdOrderId : '#tables');
  } else {
    refreshCurrent();
  }
  showSendResult({ tableId, orderId: createdOrderId || orderId, sentTickets, sendWarnings, queued: failedAt >= 0, batch });
};

// Outcome sheet after a send — success / partial-queued / all-queued.
function showSendResult(res) {
  const tNo = res.tableId ? ((state.tables.find(x => x.id === res.tableId) || {}).table_number || res.tableId)
    : ((state.quickType === 'delivery') ? 'Delivery' : 'Parcel');
  const tickets = res.sentTickets || [];
  const allOk = res.failedAt === -1 && !res.queued;
  const ticketRows = tickets.map(t => `<div class="ticketrow${t.printed ? '' : ' is-bad'}">
    <div><b>${esc(t.num || t.kind)}</b><span class="muted small"> · ${t.kind === 'KOT' ? 'Kitchen' : 'Bar'}${t.err ? ' · ' + esc(t.err) : ''}</span></div>
    ${t.printed ? `<span class="ok">${ic('check')} Printed</span>`
      : `<button class="btn small warn" onclick="reprintTicket('${t.kind}',${t.id})">${ic('printer')} Reprint</button>`}
  </div>`).join('');
  if (res.queued && !tickets.length) {
    openSheet({ title: 'Will send automatically', tone: 'warn',
      body: bannerBox('warn', 'clock', 'Host unreachable', 'Nothing reached the host. Your items are queued on this phone and send when the host comes back.') +
            `<p class="muted small" style="margin-top:8px">Do not re-enter these items — that would send them twice.</p>`,
      footer: `<button class="btn primary block" onclick="closeSheet()">Got it</button>` });
    return;
  }
  openSheet({ title: res.queued ? 'Partly sent — rest queued' : 'Sent', tone: res.queued ? 'warn' : 'ok',
    body:
      `<div class="sent-hero">${res.queued ? ic('clock') : ic('check')}<h3>${res.queued ? 'Partly sent' : 'All confirmed by the host'}</h3>
        <p class="muted small">${res.tableId ? 'Table ' + esc(tNo) : esc(tNo) + ' order'}${res.orderId ? ' · Order #' + res.orderId : ''}</p></div>` +
      (ticketRows ? `<div class="card" style="margin-top:10px">${ticketRows}</div>` : '') +
      (res.queued ? bannerBox('warn', 'clock', 'Some steps queued', 'They send automatically when the host is back. Do not re-enter.') : ''),
    footer: `<button class="btn primary block" onclick="closeSheet()">Done</button>` });
}

// ---------- menu picker ----------
let menuCache = { at: 0, cats: [], items: [], popular: null };
async function renderMenu(tableId, orderId) {
  if (!state.token) { nav('#login'); return; }
  mountApp('Add items', '<div class="loading">Loading menu…</div>', { back: '#tables' });
  try {
    if (Date.now() - menuCache.at > 60000 || !menuCache.items.length) {
      const [cats, items, top] = await Promise.all([
        api('menu:getCategories'), api('menu:getItems'),
        api('menu:topItems', 30).catch(() => null)]);
      menuCache = { at: Date.now(), cats: cats || [], items: items || [],
        popular: Array.isArray(top) ? new Set(top.slice(0, 12).map(r => Number(r.menu_item_id))) : null };
    }
    await ensurePricing();
  } catch (e) {
    mountApp('Add items', `<div class="card"><div class="err">${esc(e.message)}</div></div>`, { back: '#tables' });
    return;
  }
  if (orderId) { state.orderTables = state.orderTables || {}; state.orderTables[orderId] = tableId; }
  // TP/alt-register tables are liquor-only — mirror PosScreen's ledger filter
  // so food never reaches the pour path on these tables.
  const tbl = state.tables.find(x => x.id === tableId) || {};
  const liquorOnly = Number(tbl.ledger) === 1;
  window._menuCtx = { tableId, orderId, cat: 'all', q: '', popular: false, liquorOnly };
  const qLbl = (state.quickType === 'delivery') ? 'Delivery' : 'Parcel';
  mountApp('Add items', `
    ${liquorOnly ? bannerBox('info', 'glass', 'Liquor-only table', 'TP register — only liquor items can be billed here.') : ''}
    ${!tableId ? bannerBox('info', 'bag', qLbl + ' order', 'No table — billed at the counter.') : ''}
    <div id="menu-cats" class="chips chiprow"></div>
    <div id="menu-list" class="mlist"></div>`,
    { back: orderId ? '#table/' + tableId + '?o=' + orderId : tableId ? '#table/' + tableId + '?new=1' : '#quick',
      sub: tableId ? 'Table ' + esc((state.tables.find(x => x.id === tableId) || {}).table_number || tableId) : qLbl + ' order — no table',
      right: `<div class="searchbar">${ic('search')}<input type="search" id="menu-q" placeholder="Search the menu" value="${esc(window._menuCtx.q)}" oninput="menuSearch(this.value)"></div>`,
      bottom: `<div id="menu-review"></div>` });
  paintMenuHead(tableId, orderId);
  paintMenuGrid();
}
function paintMenuHead(tableId, orderId) {
  const chipsBox = document.getElementById('menu-cats');
  if (!chipsBox) return;
  const ctx = window._menuCtx;
  const pool = ctx && ctx.liquorOnly
    ? menuCache.items.filter(i => Number(i.is_liquor) === 1 || i.peg_size_ml)
    : menuCache.items;
  const availCats = menuCache.cats.filter(c => pool.some(i => i.category_id === c.id));
  chipsBox.innerHTML =
    chipBtn('All', !ctx.popular && ctx.cat === 'all', `menuCat(${tableId},${orderId || 0},'all')`) +
    (menuCache.popular ? chipBtn(ic('star') + ' Popular', !!ctx.popular, `menuPopular(${tableId},${orderId || 0})`) : '') +
    availCats.map(c => chipBtn(esc(c.name), !ctx.popular && String(ctx.cat) === String(c.id), `menuCat(${tableId},${orderId || 0},'${c.id}')`)).join('');
}
window.menuCat = function (t, o, cid) { window._menuCtx.cat = cid; window._menuCtx.popular = false; paintMenuHead(t, o); paintMenuGrid(); };
window.menuPopular = function (t, o) { window._menuCtx.popular = !window._menuCtx.popular; paintMenuHead(t, o); paintMenuGrid(); };
window.menuSearch = function (q) {
  window._menuCtx.q = q.toLowerCase();
  clearTimeout(window._menuCtx._deb);
  window._menuCtx._deb = setTimeout(paintMenuGrid, 120);
};
window.menuDone = function (t, o) { nav(o ? '#table/' + t + '?o=' + o : t ? '#table/' + t + '?new=1' : '#review/0'); };

function paintMenuGrid() {
  const ctx = window._menuCtx || {};
  const list = document.getElementById('menu-list');
  if (!list) return;
  const cats = {}; menuCache.cats.forEach(c => cats[c.id] = c);
  const draft = getDraft(ctx.tableId, ctx.orderId);
  const inCart = {}; draft.forEach(d => inCart[d.menu_item_id] = (inCart[d.menu_item_id] || 0) + d.quantity);
  let items = menuCache.items;
  // Alt-register (TP) tables bill liquor only — same predicate as desktop
  // PosScreen: is_liquor OR a peg-size pour row. Server still refuses at
  // generateBill (ALT_LIQUOR_ONLY); this keeps the bad pick unreachable.
  if (ctx.liquorOnly) items = items.filter(i => Number(i.is_liquor) === 1 || i.peg_size_ml);
  items = items
    .filter(i => ctx.popular ? (menuCache.popular && menuCache.popular.has(Number(i.id))) : (ctx.cat === 'all' || String(i.category_id) === String(ctx.cat)));
  if (ctx.q) {
    // Desktop-parity search: name / category / liquor family / short_code,
    // prefix match, code-first ranking, same-brand ml ladder, 60-result cap.
    const term = ctx.q;
    items = items.filter(i =>
      (i.name || '').toLowerCase().startsWith(term) ||
      (i.category_name || '').toLowerCase().startsWith(term) ||
      (i.liquor_family || '').toLowerCase().startsWith(term) ||
      (i.short_code || '').toLowerCase().startsWith(term));
    // Same-bottle pours read small→large (30→60→90→180 ml), like desktop's
    // mlLadderSort — siblings stay adjacent in peg order.
    items = items.slice().sort((a, b) => {
      if (a.inventory_item_id && a.inventory_item_id === b.inventory_item_id)
        return (Number(a.peg_size_ml) || 1e9) - (Number(b.peg_size_ml) || 1e9);
      return 0;
    });
    const codeOf = i => (i.short_code || '').toLowerCase();
    const rank = i => codeOf(i) === term ? 0
      : (codeOf(i) && codeOf(i).startsWith(term)) ? 1
      : (i.name || '').toLowerCase().startsWith(term) ? 2 : 3;
    items = items.slice().sort((a, b) => rank(a) - rank(b));
    items = items.slice(0, 60);
  }
  // Sold-out sink to the bottom inside each section — visible, never added.
  items = items.slice().sort((a, b) => (a.is_available === 0 ? 1 : 0) - (b.is_available === 0 ? 1 : 0));

  const sections = [];
  if (!ctx.q && !ctx.popular && ctx.cat === 'all') {
    for (const c of menuCache.cats) {
      const its = items.filter(i => String(i.category_id) === String(c.id));
      if (its.length) sections.push({ title: c.name, items: its, catId: c.id });
    }
    const orphan = items.filter(i => !cats[i.category_id]);
    if (orphan.length) sections.push({ title: 'Other', items: orphan });
  } else sections.push({ title: null, items });

  // 'All' view caps each section at 40 rows — a full-catalog innerHTML build
  // per repaint was the menu jank. 'See all' jumps to that category's full list.
  const SEC_CAP = 40;
  list.innerHTML = sections.map(sec => {
    const capped = !ctx.q && !ctx.popular && ctx.cat === 'all' && sec.catId != null && sec.items.length > SEC_CAP;
    const shown = capped ? sec.items.slice(0, SEC_CAP) : sec.items.slice(0, 400);
    return (sec.title ? `<div class="sect"><div class="sect-h"><h2>${esc(sec.title)}</h2></div>` : '') +
    `<div class="mlines">` + shown.map(i => {
      const isLiq = Number(i.is_liquor) === 1 || (cats[i.category_id] && cats[i.category_id].item_type === 'bar');
      const qty = inCart[i.id] || 0;
      const soldOut = i.is_available === 0;
      const sibs = i.inventory_item_id
        ? Object.values(menuCache.items).filter(x => x.inventory_item_id === i.inventory_item_id && x.is_available !== 0)
        : [i];
      const hasSibs = sibs.length > 1;
      return `<div class="mrow${soldOut ? ' is-out' : ''}${qty ? ' incart' : ''}">
        <div class="mrow-main">
          <div class="mrow-name">${esc(i.name)}
            ${isLiq ? tagBox('bar', 'glass', 'Bar') : tagBox('kitchen', 'chef', 'Kitchen')}
            ${i.peg_size_ml ? tagBox('neutral', null, i.peg_size_ml + 'ml') : ''}
            ${soldOut ? tagBox('bad', null, 'Sold out') : ''}</div>
          <div class="mrow-sub muted small">${esc(i.category_name || '')}${hasSibs ? ' · ' + sibs.length + ' sizes' : ''}</div>
        </div>
        <div class="mrow-right">
          <div class="mrow-price">${money(i.price)}</div>
          ${soldOut ? '' : qty
            ? `<div class="stepper stepper-sm">
                <button onclick="draftMinus(${ctx.tableId},${ctx.orderId || 0},${i.id})">${ic(qty === 1 ? 'trash' : 'minus')}</button>
                <output onclick="draftQtyPrompt(${ctx.tableId},${ctx.orderId || 0},${i.id},${qty})">${qty}</output>
                <button onclick="draftPlus(${ctx.tableId},${ctx.orderId || 0},${i.id})">${ic('plus')}</button>
              </div>`
            : `<button class="addbtn" onclick="addDraft(${ctx.tableId},${ctx.orderId || 0},${i.id})">${ic('plus')}${hasSibs ? ' ' + sibs.length : ''}</button>`}
        </div>
      </div>`;
    }).join('') +
    (capped ? `<div class="mrow mrow-more" onclick="menuCat(${ctx.tableId},${ctx.orderId || 0},'${sec.catId}')"><div class="mrow-main"><div class="mrow-name">See all ${sec.items.length} in ${esc(sec.title)}</div></div>${ic('chevron')}</div>` : '') +
    `</div>` + (sec.title ? `</div>` : '');
  }).join('') ||
    emptyBox('search', 'No items match', 'Try a shorter name, or browse a category above.');

  // Lookup for addDraft/addDraftFinal — includes sold-out so the sheet can explain.
  window._menuItems = {}; items.forEach(i => window._menuItems[i.id] = i);
  // All live items regardless of the active filter — the variation sheet must
  // see sibling pegs even when a category chip or search hides them.
  window._menuAll = {}; menuCache.items.forEach(i => { if (i.is_available !== 0) window._menuAll[i.id] = i; });
  paintMenuReviewBar(ctx);
}
function paintMenuReviewBar(ctx) {
  const box = document.getElementById('menu-review');
  if (!box) return;
  const draft = getDraft(ctx.tableId, ctx.orderId);
  const n = draft.reduce((s, d) => s + d.quantity, 0);
  const t = draft.reduce((s, d) => s + d.quantity * d.unit_price, 0);
  box.innerHTML = n ? actionbar(
    `<button class="btn ghost" onclick="menuDone(${ctx.tableId},${ctx.orderId || 0})">Back to order</button>
     <button class="btn primary grow" onclick="nav('#review/${ctx.tableId}${ctx.orderId ? '/o' + ctx.orderId : (ctx.tableId ? '?new=1' : '')}')">
       Review ${n} item${n !== 1 ? 's' : ''} · ${money(t)}</button>`) : '';
}
// +/- directly from the menu list (no sheet needed for the common case).
window.draftPlus = function (tableId, orderId, itemId) { addDraftFinal(tableId, orderId, itemId); };
window.draftMinus = function (tableId, orderId, itemId) {
  const draft = getDraft(tableId, orderId);
  const i = draft.findIndex(d => d.menu_item_id === itemId);
  if (i < 0) return;
  draft[i].quantity -= 1;
  if (draft[i].quantity <= 0) draft.splice(i, 1);
  setDraft(tableId, orderId, draft);
  paintMenuGrid();
};
// P2-3: tap the count to type it — faster than hammering + on a phone.
// (draftQty at ~1136 is the ±1 stepper by line index; these prompt instead.)
function qtySheet(name, cur) {
  openSheet({
    title: name || 'Set quantity', tone: 'neutral',
    body: `<div class="fld"><label>Quantity</label>
      <input id="qty-n" type="number" inputmode="numeric" min="1" max="99" value="${cur}" class="inp"></div>`,
    footer: `<button class="btn primary block" onclick="draftQtySet()">Set</button>
             <button class="btn ghost block" style="margin-top:8px" onclick="closeSheet()">Cancel</button>`
  });
  const inp = document.getElementById('qty-n');
  if (inp) {
    inp.focus(); inp.select();
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') window.draftQtySet(); });
  }
}
window.draftQtyPrompt = function (tableId, orderId, itemId, cur) {
  window._qtyTarget = { tableId, orderId, itemId };
  const i = (window._menuItems || {})[itemId] || {};
  qtySheet(i.name, cur);
};
window.draftQtyPromptIdx = function (tableId, orderId, idx, cur) {
  window._qtyTarget = { tableId, orderId, idx };
  const d = getDraft(tableId, orderId)[idx];
  qtySheet(d && d.name, cur);
};
window.draftQtySet = function () {
  const inp = document.getElementById('qty-n');
  const v = inp ? parseInt(inp.value, 10) : 0;
  closeSheet();
  if (!v || v < 1 || v > 99) return;
  const tg = window._qtyTarget;
  if (!tg) return;
  const draft = getDraft(tg.tableId, tg.orderId);
  const line = tg.idx != null ? draft[tg.idx] : draft.find(d => d.menu_item_id === tg.itemId);
  if (!line) return;
  line.quantity = v;
  setDraft(tg.tableId, tg.orderId, draft);
  refreshCurrent();
};
window.addDraft = function (tableId, orderId, itemId) {
  const i = (window._menuItems || {})[itemId];
  if (!i) return;
  // Same-bottle variations (pegs / sizes) are sibling menu_items sharing
  // inventory_item_id — mirror Allesktop pour sheet instead of forcing the
  // waiter to hunt every size tile in the grid.
  const sibs = i.inventory_item_id
    ? Object.values(window._menuAll || window._menuItems || {}).filter(x => x.inventory_item_id === i.inventory_item_id)
    : [i];
  if (sibs.length > 1) {
    sibs.sort((a, b) => (Number(a.peg_size_ml) || 1e9) - (Number(b.peg_size_ml) || 1e9));
    openSheet(`<h3>${esc(i.bottle_display_name || i.bottle_name || i.name)}</h3>` +
      sibs.map(s => {
        const sub = s.peg_size_ml ? `${s.peg_size_ml} ml` : (s.bottle_size_ml ? `${s.bottle_size_ml} ml bottle` : '');
        const stock = s.counter_stock != null && !s.peg_size_ml ? ` · ${s.counter_stock} left` : '';
        return `<button class="btn ghost block" style="justify-content:space-between;margin-bottom:8px"
          onclick="addDraftPick(${tableId},${orderId},${s.id})">
          <span>${esc(s.name)}${sub ? ` <span class="muted small">${esc(sub)}</span>` : ''}${esc(stock)}</span>
          <span>${money(priceFor(s, tableId))}</span>
        </button>`;
      }).join('') + `<button class="btn ghost block" onclick="closeSheet()">Cancel</button>`);
    return;
  }
  addDraftFinal(tableId, orderId, itemId);
};
window.addDraftPick = function (tableId, orderId, itemId) {
  closeSheet();
  addDraftFinal(tableId, orderId, itemId);
};
function buzz(ms) { if (navigator.vibrate) { try { navigator.vibrate(ms); } catch (_) {} } }
// Station routing per category print flags (v104): {kot,bar} — both = item
// appears on KOT and BOT, neither = billed only. No category → is_liquor.
function stationRoute(i, cats) {
  const c = cats && cats[i.category_id];
  if (c && (c.print_kot != null || c.print_bar != null)) {
    return { kot: !!(c.print_kot === 1 || c.print_kot === true), bar: !!(c.print_bar === 1 || c.print_bar === true) };
  }
  const liq = Number(i.is_liquor) === 1 || !!i.peg_size_ml;
  return { kot: !liq, bar: liq };
}
function stationLabel(d) {
  const kot = (d.kot == null && d.bar == null) ? !d.is_liquor : d.kot;
  const bar = (d.kot == null && d.bar == null) ? d.is_liquor : d.bar;
  return (kot && bar) ? 'Both' : bar ? 'Bar' : kot ? 'Kitchen' : 'Counter';
}
function addDraftFinal(tableId, orderId, itemId) {
  const i = (window._menuItems || {})[itemId] || (window._menuAll || {})[itemId];
  if (!i) return;
  buzz(10);
  const cats = {}; menuCache.cats.forEach(c => cats[c.id] = c);
  const isLiq = Number(i.is_liquor) === 1 || (cats[i.category_id] && cats[i.category_id].item_type === 'bar');
  const route = stationRoute(i, cats);
  const ctx = window._menuCtx || {};
  if (ctx.liquorOnly && Number(i.is_liquor) !== 1 && !i.peg_size_ml) {
    toast('Liquor-only table — this item cannot be billed here', 'err');
    return;
  }
  const draft = getDraft(tableId, orderId);
  const ex = draft.find(d => d.menu_item_id === itemId);
  if (ex) ex.quantity += 1;
  else draft.push({ menu_item_id: itemId, name: i.name, quantity: 1, unit_price: priceFor(i, tableId), is_liquor: isLiq, kot: route.kot, bar: route.bar });
  setDraft(tableId, orderId, draft);
  paintMenuGrid();
  const doneBtn = document.querySelector('.bottombar .btn');
  if (doneBtn) doneBtn.textContent = 'Done (' + draft.reduce((s, d) => s + d.quantity, 0) + ')';
}

// ---------- review & send ----------
async function renderReview(tableId, orderId) {
  if (!state.token) { nav('#login'); return; }
  const params = new URLSearchParams((location.hash.split('?')[1] || ''));
  const allowNew = params.get('new') === '1';
  if (orderId) { state.orderTables = state.orderTables || {}; state.orderTables[orderId] = tableId; }
  const draft = getDraft(tableId, orderId);
  const t = state.tables.find(x => x.id === tableId) || {};
  const tLbl = tableId ? (t.table_number || tableId) : ((state.quickType === 'delivery') ? 'Delivery' : 'Parcel');
  const draftN = draft.reduce((s, d) => s + d.quantity, 0);
  const draftTotal = draft.reduce((s, d) => s + d.quantity * d.unit_price, 0);

  if (!draft.length) {
    mountApp('Review', emptyBox('list', 'Nothing to send yet',
      'Add items from the menu — they show up here before going to the kitchen.',
      `<button class="btn primary block" style="margin-top:14px" onclick="nav('#menu/${tableId}${orderId ? '/o' + orderId : ''}')">Open menu</button>`),
      { back: orderId ? '#table/' + tableId + '?o=' + orderId : tableId ? '#table/' + tableId + '?new=1' : '#quick', sub: tableId ? 'Table ' + esc(tLbl) : esc(tLbl) + ' order' });
    return;
  }

  const foodN = draft.filter(d => (d.kot == null && d.bar == null) ? !d.is_liquor : d.kot).reduce((s, d) => s + d.quantity, 0);
  const barN = draft.filter(d => (d.kot == null && d.bar == null) ? d.is_liquor : d.bar).reduce((s, d) => s + d.quantity, 0);
  const rows = draft.map((d, i) => `<div class="line">
    <div class="line-main"><b>${esc(d.name)}</b>${d.notes ? `<span class="line-sub">${esc(d.notes)}</span>` : ''}
      ${pillBox('draft', stationLabel(d), true)}</div>
    <div class="stepper">
      <button onclick="draftQty(${tableId},${orderId || 0},${i},-1)">${ic(d.quantity === 1 ? 'trash' : 'minus')}</button>
      <output onclick="draftQtyPromptIdx(${tableId},${orderId || 0},${i},${d.quantity})">${d.quantity}</output>
      <button onclick="draftQty(${tableId},${orderId || 0},${i},1)">${ic('plus')}</button>
      <button class="notebtn" title="Item note" onclick="draftNote(${tableId},${orderId || 0},${i})">${ic('edit')}</button>
    </div>
    <div class="line-amt">${money(d.quantity * d.unit_price)}</div>
  </div>`).join('');

  mountApp('Review', `
    <div class="order-meta muted small">${tableId ? 'Table ' + esc(tLbl) : esc(tLbl) + ' order'}${orderId ? ' · Order #' + orderId : ' · new order'} · ${esc(state.user ? state.user.name : '')}</div>
    <div class="card"><div class="lines">${rows}</div>
      <div class="billrow total"><span>Total</span><span>${money(draftTotal)}</span></div></div>
    <div class="card" style="display:flex;gap:8px;padding:12px">
      ${foodN ? `<div class="stnsplit">${ic('chef')}<b>Kitchen</b><span class="muted small">${foodN} item${foodN !== 1 ? 's' : ''} → KOT</span></div>` : ''}
      ${barN ? `<div class="stnsplit">${ic('glass')}<b>Bar</b><span class="muted small">${barN} item${barN !== 1 ? 's' : ''} → BOT</span></div>` : ''}
    </div>
    <button class="btn ghost block" style="margin-top:6px" onclick="nav('#menu/${tableId}${orderId ? '/o' + orderId : ''}')">+ Add more items</button>
    <button class="btn ghost danger-text block" style="margin-top:8px" onclick="discardDraftSheet(${tableId},${orderId || 0})">Discard all</button>`,
    { back: orderId ? '#table/' + tableId + '?o=' + orderId : tableId ? '#table/' + tableId + '?new=1' : '#quick',
      sub: (tableId ? 'Table ' + esc(tLbl) : esc(tLbl) + ' order') + ' — not sent yet',
      bottom: actionbar(`<button class="btn primary grow" onclick="reviewSend(${tableId},${orderId || 0},${allowNew ? 1 : 0})">
        ${ic('send')} Send ${draftN} item${draftN !== 1 ? 's' : ''} · ${money(draftTotal)}</button>`) });
}
window.reviewSend = function (tableId, orderId, allowNew) { buzz(15); sendDraft(tableId, orderId, allowNew); };

// ---------- activity (today's tickets) ----------
async function renderActivity() {
  if (!state.token) { nav('#login'); return; }
  mountApp('Activity', '<div class="loading">Loading…</div>', { tab: 'activity', refresh: true, sub: 'Today · this venue' });
  let kots = [], bars = [];
  try { [kots, bars] = await Promise.all([api('kot:getHistory', {}), api('bar:getHistory', {})]); } catch (_) {}
  const tNo = (tid) => ((state.tables || []).find(x => x.id === tid) || {}).table_number || ('T' + tid);
  const mine = [...(kots || []).map(t => ({ ...t, kind: 'KOT', num: t.ticket_number })),
                ...(bars || []).map(t => ({ ...t, kind: 'BOT', num: 'BOT-' + t.id }))]
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
    .slice(0, 60);
  const rows = mine.map(t => `<div class="line">
      <div class="line-main"><b>${esc(t.num || t.kind)}</b><span class="line-sub">Table ${esc(tNo(t.table_id))} · ${(t.items || []).length} item${(t.items || []).length !== 1 ? 's' : ''} · ${clockHHMM(t.created_at)}</span>
        ${pillBox(t.status === 'cancelled' ? 'bad' : 'ok', (t.status || 'new'), true)}</div>
      <button class="iconbtn" title="Reprint" onclick="reprintTicket('${t.kind}',${t.id})">${ic('printer')}</button>
    </div>`).join('');
  mountApp('Activity', rows
    ? `<div class="card"><div class="sect-h"><h2>Today's tickets</h2><span class="muted small">${mine.length}</span></div><div class="lines">${rows}</div></div>`
    : emptyBox('printer', 'No tickets yet today', 'Kitchen and bar tickets you send will show up here.'),
    { tab: 'activity', refresh: true, sub: 'Today · this venue' });
}

// ---------- my tasks (waiter) ----------
const TASK_TYPE_LABELS = {
  serve: 'Serve Table',
  take_order: 'Take Order',
  clear_table: 'Clear Table',
  deliver_food: 'Deliver Food',
  deliver_drinks: 'Deliver Drinks',
  other: 'Other',
};

async function refreshMyTasks() {
  if (!state.user?.id) { state.myTasks = []; return; }
  try {
    const tasks = await invoke('waiterTasks:list', [state.user.id, null]);
    state.myTasks = Array.isArray(tasks) ? tasks : [];
    state.fetchedAt = Date.now();
  } catch (_) {
    state.myTasks = state.myTasks || [];
  }
}

const TASK_STATUS_LABELS = {
  pending: 'Pending',
  in_progress: 'In progress',
  completed: 'Done',
  cancelled: 'Cancelled',
};

async function renderMyTasks() {
  if (!state.token) { nav('#login'); return; }
  mountApp('My Tasks', '<div class="loading">Loading…</div>', { tab: 'tasks', refresh: true, sub: 'Assigned to you' });
  await refreshMyTasks();
  const tasks = state.myTasks || [];
  const open = tasks.filter(t => t.status === 'pending' || t.status === 'in_progress');
  const done = tasks.filter(t => t.status === 'completed' || t.status === 'cancelled').slice(0, 20);
  const card = (t) => `
    <div class="card" style="margin-bottom:10px">
      <div class="billrow"><b>${esc(TASK_TYPE_LABELS[t.task_type] || t.task_type)}</b><span class="pillx pillx-${t.status === 'completed' ? 'ok' : t.status === 'cancelled' ? 'bad' : t.status === 'in_progress' ? 'info' : 'warn'}"><i></i>${esc(TASK_STATUS_LABELS[t.status] || t.status)}</span></div>
      ${t.table_number ? `<div class="muted small" style="margin-top:4px">${ic('grid')} Table ${esc(String(t.table_number))}${t.floor_name ? ' · ' + esc(t.floor_name) : ''}</div>` : ''}
      ${t.description ? `<div class="small" style="margin-top:4px">${esc(t.description)}</div>` : ''}
      <div class="muted small" style="margin-top:6px">${ic('clock')} ${esc(String(t.assigned_at || '').replace('T', ' ').slice(0, 16))}</div>
      ${t.status === 'pending' ? `<div style="margin-top:10px;display:flex;gap:8px">
        <button class="btn ghost grow" onclick="startTask(${t.id})">Start</button>
        <button class="btn primary grow" onclick="completeTask(${t.id})">Complete</button>
      </div>` : ''}
      ${t.status === 'in_progress' ? `<div style="margin-top:10px">
        <button class="btn primary block" onclick="completeTask(${t.id})">Complete</button>
      </div>` : ''}
    </div>`;
  const body = open.length === 0 && done.length === 0
    ? emptyBox('bell', 'No tasks yet', 'When a manager assigns you a task it will show here.')
    : `${open.length ? open.map(card).join('') : emptyBox('check', 'All clear', 'No open tasks right now.')}
       ${done.length ? `<div class="sect-h" style="margin:14px 0 8px"><h2>Recent</h2></div>${done.map(card).join('')}` : ''}`;
  mountApp('My Tasks', body, { tab: 'tasks', refresh: true, sub: `${open.length} open` });
}
function queueTaskOp(channel, args, label) {
  state.outbox.push({ channel, args, label, at: Date.now() });
  saveOutbox();
  toast(label + ' — will sync when online', 'ok');
  // Optimistic local status so the card updates immediately.
  const id = args[0];
  const nextStatus = channel === 'waiterTasks:complete' ? 'completed'
    : (args[1] && args[1].status) || null;
  if (nextStatus && Array.isArray(state.myTasks)) {
    state.myTasks = state.myTasks.map(t => t.id === id
      ? { ...t, status: nextStatus, completed_at: nextStatus === 'completed' ? new Date().toISOString() : t.completed_at }
      : t);
  }
  drainOutbox();
}
window.startTask = async function (taskId) {
  if (!state.online) {
    queueTaskOp('waiterTasks:update', [taskId, { status: 'in_progress' }], 'Start task');
    renderMyTasks();
    return;
  }
  try {
    const r = await invoke('waiterTasks:update', [taskId, { status: 'in_progress' }]);
    if (r && r.success === false) toast(r.error || 'Could not start', 'err');
  } catch (e) {
    queueTaskOp('waiterTasks:update', [taskId, { status: 'in_progress' }], 'Start task');
  }
  renderMyTasks();
};
window.completeTask = async function (taskId) {
  if (!state.online) {
    queueTaskOp('waiterTasks:complete', [taskId], 'Complete task');
    renderMyTasks();
    return;
  }
  try {
    const r = await invoke('waiterTasks:complete', [taskId]);
    if (r && r.success === false) toast(r.error || 'Could not complete', 'err');
    else toast('Task completed', 'ok');
  } catch (e) {
    queueTaskOp('waiterTasks:complete', [taskId], 'Complete task');
  }
  renderMyTasks();
};

// ---------- profile ----------
async function renderProfile() {
  if (!state.token) { nav('#login'); return; }
  const u = state.user || {};
  const initials = (u.name || '?').split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase();
  const connTxt = !state.online ? 'Offline — changes queue on this phone'
    : state.maintenance ? 'Host in maintenance'
    : 'Connected to host';
  mountApp('Profile', `
    <div class="card procard">
      <div class="proav">${esc(initials)}</div>
      <div><b style="font-size:17px">${esc(u.name || 'Waiter')}</b>
        <div class="muted small">${esc(u.role || '')} · ${esc(state.restName || '')}</div></div>
    </div>
    <div class="card">
      <div class="billrow"><span class="muted">Connection</span><span>${liveChip()} <span class="small">${connTxt}</span></span></div>
      <div class="billrow"><span class="muted">Host</span><span class="small">${esc(state.host || '—')}</span></div>
      <div class="billrow"><span class="muted">Queued sends</span><span>${state.outbox.length || 'None'}</span></div>
      ${state.outbox.length ? `<div class="billrow"><span class="muted">Pending</span><span class="small">${esc(state.outbox.slice(0, 3).map(o => (o.label || o.channel) + (o.at ? ' · ' + opAge(o.at) : '')).join(' · '))}${state.outbox.length > 3 ? ' +' + (state.outbox.length - 3) + ' more' : ''}</span></div>` : ''}
    </div>
    <button class="btn ghost block" style="margin-top:10px" onclick="nav('#connect')">Change host</button>
    <button class="btn danger block" style="margin-top:8px" onclick="logoutSheet()">${ic('logout')} Sign out</button>`,
    { tab: 'profile', sub: esc(state.restName || 'HotelBarDost Waiter') });
}
window.logoutSheet = function () {
  const n = state.outbox.length;
  confirmSheet('Sign out?', n ? n + ' queued send' + (n > 1 ? 's are' : ' is') + ' still pending — they will wait here until the next sign-in on this phone.' : 'Your unsent drafts stay on this phone.',
    'Sign out', () => doLogout(), true);
};
// ---------- bills & khata list ----------
async function renderBills() {
  if (!state.token) { nav('#login'); return; }
  if (!canPay()) { nav('#tables'); return; }
  mountApp('Bills & Khata', '<div class="loading">Loading…</div>', { back: true });
  let khata = [], recent = [];
  try { khata = (await api('billing:getKhataBills') || []).filter(b => b.khata_status === 'pending'); } catch (_) {}
  try { recent = await api('billing:getRecent', 20) || []; } catch (_) {}
  const billState = b => {
    if (b.is_voided) return '<span class="pill held">VOIDED</span>';
    if (b.khata_status === 'pending') return '<span class="pill part">KHATA</span>';
    if (b.khata_status === 'collected') return '<span class="pill sent">COLLECTED</span>';
    return '<span class="pill sent">PAID</span>';
  };
  const khataRows = khata.map(b => `
    <button class="btn ghost block" style="justify-content:space-between;margin-bottom:6px"
      onclick="nav('#bill/${b.order_id}')">
      <span>${esc(b.bill_number)} · ${esc(b.khata_customer_name || 'Khata')} ${billState(b)}</span>
      <span>${money(b.grand_total)}</span>
    </button>`).join('');
  const recentRows = recent.map(b => `
    <button class="btn ghost block" style="justify-content:space-between;margin-bottom:6px"
      onclick="nav('#bill/${b.order_id}')">
      <span>${esc(b.bill_number)} · ${esc(b.table_number || '—')} ${billState(b)}</span>
      <span class="muted">${money(b.grand_total)}${b.paid_at ? ' · ' + esc(clockHHMM(b.paid_at)) : ''}</span>
    </button>`).join('');
  mountApp('Bills & Khata', `
    ${khataRows ? `<div class="floor-head">Khata pending</div>${khataRows}` : ''}
    <div class="floor-head" style="margin-top:${khataRows ? '14px' : '0'}">Recent bills</div>
    ${recentRows || '<div class="empty">No bills yet</div>'}`,
    { back: true, refresh: true });
}

// ---------- bill view / payment ----------
// ---------- generate bill (mobile) ----------
window.genBillSheet = function (orderId, tableId) {
  openSheet(`
    <div class="floor-head" style="margin-top:0">Generate bill</div>
    <div class="muted small" id="gb-items">Loading order…</div>
    <div class="floor-head" style="margin-top:10px">Discount (optional)</div>
    <div style="display:flex;gap:8px">
      <button class="btn ghost small" style="flex:1" id="gb-dn" onclick="gbDiscType('none')">None</button>
      <button class="btn ghost small" style="flex:1" id="gb-dp" onclick="gbDiscType('percent')">%</button>
      <button class="btn ghost small" style="flex:1" id="gb-df" onclick="gbDiscType('fixed')">₹</button>
    </div>
    <input id="gb-val" class="field" style="margin-top:8px" inputmode="decimal" placeholder="Discount value" disabled>
    <div id="gb-total" class="billrow total" style="margin-top:8px"><span>Estimated total</span><span id="gb-amt">—</span></div>
    <div style="display:flex;gap:8px;margin-top:10px">
      <button class="btn ghost" style="flex:1" onclick="closeSheet()">Back</button>
      <button class="btn good" style="flex:2" id="gb-go" onclick="doGenBill(${orderId})" disabled>Generate bill</button>
    </div>`);
  (async () => {
    let order;
    try { order = await api('orders:getById', orderId); } catch (e) {
      const el = document.getElementById('gb-items');
      if (el) el.textContent = e.message || 'Failed to load order';
      return;
    }
    if (!order || !order.items || !order.items.length) {
      const el = document.getElementById('gb-items');
      if (el) el.textContent = 'No items on this order.';
      return;
    }
    const items = order.items.map(oi => ({
      menu_item_id: oi.menu_item_id,
      name: oi.item_name || oi.menu_item_name,
      quantity: oi.quantity,
      unit_price: oi.unit_price,
    }));
    const subtotal = items.reduce((s, i) => s + i.quantity * i.unit_price, 0);
    const el = document.getElementById('gb-items');
    if (el) el.textContent = items.length + ' item(s) · subtotal ' + money(subtotal);
    window._gb = { orderId, tableId: order.table_id || tableId, items, subtotal, discType: 'none', discVal: 0 };
    const go = document.getElementById('gb-go');
    if (go) go.disabled = false;
    gbPreview();
  })();
};
// P2-4: read-only running total — same tax:compute math the host bills with.
window.previewBill = function (orderId) {
  (async () => {
    const order = await api('orders:getById', orderId).catch(() => null);
    if (!order || !(order.items || []).length) { toast('Nothing on this order yet', ''); return; }
    const items = order.items.map(oi => ({
      quantity: oi.quantity, unit_price: oi.unit_price,
      category_id: oi.category_id, is_liquor: oi.is_liquor,
    }));
    const subtotal = items.reduce((s, i) => s + i.quantity * i.unit_price, 0);
    let tax = 0;
    try { const t = await invoke('tax:compute', [items, {}]); tax = Number(t && t.total) || 0; } catch (_) {}
    const draft = getDraft(order.table_id, orderId);
    const draftTotal = draft.reduce((s, d) => s + d.quantity * d.unit_price, 0);
    openSheet({
      title: 'Running total', sub: 'Preview — not a bill',
      body:
        order.items.map(oi => `<div class="billrow"><span>${esc(oi.item_name || oi.menu_item_name)} ×${oi.quantity}</span><span>${money(oi.quantity * oi.unit_price)}</span></div>`).join('') +
        `<div class="billrow"><span class="muted">Subtotal</span><span>${money(subtotal)}</span></div>
         ${tax ? `<div class="billrow"><span class="muted">Tax</span><span>${money(tax)}</span></div>` : ''}
         <div class="billrow total"><span>Total</span><span>${money(subtotal + tax)}</span></div>` +
        (draft.length ? bannerBox('warn', 'clock', 'Unsent items not included',
          draftTotal ? money(draftTotal) + ' of draft items on this phone aren\'t sent yet.' : '') : ''),
      footer: `<button class="btn ghost block" onclick="closeSheet()">Close</button>`
    });
  })();
};
window.gbDiscType = function (t) {
  if (!window._gb) return;
  window._gb.discType = t;
  window._gb.discVal = 0;
  const v = document.getElementById('gb-val');
  if (v) { v.value = ''; v.disabled = t === 'none'; }
  ['none', 'percent', 'fixed'].forEach(k => {
    const b = document.getElementById('gb-d' + k[0]);
    if (b) b.className = 'btn small' + (k === t ? ' good' : ' ghost');
  });
  const inp = document.getElementById('gb-val');
  if (inp && !inp._gbWired) {
    inp._gbWired = true;
    inp.addEventListener('input', () => {
      window._gb.discVal = parseFloat(inp.value) || 0;
      gbPreview();
    });
  }
  gbPreview();
};
// Mirror of PosScreen discount math: percent → subtotal*v/100, fixed → min(v, subtotal).
// Tax/total preview via tax:compute (same service the host uses).
async function gbPreview() {
  const gb = window._gb;
  const amtEl = document.getElementById('gb-amt');
  if (!gb || !amtEl) return;
  const disc = gb.discType === 'percent'
    ? gb.subtotal * gb.discVal / 100
    : gb.discType === 'fixed' ? Math.min(gb.discVal, gb.subtotal) : 0;
  gb.discAmount = disc;
  let taxTotal = 0;
  try {
    const t = await invoke('tax:compute', [gb.items, { discountAmount: disc }]);
    taxTotal = Number(t && t.total) || 0;
  } catch (_) {}
  amtEl.textContent = money((gb.subtotal - disc) + taxTotal);
}
window.doGenBill = function (orderId) {
  const gb = window._gb;
  if (!gb || gb.orderId !== orderId) return;
  confirmSheet('Generate bill?', gb.items.length + ' item(s)' + (gb.discAmount ? ' · discount ' + money(gb.discAmount) : ''),
    'Generate', async () => { await doGenBillNow(orderId); });
};
async function doGenBillNow(orderId) {
  const gb = window._gb;
  if (!gb || gb.orderId !== orderId) return;
  const r = await execOrQueue('billing:generateBill', [{
    order_id: orderId,
    table_id: gb.tableId,
    items: gb.items,
    subtotal: gb.subtotal,
    discount_type: gb.discType,
    discount_value: gb.discVal,
    discount_amount: gb.discAmount || 0,
    idempotency_key: idemKey('genbill', 'o' + orderId),
  }, true], 'Generate bill');
  window._gb = null;
  if (r) nav('#bill/' + orderId); else refreshCurrent();
};

async function renderBill(orderId) {
  if (!state.token) { nav('#login'); return; }
  mountApp('Bill', '<div class="loading">Loading…</div>', { back: true });
  try {
    const bill = await api('billing:getBillByOrder', orderId);
    if (!bill) {
      mountApp('Bill', `<div class="empty">No bill generated yet.<br>Ask the cashier or use Request bill.</div>
        <button class="btn ghost block" onclick="nav('#tables')">Back to tables</button>`, { back: true });
      return;
    }
    const rows = (bill.items || []).map(i => `<div class="billrow"><span>${esc(i.item_name)}${i.notes ? `<span class="sub">${esc(i.notes)}</span>` : ''} × ${i.quantity}</span><span>${money(i.quantity * i.unit_price)}</span></div>`).join('');
    const t = state.tables.find(x => x.id === bill.table_id) || {};
    const tax = Number(bill.food_gst_amount || 0) + Number(bill.liquor_excise_amount || 0) + Number(bill.gst_amount || 0);
    const disc = Number(bill.discount_amount || 0);
    const breakdown =
      (bill.subtotal != null ? `<div class="billrow"><span class="muted">Subtotal</span><span>${money(bill.subtotal)}</span></div>` : '') +
      (tax > 0 ? `<div class="billrow"><span class="muted">Taxes (GST/excise)</span><span>${money(tax)}</span></div>` : '') +
      (disc > 0 ? `<div class="billrow"><span class="muted">Discount${bill.discount_type === 'percent' ? ' (' + bill.discount_value + '%)' : ''}</span><span>−${money(disc)}</span></div>` : '');
    const payLine = bill.payment_state === 'paid'
      ? `<div class="billrow"><span class="muted">Paid${bill.payment_method ? ' · ' + esc(bill.payment_method) : ''}</span><span class="pill sent">PAID</span></div>`
      : bill.payment_state === 'partially_paid'
        ? `<div class="billrow"><span class="muted">Paid ${money(bill.paid_amount)} · Balance</span><span>${money(bill.remaining)}</span></div>`
        : '';
    const khataPending = bill.khata_status === 'pending';
    const khataLine = khataPending
      ? `<div class="billrow"><span class="muted">Khata</span><span>${esc(bill.khata_customer_name || '—')} · pending</span></div>` : '';
    const unpaid = bill.payment_state !== 'paid';
    const collectAmt = `<input id="pay-amt" class="field" inputmode="decimal"
      placeholder="Amount (blank = ${money(bill.remaining > 0 ? bill.remaining : bill.grand_total)})">`;
    mountApp(`Bill ${esc(bill.bill_number || '')}`, `
      <div class="card">
        <div class="billrow"><span class="muted">Table</span><span>${esc(t.table_number || bill.table_id || '—')}</span></div>
        <div class="hr"></div>
        ${rows}
        <div class="hr"></div>
        ${breakdown}
        <div class="billrow total"><span>Total</span><span>${money(bill.grand_total)}</span></div>
        ${payLine}
        ${khataLine}
      </div>
      ${unpaid ? `<div id="qr-slot" class="card qrbox"><div class="muted small">Loading UPI QR…</div></div>` : ''}
      ${unpaid && !khataPending && canPay() ? `
        <div class="floor-head">Collect payment</div>
        ${collectAmt}
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">
          <button class="btn good" style="flex:1" onclick="payBill(${bill.id},'cash',${orderId})">Cash</button>
          <button class="btn ghost" style="flex:1" onclick="payBill(${bill.id},'upi',${orderId})">UPI</button>
          <button class="btn ghost" style="flex:1" onclick="payBill(${bill.id},'card',${orderId})">Card</button>
          <button class="btn warn" style="flex:1" onclick="payKhata(${bill.id},${orderId})">Khata</button>
        </div>` : ''}
      ${khataPending && canPay() ? `
        <div class="floor-head">Khata collection</div>
        ${collectAmt}
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">
          <button class="btn good" style="flex:1" onclick="collectKhataBill(${bill.id},'cash',${orderId})">Collect cash</button>
          <button class="btn ghost" style="flex:1" onclick="collectKhataBill(${bill.id},'upi',${orderId})">Collect UPI</button>
        </div>` : ''}
      ${canPay() ? `<div style="display:flex;gap:8px;margin-top:10px">
          <button class="btn ghost small" style="flex:1" onclick="reprintBill(${bill.id})">Reprint bill</button>
          ${bill.payment_state === 'unpaid' ? `<button class="btn danger small" style="flex:1" onclick="cancelBill(${bill.id},${orderId})">Cancel bill</button>` : ''}
          ${bill.payment_state === 'paid' && isOwner() ? `<button class="btn danger small" style="flex:1" onclick="voidBillSheet(${bill.id},${orderId})">Void bill</button>` : ''}
        </div>` : ''}
      <div class="muted small" style="text-align:center">${bill.payment_state === 'paid' ? 'Paid — table will free on the host.' : khataPending ? 'On khata — collect here or on the host.' : canPay() ? 'Collect here or on the host — the table frees once settled.' : 'Payment is completed on the host — use Request bill / ask the cashier.'}</div>
      <button class="btn ghost block" style="margin-top:8px" onclick="nav('#tables')">Back to tables</button>`,
      { back: true });
    if (unpaid) paintUpiQr(bill.id, bill.remaining > 0 ? bill.remaining : bill.grand_total);
  } catch (e) {
    mountApp('Bill', `<div class="card"><div class="err">${esc(e.message)}</div></div>`, { back: true });
  }
}
async function paintUpiQr(billId, amount) {
  const slot = document.getElementById('qr-slot');
  if (!slot) return;
  try {
    const r = await api('billing:getUpiQr', billId, amount);
    if (r && r.dataUrl) {
      slot.innerHTML = `<img src="${r.dataUrl}" alt="UPI QR">
        <div class="small muted">Scan to pay ${money(r.amount)}${r.payeeName ? ' · ' + esc(r.payeeName) : ''}</div>`;
    } else slot.innerHTML = `<div class="muted small">${esc((r && r.error) || 'UPI not configured')}</div>`;
  } catch (e) { slot.innerHTML = `<div class="muted small">UPI QR unavailable</div>`; }
}
let paying = false;
function readPayAmount() {
  const el = document.getElementById('pay-amt');
  if (!el) return null;
  const v = parseFloat(el.value);
  return (isFinite(v) && v > 0) ? v : null; // null = full settlement
}
window.payBill = function (billId, method, orderId) {
  if (paying) return;
  const amount = readPayAmount();
  confirmSheet('Collect payment?', (amount ? money(amount) : 'The full balance') + ' by ' + method.toUpperCase() + '.',
    'Collect ' + method.toUpperCase(), async () => {
      paying = true;
      try {
        const r = await execOrQueue('billing:completePayment', [billId, method, null, null, amount, idemKey('pay', 'b' + billId)], 'Payment');
        if (r && r.fullyPaid) { toast('Payment recorded — table closed', 'ok'); nav('#tables'); return; }
        if (r) { toast('Partial payment recorded — balance remains', 'ok'); refreshCurrent(); return; }
        refreshCurrent();
      } finally { paying = false; }
    });
};
window.reprintBill = async function (billId) {
  // Never enqueue: a reprint firing minutes later prints a stale duplicate.
  const r = await execOrQueue('billing:printBill', [billId], 'Reprint bill', null, true);
  if (r) toast(r.printed === false ? 'Bill print skipped on host' : 'Bill sent to host printer', 'ok');
};
window.cancelBill = function (billId, orderId) {
  confirmSheet('Cancel this bill?', 'Stock movements are reversed and the table is released.',
    'Cancel bill', async () => {
      const r = await execOrQueue('billing:cancelBill', [billId], 'Cancel bill');
      if (r) { toast('Bill cancelled', 'ok'); nav('#tables'); return; }
      refreshCurrent();
    }, true);
};
window.voidBillSheet = function (billId, orderId) {
  openSheet(`
    <div class="floor-head" style="margin-top:0">Void paid bill</div>
    <div class="muted small">Refunds all payments and cancels the bill. Owner PIN required.</div>
    <input id="vb-pin" class="field" type="password" inputmode="numeric" placeholder="Owner PIN">
    <input id="vb-reason" class="field" style="margin-top:8px" placeholder="Reason (optional)">
    <div style="display:flex;gap:8px;margin-top:10px">
      <button class="btn ghost" style="flex:1" onclick="closeSheet()">Back</button>
      <button class="btn danger" style="flex:2" onclick="doVoidBill(${billId})">Void bill</button>
    </div>`);
};
window.doVoidBill = async function (billId) {
  const pin = (document.getElementById('vb-pin') || {}).value || '';
  const reason = (document.getElementById('vb-reason') || {}).value || '';
  if (!pin) { toast('Owner PIN required', 'err'); return; }
  closeSheet();
  // Never enqueue: the PIN would sit in localStorage until the host returns.
  const r = await execOrQueue('billing:voidBill', [{ billId, pin, reason: reason || null, reopen: false }], 'Void bill', null, true);
  if (r) { toast('Bill voided', 'ok'); nav('#tables'); return; }
  refreshCurrent();
};
window.collectKhataBill = function (billId, method, orderId) {
  if (paying) return;
  const amount = readPayAmount();
  confirmSheet('Collect khata?', (amount ? money(amount) : 'The full due') + ' by ' + method.toUpperCase() + '.',
    'Collect', async () => {
      paying = true;
      try {
        const r = await execOrQueue('billing:collectKhata',
          [billId, state.user ? state.user.name : null, method, amount, idemKey('khata-collect', 'b' + billId)],
          'Khata collection');
        if (r) { toast('Khata collected', 'ok'); refreshCurrent(); return; }
        refreshCurrent();
      } finally { paying = false; }
    });
};
let khataSearchT = null;
window.payKhata = function (billId, orderId) {
  if (paying) return;
  openSheet(
    `<div class="floor-head" style="margin-top:0">Charge to khata</div>
     <input id="khata-q" class="field" placeholder="Customer name or phone" autocomplete="off">
     <div id="khata-list" class="card" style="margin-top:8px"><div class="muted small">Type to search customers…</div></div>`);
  const q = document.getElementById('khata-q');
  const list = document.getElementById('khata-list');
  const render = (rows, typed) => {
    const exact = rows.find(c => (c.name || '').toLowerCase() === typed.toLowerCase());
    const newRow = typed && !exact
      ? `<div class="khrow" onclick="payKhataPick(${billId},${orderId},0,'${esc(typed.replace(/'/g, "\\'"))}')">
           <b>+ New khata: ${esc(typed)}</b></div>` : '';
    list.innerHTML = newRow + (rows.map(c =>
      `<div class="khrow" onclick="payKhataPick(${billId},${orderId},${c.id},'${esc(String(c.name).replace(/'/g, "\\'"))}')">
         <b>${esc(c.name)}</b>
         <span class="muted small">${esc(c.phone || '')}${c.group_name ? ' · ' + esc(c.group_name) : ''}</span>
       </div>`).join('') || (typed ? '' : '<div class="muted small">No customers yet — type a name.</div>'));
  };
  q.addEventListener('input', () => {
    clearTimeout(khataSearchT);
    const typed = q.value.trim();
    khataSearchT = setTimeout(async () => {
      let rows = [];
      try { const r = await invoke('customers:search', [typed || '']); if (Array.isArray(r)) rows = r; }
      catch (_) {}
      render(rows, typed);
    }, 250);
  });
  q.focus();
  invoke('customers:search', ['']).then(r => render(Array.isArray(r) ? r : [], '')).catch(() => {});
};
window.payKhataPick = function (billId, orderId, custId, name) {
  if (paying) return;
  confirmSheet('Charge to khata?', 'The full bill goes to ' + name + "'s khata. You collect it later.",
    'Charge to khata', async () => {
      paying = true;
      try {
        const r = await execOrQueue('billing:completePayment', [billId, 'khata', name, custId || null, null, idemKey('pay', 'b' + billId)], 'Khata');
        if (r) { toast('Added to ' + name + "'s khata", 'ok'); nav('#tables'); return; }
        refreshCurrent();
      } finally { paying = false; }
    });
};

// ---------- boot ----------
window.addEventListener('online', () => { setOnlineFlag(true); startSse(); });
window.addEventListener('offline', () => setOnlineFlag(false));
// Phone wake / app switch: mobile browsers kill the SSE socket while the tab
// sleeps — re-probe the host and restart the stream on resume.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !state.token) return;
  if (!es || es.readyState === EventSource.CLOSED) startSse();
  hello().then((h) => { applyHello(h); setOnlineFlag(true); }).catch(() => setOnlineFlag(false));
});
// Fallback liveness poll when SSE dies (some mobile browsers kill it).
// Also re-renders the tables view so elapsed-time labels tick without events.
setInterval(async () => {
  if (!state.token) return;
  try { const h = await hello(); applyHello(h); if (!state.sseOk) setOnlineFlag(true); }
  catch (_) { setOnlineFlag(false); }
  const route = (location.hash || '#tables').split('?')[0];
  if (route === '#tables' || route === '') refreshCurrent();
}, 30000);

(function boot() {
  state.host = (lsGet(LS.host, null) || location.origin).replace(/\/+$/, '');
  if (!state.host || !/^https?:/.test(state.host)) { nav('#connect'); return; }
  // Host known but not signed in → straight to login (renderLogin already
  // pings the host and offers 'Change host' when unreachable).
  if (!state.token) { nav('#login'); return; }
  startSse();
  route();
})();
})();