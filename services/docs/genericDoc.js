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

const DOC_CSS = `
  @page { size: A4 portrait; margin: 12mm; }
  body { font-family: 'Segoe UI Variable Text', 'Segoe UI', 'Nirmala UI', Arial, sans-serif; font-size: 11px; color: #111; margin: 0; }
  .hbox { width: 100%; border-collapse: collapse; margin-bottom: 8px; }
  .hbox td { border: 0.8px solid #111; padding: 4px 8px; vertical-align: top; }
  .h-name { font-size: 15px; font-weight: 700; width: 34%; }
  .h-lic { text-align: center; font-size: 11px; font-weight: 700; width: 33%; }
  .h-addr { text-align: right; font-size: 9px; width: 33%; }
  .h-report { font-size: 13px; font-weight: 700; }
  .h-sub { font-size: 9px; color: #444; font-weight: 400; }
  .h-date { text-align: right; font-size: 10px; font-weight: 700; white-space: nowrap; }
  .meta { width: 100%; border-collapse: collapse; margin-bottom: 8px; }
  .meta td { padding: 1px 8px 1px 0; font-size: 10px; }
  .meta .lbl { color: #555; }
  .meta .val { font-weight: 700; padding-right: 18px; }
  table.main { width: 100%; border-collapse: collapse; margin-bottom: 14px; }
  .main th, .main td { border: 0.8px solid #333; padding: 4px 7px; font-size: 10px; }
  .main thead th { background: #f0f0f0; font-weight: 700; text-align: left; }
  .main thead { display: table-header-group; }
  .main tr { page-break-inside: avoid; }
  .main td.r, .main th.r { text-align: right; }
  .main tfoot td { font-weight: 700; border-top: 1.4px solid #111; }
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
      "SELECT key, value FROM settings WHERE key IN ('restaurant_name','restaurant_address','excise_licence_number','excise_licence_type','excise_district','excise_address')"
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
  };
}

function tableHtml(t) {
  const head = `<thead><tr>${(t.head || [])
    .map((h) => `<th class="${h.right ? 'r' : ''}">${esc(h.label)}</th>`)
    .join('')}</tr></thead>`;
  const body = `<tbody>${(t.rows || [])
    .map((r) => `<tr>${r.map((c, i) => `<td class="${t.head?.[i]?.right ? 'r' : ''}">${esc(c)}</td>`).join('')}</tr>`)
    .join('')}</tbody>`;
  const foot = t.foot?.length
    ? `<tfoot>${t.foot.map((r) => `<tr>${r.map((c, i) => `<td class="${t.head?.[i]?.right ? 'r' : ''}">${esc(c)}</td>`).join('')}</tr>`).join('')}</tfoot>`
    : '';
  return `<table class="main">${head}${body}${foot}</table>`;
}

function buildGenericDocHtml(biz, doc) {
  const metaRow = (doc.meta || [])
    .map(([l, v]) => `<td><span class="lbl">${esc(l)}:</span> <span class="val">${esc(v)}</span></td>`)
    .join('');
  const generated = new Date().toLocaleString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  return `<!doctype html><html><head><meta charset="utf-8"/><style>${DOC_CSS}${
    doc.landscape ? '@page { size: A4 landscape; }' : ''
  }</style></head><body>
    <table class="hbox"><tr>
      <td class="h-name">${esc(biz.restaurantName.toUpperCase())}</td>
      <td class="h-lic">${esc(biz.licence || '—')}</td>
      <td class="h-addr">${esc(biz.address)}${biz.district ? `, Dist. ${esc(biz.district)}` : ''}</td>
    </tr><tr>
      <td colspan="2" class="h-report">${esc(doc.title)}${doc.subtitle ? `<div class="h-sub">${esc(doc.subtitle)}</div>` : ''}</td>
      <td class="h-date">Generated: ${esc(generated)}</td>
    </tr></table>
    ${metaRow ? `<table class="meta"><tr>${metaRow}</tr></table>` : ''}
    ${(doc.tables || []).map(tableHtml).join('') || '<div class="h-sub">No data.</div>'}
    <div class="foot"><span>Software : HotelBarDost</span><span>Signature</span></div>
  </body></html>`;
}

module.exports = { DOC_CSS, getBizMeta, buildGenericDocHtml, esc };
