const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

async function checkActivation() {
  const SQL = await initSqlJs();
  const dbPath = path.join(process.env.APPDATA, 'samindra', 'samindra.db');
  const buffer = fs.readFileSync(dbPath);
  const db = new SQL.Database(buffer);
  
  const result = db.exec('SELECT value FROM settings WHERE key = "activation_key"');
  console.log('Activation key in database:', JSON.stringify(result));
  
  const allSettings = db.exec('SELECT key, value FROM settings');
  console.log('All settings:', JSON.stringify(allSettings));
}

checkActivation().catch(console.error);
