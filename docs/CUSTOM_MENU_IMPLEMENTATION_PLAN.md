# Custom Desktop Menu Implementation Plan

**Purpose:** Replace default Electron menu with professional custom menu
**Status:** Planning Phase (No coding yet)

---

## Current State

**File:** electron/main.js
- Line 63-65: `if (isDev) { mainWindow.webContents.openDevTools(); }`
- No custom menu implementation
- Uses default Electron menus (File, Edit, View, Window, Help)

**Issue:** Default menus expose developer tools in production and look unprofessional

---

## Implementation Plan

### File: electron/main.js

**Location:** After line 127 (after `createWindow()` call in `app.whenReady()`)

**Code to Add:**

```javascript
const { Menu } = require('electron')

function createMenu() {
  const isDev = process.env.NODE_ENV !== 'production'
  
  const template = [
    {
      label: 'File',
      submenu: [
        { role: 'quit', accelerator: 'Alt+F4' }
      ]
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'copy', accelerator: 'CmdOrCtrl+C' },
        { role: 'paste', accelerator: 'CmdOrCtrl+V' }
      ]
    },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
        { role: 'maximize' }
      ]
    },
    {
      label: 'Help',
      submenu: [
        {
          label: 'About HotelBarDost',
          click: () => {
            mainWindow.webContents.send('show-about-dialog')
          }
        },
        { type: 'separator' },
        {
          label: 'User Guide',
          click: () => {
            mainWindow.webContents.send('show-user-guide')
          }
        },
        {
          label: 'Contact Support',
          click: () => {
            mainWindow.webContents.send('show-contact-support')
          }
        },
        { type: 'separator' },
        {
          label: 'Diagnostics',
          click: () => {
            mainWindow.webContents.send('show-diagnostics')
          }
        }
      ]
    }
  ]
  
  // In dev mode, keep View menu for debugging
  if (isDev) {
    template.splice(3, 0, {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' }
      ]
    })
  }
  
  const menu = Menu.buildFromTemplate(template)
  Menu.setApplicationMenu(menu)
}

// Call after createWindow()
createMenu()
```

---

## Required IPC Handlers

### File: electron/ipc/help.js (NEW FILE)

**Purpose:** Handle help-related IPC calls

**Handlers to Add:**

```javascript
const { ipcMain, app } = require('electron')
const { getDb, getDbPath } = require('../../database/db')
const fs = require('fs')
const path = require('path')

function registerHelpHandlers() {
  // Get about information
  ipcMain.handle('help:getAboutInfo', () => {
    const packageJson = require('../../package.json')
    const dbPath = getDbPath()
    const dbSize = fs.existsSync(dbPath) ? fs.statSync(dbPath).size : 0
    
    return {
      name: 'HotelBarDost POS',
      version: packageJson.version,
      description: packageJson.description,
      author: packageJson.author,
      company: 'Mentark Tech Private Limited',
      supportPhone: '8421470722',
      supportHours: '9 AM - 10 PM',
      license: 'One-time purchase ₹4,000 INR + Annual Maintenance',
      dbPath: dbPath,
      dbSize: dbSize
    }
  })

  // Get support information
  ipcMain.handle('help:getSupportInfo', () => {
    return {
      phone: '8421470722',
      contact: 'HotelBarDost',
      hours: '9 AM - 10 PM',
      email: 'hotelbardost@gmail.com',
      whatsapp: '8421470722'
    }
  })

  // Get diagnostics
  ipcMain.handle('help:getDiagnostics', () => {
    const dbPath = getDbPath()
    const dbSize = fs.existsSync(dbPath) ? fs.statSync(dbPath).size : 0
    const os = require('os')
    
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
    }
  })
}

module.exports = { registerHelpHandlers }
```

---

## Required React Components

### Component 1: AboutDialog.jsx (NEW FILE)

**Location:** src/components/AboutDialog.jsx

**Purpose:** Display about information

**Features:**
- Application name and logo
- Version and build number
- License information
- Company name
- Support contact
- System information

---

### Component 2: ContactSupport.jsx (NEW FILE)

**Location:** src/screens/ContactSupport.jsx

**Purpose:** Display support contact information

**Features:**
- Phone number (8421470722)
- Contact name (HotelBarDost)
- Support hours (9 AM - 10 PM)
- Email address
- WhatsApp number
- Quick action buttons (Call, WhatsApp, Email)

---

### Component 3: Diagnostics.jsx (NEW FILE)

**Location:** src/screens/Diagnostics.jsx

**Purpose:** Display system diagnostics

**Features:**
- Database health
- Database path and size
- System resources (OS, memory)
- Application version
- Export support package button

---

## Route Updates

### File: src/App.jsx

**Add to imports:**
```javascript
import { AboutDialog } from './components/AboutDialog'
import { ContactSupport } from './screens/ContactSupport'
import { Diagnostics } from './screens/Diagnostics'
```

**Add to routes (inside AuthGuard):**
```javascript
<Route path="about" element={<AboutDialog />} />
<Route path="support" element={<ContactSupport />} />
<Route path="diagnostics" element={<Diagnostics />} />
```

**Add IPC listeners in AppLoader:**
```javascript
useEffect(() => {
  const handleShowAbout = () => navigate('/about')
  const handleShowUserGuide = () => window.open('docs/USER_GUIDE.pdf')
  const handleShowContactSupport = () => navigate('/support')
  const handleShowDiagnostics = () => navigate('/diagnostics')
  
  window.api.onShowAboutDialog?.(handleShowAbout)
  window.api.onShowUserGuide?.(handleShowUserGuide)
  window.api.onShowContactSupport?.(handleShowContactSupport)
  window.api.onShowDiagnostics?.(handleShowDiagnostics)
  
  return () => {
    // Cleanup listeners
  }
}, [])
```

---

## Preload.js Updates

### File: electron/preload.js

**Add to preload API:**
```javascript
window.api.onShowAboutDialog = (callback) => ipcRenderer.on('show-about-dialog', callback)
window.api.onShowUserGuide = (callback) => ipcRenderer.on('show-user-guide', callback)
window.api.onShowContactSupport = (callback) => ipcRenderer.on('show-contact-support', callback)
window.api.onShowDiagnostics = (callback) => ipcRenderer.on('show-diagnostics', callback)
```

---

## Sidebar Updates

### File: src/components/Sidebar.jsx

**Add to navigation (at bottom):**
```javascript
<div className="border-t border-gray-200 pt-4">
  <button onClick={() => navigate('/support')} className="flex items-center gap-3 px-4 py-2 text-gray-600 hover:text-amber-600">
    <LifeBuoy className="w-5 h-5" />
    <span>Support</span>
  </button>
</div>
```

---

## Execution Order

1. **Create electron/ipc/help.js** - Add IPC handlers
2. **Update electron/main.js** - Add createMenu() function and call it
3. **Update electron/preload.js** - Add IPC listeners
4. **Create src/components/AboutDialog.jsx** - About dialog component
5. **Create src/screens/ContactSupport.jsx** - Support screen
6. **Create src/screens/Diagnostics.jsx** - Diagnostics screen
7. **Update src/App.jsx** - Add routes and IPC listeners
8. **Update src/components/Sidebar.jsx** - Add Support link
9. **Register help handlers in main.js** - Add `registerHelpHandlers()`

---

## Testing Checklist

- [ ] Custom menu appears in production build
- [ ] Default View menu is hidden in production
- [ ] View menu appears in development mode
- [ ] About dialog opens from Help menu
- [ ] Contact Support screen opens from Help menu
- [ ] Diagnostics screen opens from Help menu
- [ ] User Guide opens from Help menu
- [ ] Support link in Sidebar works
- [ ] Developer tools only open in dev mode

---

## Estimated Time

- **Planning:** Complete
- **Implementation:** 2-3 hours
- **Testing:** 1 hour
- **Total:** 3-4 hours

---

*This is a planning document. No code changes have been made yet.*
