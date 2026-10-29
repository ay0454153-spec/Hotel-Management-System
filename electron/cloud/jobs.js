// electron/cloud/jobs.js
// Whitelist of IPC channels the cloud may invoke through the agent.
// The model is identical to lan/policy.js but deliberately SMALLER: cloud
// jobs are read/diagnostic only in Phase 1-2 — nothing here mutates money,
// stock, users, or settings. Adding a channel is a security decision.
const ALLOWED = new Set([
  // Diagnostics / health — safe read-only surfaces for support.
  'help:getDiagnostics',
  'help:getAboutInfo',
  'license:getStatus',
  'lan:maintenanceStatus',
  'db:health',

  // Phase 2 read ops — dashboard + report data (host-authoritative).
  'reports:dashboard',
  'reports:endOfDay',
  'reports:salesByDate',
  'shifts:getStats',
  'shifts:getHistory',
  'shifts:getCurrent',
  'inventory:getAll',
  'billing:getKhataSummary',
  'billing:getKhataBills',
  'billing:getKhataCollections',
  'billing:getByDateRange',
  'billing:getTodayStats',

  // Extended report parity — all read-only aggregate queries; result sizes
  // are bounded (top-N lists, date-range totals). exportCSV is deliberately
  // NOT whitelisted — its result can exceed sane job-payload limits.
  'reports:paymentMethods',
  'reports:topProducts',
  'reports:categoryRevenue',
  'reports:inventoryValue',
  'reports:liquorMargin',
  'reports:rateChanges',
  'reports:vat',
  'reports:tpSales',

  // Reconciliation status for the portal recon card — read-only snapshot
  // (period, due, archive gate, queue). Apply/rollback stay PIN-gated and
  // are intentionally NOT exposed through the cloud channel.
  'recon:getStatus',
  // Owner/portal reporting parity — read-only, member-entitled.
  // *:export*/print stay out: unbounded payloads over the job channel.
  'expenses:getAll',
  'expenses:getCategories',
  'expenses:getById',
  'expenses:getSummary',
  'purchases:getAll',
  'purchases:getById',
  'purchases:lastRates',
  'purchases:getSuppliers',
  'excise:getDailyRegister',
  'excise:getMonthlyStatement',
  'excise:getDateRange',
  'excise:getChatai',
  'excise:getFLR4',
  'excise:getLitreStatement',
  'excise:scmSalesPreview',
]);

function isAllowed(channel) { return ALLOWED.has(channel); }

module.exports = { isAllowed, ALLOWED };
