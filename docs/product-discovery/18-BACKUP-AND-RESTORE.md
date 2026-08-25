# 18 — Backup & Restore

**Confidence:** High (verified against `electron/ipc/backup.js`, `database/db.js`, `electron/ipc/shifts.js`)

> Source: `electron/ipc/backup.js:7-188`, `database/db.js:44-54, 86-586, 699-1091`, `electron/ipc/shifts.js:73-105`

---

## 1. Database location

```
%APPDATA%\samindra\samindra.db
```

Windows: `C:\Users\[user]\AppData\Roaming\samindra\samindra.db`

> Source: `database/db.js:44-54`

---

## 2. Backup locations (dual)

> Source: `electron/ipc/backup.js:23-84`

| Location | Path | Purpose | Retention |
|---|---|---|---|
| Local (userData) | `{userData}/backups/` | Survives reinstall | 15 backups |
| Documents | `{Documents}/SamindraBackups/` | Survives uninstall | 20 backups |
| Shift backups | `{userData}/backups/shifts/` | Auto-created on shift close | 90 backups |

### Why dual location?
- `userData` survives app reinstall but is removed on uninstall
- `Documents` survives uninstall (user-visible, can be manually copied)
- Together they maximize data safety

---

## 3. Backup operations

> Source: `electron/ipc/backup.js:7-188`

| Operation | Handler | Purpose |
|---|---|---|
| Get DB info | `backup:getInfo` | Path, size, lastModified, exists |
| Create backup | `backup:create` | Dual-location backup |
| Export to folder | `backup:exportToFolder` | Save to chosen folder (file dialog) |
| Restore | `backup:restore` | Restore from file (dialog, validate, safety backup) |
| List backups | `backup:list` | List backups in userData/backups |
| Delete backup | `backup:deleteBackup` | Delete backup file |

---

## 4. Manual backup process

> Source: `electron/ipc/backup.js:23-84`

### Steps
1. Export current DB to Uint8Array (sql.js)
2. Convert to Node Buffer
3. **Atomic write to each location:**
   - Write to `.tmp` file
   - Validate SQLite integrity (`PRAGMA integrity_check`)
   - Rename `.tmp` → `.db`
4. Create metadata file (`.db.meta.json`) with:
   - version (app version)
   - type ('manual', 'auto', 'shift-close', 'pre-upgrade')
   - created_at
   - size
   - schema_version
   - counts (users, tables, menu_items, bills, inventory_items)
5. Rotation: delete oldest beyond retention limit
6. Return success with paths

### Integrity validation
> Source: `electron/ipc/backup.js:45, 56, 80`

```javascript
const testDb = new sqlite.Database(buffer)
const result = testDb.exec('PRAGMA integrity_check')
if (result[0].values[0][0] !== 'ok') {
  throw new Error('Backup integrity check failed')
}
```

---

## 5. Restore process

> Source: `electron/ipc/backup.js:104-160`

### Steps
1. File dialog opens (filter: .db files)
2. Read selected file as Buffer
3. Validate SQLite integrity
4. Confirmation dialog shows:
   - Backup date
   - Backup size
   - Warning: "This will replace your current database"
5. On confirm:
   - Create safety backup of current DB (`.before-restore-{timestamp}`)
   - Copy backup file to main DB location
   - Reload DB in memory (sql.js)
   - Send `database-restored` event
6. App restart required to fully apply

### Safety backup
- Current DB backed up before restore
- Named: `samindra.db.before-restore-{timestamp}`
- Allows undo if restore was wrong

---

## 6. Export to folder

> Source: `electron/ipc/backup.js:86-102`

### Steps
1. File save dialog opens
2. User selects location and filename
3. Direct file copy of current DB
4. No integrity validation (just copy)
5. No metadata file

---

## 7. Automatic backups

### On version change (pre-upgrade)
> Source: `database/db.js:86-586`

```javascript
// In initDb, before running migrations:
if (currentSchemaVersion < latestVersion) {
  await createBackup(db, 'pre-upgrade')
}
```

### Daily auto-backup
> Source: `database/db.js` (initDb step 15)

```javascript
// Check if backup exists in last 24h
// If not, create daily backup
```

### On shift close
> Source: `electron/ipc/shifts.js:73-105`

```javascript
// After closing shift:
try {
  await createBackup(db, 'shift-close')
  await cleanupOldBackups(90) // keep last 90 shift backups
} catch (e) {
  console.error('Shift close backup failed:', e)
  // Does NOT fail shift close
}
```

---

## 8. Corruption detection & auto-restore

> Source: `database/db.js:699-1091`

### On app start
1. Check if DB file exists
2. Validate with `isValidSQLiteDatabase()`:
   - File readable
   - SQLite header valid
   - `PRAGMA integrity_check` returns 'ok'
3. If corrupted:
   - Attempt auto-restore from backups (newest first)
   - Try userData/backups, then Documents/SamindraBackups
   - Validate each backup before using
4. If no valid backup:
   - Preserve corrupted DB as `samindra.db.corrupted.{timestamp}`
   - Create fresh DB with schema + seeds
5. Log all recovery actions

### isValidSQLiteDatabase
> Source: `database/db.js:717-732`

```javascript
function isValidSQLiteDatabase(filePath) {
  if (!fs.existsSync(filePath)) return false
  const buffer = fs.readFileSync(filePath)
  if (buffer.length < 100) return false
  // Check SQLite header: "SQLite format 3\0"
  const header = buffer.slice(0, 16).toString('utf8')
  if (header !== 'SQLite format 3\0') return false
  // Load and integrity check
  const db = new sqlite.Database(buffer)
  const result = db.exec('PRAGMA integrity_check')
  return result[0].values[0][0] === 'ok'
}
```

---

## 9. Backup rotation

> Source: `electron/ipc/backup.js:69-70`, `electron/ipc/shifts.js:96`

| Location | Retention |
|---|---|
| userData/backups | 15 most recent |
| Documents/SamindraBackups | 20 most recent |
| userData/backups/shifts | 90 most recent |

### Cleanup logic
```javascript
async function cleanupOldBackups(keepCount, dir) {
  const files = fs.readdirSync(dir)
    .filter(f => f.endsWith('.db'))
    .map(f => ({ name: f, mtime: fs.statSync(path.join(dir, f)).mtime }))
    .sort((a, b) => b.mtime - a.mtime)
  const toDelete = files.slice(keepCount)
  for (const f of toDelete) {
    fs.unlinkSync(path.join(dir, f.name))
    // Also delete .meta.json if exists
  }
}
```

---

## 10. Documentation discrepancy

> **Documentation discrepancy:** `INSTALLATION_GUIDE.md` states "automatic backup is not implemented." However, code analysis confirms automatic backups exist in three scenarios:
> - Pre-upgrade (before schema migrations)
> - Daily (if no backup in 24h)
> - On shift close
>
> The documentation is stale. The code is the source of truth.

---

## 11. What is NOT supported

| Feature | Status |
|---|---|
| Cloud backup | NOT FOUND |
| Encrypted backups | NOT FOUND (plain .db files) |
| Scheduled backups (cron) | NOT FOUND (event-driven only) |
| Incremental backups | NOT FOUND (full DB copy each time) |
| Backup compression | NOT FOUND |
| Backup password protection | NOT FOUND |
| Multi-device sync | NOT FOUND |
| Backup to USB (auto) | NOT FOUND (manual export to folder) |
| Backup integrity email alerts | NOT FOUND |

---

## Confidence

| Rule | Confidence |
|---|---|
| Dual-location backup (userData + Documents) | High |
| Atomic write with integrity check | High |
| Auto-backup on version change | High |
| Daily auto-backup | High |
| Auto-backup on shift close (90 retention) | High |
| Corruption detection + auto-restore | High |
| Safety backup before restore | High |
| Rotation limits (15/20/90) | High |
| No cloud/encrypted backup | High |
| INSTALLATION_GUIDE says "not implemented" (stale) | High |
