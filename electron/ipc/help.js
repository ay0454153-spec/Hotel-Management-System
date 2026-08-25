// electron/ipc/help.js
const { ipcMain, app } = require('electron');
const { getDb, getDbPath } = require('../../database/db');
const fs = require('fs');
const path = require('path');

function registerHelpHandlers() {
  // Get about information
  ipcMain.handle('help:getAboutInfo', () => {
    const packageJson = require('../../package.json');
    const dbPath = getDbPath();
    const dbSize = fs.existsSync(dbPath) ? fs.statSync(dbPath).size : 0;
    
    return {
      name: 'HotelBarDost POS',
      version: packageJson.version,
      description: packageJson.description,
      author: packageJson.author,
      company: 'Mentark Tech Private Limited',
      supportPhone: '8421470722',
      supportContact: 'HotelBarDost',
      supportHours: '9 AM - 10 PM',
      license: 'Custom license with annual maintenance ₹4,000 INR',
      dbPath: dbPath,
      dbSize: dbSize
    };
  });

  // Get support information
  ipcMain.handle('help:getSupportInfo', () => {
    return {
      phone: '8421470722',
      contact: 'HotelBarDost',
      hours: '9 AM - 10 PM',
      email: 'hotelbardost@gmail.com',
      whatsapp: '8421470722',
      company: 'Mentark Tech Private Limited'
    };
  });

  // Get diagnostics
  ipcMain.handle('help:getDiagnostics', () => {
    const dbPath = getDbPath();
    const dbSize = fs.existsSync(dbPath) ? fs.statSync(dbPath).size : 0;
    const os = require('os');
    
    return {
      os: {
        platform: os.platform(),
        release: os.release(),
        arch: os.arch()
      },
      database: {
        path: dbPath,
        size: dbSize,
        exists: fs.existsSync(dbPath)
      },
      memory: {
        total: os.totalmem(),
        free: os.freemem()
      },
      app: {
        version: require('../../package.json').version,
        electronVersion: process.versions.electron,
        nodeVersion: process.versions.node
      }
    };
  });

  // Get documentation file content
  ipcMain.handle('help:getDocumentation', (_, fileName) => {
    try {
      // In production, docs are in the resources folder
      // In development, they're in the public folder
      let docsPath;
      if (process.resourcesPath) {
        docsPath = path.join(process.resourcesPath, 'docs', fileName);
      } else {
        docsPath = path.join(__dirname, '../../public/docs', fileName);
      }
      
      if (fs.existsSync(docsPath)) {
        const content = fs.readFileSync(docsPath, 'utf-8');
        return { success: true, content };
      } else {
        return { success: false, error: 'Documentation file not found' };
      }
    } catch (error) {
      return { success: false, error: error.message };
    }
  });
}

module.exports = { registerHelpHandlers };
