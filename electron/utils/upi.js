// electron/utils/upi.js
// Single authoritative UPI payload + QR builder. Pure module — no Electron,
// no DB, no network. Used by the on-screen QR (billing:getUpiQr) and the
// printed/PDF receipt QR so the payload can never drift between surfaces.

// Build the UPI payment URL for a bill. Returns null when no UPI ID is
// configured. Minimum payload only: pa=payee VPA, pn=payee name,
// am=amount being requested (defaults to the authoritative bill
// grand_total; partial payments pass their own amount), cu=INR.
function buildUpiUrl(bill, amount = null) {
  if (!bill || !bill.upi_id) return null;
  const payee = bill.upi_payee_name || bill.restaurant_name || '';
  const am = (amount != null && Number.isFinite(Number(amount)) && Number(amount) > 0)
    ? Number(amount)
    : Number(bill.grand_total);
  return `upi://pay?pa=${encodeURIComponent(bill.upi_id)}` +
    `&pn=${encodeURIComponent(payee)}` +
    `&am=${am.toFixed(2)}&cu=INR`;
}

// Generate a QR data-URL for a bill's UPI URL. Best-effort — returns null on
// any failure so callers never break. Fully offline via the `qrcode` package.
async function buildUpiQrDataUrl(bill, amount = null) {
  const upiUrl = buildUpiUrl(bill, amount);
  if (!upiUrl) return null;
  try {
    const QRCode = require('qrcode');
    return await QRCode.toDataURL(upiUrl, { margin: 1, width: 300 });
  } catch (e) {
    return null;
  }
}

module.exports = { buildUpiUrl, buildUpiQrDataUrl };
