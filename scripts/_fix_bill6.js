const initSqlJs = require('sql.js');
const fs = require('fs');
const p = process.env.APPDATA + '\\samindra\\clients\\hotel-deepali\\samindra.db';
const bak = p + '.pre-bill6fix-' + new Date().toISOString().replace(/[:.]/g,'-') + '.bak';
fs.copyFileSync(p, bak); console.log('backup:', bak);
initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(p));
  const q = (s,b)=>{const st=db.prepare(s);st.bind(b||[]);const o=[];while(st.step())o.push(st.getAsObject());st.free();return o;};
  const b6 = q('SELECT id,bill_number,grand_total,payment_method,khata_customer_name,khata_status FROM bills WHERE id=6')[0];
  console.log('before:', JSON.stringify(b6));
  db.run("UPDATE bills SET payment_method='khata' WHERE id=6");
  fs.writeFileSync(p, Buffer.from(db.export()));
  console.log('after :', JSON.stringify(q('SELECT id,bill_number,grand_total,payment_method,khata_customer_name,khata_status FROM bills WHERE id=6')[0]));
  db.close();
});
