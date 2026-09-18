// scripts/cdp-eval.js — evaluate a JS expression in the running Electron page via CDP.
// Usage: node scripts/cdp-eval.js "<expression>"   OR   node scripts/cdp-eval.js --file <path>
// Prints the JSON result. Uses Node's built-in WebSocket + fetch (no deps).
const fs = require('fs');

async function getTarget() {
  const res = await fetch('http://localhost:9222/json');
  const targets = await res.json();
  const page = targets.find(t => t.type === 'page' && t.url.includes('localhost:5173'));
  if (!page) throw new Error('POS page target not found. Targets: ' + targets.map(t => t.url).join(', '));
  return page.webSocketDebuggerUrl;
}

async function main() {
  let expr;
  if (process.argv[2] === '--file') expr = fs.readFileSync(process.argv[3], 'utf8');
  else expr = process.argv.slice(2).join(' ');
  if (!expr) { console.error('no expression'); process.exit(1); }

  const wsUrl = await getTarget();
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  const send = (method, params) => new Promise((res, rej) => {
    const i = ++id; pending.set(i, { res, rej });
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); }
  };
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) {
    console.log('EXCEPTION: ' + JSON.stringify(r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text));
  } else {
    console.log(JSON.stringify(r.result && r.result.value !== undefined ? r.result.value : r.result, null, 0));
  }
  ws.close();
  process.exit(0);
}
main().catch(e => { console.error('ERR: ' + e.message); process.exit(1); });
