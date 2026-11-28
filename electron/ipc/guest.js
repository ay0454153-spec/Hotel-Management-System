// electron/ipc/guest.js
// Table-QR guest ordering. Two faces:
//
//   PUBLIC (LAN, no login — policy.js marks them public):
//     guest:tableInfo / guest:menu / guest:order / guest:status
//     Gated by an HMAC token minted per table: the QR on the table carries
//     /g?table=<id>&t=<token>. Anyone holding the link can order FOR that
//     table only; they can never touch another table's bill or any staff
//     channel. Prices/routing are resolved server-side — the client sends
//     item ids + qty, never money.
//
//   STAFF (deniedFor-gated like every other channel):
//     guest:listPending / guest:setStatus / guest:tableQrData
//
// Approval is renderer-composed: the POS screen calls the EXISTING
// orders:create | orders:addItems | kot:create | bar:create channels with
// idempotency keys derived from the guest row, then marks the request via
// guest:setStatus. No order logic is duplicated here.

const crypto = require('crypto');
const os = require('os');
const { getDb, saveDb } = require('../../database/db');
const { deniedFor } = require('../utils/guard');
const { emitChanged } = require('../utils/events');

// ---------------------------------------------------------------- settings
function getSetting(db, key) {
  const s = db.prepare('SELECT value FROM settings WHERE key=?');
  s.bind([key]);
  const v = s.step() ? s.getAsObject().value : null;
  s.free();
  return v;
}

function setSetting(db, key, value) {
  db.run(
    "INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now','localtime'))",
    [key, String(value)]
  );
}

// House secret for table tokens — generated once, lives in settings so it
// survives restarts AND is per-client-DB (a leaked Prince QR can't order on
// Deepali). guest:tableQrData exposes the minted links, never this secret.
function guestSecret(db) {
  let sec = getSetting(db, 'guest_order_secret');
  if (!sec) {
    sec = crypto.randomBytes(24).toString('hex');
    setSetting(db, 'guest_order_secret', sec);
    saveDb();
  }
  return String(sec);
}

function tableToken(db, tableId) {
  return crypto
    .createHmac('sha256', guestSecret(db))
    .update(`guest-table:${tableId}`)
    .digest('hex')
    .slice(0, 24);
}

function validToken(db, tableId, token) {
  const t = String(token || '');
  const expect = tableToken(db, tableId);
  return t.length === expect.length &&
    crypto.timingSafeEqual(Buffer.from(t), Buffer.from(expect));
}

function enabled(db) {
  return getSetting(db, 'guest_ordering_enabled') !== '0';
}

// ------------------------------------------------------------ menu helpers
// Station routing mirrors PosScreen.routeOf / mobile stationRoute:
// category print_kot/print_bar win; an UNCATEGORIZED item falls back to
// is_liquor (liquor → bar). Both flags → 'both' (fires KOT and BOT).
function routeOf(row) {
  if (row.category_id) {
    const kot = !!row.print_kot;
    const bar = !!row.print_bar;
    if (kot && bar) return 'both';
    if (kot) return 'kot';
    if (bar) return 'bar';
    return 'none'; // billed only — no station ticket
  }
  return row.is_liquor ? 'bar' : 'none';
}

function menuRows(db) {
  const stmt = db.prepare(`
    SELECT mi.id, mi.name, mi.price, mi.category_id,
           c.name AS category_name, c.sort_order, c.print_kot, c.print_bar,
           ii.is_liquor
    FROM menu_items mi
    LEFT JOIN categories c ON mi.category_id = c.id
    LEFT JOIN inventory_items ii ON mi.inventory_item_id = ii.id
    WHERE COALESCE(mi.is_available, 1) = 1
    ORDER BY c.sort_order, mi.name`);
  const rows = [];
  while (stmt.step()) rows.push(stmt.getAsObject());
  stmt.free();
  return rows;
}

// ------------------------------------------------------------------ LAN ip
function localIPv4s() {
  const out = [];
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const a of addrs || []) {
      if (a && a.family === 'IPv4' && !a.internal) out.push(a.address);
    }
  }
  // VPN/Tailscale adapters live in CGNAT space (100.64.0.0/10) and can sort
  // first — guest phones on the venue WiFi can't reach those. Put a real LAN
  // address first when one exists.
  const lan = out.find(ip => {
    const [o1, o2] = ip.split('.').map(Number);
    return !(o1 === 100 && o2 >= 64 && o2 <= 127);
  });
  return lan ? [lan, ...out.filter(ip => ip !== lan)] : out;
}

function lanPort() {
  try {
    const { app } = require('electron');
    const { getConfig } = require('../lan/config');
    return getConfig(app).port || 4077;
  } catch (_) {
    return Number(process.env.HBD_PORT) || 4077;
  }
}

// ================================================================== public
function registerGuestHandlers(ipcMain) {
  // What table + restaurant did the QR open? Token-gated so a bare /g visit
  // gets a clean "scan the QR on your table" error instead of a menu.
  ipcMain.handle('guest:tableInfo', (_, tableId, token) => {
    const db = getDb();
    tableId = parseInt(tableId);
    if (!tableId || !validToken(db, tableId, token)) {
      return { success: false, error: 'Invalid table link — scan the QR on your table' };
    }
    const t = db.prepare('SELECT id, table_number, floor_name FROM tables WHERE id=?');
    t.bind([tableId]);
    const table = t.step() ? t.getAsObject() : null;
    t.free();
    if (!table) return { success: false, error: 'Unknown table' };
    return {
      success: true,
      table: { id: table.id, number: table.table_number, floor: table.floor_name || null },
      restaurant: getSetting(db, 'restaurant_name') || 'Our Restaurant',
      enabled: enabled(db),
    };
  });

  // Public menu read — same data the POS shows (available items only), plus
  // the resolved station route so the request stores it once.
  ipcMain.handle('guest:menu', () => {
    const db = getDb();
    const rows = menuRows(db).map(r => ({
      id: r.id, name: r.name, price: r.price,
      category_id: r.category_id, category_name: r.category_name || 'Others',
      route: routeOf(r),
    }));
    return { success: true, enabled: enabled(db), items: rows };
  });

  // Guest submits an order → lands as a pending request, NOT an order.
  ipcMain.handle('guest:order', (_, payload) => {
    const db = getDb();
    const { table_id: rawTable, token, items, notes } = payload || {};
    const tableId = parseInt(rawTable);
    if (!enabled(db)) return { success: false, error: 'Guest ordering is off — please call your waiter' };
    if (!tableId || !validToken(db, tableId, token)) {
      return { success: false, error: 'Invalid table link — scan the QR on your table' };
    }
    const t = db.prepare('SELECT id FROM tables WHERE id=?');
    t.bind([tableId]);
    const exists = t.step();
    t.free();
    if (!exists) return { success: false, error: 'Unknown table' };

    // One open request per table — the waiter must clear it first. This is
    // also the spam brake: a guest can't hammer requests while one sits.
    const pend = db.prepare("SELECT COUNT(*) n FROM guest_orders WHERE table_id=? AND status='pending'");
    pend.bind([tableId]);
    const pendN = pend.step() ? pend.getAsObject().n : 0;
    pend.free();
    if (pendN > 0) {
      return { success: false, code: 'REQUEST_PENDING', error: 'Order already sent — your waiter will confirm shortly' };
    }

    // Sanitize: resolve ids → real name + CURRENT price + station route.
    // A forged payload can only inflate quantity, never the bill amount.
    const byId = new Map(menuRows(db).map(r => [r.id, r]));
    const lines = [];
    for (const it of Array.isArray(items) ? items : []) {
      const src = byId.get(parseInt(it.menu_item_id));
      const qty = Math.min(50, Math.max(1, Math.round(Number(it.qty) || 0)));
      if (!src) continue; // unavailable/unknown items silently drop
      lines.push({
        menu_item_id: src.id,
        name: src.name,
        quantity: qty,
        unit_price: Number(src.price) || 0,
        route: routeOf(src),
        notes: String(it.notes || '').slice(0, 120) || undefined,
      });
    }
    if (!lines.length) return { success: false, error: 'Nothing orderable in this request' };

    const ins = db.prepare(
      `INSERT INTO guest_orders (table_id, items, notes, status)
       VALUES (?, ?, ?, 'pending')`);
    ins.run([tableId, JSON.stringify(lines), String(notes || '').slice(0, 240) || null]);
    ins.free();
    const id = db.exec('SELECT last_insert_rowid() as id')[0].values[0][0];
    saveDb();

    // Wake the POS — service-changed fires the useServiceChanged refresh;
    // guest-order carries the table for a live toast.
    emitChanged('service-changed', { scope: 'guest-orders' });
    emitChanged('guest-order', { table_id: tableId, guest_order_id: id, count: lines.length });
    return { success: true, id, total: lines.reduce((s, l) => s + l.quantity * l.unit_price, 0) };
  });

  // Guest polls this after sending — latest request's status for the table.
  ipcMain.handle('guest:status', (_, tableId, token) => {
    const db = getDb();
    tableId = parseInt(tableId);
    if (!tableId || !validToken(db, tableId, token)) {
      return { success: false, error: 'Invalid table link' };
    }
    const s = db.prepare(
      `SELECT id, status, created_at FROM guest_orders WHERE table_id=?
       ORDER BY id DESC LIMIT 1`);
    s.bind([tableId]);
    const row = s.step() ? s.getAsObject() : null;
    s.free();
    return { success: true, request: row || null };
  });

  // ================================================================= staff
  ipcMain.handle('guest:listPending', () => {
    const deny = deniedFor('guest:listPending');
    if (deny) return deny;
    const db = getDb();
    const rows = [];
    const s = db.prepare(
      `SELECT g.id, g.table_id, g.items, g.notes, g.created_at,
              t.table_number, t.floor_name
       FROM guest_orders g LEFT JOIN tables t ON g.table_id = t.id
       WHERE g.status='pending' ORDER BY g.id`);
    while (s.step()) {
      const r = s.getAsObject();
      let items = [];
      try { items = JSON.parse(r.items || '[]'); } catch (_) {}
      rows.push({
        id: r.id,
        table_id: r.table_id,
        table_number: r.table_number,
        floor_name: r.floor_name,
        notes: r.notes,
        created_at: r.created_at,
        items,
        total: items.reduce((sum, l) => sum + (l.quantity * l.unit_price || 0), 0),
      });
    }
    s.free();
    return { success: true, requests: rows };
  });

  // Called AFTER the renderer has minted the real order/KOT — records the
  // outcome on the request row (idempotent: re-marking an accepted row is a
  // no-op, so a double-approve can't double-count).
  ipcMain.handle('guest:setStatus', (_, id, status, orderId = null) => {
    const deny = deniedFor('guest:setStatus');
    if (deny) return deny;
    const db = getDb();
    const ok = ['accepted', 'rejected'].includes(status);
    if (!ok) return { success: false, error: 'Bad status' };
    const s = db.prepare(
      `UPDATE guest_orders
       SET status=?, order_id=COALESCE(?, order_id), updated_at=datetime('now','localtime')
       WHERE id=? AND status='pending'`);
    s.run([status, orderId, id]);
    s.free();
    saveDb();
    emitChanged('service-changed', { scope: 'guest-orders' });
    return { success: true };
  });

  // Kill switch — Settings toggle (or future feature flag).
  ipcMain.handle('guest:setEnabled', (_, on) => {
    const deny = deniedFor('guest:setEnabled');
    if (deny) return deny;
    const db = getDb();
    setSetting(db, 'guest_ordering_enabled', on ? '1' : '0');
    saveDb();
    emitChanged('service-changed', { scope: 'guest-orders' });
    return { success: true };
  });
  ipcMain.handle('guest:getEnabled', () => {
    const deny = deniedFor('guest:getEnabled');
    if (deny) return deny;
    return { success: true, enabled: enabled(getDb()) };
  });

  // Per-table QR data for the print sheet — server mints URL + QR art so the
  // renderer only has to lay it out. Secret never leaves this function.
  ipcMain.handle('guest:tableQrData', async () => {
    const deny = deniedFor('guest:tableQrData');
    if (deny) return deny;
    const db = getDb();
    const tables = [];
    const s = db.prepare('SELECT id, table_number, floor_name FROM tables ORDER BY table_number');
    while (s.step()) tables.push(s.getAsObject());
    s.free();

    const ips = localIPv4s();
    if (!ips.length) return { success: false, error: 'No LAN address — is WiFi up?' };
    const base = `http://${ips[0]}:${lanPort()}`;
    let QRCode = null;
    try { QRCode = require('qrcode'); } catch (_) {}

    const out = [];
    for (const t of tables) {
      const url = `${base}/g?table=${t.id}&t=${tableToken(db, t.id)}`;
      let qr = null;
      if (QRCode) {
        try { qr = await QRCode.toDataURL(url, { margin: 1, width: 240 }); } catch (_) {}
      }
      out.push({
        table_id: t.id,
        table_number: t.table_number,
        floor_name: t.floor_name || null,
        url, qr,
      });
    }
    return { success: true, base, tables: out };
  });
}

module.exports = { registerGuestHandlers };
