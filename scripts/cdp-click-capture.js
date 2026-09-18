// Capture exceptions while: reload -> select table -> click first item.
async function getTarget() {
  const res = await fetch('http://localhost:9222/json');
  const t = await res.json();
  const page = t.find(x => x.type === 'page' && x.url.includes('localhost:5173'));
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
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails;
      logs.push('EXC: ' + (d.exception && d.exception.description || d.text).split('\n').slice(0, 3).join(' | '));
    }
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      logs.push('err: ' + m.params.args.map(a => a.value !== undefined ? String(a.value) : (a.description || '')).join(' ').split('\n')[0].slice(0, 300));
    }
  };
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  await send('Runtime.enable', {});
  const ev = (expr) => send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });

  // select an available table
  await ev(`(()=>{const els=[...document.querySelectorAll('div,button')].filter(e=>/available/i.test(e.innerText)&&/seats/i.test(e.innerText)&&e.innerText.length<60);const t=els[els.length-1];if(t)t.click();return 'sel';})()`);
  await new Promise(r => setTimeout(r, 1200));
  // click first item card
  await ev(`(()=>{const c=document.querySelector('.menu-grid-fade > div');if(c)c.click();return 'clicked';})()`);
  await new Promise(r => setTimeout(r, 1500));
  const state = await ev(`(()=>({err:document.body.innerText.includes('Something went wrong')}))()`);
  console.log('STATE: ' + JSON.stringify(state.result && state.result.value));
  console.log('LOGS:\n' + (logs.slice(0, 15).join('\n---\n') || 'none'));
  ws.close(); process.exit(0);
})().catch(e => { console.error('ERR ' + e.message); process.exit(1); });
