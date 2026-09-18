// src/utils/billShare.js
// Pure helpers for manual bill sharing — no API, no auto-send. Each helper
// produces a URL/text the cashier's own app opens prefilled; the cashier
// reviews and taps Send. Kept pure so tests can import them directly.

// Normalize an Indian phone number to wa.me/sms form.
// Strips non-digits, drops a leading 0, prepends 91 for a 10-digit local
// number, and avoids double-prepending an existing 91 country code.
// Returns null when the input isn't a plausible phone number.
export function normalizeIndianPhone(raw) {
  if (!raw) return null;
  let d = String(raw).replace(/\D/g, '');
  if (!d) return null;
  if (d.startsWith('0')) d = d.slice(1);          // trunk prefix
  if (d.length === 10) return '91' + d;           // local → +91
  if (d.length === 12 && d.startsWith('91')) return d; // already +91
  if (d.length === 11 && d.startsWith('91')) return d; // edge
  if (d.length > 10) return d;                    // assume already intl
  return null;                                     // too short — not a phone
}

// Concise bill summary shared via WhatsApp/SMS. Plain text, no PII beyond the
// bill itself (no address). Kept short for SMS.
export function buildBillShareText({ restaurantName, billNumber, date, total, paymentMethod }) {
  const lines = [
    restaurantName || 'HotelBarDost',
    `Bill #${billNumber}`,
    date ? `Date: ${date}` : null,
    `Total: ₹${Number(total || 0).toFixed(2)}`,
    paymentMethod ? `Paid via ${String(paymentMethod).toUpperCase()}` : null,
    'Thank you for visiting.'
  ].filter(Boolean);
  return lines.join('\n');
}

// WhatsApp click-to-chat URL — opens WhatsApp prefilled; cashier taps Send.
export function waMeUrl(phone, text) {
  const p = normalizeIndianPhone(phone);
  if (!p) return null;
  return `https://wa.me/${p}?text=${encodeURIComponent(text)}`;
}

// SMS URI — opens the default SMS/messaging handler prefilled; cashier taps
// Send. Support depends on a registered SMS handler on the machine.
export function smsUrl(phone, text) {
  const p = normalizeIndianPhone(phone);
  if (!p) return null;
  return `sms:${p}?body=${encodeURIComponent(text)}`;
}
