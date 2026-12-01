// services/docs/genericDoc.js
// Shared print-grade document template for non-statutory reports (Reports
// centre, future exports). One branded A4 layout: hotel header block, meta
// line, bordered tables, footer with generated timestamp + page numbers.
//
// Descriptor shape produced by the frontend (src/utils/reportDoc.js):
//   {
//     title: 'Daily Sales',
//     subtitle: 'Bills, discounts and tax per day',
//     meta: [['From', '01-09-2026'], ['To', '20-09-2026']],   // [label, value]
//     landscape: false,
//     tables: [{
//       head: [{ label: 'Date' }, { label: 'Total', right: true }],
//       rows: [['20-09-2026', '₹12,340'], ...],
//       foot: [['Total', '₹1,23,456']],                       // optional
//     }],
//   }
// All cell values are pre-formatted strings; they are HTML-escaped here.

// Classic POS letterhead + column-rule table — the layout families the
// reference Category Wise Sale Report uses: centered business block,
// underlined title, one meta line, hairline-ruled tables with category
// bands, ruled subtotals, double-rule grand total.
const DOC_CSS = `
  @page { size: A4 portrait; margin: 12mm; }
  body { font-family: 'Segoe UI Variable Text', 'Segoe UI', 'Nirmala UI', Arial, sans-serif; font-size: 11px; color: #111; margin: 0; }
  /* Reference letterhead — serif, dark maroon, centered. */
  .bname { text-align: center; font-size: 18px; font-weight: 800; text-transform: uppercase; letter-spacing: .5px; font-family: Georgia, 'Times New Roman', serif; color: #8b1a1a; }
  .bline { text-align: center; font-size: 10px; margin-top: 1px; }
  .blic  { text-align: center; font-size: 10px; margin-top: 1px; font-weight: 600; }
  .rtitle { text-align: center; font-size: 13px; font-weight: 700; text-decoration: underline; margin: 9px 0 2px; }
  .rsub  { text-align: center; font-size: 9px; color: #444; margin-bottom: 3px; }
  .meta  { text-align: center; font-size: 10px; margin-bottom: 9px; }
  .meta .lbl { color: #555; }
  .meta .val { font-weight: 700; }
  /* Category label — reference style: small teal text on its own line. */
  .band { font-weight: 700; font-size: 10.5px; margin: 8px 0 0; padding: 3px 0 1px; color: #0f766e; page-break-after: avoid; }
  table.main { width: 100%; border-collapse: collapse; margin-bottom: 12px; }
  .main th { font-weight: 700; text-align: left; font-size: 10px; border-top: 1.4px solid #111; border-bottom: 1.4px solid #111; padding: 3px 6px; }
  .main td { font-size: 10px; padding: 2.5px 6px; vertical-align: top; border-bottom: .5px solid #bbb; }
  .main thead { display: table-header-group; }
  .main tr { page-break-inside: avoid; }
  .main td.r, .main th.r { text-align: right; }
  .main td:first-child { max-width: 46mm; overflow-wrap: anywhere; }
  .main tfoot td { font-weight: 700; border-top: 1.2px solid #111; border-bottom: none; padding-top: 3px; page-break-inside: avoid; }
  .main tfoot tr.grand td { border-top: 3px double #111; font-size: 12px; }
  .foot { margin-top: 10px; font-size: 9px; color: #555; display: flex; justify-content: space-between; }
`;

function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// Business identity for the header block — same settings keys the excise
// header uses, so every printed document carries licence + address.
function getBizMeta(db) {
  const pairs = {};
  try {
    const stmt = db.prepare(
      "SELECT key, value FROM settings WHERE key IN ('restaurant_name','restaurant_address','excise_licence_number','excise_licence_type','excise_district','excise_address','restaurant_phone','restaurant_gstin','license_number')"
    );
    while (stmt.step()) {
      const row = stmt.getAsObject();
      pairs[row.key] = row.value;
    }
    stmt.free();
  } catch (_) { /* settings table missing — header falls back to blanks */ }
  return {
    restaurantName: pairs.restaurant_name || 'HotelBarDost',
    licence: [pairs.excise_licence_type, pairs.excise_licence_number].filter(Boolean).join(' - '),
    address: pairs.excise_address || pairs.restaurant_address || '',
    district: pairs.excise_district || '',
    // Receipt-letterhead parity — reports were the only document family
    // dropping phone/GSTIN, which auditors notice on a GST Summary.
    phone: pairs.restaurant_phone || '',
    gstin: pairs.restaurant_gstin || '',
    rlicense: pairs.license_number || '',
  };
}

function tableHtml(t, multi) {
  const heads = t.head || [];
  // Multi-table docs promote head[0] to a category band — keeps its cell
  // as a blank <th> so columns still align, same rule thermalDoc uses.
  const bandLabel = multi && heads[0]?.label ? heads[0].label : '';
  const colHeads = bandLabel ? [{ ...heads[0], label: 'Item' }, ...heads.slice(1)] : heads;
  const head = `<thead><tr>${colHeads
    .map((h) => `<th class="${h.right ? 'r' : ''}">${esc(h.label)}</th>`)
    .join('')}</tr></thead>`;
  // Reference layout — numeric columns print plain: the rupee glyph is
  // stripped so '200.00' columns align exactly like the reference print.
  const cell = (c, i) => {
    const right = heads[i]?.right;
    const v = right ? String(c ?? '').replace(/₹\s?/g, '') : String(c ?? '');
    return `<td class="${right ? 'r' : ''}">${esc(v)}</td>`;
  };
  const body = `<tbody>${(t.rows || [])
    .map((r) => `<tr>${r.map(cell).join('')}</tr>`)
    .join('')}</tbody>`;
  const foot = t.foot?.length
    ? `<tfoot>${t.foot.map((r) => {
        const grand = /grand\s*total/i.test(String(r[0] ?? ''));
        return `<tr class="${grand ? 'grand' : ''}">${r.map(cell).join('')}</tr>`;
      }).join('')}</tfoot>`
    : '';
  return `${bandLabel ? `<div class="band">${esc(bandLabel)}</div>` : ''}<table class="main">${head}${body}${foot}</table>`;
}

function buildGenericDocHtml(biz, doc) {
  // Meta prints as one line — 'From: 01-06-2026 · To: 01-06-2026 · …'
  const metaLine = (doc.meta || [])
    .map(([l, v]) => `<span class="lbl">${esc(l)}:</span> <span class="val">${esc(v)}</span>`)
    .join(' &nbsp;·&nbsp; ');
  const generated = new Date().toLocaleString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const tables = doc.tables || [];
  const multi = tables.length > 1;
  return `<!doctype html><html><head><meta charset="utf-8"/><style>${DOC_CSS}${
    doc.landscape ? '@page { size: A4 landscape; }' : ''
  }</style></head><body>
    <div class="bname">${esc(biz.restaurantName.toUpperCase())}</div>
    ${biz.address ? `<div class="bline">${esc(biz.address)}${biz.district ? `, Dist. ${esc(biz.district)}` : ''}</div>` : ''}
    ${biz.phone ? `<div class="bline">Mo.No: ${esc(biz.phone)}</div>` : ''}
    ${biz.gstin ? `<div class="bline">GSTIN: ${esc(biz.gstin)}</div>` : ''}
    ${biz.licence ? `<div class="blic">${esc(biz.licence)}</div>` : ''}
    <div class="rtitle">${esc(doc.title || 'Report')}</div>
    ${doc.subtitle ? `<div class="rsub">${esc(doc.subtitle)}</div>` : ''}
    ${metaLine ? `<div class="meta">${metaLine}</div>` : ''}
    ${tables.map((t) => tableHtml(t, multi)).join('') || '<div class="rsub">No data.</div>'}
    <div class="foot"><span>Software: HotelBarDost · Generated: ${esc(generated)}</span><span>Signature</span></div>
  </body></html>`;
}

module.exports = { DOC_CSS, getBizMeta, buildGenericDocHtml, esc };
