// electron/utils/previewPreload.js
// Tiny bridge for the print-preview window — the injected toolbar calls
// window.pv.print()/close(), which forward to the main process so printing
// keeps printBackground + landscape settings (window.print() can't).
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pv', {
  print: () => ipcRenderer.send('pv:print'),
  close: () => ipcRenderer.send('pv:close'),
});
