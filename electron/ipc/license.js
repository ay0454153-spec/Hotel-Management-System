const { ipcMain } = require('electron')
const {
  getMachineId,
  validateActivationKey,
} = require('../utils/machineId')
const { execSync } = require('child_process')

const TRIAL_DAYS = 7

// Registry backup functions
function saveKeyToRegistry(key) {
  try {
    execSync(
      `reg add "HKCU\\Software\\SamindraPos" /v ActivationKey /t REG_SZ /d "${key}" /f`,
      { stdio: 'ignore' }
    )
  } catch (e) {
    // Registry write failed — ignore
  }
}

function getKeyFromRegistry() {
  try {
    const result = execSync(
      'reg query "HKCU\\Software\\SamindraPos" /v ActivationKey',
      { encoding: 'utf8', stdio: 'pipe' }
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
      execSync(
        `reg add "HKCU\\Software\\SamindraPos" /v ${key} /t REG_SZ /d "${value || ''}" /f`,
        { stdio: 'ignore' }
      )
    }
  } catch (e) {
    // Registry write failed — ignore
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
      const result = execSync(
        `reg query "HKCU\\Software\\SamindraPos" /v ${key}`,
        { encoding: 'utf8', stdio: 'pipe' }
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

      if (!installDate) {
        // First launch — record install date
        installDate = new Date()
          .toISOString()
          .split('T')[0]
        db.prepare(
          "INSERT OR REPLACE INTO settings (key, value) VALUES ('install_date', ?)"
        ).run(installDate)
      }

      const installed = new Date(installDate)
      const now = new Date()
      const daysPassed = Math.floor(
        (now - installed) / (1000 * 60 * 60 * 24)
      )
      const daysRemaining = Math.max(
        0, TRIAL_DAYS - daysPassed
      )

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
