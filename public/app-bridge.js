/* public/app-bridge.js — LAN bridge for the full app served at /app/.
 *
 * Installed before the vite bundle on every /app/index.html serve (server.js
 * injects the <script> tag). It provides window.api — the same contract the
 * Electron preload gives the desktop renderer — over the host's LAN HTTP API:
 *
 *   POST /api/invoke  {channel, args[]}   Bearer token + X-Device-Id
 *   GET  /api/events?token=…              named SSE → onChanged subscribers
 *
 * Same localStorage keys as the desktop client preload (hbd_lan_token,
 * hbd_device_id) → the tablet registers in lan_devices exactly like a
 * client PC: visible in Settings → Devices, kills on revoke, and the
 * host's per-user permission gates apply to every call.
 *
 * Scope of the stub table: lan:false channels are machine-local on the host
 * (license, backup, file dialogs, Electron printing). Boot-critical ones get
 * honest stub replies (license=activated, setup=done, mode=client); the rest
 * return {success:false} which the UI already tolerates.
 */
(function () {
  'use strict';
  var TOKEN_KEY = 'hbd_lan_token';
  var DEVICE_ID = (function () {
    try {
      var d = localStorage.getItem('hbd_device_id');
      if (!d) {
        d = 'tab-' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
        localStorage.setItem('hbd_device_id', d);
      }
      return d;
    } catch (_) { return null; }
  })();

  var getToken = function () {
    try { return localStorage.getItem(TOKEN_KEY); } catch (_) { return null; }
  };

  // ---- local printing -----------------------------------------------------
  // Same contract as preload's print relay: host returns printJob.html in the
  // invoke reply → it prints HERE (the till/tablet that asked), not on the
  // host. Browser print dialog — Android share-sheet or the tablet's printer.
  function printHtml(html) {
    try {
      var f = document.createElement('iframe');
      f.style.position = 'fixed'; f.style.right = '0'; f.style.bottom = '0';
      f.style.width = '0'; f.style.height = '0'; f.style.border = '0';
      document.body.appendChild(f);
      var doc = f.contentWindow.document;
      doc.open(); doc.write(html); doc.close();
      f.contentWindow.onload = function () {
        try { f.contentWindow.focus(); f.contentWindow.print(); } catch (_) {}
        setTimeout(function () { try { f.remove(); } catch (_) {} }, 1500);
      };
    } catch (_) {}
  }

  // ---- browser file download ----------------------------------------------
  // fileOut replies (remote PDF/xlsx/csv exports) land as a base64 blob —
  // anchor-download it so the tablet's Downloads gets the file the host
  // would have written to its own disk.
  function downloadFile(fo) {
    try {
      var bin = atob(fo.b64);
      var bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      var blob = new Blob([bytes], { type: fo.mime || 'application/octet-stream' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = fo.fileName || 'export';
      document.body.appendChild(a);
      a.click();
      setTimeout(function () { a.remove(); URL.revokeObjectURL(url); }, 1500);
    } catch (_) {}
  }

  // ---- remote output modes --------------------------------------------------
  // Channels that can answer a LAN call with bytes instead of host-side
  // Electron UI. 'html' → the rendered doc comes back {printable:true,html}
  // and prints via the iframe path; 'data' → {fileOut:b64} downloads.
  var LAN_OUT_MODES = {
    'docs:pdf': 'data', 'docs:saveCsv': 'data', 'docs:saveXlsx': 'data',
    'billing:billToPDF': 'data', 'billing:khataStatementToPDF': 'data',
    'dailyRegister:exportPDF': 'data', 'dailyRegister:exportXlsx': 'data', 'dailyRegister:exportCsv': 'data',
    'excise:exportDailyPDF': 'data', 'excise:exportMonthlyPDF': 'data', 'excise:exportLitrePDF': 'data',
    'excise:exportChataiPDF': 'data', 'excise:exportFLR4PDF': 'data', 'excise:hpExportPdf': 'data',
    'excise:exportScmSales': 'data',
    'docs:print': 'html', 'docs:printThermal': 'html', 'docs:printThermalDirect': 'html',
    'billing:testPrint': 'html', 'billing:previewReceipt': 'html',
    'excise:print': 'html', 'excise:hpPrint': 'html', 'dailyRegister:print': 'html',
  };

  // ---- transport ----------------------------------------------------------
  function remoteInvoke(channel, args) {
    var token = getToken();
    var headers = { 'Content-Type': 'application/json', 'X-Client-Name': 'tablet' };
    if (token) headers.Authorization = 'Bearer ' + token;
    if (DEVICE_ID) headers['X-Device-Id'] = DEVICE_ID;
    var mode = LAN_OUT_MODES[channel];
    if (mode) args = (args || []).concat([{ __hbdOutput: mode }]);
    return fetch('/api/invoke', {
      method: 'POST', headers: headers,
      body: JSON.stringify({ channel: channel, args: args || [] }),
    }).then(function (res) {
      if (res.status === 401) { try { localStorage.removeItem(TOKEN_KEY); } catch (_) {} }
      return res.json().catch(function () { return { success: false, error: 'Bad reply from host' }; });
    }).then(function (data) {
      // Token capture — same as preload's captureToken (any reply that mints
      // one: auth:login / loginWithPin). The SSE URL bakes the token in, so
      // rebuild the stream whenever it rotates.
      if (data && data.token) {
        try { localStorage.setItem(TOKEN_KEY, data.token); } catch (_) {}
        rebuildEs();
      }
      // A revoked device can do nothing — bounce to reload so the login
      // screen is what the operator sees next.
      if (data && data.code === 'DEVICE_REVOKED') {
        try { localStorage.removeItem(TOKEN_KEY); } catch (_) {}
        rebuildEs();
        setTimeout(function () { location.reload(); }, 1200);
      }
      // Remote output modes — fileOut → browser download; printable folds
      // into the printJob relay so reports print on THIS device.
      if (data && data.fileOut && data.fileOut.b64) {
        downloadFile(data.fileOut);
        data.savedTo = data.fileOut.fileName || null;
        data.path = data.savedTo; // parity with the host's save-dialog result
        delete data.fileOut;
      }
      if (data && data.printable && data.html) {
        data.printJob = { html: data.html };
        delete data.printable;
      }
      // Print relay — identical to the desktop client's local-print path.
      // localPrint mirrors the preload field (fire-and-forget here — a
      // cancelled browser dialog can't be detected).
      if (data && data.printJob && data.printJob.html) {
        printHtml(data.printJob.html);
        data.localPrint = { success: true };
      }
      return data;
    }).catch(function () {
      return { success: false, code: 'HOST_UNREACHABLE', error: 'Cannot reach the host PC' };
    });
  }

  // ---- machine-local stubs -------------------------------------------------
  // Honest answers for lan:false calls the renderer makes at boot or in
  // machine-admin corners the tablet shouldn't touch. Anything not listed
  // falls through to the host and gets policy-denied — the UI already
  // handles {success:false}.
  var STUBS = {
    // license:getStatus / getMachineId / auth:isSetupComplete are PUBLIC
    // channels — they hit the real host handlers (the tablet must see the
    // host's true license/setup state, not a fake pass). lan:discoverPeers,
    // db:health, cycle:status, cloud:getStatus, settings:hasTxnPin and
    // settings:verifyPin are lan:true — the stubs that masked them are gone
    // so PIN gates and status chips work like on a client PC.
    'license:activate': function () { return Promise.resolve({ success: false, error: 'License lives on the host PC' }); },
    // This tablet IS a client — lets the Multi-PC card render honestly.
    'lan:getModeConfig': function () {
      return Promise.resolve({ success: true, mode: 'client', host: location.origin, hostname: 'host' });
    },
    'lan:setMode': function () { return Promise.resolve({ success: false, error: 'Mode is set on the host PC' }); },
    // Value-shaped in the preload contract (not invokes) — callers read them
    // synchronously, so return the constants a browser client is.
    'lan:queueCount': function () { return 0; },
    'lan:isDualHost': function () { return false; },
    'lan:isClient': true,
    // LanBanner polls this — probe the real handshake so the offline strip
    // stays truthful on the tablet too.
    'lan:ping': function () {
      return fetch('/api/hello').then(function (r) { return { ok: r.ok }; })
        .catch(function () { return { ok: false }; });
    },
    // Client-machine print config has no browser analogue; printJob.html
    // replies print via the iframe path above regardless.
    'client:getPrinters': function () { return Promise.resolve([]); },
    'client:getPrinter': function () { return Promise.resolve({ success: true, printer: '' }); },
    'client:setPrinter': function () { return Promise.resolve({ success: true }); },
    'client:printHtml': function (job) {
      if (job && job.html) printHtml(job.html);
      return Promise.resolve({ success: !!(job && job.html) });
    },
    'app:openExternal': function () { return Promise.resolve({ success: false }); },
    'auth:logout': function () {
      return remoteInvoke('auth:logout', []).then(function (r) {
        try { localStorage.removeItem(TOKEN_KEY); } catch (_) {}
        rebuildEs();
        return r;
      });
    },
  };

  // ---- SSE ------------------------------------------------------------------
  // One EventSource for the whole page; onChangedRemote equivalent. Names
  // follow the preload mapping: api.<group>.onChanged → '<group>-changed'.
  var es = null;
  var esListeners = []; // [{name, handler}] — re-attached after a rebuild
  function kebab(s) { return s.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase(); }
  var EXPLICIT_EVENTS = {
    'settings:onLedgerChanged': 'ledger-changed',
    'cloud:onStatus': 'cloud:status',
  };
  function eventName(group, method) {
    var key = group + ':' + method;
    if (EXPLICIT_EVENTS[key]) return EXPLICIT_EVENTS[key];
    // on<X> → '<group>-<x>' — covers onChanged, onDue, onQueue-drained style
    // names uniformly (waiterTasks.onChanged → waiter-tasks-changed).
    var x = method.slice(2);
    return kebab(group) + '-' + kebab(x);
  }
  function ensureEs() {
    if (es) return;
    var token = getToken();
    if (!token) return;
    es = new EventSource('/api/events?token=' + encodeURIComponent(token));
  }
  // The token is baked into the EventSource URL — on login/re-login or a 401
  // it rotates, and the old stream would 401-loop forever with nothing
  // arriving. Rebuild it and re-attach every subscriber.
  function rebuildEs() {
    try { if (es) es.close(); } catch (_) {}
    es = null;
    if (!esListeners.length) return;
    ensureEs();
    if (es) {
      for (var i = 0; i < esListeners.length; i++) {
        es.addEventListener(esListeners[i].name, esListeners[i].handler);
      }
    }
  }
  function subscribe(name, cb) {
    ensureEs();
    var handler = function (e) {
      try { cb(e && e.data ? JSON.parse(e.data) : {}); } catch (_) { cb({}); }
    };
    var entry = { name: name, handler: handler };
    esListeners.push(entry);
    if (es) es.addEventListener(name, handler);
    else {
      var t = setInterval(function () {
        if (es) { es.addEventListener(name, handler); clearInterval(t); }
      }, 2000);
      setTimeout(function () { clearInterval(t); }, 30000);
    }
    return function () {
      var i = esListeners.indexOf(entry);
      if (i >= 0) esListeners.splice(i, 1);
      if (es) es.removeEventListener(name, handler);
    };
  }

  // ---- channel-name edge cases ---------------------------------------------
  // group → channel prefix when it differs from the api group name.
  var GROUP_PREFIX = { importData: 'import' };
  // Exact 'group:method' → 'real:channel' where the names diverge.
  var EXPLICIT = {
    'settings:exportDatabase': 'backup:exportToFolder',
    'settings:importDatabase': 'backup:restore',
  };

  function makeGroup(group) {
    return new Proxy({}, {
      get: function (_, prop) {
        var method = String(prop);
        var key = group + ':' + method;
        if (STUBS[key]) return STUBS[key];
        // onXxx = event subscriber → SSE, returns an unsubscribe function.
        if (method.length > 2 && method.slice(0, 2) === 'on' && /[A-Z]/.test(method[2])) {
          return function (cb) { return subscribe(eventName(group, method), cb); };
        }
        var channel = EXPLICIT[key] || ((GROUP_PREFIX[group] || group) + ':' + method);
        return function () { return remoteInvoke(channel, Array.prototype.slice.call(arguments)); };
      },
    });
  }

  var groups = {};
  window.api = new Proxy({}, {
    get: function (_, prop) {
      var p = String(prop);
      // Capability flag — Sidebar/Settings hide machine-admin pieces on it.
      if (p === 'isBrowserClient') return true;
      if (p === 'platform' || p === 'os') return 'browser';
      // Top-level lifecycle listeners (onWindowResumed, onShowAboutDialog…)
      // have no browser analogue → no-op unsubscribe.
      if (p.length > 2 && p.slice(0, 2) === 'on' && /[A-Z]/.test(p[2])) {
        return function () { return function () {}; };
      }
      if (!groups[p]) groups[p] = makeGroup(p);
      return groups[p];
    },
  });

  // Installable-PWA hook — SW lives beside the bundle at /app/app-sw.js.
  // Required by Chrome/Android before it offers "Install app"; harmless
  // where unsupported (iOS installs via share sheet regardless).
  if ('serviceWorker' in navigator) {
    try { navigator.serviceWorker.register('/app/app-sw.js'); } catch (_) {}
  }
})();
