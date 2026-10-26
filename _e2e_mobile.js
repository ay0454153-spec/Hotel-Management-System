// Live e2e of the waiter PWA against the real LAN host (Deepali DB).
// Full send on ONE free table, then cancel — proves the whole chain.
const { chromium } = require('playwright');
const fs = require('fs');

const HOST = 'http://localhost:4077';
const OUT = 'tests/artifacts/mobile-e2e';
const errors = [];
const shots = [];

async function shot(page, name) {
  fs.mkdirSync(OUT, { recursive: true });
  const p = `${OUT}/${name}.png`;
  try { await page.screenshot({ path: p, fullPage: true, timeout: 8000 }); shots.push(p); }
  catch (e) { console.log('   shot ' + name + ' skipped: ' + e.message.slice(0, 60)); }
}
const wait = (ms) => new Promise(r => setTimeout(r, ms));

(async () => {
  let browser;
  for (const channel of ['msedge', 'chrome', undefined]) {
    try { browser = await chromium.launch({ headless: true, channel }); console.log('BROWSER:', channel || 'bundled'); break; }
    catch (e) { console.log('launch fail', channel, e.message.slice(0, 80)); }
  }
  if (!browser) { console.log('NO BROWSER AVAILABLE'); process.exit(1); }
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.on('console', m => { if (m.type() === 'error') errors.push('[console] ' + m.text().slice(0, 200)); });
  page.on('pageerror', e => errors.push('[pageerror] ' + String(e.stack || e).slice(0, 400)));
  page.on('dialog', d => d.accept());

  const step = async (name, fn) => { try { await fn(); console.log('PASS ' + name); } catch (e) { console.log('FAIL ' + name + ' :: ' + e.message.slice(0, 200)); await shot(page, 'FAIL-' + name); } };

  await step('load', async () => {
    page.goto(HOST + '/m/').catch(() => {}); // host never signals lifecycle; page still loads
    // Cold first paint (fresh SW install) can take a while — poll instead of
    // one long selector wait so a slow mount still counts as PASS.
    let mounted = false;
    for (let i = 0; i < 12 && !mounted; i++) {
      mounted = await page.evaluate(() => !!(document.querySelector('#app') || {}).children?.length).catch(() => false);
      if (!mounted) await wait(4000);
    }
    if (!mounted) throw new Error('#app never mounted');
    await wait(800);
    await shot(page, '01-load');
  });

  await step('connect-or-login', async () => {
    if (await page.$('#host-in')) {
      await page.fill('#host-in', HOST);
      await page.click('text=Connect');
      await page.waitForSelector('button:has-text("aa")', { timeout: 8000 });
    }
    await shot(page, '02-login');
  });

  await step('pin-login', async () => {
    await page.click('button:has-text("aa")');
    await page.waitForSelector('#pinpad', { timeout: 5000 });
    for (const d of ['1', '1', '2', '2']) { await page.click(`#pinpad button:text-is("${d}")`); await wait(80); }
    await page.waitForSelector('.tgrid .tile', { timeout: 8000 });
    await shot(page, '03-tables');
  });

  await step('scope-probe', async () => {
    const p = await page.evaluate(() => ({
      winNav: typeof window.nav,
      docNav: typeof document.nav,
      bareNav: (() => { try { return typeof nav; } catch (e) { return 'ERR ' + e.message; } })(),
      navEl: !!document.getElementById('nav'),
      namedNav: !!document.querySelector('[name="nav"], nav'),
      navIsEl: window.nav instanceof Element,
    }));
    console.log('   scope: ' + JSON.stringify(p));
    if (p.bareNav !== 'function') throw new Error('nav binding broken: ' + JSON.stringify(p));
  });

  await step('tables-render', async () => {
    const tiles = await page.$$('.tgrid .tile');
    const floors = await page.$$eval('.chiprow .chip', els => els.map(e => e.textContent.trim()));
    const seg = await page.$$eval('.seg .seg-btn', els => els.map(e => e.textContent.trim()));
    console.log('   tiles=' + tiles.length + ' floors=' + JSON.stringify(floors) + ' seg=' + JSON.stringify(seg));
    if (tiles.length < 5) throw new Error('only ' + tiles.length + ' tiles');
    if (!seg.length) throw new Error('filter segment missing');
  });

  let picked = null;
  await step('open-free-table', async () => {
    let t = await page.$('.tile.s-available');
    if (!t) {
      // Default floor may be fully occupied — walk floor chips by index
      // (paintTables rebuilds .page on each click, so handles go stale).
      const chipCount = (await page.$$('.chiprow .chip')).length;
      for (let i = 0; i < chipCount && !t; i++) {
        const chip = (await page.$$('.chiprow .chip'))[i];
        await chip.click(); await wait(400);
        t = await page.$('.tile.s-available');
      }
    }
    if (!t) throw new Error('no available tile on any floor');
    picked = await page.$eval('.tile.s-available .tile-code', e => e.textContent);
    await page.click('.tile.s-available');
    await wait(700);
    const newBtn = await page.$('button:has-text("+ New order")');
    if (newBtn) { await newBtn.click(); await wait(700); }
    await shot(page, '04-order-' + picked);
    console.log('   table=' + picked);
  });

  await step('open-menu', async () => {
    await page.click('button:has-text("Items")');
    await page.waitForSelector('.mrow', { timeout: 8000 });
    const n = (await page.$$('.mrow')).length;
    const cats = await page.$$eval('#menu-cats .chip', els => els.length);
    console.log('   menu rows=' + n + ' cats=' + cats);
    if (n < 30) throw new Error('only ' + n + ' menu rows rendered');
    await shot(page, '05-menu');
  });

  await step('search', async () => {
    await page.fill('#menu-q', 'chicken');
    await wait(300);
    const n = (await page.$$('.mrow')).length;
    console.log('   search "chicken" -> ' + n + ' rows');
    if (n === 0) throw new Error('search returned 0');
    await page.fill('#menu-q', '');
    await wait(300);
  });

  const pickAdd = async (sel) => {
    const el = await page.$(sel);
    if (!el) throw new Error('no row for ' + sel);
    await el.click();
    await wait(400);
    // Variation sheet (peg/size siblings) → pick the first size row.
    const sheet = await page.$('.sheet .btn.ghost.block');
    if (sheet) { await sheet.click(); await wait(300); }
  };

  await step('add-food', async () => {
    await pickAdd('.mrow:not(:has(.tagx-bar)) .addbtn');
  });

  await step('add-liquor', async () => {
    await pickAdd('.mrow:has(.tagx-bar) .addbtn');
    await shot(page, '06-drafted');
  });

  await step('review-and-send', async () => {
    await page.click('#menu-review .btn.primary'); // "Review N items · ₹X"
    await wait(700);
    await shot(page, '07-review');
    await page.click('button:has-text("Send")');     // review actionbar → sendDraft
    await page.waitForSelector('.sent-hero', { timeout: 15000 }); // send-result sheet
    await shot(page, '08-sent');
    const ok = await page.$eval('.sent-hero h3', e => e.textContent);
    console.log('   send result=' + ok);
    await page.click('.sheet .btn.primary.block');   // Done
    await wait(800);
    const tickets = await page.$$eval('.ticketrow', els => els.map(e => e.textContent.trim()).slice(0, 6)).catch(() => []);
    console.log('   ticketrows=' + JSON.stringify(tickets));
  });

  await step('cancel-order', async () => {
    const more = await page.$('button[title="Table actions"]');
    if (!more) throw new Error('no ⋯ actions button');
    await more.click();
    await page.waitForSelector('.sheet .arow:has-text("Cancel order")', { timeout: 10000 });
    await page.click('.sheet .arow:has-text("Cancel order")');
    await page.waitForSelector('.sheet .btn.danger.block', { timeout: 10000 });
    await page.click('.sheet .btn.danger.block');   // confirmSheet → Cancel order
    await wait(1500);
    await shot(page, '09-cancelled');
  });

  await step('bills-khata', async () => {
    await page.goto(HOST + '/m/#bills', { waitUntil: 'networkidle' });
    await wait(1200);
    await shot(page, '10-bills');
    const txt = await page.textContent('body');
    console.log('   bills page has "Recent bills": ' + txt.includes('Recent bills'));
  });

  console.log('\nCONSOLE/PAGE ERRORS (' + errors.length + '):');
  errors.slice(0, 15).forEach(e => console.log('  ' + e));
  console.log('SHOTS: ' + OUT);
  await browser.close();
})();
