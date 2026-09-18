// electron/utils/clientImportParser.js
// Parses the client's RawMaterial_Report (.xlsx) and Recipe_Report (.xls)
// exports into normalized structures for staging/import.
const XLSX = require('xlsx');

// ---------- RawMaterial_Report ----------
// Header row (index 4): Name, Purchase Unit, Conversion Qty, Consumption
// Unit, Purchase Price, Transfer Price, Tax Type, Tax(%), Excise Duty,
// HSN, Min Stock Level, Min Stock Unit, At Par..., Description, Category,
// Sub Category, Rank, Normal loss, Favourite, Closing stock on, Exclusive,
// Is Expiry, Best Before, Reconciliation price, Barcode, Other Purchase
// Units, Qty(gm/ml), GTIN, Brand, Allow Decimal, Active, Restock..., Max...
const RM_COL = {
  name: 0, purchase_unit: 1, conversion_qty: 2, consumption_unit: 3,
  purchase_price: 4, transfer_price: 5, tax_type: 6, tax_percent: 7,
  excise_duty: 8, hsn: 9, min_stock_level: 10, min_stock_unit: 11,
  category: 15, sub_category: 16, closing_stock_on: 20, barcode: 25,
  qty_gm_ml: 27, brand: 29, allow_decimal: 30, active: 31,
};

const LIQUOR_CATEGORIES = new Set([
  'whisky', 'strong beer', 'mild beer', 'wines', 'vodka', 'scotch',
  'gin', 'rum', 'brandy', 'breezer', 'beer', 'wine', 'liquor',
]);

function parseRawMaterialFile(filePath) {
  const wb = XLSX.readFile(filePath, { cellDates: true });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, raw: true });
  const data = rows.slice(5).filter(r => r && r[0] != null && String(r[0]).trim() !== '');

  const items = data.map((r) => {
    const category = r[RM_COL.category] ? String(r[RM_COL.category]).trim() : '';
    return {
      name: String(r[RM_COL.name]).trim(),
      purchase_unit: r[RM_COL.purchase_unit] ? String(r[RM_COL.purchase_unit]).trim() : null,
      conversion_qty: r[RM_COL.conversion_qty] != null ? Number(r[RM_COL.conversion_qty]) : null,
      consumption_unit: r[RM_COL.consumption_unit] ? String(r[RM_COL.consumption_unit]).trim() : null,
      purchase_price: r[RM_COL.purchase_price] != null ? Number(r[RM_COL.purchase_price]) : 0,
      transfer_price: r[RM_COL.transfer_price] != null ? Number(r[RM_COL.transfer_price]) : 0,
      tax_type: r[RM_COL.tax_type] ? String(r[RM_COL.tax_type]).trim() : null,
      tax_percent: r[RM_COL.tax_percent] != null ? Number(r[RM_COL.tax_percent]) : 0,
      hsn: r[RM_COL.hsn] ? String(r[RM_COL.hsn]).trim() : null,
      min_stock_level: r[RM_COL.min_stock_level] != null ? Number(r[RM_COL.min_stock_level]) : 0,
      category,
      is_liquor: LIQUOR_CATEGORIES.has(category.toLowerCase()) ? 1 : 0,
      barcode: r[RM_COL.barcode] ? String(r[RM_COL.barcode]).trim() : null,
      brand: r[RM_COL.brand] ? String(r[RM_COL.brand]).trim() : null,
      active: String(r[RM_COL.active] || 'Yes').trim().toLowerCase() !== 'no' ? 1 : 0,
    };
  });

  return { count: items.length, items };
}

// ---------- Recipe_Report ----------
// Header row (index 4): ItemID, ItemName, ItemType, Addon Area, Sap Code,
// ItemStatus, then 4 groups of (RawMaterial, Qty, Unit, Area).
function parseRecipeFile(filePath) {
  const wb = XLSX.readFile(filePath, { cellDates: true });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, raw: true });
  const data = rows.slice(5).filter(r => r && r[1] != null && String(r[1]).trim() !== '');

  const items = data.map((r) => {
    const ingredients = [];
    for (let g = 0; g < 4; g++) {
      const rm = r[6 + g * 4];
      const qty = r[7 + g * 4];
      const unit = r[8 + g * 4];
      if (rm != null && String(rm).trim() !== '') {
        ingredients.push({
          raw_material: String(rm).trim(),
          quantity: qty != null ? Number(qty) : null,
          unit: unit ? String(unit).trim() : null,
        });
      }
    }
    return {
      external_id: r[0] != null ? String(r[0]) : null, // precision-lossy float — kept as string label only
      name: String(r[1]).trim(),
      item_type: r[2] ? String(r[2]).trim() : null,
      status: r[5] ? String(r[5]).trim() : 'Active',
      ingredients,
    };
  });

  return { count: items.length, items };
}

module.exports = { parseRawMaterialFile, parseRecipeFile, LIQUOR_CATEGORIES };
