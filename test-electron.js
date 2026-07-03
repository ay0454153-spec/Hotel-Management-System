const { app, BrowserWindow } = require('electron');

console.log('app:', app ? 'defined' : 'undefined');
console.log('BrowserWindow:', BrowserWindow ? 'defined' : 'undefined');

app.whenReady().then(() => {
  console.log('Electron is ready!');
  const win = new BrowserWindow({ width: 800, height: 600 });
  win.loadURL('data:text/html,<h1>Test</h1>');
});
