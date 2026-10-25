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

  // Get documentation file content — filename is restricted to a basename
  // inside the docs directory; no traversal, no absolute paths, no symlinks
  // out of the dir, and reads are limited to doc/markdown/text extensions.
  ipcMain.handle('help:getDocumentation', (_, fileName) => {
    try {
      const raw = String(fileName || '');
      const base = path.basename(raw);
      if (!base || base !== raw || !/\.(md|txt|html)$/i.test(base)) {
        return { success: false, error: 'Documentation file not found' };
      }
      // In production, docs are in the resources folder
      // In development, they're in the public folder
      const docsDir = process.resourcesPath
        ? path.resolve(process.resourcesPath, 'docs')
        : path.resolve(__dirname, '../../public/docs');
      const docsPath = path.resolve(docsDir, base);
      // Containment: resolved path must stay inside the docs directory.
      if (!docsPath.startsWith(docsDir + path.sep) && docsPath !== path.join(docsDir, base)) {
        return { success: false, error: 'Documentation file not found' };
      }

      if (fs.existsSync(docsPath) && fs.statSync(docsPath).isFile()) {
        const content = fs.readFileSync(docsPath, 'utf-8');
        return { success: true, content };
      }
      return { success: false, error: 'Documentation file not found' };
    } catch (error) {
      return { success: false, error: 'Unable to load documentation' };
    }
  });
}

module.exports = { registerHelpHandlers };
