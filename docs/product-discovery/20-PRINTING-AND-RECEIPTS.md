# 20 — Printing & Receipts

**Confidence:** High (verified against `electron/ipc/billing.js:887-1808`, `electron/ipc/excise.js:602-727`)

> Source: `electron/ipc/billing.js:887-1109, 1606-1808`, `electron/ipc/excise.js:602-727`, `src/components/Receipt.jsx`

---

## 1. Printing technologies used

| Output | Technology | Source |
|---|---|---|
| Receipts (thermal) | Electron `webContents.print()` | `billing.js:1606-1808` |
| Excise PDFs | Electron `webContents.printToPDF()` | `excise.js:602-727` |
| Reports (browser print) | `window.print()` | `Reports.jsx:73-75` |

**NOT FOUND:** Raw ESC/POS commands. HotelBarDost uses Windows print drivers via Electron, not direct thermal printer communication.

---

## 2. Receipt printing

### Print process
> Source: `electron/ipc/billing.js:1606-1808`

```javascript
async function printReceipt(billData, settings) {
  // 1. Create hidden BrowserWindow
  const printWindow = new BrowserWindow({
    show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false }
  })

  // 2. Load receipt HTML as data URL
  const html = buildReceiptHtml(billData, settings)
  await printWindow.loadURL(`data:text/html;charset=UTF-8,${encodeURIComponent(html)}`)

  // 3. Configure print options
  const printOptions = {
    silent: true,                              // No print dialog
    printBackground: true,
    deviceName: settings.thermal_printer_name, // Selected printer
    pageSize: settings.thermal_paper_size,     // '58mm' or '80mm'
    copies: parseInt(settings.thermal_copies) || 1,
    margins: { top: 0, bottom: 0, left: 0, right: 0 }
  }

  // 4. Print with 15s timeout
  const printPromise = printWindow.webContents.print(printOptions)
  const timeoutPromise = new Promise((_, reject) =>
    setTimeout(() => reject(new Error('Print timeout')), 15000)
  )
  await Promise.race([printPromise, timeoutPromise])

  // 5. Cleanup
  printWindow.destroy()
}
```

### When printing happens
- **Auto-print:** If `thermal_auto_print` setting is enabled → prints on bill generation
- **Manual reprint:** Any bill can be reprinted via `billing:printBill`
- **Test print:** `billing:testPrint` (handler exists, not exposed in preload)

---

## 3. Receipt content

> Source: `electron/ipc/billing.js:1748-1778`, `src/components/Receipt.jsx`

### Header
- Restaurant name (uppercase, bold, centered)
- Address (centered)
- Phone (centered)
- GSTIN (centered)
- License number (if set)
- Logo emoji (if configured)

### Bill info
- Bill number (bold)
- Customer name (or 'Walk-in')
- Table number (or 'Takeaway')
- Date/time (formatted)
- Cashier name (formatted "First L.")

### Items table
| Column | Content |
|---|---|
| Item | Item name |
| Qty | Quantity |
| Rate | Unit price |
| Amount | Line total |

### Totals
- Food Items: Rs. {food_subtotal} (if food items exist)
- Liquor Items: Rs. {liquor_subtotal} (if liquor items exist)
- Subtotal: Rs. {subtotal}
- Food GST ({percent}%): Rs. {food_gst_amount}
- Excise ({percent}%): Rs. {liquor_excise_amount}
- Discount (if any): -Rs. {discount_amount}
- **Grand Total: Rs. {grand_total}** (bold)
- Payment: {PAYMENT_METHOD} (uppercase)

### Footer
- Custom footer text from settings
- Default: "You made our day! Hope we made yours too. Visit again!"

---

## 4. Printer configuration

> Source: `src/screens/Settings.jsx:227-250`

| Setting | Default | Purpose |
|---|---|---|
| `thermal_printer_name` | — | Selected printer (from Windows printer list) |
| `thermal_paper_size` | '80mm' | Paper width: 58mm or 80mm |
| `thermal_copies` | '1' | Number of copies (1 or 2) |
| `thermal_auto_print` | 'false' | Auto-print on bill generation |
| `thermal_font_size` | '14' | Receipt font size |

### Printer enumeration
> Source: `electron/ipc/billing.js:887-900`

```javascript
ipcMain.handle('billing:getPrinters', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender)
  return win.webContents.getPrintersAsync()
})
```

Returns list of Windows-installed printers with: name, displayName, description, status, isDefault.

---

## 5. Paper sizes

| Size | Width | Use case |
|---|---|---|
| 58mm | ~58mm (2.28") | Small thermal printers (common in India) |
| 80mm | ~80mm (3.15") | Standard thermal printers |

### Layout differences
- 58mm: Smaller font, tighter margins
- 80mm: Standard font, normal margins

---

## 6. Test print

> Source: `electron/ipc/billing.js:902-1109`

### Handler
```javascript
ipcMain.handle('billing:testPrint', async (event, printerName, paperSize) => {
  // Generates test receipt with:
  // - "TEST PRINT" header
  // - Restaurant name
  // - Sample items
  // - Sample totals
  // - "Test print successful" footer
  // Prints to specified printer
})
```

### Status
- Handler exists in `billing.js:902-1109`
- **NOT exposed in preload.js** — cannot be called from UI
- May be accessible via DevTools console: `window.api.billing.testPrint` (if exposed)

> **Correction:** On re-reading preload, `testPrint` is not in the exposed billing namespace. This is a dead handler or intended for future use.

---

## 7. Excise PDF export

> Source: `electron/ipc/excise.js:602-727`

### Implementation
```javascript
async function exportPdfFromHtml(win, html, title, defaultPath) {
  // 1. Show save dialog
  const result = await dialog.showSaveDialog(win, {
    title,
    defaultPath,
    filters: [{ name: 'PDF Document', extensions: ['pdf'] }]
  })

  // 2. Create hidden BrowserWindow
  const pdfWindow = new BrowserWindow({
    show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false }
  })

  // 3. Load HTML
  await pdfWindow.loadURL(`data:text/html;charset=UTF-8,${encodeURIComponent(html)}`)

  // 4. Generate PDF
  const buffer = await pdfWindow.webContents.printToPDF({
    printBackground: true,
    format: 'A4',
    marginType: 0
  })

  // 5. Save to file
  fs.writeFileSync(filePath, buffer)
  pdfWindow.destroy()
}
```

### Output
- Daily: `excise-register-{date}.pdf` (saved to Downloads)
- Monthly: `excise-monthly-{monthCode}.pdf` (saved to Downloads)
- A4 format
- Print background enabled (colors/styles preserved)

---

## 8. Reports printing

> Source: `src/screens/Reports.jsx:73-75`

```javascript
const handlePrint = () => {
  window.print()
}
```

### Implementation
- Uses browser's native print functionality
- Print CSS hides sidebar, topbar, and non-printable elements
- User can choose printer and settings via Windows print dialog

### What can be printed
- End of Day report
- Sales/Analytics tabs (with charts)

---

## 9. Error handling

### Receipt printing errors
> Source: `electron/ipc/billing.js:1606-1808`

| Error | Handling |
|---|---|
| No printer selected | Returns error: "No printer selected" |
| Printer not found | Returns error: "Printer not found" |
| Printer offline | Returns error from Windows print spooler |
| Print timeout (15s) | Returns error: "Print timeout" |
| Print cancelled | Returns error: "Print cancelled" |

### Excise PDF errors
> Source: `electron/ipc/excise.js:602-727`

| Error | Handling |
|---|---|
| User cancels save dialog | Returns cancelled status |
| File write permission denied | Returns error |
| PDF generation fails | Returns error |

---

## 10. What is NOT supported

| Feature | Status |
|---|---|
| Raw ESC/POS commands | NOT FOUND (Windows print drivers only) |
| KOT printing | NOT FOUND |
| Bar order printing | NOT FOUND |
| Kitchen order printing | NOT FOUND |
| Multi-printer routing (kitchen + bar + receipt) | NOT FOUND |
| Print queue management | NOT FOUND |
| Custom receipt templates | NOT FOUND (fixed template) |
| Logo image (only emoji) | NOT FOUND |
| QR code on receipt | NOT FOUND |
| Digital receipt (SMS/email) | NOT FOUND |

---

## Confidence

| Rule | Confidence |
|---|---|
| Electron webContents.print for receipts | High |
| Electron printToPDF for excise | High |
| 58mm and 80mm paper sizes | High |
| 15s print timeout | High |
| Auto-print configurable | High |
| Test print handler exists but not exposed | High |
| No ESC/POS raw commands | High |
| No KOT/bar order printing | High |
| Receipt content (header, items, totals, footer) | High |
