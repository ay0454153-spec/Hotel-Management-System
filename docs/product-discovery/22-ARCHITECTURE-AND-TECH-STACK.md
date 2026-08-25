# 22 — Architecture & Technical Stack

**Confidence:** High (verified against `package.json`, `electron/main.js`, `electron/preload.js`, `database/db.js`, `src/App.jsx`)

> Source: `package.json`, `electron/main.js:1-280`, `electron/preload.js:4-205`, `database/db.js:1-1091`, `src/App.jsx:1-363`

---

## 1. Technology stack

> Source: `package.json`

| Layer | Technology | Version |
|---|---|---|
| Desktop framework | Electron | ^28.3.3 |
| Build tool | Vite | ^5.2.10 |
| UI framework | React | ^18.2.0 |
| UI DOM | React DOM | ^18.2.0 |
| Routing | React Router DOM | ^6.22.3 |
| State management | Zustand | ^4.5.2 |
| Styling | Tailwind CSS | ^3.4.3 |
| Icons | lucide-react | — |
| Charts | recharts | — |
| Date utilities | date-fns | — |
| Database | sql.js (SQLite WASM) | ^1.8.0 |
| ORM (listed, not central) | Drizzle ORM | — |
| Password hashing | bcryptjs | — |
| Packaging | electron-builder | ^24.13.3 |
| Dev utilities | concurrently, wait-on, cross-env | — |

### Notable dependencies
- **sql.js** — SQLite compiled to WebAssembly, runs in Node.js (main process)
- **bcryptjs** — Pure JS bcrypt (no native bindings)
- **Drizzle ORM** — Listed in package.json but NOT central to the observed DB path (sql.js used directly)

### Notable absences
- **No external PDF library** — Uses Electron's built-in `printToPDF`
- **No email/SMS library** — No notification integration
- **No cloud/AWS/GCP SDK** — Fully offline
- **No test framework** — No jest, mocha, vitest, etc.
- **No dotenv usage** — Listed but not used in code

---

## 2. Application architecture

```
┌─────────────────────────────────────────────────────────────┐
│                     Electron Main Process                    │
│                     (electron/main.js)                       │
│                                                              │
│  ┌─────────────┐  ┌──────────────┐  ┌────────────────────┐  │
│  │ BrowserWindow│  │ IPC Handlers │  │   Printer Integration│
│  │ 1440×900     │  │ (14 modules) │  │  (print/printToPDF) │  │
│  │ contextIso   │  │              │  └────────────────────┘  │
│  │ !nodeInteg   │  │  license     │  ┌────────────────────┐  │
│  │ !sandbox     │  │  auth        │  │  File Dialogs       │  │
│  │ !webSecurity │  │  menu        │  │  (backup restore)   │  │
│  └──────┬───────┘  │  tables      │  └────────────────────┘  │
│         │          │  orders      │  ┌────────────────────┐  │
│         │          │  billing     │  │  Window Lifecycle   │  │
│         │          │  inventory   │  │  (minimize/resume   │  │
│         │          │  purchases   │  │   → PIN re-lock)    │  │
│         │          │  reports     │  └────────────────────┘  │
│         │          │  users       │  ┌────────────────────┐  │
│         │          │  settings    │  │  Single Instance    │  │
│         │          │  backup      │  │  Lock               │  │
│         │          │  shifts      │  └────────────────────┘  │
│         │          │  excise      │                            │
│         │          │  help        │                            │
│         │          └──────┬───────┘                            │
│         │                 │                                    │
│         │     ┌───────────▼────────────┐                       │
│         │     │  Database Layer         │                       │
│         │     │  (database/db.js)       │                       │
│         │     │  sql.js (WASM SQLite)   │                       │
│         │     │  %APPDATA%\samindra\    │                       │
│         │     │    samindra.db          │                       │
│         │     └────────────────────────┘                       │
│         │                                                    │
│  ┌──────▼────────────────────────────────────────────────┐   │
│  │              Preload (electron/preload.js)              │   │
│  │              contextBridge.exposeInMainWorld('api', {   │   │
│  │                auth, menu, tables, orders, billing,     │   │
│  │                kot, bar, inventory, purchases, reports, │   │
│  │                users, settings, backup, shifts,         │   │
│  │                excise, help, license, registry,         │   │
│  │                onWindowResumed, onShowAboutDialog,      │   │
│  │                onShowUserGuide, onShowContactSupport,   │   │
│  │                onShowDiagnostics                        │   │
│  │              })                                         │   │
│  └─────────────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────┘
                              │
                              │ window.api.*
                              ▼
┌─────────────────────────────────────────────────────────────┐
│                    React Renderer (Vite-built)               │
│                                                              │
│  ┌─────────────┐  ┌─────────────┐  ┌────────────────────┐  │
│  │ HashRouter  │  │ Zustand     │  │  Tailwind CSS      │  │
│  │ (18 routes) │  │ Stores:     │  │  + lucide-react    │  │
│  │             │  │  - auth     │  │  + recharts        │  │
│  │ AuthGuard   │  │  - cart     │  │                    │  │
│  │ RoleGuard   │  │  - lang     │  │  ErrorBoundary     │  │
│  │             │  │  - settings │  │  (wraps all        │  │
│  │             │  │             │  │   feature screens) │  │
│  └─────────────┘  └─────────────┘  └────────────────────┘  │
│                                                              │
│  Screens:                                                    │
│  Dashboard, TablesPOS, MenuItems, KitchenOrders,             │
│  BarOrders, Khata, BarStock, KitchenStock, Purchases,        │
│  Reports, Users, Settings, Backup, ExciseRegister,           │
│  ContactSupport, Diagnostics, Documentation,                 │
│  Login, PinScreen, Activation                                │
└─────────────────────────────────────────────────────────────┘
```

---

## 3. Process model

> Source: `electron/main.js:42-60, 95-165`

### Main process
- Single instance lock (`app.requestSingleInstanceLock()`)
- Creates BrowserWindow on `app.whenReady()`
- Window config:
  - Size: 1440×900 (min: 1024×768)
  - `contextIsolation: true`
  - `nodeIntegration: false`
  - `sandbox: false` (explicitly disabled)
  - `webSecurity: false` (allows local resources)
  - `gpuEnabled: false` (hardware acceleration disabled for compatibility)
- Registers 14 IPC handler modules
- Custom Electron menu (File/Edit/Window/Help)
- DevTools enabled (Ctrl+Shift+I, even in production)

### Preload
- Runs in renderer context with Node.js access
- Exposes `window.api` via `contextBridge.exposeInMainWorld`
- 14 namespaces, 87 methods, 5 event listeners
- No `ipcRenderer.on` exposed except named events

### Renderer
- React 18 with Vite build
- HashRouter (not BrowserRouter — works with file:// protocol)
- Zustand for state management (no Redux)
- Tailwind CSS for styling
- No direct Node.js access (all via `window.api`)

---

## 4. Data flow

```
User action (click, input)
  ↓
React component (screen)
  ↓
Zustand store (state update)
  ↓
window.api.{namespace}.{method}() call
  ↓
ipcRenderer.invoke('{channel}', ...args)
  ↓
ipcMain.handle('{channel}', handler) in main process
  ↓
Business logic (electron/ipc/*.js)
  ↓
database/db.js (sql.js query)
  ↓
SQLite (in-memory WASM) → file persistence
  ↓
Return result → IPC → React state update → UI re-render
```

---

## 5. Database architecture

> Source: `database/db.js:1-1091`

### Engine
- **sql.js** — SQLite compiled to WebAssembly
- Runs in main process (Node.js)
- DB loaded into memory, persisted to file on changes

### File location
```
%APPDATA%\samindra\samindra.db
```

### Schema management
- `database/schema.js` — Initial schema (19 tables, 7 indexes)
- `database/db.js` — 16 idempotent migrations
- `schema_version` table tracks applied migrations
- Foreign keys enabled (`PRAGMA foreign_keys = ON`)
- Journal mode: DELETE

### Initialization flow
1. Load sql.js WASM
2. Check DB file exists + valid
3. If corrupted → auto-restore from backups
4. Load DB into memory
5. Enable foreign keys
6. Create schema if empty
7. Pre-upgrade backup if version changed
8. Run migrations (1-16)
9. Insert default settings
10. Seed default tables (10)
11. Auto-seed menu items (19)
12. Reconcile order/table state
13. Save DB
14. Daily auto-backup (if none in 24h)
15. Cleanup temp files
16. Rotate backups

### Persistence
- DB exported to Uint8Array → Buffer → file
- Atomic writes: `.tmp` → validate → rename
- Saved on every mutation (insert/update/delete)

---

## 6. State management

> Source: `src/store/*.js`

| Store | File | Purpose | Persistence |
|---|---|---|---|
| authStore | `src/store/authStore.js` | User, session, owner autologin | localStorage (`samindra_session`, `samindra_owner_autologin`) |
| cartStore | (module-level in TablesPOS) | Per-table carts | In-memory (`_cartsByTable`) |
| langStore | `src/store/langStore.js` | Language (en/mr) | localStorage (`samindra-lang`) |
| settingsStore | `src/store/settingsStore.js` | All settings | In-memory (loaded from DB on startup) |

---

## 7. Build & packaging

> Source: `package.json:41-77`

### Build process
```json
"scripts": {
  "dev": "concurrently \"vite\" \"wait-on http://localhost:5173 && electron .\"",
  "build": "vite build && electron-builder",
  "start": "electron ."
}
```

### electron-builder config
```json
"build": {
  "appId": "samindra",
  "productName": "HotelBarDost",
  "directories": { "output": "dist-electron" },
  "files": ["dist/**/*", "electron/**/*", "database/**/*", "docs/**/*"],
  "win": {
    "target": "nsis",
    "icon": "public/icon.png"
  },
  "nsis": {
    "oneClick": false,
    "allowToChangeInstallationDirectory": true
  },
  "extraResources": [
    { "from": "node_modules/sql.js/dist", "to": "sql.js/dist" }
  ]
}
```

### Output
- **Installer:** NSIS-based Windows installer (.exe)
- **Output directory:** `dist-electron/`
- **Includes:** React build (dist/), Electron code, database schema, docs, sql.js WASM
- **Target:** Windows only (no macOS/Linux config)

---

## 8. Security architecture

> Source: `electron/main.js:4, 51-60, 108-109`

| Setting | Value | Rationale |
|---|---|---|
| contextIsolation | true | Renderer cannot access Node.js directly |
| nodeIntegration | false | No `require` in renderer |
| sandbox | **false** | Disabled for compatibility (sql.js needs Node.js) |
| webSecurity | **false** | Allows loading local resources (file://) |
| DevTools | Enabled | Ctrl+Shift+I works in production |

### Security trade-offs
- Sandbox disabled: needed for sql.js WASM in main process, but reduces isolation
- webSecurity false: allows local file loading, but disables same-origin policy
- DevTools enabled: useful for debugging, but exposes internals in production

---

## 9. Window lifecycle

> Source: `electron/main.js:42-60, 141-164`

### Single instance lock
```javascript
const gotTheLock = app.requestSingleInstanceLock()
if (!gotTheLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    // Focus existing window
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })
}
```

### Minimize/resume handling
```javascript
mainWindow.on('minimize', () => { minimizedTime = Date.now() })
mainWindow.on('restore', () => {
  if (minimizedTime && Date.now() - minimizedTime > 5 * 60 * 1000) {
    mainWindow.webContents.send('window-resumed-after-minimize')
  }
})
mainWindow.on('focus', () => {
  if (minimizedTime && Date.now() - minimizedTime > 5 * 60 * 1000) {
    mainWindow.webContents.send('window-resumed-after-minimize')
  }
})
```

- After 5 minutes minimized → sends event → PinOverlay shown (if `require_pin_on_resume` enabled)

---

## 10. What is NOT supported

| Feature | Status |
|---|---|
| macOS build | NOT FOUND (Windows NSIS only) |
| Linux build | NOT FOUND |
| Auto-update | NOT FOUND |
| Multi-terminal / LAN sync | NOT FOUND |
| Cloud backend | NOT FOUND |
| WebSocket / real-time sync | NOT FOUND |
| Offline-first sync (PouchDB-style) | NOT FOUND |
| Test framework | NOT FOUND |
| CI/CD config | NOT FOUND |
| Environment variables | NOT FOUND (dotenv listed but unused) |
| Docker container | NOT FOUND |
| Headless mode | NOT FOUND |

---

## Confidence

| Finding | Confidence |
|---|---|
| Electron + React + Vite + Tailwind + Zustand | High |
| sql.js (WASM SQLite) for database | High |
| 14 IPC modules, 87 methods | High |
| contextIsolation true, nodeIntegration false | High |
| Sandbox disabled, webSecurity false | High |
| Single-instance lock | High |
| Windows NSIS installer only | High |
| No auto-update, no cloud, no multi-terminal | High |
| No test framework | High |
| Drizzle ORM listed but not central | High |
