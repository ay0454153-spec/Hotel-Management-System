const { getSql, one, all } = require('../tests/db-helpers');
const { SCHEMA } = require('../database/schema');
const { MIGRATIONS: phase1 } = require('../database/phase1_foundation_migrations');
const { MIGRATIONS: phase5 } = require('../database/phase5_purchase_migrations');
const dbModule = require('../database/db');

(async () => {
  const SQL = await getSql();
  const migDb = new SQL.Database();
  migDb.run(SCHEMA);
  let applied = 0, errs = [];
  const runMigs = (list, tag) => {
    for (const m of list) {
      try { m.up(migDb); applied++; } catch (e) { errs.push(tag + ' v' + m.version + ': ' + e.message); }
    }
  };
  runMigs(phase1, 'phase1');
  runMigs(phase5, 'phase5');
  console.log('A. Exported migrations applied:', applied, '| errors:', errs.length ? errs : 'none');

  const src = require('fs').readFileSync('database/db.js', 'utf8');
  const vers = [...src.matchAll(/version:\s*(\d+)/g)].map(m => Number(m[1]));
  const seq = vers.every((v, i) => i === 0 || v === vers[i - 1] + 1);
  console.log('B. db.js migrations:', vers.length, '| versions:', vers[0] + '..' + vers[vers.length - 1], '| sequential:', seq, '| mig23:', vers.includes(23));
  console.log('   runMigrations exported:', typeof dbModule.runMigrations === 'function', '| initDb exported:', typeof dbModule.initDb === 'function');

  if (typeof dbModule.runMigrations === 'function') {
    const testDb = new SQL.Database();
    testDb.run(SCHEMA);
    try {
      dbModule.runMigrations(testDb);
      const v = one(testDb, 'SELECT MAX(version) as v FROM schema_version');
      console.log('C. runMigrations on SCHEMA DB: OK, schema_version=' + (v ? v.v : '?'));
      const profs = all(testDb, 'SELECT name, total_percent FROM tax_profiles ORDER BY total_percent');
      console.log('   tax_profiles seeded:', profs.length ? profs.map(p => p.name + '=' + p.total_percent).join(', ') : 'none');
    } catch (e) {
      console.log('C. runMigrations on SCHEMA DB: ERROR ' + e.message);
    }
  }
})();
