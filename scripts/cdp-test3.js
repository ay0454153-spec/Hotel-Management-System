(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const getTabs = () => [...document.querySelectorAll('button.rounded-full')].filter(b => b.innerText.trim());
  const nameOf = b => b.innerText.replace(/\s*\(\d+\)\s*$/, '').replace(/^[^\p{L}]+/u, '').trim();
  const CLIENT = ['SPECIAL NON VEG','NON VEG STARTER','NON VEG RICE','EGG RICE','NON VEG BIRYANI','STARTER NON VEG CHINESE','NON VEG NOODLE','VEG SPECIAL BHAJI','VEG SPECIAL TAWA','STARTER CHINESE','VEG TANDURI','VEG NOODLES','VEG STARTER','VEG BHAJI'];
  const clicked = [];
  for (const name of CLIENT) {
    const tab = getTabs().find(b => nameOf(b) === name);
    if (!tab) { clicked.push({ cat: name, err: 'NO TAB' }); continue; }
    tab.click(); await sleep(500);
    const card = document.querySelector('.menu-grid-fade > div');
    if (!card) { clicked.push({ cat: name, err: 'NO CARD' }); continue; }
    const nm = (card.querySelector('.text-sm.font-bold') || {}).innerText || '?';
    const pr = (card.querySelector('.text-amber-600') || {}).innerText || '?';
    card.click(); await sleep(280);
    clicked.push({ cat: name, item: nm.trim(), price: pr.trim() });
  }
  await sleep(400);
  const rows = [...document.querySelectorAll('div.flex.items-center.gap-2')].filter(d => /₹/.test(d.innerText));
  const cart = rows.map(r => r.innerText.replace(/\n/g, ' | '));
  return { clickedCount: clicked.length, clicked, cartRowCount: cart.length, cart };
})()
