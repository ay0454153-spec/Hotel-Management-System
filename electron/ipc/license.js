const { ipcMain } = require('electron')
const {
  getMachineId,
  validateActivationKey,
} = require('../utils/machineId')
// execFileSync (not execSync): no shell interpolation — registry values are
// passed as argv, so a crafted key/setting can't inject commands. The 5s
// timeout also means a hung reg.exe errors out instead of freezing the main
// process (the Oct incident was exactly this stall).
const { execFileSync } = require('child_process')

const TRIAL_DAYS = 7
const REG_TIMEOUT_MS = 5000
const REG_KEY = 'HKCU\\Software\\SamindraPos'

// Registry backup functions
function saveKeyToRegistry(key) {
  try {
    execFileSync(
      'reg',
      ['add', REG_KEY, '/v', 'ActivationKey', '/t', 'REG_SZ', '/d', String(key), '/f'],
      { stdio: 'ignore', timeout: REG_TIMEOUT_MS }
    )
  } catch (e) {
    // Registry write failed — ignore
  }
}

function getKeyFromRegistry() {
  try {
    const result = execFileSync(
      'reg',
      ['query', REG_KEY, '/v', 'ActivationKey'],
      { encoding: 'utf8', stdio: 'pipe', timeout: REG_TIMEOUT_MS }
    )
    const match = result.match(
      /ActivationKey\s+REG_SZ\s+(.+)/
    )
    return match ? match[1].trim() : null
  } catch (e) {
    return null
  }
}

function saveSettingsToRegistry(settings) {
  try {
    for (const [key, value] of Object.entries(settings)) {
      execFileSync(
        'reg',
        ['add', REG_KEY, '/v', String(key), '/t', 'REG_SZ', '/d', String(value || ''), '/f'],
        { stdio: 'ignore', timeout: REG_TIMEOUT_MS }
      )
    }
  } catch (e) {
    // Registry write failed — ignore
  }
}

// Persist a single trial-related value to the registry.
// These are stored separately from the user-facing settings so they
// survive a DB reset (e.g. deleting hotel-krishiraj.db to restart the trial).
function saveTrialValueToRegistry(name, value) {
  try {
    execFileSync(
      'reg',
      ['add', REG_KEY, '/v', String(name), '/t', 'REG_SZ', '/d', String(value || ''), '/f'],
      { stdio: 'ignore', timeout: REG_TIMEOUT_MS }
    )
  } catch (e) {
    // Registry write failed — ignore
  }
}

function getTrialValueFromRegistry(name) {
  try {
    const result = execFileSync(
      'reg',
      ['query', REG_KEY, '/v', String(name)],
      { encoding: 'utf8', stdio: 'pipe', timeout: REG_TIMEOUT_MS }
    )
    const match = result.match(
      new RegExp(`${name}\\s+REG_SZ\\s+(.+)`)
    )
    return match ? match[1].trim() : null
  } catch (e) {
    return null
  }
}

function getSettingsFromRegistry() {
  const settings = {}
  const keys = [
    'RestaurantName', 'RestaurantEmail', 'RestaurantPhone', 'RestaurantGSTIN',
    'FoodGSTPercent', 'LiquorGSTPercent', 'CurrencySymbol', 'SetupComplete',
    'InstallDate'
  ]

  for (const key of keys) {
    try {
      const result = execFileSync(
        'reg',
        ['query', REG_KEY, '/v', String(key)],
        { encoding: 'utf8', stdio: 'pipe', timeout: REG_TIMEOUT_MS }
      )
      const match = result.match(
        new RegExp(`${key}\\s+REG_SZ\\s+(.+)`)
      )
      if (match) {
        settings[key] = match[1].trim()
      }
    } catch (e) {
      // Key not found, skip
    }
  }

  return settings
}

function registerLicenseHandlers() {

  ipcMain.handle('license:getMachineId', () => {
    return getMachineId()
  })

  ipcMain.handle('license:getStatus', () => {
    try {
      const { getDb } = require('../../database/db')
      const db = getDb()
      const machineId = getMachineId()

      // First check DB
      const savedKeyStmt = db.prepare(
        "SELECT value FROM settings WHERE key='activation_key'"
      );
      savedKeyStmt.step();
      const savedKeyRow = savedKeyStmt.getAsObject();
      savedKeyStmt.free();
      const savedKey = savedKeyRow?.value || '';

      // If not in DB — check Registry
      let keyToValidate = savedKey
      if (!keyToValidate) {
        const regKey = getKeyFromRegistry()
        if (regKey) {
          keyToValidate = regKey
          // Restore to DB
          db.prepare(
            "INSERT OR REPLACE INTO settings (key, value) VALUES ('activation_key', ?)"
          ).run(regKey)
          const { saveDb } = require('../../database/db')
          saveDb()
        }
      }

      if (keyToValidate) {
        const isValid = validateActivationKey(
          machineId, keyToValidate
        )
        if (isValid) {
          return { status: 'activated', machineId }
        }
      }

      // Check trial period
      const installDateStmt = db.prepare(
        "SELECT value FROM settings WHERE key='install_date'"
      );
      installDateStmt.step();
      const installDateRow = installDateStmt.getAsObject();
      installDateStmt.free();
      let installDate = installDateRow?.value;

      // Registry-backed install date — survives a DB reset.
      // If the DB was wiped but the registry still has an install date,
      // restore it so the trial cannot be restarted by deleting hotel-krishiraj.db.
      const regInstallDate = getTrialValueFromRegistry('TrialInstallDate')
      if (regInstallDate) {
        if (!installDate || regInstallDate < installDate) {
          installDate = regInstallDate
          db.prepare(
            "INSERT OR REPLACE INTO settings (key, value) VALUES ('install_date', ?)"
          ).run(installDate)
        }
      }

      if (!installDate) {
        // First launch — record install date in BOTH DB and registry
        installDate = new Date()
          .toISOString()
          .split('T')[0]
        db.prepare(
          "INSERT OR REPLACE INTO settings (key, value) VALUES ('install_date', ?)"
        ).run(installDate)
        saveTrialValueToRegistry('TrialInstallDate', installDate)
      } else {
        // Make sure registry always has it (in case an older build didn't set it)
        saveTrialValueToRegistry('TrialInstallDate', installDate)
      }

      // Clock-rollback protection: track the latest date we have ever seen.
      // If the system clock is set before this date, we treat the trial as
      // expired rather than letting a rollback extend it.
      const lastSeenStmt = db.prepare(
        "SELECT value FROM settings WHERE key='last_seen_date'"
      );
      lastSeenStmt.step();
      const lastSeenRow = lastSeenStmt.getAsObject();
      lastSeenStmt.free();
      let lastSeenDate = lastSeenRow?.value || getTrialValueFromRegistry('TrialLastSeenDate');

      const today = new Date()
        .toISOString()
        .split('T')[0] // YYYY-MM-DD (UTC, stable across day boundaries)

      if (!lastSeenDate) {
        lastSeenDate = today
      }

      // If today is earlier than the last seen date, the clock was rolled back.
      // Use the lastSeenDate as the effective "now" so the trial cannot extend.
      let effectiveNowStr = today
      if (today < lastSeenDate) {
        effectiveNowStr = lastSeenDate
      }

      const installed = new Date(installDate)
      const now = new Date(effectiveNowStr)
      const daysPassed = Math.max(
        0,
        Math.floor((now - installed) / (1000 * 60 * 60 * 24))
      )
      const daysRemaining = Math.max(
        0, TRIAL_DAYS - daysPassed
      )

      // Persist the latest seen date (only moves forward) in DB + registry.
      // This is what blocks clock rollback on the next launch.
      if (today > lastSeenDate) {
        lastSeenDate = today
      }
      db.prepare(
        "INSERT OR REPLACE INTO settings (key, value) VALUES ('last_seen_date', ?)"
      ).run(lastSeenDate)
      saveTrialValueToRegistry('TrialLastSeenDate', lastSeenDate)

      if (daysRemaining > 0) {
        return {
          status: 'trial',
          machineId,
          daysRemaining,
          installDate,
        }
      }

      return {
        status: 'expired',
        machineId,
        daysRemaining: 0,
        installDate,
      }

    } catch (e) {
      const machineId = getMachineId()
      return { status: 'expired', machineId }
    }
  })

  ipcMain.handle('license:activate', (_, key) => {
    try {
      const { getDb } = require('../../database/db')
      const db = getDb()
      const machineId = getMachineId()

      if (!key || !key.trim()) {
        return {
          success: false,
          error: 'Please enter an activation key'
        }
      }

      const isValid = validateActivationKey(
        machineId, key.trim()
      )

      if (!isValid) {
        return {
          success: false,
          error: 'Invalid activation key. Please check and try again.'
        }
      }

      db.prepare(
        "INSERT OR REPLACE INTO settings (key, value) VALUES ('activation_key', ?)"
      ).run(key.replace(/-/g, '').toUpperCase())

      // Also save to Registry as backup
      saveKeyToRegistry(key.replace(/-/g, '').toUpperCase())

      return { success: true }
    } catch (e) {
      return { success: false, error: e.message }
    }
  })

  ipcMain.handle('registry:saveSettings', async () => {
    try {
      const { getDb } = require('../../database/db')
      const db = getDb()

      const settingsKeys = [
        'restaurant_name', 'restaurant_email', 'restaurant_phone', 'restaurant_gstin',
        'food_gst_percent', 'liquor_gst_percent', 'currency_symbol', 'setup_complete',
        'install_date'
      ]

      const settings = {}
      for (const key of settingsKeys) {
        const rowStmt = db.prepare('SELECT value FROM settings WHERE key=?');
        rowStmt.bind([key]);
        rowStmt.step();
        const row = rowStmt.getAsObject();
        rowStmt.free();
        if (row) {
          // Convert key to PascalCase for Registry
          const regKey = key.split('_').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join('')
          settings[regKey] = row.value
        }
      }

      saveSettingsToRegistry(settings)
      return { success: true }
    } catch (e) {
      return { success: false, error: e.message }
    }
  })

  ipcMain.handle('registry:getSettings', async () => {
    try {
      const settings = getSettingsFromRegistry()
      return { success: true, settings }
    } catch (e) {
      return { success: false, error: e.message }
    }
  })

  ipcMain.handle('registry:restoreSettings', async () => {
    try {
      const { getDb, saveDb } = require('../../database/db')
      const db = getDb()

      const regSettings = getSettingsFromRegistry()

      // Convert Registry keys back to DB keys
      const keyMap = {
        'RestaurantName': 'restaurant_name',
        'RestaurantEmail': 'restaurant_email',
        'RestaurantPhone': 'restaurant_phone',
        'RestaurantGSTIN': 'restaurant_gstin',
        'FoodGSTPercent': 'food_gst_percent',
        'LiquorGSTPercent': 'liquor_gst_percent',
        'CurrencySymbol': 'currency_symbol',
        'SetupComplete': 'setup_complete',
        'InstallDate': 'install_date'
      }

      for (const [regKey, dbKey] of Object.entries(keyMap)) {
        if (regSettings[regKey]) {
          db.prepare(
            "INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)"
          ).run(dbKey, regSettings[regKey])
        }
      }

      saveDb()
      return { success: true }
    } catch (e) {
      return { success: false, error: e.message }
    }
  })
}

module.exports = { registerLicenseHandlers }
