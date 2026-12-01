// services/docs/thermalDoc.js
// Thermal-roll (58mm/80mm) renderer for the same doc descriptor the A4
// genericDoc consumes — reportDoc()/reportDocMulti() output prints
// production-grade on receipt printers.
//
// Visual hierarchy (darker/heavier = higher):
//   Hotel name        — biggest, uppercase, thick-rule frame
//   Report title      — INVERTED black band (white on black) — unmistakable
//   Section bands     — dashed-frame band per table (multi-table docs)
//   Column head row   — bold, 2px underline
//   Subtotal foots    — bold, top rule (any foot row)
//   'Grand Total'     — INVERTED black band, font bump — pops on the roll
//   Footer            — generated stamp + scissors cut marker
//
// Layout adapts per report: column count drives font size + padding so a
// 3-col summary stays roomy while a 9-col rate-change table still fits.
// First column (names) wraps; numeric right columns never wrap mid-value.

const { esc } = require('./genericDoc');

function buildThermalDocHtml(biz, doc, paperSize = '80mm') {
  const is58 = paperSize === '58mm';
  const widthMm = is58 ? 58 : 80;
  const base = is58 ? 10 : 11; // base px font on the roll

  const tables = Array.isArray(doc?.tables) ? doc.tables : [];
  const maxCols = Math.max(2, ...tables.map((t) => (t.head || []).length));
  // Adaptive density — wider tables shrink type + pad so they fit the roll.
  const colAdj = maxCols <= 4 ? 0 : maxCols <= 6 ? -1 : -2;
  const cellPad = maxCols <= 4 ? '2px 1px' : maxCols <= 6 ? '1px 0' : '1px 0';
  const multi = tables.length > 1;

  const generated = new Date().toLocaleString('en-IN', {
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });

  const css = `
    @page { size: ${widthMm}mm auto; margin: 0; }
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body {
      /* Reference print is proportional sans — right-aligned numerics carry
         the columns, monospace just wastes roll width. */
      font-family: 'Segoe UI', 'Nirmala UI', Arial, sans-serif;
      /* Physical heads print ~8mm less than media width (80mm roll -> ~72mm
         printable). An edge-to-edge body put the right-aligned Amount column
         in the dead zone — last digits clipped on paper while the preview
         looked fine. Lay out 8mm narrower, centered. */
      font-size: ${base}px; width: ${widthMm - 8}mm; margin: 0 auto;
      padding: 2mm 1mm 2mm 2mm; color: #000; background: #fff; line-height: 1.35;
    }
    .center { text-align: center; }
    .quiet { font-size: ${base - 1}px; }
    .hname { font-size: ${base + 6}px; font-weight: 900; letter-spacing: 1.5px;
             text-transform: uppercase; line-height: 1.15; }
    .rule { border-top: 1px solid #000; margin: 3px 0; }
    .rule-thick { border-top: 2px solid #000; margin: 4px 0; }
    .dash { border-top: 1px dashed #000; margin: 3px 0; }
    /* Report title — inverted band: the single most scannable element. */
    .rtitle { background: #000; color: #fff; font-weight: 900;
              font-size: ${base + 2}px; text-transform: uppercase; text-align: center;
              letter-spacing: 1px; padding: 3px 4px; margin: 2px 0; }
    .rsub { font-size: ${base - 1}px; text-align: center; padding: 1px 0 3px; }
    .meta { width: 100%; border-collapse: collapse; }
    .meta td { padding: 0; font-size: ${base - 1}px; }
    .meta .l { font-weight: 600; }
    .meta .r { text-align: right; font-weight: 700; white-space: nowrap; }
    /* Category label — reference style: small teal text on its own line,
       left-aligned. NOT a strip. Prints as dark-grey bold on mono thermal. */
    .band { font-weight: 700; text-align: left; color: #0f766e;
            font-size: ${base}px; padding: 3px 0 0;
            margin: 0; }
    table.main { width: 100%; border-collapse: collapse;
                 font-size: ${base + colAdj}px; margin-bottom: 5px;
                 /* Tabular digits — every numeric column lines up digit-for-
                    digit even in a proportional face. This is what makes the
                    reference print read so clean. */
                 font-variant-numeric: tabular-nums; }
    .main th { font-weight: 800; text-align: left; border-bottom: 2px solid #000;
               padding: ${cellPad}; letter-spacing: .2px; }
    .main td { padding: ${cellPad}; vertical-align: top; font-weight: 600;
               padding-top: 2px; padding-bottom: 2px; }
    /* Numeric columns need air — rate/amount were reading as one string. */
    .main td.r, .main th.r { text-align: right; white-space: nowrap; padding-left: 5px; }
    .main td.r { font-weight: 700; }
    /* Item names carry the row — medium-bold like the reference. */
    .main td:first-child { font-weight: 700; }
    .main td:first-child { max-width: ${Math.round(widthMm * 0.45)}mm;
                           overflow-wrap: anywhere; }
    /* Amount column — the money column reads heaviest. */
    .main td.r:last-child, .main th.r:last-child { font-weight: 800; }
    /* Subtotals — every foot row gets a top rule + bold. */
    .main tfoot td { font-weight: 700; border-top: 1px solid #000; padding-top: 2px; }
    /* Grand total — reference style: plain bold row, heavier top rule.
       No inverted band. */
    .main tfoot tr.grand td { border-top: 2px solid #000;
                              font-weight: 900; font-size: ${base + colAdj + 1}px; }
    .foot { font-size: ${base - 2}px; text-align: center; margin-top: 4px; }
    /* Classic receipt cut marker. */
    .cut { text-align: center; letter-spacing: 5px; font-size: ${base}px;
           margin-top: 4px; }
  `;

  const metaRows = (doc.meta || [])
    .map(([l, v]) => `<tr><td class="l">${esc(l)}:</td><td class="r">${esc(v)}</td></tr>`)
    .join('');

  const tableHtml = (t) => {
    const heads = t.head || [];
    const rows = t.rows || [];
    const foots = t.foot || [];
    // Multi-table docs promote head[0] (the section label) to a band — but it
    // stays a BLANK <th> so column count matches the rows (slicing would shift
    // every cell one column left under the wrong header).
    const colHeads = multi && heads[0]?.label
      ? [{ ...heads[0], label: 'Item' }, ...heads.slice(1)]
      : heads;
    const headRow = colHeads.length
      ? `<thead><tr>${colHeads.map((h) => `<th class="${h.right ? 'r' : ''}">${esc(h.label)}</th>`).join('')}</tr></thead>`
      : '';
    // Reference layout — one row per item; the name wraps inside its own
    // column (numbers stay on the first line). Numeric columns print plain:
    // the rupee glyph is stripped so columns never collide on the roll.
    const cell = (c, i) => {
      const right = heads[i]?.right;
      const v = right ? String(c ?? '').replace(/₹\s?/g, '') : String(c ?? '');
      return `<td class="${right ? 'r' : ''}">${esc(v)}</td>`;
    };
    const rowHtml = (r) => `<tr>${r.map(cell).join('')}</tr>`;
    // When head[0] is promoted, row cell 0 is the item label — it stays.
    const body = `<tbody>${rows.map(rowHtml).join('')}</tbody>`;
    const foot = foots.length
      ? `<tfoot>${foots.map((r) => {
          const grand = /grand\s*total/i.test(String(r[0] ?? ''));
          return `<tr class="${grand ? 'grand' : ''}">${r.map(cell).join('')}</tr>`;
        }).join('')}</tfoot>`
      : '';
    const band = multi && heads[0]?.label
      ? `<div class="band">${esc(heads[0].label)}</div>` : '';
    return `${band}<table class="main">${headRow}${body}${foot}</table>`;
  };

  return `<!doctype html><html><head><meta charset="utf-8"/><style>${css}</style></head><body>
    <div class="center hname">${esc(biz.restaurantName || 'HotelBarDost')}</div>
    ${biz.address ? `<div class="center quiet">${esc(biz.address)}${biz.district ? `, ${esc(biz.district)}` : ''}</div>` : ''}
    ${biz.phone ? `<div class="center quiet">${esc(biz.phone)}</div>` : ''}
    ${biz.gstin ? `<div class="center quiet">GSTIN: ${esc(biz.gstin)}</div>` : ''}
    ${biz.licence ? `<div class="center quiet">${esc(biz.licence)}</div>` : ''}
    <div class="rule-thick"></div>
    <div class="rtitle">${esc(doc.title || 'Report')}</div>
    ${doc.subtitle ? `<div class="rsub">${esc(doc.subtitle)}</div>` : ''}
    <div class="rule-thick"></div>
    ${metaRows ? `<table class="meta">${metaRows}<tr><td class="l">Generated:</td><td class="r">${esc(generated)}</td></tr></table>` : `<div class="quiet" style="text-align:right">${esc(generated)}</div>`}
    ${tables.length ? tables.map(tableHtml).join('') : '<div class="center quiet">No data.</div>'}
    <div class="dash"></div>
    <div class="foot">Software: HotelBarDost</div>
    <div class="cut">&#9986; - - - - - - - - - -</div>
  </body></html>`;
}

module.exports = { buildThermalDocHtml };
