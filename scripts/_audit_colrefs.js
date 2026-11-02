// _audit_colrefs.js — missing-column audit (writes + selects).
// Builds the AUTHORITATIVE schema (schema.js SCHEMA + every db.js migration on
// an in-memory DB), then scans all app code for:
//   INSERT INTO t (cols...)   — write crashes ("no column named X")
//   UPDATE t SET col=...      — write crashes
//   SELECT <alias>.col        — read crashes, alias resolved per SQL literal
// Anything flagged = column not in the final migrated schema.
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

const ROOT = path.resolve(__dirname, '..');
const SCAN_DIRS = ['electron', 'services', 'database', 'src', 'public/mobile'];

async function buildSchema() {
  const SQL = await initSqlJs();
  const db = new SQL.Database();
  const { SCHEMA } = require('../database/schema');
  db.run(SCHEMA);
  const { runMigrations } = require('../database/db');
  try { runMigrations(db); } catch (e) { console.log('migration warn:', e.message); }
  const tables = {};
  const tRes = db.exec("SELECT name FROM sqlite_master WHERE type='table'")[0];
  for (const [t] of (tRes ? tRes.values : [])) {
    if (t.startsWith('sqlite_')) continue;
    const cRes = db.exec(`PRAGMA table_info("${t}")`)[0];
    tables[t] = new Set((cRes ? cRes.values : []).map(r => r[1]));
  }
  db.close();
  return tables;
}

function* walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (/\.(jsx?|ts)$/.test(e.name) && !e.name.includes('.min.')) yield p;
  }
}

const INS_RE = /INSERT\s+(?:OR\s+\w+\s+)?INTO\s+["'`]?(\w+)["'`]?\s*\(([^)]*)\)/gi;
const UPD_RE = /UPDATE\s+(?:OR\s+\w+\s+)?["'`]?(\w+)["'`]?\s+SET\s+([\s\S]*?)(?=\bWHERE\b|;|`|'|"|$)/gi;
const ALIAS_RE = /\b(?:FROM|JOIN)\s+["'`]?(\w+)["'`]?(?:\s+(?:AS\s+)?(\w+))?/gi;
const DOT_RE = /\b([a-zA-Z_]\w*)\.([a-zA-Z_]\w*)\b/g;
// SQL string literals: backticks + quoted strings containing SQL keywords
const STR_RE = /`[^`]*`|'[^'\n]*'|"[^"\n]*"/g;
const JSY = new Set(['db', 'stmt', 'item', 'items', 'res', 'r', 'row', 'bill', 'order',
  'm', 'p', 'd', 's', 'x', 'i', 'it', 'data', 'c', 'v', 't', 'u', 'e', 'k', 'l', 'n', 'o',
  'w', 'g', 'f', 'a', 'b', 'j', 'h', 'q', 'y', 'z', 'line', 'grp', 'key', 'val', 'entry',
  'meta', 'cfg', 'opts', 'params', 'args', 'ctx', 'this', 'err', 'obj', 'rec', 'doc',
  'map', 'set', 'arr', 'str', 'num', 'sum', 'cnt', 'tot', 'cur', 'prev', 'next', 'last',
  'first', 'idx', 'pos', 'len', 'src', 'dst', 'tmp', 'buf', 'out', 'inp', 'raw', 'new',
  'old', 'min', 'max', 'avg', 'def', 'std', 'req', 'acc', 'memo', 'list', 'dict', 'json',
  'fmt', 'util', 'utils', 'const', 'let', 'var', 'Math', 'JSON', 'Object', 'Array',
  'String', 'Number', 'Boolean', 'Date', 'Promise', 'console', 'window', 'document',
  'process', 'path', 'fs', 'os', 'electron', 'ipcMain', 'app', 'state', 'props', 'ref',
  'refs', 'React', 'toast', 'emit', 'get', 'set', 'has', 'add', 'push', 'pop', 'map',
  'filter', 'reduce', 'find', 'join', 'split', 'slice', 'concat', 'trim', 'replace',
  'match', 'test', 'includes', 'now', 'parse', 'stringify', 'require', 'module',
  'exports', 'import', 'export', 'default', 'async', 'await', 'return', 'if', 'else',
  'for', 'while', 'do', 'case', 'break', 'continue', 'try', 'catch', 'finally', 'throw',
  'typeof', 'in', 'of', 'null', 'undefined', 'true', 'false']);

(async () => {
  const schema = await buildSchema();
  const misses = [];

  for (const d of SCAN_DIRS) {
    const abs = path.join(ROOT, d);
    if (!fs.existsSync(abs)) continue;
    for (const file of walk(abs)) {
      const src = fs.readFileSync(file, 'utf8');
      const rel = path.relative(ROOT, file);
      const lineOf = (idx) => src.slice(0, idx).split('\n').length;

      INS_RE.lastIndex = 0;
      let m;
      while ((m = INS_RE.exec(src))) {
        const [, table, colList] = m;
        if (!schema[table]) continue;
        if (colList.includes('${')) continue; // dynamic list — audited by eye
        for (const c of colList.split(',')) {
          const col = c.trim().replace(/["'`\s]/g, '');
          if (col && !schema[table].has(col)) {
            misses.push({ file: rel, line: lineOf(m.index), table, col, kind: 'INSERT' });
          }
        }
      }

      UPD_RE.lastIndex = 0;
      while ((m = UPD_RE.exec(src))) {
        const [, table, sets] = m;
        if (!schema[table]) continue;
        for (const part of sets.split(',')) {
          const colM = part.match(/^\s*["'`]?(\w+)["'`]?\s*=/);
          if (colM && !schema[table].has(colM[1])) {
            misses.push({ file: rel, line: lineOf(m.index), table, col: colM[1], kind: 'UPDATE' });
          }
        }
      }

      // SELECT <alias>.<col> — resolve alias→table within each SQL literal.
      STR_RE.lastIndex = 0;
      let sm;
      while ((sm = STR_RE.exec(src))) {
        const lit = sm[0];
        if (lit.length < 15 || !/\b(FROM|JOIN)\b/i.test(lit)) continue;
        const local = new Map();
        ALIAS_RE.lastIndex = 0;
        let lm;
        while ((lm = ALIAS_RE.exec(lit))) {
          const [, table, alias] = lm;
          if (!schema[table]) continue;
          for (const a of [alias || table, table]) {
            if (!local.has(a)) local.set(a, new Set());
            local.get(a).add(table);
          }
        }
        DOT_RE.lastIndex = 0;
        let dm;
        while ((dm = DOT_RE.exec(lit))) {
          const [, alias, col] = dm;
          const tbls = local.get(alias);
          if (!tbls || JSY.has(alias)) continue;
          const has = [...tbls].some(t => schema[t].has(col));
          if (!has) {
            misses.push({
              file: rel, line: lineOf(sm.index + dm.index),
              table: [...tbls].join('|'), col: `${alias}.${col}`, kind: 'SELECT'
            });
          }
        }
      }
    }
  }

  const seen = new Set();
  const out = misses.filter(x => {
    const k = `${x.file}|${x.table}|${x.col}|${x.kind}`;
    return seen.has(k) ? false : seen.add(k);
  });
  console.log(`== Missing-column references — ${out.length} ==`);
  for (const x of out) console.log(`${x.file}:${x.line}  ${x.kind} ${x.table} → ${x.col}`);
})();
