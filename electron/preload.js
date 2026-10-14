// electron/preload.js
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  auth: {
    isSetupComplete: () => ipcRenderer.invoke('auth:isSetupComplete'),
    setup: (data) => ipcRenderer.invoke('auth:setup', data),
    login: (data) => ipcRenderer.invoke('auth:login', data),
    loginWithPin: (data) => ipcRenderer.invoke('auth:loginWithPin', data),
    hasPin: (data) => ipcRenderer.invoke('auth:hasPin', data),
    setPin: (data) => ipcRenderer.invoke('auth:setPin', data),
    resetPin: (data) => ipcRenderer.invoke('auth:resetPin', data),
    resetPassword: (data) => ipcRenderer.invoke('auth:resetPassword', data),
    getActiveUsers: () => ipcRenderer.invoke('auth:getActiveUsers'),
    checkSession: (data) => ipcRenderer.invoke('auth:checkSession', data),
  },

  menu: {
    getCategories: () => ipcRenderer.invoke('menu:getCategories'),
    addCategory: (data) => ipcRenderer.invoke('menu:addCategory', data),
    updateCategory: (id, data) => ipcRenderer.invoke('menu:updateCategory', id, data),
    deleteCategory: (id) => ipcRenderer.invoke('menu:deleteCategory', id),
    getItems: (categoryId) => ipcRenderer.invoke('menu:getItems', categoryId),
    addItem: (data) => ipcRenderer.invoke('menu:addItem', data),
    updateItem: (id, data) => ipcRenderer.invoke('menu:updateItem', id, data),
    setPrice: (id, price) => ipcRenderer.invoke('menu:setPrice', id, price),
    setTier: (menuItemId, tier, price) => ipcRenderer.invoke('menu:setTier', menuItemId, tier, price),
    getTiers: (menuItemId) => ipcRenderer.invoke('menu:getTiers', menuItemId),
    getAllTiers: () => ipcRenderer.invoke('menu:getAllTiers'),
    getUnpriced: () => ipcRenderer.invoke('menu:getUnpriced'),
    deleteItem: (id) => ipcRenderer.invoke('menu:deleteItem', id),
    toggleAvailable: (id) => ipcRenderer.invoke('menu:toggleAvailable', id),
    calculatePrice: (data) => ipcRenderer.invoke('menu:calculatePrice', data),
    relinkItems: (data) => ipcRenderer.invoke('menu:relinkItems', data),
    findByBarcode: (barcode) => ipcRenderer.invoke('menu:findByBarcode', barcode),
    topItems: (days) => ipcRenderer.invoke('menu:topItems', days),
  },

  tables: {
    getAll: () => ipcRenderer.invoke('tables:getAll'),
    add: (data) => ipcRenderer.invoke('tables:add', data),
    update: (id, data) => ipcRenderer.invoke('tables:update', id, data),
    delete: (id) => ipcRenderer.invoke('tables:delete', id),
    setStatus: (id, status) => ipcRenderer.invoke('tables:setStatus', id, status),
    forceReset: (id, pin = null) => ipcRenderer.invoke('tables:forceReset', id, pin),
    onChanged: (callback) => {
      const listener = () => callback();
      ipcRenderer.on('tables-changed', listener);
      return () => ipcRenderer.removeListener('tables-changed', listener);
    },
    mergeGroup: (hostId, memberIds) => ipcRenderer.invoke('tables:mergeGroup', hostId, memberIds),
    unmerge: (id) => ipcRenderer.invoke('tables:unmerge', id),
    getFloors: () => ipcRenderer.invoke('tables:getFloors'),
    renameFloor: (oldName, newName) => ipcRenderer.invoke('tables:renameFloor', oldName, newName),
  },

  orders: {
    create: (data) => ipcRenderer.invoke('orders:create', data),
    getById: (id) => ipcRenderer.invoke('orders:getById', id),
    getActiveByTable: (tableId) => ipcRenderer.invoke('orders:getActiveByTable', tableId),
    getActiveQuickBill: (orderType) => ipcRenderer.invoke('orders:getActiveQuickBill', orderType),
    updateCustomer: (orderId, data) => ipcRenderer.invoke('orders:updateCustomer', orderId, data),
    addItems: (orderId, items) => ipcRenderer.invoke('orders:addItems', orderId, items),
    replaceItems: (orderId, items) => ipcRenderer.invoke('orders:replaceItems', orderId, items),
    updateItem: (itemId, data) => ipcRenderer.invoke('orders:updateItem', itemId, data),
    removeItem: (itemId) => ipcRenderer.invoke('orders:removeItem', itemId),
    hold: (orderId) => ipcRenderer.invoke('orders:hold', orderId),
    unhold: (orderId) => ipcRenderer.invoke('orders:unhold', orderId),
    cancel: (orderId) => ipcRenderer.invoke('orders:cancel', orderId),
    transfer: (orderId, newTableId) => ipcRenderer.invoke('orders:transfer', orderId, newTableId),
    transferAll: (fromTableId, newTableId) => ipcRenderer.invoke('orders:transferAll', fromTableId, newTableId),
    getHeld: () => ipcRenderer.invoke('orders:getHeld'),
    getTableOrders: (tableId) => ipcRenderer.invoke('orders:getTableOrders', tableId),
  },

  billing: {
    generateBill: (data, print = true) => ipcRenderer.invoke('billing:generateBill', data, print),
    completePayment: (billId, paymentMethod, khataCustomerName, khataCustomerId, amount = null) => ipcRenderer.invoke('billing:completePayment', billId, paymentMethod, khataCustomerName, khataCustomerId, amount),
    cancelBill: (billId) => ipcRenderer.invoke('billing:cancelBill', billId),
    voidBill: (billId, pin, reason, reopen) => ipcRenderer.invoke('billing:voidBill', { billId, pin, reason, reopen }),
    getBill: (id) => ipcRenderer.invoke('billing:getBill', id),
    getRecent: (limit) => ipcRenderer.invoke('billing:getRecent', limit),
    getByDateRange: (start, end) => ipcRenderer.invoke('billing:getByDateRange', start, end),
    getTodayStats: () => ipcRenderer.invoke('billing:getTodayStats'),
    printBill: (billId) => ipcRenderer.invoke('billing:printBill', billId),
    toPDF: (billId) => ipcRenderer.invoke('billing:billToPDF', billId),
    getPrinters: () => ipcRenderer.invoke('billing:getPrinters'),
    getKhataBills: () => ipcRenderer.invoke('billing:getKhataBills'),
    collectKhata: (billId, collectedBy, method, partialAmount) => ipcRenderer.invoke('billing:collectKhata', billId, collectedBy, method, partialAmount),
    getKhataSummary: () => ipcRenderer.invoke('billing:getKhataSummary'),
    getKitchenHistory: (date) => ipcRenderer.invoke('billing:getKitchenHistory', date),
    getBarHistory: (date) => ipcRenderer.invoke('billing:getBarHistory', date),
    getTableKhata: (tableId) => ipcRenderer.invoke('billing:getTableKhata', tableId),
    khataStatementToPDF: (customerId) => ipcRenderer.invoke('billing:khataStatementToPDF', customerId),
    getBilledOrder: (tableId) => ipcRenderer.invoke('billing:getBilledOrder', tableId),
    getBillByOrder: (orderId) => ipcRenderer.invoke('billing:getBillByOrder', orderId),
    getTableBills: (tableId) => ipcRenderer.invoke('billing:getTableBills', tableId),
    getUpiQr: (billId, amount = null) => ipcRenderer.invoke('billing:getUpiQr', billId, amount),
  },

  kot: {
    create: (data) => ipcRenderer.invoke('kot:create', data),
    getAll: (status, dateFilter) => ipcRenderer.invoke('kot:getAll', status, dateFilter),
    getHistory: (range) => ipcRenderer.invoke('kot:getHistory', range),
    updateStatus: (id, status) => ipcRenderer.invoke('kot:updateStatus', id, status),
    getPendingCount: () => ipcRenderer.invoke('kot:getPendingCount'),
    reprint: (id) => ipcRenderer.invoke('kot:reprint', id),
  },

  bar: {
    create: (data) => ipcRenderer.invoke('bar:create', data),
    getAll: (status, dateFilter) => ipcRenderer.invoke('bar:getAll', status, dateFilter),
    getHistory: (range) => ipcRenderer.invoke('bar:getHistory', range),
    updateStatus: (id, status) => ipcRenderer.invoke('bar:updateStatus', id, status),
    getPendingCount: () => ipcRenderer.invoke('bar:getPendingCount'),
    getBartenders: () => ipcRenderer.invoke('bar:getBartenders'),
    reprint: (id) => ipcRenderer.invoke('bar:reprint', id),
  },

  // Broadcast when any ticket/bill write lands — screens refresh instantly
  service: {
    onChanged: (callback) => {
      const listener = () => callback();
      ipcRenderer.on('service-changed', listener);
      return () => ipcRenderer.removeListener('service-changed', listener);
    },
  },

  inventory: {
    getAll: (filter) => ipcRenderer.invoke('inventory:getAll', filter),
    add: (data) => ipcRenderer.invoke('inventory:add', data),
    addBatch: (data) => ipcRenderer.invoke('inventory:addBatch', data),
    update: (id, data) => ipcRenderer.invoke('inventory:update', id, data),
    delete: (id) => ipcRenderer.invoke('inventory:delete', id),
    adjust: (data) => ipcRenderer.invoke('inventory:adjust', data),
    setStock: (data) => ipcRenderer.invoke('inventory:setStock', data),
    setStockBulk: (rows, userId) => ipcRenderer.invoke('inventory:setStockBulk', rows, userId),
    zeroAll: (scope, userId) => ipcRenderer.invoke('inventory:zeroAll', scope, userId),
    getMovements: (itemId, limit) => ipcRenderer.invoke('inventory:getMovements', itemId, limit),
    getLowStockCount: () => ipcRenderer.invoke('inventory:getLowStockCount'),
    getCategories: () => ipcRenderer.invoke('inventory:getCategories'),
    issueToCounter: (data) => ipcRenderer.invoke('inventory:issueToCounter', data),
    returnToStore: (data) => ipcRenderer.invoke('inventory:returnToStore', data),
    getLowCounterStockCount: () => ipcRenderer.invoke('inventory:getLowCounterStockCount'),
    getCounterStatus: () => ipcRenderer.invoke('inventory:getCounterStatus'),
    issueAllToPar: (userId) => ipcRenderer.invoke('inventory:issueAllToPar', userId),
    setCounterPar: (itemId, par, auto) => ipcRenderer.invoke('inventory:setCounterPar', itemId, par, auto),
    getStockPools: () => ipcRenderer.invoke('inventory:getStockPools'),
    setPoolPriority: (itemId, mode, userId) => ipcRenderer.invoke('inventory:setPoolPriority', itemId, mode, userId),
  },

  transfers: {
    listReceivers: () => ipcRenderer.invoke('transfers:listReceivers'),
    addReceiver: (data) => ipcRenderer.invoke('transfers:addReceiver', data),
    create: (data) => ipcRenderer.invoke('transfers:create', data),
    list: (filter) => ipcRenderer.invoke('transfers:list', filter),
    detail: (id) => ipcRenderer.invoke('transfers:detail', id),
    cancel: (id, userId) => ipcRenderer.invoke('transfers:cancel', id, userId),
    report: (filter) => ipcRenderer.invoke('transfers:report', filter),
  },

  purchases: {
    getSuppliers: () => ipcRenderer.invoke('purchases:getSuppliers'),
    addSupplier: (data) => ipcRenderer.invoke('purchases:addSupplier', data),
    updateSupplier: (id, data) => ipcRenderer.invoke('purchases:updateSupplier', id, data),
    getAll: () => ipcRenderer.invoke('purchases:getAll'),
    getById: (id) => ipcRenderer.invoke('purchases:getById', id),
    lastRates: () => ipcRenderer.invoke('purchases:lastRates'),
    create: (data) => ipcRenderer.invoke('purchases:create', data),
    update: (id, data) => ipcRenderer.invoke('purchases:update', id, data),
    updateStatus: (id, status, userId) => ipcRenderer.invoke('purchases:updateStatus', id, status, userId),
    updateTp: (id, tpNumber, tpDate) => ipcRenderer.invoke('purchases:updateTp', id, tpNumber, tpDate),
    delete: (id) => ipcRenderer.invoke('purchases:delete', id),
  },

  reports: {
    dashboard: () => ipcRenderer.invoke('reports:dashboard'),
    salesByDate: (start, end) => ipcRenderer.invoke('reports:salesByDate', start, end),
    paymentMethods: (start, end) => ipcRenderer.invoke('reports:paymentMethods', start, end),
    topProducts: (start, end, limit) => ipcRenderer.invoke('reports:topProducts', start, end, limit),
    categoryRevenue: (start, end) => ipcRenderer.invoke('reports:categoryRevenue', start, end),
    inventoryValue: () => ipcRenderer.invoke('reports:inventoryValue'),
    exportCSV: (type, start, end) => ipcRenderer.invoke('reports:exportCSV', type, start, end),
    liquorMargin: (start, end) => ipcRenderer.invoke('reports:liquorMargin', start, end),
    endOfDay: (date) => ipcRenderer.invoke('reports:endOfDay', date),
    rateChanges: (start, end) => ipcRenderer.invoke('reports:rateChanges', start, end),
  },

  users: {
    getAll: () => ipcRenderer.invoke('users:getAll'),
    add: (data) => ipcRenderer.invoke('users:add', data),
    update: (id, data) => ipcRenderer.invoke('users:update', id, data),
    toggleActive: (id) => ipcRenderer.invoke('users:toggleActive', id),
    resetPassword: (id, pwd) => ipcRenderer.invoke('users:resetPassword', id, pwd),
  },

  settings: {
    getAll: () => ipcRenderer.invoke('settings:getAll'),
    get: (key) => ipcRenderer.invoke('settings:get', key),
    set: (key, value) => ipcRenderer.invoke('settings:set', key, value),
    setMany: (pairs) => ipcRenderer.invoke('settings:setMany', pairs),
    verifyPin: (pin) => ipcRenderer.invoke('settings:verifyPin', { pin }),
    setNonTpHidden: (pin) => ipcRenderer.invoke('settings:setNonTpHidden', { pin }),
    setAltLedgerVisible: (pin) => ipcRenderer.invoke('settings:setAltLedgerVisible', { pin }),
    exportDatabase: () => ipcRenderer.invoke('backup:exportToFolder'),
    importDatabase: () => ipcRenderer.invoke('backup:restore'),
  },

  backup: {
    getInfo: () => ipcRenderer.invoke('backup:getInfo'),
    create: () => ipcRenderer.invoke('backup:create'),
    exportToFolder: () => ipcRenderer.invoke('backup:exportToFolder'),
    restore: () => ipcRenderer.invoke('backup:restore'),
    list: () => ipcRenderer.invoke('backup:list'),
    deleteBackup: (path) => ipcRenderer.invoke('backup:deleteBackup', path),
  },

  admin: {
    resetPreview: () => ipcRenderer.invoke('admin:resetPreview'),
    resetData: (payload) => ipcRenderer.invoke('admin:resetData', payload),
  },

  shifts: {
    getHistory: () => ipcRenderer.invoke('shifts:getHistory'),
    getCurrent: () => ipcRenderer.invoke('shifts:getCurrent'),
    open: (data) => ipcRenderer.invoke('shifts:open', data),
    close: (id, data) => ipcRenderer.invoke('shifts:close', id, data),
    lastFloat: () => ipcRenderer.invoke('shifts:lastFloat'),
    getById: (id) => ipcRenderer.invoke('shifts:getById', id),
    getStats: (id) => ipcRenderer.invoke('shifts:getStats', id),
  },

  excise: {
    getDailyRegister: (date) => ipcRenderer.invoke('excise:getDailyRegister', date),
    getMonthlyStatement: (year, month) => ipcRenderer.invoke('excise:getMonthlyStatement', year, month),
    getDateRange: () => ipcRenderer.invoke('excise:getDateRange'),
    exportDailyPDF: (date) => ipcRenderer.invoke('excise:exportDailyPDF', date),
    exportMonthlyPDF: (year, month) => ipcRenderer.invoke('excise:exportMonthlyPDF', year, month),
    getChatai: (fromDate, toDate) => ipcRenderer.invoke('excise:getChatai', fromDate, toDate),
    getFLR4: (year, month) => ipcRenderer.invoke('excise:getFLR4', year, month),
    getLitreStatement: (year, month) => ipcRenderer.invoke('excise:getLitreStatement', year, month),
    exportChataiPDF: (fromDate, toDate) => ipcRenderer.invoke('excise:exportChataiPDF', fromDate, toDate),
    exportFLR4PDF: (year, month) => ipcRenderer.invoke('excise:exportFLR4PDF', year, month),
    exportLitrePDF: (year, month) => ipcRenderer.invoke('excise:exportLitrePDF', year, month),
    print: (kind, params) => ipcRenderer.invoke('excise:print', kind, params),
    scmSalesPreview: (date) => ipcRenderer.invoke('excise:scmSalesPreview', date),
    exportScmSales: (date) => ipcRenderer.invoke('excise:exportScmSales', date),
  },

  // Generic document export — descriptor → branded A4 PDF / OS print / CSV.
  docs: {
    pdf: (doc, fileName) => ipcRenderer.invoke('docs:pdf', doc, fileName),
    print: (doc) => ipcRenderer.invoke('docs:print', doc),
    printThermal: (doc) => ipcRenderer.invoke('docs:printThermal', doc),
    saveCsv: (csvText, fileName) => ipcRenderer.invoke('docs:saveCsv', csvText, fileName),
  },

  expenses: {
    getAll: () => ipcRenderer.invoke('expenses:getAll'),
    getById: (id) => ipcRenderer.invoke('expenses:getById', id),
    getCategories: () => ipcRenderer.invoke('expenses:getCategories'),
    addCategory: (name) => ipcRenderer.invoke('expenses:addCategory', name),
    create: (data) => ipcRenderer.invoke('expenses:create', data),
    update: (id, data) => ipcRenderer.invoke('expenses:update', id, data),
    updateStatus: (id, status, userId, voidReason) => ipcRenderer.invoke('expenses:updateStatus', id, status, userId, voidReason),
    delete: (id) => ipcRenderer.invoke('expenses:delete', id),
    getSummary: (filters) => ipcRenderer.invoke('expenses:getSummary', filters),
    pickAttachment: (expenseId) => ipcRenderer.invoke('expenses:pickAttachment', expenseId),
    openAttachment: (fileName) => ipcRenderer.invoke('expenses:openAttachment', fileName),
    removeAttachment: (id) => ipcRenderer.invoke('expenses:removeAttachment', id),
  },

  tax: {
    listProfiles: () => ipcRenderer.invoke('tax:listProfiles'),
    createProfile: (data) => ipcRenderer.invoke('tax:createProfile', data),
    updateProfile: (id, data) => ipcRenderer.invoke('tax:updateProfile', id, data),
    deleteProfile: (id) => ipcRenderer.invoke('tax:deleteProfile', id),
    setCategoryProfile: (categoryId, profileId) => ipcRenderer.invoke('tax:setCategoryProfile', categoryId, profileId),
    resolveRate: (categoryId, isLiquor) => ipcRenderer.invoke('tax:resolveRate', categoryId, isLiquor),
    compute: (items, opts) => ipcRenderer.invoke('tax:compute', items, opts),
  },

  importData: {
    pickFile: (kind) => ipcRenderer.invoke('import:pickFile', kind),
    previewOpeningStock: (filePath) => ipcRenderer.invoke('import:previewOpeningStock', filePath),
    ocrImage: (filePath) => ipcRenderer.invoke('import:ocrImage', filePath),
    previewTP: (filePath) => ipcRenderer.invoke('import:previewTP', filePath),
    commitTP: (payload) => ipcRenderer.invoke('import:commitTP', payload),
    previewRawMaterials: (filePath) => ipcRenderer.invoke('import:previewRawMaterials', filePath),
    commitRawMaterials: (payload) => ipcRenderer.invoke('import:commitRawMaterials', payload),
    previewRecipes: (filePath) => ipcRenderer.invoke('import:previewRecipes', filePath),
    commitRecipes: (payload) => ipcRenderer.invoke('import:commitRecipes', payload),
    previewOpeningStock: (filePath) => ipcRenderer.invoke('import:previewOpeningStock', filePath),
  },

  recipes: {
    listAll: () => ipcRenderer.invoke('recipes:listAll'),
    getForMenuItem: (menuItemId) => ipcRenderer.invoke('recipes:getForMenuItem', menuItemId),
    upsert: (menuItemId, data) => ipcRenderer.invoke('recipes:upsert', menuItemId, data),
    setExempt: (menuItemId, exempt) => ipcRenderer.invoke('recipes:setExempt', menuItemId, exempt),
    delete: (recipeId) => ipcRenderer.invoke('recipes:delete', recipeId),
    theoretical: (menuItemId, servings) => ipcRenderer.invoke('recipes:theoretical', menuItemId, servings),
    availability: (menuItemId, servings) => ipcRenderer.invoke('recipes:availability', menuItemId, servings),
    preparable: (menuItemId) => ipcRenderer.invoke('recipes:preparable', menuItemId),
    cost: (menuItemId) => ipcRenderer.invoke('recipes:cost', menuItemId),
    consume: (menuItemId, servings, opts) => ipcRenderer.invoke('recipes:consume', menuItemId, servings, opts),
  },

  customers: {
    search: (query) => ipcRenderer.invoke('customers:search', query),
    list: () => ipcRenderer.invoke('customers:list'),
    create: (data) => ipcRenderer.invoke('customers:create', data),
    update: (id, data) => ipcRenderer.invoke('customers:update', id, data),
    getById: (id) => ipcRenderer.invoke('customers:getById', id),
    history: (id) => ipcRenderer.invoke('customers:history', id),
  },

  customerGroups: {
    list: () => ipcRenderer.invoke('customerGroups:list'),
    listActive: () => ipcRenderer.invoke('customerGroups:listActive'),
    create: (data) => ipcRenderer.invoke('customerGroups:create', data),
    update: (id, data) => ipcRenderer.invoke('customerGroups:update', id, data),
    deactivate: (id) => ipcRenderer.invoke('customerGroups:deactivate', id),
    reactivate: (id) => ipcRenderer.invoke('customerGroups:reactivate', id),
  },

  help: {
    getAboutInfo: () => ipcRenderer.invoke('help:getAboutInfo'),
    getSupportInfo: () => ipcRenderer.invoke('help:getSupportInfo'),
    getDiagnostics: () => ipcRenderer.invoke('help:getDiagnostics'),
  },

  license: {
    getStatus: () => ipcRenderer.invoke('license:getStatus'),
    activate: (key) => ipcRenderer.invoke('license:activate', key),
    getMachineId: () => ipcRenderer.invoke('license:getMachineId'),
  },

  ledger: {
    altSummary: () => ipcRenderer.invoke('ledger:altSummary'),
  },

  registry: {
    saveSettings: () => ipcRenderer.invoke('registry:saveSettings'),
    getSettings: () => ipcRenderer.invoke('registry:getSettings'),
    restoreSettings: () => ipcRenderer.invoke('registry:restoreSettings'),
  },

  app: {
    openExternal: (url) => ipcRenderer.invoke('app:openExternal', url),
  },

  onWindowResumed: (callback) => {
    ipcRenderer.on('window-resumed-after-minimize', (event, data) => callback(data));
  },

  onShowAboutDialog: (callback) => {
    ipcRenderer.on('show-about-dialog', (event, data) => callback(data));
  },

  onShowUserGuide: (callback) => {
    ipcRenderer.on('show-user-guide', (event, data) => callback(data));
  },

  onShowContactSupport: (callback) => {
    ipcRenderer.on('show-contact-support', (event, data) => callback(data));
  },

  onShowDiagnostics: (callback) => {
    ipcRenderer.on('show-diagnostics', (event, data) => callback(data));
  },

  onDatabaseRestored: (callback) => {
    ipcRenderer.on('database-restored', (event, data) => callback(data));
  },
});
