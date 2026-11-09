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
    billNumber ? `Bill #${billNumber}` : null,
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

// Khata outstanding summary shared via WhatsApp/SMS. `bills` are the pending
// khata bills for one customer: {bill_number, outstanding}. Plain text,
// manual send only — no API, no auto-send.
export function buildKhataShareText({ restaurantName, customerName, groupName, bills = [], totalOutstanding }) {
  const lines = [
    `Hello ${customerName || 'Customer'},`,
    '',
    `Your outstanding Khata balance at ${restaurantName || 'HotelBarDost'} is ₹${Number(totalOutstanding || 0).toFixed(2)}.`,
    groupName ? `Group: ${groupName}` : null,
    '',
    'Pending bills:',
    ...bills.map(b => `${b.bill_number || 'Bill'} - ₹${Number(b.outstanding || 0).toFixed(2)}`),
    '',
    `Total Outstanding: ₹${Number(totalOutstanding || 0).toFixed(2)}`,
    '',
    'Please arrange payment at your convenience.',
    'Thank you.'
  ].filter(l => l !== null);
  return lines.join('\n');
}

// Khata payment reminder — same manual handoff, reminder phrasing.
export function buildKhataReminderText({ restaurantName, customerName, groupName, totalOutstanding }) {
  const lines = [
    `Hello ${customerName || 'Customer'},`,
    '',
    `This is a reminder regarding your outstanding Khata balance of ₹${Number(totalOutstanding || 0).toFixed(2)} at ${restaurantName || 'HotelBarDost'}.`,
    groupName ? `Group: ${groupName}` : null,
    '',
    'Please arrange payment at your convenience.',
    'Thank you.'
  ].filter(l => l !== null);
  return lines.join('\n');
}
