const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const page = await browser.newPage();
  page.on('pageerror', e => console.log('PAGEERROR:', (e.stack || String(e)).split('\n').slice(0, 5).join(' | ')));
  // This host never signals a lifecycle event Playwright recognises —
  // navigate without awaiting; the document still loads and runs.
  page.goto('http://127.0.0.1:4077/m/').catch(() => {});
  try { await page.waitForSelector('#app > *', { timeout: 20000 }); } catch (_) { console.log('no #app content'); }
  await page.waitForTimeout(1500);
  const probe = await page.evaluate(() => ({
    nav: typeof window.nav,
    render: typeof window.render,
    renderMenu: typeof window.renderMenu,
    route: typeof window.route,
    state_online: (window.state || {}).online,
  }));
  console.log('GLOBALS:', JSON.stringify(probe));
  const t1 = await page.evaluate(() => { try { window.render(); return 'render ok'; } catch (e) { return 'render: ' + e.message; } });
  console.log('render() ->', t1);
  await browser.close();
})();
