(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const input = [...document.querySelectorAll('input')].find(i => /search/i.test(i.placeholder || ''));
  if (!input) return 'NO SEARCH INPUT';
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  const doSearch = async (q) => {
    setter.call(input, q);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await sleep(600);
    const cards = [...document.querySelectorAll('.menu-grid-fade > div')];
    return cards.map(c => ({
      n: (c.querySelector('.text-sm.font-bold') || {}).innerText || '',
      p: (c.querySelector('.text-amber-600') || {}).innerText || ''
    }));
  };
  const out = {};
  out.full = await doSearch('Chicken Biryani');
  out.partial = await doSearch('biryani');
  out.upper = await doSearch('PANEER');
  out.nomatch = await doSearch('zzzzqqq');
  // clear
  setter.call(input, ''); input.dispatchEvent(new Event('input', { bubbles: true }));
  await sleep(400);
  return {
    fullCount: out.full.length, full: out.full.slice(0, 4),
    partialCount: out.partial.length, partial: out.partial.slice(0, 6),
    upperCount: out.upper.length, upper: out.upper.slice(0, 6),
    nomatchCount: out.nomatch.length
  };
})()
