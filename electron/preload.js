// electron/preload.js
const { contextBridge, ipcRenderer } = require('electron');

// ---- LAN transport --------------------------------------------------------
// In CLIENT mode every api.* call (except a tiny local set) goes over HTTP
// to the host's /api/invoke instead of local IPC. Mode comes from argv flags
// injected by main.js (which read mode.json), or HBD_* env vars in dev.
const _arg = (k) => {
  const hit = (process.argv || []).find((a) => a.startsWith(`--hbd-${k}=`));
  return hit ? hit.split('=').slice(1).join('=') : null;
};
const LAN_MODE = (_arg('mode') || process.env.HBD_MODE || 'host').toLowerCase();
const LAN_PORT = _arg('port') || process.env.HBD_PORT || '4077';
const LAN_HOST = (_arg('host') || process.env.HBD_HOST || `http://127.0.0.1:${LAN_PORT}`).replace(/\/+$/, '');
const IS_CLIENT = LAN_MODE === 'client';
const TOKEN_KEY = 'hbd_lan_token';
const CLIENT_NAME = (() => { try { return require('os').hostname(); } catch (_) { return 'client'; } })();
// Stable per-machine device id — the host's lan_devices registry + revoke
// work on PCs the same way they do on phones (the mobile PWA already sends
// its own id). localStorage keeps it stable across restarts.
const DEVICE_ID = (() => {
  try {
    let d = localStorage.getItem('hbd_device_id');
    if (!d) {
      d = 'pc-' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
      localStorage.setItem('hbd_device_id', d);
    }
    return d;
  } catch (_) { return null; }
})();

const localInvoke = ipcRenderer.invoke.bind(ipcRenderer);
const { createQueue, isQueueable } = require('./lan/queue');

// Idempotent-mutation queue: while the host is unreachable, safe write ops
// (the needsKey family) park here and flush in order on reconnect — the
// caller's promise simply resolves late instead of lying about success.
const _queueListeners = new Set();
const _queue = createQueue({
  send: (channel, args) => rawRemoteInvoke(channel, args),
  onChange: (n) => { for (const fn of _queueListeners) { try { fn(n); } catch (_) {} } },
});

// Dual-host refusal — polled from lan:discoverPeers on our own machine's
// beacon listener. Two live hosts means two databases → hard-refuse data
// calls until only one beacon remains.
let _dualHost = false;
if (IS_CLIENT) {
  setInterval(async () => {
    try {
      const r = await localInvoke('lan:discoverPeers');
      const dual = !!(r && r.dual);
      if (dual !== _dualHost) _dualHost = dual;
    } catch (_) { /* listener not up yet */ }
  }, 5000).unref?.();
}

// Read calls (non-queueable channels) had NO timeout — a host that accepts
// the socket but stalls mid-request left the renderer awaiting forever
// (infinite spinner, app looks hung). Aborting rejects the fetch exactly
// like a refused connection does today, so existing error handling applies.
const REMOTE_TIMEOUT_MS = 30000;

// Channels whose handler can answer a remote call with output bytes instead
// of touching host Electron UI (print/PDF/export). The marker travels as a
// trailing arg the handler reads; the response comes back as {printable,html}
// (printed on THIS PC via the existing printJob path) or {fileOut:b64} (saved
// locally through client:saveFile).
const LAN_OUT_MODES = {
  'docs:pdf': 'data', 'docs:saveCsv': 'data', 'docs:saveXlsx': 'data',
  'billing:billToPDF': 'data', 'billing:khataStatementToPDF': 'data',
  'dailyRegister:exportPDF': 'data', 'dailyRegister:exportXlsx': 'data', 'dailyRegister:exportCsv': 'data',
  'excise:exportDailyPDF': 'data', 'excise:exportMonthlyPDF': 'data', 'excise:exportLitrePDF': 'data',
  'excise:exportChataiPDF': 'data', 'excise:exportFLR4PDF': 'data', 'excise:hpExportPdf': 'data',
  'excise:exportXlsx': 'data',
  'excise:exportScmSales': 'data',
  'docs:print': 'html', 'docs:printThermal': 'html', 'docs:printThermalDirect': 'html',
  'billing:testPrint': 'html', 'billing:previewReceipt': 'html',
  'excise:print': 'html', 'excise:hpPrint': 'html', 'dailyRegister:print': 'html',
};

async function rawRemoteInvoke(channel, args) {
  const mode = LAN_OUT_MODES[channel];
  if (mode) args = [...args, { __hbdOutput: mode }];
  let token = null;
  try { token = localStorage.getItem(TOKEN_KEY); } catch (_) {}
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), REMOTE_TIMEOUT_MS);
  let res;
  try {
    res = await fetch(`${LAN_HOST}/api/invoke`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(DEVICE_ID ? { 'X-Device-Id': DEVICE_ID } : {}),
        'X-Client-Name': CLIENT_NAME,
      },
      body: JSON.stringify({ channel, args }),
      signal: ctl.signal,
    });
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 401) {
    // Token expired/revoked — drop it so the next login mints a fresh one,
    // and rebuild the event stream (its URL bakes the now-dead token in).
    try { localStorage.removeItem(TOKEN_KEY); } catch (_) {}
    _rebuildEventSource();
  }
  const data = await res.json();
  // Remote output modes — fileOut → save dialog on THIS PC; printable folds
  // into the printJob relay so receipts/reports print where they were asked.
  if (data && data.fileOut && data.fileOut.b64) {
    try {
      const r = await localInvoke('client:saveFile', data.fileOut);
      data.savedTo = (r && r.path) || null;
      data.path = data.savedTo; // parity with the host's save-dialog result
    } catch (_) { data.savedTo = null; }
    delete data.fileOut;
  }
  if (data && data.printable && data.html) {
    data.printJob = { html: data.html };
    delete data.printable;
  }
  // Print relay — the host rendered a document meant for THIS PC's printer
  // (receipts print at the till that asked, not at the host). Fire it through
  // the local print channel and surface the outcome as data.localPrint.
  // Lives here, not in remoteInvoke: the offline queue's send() calls this
  // function directly, so queued flushes print too.
  if (data && data.printJob && data.printJob.html) {
    try {
      const lp = await localInvoke('client:printHtml', data.printJob);
      data.localPrint = lp && lp.success
        ? { success: true, warning: lp.warning }
        : { success: false, error: (lp && lp.error) || 'Local print failed' };
    } catch (e) {
      data.localPrint = { success: false, error: e.message || 'Local print failed' };
    }
    if (!data.localPrint.success && !data.printResult && !data.printWarning) {
      data.printWarning = 'Local print failed: ' + data.localPrint.error;
    }
    delete data.printJob;
  }
  return data;
}

// LAN infrastructure denies ({success:false, code}) are OBJECTS — truthy, so
// every `res || []` guard lets them through into `.map` → renderer crash.
// Normalizing them to an EMPTY ARRAY carrying the same fields makes both
// contracts safe at once:
//   • Array.isArray(r) → true, r.map → []        → no render crash
//   • r?.success → false, r.error → real message → callers still toast the deny
// Business errors ({success:false, error} WITHOUT a code) keep flowing so
// callers see the real reason (wrong PIN, stock short, etc.).
const LAN_INFRA_CODES = new Set([
  'LAN_DENIED', 'FORBIDDEN', 'NOT_AUTHENTICATED', 'MAINTENANCE',
  'DEVICE_REVOKED', 'UNKNOWN_CHANNEL', 'DUAL_HOST',
]);
const lanDenyArray = (body) => Object.assign([], body);

async function remoteInvoke(channel, args) {
  if (_dualHost) {
    return lanDenyArray({ success: false, code: 'DUAL_HOST', error: 'Two host PCs detected on the network — resolve before continuing' });
  }
  if (isQueueable(channel)) return _queue.invoke(channel, args);
  const data = await rawRemoteInvoke(channel, args);
  if (data && data.success === false && LAN_INFRA_CODES.has(data.code)) {
    return lanDenyArray(data);
  }
  return data;
}

// These must always run on THIS machine, whatever mode it is in.
const LOCAL_ONLY = new Set(['app:openExternal', 'lan:discoverPeers', 'lan:getModeConfig', 'lan:setMode', 'client:getPrinters', 'client:getPrinter', 'client:setPrinter', 'client:printHtml', 'client:saveFile']);

const invoke = (channel, ...args) =>
  (IS_CLIENT && !LOCAL_ONLY.has(channel)
    ? remoteInvoke(channel, args)
    : localInvoke(channel, ...args));

// While the queue holds items, keep probing the host and drain on recovery.
if (IS_CLIENT) {
  setInterval(async () => {
    if (_queue.size === 0) return;
    const p = await lanPing();
    if (p.ok) _queue.flush();
  }, 5000).unref?.();
}

// Push events: ipcRenderer.on on the host PC, EventSource to the host's
// /api/events on a client PC. Same (channel -> cb) contract either way.
let _eventSource = null;
// Track every attached listener so the stream can be rebuilt when the token
// rotates (login/re-login/401) — the token is baked into the URL, so the old
// stream would silently 401-loop forever.
const _esListeners = [];
function _openEventSource() {
  let token = null;
  try { token = localStorage.getItem(TOKEN_KEY); } catch (_) {}
  _eventSource = new EventSource(`${LAN_HOST}/api/events${token ? `?token=${encodeURIComponent(token)}` : ''}`);
}
function _rebuildEventSource() {
  if (!IS_CLIENT) return;
  try { if (_eventSource) _eventSource.close(); } catch (_) {}
  _eventSource = null;
  if (!_esListeners.length) return;
  try {
    _openEventSource();
    for (const l of _esListeners) _eventSource.addEventListener(l.name, l.handler);
  } catch (_) { /* next subscribe or token capture retries */ }
}
function onChangedRemote(name, cb) {
  if (!IS_CLIENT) {
    const listener = (_, payload) => cb(payload);
    ipcRenderer.on(name, listener);
    return () => ipcRenderer.removeListener(name, listener);
  }
  try {
    if (!_eventSource) _openEventSource();
    const handler = (e) => {
      try { cb(e && e.data ? JSON.parse(e.data) : {}) } catch (_) { cb({}) }
    };
    const entry = { name, handler };
    _esListeners.push(entry);
    _eventSource.addEventListener(name, handler);
    return () => {
      const i = _esListeners.indexOf(entry);
      if (i >= 0) _esListeners.splice(i, 1);
      if (_eventSource) _eventSource.removeEventListener(name, handler);
    };
  } catch (_) {
    return () => {};
  }
}

// Login responses on a LAN client carry a session token — keep it for the
// Authorization header on every later invoke. Logout revokes it host-side.
const captureToken = async (channel, data) => {
  const r = await invoke(channel, data);
  if (r && r.token) {
    try { localStorage.setItem(TOKEN_KEY, r.token); } catch (_) {}
    _rebuildEventSource(); // fresh token → fresh stream
  }
  return r;
};
const dropToken = async () => {
  const r = await invoke('auth:logout');
  try { localStorage.removeItem(TOKEN_KEY); } catch (_) {}
  _rebuildEventSource(); // dead token → close the stream (it just 401s)
  return r;
};

// Cheap host liveness probe for the client's offline banner — GET /api/hello
// needs no token. In host mode always reports ok (the app IS the host).
async function lanPing(timeoutMs = 3000) {
  if (!IS_CLIENT) return { ok: true, latencyMs: 0 };
  const t0 = Date.now();
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    const res = await fetch(`${LAN_HOST}/api/hello`, { signal: ctl.signal });
    clearTimeout(timer);
    return { ok: res.ok, latencyMs: Date.now() - t0 };
  } catch (_) {
    return { ok: false, latencyMs: Date.now() - t0 };
  }
}
// ---------------------------------------------------------------------------

// ---- PIN gate -------------------------------------------------------------
// window.api is deep-frozen by contextBridge, so renderer-side monkey
// patching can't wrap these channels. The gate therefore lives here: the
// renderer registers its permPin() (opens the global PinConfirmModal and
// retries) through api.pinGate.install, and every gated channel below routes
// through pinGate(). An explicit pin arg skips the gate — that screen already
// collected a PIN. With nothing registered (tests, browser) calls pass
// straight through with pin=null.
let _permPinFn = null
const pinGate = (thunk, explicitPin) =>
  explicitPin != null ? thunk(explicitPin)
    : _permPinFn ? _permPinFn(thunk)
    : thunk(null)
// ---------------------------------------------------------------------------

contextBridge.exposeInMainWorld('api', {
  pinGate: {
    install: (fn) => { if (typeof fn === 'function') _permPinFn = fn },
  },
  // Client-side helpers the UI uses for the offline/LAN banner and the
  // owner-side maintenance toggle.
  // Client-local print — this PC's own OS printers + configured device.
  // LOCAL_ONLY: never touches the host, works offline.
  client: {
    getPrinters: () => localInvoke('client:getPrinters'),
    getPrinter: () => localInvoke('client:getPrinter'),
    setPrinter: (name) => localInvoke('client:setPrinter', name),
  },
  lan: {
    isClient: IS_CLIENT,
    host: LAN_HOST,
    ping: () => lanPing(),
    maintenanceStatus: () => invoke('lan:maintenanceStatus'),
    setMaintenance: (on) => invoke('lan:setMaintenance', on),
    peers: () => localInvoke('lan:discoverPeers'),
    getModeConfig: () => localInvoke('lan:getModeConfig'),
    setMode: (opts) => localInvoke('lan:setMode', opts),
    firewallStatus: () => invoke('lan:firewallStatus'),
    openFirewall: () => localInvoke('lan:openFirewall'),
    hostInfo: () => invoke('lan:hostInfo'),
    listDevices: () => invoke('lan:listDevices'),
    revokeDevice: (deviceId) => invoke('lan:revokeDevice', deviceId),
    unrevokeDevice: (deviceId) => invoke('lan:unrevokeDevice', deviceId),
    queueCount: () => _queue.size,
    onQueue: (cb) => { _queueListeners.add(cb); return () => _queueListeners.delete(cb); },
    isDualHost: () => _dualHost,
  },
  auth: {
    isSetupComplete: () => invoke('auth:isSetupComplete'),
    setup: (data) => invoke('auth:setup', data),
    login: (data) => captureToken('auth:login', data),
    loginWithPin: (data) => captureToken('auth:loginWithPin', data),
    hasPin: (data) => invoke('auth:hasPin', data),
    setPin: (data) => invoke('auth:setPin', data),
    resetPin: (data) => invoke('auth:resetPin', data),
    resetPassword: (data) => invoke('auth:resetPassword', data),
    getActiveUsers: () => invoke('auth:getActiveUsers'),
    getMyPerms: () => invoke('auth:getMyPerms'),
    // auth:checkSession removed — it restored any renderer-supplied userId
    // as the capability actor with no proof. Nothing called it.
    logout: () => dropToken(),
  },

  menu: {
    getCategories: () => invoke('menu:getCategories'),
    addCategory: (data) => invoke('menu:addCategory', data),
    updateCategory: (id, data) => invoke('menu:updateCategory', id, data),
    setCategoryRouting: (id, printKot, printBar) => invoke('menu:setCategoryRouting', id, printKot, printBar),
    deleteCategory: (id) => invoke('menu:deleteCategory', id),
    getItems: (categoryId) => invoke('menu:getItems', categoryId),
    addItem: (data) => invoke('menu:addItem', data),
    updateItem: (id, data) => invoke('menu:updateItem', id, data),
    setPrice: (id, price, pin = null) => pinGate(p => invoke('menu:setPrice', id, price, p), pin),
    setTier: (menuItemId, tier, price, pin = null) => pinGate(p => invoke('menu:setTier', menuItemId, tier, price, p), pin),
    getLinked: (invId) => invoke('menu:getLinked', invId),
    getTiers: (menuItemId) => invoke('menu:getTiers', menuItemId),
    getAllTiers: () => invoke('menu:getAllTiers'),
    getUnpriced: () => invoke('menu:getUnpriced'),
    deleteItem: (id, pin = null) => pinGate(p => invoke('menu:deleteItem', id, p), pin),
    toggleAvailable: (id) => invoke('menu:toggleAvailable', id),
    importPreview: (filePath, pin = null) => pinGate(p => invoke('menu:importPreview', filePath, p), pin),
    commitImport: (payload, pin = null) => pinGate(p => invoke('menu:commitImport', payload, p), pin),
    calculatePrice: (data) => invoke('menu:calculatePrice', data),
    relinkItems: (data, pin = null) => pinGate(p => invoke('menu:relinkItems', data, p), pin),
    // Host-side ping (ipcRenderer) or LAN SSE — both land through the same cb.
    onChanged: (callback) => onChangedRemote('menu-changed', callback),
    findByBarcode: (barcode) => invoke('menu:findByBarcode', barcode),
    topItems: (days) => invoke('menu:topItems', days),
  },

  tables: {
    getAll: () => invoke('tables:getAll'),
    add: (data) => invoke('tables:add', data),
    update: (id, data) => invoke('tables:update', id, data),
    delete: (id, pin) => invoke('tables:delete', id, pin),
    setStatus: (id, status) => invoke('tables:setStatus', id, status),
    setWaiter: (tableId, waiterId) => invoke('tables:setWaiter', tableId, waiterId),
    assignWaiter: (tableIds, waiterId) => invoke('tables:assignWaiter', tableIds, waiterId),
    forceReset: (id, pin = null) => invoke('tables:forceReset', id, pin),
    onChanged: (callback) => onChangedRemote('tables-changed', callback),
    mergeGroup: (hostId, memberIds) => invoke('tables:mergeGroup', hostId, memberIds),
    unmerge: (id) => invoke('tables:unmerge', id),
    getFloors: () => invoke('tables:getFloors'),
    renameFloor: (oldName, newName) => invoke('tables:renameFloor', oldName, newName),
  },

  orders: {
    create: (data) => invoke('orders:create', data),
    getById: (id) => invoke('orders:getById', id),
    getActiveByTable: (tableId) => invoke('orders:getActiveByTable', tableId),
    getActiveQuickBill: (orderType) => invoke('orders:getActiveQuickBill', orderType),
    getActiveQuickOrders: (orderType) => invoke('orders:getActiveQuickOrders', orderType),
    updateCustomer: (orderId, data) => invoke('orders:updateCustomer', orderId, data),
    addItems: (orderId, items, idempotencyKey = null) => invoke('orders:addItems', orderId, items, idempotencyKey),
    // expectedRev is the order's revision at last read — the host rejects the
    // write when the order changed underneath us (ORDER_REVISION_CONFLICT).
    replaceItems: (orderId, items, expectedRev = null, served_by = null) => invoke('orders:replaceItems', orderId, items, expectedRev, served_by),
    updateItem: (itemId, data) => invoke('orders:updateItem', itemId, data),
    removeItem: (itemId) => invoke('orders:removeItem', itemId),
    hold: (orderId) => invoke('orders:hold', orderId),
    unhold: (orderId) => invoke('orders:unhold', orderId),
    cancel: (orderId) => invoke('orders:cancel', orderId),
    transfer: (orderId, newTableId) => invoke('orders:transfer', orderId, newTableId),
    transferAll: (fromTableId, newTableId) => invoke('orders:transferAll', fromTableId, newTableId),
    // Move individual cart lines to another table's order (atomic).
    moveLines: (fromOrderId, toTableId, lines) => invoke('orders:moveLines', { fromOrderId, toTableId, lines }),
    getHeld: () => invoke('orders:getHeld'),
    getTableOrders: (tableId) => invoke('orders:getTableOrders', tableId),
    getSentQuantities: (orderId) => invoke('orders:getSentQuantities', orderId),
    statusOf: (orderId) => invoke('orders:statusOf', orderId),
  },

  billing: {
    generateBill: (data, print = true) => invoke('billing:generateBill', data, print),
    completePayment: (billId, paymentMethod, khataCustomerName, khataCustomerId, amount = null, idempotencyKey = null) => invoke('billing:completePayment', billId, paymentMethod, khataCustomerName, khataCustomerId, amount, idempotencyKey),
    cancelBill: (billId, opts) => invoke('billing:cancelBill', billId, opts),
    voidBill: (billId, pin, reason, reopen) => invoke('billing:voidBill', { billId, pin, reason, reopen }),
    unvoidBill: (billId, pin, reason) => invoke('billing:unvoidBill', { billId, pin, reason }),
    returnItems: (payload) => invoke('billing:returnItems', payload),
    getReturns: (billId, dateFilter) => invoke('billing:getReturns', billId, dateFilter),
    getBill: (id) => invoke('billing:getBill', id),
    getRecent: (limit) => invoke('billing:getRecent', limit),
    getByDateRange: (start, end) => invoke('billing:getByDateRange', start, end),
    updatePaymentMethod: (billId, method, correctedBy, reason, pin = null) => pinGate(p => invoke('billing:updatePaymentMethod', billId, method, correctedBy, reason, p), pin),
    getPaymentCorrections: (date) => invoke('billing:getPaymentCorrections', date),
    getTodayStats: () => invoke('billing:getTodayStats'),
    printBill: (billId) => invoke('billing:printBill', billId),
    applyBillDiscount: (billId, amount, reason = null) => invoke('billing:applyBillDiscount', billId, amount, reason),
    previewReceipt: (layout) => invoke('billing:previewReceipt', layout),
    toPDF: (billId) => invoke('billing:billToPDF', billId),
    getPrinters: () => invoke('billing:getPrinters'),
    getKhataBills: () => invoke('billing:getKhataBills'),
    collectKhata: (billId, collectedBy, method, partialAmount, idempotencyKey = null) => invoke('billing:collectKhata', billId, collectedBy, method, partialAmount, idempotencyKey),
    getKhataSummary: () => invoke('billing:getKhataSummary'),
    getKhataCollections: (startDate = null, endDate = null) => invoke('billing:getKhataCollections', startDate, endDate),
    getKitchenHistory: (date) => invoke('billing:getKitchenHistory', date),
    getBarHistory: (date) => invoke('billing:getBarHistory', date),
    getTableKhata: (tableId) => invoke('billing:getTableKhata', tableId),
    khataStatementToPDF: (customerId) => invoke('billing:khataStatementToPDF', customerId),
    getBilledOrder: (tableId) => invoke('billing:getBilledOrder', tableId),
    getBillByOrder: (orderId) => invoke('billing:getBillByOrder', orderId),
    getTableBills: (tableId) => invoke('billing:getTableBills', tableId),
    getUpiQr: (billId, amount = null) => invoke('billing:getUpiQr', billId, amount),
    getAuditTrail: (range) => invoke('billing:getAuditTrail', range),
  },

  // Lodging link — charge-to-room over the lodging PC's ?pos= LAN lane.
  lodging: {
    chargeableStays: (query = '') => invoke('lodging:chargeableStays', query),
    chargeBillToRoom: (payload) => invoke('lodging:chargeBillToRoom', payload),
    postingStatus: (posBillId) => invoke('lodging:postingStatus', posBillId),
    listPostings: () => invoke('lodging:listPostings'),
  },
  lodgingLink: {
    status: () => invoke('lodgingLink:status'),
    set: (url) => invoke('lodgingLink:set', url),
    clear: () => invoke('lodgingLink:clear'),
  },

  kot: {
    create: (data) => invoke('kot:create', data),
    getAll: (status, dateFilter) => invoke('kot:getAll', status, dateFilter),
    getHistory: (range) => invoke('kot:getHistory', range),
    updateStatus: (id, status) => invoke('kot:updateStatus', id, status),
    getPendingCount: () => invoke('kot:getPendingCount'),
    reprint: (id) => invoke('kot:reprint', id),
  },

  bar: {
    create: (data) => invoke('bar:create', data),
    getAll: (status, dateFilter) => invoke('bar:getAll', status, dateFilter),
    getHistory: (range) => invoke('bar:getHistory', range),
    updateStatus: (id, status) => invoke('bar:updateStatus', id, status),
    getPendingCount: () => invoke('bar:getPendingCount'),
    getBartenders: () => invoke('bar:getBartenders'),
    reprint: (id) => invoke('bar:reprint', id),
  },

  // Broadcast when any ticket/bill write lands — screens refresh instantly
  service: {
    onChanged: (callback) => onChangedRemote('service-changed', callback),
  },

  // ------------------------------------------------------------
  guest: {
    listPending: () => invoke('guest:listPending'),
    setStatus: (id, status, orderId = null) => invoke('guest:setStatus', id, status, orderId),
    tableQrData: () => invoke('guest:tableQrData'),
    getEnabled: () => invoke('guest:getEnabled'),
    setEnabled: (on) => invoke('guest:setEnabled', on),
    onGuestOrder: (callback) => onChangedRemote('guest-order', callback),
  },

  inventory: {
    getAll: (filter) => invoke('inventory:getAll', filter),
    add: (data) => invoke('inventory:add', data),
    addBatch: (data) => invoke('inventory:addBatch', data),
    update: (id, data) => invoke('inventory:update', id, data),
    delete: (id, pin) => invoke('inventory:delete', id, pin),
    adjust: (data, pin = null) => pinGate(p => invoke('inventory:adjust', data, p), pin),
    setStock: (data, pin = null) => pinGate(p => invoke('inventory:setStock', data, p), pin),
    setStockBulk: (rows, userId, pin = null) => pinGate(p => invoke('inventory:setStockBulk', rows, userId, p), pin),
    zeroAll: (scope, userId, pin, target) => invoke('inventory:zeroAll', scope, userId, pin, target),
    getMovements: (itemId, limit, startDate = null, endDate = null) => invoke('inventory:getMovements', itemId, limit, startDate, endDate),
    soldToday: () => invoke('inventory:soldToday'),
    getLowStockCount: () => invoke('inventory:getLowStockCount'),
    getCategories: () => invoke('inventory:getCategories'),
    issueToCounter: (data, pin = null) => pinGate(p => invoke('inventory:issueToCounter', data, p), pin),
    returnToStore: (data, pin = null) => pinGate(p => invoke('inventory:returnToStore', data, p), pin),
    getLowCounterStockCount: () => invoke('inventory:getLowCounterStockCount'),
    getCounterStatus: () => invoke('inventory:getCounterStatus'),
    issueAllToPar: (payload, pin = null) => pinGate(p => invoke('inventory:issueAllToPar', payload, p), pin),
    setCounterPar: (itemId, par, auto, pin = null) => pinGate(p => invoke('inventory:setCounterPar', itemId, par, auto, p), pin),
    getStockPools: () => invoke('inventory:getStockPools'),
    setPoolPriority: (itemId, mode, userId) => invoke('inventory:setPoolPriority', itemId, mode, userId),
    markPool: (data, pin = null) => pinGate(p => invoke('inventory:markPool', data, p), pin),
  },

  transfers: {
    listReceivers: () => invoke('transfers:listReceivers'),
    addReceiver: (data) => invoke('transfers:addReceiver', data),
    create: (data) => invoke('transfers:create', data),
    list: (filter) => invoke('transfers:list', filter),
    detail: (id) => invoke('transfers:detail', id),
    cancel: (id, userId) => invoke('transfers:cancel', id, userId),
    report: (filter) => invoke('transfers:report', filter),
  },

  purchases: {
    getSuppliers: () => invoke('purchases:getSuppliers'),
    supplierScopes: () => invoke('purchases:supplierScopes'),
    addSupplier: (data) => invoke('purchases:addSupplier', data),
    updateSupplier: (id, data) => invoke('purchases:updateSupplier', id, data),
    getAll: (startDate, endDate) => invoke('purchases:getAll', startDate, endDate),
    getById: (id) => invoke('purchases:getById', id),
    lastRates: () => invoke('purchases:lastRates'),
      soldSince: () => invoke('purchases:soldSince'),
    lastOrderItems: (supplierId) => invoke('purchases:lastOrderItems', supplierId),
    create: (data) => invoke('purchases:create', data),
    kitchenBuy: (data) => invoke('purchases:kitchenBuy', data),
    update: (id, data) => invoke('purchases:update', id, data),
    updateStatus: (id, status, userId, payOpts, pin = null) => pinGate(p => invoke('purchases:updateStatus', id, status, userId, payOpts, p), pin),
    recordPayment: (id, data, pin = null) => pinGate(p => invoke('purchases:recordPayment', id, data, p), pin),
    updateTp: (id, tpNumber, tpDate, pin = null) => pinGate(p => invoke('purchases:updateTp', id, tpNumber, tpDate, p), pin),
    delete: (id, pin = null) => pinGate(p => invoke('purchases:delete', id, p), pin),
    deleteSupplier: (id) => invoke('purchases:deleteSupplier', id),
    mergeSupplier: (fromId, toId) => invoke('purchases:mergeSupplier', fromId, toId),
    listSupplierDues: (supplierId) => invoke('purchases:listSupplierDues', supplierId),
    addSupplierDue: (data, userId) => invoke('purchases:addSupplierDue', data, userId),
    cancelSupplierDue: (id) => invoke('purchases:cancelSupplierDue', id),
    listSupplierPayments: (supplierId) => invoke('purchases:listSupplierPayments', supplierId),
    recordSupplierPayment: (data, userId) => invoke('purchases:recordSupplierPayment', data, userId),
    voidSupplierPayment: (receiptNo, reason) => invoke('purchases:voidSupplierPayment', receiptNo, reason),
  },

  reports: {
    dashboard: () => invoke('reports:dashboard'),
    salesByDate: (start, end) => invoke('reports:salesByDate', start, end),
    paymentMethods: (start, end) => invoke('reports:paymentMethods', start, end),
    topProducts: (start, end, limit) => invoke('reports:topProducts', start, end, limit),
    categoryRevenue: (start, end) => invoke('reports:categoryRevenue', start, end),
    inventoryValue: (asOfDate) => invoke('reports:inventoryValue', asOfDate),

    liquorMargin: (start, end) => invoke('reports:liquorMargin', start, end),
    stockSummary: (start, end, scope) => invoke('reports:stockSummary', start, end, scope),
    foodMargin: (start, end) => invoke('reports:foodMargin', start, end),
    projectedMargin: (lookbackDays) => invoke('reports:projectedMargin', lookbackDays),
    endOfDay: (date) => invoke('reports:endOfDay', date),
    rateChanges: (start, end) => invoke('reports:rateChanges', start, end),
    vat: (start, end, basis) => invoke('reports:vat', start, end, basis),
    tpSales: (start, end) => invoke('reports:tpSales', start, end),
    recipeConsumption: (start, end) => invoke('reports:recipeConsumption', start, end),
    waiterPayments: (start, end, waiterId = null) => invoke('reports:waiterPayments', start, end, waiterId),
    waiterTables: (start, end, waiterId = null) => invoke('reports:waiterTables', start, end, waiterId),
    gstSummary: (start, end) => invoke('reports:gstSummary', start, end),
    voidedBills: (start, end) => invoke('reports:voidedBills', start, end),
    wastage: (start, end) => invoke('reports:wastage', start, end),
    kitchenConsumption: (start, end) => invoke('reports:kitchenConsumption', start, end),
  },

  waiterTasks: {
    assign: (data) => invoke('waiterTasks:assign', data),
    list: (waiterId = null, status = null, startDate = null, endDate = null) =>
      invoke('waiterTasks:list', waiterId, status, startDate, endDate),
    update: (taskId, data) => invoke('waiterTasks:update', taskId, data),
    complete: (taskId) => invoke('waiterTasks:complete', taskId),
    onChanged: (callback) => onChangedRemote('waiter-tasks-changed', callback),
  },

  users: {
    getAll: () => invoke('users:getAll'),
    listStaff: () => invoke('users:listStaff'),
    add: (data) => invoke('users:add', data),
    update: (id, data) => invoke('users:update', id, data),
    toggleActive: (id) => invoke('users:toggleActive', id),
    resetPassword: (id, pwd) => invoke('users:resetPassword', id, pwd),
    getPermissionCatalog: () => invoke('users:getPermissionCatalog'),
    setPermissions: (id, payload) => invoke('users:setPermissions', id, payload),
  },

  settings: {
    getAll: () => invoke('settings:getAll'),
    get: (key) => invoke('settings:get', key),
    set: (key, value) => invoke('settings:set', key, value),
    setMany: (pairs) => invoke('settings:setMany', pairs),
    verifyPin: (pin) => invoke('settings:verifyPin', { pin }),
    setNonTpHidden: (pin) => invoke('settings:setNonTpHidden', { pin }),
    setAltLedgerVisible: (pin) => invoke('settings:setAltLedgerVisible', { pin }),
    hasTxnPin: () => invoke('settings:hasTxnPin'),
    setTxnPin: (pin, ownerPin) => invoke('settings:setTxnPin', { pin, ownerPin }),
    // settings.js emits both — settings-changed for generic writes,
    // ledger-changed when the private/cabin ledger visibility flips.
    onChanged: (callback) => onChangedRemote('settings-changed', callback),
    onLedgerChanged: (callback) => onChangedRemote('ledger-changed', callback),
    exportDatabase: () => invoke('backup:exportToFolder'),
    importDatabase: () => invoke('backup:restore'),
  },

  db: {
    health: () => invoke('db:health'),
  },

  backup: {
    getInfo: () => invoke('backup:getInfo'),
    create: () => invoke('backup:create'),
    exportToFolder: () => invoke('backup:exportToFolder'),
    restore: () => invoke('backup:restore'),
    list: () => invoke('backup:list'),
    deleteBackup: (path) => invoke('backup:deleteBackup', path),
  },

  admin: {
    resetPreview: () => invoke('admin:resetPreview'),
    resetData: (payload) => invoke('admin:resetData', payload),
  },

  // Periodic data cycle — status is open; config + run are PIN-gated host ops.
  // Host-side only; callers tolerate undefined via api.cycle?.status?.().
  cycle: {
    status: () => invoke('cycle:status'),
    setConfig: (payload) => invoke('cycle:setConfig', payload),
    run: (payload) => invoke('cycle:run', payload),
    onDue: (cb) => onChangedRemote('cycle-due', cb),
    onChanged: (cb) => onChangedRemote('cycle-changed', cb),
  },

  shifts: {
    getHistory: () => invoke('shifts:getHistory'),
    getCurrent: () => invoke('shifts:getCurrent'),
    open: (data) => invoke('shifts:open', data),
    close: (id, data) => invoke('shifts:close', id, data),
    lastFloat: () => invoke('shifts:lastFloat'),
    getById: (id) => invoke('shifts:getById', id),
    getStats: (id) => invoke('shifts:getStats', id),
  },

  excise: {
    getDailyRegister: (date, filter) => invoke('excise:getDailyRegister', date, filter),
    getMonthlyStatement: (year, month) => invoke('excise:getMonthlyStatement', year, month),
    getDateRange: () => invoke('excise:getDateRange'),
    exportDailyPDF: (date, filter) => invoke('excise:exportDailyPDF', date, filter),
    exportMonthlyPDF: (year, month) => invoke('excise:exportMonthlyPDF', year, month),
    getChatai: (fromDate, toDate, filter) => invoke('excise:getChatai', fromDate, toDate, filter),
    getFLR4: (year, month) => invoke('excise:getFLR4', year, month),
    getLitreStatement: (year, month) => invoke('excise:getLitreStatement', year, month),
    exportChataiPDF: (fromDate, toDate, filter) => invoke('excise:exportChataiPDF', fromDate, toDate, filter),
    exportFLR4PDF: (year, month) => invoke('excise:exportFLR4PDF', year, month),
    exportLitrePDF: (year, month) => invoke('excise:exportLitrePDF', year, month),
    exportXlsx: (kind, ...args) => invoke('excise:exportXlsx', kind, ...args),
    print: (kind, params) => invoke('excise:print', kind, params),
    scmSalesPreview: (date) => invoke('excise:scmSalesPreview', date),
    exportScmSales: (date) => invoke('excise:exportScmSales', date),
  },

  audit: {
    getRecent: (limit) => invoke('audit:getRecent', limit),
  },

  // Routed through invoke() — client PCs and tablets reach the register over
  // LAN now; raw ipcRenderer.invoke would stay on this machine.
  dailyRegister: {
    getReport: (date) => invoke('dailyRegister:getReport', date),
    getDates: () => invoke('dailyRegister:getDates'),
    getCatalog: () => invoke('dailyRegister:getCatalog'),
    suggestCatalog: () => invoke('dailyRegister:suggestCatalog'),
    saveCatalog: (payload) => invoke('dailyRegister:saveCatalog', payload),
    addItem: (payload) => invoke('dailyRegister:addItem', payload),
    getHistory: (date) => invoke('dailyRegister:getHistory', date),
    savePhysical: (payload) => invoke('dailyRegister:savePhysical', payload),
    countAllAsSystem: (payload) => invoke('dailyRegister:countAllAsSystem', payload),
    applyCorrection: (payload) => invoke('dailyRegister:applyCorrection', payload),
    quickReceive: (payload) => invoke('dailyRegister:quickReceive', payload),
    recordOut: (payload) => invoke('dailyRegister:recordOut', payload),
    getItemSaleOptions: (itemId) => invoke('dailyRegister:getItemSaleOptions', itemId),
    getItemDayBills: (payload) => invoke('dailyRegister:getItemDayBills', payload),
    createMissedSale: (payload) => invoke('dailyRegister:createMissedSale', payload),
    shiftSale: (payload) => invoke('dailyRegister:shiftSale', payload),
    verifyDay: (payload) => invoke('dailyRegister:verifyDay', payload),
    closeDay: (payload) => invoke('dailyRegister:closeDay', payload),
    reopenDay: (payload) => pinGate(pin => invoke('dailyRegister:reopenDay', { ...(payload || {}), pin }), payload?.pin),
    print: (date, opts) => invoke('dailyRegister:print', date, opts),
    exportPDF: (date, opts) => invoke('dailyRegister:exportPDF', date, opts),
    exportXlsx: (date, opts) => invoke('dailyRegister:exportXlsx', date, opts),
    exportCsv: (date, opts) => invoke('dailyRegister:exportCsv', date, opts),
    onChanged: (callback) => onChangedRemote('daily-register-changed', () => callback()),
  },

  // Generic document export — descriptor → branded A4 PDF / OS print / CSV.
  docs: {
    pdf: (doc, fileName) => invoke('docs:pdf', doc, fileName),
    print: (doc) => invoke('docs:print', doc),
    printThermal: (doc) => invoke('docs:printThermal', doc),
    printThermalDirect: (doc) => invoke('docs:printThermalDirect', doc),
    saveCsv: (csvText, fileName) => invoke('docs:saveCsv', csvText, fileName),
    saveXlsx: (doc, fileName) => invoke('docs:saveXlsx', doc, fileName),
  },

  expenses: {
    getAll: (startDate = null, endDate = null) => invoke('expenses:getAll', startDate, endDate),
    getById: (id) => invoke('expenses:getById', id),
    getCategories: () => invoke('expenses:getCategories'),
    addCategory: (name, grp) => invoke('expenses:addCategory', name, grp),
    create: (data) => invoke('expenses:create', data),
    update: (id, data, pin = null) => pinGate(p => invoke('expenses:update', id, data, p), pin),
    updateStatus: (id, status, userId, voidReason, opts, pin = null) => pinGate(p => invoke('expenses:updateStatus', id, status, userId, voidReason, opts, p), pin),
    delete: (id, pin) => invoke('expenses:delete', id, pin),
    getSummary: (filters) => invoke('expenses:getSummary', filters),
    pickAttachment: (expenseId) => invoke('expenses:pickAttachment', expenseId),
    openAttachment: (fileName) => invoke('expenses:openAttachment', fileName),
    removeAttachment: (id, pin = null) => pinGate(p => invoke('expenses:removeAttachment', id, p), pin),
    templates: () => invoke('expenses:templates'),
    addTemplate: (data) => invoke('expenses:addTemplate', data),
    toggleTemplate: (id, active) => invoke('expenses:toggleTemplate', id, active),
    postTemplate: (id, userId, overrides) => invoke('expenses:postTemplate', id, userId, overrides),
  },

  staff: {
    list: () => invoke('staff:list'),
    add: (data) => invoke('staff:add', data),
    update: (id, data) => invoke('staff:update', id, data),
    markAttendance: (staffId, date, present, userId) => invoke('staff:setAttendance', staffId, date, present, userId),
    attendance: (from, to) => invoke('staff:attendance', from, to),
    setSalaryDay: (day) => invoke('staff:setSalaryDay', day),
    getSalaryDay: () => invoke('staff:getSalaryDay'),
    linkExpense: (expenseId, staffId) => invoke('staff:linkExpense', expenseId, staffId),
  },

  tax: {
    listProfiles: () => invoke('tax:listProfiles'),
    createProfile: (data) => invoke('tax:createProfile', data),
    updateProfile: (id, data) => invoke('tax:updateProfile', id, data),
    deleteProfile: (id) => invoke('tax:deleteProfile', id),
    setCategoryProfile: (categoryId, profileId) => invoke('tax:setCategoryProfile', categoryId, profileId),
    resolveRate: (categoryId, isLiquor) => invoke('tax:resolveRate', categoryId, isLiquor),
    compute: (items, opts) => invoke('tax:compute', items, opts),
  },

  importData: {
    pickFile: (kind) => invoke('import:pickFile', kind),
    previewOpeningStock: (filePath) => invoke('import:previewOpeningStock', filePath),
    ocrImage: (filePath) => invoke('import:ocrImage', filePath),
    previewTP: (filePath) => invoke('import:previewTP', filePath),
    commitTP: (payload) => invoke('import:commitTP', payload),
    previewRawMaterials: (filePath) => invoke('import:previewRawMaterials', filePath),
    commitRawMaterials: (payload) => invoke('import:commitRawMaterials', payload),
    previewRecipes: (filePath) => invoke('import:previewRecipes', filePath),
    commitRecipes: (payload) => invoke('import:commitRecipes', payload),
    previewOpeningStock: (filePath) => invoke('import:previewOpeningStock', filePath),
  },

  recipes: {
    listAll: (scope) => invoke('recipes:listAll', scope),
    getForMenuItem: (menuItemId) => invoke('recipes:getForMenuItem', menuItemId),
    upsert: (menuItemId, data) => invoke('recipes:upsert', menuItemId, data),
    setExempt: (menuItemId, exempt) => invoke('recipes:setExempt', menuItemId, exempt),
    delete: (recipeId) => invoke('recipes:delete', recipeId),
    theoretical: (menuItemId, servings) => invoke('recipes:theoretical', menuItemId, servings),
    availability: (menuItemId, servings) => invoke('recipes:availability', menuItemId, servings),
    preparable: (menuItemId) => invoke('recipes:preparable', menuItemId),
    cost: (menuItemId) => invoke('recipes:cost', menuItemId),
    consume: (menuItemId, servings, opts) => invoke('recipes:consume', menuItemId, servings, opts),
  },

  customers: {
    search: (query) => invoke('customers:search', query),
    list: () => invoke('customers:list'),
    create: (data) => invoke('customers:create', data),
    update: (id, data) => invoke('customers:update', id, data),
    getById: (id) => invoke('customers:getById', id),
    history: (id) => invoke('customers:history', id),
  },

  customerGroups: {
    list: () => invoke('customerGroups:list'),
    listActive: () => invoke('customerGroups:listActive'),
    create: (data) => invoke('customerGroups:create', data),
    update: (id, data) => invoke('customerGroups:update', id, data),
    deactivate: (id) => invoke('customerGroups:deactivate', id),
    reactivate: (id) => invoke('customerGroups:reactivate', id),
  },

  help: {
    getAboutInfo: () => invoke('help:getAboutInfo'),
    getSupportInfo: () => invoke('help:getSupportInfo'),
    getDiagnostics: () => invoke('help:getDiagnostics'),
  },

  license: {
    getStatus: () => invoke('license:getStatus'),
    activate: (key) => invoke('license:activate', key),
    getMachineId: () => invoke('license:getMachineId'),
  },

  ledger: {
    altSummary: () => invoke('ledger:altSummary'),
  },

  registry: {
    saveSettings: () => invoke('registry:saveSettings'),
    getSettings: () => invoke('registry:getSettings'),
    restoreSettings: () => invoke('registry:restoreSettings'),
  },

  app: {
    openExternal: (url) => invoke('app:openExternal', url),
  },

  // POS Cloud Agent — outbound channel to the portal. status is lan:true so
  // clients see the HOST's sync state; pair/unpair/setEnabled stay local —
  // pairing is a host-side act (lan:false, remote calls get LAN_DENIED).
  cloud: {
    status: () => invoke('cloud:getStatus'),
    pair: (code) => localInvoke('cloud:pair', code),
    unpair: () => localInvoke('cloud:unpair'),
    setEnabled: (on) => localInvoke('cloud:setEnabled', on),
    onStatus: (cb) => onChangedRemote('cloud:status', cb),
    // Remote owner approvals — staff-side PIN-gate alternative. Routed
    // invoke (NOT localInvoke): the cloud agent only runs on the HOST, so a
    // LAN client's "Ask owner remotely" must travel to it — a client-local
    // call would hit the client's own unpaired agent and silently fail.
    // The mirrored cloud_approvals row lives in the host DB either way.
    requestApproval: (req) => invoke('cloud:requestApproval', req),
    listApprovals: () => invoke('cloud:listApprovals'),
    onApprovals: (cb) => onChangedRemote('cloud:approvals', cb),
    onApprovalEvent: (cb) => onChangedRemote('cloud:approvalEvent', cb),
  },

  onWindowResumed: (callback) => {
    const handler = (event, data) => callback(data);
    ipcRenderer.on('window-resumed-after-minimize', handler);
    return () => ipcRenderer.removeListener('window-resumed-after-minimize', handler);
  },

  onShowAboutDialog: (callback) => {
    ipcRenderer.on('show-about-dialog', (event, data) => callback(data));
  },

  onShowUserGuide: (callback) => {
    ipcRenderer.on('show-user-guide', (event, data) => callback(data));
  },

  onShowContactSupport: (callback) => {
    ipcRenderer.on('show-contact-support', (event, data) => callback(data));
  },

  onShowDiagnostics: (callback) => {
    ipcRenderer.on('show-diagnostics', (event, data) => callback(data));
  },

  onDatabaseRestored: (callback) => {
    ipcRenderer.on('database-restored', (event, data) => callback(data));
  },
});
