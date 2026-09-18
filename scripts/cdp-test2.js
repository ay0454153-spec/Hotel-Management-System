(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const getTabs = () => [...document.querySelectorAll('button.rounded-full')].filter(b => b.innerText.trim());
  const nameOf = b => b.innerText.replace(/\s*\(\d+\)\s*$/, '').replace(/^[^\p{L}]+/u, '').trim();
  const CLIENT = ['SPECIAL NON VEG','NON VEG STARTER','NON VEG RICE','EGG RICE','NON VEG BIRYANI','STARTER NON VEG CHINESE','NON VEG NOODLE','VEG SPECIAL BHAJI','VEG SPECIAL TAWA','STARTER CHINESE','VEG TANDURI','VEG NOODLES','VEG STARTER','VEG BHAJI'];
  const out = {};
  for (const name of CLIENT) {
    const tab = getTabs().find(b => nameOf(b) === name);
    if (!tab) { out[name] = 'TAB NOT FOUND'; continue; }
    tab.click();
    await sleep(650);
    const cards = [...document.querySelectorAll('.menu-grid-fade > div')];
    const items = cards.map(c => {
      const nm = (c.querySelector('.text-sm.font-bold') || {}).innerText || 'NO_NAME';
      const priceEl = c.querySelector('.text-amber-600');
      return { name: nm.trim(), price: priceEl ? priceEl.innerText.trim() : 'NO_PRICE' };
    });
    const noPrice = items.filter(i => i.price === 'NO_PRICE').length;
    const zeroPrice = items.filter(i => /₹\s*0(\.0+)?\b/.test(i.price)).length;
    out[name] = { rendered: items.length, noPrice, zeroPrice, sample: items.slice(0, 3) };
  }
  return out;
})()
