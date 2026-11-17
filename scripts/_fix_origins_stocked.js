const fs = require('fs');
const init = require('sql.js');
const DB = 'C:/Users/sachR/Downloads/hotelbardost-backup-1794905287062-stocked.db';
init().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(DB));
  db.run("UPDATE inventory_items SET origin='im' WHERE id IN (666,667)");
  fs.writeFileSync(DB, db.export());
  console.log('fixed origin for 666,667 -> im');
});
