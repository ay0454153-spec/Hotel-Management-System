// electron/utils/tpParser.js
// Parses the client's TPDetails .xls — an HTML table saved with a .xls
// extension (malformed markup: unclosed <tr> tags). Produces normalized
// TP rows grouped by Auto TP No (one purchase per TP).
const fs = require('fs');

const TP_COLUMNS = [
  'received_date', 'auto_tp_no', 'manual_tp_no', 'tp_date', 'district',
  'scm_party_code', 'party_name', 'sr_no', 'scm_item_code', 'item_name',
  'size', 'qty_cases', 'qty_bottles', 'batch_no', 'mfg_month', 'mrp',
  'bulk_liters', 'abv_percent', 'total_bot_qty',
  'transporter_name', 'transporter_address', 'transporter_route',
  'vehicle_no', 'driver_name', 'driver_mobile', 'driver_license', 'driver_city',
];

const NUMERIC = new Set(['sr_no', 'qty_cases', 'qty_bottles', 'mrp', 'bulk_liters', 'abv_percent', 'total_bot_qty']);

function decodeEntities(text) {
  return String(text ?? '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

// "04-Jul-2026" / "Feb-2026" -> ISO-ish strings we can store.
function parseDate(value) {
  const v = decodeEntities(value);
  if (!v) return '';
  const d = new Date(v);
  if (!Number.isNaN(d.getTime())) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  return v;
}

// "200 ML (24)" -> { bottle_size_ml: 200, case_size: 24 }
function parseSize(value) {
  const v = decodeEntities(value);
  const ml = v.match(/(\d+)\s*ML/i);
  const pack = v.match(/\((\d+)\)/);
  return {
    bottle_size_ml: ml ? Number(ml[1]) : null,
    case_size: pack ? Number(pack[1]) : null,
    raw: v,
  };
}

function parseTpHtml(html) {
  // Rows are delimited by <tr ...> ... </tr> but the file also emits
  // bare <td> sequences separated by </tr></tr>. Split on <td> cells
  // grouped between row markers.
  const licensee = (html.match(/Licensee:\s*([^<]+)/i) || [])[1]?.trim() || '';
  // Grab every <td>...</td> in order.
  const cells = [...html.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map(m => decodeEntities(m[1]));
  // The first two cells are the colspan titles (Licensee, "TP Details").
  // The next 27 are the header row; everything after is data.
  const titleIdx = cells.findIndex(c => /tp details/i.test(c));
  const headerStart = titleIdx >= 0 ? titleIdx + 1 : 0;
  const header = cells.slice(headerStart, headerStart + TP_COLUMNS.length);
  const dataCells = cells.slice(headerStart + TP_COLUMNS.length);

  const rows = [];
  for (let i = 0; i + TP_COLUMNS.length <= dataCells.length; i += TP_COLUMNS.length) {
    const slice = dataCells.slice(i, i + TP_COLUMNS.length);
    const row = {};
    TP_COLUMNS.forEach((col, j) => {
      const raw = slice[j];
      row[col] = NUMERIC.has(col) ? (raw === '' || raw === null ? null : Number(raw)) : raw;
    });
    // skip fully-empty rows
    if (row.auto_tp_no || row.item_name) rows.push(row);
  }

  // enrich
  for (const r of rows) {
    const sz = parseSize(r.size);
    r.bottle_size_ml = sz.bottle_size_ml;
    r.case_size = sz.case_size;
    r.received_date_iso = parseDate(r.received_date);
    r.tp_date_iso = parseDate(r.tp_date);
  }

  return { licensee, header, rows };
}

function parseTpFile(filePath) {
  const buf = fs.readFileSync(filePath);
  const html = buf.toString('utf8');
  if (!/<table/i.test(html)) {
    throw new Error('Not a TPDetails HTML export — expected an HTML table .xls');
  }
  return parseTpHtml(html);
}

// Group parsed rows into purchases keyed by Auto TP No.
function groupIntoPurchases(parsed) {
  const groups = new Map();
  for (const r of parsed.rows) {
    const key = r.auto_tp_no || `row-${r.sr_no}`;
    if (!groups.has(key)) {
      groups.set(key, {
        auto_tp_no: r.auto_tp_no,
        manual_tp_no: r.manual_tp_no,
        tp_date: r.tp_date_iso || r.tp_date,
        received_date: r.received_date_iso || r.received_date,
        district: r.district,
        scm_party_code: r.scm_party_code,
        party_name: r.party_name,
        transporter_name: r.transporter_name,
        transporter_address: r.transporter_address,
        transporter_route: r.transporter_route,
        vehicle_no: r.vehicle_no,
        driver_name: r.driver_name,
        driver_mobile: r.driver_mobile,
        driver_license: r.driver_license,
        transporter_city: r.transporter_city,
        lines: [],
      });
    }
    groups.get(key).lines.push({
      sr_no: r.sr_no,
      scm_item_code: r.scm_item_code,
      item_name: r.item_name,
      size: r.size,
      bottle_size_ml: r.bottle_size_ml,
      case_size: r.case_size,
      qty_cases: r.qty_cases,
      qty_bottles: r.qty_bottles,
      quantity: r.total_bot_qty ?? r.qty_bottles ?? 0,
      batch_no: r.batch_no,
      mfg_month: r.mfg_month,
      mrp: r.mrp,
      bulk_liters: r.bulk_liters,
      abv_percent: r.abv_percent,
      tp_no: r.auto_tp_no,
    });
  }
  return { licensee: parsed.licensee, purchases: [...groups.values()] };
}

module.exports = { parseTpFile, parseTpHtml, groupIntoPurchases, TP_COLUMNS };
