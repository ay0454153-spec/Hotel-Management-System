const fs = require('fs');
const initSqlJs = require('sql.js');
initSqlJs({ locateFile: f => 'node_modules/sql.js/dist/' + f }).then(SQL => {
  const db = new SQL.Database(fs.readFileSync(process.env.APPDATA + '/samindra/clients/hotel-deepali/samindra.db'));
  const st = db.prepare("SELECT key,value FROM settings WHERE key LIKE '%print%' OR key LIKE '%kot%' OR key LIKE '%prn%' OR key LIKE '%printer%'");
  while (st.step()) console.log(JSON.stringify(st.getAsObject()));
  st.free();
});
