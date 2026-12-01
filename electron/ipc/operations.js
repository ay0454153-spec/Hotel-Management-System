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
  'auth:isSetupComplete':  { lan: true },
  'auth:setup':            { lan: false },
  'auth:setPin':           { lan: false },                       // PIN write — host-local until TLS
  'auth:resetPin':         { lan: false },
  'auth:resetPassword':    { lan: false },
  'auth:getActiveUsers':   { lan: true,  roles: null },
  'auth:logout':           { lan: true,  roles: null },
  'auth:getMyPerms':       { lan: true,  roles: null }, // actor's own resolved map — no perm needed

  // --- orders / POS flow ---
  'orders:create':         { lan: true,  roles: WSTAFF, perm: 'pos.order' },
  'orders:getById':        { lan: true,  roles: null },
  'orders:getActiveByTable': { lan: true, roles: null },
  'orders:getActiveQuickBill': { lan: true, roles: null },
  'orders:getHeld':        { lan: true,  roles: null },
  'orders:getTableOrders': { lan: true,  roles: null },
  'orders:getSentQuantities': { lan: true, roles: null },
  'orders:statusOf':       { lan: true,  roles: null },
  'orders:replaceItems':   { lan: true,  roles: WSTAFF, needsRevision: true, perm: 'pos.order' },
  'orders:addItems':       { lan: true,  roles: WSTAFF, perm: 'pos.order' },
  'orders:updateItem':     { lan: true,  roles: WSTAFF, perm: 'pos.order' },
  'orders:removeItem':     { lan: true,  roles: WSTAFF, perm: 'pos.order' },
  'orders:updateCustomer': { lan: true,  roles: WSTAFF, perm: 'pos.order' },
  'orders:hold':           { lan: true,  roles: WSTAFF, perm: 'pos.hold_transfer' },
  'orders:unhold':         { lan: true,  roles: WSTAFF, perm: 'pos.hold_transfer' },
  'orders:requestBill':    { lan: true,  roles: WSTAFF, perm: 'pos.order' },
  'orders:cancel':         { lan: true,  roles: WSTAFF, perm: 'pos.cancel_order' },
  'orders:transfer':       { lan: true,  roles: OM, perm: 'pos.hold_transfer' },
  'orders:transferAll':    { lan: true,  roles: OM, perm: 'pos.hold_transfer' },
  'orders:moveLines':      { lan: true,  roles: OMC, perm: 'pos.hold_transfer' },              // split/merge lines between orders

  // --- station tickets ---
  'kot:create':            { lan: true,  roles: WSTAFF, needsKey: true, perm: 'pos.kot_bot' },
  'kot:getAll':            { lan: true,  roles: null },
  'kot:getHistory':        { lan: true,  roles: null },
  'kot:getPendingCount':   { lan: true,  roles: null },
  'kot:updateStatus':      { lan: true,  roles: ['kitchen', 'owner', 'manager'], perm: 'service.status' },
  'kot:reprint':           { lan: true,  roles: WSTAFF, perm: 'pos.kot_bot' },
  'bar:create':            { lan: true,  roles: WSTAFF, needsKey: true, perm: 'pos.kot_bot' },
  'bar:getAll':            { lan: true,  roles: null },
  'bar:getHistory':        { lan: true,  roles: null },
  'bar:getPendingCount':   { lan: true,  roles: null },
  'bar:getBartenders':     { lan: true,  roles: null },
  'bar:updateStatus':      { lan: true,  roles: ['bar', 'owner', 'manager'], perm: 'service.status' },
  'bar:reprint':           { lan: true,  roles: WSTAFF, perm: 'pos.kot_bot' },

  // --- billing / money ---
  'billing:generateBill':  { lan: true,  roles: OMC, needsKey: true, perm: 'pos.pay' },
  'billing:getBill':       { lan: true,  roles: null },
  'billing:getBillByOrder': { lan: true, roles: null },
  'billing:getBilledOrder': { lan: true, roles: null },
  'billing:getByDateRange': { lan: true, roles: null },
  'billing:getTableBills': { lan: true,  roles: null },
  'billing:getRecent':     { lan: true,  roles: null },
  'billing:getTodayStats': { lan: true,  roles: null },
  'billing:getKitchenHistory': { lan: true, roles: null },
  'billing:getBarHistory': { lan: true,  roles: null },
  'billing:getKhataBills': { lan: true,  roles: OMC, perm: 'pos.khata' },
  'billing:getKhataSummary': { lan: true, roles: OMC, perm: 'pos.khata' },
  'billing:getKhataCollections': { lan: true, roles: OMC, perm: 'pos.khata' },
  'billing:getTableKhata': { lan: true,  roles: null },
  'billing:completePayment': { lan: true, roles: OMC, needsKey: true, perm: 'pos.pay' },
  'lodging:chargeableStays': { lan: true, roles: null },
  'lodging:chargeBillToRoom': { lan: true, roles: OMC, needsKey: true, perm: 'pos.pay' },
  'lodging:postingStatus': { lan: true, roles: null },
  'lodging:listPostings': { lan: true, roles: null },
  'lodgingLink:status': { lan: true, roles: null },
  'lodgingLink:set': { lan: false, roles: OWNER },
  'lodgingLink:clear': { lan: false, roles: OWNER },
  'billing:collectKhata':  { lan: true,  roles: OMC, needsKey: true, perm: 'pos.khata' },
  'billing:cancelBill':    { lan: true,  roles: OMC, perm: 'order.cancel_billed' },
  'billing:voidBill':      { lan: true,  roles: OWNER, perm: 'bill.void' }, // PIN verified inside handler
  'billing:unvoidBill':    { lan: true,  roles: OWNER, perm: 'bill.void' }, // PIN verified inside handler
  'billing:returnItems':   { lan: true,  roles: OWNER, needsKey: true, perm: 'bill.return' }, // PIN verified inside handler
  'billing:getReturns':    { lan: true,  roles: OMC },
  'billing:updatePaymentMethod': { lan: true, roles: OMC, perm: 'billing.method_edit' },         // EOD payment-method correction
  'billing:getPaymentCorrections': { lan: true, roles: OMC },       // corrections audit list
  'billing:applyBillDiscount': { lan: true, roles: OMC, perm: 'pos.discount' },
  'billing:getAuditTrail': { lan: true,  roles: OMC },
  'billing:previewReceipt': { lan: true, electronCoupled: true },  // preview window — host-local
  'billing:printBill':     { lan: true,  roles: OMC, electronCoupled: true, perm: 'pos.pay' }, // executes on host — prints host-side
  'billing:testPrint':     { lan: true, electronCoupled: true },
  'billing:previewReceipt': { lan: false, electronCoupled: true },
  'billing:billToPDF':     { lan: true, electronCoupled: true },
  'billing:khataStatementToPDF': { lan: true, electronCoupled: true },
  'billing:getPrinters':   { lan: false, electronCoupled: true },
  'billing:getUpiQr':      { lan: true,  roles: null },

  // --- tables / floors ---
  'tables:getAll':         { lan: true,  roles: null },
  'tables:getFloors':      { lan: true,  roles: null },
  'tables:setStatus':      { lan: true,  roles: WSTAFF, perm: 'pos.order' },
  'tables:add':            { lan: true,  roles: OM, perm: 'tables.admin' },
  'tables:update':         { lan: true,  roles: OM, perm: 'tables.admin' },
  'tables:delete':         { lan: true,  roles: OM, perm: 'tables.admin' }, // PIN inside handler
  'tables:mergeGroup':     { lan: true,  roles: OM, perm: 'tables.admin' },
  'tables:unmerge':        { lan: true,  roles: OM, perm: 'tables.admin' },
  'tables:renameFloor':    { lan: true,  roles: OM },   // Manage-areas rename — OM gate only, no extra perm (was silently dropping renames for managers without tables.admin)
  'tables:forceReset':     { lan: true,  roles: OM, perm: 'tables.admin' }, // PIN verified inside handler
  'tables:setWaiter':      { lan: true,  roles: OM, perm: 'tables.admin' },
    'tables:assignWaiter':    { lan: true,  roles: OM, perm: 'tables.admin' },

  // --- waiter tasks ---
  'waiterTasks:assign':    { lan: true,  roles: OM, perm: 'tasks.manage' },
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
  'menu:addCategory':      { lan: true,  roles: OM, perm: 'menu.categories' },
  'menu:updateCategory':   { lan: true,  roles: OM, perm: 'menu.categories' },
  'menu:setCategoryRouting': { lan: true, roles: OM, perm: 'menu.categories' },       // KOT/BOT station checkboxes
  'menu:deleteCategory':   { lan: true,  roles: OM, perm: 'menu.categories' },
  'menu:addItem':          { lan: true,  roles: STAFF, perm: 'menu.edit' },           // POS add-peg flow uses this
  'menu:updateItem':       { lan: true,  roles: STAFF, perm: 'menu.edit' },           // POS quick-edit uses this — price field is owner-gated inside the handler
  'menu:deleteItem':       { lan: true,  roles: OWNER, perm: 'menu.delete' },
  'menu:setPrice':         { lan: true,  roles: OWNER, perm: 'menu.price' },           // price change — owner only
  'menu:setTier':          { lan: true,  roles: OWNER, perm: 'menu.price' },           // tier/MRP price — owner only
  'menu:getLinked':        { lan: true,  roles: null },
  'menu:toggleAvailable':  { lan: true,  roles: STAFF, perm: 'menu.edit' },
  'menu:relinkItems':      { lan: true,  roles: OWNER, perm: 'menu.relink' },
  'menu:importPreview':    { lan: true,  roles: OWNER, perm: 'menu.import' },           // stages price/name changes
  'menu:commitImport':     { lan: true,  roles: OWNER, perm: 'menu.import' },           // bulk price write — owner only

  // --- inventory (writes manager+; reads open — POS needs them) ---
  'inventory:getAll':      { lan: true,  roles: null },
  'inventory:getCategories': { lan: true, roles: null },
  'inventory:getMovements': { lan: true, roles: null },
  'inventory:getCounterStatus': { lan: true, roles: null },
  'inventory:getStockPools': { lan: true, roles: null },
  'inventory:getLowStockCount': { lan: true, roles: null },
  'inventory:getLowCounterStockCount': { lan: true, roles: null },
  'inventory:add':         { lan: true,  roles: OM, perm: 'stock.create' },
  'inventory:addBatch':    { lan: true,  roles: OM, perm: 'stock.create' },
  'inventory:update':      { lan: true,  roles: STAFF, perm: 'stock.edit' },           // POS quick-edit stock flow — mrp/commission owner-gated inside
  'inventory:adjust':      { lan: true,  roles: OM, perm: 'stock.adjust' },
  'inventory:setStock':    { lan: true,  roles: OM, perm: 'stock.set' },
  'inventory:setStockBulk': { lan: true, roles: OM, perm: 'stock.set' },
  // roles:STAFF (was OM) — the stock.issue perm key is the real gate, so a
  // per-user grant to cashier/bar actually reaches the handler. Waiters stay
  // out: stock movement is a back-bar job.
  'inventory:issueToCounter': { lan: true, roles: STAFF, perm: 'stock.issue' },
  'inventory:issueAllToPar': { lan: true, roles: STAFF, perm: 'stock.issue' },
  'inventory:returnToStore': { lan: true, roles: STAFF, perm: 'stock.issue' },
  'inventory:setCounterPar': { lan: true, roles: STAFF, perm: 'stock.issue' },
  'inventory:setPoolPriority': { lan: true, roles: OM, perm: 'stock.pool' },
  // Pool re-tag (mark_ntp/mark_tp markers) — same gate as sell-order: pool
  // attribution changes excise figures, so staff can't self-grant it.
  'inventory:markPool':    { lan: true, roles: OM, perm: 'stock.pool' },
  'inventory:delete':      { lan: true,  roles: OM, perm: 'stock.delete' }, // PIN inside handler
  'inventory:zeroAll':     { lan: true,  roles: OM, perm: 'stock.zero' },   // PIN inside handler

  // --- purchases / suppliers ---
  'purchases:getAll':      { lan: true,  roles: OM, perm: ['screen.purchases', 'screen.purchase_history', 'screen.suppliers'] },  // shared read: Purchases entry, History, Suppliers
  'purchases:getById':     { lan: true,  roles: OM, perm: ['screen.purchases', 'screen.purchase_history'] },
  'purchases:getSuppliers': { lan: true, roles: OMC },             // shared: purchases + expenses + transfers
  'purchases:supplierScopes': { lan: true, roles: OMC },           // vendor kitchen/bar flags — order pickers
  'purchases:lastRates':   { lan: true,  roles: OM, perm: ['screen.purchases', 'screen.suppliers'] },
  'purchases:soldSince':   { lan: true,  roles: OM, perm: ['screen.purchases', 'screen.suppliers'] },
  'purchases:lastOrderItems': { lan: true, roles: OM, perm: 'screen.purchases' },
  'purchases:create':      { lan: true,  roles: OM, needsKey: true, perm: 'screen.purchases' },
  'purchases:update':      { lan: true,  roles: OM, perm: 'screen.purchases' },
  'purchases:updateStatus': { lan: true, roles: OM, perm: 'purchases.confirm' },
  'purchases:updateTp':    { lan: true,  roles: OM, perm: 'purchases.edit_tp' },
  'purchases:kitchenBuy':  { lan: true,  roles: OM, perm: 'screen.kitchen_stock' },
  'purchases:delete':      { lan: true,  roles: OM, perm: 'purchases.edit_tp' },
  'purchases:addSupplier': { lan: true,  roles: OM, perm: 'screen.purchases' },
  'purchases:updateSupplier': { lan: true, roles: OM, perm: 'screen.purchases' },
  'purchases:deleteSupplier': { lan: true, roles: OM, perm: 'screen.suppliers' },
  'purchases:mergeSupplier': { lan: true, roles: OM, perm: 'screen.suppliers' },
  'purchases:listSupplierDues': { lan: true, roles: OMC },
  'purchases:addSupplierDue': { lan: true, roles: OM, perm: 'screen.suppliers' },
  'purchases:cancelSupplierDue': { lan: true, roles: OM, perm: 'screen.suppliers' },
  'purchases:listSupplierPayments': { lan: true, roles: OMC },
  'purchases:recordSupplierPayment': { lan: true, roles: OM, perm: 'screen.suppliers' },
  'purchases:voidSupplierPayment': { lan: true, roles: OM, perm: 'screen.suppliers' },

  // --- customers / khata ---
  'customers:list':        { lan: true,  roles: null },
  'customers:search':      { lan: true,  roles: null },
  'customers:getById':     { lan: true,  roles: null },
  'customers:history':     { lan: true,  roles: OMC, perm: 'pos.khata' },
  'customers:create':      { lan: true,  roles: STAFF, perm: 'pos.order' },
  'customers:update':      { lan: true,  roles: OMC, perm: 'pos.khata' },
  'customerGroups:list':   { lan: true,  roles: null },
  'customerGroups:listActive': { lan: true, roles: null },
  'customerGroups:create': { lan: true,  roles: OM, perm: 'pos.khata' },
  'customerGroups:update': { lan: true,  roles: OM, perm: 'pos.khata' },
  'customerGroups:deactivate': { lan: true, roles: OM, perm: 'pos.khata' },
  'customerGroups:reactivate': { lan: true, roles: OM, perm: 'pos.khata' },

  // --- expenses ---
  'expenses:getAll':       { lan: true,  roles: OMC, perm: 'screen.expenses' },
  'expenses:getById':      { lan: true,  roles: OMC, perm: 'screen.expenses' },
  'expenses:getSummary':   { lan: true,  roles: OMC, perm: 'screen.expenses' },
  'expenses:getCategories': { lan: true, roles: OMC, perm: 'screen.expenses' },
  'expenses:addCategory':  { lan: true,  roles: OMC, perm: 'screen.expenses' },
  'expenses:create':       { lan: true,  roles: OMC, needsKey: true, perm: 'screen.expenses' },
  'expenses:update':       { lan: true,  roles: OM, perm: 'expenses.edit' },
  'expenses:updateStatus': { lan: true,  roles: OM, perm: 'expenses.edit' },               // void path double-checked in handler
  'purchases:recordPayment': { lan: true, roles: OM, needsKey: true, perm: 'purchases.pay' },
  'expenses:templates':    { lan: true,  roles: OMC },
  'expenses:delete':       { lan: true,  roles: OM, perm: 'expenses.edit' }, // PIN inside handler
  'expenses:pickAttachment': { lan: false, electronCoupled: true },
  'expenses:openAttachment': { lan: false, electronCoupled: true },
  'expenses:removeAttachment': { lan: true, roles: OM, perm: 'expenses.edit' },

  // --- recipes / import ---
  'recipes:listAll':       { lan: true,  roles: OM, perm: 'screen.recipes' },
  'recipes:getForMenuItem': { lan: true, roles: null },
  'recipes:availability':  { lan: true,  roles: null },
  'recipes:preparable':    { lan: true,  roles: null },
  'recipes:cost':          { lan: true,  roles: OM, perm: 'screen.recipes' },
  'recipes:theoretical':   { lan: true,  roles: OM, perm: 'screen.recipes' },
  'recipes:upsert':        { lan: true,  roles: OM, perm: 'recipes.edit' },
  'recipes:delete':        { lan: true,  roles: OM, perm: 'recipes.edit' },
  'recipes:consume':       { lan: true,  roles: OM, perm: 'recipes.edit' },
  'recipes:setExempt':     { lan: true,  roles: OM, perm: 'recipes.edit' },
  'import:previewRawMaterials': { lan: true, roles: OM, perm: 'screen.import' },
  'import:commitRawMaterials': { lan: true, roles: OM, perm: 'screen.import' },
  'import:previewRecipes': { lan: true,  roles: OM, perm: 'screen.import' },
  'import:commitRecipes':  { lan: true,  roles: OM, perm: 'screen.import' },
  'import:previewTP':      { lan: true,  roles: OM, perm: 'screen.import' },
  'import:commitTP':       { lan: true,  roles: OM, perm: 'screen.import' },
  'import:previewOpeningStock': { lan: true, roles: OM, perm: 'screen.import' },
  'import:pickFile':       { lan: false, electronCoupled: true },
  'import:ocrImage':       { lan: false, electronCoupled: true },

  // --- transfers ---
  'transfers:list':        { lan: true,  roles: OM, perm: 'transfers.manage' },
  'transfers:detail':      { lan: true,  roles: OM, perm: 'transfers.manage' },
  'transfers:report':      { lan: true,  roles: OM, perm: 'transfers.manage' },
  'transfers:listReceivers': { lan: true, roles: OM, perm: 'transfers.manage' },
  'transfers:addReceiver': { lan: true,  roles: OM, perm: 'transfers.manage' },
  'transfers:create':      { lan: true,  roles: OM, needsKey: true, perm: 'transfers.manage' },
  'transfers:cancel':      { lan: true,  roles: OM, perm: 'transfers.manage' },

  // --- excise / reports / tax / ledger ---
  'excise:getDailyRegister': { lan: true, roles: OM, perm: 'screen.excise' },
  'excise:getChatai':      { lan: true,  roles: OM, perm: 'screen.excise' },
  'excise:getMonthlyStatement': { lan: true, roles: OM, perm: 'screen.excise' },
  'excise:getLitreStatement': { lan: true, roles: OM, perm: 'screen.excise' },
  'excise:getFLR4':        { lan: true,  roles: OM, perm: 'screen.excise' },
  'excise:getDateRange':   { lan: true,  roles: OM, perm: 'screen.excise' },
  'excise:scmSalesPreview': { lan: true, roles: OM, perm: 'screen.excise' },
  'excise:exportScmSales': { lan: true,  roles: OM, perm: 'screen.excise' },
  'excise:exportDailyPDF': { lan: true, electronCoupled: true },
  'excise:exportChataiPDF': { lan: true, electronCoupled: true },
  'excise:exportMonthlyPDF': { lan: true, electronCoupled: true },
  'excise:exportLitrePDF': { lan: true, electronCoupled: true },
  'excise:exportFLR4PDF':  { lan: true, electronCoupled: true },
  'excise:exportXlsx':     { lan: true, electronCoupled: true },
  'excise:print':          { lan: true, electronCoupled: true },
  // Himachal excise module — reads share the excise screen gate; mutations
  // get their own keys so an owner can PIN-flag them per user.
  'excise:hpDashboard':    { lan: true, roles: OM, perm: 'screen.excise' },
  'excise:hpDaily':        { lan: true, roles: OM, perm: 'screen.excise' },
  'excise:hpFormE':        { lan: true, roles: OM, perm: 'screen.excise' },
  'excise:hpPurchases':    { lan: true, roles: OM, perm: 'screen.excise' },
  'excise:hpSales':        { lan: true, roles: OM, perm: 'screen.excise' },
  'excise:hpAdjustments':  { lan: true, roles: OM, perm: 'screen.excise' },
  'excise:hpQuota':        { lan: true, roles: OM, perm: 'screen.excise' },
  'excise:hpDailyClosing': { lan: true, roles: OM, perm: 'screen.excise' },
  'excise:hpValidateMonth': { lan: true, roles: OM, perm: 'screen.excise' },
  'excise:hpAudit':        { lan: true, roles: OM, perm: 'screen.excise' },
  'excise:hpSaveQuota':    { lan: true, roles: OM, perm: 'excise.settings' },
  'excise:hpFinalizeMonth': { lan: true, roles: OM, perm: 'excise.finalize' },
  'excise:hpPrint':        { lan: true, electronCoupled: true },
  'excise:hpExportPdf':    { lan: true, electronCoupled: true },
  'reports:dashboard':     { lan: true,  roles: OMC, perm: 'screen.reports' },
  'reports:endOfDay':      { lan: true,  roles: OMC, perm: 'screen.reports' },
  'reports:salesByDate':   { lan: true,  roles: OMC, perm: 'screen.reports' },
  'reports:topProducts':   { lan: true,  roles: OMC, perm: 'screen.reports' },
  'reports:categoryRevenue': { lan: true, roles: OMC, perm: 'screen.reports' },
  'reports:paymentMethods': { lan: true, roles: OMC, perm: 'screen.reports' },
  'reports:rateChanges':   { lan: true,  roles: OM, perm: 'reports.financial' },
  'reports:inventoryValue': { lan: true, roles: OM, perm: 'reports.financial' },
  'reports:liquorMargin':  { lan: true,  roles: OM, perm: 'reports.financial' },
  'reports:projectedMargin': { lan: true, roles: OM, perm: 'reports.financial' },

  'reports:vat':           { lan: true,  roles: OMC, perm: 'screen.reports' },
  'reports:waiterTables':  { lan: true,  roles: OMC, perm: 'screen.reports' },
  'reports:tpSales':       { lan: true,  roles: OMC, perm: 'screen.reports' },
  'reports:recipeConsumption': { lan: true, roles: OMC, perm: 'screen.reports' },
  'reports:waiterPayments': { lan: true, roles: OMC, perm: 'screen.reports' },
  'reports:gstSummary':    { lan: true,  roles: OM, perm: 'reports.financial' },
  'reports:voidedBills':   { lan: true,  roles: OM, perm: 'reports.financial' },
  'reports:wastage':       { lan: true,  roles: OM, perm: 'reports.financial' },
  'reports:kitchenConsumption': { lan: true, roles: OMC, perm: 'screen.reports' },
  'ledger:altSummary':     { lan: true,  roles: OM, perm: 'view.alt_ledger' },
  'tax:listProfiles':      { lan: true,  roles: OM, perm: 'screen.settings' },
  'tax:compute':           { lan: true,  roles: null },
  'tax:resolveRate':       { lan: true,  roles: null },
  'tax:createProfile':     { lan: true,  roles: OWNER, perm: 'settings.sensitive' },           // system setting — owner only
  'tax:updateProfile':     { lan: true,  roles: OWNER, perm: 'settings.sensitive' },
  'tax:deleteProfile':     { lan: true,  roles: OWNER, perm: 'settings.sensitive' },
  'tax:setCategoryProfile': { lan: true, roles: OWNER, perm: 'settings.sensitive' },

  // --- docs / help ---
  'docs:pdf':              { lan: true, electronCoupled: true },
  'docs:print':            { lan: true, electronCoupled: true },
  'docs:printThermal':     { lan: true, electronCoupled: true },
  'docs:printThermalDirect': { lan: true, electronCoupled: true }, // nashik direct-80mm
  'docs:saveCsv':          { lan: true, electronCoupled: true },
  'docs:saveXlsx':         { lan: true, electronCoupled: true },
  'help:getAboutInfo':     { lan: true,  roles: null },
  'help:getSupportInfo':   { lan: true,  roles: null },
  'help:getDocumentation': { lan: true },                        // file read — host-local
  'help:getDiagnostics':   { lan: true },                        // exposes db path / host info

  // --- settings ---
  'settings:get':          { lan: true,  roles: null },
  'settings:getAll':       { lan: true,  roles: null },
  'settings:set':          { lan: true,  roles: null },            // key-scoped protection inside handler
  'settings:setMany':      { lan: true,  roles: null },            // key-scoped protection inside handler
  'settings:verifyPin':    { lan: true },                         // PIN on wire — host-local until TLS
  'settings:setNonTpHidden': { lan: true, perm: 'view.non_tp' },    // PIN gate — host-local
  'settings:setAltLedgerVisible': { lan: true, perm: 'view.alt_ledger' }, // PIN gate — host-local
  'settings:hasTxnPin':   { lan: true },                          // status only — never the hash
  'settings:setTxnPin':   { lan: true, roles: OWNER },            // owner login PIN checked inside

  // --- shifts ---
  'shifts:getCurrent':     { lan: true,  roles: null },
  'shifts:getById':        { lan: true,  roles: null },
  'shifts:getHistory':     { lan: true,  roles: OMC, perm: 'pos.shift' },
  'shifts:getStats':       { lan: true,  roles: OMC, perm: 'pos.shift' },
  'shifts:lastFloat':      { lan: true,  roles: OMC, perm: 'pos.shift' },
  'shifts:open':           { lan: true,  roles: OMC, perm: 'pos.shift' },
  'shifts:close':          { lan: true,  roles: OMC, perm: 'pos.shift' },

  // --- users (privileged) --- account administration is owner-only;
  // a manager must never promote themselves or reset an owner's password.
  'users:getAll':          { lan: true,  roles: OM, perm: 'screen.users' },
  'users:listStaff':       { lan: true,  roles: WSTAFF },                 // roster-lite for pickers — not the admin list
  'users:add':             { lan: true,  roles: OWNER, perm: 'users.admin' },
  'users:update':          { lan: true,  roles: OWNER, perm: 'users.admin' },
  'users:toggleActive':    { lan: true,  roles: OWNER, perm: 'users.admin' },
  'users:resetPassword':   { lan: true,  roles: OWNER, perm: 'users.admin' },
  'users:getPermissionCatalog': { lan: true, perm: 'users.admin' },
  'users:setPermissions':  { lan: true, perm: 'users.admin' },

  // --- backup / admin (host-only, dangerous) ---
  'backup:getInfo':        { lan: false, electronCoupled: true, perm: 'screen.backup' },
  'backup:create':         { lan: false, electronCoupled: true, perm: 'backup.create' },
  'backup:list':           { lan: false, electronCoupled: true, perm: 'screen.backup' },
  'backup:exportToFolder': { lan: false, electronCoupled: true, roles: OWNER, perm: 'backup.export' },// full-DB exfil
  'backup:restore':        { lan: false, electronCoupled: true, roles: OWNER, perm: 'backup.restore' },// replaces all data
  'backup:deleteBackup':   { lan: false, electronCoupled: true, roles: OWNER, perm: 'backup.export' },
  'db:health':             { lan: true, electronCoupled: true },           // Settings health chip — size + flush ms
  'admin:resetPreview':    { lan: false, roles: OWNER, perm: 'data.reset' },
  'admin:resetData':       { lan: false, roles: OWNER, perm: 'data.reset' },  // PIN check inside too
  // Periodic data cycle — status is open (dashboard banner needs it for any
  // signed-in user); config + run are owner-only and PIN-gated inside.
  'cycle:status':          { lan: true },
  'cycle:setConfig':       { lan: true, roles: OWNER, perm: 'data.reset' }, // PIN inside
  'cloud:getStatus':       { lan: true, roles: OM },
  'cloud:pair':            { lan: false, roles: OWNER },
  'cloud:unpair':          { lan: false, roles: OWNER },
  'cloud:setEnabled':      { lan: false, roles: OWNER },
  // Remote approvals — the agent lives on the HOST, so these MUST be
  // LAN-reachable: a client PC's "Ask owner remotely" routes here and the
  // host's paired agent posts it. Any signed-in staff may ASK (the whole
  // point is staff don't hold the PIN); execution stays gated server-side.
  'cloud:requestApproval': { lan: true },
  'cloud:listApprovals':   { lan: true },

  'cycle:run':             { lan: true, roles: OWNER, electronCoupled: true, perm: 'data.reset' }, // PIN inside, touches files

  // --- license / registry / misc (host-local) ---
  'license:getStatus':     { lan: false },
  'audit:getRecent':       { lan: true,  roles: OM, perm: 'screen.diagnostics' },
  'license:getMachineId':  { lan: false },
  'license:activate':      { lan: false },
  'registry:getSettings':  { lan: false },
  'registry:saveSettings': { lan: false },
  'registry:restoreSettings': { lan: false },
  'debug:log':             { lan: true,  roles: null },
  'app:openExternal':      { lan: false, electronCoupled: true },

  'lan:hostInfo':          { lan: true,  roles: null },
  // --- LAN control (usable remotely so maintenance can be toggled back) ---
  'lan:setMaintenance':    { lan: true,  roles: OWNER, perm: 'device.manage' },
  'lan:maintenanceStatus': { lan: true,  roles: null },
  'lan:discoverPeers':     { lan: true,  roles: null },
  'lan:listDevices':       { lan: true,  roles: OM, perm: 'device.manage' },
  'lan:revokeDevice':      { lan: true,  roles: OM, perm: 'device.manage' },
  'lan:unrevokeDevice':    { lan: true,  roles: OM, perm: 'device.manage' },
  // Mode config is strictly per-machine — remote callers must never read or
  // flip this PC's role (a client couldn't even receive the reply anyway).
  'lan:getModeConfig':     { lan: false, roles: null },
  'lan:setMode':           { lan: false, roles: OWNER, perm: 'device.manage' },
  'lan:firewallStatus':    { lan: true,  roles: null },
  'lan:openFirewall':      { lan: false, roles: OWNER, perm: 'device.manage' },

  // --- daily register (physical stock book) ---
  'dailyRegister:getReport': { lan: true, perm: 'screen.daily_register' },
  'dailyRegister:getDates':  { lan: true, perm: 'screen.daily_register' },
  'dailyRegister:getCatalog': { lan: true, perm: 'screen.daily_register' },
  'dailyRegister:suggestCatalog': { lan: true, perm: 'register.catalog' },
  'dailyRegister:getHistory': { lan: true, perm: 'screen.daily_register' },
  'dailyRegister:saveCatalog': { lan: true, perm: 'register.catalog' },
    'dailyRegister:addItem':    { lan: true, perm: 'register.catalog' },
  'dailyRegister:savePhysical': { lan: true, perm: 'register.count' },
  'dailyRegister:countAllAsSystem': { lan: true, perm: 'register.count' },
  'dailyRegister:applyCorrection': { lan: true, perm: 'register.count' },
  'dailyRegister:getItemSaleOptions': { lan: true, perm: 'screen.daily_register' },
  'dailyRegister:getItemDayBills': { lan: true, perm: 'screen.daily_register' },
  'dailyRegister:createMissedSale': { lan: true, perm: 'register.stock_ops' },
  'dailyRegister:shiftSale':    { lan: true, perm: 'register.stock_ops' },
  'dailyRegister:quickReceive': { lan: true, perm: 'register.stock_ops' },
  'dailyRegister:recordOut':   { lan: true, perm: 'register.stock_ops' },
  'dailyRegister:verifyDay':   { lan: true, perm: 'register.close' },
  'dailyRegister:closeDay':    { lan: true, perm: 'register.close' },
  'dailyRegister:reopenDay':   { lan: true, perm: 'register.reopen' },
  'dailyRegister:print':       { lan: true, perm: 'screen.daily_register' },
  'dailyRegister:exportPDF':   { lan: true, perm: 'screen.daily_register' },
  'dailyRegister:exportXlsx':  { lan: true, perm: 'screen.daily_register' },
  'dailyRegister:exportCsv':   { lan: true, perm: 'screen.daily_register' },

  // --- staff (inside Expenses screen) ---
  'staff:list':             { lan: true, roles: OM },
  'staff:attendance':       { lan: true, roles: OM },
  'staff:getSalaryDay':     { lan: true, roles: OM },
  'staff:add':              { lan: true, perm: 'expenses.edit' },
  'staff:update':           { lan: true, perm: 'expenses.edit' },
  'staff:setAttendance':    { lan: true, perm: 'expenses.edit' },
  'staff:setSalaryDay':     { lan: true, perm: 'expenses.edit' },
  'staff:linkExpense':      { lan: true, perm: 'expenses.edit' },
  'expenses:addTemplate':   { lan: true, perm: 'screen.expenses' },
  'expenses:toggleTemplate': { lan: true, perm: 'screen.expenses' },
  'expenses:postTemplate':  { lan: true, perm: 'screen.expenses' },

  // --- price reconciliation (owner tool) ---
  'recon:getStatus':        { lan: true, perm: 'data.reset' },
  'recon:preview':          { lan: true, perm: 'data.reset' },
  'recon:apply':            { lan: true, perm: 'data.reset' }, // PIN inside
  'recon:rollback':         { lan: true, perm: 'data.reset' }, // PIN inside
};

// Policy lookup — unregistered channels default to LAN-deny + no role gate.
// Role enforcement is applied in Phase 0 only for channels whose handler
// calls `deniedFor(channel)`; the `roles` column is documentation for the rest
// until the LAN dispatcher consumes it.
function getOpPolicy(channel) {
  return OPS[channel] || { lan: false, roles: null };
}

module.exports = { OPS, getOpPolicy };
