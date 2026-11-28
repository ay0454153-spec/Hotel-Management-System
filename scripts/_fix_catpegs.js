const initSqlJs = require('sql.js');
const fs = require('fs');
const p = process.env.APPDATA + '\\samindra\\clients\\hotel-deepali\\samindra.db';
const bak = p + '.pre-catfix-' + new Date().toISOString().replace(/[:.]/g,'-') + '.bak';
fs.copyFileSync(p, bak); console.log('backup:', bak);
initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(p));
  const q = (s,b)=>{const st=db.prepare(s);st.bind(b||[]);const o=[];while(st.step())o.push(st.getAsObject());st.free();return o;};
  // King Steven 60ml → MML(39); OC 60ml → IMFL(38). Both category_id + denormalized category text.
  const fixes = [[865,39,'MML'],[914,38,'IMFL']];
  for (const [id,cid,cname] of fixes) {
    const before = q('SELECT id,name,category_id,category FROM menu_items WHERE id=?',[id])[0];
    db.run('UPDATE menu_items SET category_id=?, category=? WHERE id=?',[cid,cname,id]);
    console.log(`  ${id} ${before.name}: [${before.category}] → [${cname}]`);
  }
  fs.writeFileSync(p, Buffer.from(db.export()));
  // verify
  for (const r of q(`SELECT mi.id, mi.name, c.name cat FROM menu_items mi JOIN categories c ON c.id=mi.category_id WHERE mi.id IN (865,914)`))
    console.log('  verify:', r.id, r.name, '→', r.cat);
  db.close();
});
