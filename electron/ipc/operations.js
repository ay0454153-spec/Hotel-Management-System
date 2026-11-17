// electron/ipc/operations.js
// Declarative operation registry — one entry per exposed operation describing
// its access policy. This is the single source of truth for:
//   - which operations may run over a future LAN transport (`lan`)
//   - which roles a privileged operation requires (`roles`)
//   - operations that only make sense on the local machine (`electronCoupled`)
//
// DEFAULT POLICY: every channel is `lan:false` (deny on LAN) unless listed
// with lan:true. Phase 0 ships NO LAN transport — this table exists so the
// future dispatcher and today's capability guard share one list.

// Role sets
const STAFF = ['owner', 'manager', 'cashier', 'kitchen', 'bar'];
// WSTAFF = staff + waiter. Waiters run the order/KOT/BOT/table flow from the
// phone but get no billing, menu writes, stock writes, or table admin.
const WSTAFF = [...STAFF, 'waiter'];
const OMC = ['owner', 'manager', 'cashier'];
const OM = ['owner', 'manager'];
const OWNER = ['owner'];

// electronCoupled = uses local BrowserWindow / OS dialogs / printers / file
// pickers on the machine running the handler — meaningless or dangerous when
// invoked remotely.

const OPS = {
  // --- auth / session (LAN-sensitive; credentials on wire) ---
  'auth:login':            { lan: true,  roles: null },
  // PIN login over LAN: enabled for the waiter PWA — throttled server-side
  // (pinThrottleCheck) and the LAN hop is same-subnet by deployment. The
  // plaintext-PIN residual is documented in the audit; TLS remains the fix.
  'auth:loginWithPin':     { lan: true,  roles: null },
  'auth:checkSession':     { lan: true,  roles: null },
  'auth:hasPin':           { lan: true,  roles: null },
  'auth:isSetupComplete':  { lan: false },
  'auth:setup':            { lan: false },
  'auth:setPin':           { lan: false },                       // PIN write — host-local until TLS
  'auth:resetPin':         { lan: false },
  'auth:resetPassword':    { lan: false },
  'auth:getActiveUsers':   { lan: true,  roles: null },
  'auth:logout':           { lan: true,  roles: null },

  // --- orders / POS flow ---
  'orders:create':         { lan: true,  roles: WSTAFF },
  'orders:getById':        { lan: true,  roles: null },
  'orders:getActiveByTable': { lan: true, roles: null },
  'orders:getActiveQuickBill': { lan: true, roles: null },
  'orders:getHeld':        { lan: true,  roles: null },
  'orders:getTableOrders': { lan: true,  roles: null },
  'orders:getSentQuantities': { lan: true, roles: null },
  'orders:replaceItems':   { lan: true,  roles: WSTAFF, needsRevision: true },
  'orders:addItems':       { lan: true,  roles: WSTAFF },
  'orders:updateItem':     { lan: true,  roles: WSTAFF },
  'orders:removeItem':     { lan: true,  roles: WSTAFF },
  'orders:updateCustomer': { lan: true,  roles: WSTAFF },
  'orders:hold':           { lan: true,  roles: WSTAFF },
  'orders:unhold':         { lan: true,  roles: WSTAFF },
  'orders:requestBill':    { lan: true,  roles: WSTAFF },
  'orders:cancel':         { lan: true,  roles: WSTAFF },
  'orders:transfer':       { lan: true,  roles: OM },
  'orders:transferAll':    { lan: true,  roles: OM },

  // --- station tickets ---
  'kot:create':            { lan: true,  roles: WSTAFF, needsKey: true },
  'kot:getAll':            { lan: true,  roles: null },
  'kot:getHistory':        { lan: true,  roles: null },
  'kot:getPendingCount':   { lan: true,  roles: null },
  'kot:updateStatus':      { lan: true,  roles: ['kitchen', 'owner', 'manager'] },
  'kot:reprint':           { lan: true,  roles: WSTAFF },
  'bar:create':            { lan: true,  roles: WSTAFF, needsKey: true },
  'bar:getAll':            { lan: true,  roles: null },
  'bar:getHistory':        { lan: true,  roles: null },
  'bar:getPendingCount':   { lan: true,  roles: null },
  'bar:getBartenders':     { lan: true,  roles: null },
  'bar:updateStatus':      { lan: true,  roles: ['bar', 'owner', 'manager'] },
  'bar:reprint':           { lan: true,  roles: WSTAFF },

  // --- billing / money ---
  'billing:generateBill':  { lan: true,  roles: OMC, needsKey: true },
  'billing:getBill':       { lan: true,  roles: null },
  'billing:getBillByOrder': { lan: true, roles: null },
  'billing:getBilledOrder': { lan: true, roles: null },
  'billing:getByDateRange': { lan: true, roles: null },
  'billing:getTableBills': { lan: true,  roles: null },
  'billing:getRecent':     { lan: true,  roles: null },
  'billing:getTodayStats': { lan: true,  roles: null },
  'billing:getKitchenHistory': { lan: true, roles: null },
  'billing:getBarHistory': { lan: true,  roles: null },
  'billing:getKhataBills': { lan: true,  roles: OMC },
  'billing:getKhataSummary': { lan: true, roles: OMC },
  'billing:getKhataCollections': { lan: true, roles: OMC },
  'billing:getTableKhata': { lan: true,  roles: null },
  'billing:completePayment': { lan: true, roles: OMC, needsKey: true },
  'billing:collectKhata':  { lan: true,  roles: OMC, needsKey: true },
  'billing:cancelBill':    { lan: true,  roles: OMC },
  'billing:voidBill':      { lan: true,  roles: OWNER }, // PIN verified inside handler
  'billing:unvoidBill':    { lan: true,  roles: OWNER }, // PIN verified inside handler
  'billing:returnItems':   { lan: true,  roles: OWNER, needsKey: true }, // PIN verified inside handler
  'billing:getReturns':    { lan: true,  roles: OMC },
  'billing:printBill':     { lan: true,  roles: OMC, electronCoupled: true }, // executes on host — prints host-side
  'billing:testPrint':     { lan: false, electronCoupled: true },
  'billing:billToPDF':     { lan: false, electronCoupled: true },
  'billing:khataStatementToPDF': { lan: false, electronCoupled: true },
  'billing:getPrinters':   { lan: false, electronCoupled: true },
  'billing:getUpiQr':      { lan: true,  roles: null },

  // --- tables / floors ---
  'tables:getAll':         { lan: true,  roles: null },
  'tables:getFloors':      { lan: true,  roles: null },
  'tables:setStatus':      { lan: true,  roles: WSTAFF },
  'tables:add':            { lan: true,  roles: OM },
  'tables:update':         { lan: true,  roles: OM },
  'tables:delete':         { lan: true,  roles: OM },
  'tables:mergeGroup':     { lan: true,  roles: OM },
  'tables:unmerge':        { lan: true,  roles: OM },
  'tables:renameFloor':    { lan: true,  roles: OM },
  'tables:forceReset':     { lan: true,  roles: OM }, // PIN verified inside handler
  'tables:setWaiter':      { lan: true,  roles: OM },
    'tables:assignWaiter':    { lan: true,  roles: OM },

  // --- waiter tasks ---
  'waiterTasks:assign':    { lan: true,  roles: OM },
  'waiterTasks:list':      { lan: true,  roles: WSTAFF },
  'waiterTasks:update':    { lan: true,  roles: WSTAFF },
  'waiterTasks:complete':  { lan: true,  roles: WSTAFF },

  // --- menu ---
  'menu:getCategories':    { lan: true,  roles: null },
  'menu:getItems':         { lan: true,  roles: null },
  'menu:findByBarcode':    { lan: true,  roles: null },
  'menu:calculatePrice':   { lan: true,  roles: null },
  'menu:topItems':         { lan: true,  roles: null },
  'menu:getTiers':         { lan: true,  roles: null },
  'menu:getAllTiers':      { lan: true,  roles: null },
  'menu:getUnpriced':      { lan: true,  roles: null },
  'menu:addCategory':      { lan: true,  roles: OM },
  'menu:updateCategory':   { lan: true,  roles: OM },
  'menu:setCategoryRouting': { lan: true,  roles: OM },             // KOT/BOT station checkboxes
  'menu:deleteCategory':   { lan: true,  roles: OM },
  'menu:addItem':          { lan: true,  roles: STAFF },           // POS add-peg flow uses this
  'menu:updateItem':       { lan: true,  roles: STAFF },           // POS quick-edit uses this — price field is owner-gated inside the handler
  'menu:deleteItem':       { lan: true,  roles: OWNER },
  'menu:setPrice':         { lan: true,  roles: OWNER },           // price change — owner only
  'menu:setTier':          { lan: true,  roles: OWNER },           // tier/MRP price — owner only
  'menu:toggleAvailable':  { lan: true,  roles: STAFF },
  'menu:relinkItems':      { lan: true,  roles: OWNER },
  'menu:importPreview':    { lan: true,  roles: OWNER },           // stages price/name changes
  'menu:commitImport':     { lan: true,  roles: OWNER },           // bulk price write — owner only

  // --- inventory (writes manager+; reads open — POS needs them) ---
  'inventory:getAll':      { lan: true,  roles: null },
  'inventory:getCategories': { lan: true, roles: null },
  'inventory:getMovements': { lan: true, roles: null },
  'inventory:getCounterStatus': { lan: true, roles: null },
  'inventory:getStockPools': { lan: true, roles: null },
  'inventory:getLowStockCount': { lan: true, roles: null },
  'inventory:getLowCounterStockCount': { lan: true, roles: null },
  'inventory:add':         { lan: true,  roles: OM },
  'inventory:addBatch':    { lan: true,  roles: OM },
  'inventory:update':      { lan: true,  roles: STAFF },           // POS quick-edit stock flow
  'inventory:adjust':      { lan: true,  roles: OM },
  'inventory:setStock':    { lan: true,  roles: OM },
  'inventory:setStockBulk': { lan: true, roles: OM },
  'inventory:issueToCounter': { lan: true, roles: OM },
  'inventory:issueAllToPar': { lan: true, roles: OM },
  'inventory:returnToStore': { lan: true, roles: OM },
  'inventory:setCounterPar': { lan: true, roles: OM },
  'inventory:setPoolPriority': { lan: true, roles: OM },
  'inventory:delete':      { lan: true,  roles: OM },
  'inventory:zeroAll':     { lan: true,  roles: OM },

  // --- purchases / suppliers ---
  'purchases:getAll':      { lan: true,  roles: OM },
  'purchases:getById':     { lan: true,  roles: OM },
  'purchases:getSuppliers': { lan: true, roles: OMC },
  'purchases:lastRates':   { lan: true,  roles: OM },
  'purchases:soldSince':   { lan: true,  roles: OM },
  'purchases:create':      { lan: true,  roles: OM, needsKey: true },
  'purchases:update':      { lan: true,  roles: OM },
  'purchases:updateStatus': { lan: true, roles: OM },
  'purchases:updateTp':    { lan: true,  roles: OM },
  'purchases:delete':      { lan: true,  roles: OM },
  'purchases:addSupplier': { lan: true,  roles: OM },
  'purchases:updateSupplier': { lan: true, roles: OM },

  // --- customers / khata ---
  'customers:list':        { lan: true,  roles: null },
  'customers:search':      { lan: true,  roles: null },
  'customers:getById':     { lan: true,  roles: null },
  'customers:history':     { lan: true,  roles: OMC },
  'customers:create':      { lan: true,  roles: STAFF },
  'customers:update':      { lan: true,  roles: OMC },
  'customerGroups:list':   { lan: true,  roles: null },
  'customerGroups:listActive': { lan: true, roles: null },
  'customerGroups:create': { lan: true,  roles: OM },
  'customerGroups:update': { lan: true,  roles: OM },
  'customerGroups:deactivate': { lan: true, roles: OM },
  'customerGroups:reactivate': { lan: true, roles: OM },

  // --- expenses ---
  'expenses:getAll':       { lan: true,  roles: OMC },
  'expenses:getById':      { lan: true,  roles: OMC },
  'expenses:getSummary':   { lan: true,  roles: OMC },
  'expenses:getCategories': { lan: true, roles: OMC },
  'expenses:addCategory':  { lan: true,  roles: OMC },
  'expenses:create':       { lan: true,  roles: OMC, needsKey: true },
  'expenses:update':       { lan: true,  roles: OM },
  'expenses:updateStatus': { lan: true,  roles: OM },               // void path double-checked in handler
  'purchases:recordPayment': { lan: true, roles: OM, needsKey: true },
  'expenses:delete':       { lan: true,  roles: OM },
  'expenses:pickAttachment': { lan: false, electronCoupled: true },
  'expenses:openAttachment': { lan: false, electronCoupled: true },
  'expenses:removeAttachment': { lan: true, roles: OM },

  // --- recipes / import ---
  'recipes:listAll':       { lan: true,  roles: OM },
  'recipes:getForMenuItem': { lan: true, roles: null },
  'recipes:availability':  { lan: true,  roles: null },
  'recipes:preparable':    { lan: true,  roles: null },
  'recipes:cost':          { lan: true,  roles: OM },
  'recipes:theoretical':   { lan: true,  roles: OM },
  'recipes:upsert':        { lan: true,  roles: OM },
  'recipes:delete':        { lan: true,  roles: OM },
  'recipes:consume':       { lan: true,  roles: OM },
  'recipes:setExempt':     { lan: true,  roles: OM },
  'import:previewRawMaterials': { lan: true, roles: OM },
  'import:commitRawMaterials': { lan: true, roles: OM },
  'import:previewRecipes': { lan: true,  roles: OM },
  'import:commitRecipes':  { lan: true,  roles: OM },
  'import:previewTP':      { lan: true,  roles: OM },
  'import:commitTP':       { lan: true,  roles: OM },
  'import:previewOpeningStock': { lan: true, roles: OM },
  'import:pickFile':       { lan: false, electronCoupled: true },
  'import:ocrImage':       { lan: false, electronCoupled: true },

  // --- transfers ---
  'transfers:list':        { lan: true,  roles: OM },
  'transfers:detail':      { lan: true,  roles: OM },
  'transfers:report':      { lan: true,  roles: OM },
  'transfers:listReceivers': { lan: true, roles: OM },
  'transfers:addReceiver': { lan: true,  roles: OM },
  'transfers:create':      { lan: true,  roles: OM, needsKey: true },
  'transfers:cancel':      { lan: true,  roles: OM },

  // --- excise / reports / tax / ledger ---
  'excise:getDailyRegister': { lan: true, roles: OM },
  'excise:getChatai':      { lan: true,  roles: OM },
  'excise:getMonthlyStatement': { lan: true, roles: OM },
  'excise:getLitreStatement': { lan: true, roles: OM },
  'excise:getFLR4':        { lan: true,  roles: OM },
  'excise:getDateRange':   { lan: true,  roles: OM },
  'excise:scmSalesPreview': { lan: true, roles: OM },
  'excise:exportScmSales': { lan: true,  roles: OM },
  'excise:exportDailyPDF': { lan: false, electronCoupled: true },
  'excise:exportChataiPDF': { lan: false, electronCoupled: true },
  'excise:exportMonthlyPDF': { lan: false, electronCoupled: true },
  'excise:exportLitrePDF': { lan: false, electronCoupled: true },
  'excise:exportFLR4PDF':  { lan: false, electronCoupled: true },
  'excise:print':          { lan: false, electronCoupled: true },
  'reports:dashboard':     { lan: true,  roles: OMC },
  'reports:endOfDay':      { lan: true,  roles: OMC },
  'reports:salesByDate':   { lan: true,  roles: OMC },
  'reports:topProducts':   { lan: true,  roles: OMC },
  'reports:categoryRevenue': { lan: true, roles: OMC },
  'reports:paymentMethods': { lan: true, roles: OMC },
  'reports:rateChanges':   { lan: true,  roles: OM },
  'reports:inventoryValue': { lan: true, roles: OM },
  'reports:liquorMargin':  { lan: true,  roles: OM },
  'reports:exportCSV':     { lan: true,  roles: OMC },
  'reports:vat':           { lan: true,  roles: OMC },
  'reports:tpSales':       { lan: true,  roles: OMC },
  'reports:recipeConsumption': { lan: true, roles: OMC },
  'reports:waiterPayments': { lan: true, roles: OMC },
  'ledger:altSummary':     { lan: true,  roles: OM },
  'tax:listProfiles':      { lan: true,  roles: OM },
  'tax:compute':           { lan: true,  roles: null },
  'tax:resolveRate':       { lan: true,  roles: null },
  'tax:createProfile':     { lan: true,  roles: OWNER },           // system setting — owner only
  'tax:updateProfile':     { lan: true,  roles: OWNER },
  'tax:deleteProfile':     { lan: true,  roles: OWNER },
  'tax:setCategoryProfile': { lan: true, roles: OWNER },

  // --- docs / help ---
  'docs:pdf':              { lan: false, electronCoupled: true },
  'docs:print':            { lan: false, electronCoupled: true },
  'docs:printThermal':     { lan: false, electronCoupled: true },
  'docs:printThermalDirect': { lan: false, electronCoupled: true },
  'docs:saveCsv':          { lan: false, electronCoupled: true },
  'docs:saveXlsx':         { lan: false, electronCoupled: true },
  'help:getAboutInfo':     { lan: true,  roles: null },
  'help:getSupportInfo':   { lan: true,  roles: null },
  'help:getDocumentation': { lan: false },                        // file read — host-local
  'help:getDiagnostics':   { lan: false },                        // exposes db path / host info

  // --- settings ---
  'settings:get':          { lan: true,  roles: null },
  'settings:getAll':       { lan: true,  roles: null },
  'settings:set':          { lan: true,  roles: null },            // key-scoped protection inside handler
  'settings:setMany':      { lan: true,  roles: null },            // key-scoped protection inside handler
  'settings:verifyPin':    { lan: false },                         // PIN on wire — host-local until TLS
  'settings:setNonTpHidden': { lan: false },                       // PIN gate — host-local
  'settings:setAltLedgerVisible': { lan: false },                  // PIN gate — host-local

  // --- shifts ---
  'shifts:getCurrent':     { lan: true,  roles: null },
  'shifts:getById':        { lan: true,  roles: null },
  'shifts:getHistory':     { lan: true,  roles: OMC },
  'shifts:getStats':       { lan: true,  roles: OMC },
  'shifts:lastFloat':      { lan: true,  roles: OMC },
  'shifts:open':           { lan: true,  roles: OMC },
  'shifts:close':          { lan: true,  roles: OMC },

  // --- users (privileged) --- account administration is owner-only;
  // a manager must never promote themselves or reset an owner's password.
  'users:getAll':          { lan: true,  roles: OM },
  'users:add':             { lan: true,  roles: OWNER },
  'users:update':          { lan: true,  roles: OWNER },
  'users:toggleActive':    { lan: true,  roles: OWNER },
  'users:resetPassword':   { lan: true,  roles: OWNER },

  // --- backup / admin (host-only, dangerous) ---
  'backup:getInfo':        { lan: false, electronCoupled: true },
  'backup:create':         { lan: false, electronCoupled: true },
  'backup:list':           { lan: false, electronCoupled: true },
  'backup:exportToFolder': { lan: false, electronCoupled: true, roles: OWNER },// full-DB exfil
  'backup:restore':        { lan: false, electronCoupled: true, roles: OWNER },// replaces all data
  'backup:deleteBackup':   { lan: false, electronCoupled: true, roles: OWNER },
  'db:health':             { lan: false, electronCoupled: true },           // Settings health chip — size + flush ms
  'admin:resetPreview':    { lan: false, roles: OWNER },
  'admin:resetData':       { lan: false, roles: OWNER },                      // PIN check inside too
  // Periodic data cycle — status is open (dashboard banner needs it for any
  // signed-in user); config + run are owner-only and PIN-gated inside.
  'cycle:status':          { lan: false },
  'cycle:setConfig':       { lan: false, roles: OWNER },                      // PIN inside
  'cycle:run':             { lan: false, roles: OWNER, electronCoupled: true }, // PIN inside, touches files

  // --- license / registry / misc (host-local) ---
  'license:getStatus':     { lan: false },
  'license:getMachineId':  { lan: false },
  'license:activate':      { lan: false },
  'registry:getSettings':  { lan: false },
  'registry:saveSettings': { lan: false },
  'registry:restoreSettings': { lan: false },
  'debug:log':             { lan: true,  roles: null },
  'app:openExternal':      { lan: false, electronCoupled: true },

  'lan:hostInfo':          { lan: true,  roles: null },
  // --- LAN control (usable remotely so maintenance can be toggled back) ---
  'lan:setMaintenance':    { lan: true,  roles: OWNER },
  'lan:maintenanceStatus': { lan: true,  roles: null },
  'lan:discoverPeers':     { lan: true,  roles: null },
  'lan:listDevices':       { lan: true,  roles: OM },
  'lan:revokeDevice':      { lan: true,  roles: OM },
  'lan:unrevokeDevice':    { lan: true,  roles: OM },
  // Mode config is strictly per-machine — remote callers must never read or
  // flip this PC's role (a client couldn't even receive the reply anyway).
  'lan:getModeConfig':     { lan: false, roles: null },
  'lan:setMode':           { lan: false, roles: OWNER },
};

// Policy lookup — unregistered channels default to LAN-deny + no role gate.
// Role enforcement is applied in Phase 0 only for channels whose handler
// calls `deniedFor(channel)`; the `roles` column is documentation for the rest
// until the LAN dispatcher consumes it.
function getOpPolicy(channel) {
  return OPS[channel] || { lan: false, roles: null };
}

module.exports = { OPS, getOpPolicy };
