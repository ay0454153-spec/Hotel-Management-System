/* public/guest/app.js — table-QR guest ordering shell.
 * URL: /g?table=<id>&t=<token>
 * Talks to POST /api/invoke on the same host (public guest:* channels —
 * no login; the table token in the URL IS the auth).
 */
(function () {
  'use strict';

  const qs = new URLSearchParams(location.search);
  const TABLE_ID = parseInt(qs.get('table')) || 0;
  const TOKEN = qs.get('t') || '';

  const state = {
    table: null,          // {id, number, floor}
    restaurant: '',
    enabled: true,
    menu: [],             // {id,name,price,category_name,route}
    cats: [],
    activeCat: null,
    cart: new Map(),      // menu_item_id → {item, qty}
    sent: false,
    sending: false,
    request: null,        // {id,status}
    cat: 'menu',          // menu | cart | status
  };

  // ------------------------------------------------------------ invoke
  async function invoke(channel, args) {
    const res = await fetch('/api/invoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ channel, args: Array.isArray(args) ? args : [args] }),
    });
    if (!res.ok) throw new Error('Host unreachable (' + res.status + ')');
    return res.json();
  }

  const $ = (id) => document.getElementById(id);
  const fmt = (n) => '₹' + (Math.round(n * 100) / 100).toLocaleString('en-IN');
  const cartCount = () => { let n = 0; state.cart.forEach(l => { n += l.qty; }); return n; };
  const cartTotal = () => { let t = 0; state.cart.forEach(l => { t += l.qty * l.item.price; }); return t; };

  // ------------------------------------------------------------ boot
  async function boot() {
    if (!TABLE_ID || !TOKEN) return fail('No table link', 'Scan the QR code on your table to order.');
    try {
      const info = await invoke('guest:tableInfo', [TABLE_ID, TOKEN]);
      if (!info?.success) return fail('Table link invalid', info?.error || 'Scan the QR on your table again.');
      state.table = info.table;
      state.restaurant = info.restaurant || 'Our Restaurant';
      state.enabled = !!info.enabled;

      const m = await invoke('guest:menu', []);
      state.menu = (m?.items || []);
      const seen = new Map();
      state.menu.forEach(i => { if (!seen.has(i.category_name)) seen.set(i.category_name, i.category_id); });
      state.cats = [...seen.keys()];
      state.activeCat = state.cats[0] || null;

      // If a request is already pending (re-opened QR after send), land on status.
      const st = await invoke('guest:status', [TABLE_ID, TOKEN]);
      if (st?.request && st.request.status === 'pending') {
        state.request = st.request;
        state.cat = 'status';
      }
      render();
    } catch (e) {
      fail('Cannot reach the host', 'Are you on the restaurant WiFi? ' + e.message);
    }
  }

  function fail(title, msg) {
    document.getElementById('app').innerHTML =
      `<div class="screen center">
         <div class="badgesad">!</div>
         <h2>${esc(title)}</h2>
         <p class="muted">${esc(msg)}</p>
       </div>`;
  }
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  // ------------------------------------------------------------ render
  function render() {
    const app = document.getElementById('app');
    if (state.cat === 'status') return renderStatus(app);
    if (state.cat === 'cart') return renderCart(app);
    return renderMenu(app);
  }

  function header() {
    return `<header class="hdr">
      <div>
        <div class="rname">${esc(state.restaurant)}</div>
        <div class="tno">Table <b>${esc(state.table.number)}</b>${state.table.floor ? ' · ' + esc(state.table.floor) : ''}</div>
      </div>
      <button class="tab-btn" id="btn-status-tab" title="Order status">📋</button>
    </header>`;
  }

  function renderMenu(app) {
    const items = state.menu.filter(i => !state.activeCat || i.category_name === state.activeCat);
    app.innerHTML = `
      ${header()}
      ${!state.enabled ? '<div class="banner">Ordering is paused — please call your waiter.</div>' : ''}
      <nav class="cats">
        ${state.cats.map(c => `<button class="cat ${c === state.activeCat ? 'on' : ''}" data-cat="${esc(c)}">${esc(c)}</button>`).join('')}
      </nav>
      <main class="grid">
        ${items.map(i => itemCard(i)).join('') || '<div class="muted pad">Nothing available right now.</div>'}
      </main>
      ${cartBar()}`;
    app.querySelectorAll('.cat').forEach(b => b.addEventListener('click', () => {
      state.activeCat = b.dataset.cat; render();
    }));
    app.querySelectorAll('[data-add]').forEach(b => b.addEventListener('click', () => bump(b.dataset.add, +1)));
    app.querySelectorAll('[data-sub]').forEach(b => b.addEventListener('click', () => bump(b.dataset.sub, -1)));
    const cartBtn = $('btn-cart');
    if (cartBtn) cartBtn.addEventListener('click', () => { state.cat = 'cart'; render(); });
    $('btn-status-tab').addEventListener('click', () => { state.cat = 'status'; render(); });
  }

  function itemCard(i) {
    const line = state.cart.get(i.id);
    const qty = line ? line.qty : 0;
    return `<div class="card">
      <div class="cardname">${esc(i.name)}</div>
      <div class="cardrow">
        <span class="price">${fmt(i.price)}</span>
        ${qty === 0
          ? `<button class="add" data-add="${i.id}">＋ Add</button>`
          : `<div class="stepper">
               <button data-sub="${i.id}">−</button><b>${qty}</b><button data-add="${i.id}">＋</button>
             </div>`}
      </div>
    </div>`;
  }

  function cartBar() {
    const n = cartCount();
    if (!n) return '';
    return `<button class="cartbar" id="btn-cart">
      <span>${n} item${n > 1 ? 's' : ''}</span>
      <span class="carttotal">${fmt(cartTotal())}</span>
      <span class="cartgo">Review →</span>
    </button>`;
  }

  function renderCart(app) {
    const lines = [...state.cart.values()];
    app.innerHTML = `
      ${header()}
      <main class="cartlist">
        ${lines.map(l => `
          <div class="cline">
            <div class="cname">${esc(l.item.name)}<div class="cprice">${fmt(l.item.price)}</div></div>
            <div class="stepper">
              <button data-sub="${l.item.id}">−</button><b>${l.qty}</b><button data-add="${l.item.id}">＋</button>
            </div>
            <div class="ctot">${fmt(l.qty * l.item.price)}</div>
          </div>`).join('') || '<div class="muted pad">Cart is empty.</div>'}
        <textarea id="notes" class="notes" placeholder="Anything to tell the kitchen? (spicy, no onion…)" rows="2"></textarea>
      </main>
      <div class="cartfoot">
        <div><div class="ftot-l">Total</div><div class="ftot">${fmt(cartTotal())}</div></div>
        <button class="send" id="btn-send" ${state.sending || !lines.length || !state.enabled ? 'disabled' : ''}>
          ${state.sending ? 'Sending…' : 'Send to kitchen'}
        </button>
      </div>`;
    app.querySelectorAll('[data-add]').forEach(b => b.addEventListener('click', () => bump(b.dataset.add, +1)));
    app.querySelectorAll('[data-sub]').forEach(b => b.addEventListener('click', () => bump(b.dataset.sub, -1)));
    $('btn-status-tab').addEventListener('click', () => { state.cat = 'menu'; render(); });
    const send = $('btn-send');
    if (send) send.addEventListener('click', sendOrder);
    if (!lines.length) setTimeout(() => { state.cat = 'menu'; render(); }, 60);
  }

  function renderStatus(app) {
    const r = state.request;
    const map = {
      pending: { icon: '⏳', title: 'Order sent!', sub: 'Waiting for the staff to confirm — usually under a minute.' },
      accepted: { icon: '✅', title: 'Confirmed', sub: 'Your order is with the kitchen/bar. Enjoy!' },
      rejected: { icon: '🙁', title: 'Not accepted', sub: 'The staff could not confirm this order — please call your waiter.' },
    };
    const v = r ? (map[r.status] || map.pending) : { icon: '🧾', title: 'No order yet', sub: 'Pick items from the menu — we\'ll send them to the staff.' };
    app.innerHTML = `
      ${header()}
      <div class="screen center statusview">
        <div class="big">${v.icon}</div>
        <h2>${v.title}</h2>
        <p class="muted">${v.sub}</p>
        ${r?.status === 'rejected' ? '<button class="send wide" id="btn-again">Order again</button>' : ''}
      </div>
      <footer class="statusfoot"><button class="ghost" id="btn-menu">← Back to menu</button></footer>`;
    $('btn-menu').addEventListener('click', () => { state.cat = 'menu'; render(); });
    $('btn-status-tab').addEventListener('click', () => { state.cat = 'menu'; render(); });
    const again = $('btn-again');
    if (again) again.addEventListener('click', () => { state.request = null; state.cat = 'menu'; render(); });
  }

  // ------------------------------------------------------------ actions
  function bump(id, d) {
    id = parseInt(id);
    const item = state.menu.find(m => m.id === id);
    if (!item) return;
    const cur = state.cart.get(id);
    const qty = (cur ? cur.qty : 0) + d;
    if (qty <= 0) state.cart.delete(id);
    else state.cart.set(id, { item, qty: Math.min(50, qty) });
    if (navigator.vibrate) navigator.vibrate(8);
    render();
  }

  async function sendOrder() {
    if (state.sending || !cartCount()) return;
    state.sending = true;
    render();
    try {
      const items = [...state.cart.values()].map(l => ({ menu_item_id: l.item.id, qty: l.qty }));
      const notes = ($('notes')?.value || '').trim();
      const r = await invoke('guest:order', [{ table_id: TABLE_ID, token: TOKEN, items, notes }]);
      if (!r?.success) {
        alert(r?.error || 'Could not send the order');
        state.sending = false;
        render();
        return;
      }
      state.cart.clear();
      state.sent = true;
      state.request = { id: r.id, status: 'pending' };
      state.cat = 'status';
      render();
      pollStatus();
    } catch (e) {
      alert('Send failed — ' + e.message);
      state.sending = false;
      render();
    }
  }

  // Poll until staff decides. 5s cadence is plenty — a waiter taps confirm
  // in seconds and SSE doesn't reach unauthenticated pages.
  async function pollStatus() {
    for (;;) {
      await new Promise(r => setTimeout(r, 5000));
      try {
        const r = await invoke('guest:status', [TABLE_ID, TOKEN]);
        if (r?.request && r.request.id === state.request?.id) {
          if (r.request.status !== state.request.status) {
            state.request = r.request;
            if (state.cat === 'status') render();
            if (r.request.status !== 'pending') return; // decided — stop polling
          }
        }
      } catch (_) { /* keep polling — transient drops */ }
    }
  }

  boot();
})();
