const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

let SQL = null;

async function getSql() {
  if (!SQL) {
    SQL = await initSqlJs({
      locateFile: file => path.join(path.dirname(require.resolve('sql.js')), file)
    });
  }
  return SQL;
}

function one(db, sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  stmt.step();
  const row = stmt.getAsObject();
  stmt.free();
  return row;
}

function all(db, sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const rows = [];
  while (stmt.step()) {
    rows.push(stmt.getAsObject());
  }
  stmt.free();
  return rows;
}

async function loadProdCopy(file = null) {
  const SQL = await getSql();
  const dbPath = file || process.env.PROD_COPY_DB ||
    path.join(process.env.TEMP, 'hotelbardost-p0-audit', 'samindra-prod-copy.db');
  return new SQL.Database(fs.readFileSync(dbPath));
}

module.exports = { getSql, one, all, loadProdCopy };
