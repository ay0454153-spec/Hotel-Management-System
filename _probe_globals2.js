const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.on('pageerror', e => console.log('PAGEERROR:', (e.stack || String(e)).split('\n').slice(0, 5).join(' | ')));
  try { await page.goto('http://localhost:4077/m/', { waitUntil: 'networkidle', timeout: 15000 }); }
  catch (e) { console.log('goto lifecycle timeout (expected — page still loads)'); }
  await page.waitForTimeout(2000);
  const probe = await page.evaluate(() => ({
    nav: typeof window.nav,
    render: typeof window.render,
    renderMenu: typeof window.renderMenu,
    route: typeof window.route,
    hash: location.hash,
    appHtmlLen: document.getElementById('app').innerHTML.length,
  }));
  console.log('GLOBALS:', JSON.stringify(probe));
  const t1 = await page.evaluate(() => { try { window.render(); return 'render ok'; } catch (e) { return 'render: ' + e.message; } });
  console.log('render() ->', t1);
  const t2 = await page.evaluate(() => { try { window.nav('#tables'); return 'nav ok, hash=' + location.hash; } catch (e) { return 'nav: ' + e.message; } });
  console.log('nav() ->', t2);
  await browser.close();
})();
