// scripts/cdp-console.js — capture console errors + exceptions during a reload.
const fs = require('fs');
async function getTarget() {
  const res = await fetch('http://localhost:9222/json');
  const t = await res.json();
  const page = t.find(x => x.type === 'page' && x.url.includes('localhost:5173'));
  if (!page) throw new Error('no page');
  return page.webSocketDebuggerUrl;
}
(async () => {
  const ws = new WebSocket(await getTarget());
  let id = 0; const pending = new Map();
  const send = (m, p) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
  const logs = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); return; }
    if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) {
      logs.push(m.params.type + ': ' + m.params.args.map(a => a.value !== undefined ? a.value : (a.description || a.type)).join(' ').slice(0, 500));
    }
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails;
      logs.push('EXCEPTION: ' + (d.exception && d.exception.description || d.text) + ' @' + (d.url || '') + ':' + (d.lineNumber || ''));
    }
  };
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  await send('Runtime.enable', {});
  await send('Page.enable', {});
  await send('Page.reload', { ignoreCache: true });
  await new Promise(r => setTimeout(r, 8000));
  console.log(logs.slice(0, 40).join('\n---\n') || 'NO ERRORS CAPTURED');
  ws.close(); process.exit(0);
})().catch(e => { console.error('ERR ' + e.message); process.exit(1); });
