// scripts/menu-reconcile-shared.js — shared normalization/matching/validation
// used by the menu price audit, identity reconciliation, and menu import.
// Pure functions; no DB or Electron deps.

// ---- base normalization (comparison only; originals preserved) ----
const norm = (s) => String(s == null ? '' : s).trim().toLowerCase().replace(/\s+/g, ' ');
const squash = (s) => norm(s).replace(/[^a-z0-9]/g, '');

// ---- price validation ----
// numeric, finite, >0, max 2 decimal places. Returns {ok, value, reason}.
function validatePrice(raw) {
  if (raw == null || String(raw).trim() === '') return { ok: false, reason: 'blank' };
  const n = Number(raw);
  if (!Number.isFinite(n)) return { ok: false, reason: 'not a number' };
  if (n <= 0) return { ok: false, reason: 'non-positive' };
  if (Math.round(n * 100) !== n * 100) return { ok: false, reason: 'more than 2 decimals' };
  return { ok: true, value: n };
}

// ---- deterministic abbreviation / spelling alias map ----
// FIXED token substitution (documented, auditable) — NOT probabilistic fuzzy.
// Portion tokens (half/full/qtr) are intentionally NOT aliased so that
// "Chicken Biryani" never equals "Chicken Biryani Full".
const ALIAS = {
  chi: 'chicken', chicken: 'chicken',
  gav: 'gavran', gavran: 'gavran', kombda: 'chicken',
  veg: 'veg',
  matar: 'mutter', mutter: 'mutter', matter: 'mutter',
  soyabin: 'soyabean', soya: 'soyabean',
  baingan: 'baigan', baigon: 'baigan', baigan: 'baigan', brinjal: 'baigan',
  nagali: 'nagli', nagli: 'nagli', nachni: 'nagli',
  allu: 'aloo', aloo: 'aloo', alu: 'aloo', potato: 'aloo',
  chilly: 'chilli', chilli: 'chilli', chili: 'chilli',
  cofee: 'coffee', coffee: 'coffee',
  simla: 'shimla', shimla: 'shimla', capsicum: 'shimla',
  omlet: 'omelette', omelette: 'omelette', omelet: 'omelette',
  burge: 'burger', burger: 'burger',
  manchaun: 'manchow', manchow: 'manchow',
  haidrabadi: 'hyderabadi', hyderabadi: 'hyderabadi',
  shezwan: 'schezwan', schezwan: 'schezwan', schezuan: 'schezwan', sezwan: 'schezwan',
  tripal: 'triple', triple: 'triple',
  pakoda: 'pakora', pakora: 'pakora',
  bhaji: 'bhaji', bhurgi: 'bhurji', bhurji: 'bhurji',
  bhunna: 'bhuna', bhuna: 'bhuna',
  papad: 'papad', papadum: 'papad',
  lollypop: 'lollipop', lollipop: 'lollipop', lolipop: 'lollipop',
  tanduri: 'tandoori', tandoori: 'tandoori',
  kabab: 'kebab', kebab: 'kebab',
  kari: 'curry', curry: 'curry',
  pithla: 'pithla', pithle: 'pithla',
  shengdana: 'peanut', peanut: 'peanut',
  chana: 'chana', channa: 'chana', chhole: 'chana', chole: 'chana',
  kanda: 'onion', onion: 'onion',
  chips: 'chips', fries: 'chips',
  bhendi: 'bhindi', bhindi: 'bhindi', okra: 'bhindi',
  palak: 'spinach', spinach: 'spinach',
  gobi: 'cauliflower', cauliflower: 'cauliflower',
  khumb: 'mushroom', mushroom: 'mushroom',
  kaju: 'cashew', cashew: 'cashew',
  daal: 'dal', dal: 'dal',
  fried: 'fry', fry: 'fry',
  roasted: 'roast', roast: 'roast',
  boiled: 'boiled', boil: 'boiled',
  eggs: 'egg', egg: 'egg', anda: 'egg', andakari: 'egg curry',
  bombay: 'bombil', bombil: 'bombil',
  noodles: 'noodle', noodle: 'noodle',
  pulav: 'pulao', pulao: 'pulao',
  crispi: 'crispy', crispy: 'crispy',
  kadhai: 'kadai', kadai: 'kadai',
  lasuni: 'lasooni', lasooni: 'lasooni',
  vada: 'wada', wada: 'wada',
  pic: 'peas', peas: 'peas', moth: 'matki', matki: 'matki',
  tava: 'tawa', tawa: 'tawa',
  mixed: 'mix', mix: 'mix',
  steamed: 'steamed', steam: 'steamed',
  lehsun: 'garlic', garlic: 'garlic',
  sanghai: 'shanghai', shanghai: 'shanghai',
  singapuri: 'singapore', singapore: 'singapore',
  manchuria: 'manchurian', manchurian: 'manchurian',
};
function aliasToken(tok) {
  let t = tok;
  if (t.length > 3 && t.endsWith('s') && !t.endsWith('ss')) t = t.slice(0, -1);
  return ALIAS[t] || t;
}
// canonical comparison key: tokenize, alias each token, sort multiset.
// Deterministic — identical iff the two names are the same item under
// documented abbreviation/spelling/word-order variation.
function canon(s) {
  return norm(s)
    .replace(/[().,\/\-]/g, ' ')
    .split(' ')
    .filter(Boolean)
    .map(aliasToken)
    .sort()
    .join(' ');
}

// levenshtein on squashed forms — for REVIEW candidates only, never auto-match
function lev(a, b) {
  a = squash(a); b = squash(b);
  if (a === b) return 0;
  const m = a.length, n = b.length; if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[n];
}

module.exports = { norm, squash, validatePrice, ALIAS, aliasToken, canon, lev };
