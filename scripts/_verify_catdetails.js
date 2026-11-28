const initSqlJs = require('sql.js');
const fs = require('fs');
const p = process.env.APPDATA + '\\samindra\\clients\\hotel-deepali\\samindra.db';
initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(p));
  const q = (s, b) => { const st = db.prepare(s); st.bind(b||[]); const o=[]; while(st.step()) o.push(st.getAsObject()); st.free(); return o; };

  // --- replicate panel data ---
  const items = q(`SELECT oi.item_name, MIN(COALESCE(c.name,'Uncategorised')) category,
      SUM(oi.quantity) qty_sold, SUM(oi.quantity*oi.unit_price) revenue
    FROM order_items oi JOIN orders o ON oi.order_id=o.id
    LEFT JOIN bills b ON b.order_id=o.id AND COALESCE(b.is_voided,0)=0
    LEFT JOIN menu_items mi ON oi.menu_item_id=mi.id
    LEFT JOIN categories c ON mi.category_id=c.id
    WHERE o.status='paid' AND date(COALESCE(b.paid_at,b.billed_at,o.updated_at)) BETWEEN date('now','localtime','-1 day') AND date('now','localtime')
    GROUP BY oi.item_name ORDER BY revenue DESC LIMIT 2000`);
  const info = new Map();
  for (const m of q(`SELECT mi.name, mi.peg_size_ml, ii.bottle_size_ml, c.name cat
    FROM menu_items mi LEFT JOIN categories c ON c.id=mi.category_id LEFT JOIN inventory_items ii ON ii.id=mi.inventory_item_id`))
    info.set(m.name, { cat: m.cat||'Uncategorised', pegMl: m.peg_size_ml||null, btlMl: m.bottle_size_ml||null });

  // foldBrands replica (simplified — same keys)
  const strip=/\s*\(?\d+(?:\.\d+)?\s*ml\)?/gi, suf=/\s*\b(sealed?|pk|pack|parcel)\b/gi, bv=/\s*\b(mild|strong|magnum)\b/gi;
  const clean=s=>String(s||'').replace(strip,' ').replace(suf,' ').replace(bv,' ').replace(/\s+/g,' ').trim();
  const key=n=>clean(n).toLowerCase().replace(/\s+/g,'');
  const mlOf=r=>info.get(r.item_name)?.pegMl || (/(\d+)\s*ml/i.exec(r.item_name)?.[1]*1) || 1e18;
  const NOML=1e18;
  const cats={};
  for (const it of items){
    const c = cats[it.category] ||= {brands:{}, qty:0, amt:0};
    const k = key(it.item_name);
    const b = c.brands[k] ||= {label:'', sizes:new Map(), qty:0, rev:0};
    const ml = mlOf(it);
    const s = b.sizes.get(ml) || {ml, qty:0, rev:0, btlMl:info.get(it.item_name)?.btlMl};
    s.qty+=it.qty_sold; s.rev+=it.revenue; b.sizes.set(ml,s);
    b.qty+=it.qty_sold; b.rev+=it.revenue;
    const l=clean(it.item_name)||it.item_name; if(!b.label||l.length<b.label.length)b.label=l;
    c.qty+=it.qty_sold; c.amt+=it.revenue;
  }
  // dominant btlMl + totalMl + vol text
  for (const [cn,c] of Object.entries(cats)){
    c.totalMl=0;
    for (const b of Object.values(c.brands)){
      const cnt={}; for(const s of b.sizes.values()) if(s.btlMl&&s.ml!==NOML) cnt[s.btlMl]=(cnt[s.btlMl]||0)+s.qty;
      b.btlMl=+Object.entries(cnt).sort((a,b)=>b[1]-a[1])[0]?.[0]||null;
      b.totalMl=[...b.sizes.values()].reduce((x,s)=>s.ml===NOML?x:x+s.ml*s.qty,0);
      c.totalMl+=b.totalMl;
      const wl=b.btlMl?Math.floor(b.totalMl/b.btlMl+1e-9):0, rem=b.btlMl?Math.round(b.totalMl-wl*b.btlMl):0;
      b.vol = !b.totalMl?'—':!b.btlMl?`${Math.round(b.totalMl)}ml`:wl&&rem?`${wl} btl + ${rem}ml`:wl?`${wl} btl`:`${Math.round(b.totalMl)}ml`;
    }
  }
  // print + integrity checks
  let bad=0, gQ=0, gA=0;
  const catNames=Object.keys(cats).sort((a,b)=>cats[b].amt-cats[a].amt);
  for (const cn of catNames){
    const c=cats[cn];
    let cq=0,ca=0;
    const bl=Object.values(c.brands).sort((a,b)=>a.label.localeCompare(b.label));
    console.log(`\n== ${cn}  (${fmtN(c.totalMl)}) ==`);
    for(const b of bl){
      const sq=[...b.sizes.values()].reduce((x,s)=>x+s.qty,0), sr=[...b.sizes.values()].reduce((x,s)=>x+s.rev,0);
      if(Math.abs(sq-b.qty)>0.001||Math.abs(sr-b.rev)>0.01){bad++;console.log('  !! MISMATCH',b.label,sq,b.qty,sr,b.rev)}
      console.log(`  ${b.label}  q=${b.qty} vol=${b.vol} ₹${b.rev.toFixed(0)}`);
      for(const s of [...b.sizes.values()].sort((a,b)=>a.ml-b.ml))
        console.log(`      ${s.ml===NOML?'—':s.ml+'ml'} ×${s.qty}  @₹${(s.rev/s.qty).toFixed(0)}  ₹${s.rev.toFixed(0)}`);
      cq+=b.qty; ca+=b.rev;
    }
    if(Math.abs(cq-c.qty)>0.001){bad++;console.log('  !! CAT QTY MISMATCH',cn,cq,c.qty)}
    gQ+=c.qty; gA+=c.amt;
  }
  console.log(`\nGRAND: qty=${gQ} rev=₹${gA.toFixed(0)}  (raw: 500 / ₹81448)`);
  console.log('mismatches:', bad);
  function fmtN(ml){return ml>=1000?(ml/1000).toFixed(2)+' L':Math.round(ml)+'ml'}
  db.close();
});
